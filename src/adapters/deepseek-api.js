import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {managed} from './managed.js';

function credential(){
 const file=path.join(process.env.USERPROFILE,'.dsh','.credentials.yaml');
 try{
  const stat=fs.lstatSync(file);
  if(stat.isFile()&&!stat.isSymbolicLink()&&stat.nlink===1&&stat.size<1048576){
   const lines=fs.readFileSync(file,'utf8').split(/\r?\n/).filter(line=>/^\s*DEEPSEEK_API_KEY:/.test(line));
   const match=lines[0]?.match(/^\s*DEEPSEEK_API_KEY:\s*(["']?)(sk-[a-zA-Z0-9_-]{16,})\1\s*$/);
   if(lines.length===1&&match)return match[2];
  }
 }catch{}
 throw Error('无法核对 Harness 本机官方 API 配置，请检查凭据');
}
const fingerprint=key=>'DeepSeek API · '+createHash('sha256').update('api.deepseek.com\0'+key).digest('hex').slice(0,16);
export async function official({step,metadata,signal,emit,authorize,dir,scope,pythonId}){
 const key=credential(),identity=fingerprint(key);
 if(!metadata&&(!step.billingConfirmed||step.providerId!==identity||step.expectedIdentity!==identity))throw Error('DeepSeek 官方 API 凭据变化或未确认计费，请刷新并换绑');
 const call=async body=>{
  const action=body?'chat/completions':'models';
  try{
   const res=await fetch('https://api.deepseek.com/'+action,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},
    body:body?JSON.stringify(body):undefined,signal:AbortSignal.any([signal,AbortSignal.timeout(body?110000:25000)]),redirect:'error'});
   if(!res.ok){await res.body?.cancel();throw Object.assign(Error(),{status:res.status})}
   return await res.json();
  }catch(e){throw Error('DeepSeek 官方 API 请求失败'+(e.status?' · HTTP '+e.status:'')+'，未自动重试')}
 };
 const models=[...new Set((await call()).data?.map(m=>m.id).filter(id=>typeof id==='string'&&/^deepseek-(?:v4-)?(?:flash|pro)$/.test(id)))];
 if(!models.length)throw Error('官方 API 未返回支持的 DeepSeek 模型');
 emit('identity',identity);emit('models',models);
 if(metadata)return;
 if(!models.includes(step.model))throw Error('DeepSeek 模型不可用，请刷新并重新绑定');
 emit('session','local-'+randomUUID());
 await managed({step,signal,emit,authorize,dir,scope,pythonId,verify:async()=>{
  if(fingerprint(credential())!==identity)throw Error('DeepSeek 凭据已变化，停止发送');
 },request:async prompt=>{
  const r=await call({model:step.model,messages:[{role:'user',content:prompt}],response_format:{type:'json_object'},thinking:{type:'disabled'},max_tokens:4096,stream:false});
  if(typeof r.model==='string'&&/^deepseek-[a-z0-9.-]{1,60}$/i.test(r.model))emit('log','官方响应模型 '+r.model);
  if(r.model!==step.model)throw Error('DeepSeek 响应模型与已确认的工位不一致，未执行操作');
  const c=r.choices?.[0];
  if(c?.finish_reason!=='stop'||typeof c.message?.content!=='string'||c.message.tool_calls?.length)throw Error('DeepSeek 未正常完成或返回了原生工具请求');
  return {text:c.message.content,tokens:r.usage?.total_tokens};
 }});
 emit('exit',0);
}

import {vision} from '../store/attachments.js';
import {limits,confirmedExecution} from '../orchestrator/chat.js';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import {createHash,randomBytes} from 'node:crypto';
import {pipeline} from 'node:stream/promises';
import trusted from '../../runtime/sub2api.json' with {type:'json'};

const hash=s=>createHash('sha256').update(s).digest('hex');
export function provider(config,key){
 const section=config.split(/^\[model_providers\.sub2api\][ \t]*\r?$/m);
 const fields=section[1]?.split(/^\[/m)[0]||'';
 const field=name=>{
  const rows=[...fields.matchAll(new RegExp('^\\s*'+name+'\\s*=\\s*"([^"\\r\\n]+)"\\s*$','gm'))];
  return rows.length===1?rows[0][1]:'';
 };
 const base=field('base_url').replace(/\/+$/,'');
 if(section.length!==2||hash(base)!==trusted.endpointSha256||!/^https:\/\/[^/?#@]+\/v1$/.test(base)||
    field('wire_api')!=='responses'||field('env_key')!=='SUB2API_API_KEY'||!key||/\s/.test(key))
  throw Error('Sub2API 地址、协议或密钥配置不匹配，请核对本机 Codex 配置');
 return {identity:'Sub2API · '+hash(base+'\0'+key).slice(0,16),async request(route,signal,body){
  try{
   const response=await fetch(base+'/'+route,{method:body?'POST':'GET',signal,body,redirect:'error',
    headers:{Authorization:'Bearer '+key,...body?{'Content-Type':'application/json',Accept:'text/event-stream'}:{}}});
   if(response.ok)return response;
   await response.body?.cancel();
   throw Object.assign(Error(),{status:response.status});
  }catch(e){throw Error('Sub2API 请求失败'+(e.status?' · HTTP '+e.status:'')+'，未自动重试')}
 }};
}
export function configured(){
 let config;
 try{config=fs.readFileSync(path.join(process.env.USERPROFILE,'.codex','config.toml'),'utf8')}
 catch{throw Error('无法读取本机 Codex 配置')}
 return provider(config,process.env.SUB2API_API_KEY);
}
export async function catalog(remote,signal,emit){
 const r=await remote.request('models',AbortSignal.any([signal,AbortSignal.timeout(20000)]));
 const data=await r.json().catch(()=>null);
 const models=[...new Set((Array.isArray(data?.data)?data.data:[]).map(m=>m?.id)
  .filter(s=>typeof s==='string'&&/^gpt-[56][\w.-]{0,75}$/.test(s)&&!/(audio|image|video|realtime|tts|search|transcribe)/i.test(s)))];
 if(!models.length)throw Error('Sub2API 未返回支持的文本模型');
 emit('identity',remote.identity);emit('models',models);
 const images=models.filter(id=>{
  const m=data.data.find(item=>item?.id===id),inputs=m.input_modalities||m.inputModalities;
  return Array.isArray(inputs)?inputs.includes('image'):vision({id:'sub2api'},id);
 });
 emit('imageModels',images);remote.imageModels=images;
 return models;
}

// 每个任务独占本地端口和短期凭证。原生客户端拿不到上游密钥，也不能指定上游地址。
export async function relay({remote,step,signal,authorize,emit}){
 if(step.images?.length&&remote.imageModels&&!remote.imageModels.includes(step.model))throw Error('Sub2API 当前模型不支持图片');
 if(!step.billingConfirmed||step.providerId!==remote.identity||step.expectedIdentity!==remote.identity)throw Error('Sub2API 凭据已变更或未确认计费，请刷新并重新绑定');
 const token=randomBytes(32).toString('hex'),controller=new AbortController();
 const active=AbortSignal.any([signal,controller.signal]);
 let opened=false,busy=false,count=0,problem;
 const server=http.createServer(async(req,res)=>{
  const reject=()=>{if(res.headersSent)res.destroy();else{res.writeHead(403);res.end('request denied')}};
  if(!opened||busy||problem||active.aborted||req.method!=='POST'||req.url!=='/v1/responses'||req.headers.origin||
     req.headers.authorization!=='Bearer '+token||req.headers.host!=='127.0.0.1:'+server.address()?.port)return reject();
  busy=true;
  try{
   let size=0;const chunks=[];
   for await(const part of req){
    if((size+=part.length)>(step.images?.length?48:8)*1024*1024)throw Error('请求超过上限，请缩小截图或减少附件');
    chunks.push(part);
   }
   const payload=JSON.parse(Buffer.concat(chunks).toString());
   if(payload.model!==step.model||payload.stream!==true)throw Error('模型或传输模式不符');
   if(!count&&step.images?.length){
    const parts=Array.isArray(payload.input)?payload.input.flatMap(row=>Array.isArray(row?.content)?row.content:[]):[];
    const images=parts.filter(block=>block?.type==='input_image'&&block.image_url?.startsWith('data:image/'));
    if(images.length!==step.images.length)throw Error('截图未完整传入，已停止转发，请核对模型的图片能力');
   }
   delete payload.client_metadata;
   payload.store=false;
   payload.instructions??='仅执行用户明确提出的任务，遵守工作站工具和权限限制。';
   const discussion=step.discussion&&step.chatId&&step.readOnly;
   const confirmed=confirmedExecution(step);
   const allowed=discussion?limits.requests:!confirmed?0:step.executionRequests===limits.executionRequests?Infinity:step.executionRequests;
   const budget=allowed&&Number.isInteger(step.requestLimit)?Math.min(allowed,Math.max(1,step.requestLimit)):allowed;
   if(budget&&count>=budget)throw Error('本次发言已达请求上限');
   if(count&&!budget&&!await authorize({label:'追加一次 Sub2API 按量请求',target:'将继续向第三方发送本任务上下文与工具结果。第 '+(count+1)+' 次请求，可能另计费。\n\n'+JSON.stringify(payload.input),canAllow:true}))throw Error('未授权后续请求');
   active.throwIfAborted();
   emit('log','Sub2API 已转发 '+(++count)+' 次请求');
   const result=await remote.request('responses',active,JSON.stringify(payload));
   res.writeHead(200,{'content-type':'text/event-stream','cache-control':'no-store'});
   await pipeline(result.body,res,{signal:active,end:false});
   res.end();
  }catch(e){
   problem=Error(/^(截图未完整传入|Sub2API 请求失败|请求超过上限|本次发言已达请求上限)/.test(e.message)?e.message:'Sub2API 请求中止或未获授权，未重试');
   reject();
  }finally{busy=false}
 });
 await new Promise((ok,fail)=>server.once('error',fail).listen(0,'127.0.0.1',ok));
 return {url:'http://127.0.0.1:'+server.address().port+'/v1',token,open(){opened=true},
  error:()=>problem,requests:()=>count,close(){controller.abort();server.close();server.closeAllConnections()}};
}

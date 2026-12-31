import {limits} from '../orchestrator/chat.js';
import {launchJob,jobEmpty,stopJob} from '../safety/job.js';
import {nativeApproval,protocolRequest,instructions,requireDispatch} from '../safety/policy-gate.js';
import {randomUUID} from 'node:crypto';
import {createInterface} from 'node:readline';
import {official} from './deepseek-api.js';
import {configured,catalog,relay} from './sub2api.js';
import {codex,executable} from './codex-adapter.js';
import {deepseek} from './acp-adapter.js';
import {preview} from '../store/state.js';
import {agyRuntime,nativeRules,restoreRules,requireAnalysisRules} from './agy-runtime.js';
import {antigravity,googleStatus,verifyGoogleAccount} from './antigravity.js';
import {broker,Recoverable} from '../safety/tools.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function utf8Env(env){
 return {...env,PYTHONUTF8:'1',PYTHONIOENCODING:'utf-8',LANG:'C.UTF-8',LC_ALL:'C.UTF-8',WS_UTF8_CONSOLE:'1'};
}

export async function runAgent({step,dir,signal,emit,jobId=randomUUID(),metadata=false,timeoutMs,lockFile,authorize,scope,pythonId}){
 if(!metadata)requireDispatch(step.account,step);
 if(step.native&&(!step.chatId||typeof step.readOnly!=='boolean'||!step.readOnly&&!step.executionRequests))throw Error('原生步骤缺少群聊授权');
 if(step.discussion&&(!step.readOnly||!step.chatId))throw Error('讨论必须绑定只读群聊步骤');
 if(step.account==='dsapi'){
  if(!metadata&&(!lockFile||!scope||!authorize))throw Error('缺少受控副本或审批上下文');
  return official({step,metadata,signal,emit,authorize,dir,scope,pythonId});
 }
 const sub=step.account==='sub2api',isCodex=step.account==='plus'||sub;
 if(sub&&!metadata&&!step.billingConfirmed)throw Error('未授权 Sub2API 按量调用');
 const agy=step.account==='agy'?agyRuntime():null;
 if(!isCodex&&!agy&&(step.account!=='dsh'||(!metadata&&!step.billingConfirmed)))throw Error('计费渠道未确认');
 // 工程文件锁属于实际执行工具的进程。账号与额度查询使用独立 CLI 环境。
 const env={...(agy?.env??process.env)};
 for(const k in env)if(/API_KEY|ACCESS_TOKEN|SECRET|PASSWORD|^OPENAI_|^SUB2API_|^DEEPSEEK_|^CODEX_|^DSH_HOME$/i.test(k))delete env[k];
 delete env.WS_READ_LEASE;
 if(!metadata){
  if(!lockFile||!scope||!authorize)throw Error('缺少受控副本或审批上下文');
  env.WS_READ_LEASE=lockFile;
 }
 let google,attachment;
 const directGoogle=agy&&step.native&&!step.readOnly;
 if(agy&&!metadata)restoreRules(agy.home);
 if(agy&&!metadata&&!directGoogle){
  fs.appendFileSync(lockFile,'\n'+requireAnalysisRules(agy.home));
  if(!step.managed&&step.attachment!=null){
   attachment=preview(dir,step.attachment);
   if(typeof attachment.text!=='string'||Buffer.byteLength(attachment.text)>16384||attachment.text.includes('\0'))throw Error('仅允许 16 KiB 以内的模拟文本附件');
  }
 }
 const readGoogle=async()=>{
  try{return await googleStatus(agy,signal,{model:step.model,emit})}
  catch(e){
   if(e.googleAuth)emit('googleFailure',e.message);
   else if(e.quotaUnavailable)emit('quotaFailure',e.message);
   throw e;
  }
 };
 if(agy)google=await readGoogle();
 let route,clientHome,switched=false;
 const cwd=(isCodex&&!step.native||agy&&!directGoogle)&&!metadata?fs.mkdtempSync(path.join(os.tmpdir(),'ws-client-')):dir;
 try{
  if(sub){
   const remote=configured();
   if(!metadata&&step.providerId!==remote.identity)throw Error('Sub2API 凭据变化，请刷新并重新绑定');
   const models=await catalog(remote,signal,emit);
   if(metadata)return;
   if(!models.includes(step.model))throw Error('Sub2API 不支持此模型');
   route=await relay({remote,signal,step,authorize,emit});
   clientHome=fs.mkdtempSync(path.join(os.tmpdir(),'ws-codex-'));
   for(const key in env)if(!/^(SystemRoot|WINDIR|SystemDrive|ComSpec|TEMP|TMP|PROGRAMDATA|ProgramFiles|ProgramFiles\(x86\)|PROCESSOR_ARCHITECTURE|PATH|PATHEXT|USERNAME|USERDOMAIN|LANG|WS_READ_LEASE)$/i.test(key))delete env[key];
   Object.assign(env,{USERPROFILE:clientHome,HOME:clientHome,APPDATA:clientHome,LOCALAPPDATA:clientHome,CODEX_HOME:clientHome,WS_SESSION_KEY:route.token});
  }
  if(directGoogle){
   const settings=nativeRules(agy.home);switched=true;
   fs.appendFileSync(lockFile,'\n'+settings);
  }
  const [exe,args]=agy?[agy.exe,directGoogle?['acp','--disable-telemetry']:agy.args]:isCodex?executable(route,step):[process.env.ComSpec,['/d','/c','E:\\dsh\\resources\\runtime\\cli\\bin\\dsh.cmd','--profile','acp']];
  return await runTransport({route,step,dir:cwd,work:dir,signal,emit,jobId,metadata,timeoutMs,isCodex,exe,args,env:utf8Env(env),authorize,scope,pythonId,google,
   attachment,checkRules:()=>requireAnalysisRules(agy.home),
   verifyAccount:expected=>verifyGoogleAccount(agy,signal,expected),
   refreshGoogle:readGoogle});
 }catch(e){
  if(agy&&/登录|认证|账号已变更|authentication required|unauthenticated/i.test(e.message))emit('googleFailure','请重新登录工作站专用 Google 账号并刷新');
  throw e;
 }finally{
  if(switched)restoreRules(agy.home);
  route?.close();
  if(clientHome&&path.dirname(clientHome)===path.resolve(os.tmpdir())&&/^ws-codex-\w{6}$/.test(path.basename(clientHome))){
   try{fs.rmSync(clientHome,{recursive:true,maxRetries:2})}catch{emit('log','临时客户端目录清理失败')}
  }
  if(cwd!==dir)try{fs.rmdirSync(cwd)}catch{}
 }
}

export async function runTransport({route,step,dir,work,signal,emit,jobId,metadata,timeoutMs,isCodex,exe,args,env,authorize,scope,pythonId,google,verifyAccount,attachment,checkRules,refreshGoogle}){
 if(!metadata)requireDispatch(step.account,step);
 if(step.account==='sub2api'&&(!isCodex||!route||!step.billingConfirmed))throw Error('未确认 Sub2API 路由或计费');
 const cancelTools=new AbortController(),calls=new Set();
 const execute=broker({readOnly:step.readOnly,dir:work,scope,emit,authorize,pythonId,environment:step.environment,signal:AbortSignal.any([signal,cancelTools.signal])});
 const pendingErrors=new Map();
 let recoveredCalls=0;
 function errorKey(p){
  const file=p.arguments?.path?.toLowerCase?.();
  if(p.tool==='run_python')return 'python:'+file;
  if(['patch_text','write_text'].includes(p.tool))return 'edit:'+file;
  return 'read';
 }
 const output=emit;
 let nativeSession;
 emit=(type,value)=>{if(type==='session')nativeSession=value;output(type,value)};
 const seenApprovals=new Set();
 let thread,tools=Promise.resolve(),toolFailure;
 const client=launchJob(jobId,exe,args,{cwd:dir,env});
 const errors=[];
 client.stderr.on('data',b=>{if(errors.length<4&&b.toString().startsWith('JobHost:'))errors.push(b.toString().trim())});
 let seq=0,handler=()=>{},interrupt=()=>{},closed=false,aborted=false;
 const waiting=new Map();
 let fail;
 const stopped=new Promise((_,reject)=>fail=reject);
 const finished=new Promise(resolve=>client.once('close',(code)=>{
  closed=true;emit('exit',code);resolve(code);
  for(const item of waiting.values())item.reject(Error('客户端已退出'));
  fail(Error('原生客户端意外退出，退出码 '+code));
 }));
 const send=msg=>{if(!client.stdin.destroyed&&!client.stdin.writableEnded)client.stdin.write(JSON.stringify(isCodex?msg:{jsonrpc:'2.0',...msg})+'\n')};
 const call=(method,params={},ms=45000)=>new Promise((resolve,reject)=>{
  const id=++seq;
  // ACP 的整轮提示可以持续到任务完成，初始化等协议请求仍须及时应答。
  const timer=ms===null?null:setTimeout(()=>{waiting.delete(id);reject(Error(method+' 请求超时'))},ms);
  waiting.set(id,{resolve:r=>{clearTimeout(timer);resolve(r)},reject:e=>{clearTimeout(timer);reject(e)}});
  send({id,method,params});
 });
 const abort=(reason)=>{
  if(aborted)return;
  aborted=true;
  try{interrupt()}catch{}
  fail(Object.assign(Error(reason==='timeout'?'任务超时，请核对现场':'任务已中断，请核对现场'),{review:true}));
 };
 client.on('error',fail);client.stdin.on('error',fail);client.stderr.resume();
 createInterface({input:client.stdout}).on('line',line=>{
  let m;try{m=JSON.parse(line)}catch{return}
  if(!m.method){
   const item=waiting.get(m.id);if(!item)return;
   waiting.delete(m.id);
   if(m.error)item.reject(Error(google?(m.error.code===-32000?'Google 认证失效，请重新登录':'Antigravity 请求失败 · '+m.error.code):(m.error.message||'引擎请求失败')));
   else item.resolve(m.result);
   return;
  }
  if(m.id!=null){
   if(isCodex&&m.method==='item/tool/call'){
    const p=m.params;
    if(!thread||p?.threadId!==thread||p.namespace||!p.callId||calls.has(p.callId)||calls.size>=64){
     fail(Error('工具请求未绑定当前任务或重复'));return;
    }
    if(step.discussion&&calls.size>=limits.reads){fail(Error('本次发言已达 4 次只读工具上限'));return}
    calls.add(p.callId);
    tools=tools.then(async()=>{
     if(toolFailure||aborted||closed)return;
     try{
      const text=await execute(p.tool,p.arguments);
      if(p.tool!=='list_files'&&p.tool!=='delete_file')pendingErrors.delete(errorKey(p));
      send({id:m.id,result:{success:true,contentItems:[{type:'inputText',text}]}});
     }catch(e){
      if(e instanceof Recoverable&&!aborted&&!cancelTools.signal.aborted){
       recoveredCalls++;pendingErrors.set(errorKey(p),e.message);
       send({id:m.id,result:{success:false,contentItems:[{type:'inputText',text:'可恢复的工具错误，请根据报错修正。重新运行仍需独立审批。\n'+e.message}]}});
       return;
      }
      toolFailure=e;thread=null;cancelTools.abort();
      send({id:m.id,result:{success:false,contentItems:[{type:'inputText',text:e.message}]}});
      try{interrupt()}catch{}
      fail(e);
     }
    });
    return;
   }
   if(step.native&&(m.method.endsWith('/requestApproval')||m.method==='session/request_permission')){
    const p=m.params||{},a=nativeApproval(m.method,p,dir);
    const answer=ok=>send({id:m.id,result:ok?a.allow:a.result});
    const session=isCodex?p.threadId:p.sessionId;
    if(step.readOnly||!nativeSession||nativeSession!==session||!a.allow||seenApprovals.has(m.id)||aborted||!authorize){
     answer(false);emit('log','已拒绝原生请求 · '+m.method);return;
    }
    seenApprovals.add(m.id);
    const decide=ok=>{
     if(aborted||closed||signal.aborted||cancelTools.signal.aborted)return;
     answer(ok);
     if(!ok){
      try{interrupt()}catch{}
      fail(Error('原生操作未获批准，停止本次执行'));
     }
    };
    authorize({label:a.label,target:a.target,canAllow:true},cancelTools.signal).then(decide,()=>decide(false));
    return;
   }
   const action=protocolRequest(m.method,m.params||{},dir);
   if(action){
    const reply=()=>send({id:m.id,result:action.result});
    emit('log','C 档禁止额外授权 · '+m.method);
    if(google){reply();fail(Error('已拒绝 Antigravity 额外工具授权'));return}
    if(authorize&&!metadata&&!aborted){
     const deny=()=>{reply();abort()};
     authorize({label:action.label,target:String(action.target).slice(0,2000),canAllow:false}).then(deny,deny);
    }
    else reply();
   }else send({id:m.id,error:{code:-32601,message:'not available'}});
  }
  try{handler(m.method,m.params||{})}catch(e){fail(e)}
 });
 // 写入执行不设总时限。只读讨论、纯分析、账号查询及显式测试期限独立计时。
 const deadline=timeoutMs??(metadata||step.discussion||step.readOnly||step.analysisOnly?300000:null);
 const timeout=deadline===null?null:setTimeout(()=>abort('timeout'),deadline);
 signal.addEventListener('abort',abort,{once:true});
 const text=step.native&&!step.readOnly?step.text:step.readOnly?'仅对当前副本并行只读分析。只允许列出和读取文件，不得写入、删除或运行脚本。用中文回答。\n'+step.text:(scope?instructions(scope):'')+'\n'+step.text;
 let timer;
 try{
  const action=step.account==='agy'?antigravity:isCodex?codex:deepseek;
  if(signal.aborted){abort();await stopped}
  await Promise.race([stopped,action({route,step,dir,text,metadata,refreshGoogle,work,scope,pythonId,signal:AbortSignal.any([signal,cancelTools.signal]),track:f=>{tools=f.then(()=>{},()=>{})},authorize,call,send,emit,google,verifyAccount,attachment,checkRules,recoverableCount:()=>recoveredCalls,enableTools:id=>thread=id,onEvent:f=>handler=f,onCancel:f=>interrupt=f,isAborted:()=>aborted})]);
  await tools;if(toolFailure)throw toolFailure;
  if(pendingErrors.size)throw Error('仍有未修复的工具错误 · '+[...pendingErrors.keys()].join('、'));
 }catch(e){
  if(closed||aborted||/超时|退出|EPIPE/.test(e.message))e.review=true;
  throw e;
 }finally{
  clearTimeout(timeout);signal.removeEventListener('abort',abort);
  thread=null;cancelTools.abort();await tools.catch(()=>{});
  client.stdin.end();
  const waitExit=async ms=>{
   try{return await Promise.race([finished,new Promise(resolve=>{timer=setTimeout(()=>resolve('timeout'),ms)})])}
   finally{clearTimeout(timer)}
  };
  let code=await waitExit(aborted?800:6500);
  const forced=code==='timeout';
  if(forced){
   emit('log','正在结束本次任务的 Windows 进程树');
   stopJob(jobId);
   code=await waitExit(7500);
  }
  if(code==='timeout'||!jobEmpty(jobId)){
   throw Object.assign(Error('尚未确认进程树已退出，保持队列暂停'),{review:true,pendingTree:true});
  }
  emit('log','Windows 进程组已清空');
  if(forced&&!aborted)throw Object.assign(Error('客户端在退出时超时，已清理进程树'),{review:true});
  if(code!==0&&!aborted)throw Object.assign(Error(errors[0]||'客户端异常退出，退出码 '+code),{review:true});
 }
}

export function discover(account,dir,emit){
 return runAgent({step:{account,text:''},dir,signal:new AbortController().signal,metadata:true,emit,timeoutMs:90000});
}

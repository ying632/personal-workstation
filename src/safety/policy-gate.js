import path from 'node:path';
import {randomUUID} from 'node:crypto';

// 准入由服务端按模型和执行方式确定。前端只能选择已有的工位配置。
export const verified=Object.freeze({sub2api:'gpt-6.3-astra',dsapi:'deepseek-flash',agy:'gemini-4-hydrogen'});
export const tiers=Object.freeze({plus:'B',dsh:'C',sub2api:verified.sub2api?'B':'C',dsapi:verified.dsapi?'B':'C',agy:verified.agy?'B':'C'});
export const dispatchBlocks=Object.freeze({});
export function capabilities(s){
 const a=s.account;
 const native=s.native===true&&['plus','sub2api','dsh','agy'].includes(a)&&!!s.model&&!s.analysisOnly;
 const managed=a==='dsapi'||a==='agy'&&s.managed===true&&s.analysisOnly!==true;
 const candidate=a==='plus'||a==='sub2api'||managed;
 const personal=native||a==='plus'||candidate&&verified[a]===s.model&&s.model!=null;
 return {native,managed,team:personal,personal,tier:personal?'B':'C',paid:['dsapi','sub2api','dsh'].includes(a)};
}
export function requireDispatch(account,step){
 if(!Object.hasOwn(tiers,account))throw Error('未知通道');
 if(Object.hasOwn(dispatchBlocks,account))throw Error(dispatchBlocks[account]);
 if(step?.native&&(!capabilities(step).native||step.groupId))throw Error('原生通道仅允许项目群聊');
 if(account==='agy'&&!step?.native&&step?.managed!==true&&(step?.analysisOnly!==true||step.groupId))throw Error('旧版 Google 任务已暂停任务派发，请重新绑定纯文本分析');
 if(account==='agy'&&step?.managed&&step.analysisOnly)throw Error('Google 执行方式冲突');
 if(step?.groupId&&!capabilities({...step,account}).team)throw Error('该模式未准入协作');
}
export const scopes=Object.freeze({
 demo:{readonly:['raw_data'],writable:['docs','src','.'],output:'outputs'},
 src:{readonly:[],writable:['.'],output:'outputs'},
 native:{readonly:[],writable:['.'],output:'outputs'},
 personal:{readonly:['raw_data'],writable:['docs','src','outputs'],output:'outputs'}
});
export function policyFor(account,project,step={}){
 const tier=Object.hasOwn(tiers,account)?capabilities({...step,account}).tier:null;
 const personal=project.testOnly===false&&project.kind==='personal'&&/^local-[a-f0-9-]{36}$/.test(project.id);
 if(!project.testOnly&&(!personal||tier!=='B'))throw Error('该通道禁止真实项目执行');
 if(!tier||(!personal&&!['demo','src'].includes(project.id)))throw Error('引擎或项目未通过准入');
 if(project.linked&&!capabilities({...step,account}).native)throw Error('已有项目请使用原生工位');
 return {tier,scope:scopes[step.native?'native':personal?'personal':project.id],copyOnly:!step.native||!!step.readOnly,confirmMerge:!step.native};
}
export function instructions(scope){
 return '仅操作当前任务的临时工作副本。只读目录：'+(scope.readonly.join('、')||'无')+
 '。可编辑范围：'+scope.writable.join('、')+'（不含只读、隐藏和排除目录）。结果写入 '+scope.output+
 '。不要访问其他目录、联网、调用外部 MCP、修改权限或启动后台进程。遇到拒绝立即停止。使用中文回答。';
}
export function writable(name,scope){
 const lower=name.toLowerCase();
 const parts=lower.split('/');
 return !parts.some(p=>!p||p.startsWith('.')||['node_modules','__pycache__'].includes(p))&&
  !scope.readonly.some(p=>lower===p||lower.startsWith(p+'/'))&&
  (lower.startsWith(scope.output+'/')||scope.writable.some(p=>p==='.'||lower.startsWith(p+'/')));
}

// 审批仅在内存中存活。审批 ID 只指向创建请求时的不可变操作。
export function makeGate(notify,ttl=90000){
 const pending=new Map(),views=new Set();
 function connect(view){
  if(!view)return ()=>{};
  views.add(view);
  return ()=>{views.delete(view);for(const p of pending.values())if(p.card.view===view)p.finish(false,'页面断开')};
 }
 function ask(context,action,signal,record){
  const card=Object.freeze({...context,...action,id:randomUUID(),expires:Date.now()+ttl});
  return new Promise(resolve=>{
   const cancel=()=>finish(false,'任务中断');
   const timer=setTimeout(()=>finish(false,'审批超时'),ttl);
   function finish(ok,reason){
    if(!pending.delete(card.id))return;
    clearTimeout(timer);signal.removeEventListener('abort',cancel);
    record({...card,allowed:ok,reason,time:Date.now()});resolve(ok);notify();
   }
   pending.set(card.id,{card,finish});
   if(signal.aborted||!views.has(card.view))return finish(false,'页面未连接');
   signal.addEventListener('abort',cancel,{once:true});notify();
  });
 }
 return {
  connect,ask,
  cards:()=>[...pending.values()].map(p=>p.card),
  decide(d,view){
   if(Object.keys(d).some(k=>!['id','executionId','allow'].includes(k)))throw Error('审批参数变动，已拒绝');
   const p=pending.get(d.id);
   if(!p||!view||p.card.view!==view||p.card.executionId!==d.executionId)throw Error('审批已失效或不属于当前窗口');
   const ok=d.allow===true&&p.card.canAllow===true&&Date.now()<p.card.expires;
   p.finish(ok,ok?'允许一次':'拒绝');
   return {ok};
  },
  close(id){for(const p of pending.values())if(p.card.executionId===id)p.finish(false,'执行结束')}
 };
}
export function protocolRequest(method,p,dir){
 // 原生客户端提权可能超出副本，C 档不允许授予该权限。
 if(method==='item/permissions/requestApproval')return {result:{permissions:{},scope:'turn'},target:JSON.stringify(p.permissions||{}),label:'扩展权限'};
 if(method==='session/request_permission'){
  const opt=p.options?.find(o=>o.kind==='reject_once');
  return {result:{outcome:opt?{outcome:'selected',optionId:opt.optionId}:{outcome:'cancelled'}},target:p.toolCall?.rawInput?.command||p.toolCall?.title||'ACP 工具',label:'工具提权'};
 }
 if(method.endsWith('/requestApproval')){
  return {result:{decision:'decline'},label:method.includes('fileChange')?'文件授权':'执行授权',target:p.command||p.grantRoot||p.reason||path.basename(dir)};
 }
 return null;
}

export function nativeApproval(method,p,dir){
 const blocked=protocolRequest(method,p,dir);
 if(!blocked)return null;
 let allow,target;
 if(method==='session/request_permission'){
  const choice=p.options?.find(o=>o.kind==='allow_once');
  if(choice?.optionId)allow={outcome:{outcome:'selected',optionId:choice.optionId}};
  target={操作:p.toolCall?.title,参数:p.toolCall?.rawInput,文件:p.toolCall?.locations,类型:p.toolCall?.kind};
 }else if(method==='item/permissions/requestApproval'&&p.permissions){
  allow={permissions:p.permissions,scope:'turn',strictAutoReview:true};
  target={范围:'本轮内有效',原因:p.reason,请求:p.permissions};
 }else if(['item/commandExecution/requestApproval','item/fileChange/requestApproval'].includes(method)){
  if(!p.availableDecisions||p.availableDecisions.includes('accept'))allow={decision:'accept'};
  target={命令:p.command,目录:p.cwd||dir,路径:p.grantRoot,原因:p.reason,权限:p.additionalPermissions,联网:p.networkApprovalContext};
 }
 const detail=JSON.stringify(target||blocked.target,null,2);
 if(detail.length>8000||!target||detail==='{}')allow=null;
 return {...blocked,allow,target:detail.slice(0,8000),label:method==='item/permissions/requestApproval'?'原生权限 · 本轮有效':blocked.label};
}

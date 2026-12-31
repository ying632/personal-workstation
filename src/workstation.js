import {attachments,vision} from './store/attachments.js';
import {displayName} from '../web/avatars.js';
import {takeHand,createChat,chatPrompt,currentThread,newThread,limits} from './orchestrator/chat.js';
import {planTeam,dispatchText,validateResult,teamStatus,dependencies} from './orchestrator/team.js';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import {randomUUID} from 'node:crypto';
import {initStore,tree,preview} from './store/state.js';
import {mergeUsage,usageToday} from './store/usage.js';
import {dshLevels} from './adapters/acp-adapter.js';
import {googleThoughtFor} from './adapters/antigravity.js';
import {WriteQueue,inside} from './safety/write-queue.js';
import {jobEmpty} from './safety/job.js';
import {runAgent,discover} from './adapters/index.js';
import {verified,capabilities,policyFor,makeGate,tiers,requireDispatch,dispatchBlocks} from './safety/policy-gate.js';
import {rollbackNative,prepare,collect,applyOne,inspect,budget,verifyReviewVersion} from './safety/snapshot.js';
import {runtimeIssue,efforts} from './adapters/codex-adapter.js';
import {spawn,execFile} from 'node:child_process';
import {seal,storage,prune} from './safety/storage.js';

const clean=s=>String(s).replace(/(Bearer\s+|sk-|eyJ)[\w./=+-]{8,}/gi,'[已隐藏]').replace(/[\w.+-]+@[\w.-]+\.\w+/g,'[已隐藏]').slice(0,8000);
function windowData(w){
 if(!w||!Number.isFinite(w.usedPercent)||!(w.windowDurationMins>0))return null;
 return {usedPercent:w.usedPercent,windowDurationMins:w.windowDurationMins,resetsAt:w.resetsAt??null};
}
function capture(a,type,value){
 if(a.id==='agy'&&type==='googleQuota'&&a.google&&a.identity===value.identity){
  a.google={...a.google,groups:value.groups,updatedAt:value.updatedAt};delete a.quotaError;
 }else if(a.id==='agy'&&type==='googleUsage'){
  const thoughtByModel={...a.google?.thoughtByModel,...value.thoughtByModel};
  a.google={...value,thoughtByModel};a.stale=false;delete a.lastError;delete a.quotaError;
 }else if(a.id==='agy'&&type==='quotaFailure'){
  a.quotaError=clean(value);
 }else if(a.id==='agy'&&type==='googleThought'&&a.google){
  a.google.thoughtByModel[value.model]=value.levels;
 }else if(a.id==='agy'&&type==='googleFailure'){
  a.stale=true;a.lastError=clean(value);
 }else if(type==='imageModels'){
  a.imageModels=value;
 }else if(type==='models'){
  const models=[...new Set(value.filter(v=>typeof v==='string'&&v.length>0&&v.length<=160))];
  if(!models.length)throw Error('未返回可用模型');
  if(['dsapi','sub2api'].includes(a.id))a.stale=false;
  a.models=models;a.updatedAt=Date.now();delete a.lastError;
 }else if(type==='dshLevels'&&a.id==='dsh'){
  a.reasoning=value;
 }else if(type==='efforts'&&a.id==='plus'){
  a.efforts=value;
 }else if(type==='rateLimits'&&a.id==='plus'){
  const primary=windowData(value?.primary),secondary=windowData(value?.secondary);
  if(!primary&&!secondary){a.stale=true;return}
  a.rate={primary,secondary,updatedAt:Date.now()};a.stale=false;
 }else if(type==='rateFailure')a.stale=true;
 else if(type==='identity'&&['plus','agy','sub2api','dsapi'].includes(a.id)){
  if(a.identity!==value){delete a.rate;delete a.google}
  a.identity=clean(value);
 }
}
function finishScan(ex,dir){
 if(!ex.before)return;
 const initial=new Map(ex.before.map(f=>[f.name,f]));
 const changes=[];
 for(const f of tree(dir).filter(x=>!x.folder)){
  const old=initial.get(f.name);
  if(!old||old.size!==f.size||old.modified!==f.modified)changes.push({name:f.name,kind:old?'修改':'新增'});
  initial.delete(f.name);
 }
 for(const name of initial.keys())changes.push({name,kind:'删除'});
 ex.changes=changes;delete ex.before;
}

// 固定命令只返回用户选中的目录，目录登记仍由 openProject 单独校验。
export function browseProject(){
 const shell=path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
 const command=[
  "$ErrorActionPreference='Stop'","Add-Type -AssemblyName System.Windows.Forms",
  "$d=New-Object System.Windows.Forms.FolderBrowserDialog",
  "$d.Description='选择要在工作站中打开的目录'","$d.ShowNewFolderButton=$false",
  "try{if($d.ShowDialog() -eq 'OK'){[Console]::Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($d.SelectedPath)))}}finally{$d.Dispose()}"
 ].join(';');
 return new Promise((resolve,reject)=>execFile(shell,['-NoProfile','-NonInteractive','-STA','-EncodedCommand',Buffer.from(command,'utf16le').toString('base64')],
  {windowsHide:true,timeout:180000},(err,out)=>err?reject(Error('无法打开目录选择器，请粘贴完整路径')):resolve(Buffer.from(out.trim(),'base64').toString('utf8'))));
}
function revealProject(dir){
 return new Promise((resolve,reject)=>{
  const child=spawn(path.join(process.env.SystemRoot,'explorer.exe'),[dir],{windowsHide:false,detached:true,stdio:'ignore'});
  child.once('error',reject);child.once('spawn',()=>{child.unref();resolve({ok:true})});
 });
}
function visibleProject(p){
 const deleted=p.threads.filter(t=>t.deletedAt);
 if(!deleted.length)return p;
 return {...p,threads:p.threads.filter(t=>!t.deletedAt),deletedThreads:deleted.map(t=>({
  id:t.id,deletedAt:t.deletedAt,title:t.messages[0].text.slice(0,48),count:t.messages.length
 }))};
}
export function createApp(home,notify,{tmp=os.tmpdir(),library=path.join(tmp,'工作站项目'),run=runAgent,lookup=discover,checkTree=jobEmpty,approvalTtl,reveal=revealProject,browse=browseProject}={}){
 const {data,project,save,addProject,openProject}=initStore(home,tmp,library);
 const {accounts}=data;
 const googleAccount=accounts.find(a=>a.id==='agy');
 // 旧版可能已将其他模型的超高档存到工位，仅修正后续任务的默认值。
 const legacySlots=data.slots.filter(slot=>slot.account==='agy'&&slot.effort==='xhigh'&&
  googleAccount.models.includes(slot.model)&&!googleThoughtFor(googleAccount.google,slot.model).choices.includes(slot.effort));
 if(legacySlots.length){
  for(const slot of legacySlots)delete slot.effort;
  save();
 }
 const cleared=ex=>checkTree(ex.jobId)&&(!ex.pythonId||checkTree(ex.pythonId))&&(!ex.queryJob||checkTree(ex.queryJob));
 const last=s=>data.executions[s.executionIds?.at(-1)];
 const writeHolds=new Map();
 function updateReviews(){
  writeHolds.clear();
  let global=false;
  for(const step of data.steps){
   if(step.status!=='review')continue;
   const ex=last(step),owner=data.projects.find(p=>p.id===step.project&&!p.removed);
   // 不能证明写入者已退出，或者上一次文件事务未结束，不做局部放行。
   if(!owner||!ex?.ended||!ex.jobId||ex.pendingTree||step.executionIds.some(id=>data.executions[id]?.transaction)){
    global=true;continue;
   }
   const root=path.resolve(owner.dir).toLowerCase();
   for(const p of data.projects){
    const dir=path.resolve(p.dir).toLowerCase();
    if(!p.removed&&(inside(root,dir)||inside(dir,root))){
     if(!writeHolds.has(p.id))writeHolds.set(p.id,[]);
     writeHolds.get(p.id).push(step.id);
    }
   }
  }
  queue.paused=global;
 }
 function requireWrite(id){
  if(writeHolds.has(id))throw Error('本项目有待核对任务，目前仅可只读讨论，不能写入');
 }
 function requireGoogle(){
  if(!googleAccount.identity||googleAccount.stale||googleAccount.overageOffFor!==googleAccount.identity)
   throw Error('请在「账号与额度」中确认当前 Google 账号已关闭超额点数');
 }
 function checkChat(m){
  if(m.mode!=='discuss')requireWrite(m.project);
  if(m.members.some(x=>x.account==='agy'))requireGoogle();
 }
 const checkBinding=({account,model,effort,environment,googleId,providerId})=>{
  const a=accounts.find(x=>x.id===account);
  if(account==='agy'&&(!a?.identity||a.stale||googleId!==a.identity))throw Error('请先刷新 Google 账号并核对工位绑定');
  if(['sub2api','dsapi'].includes(account)&&(!a?.identity||a.stale||providerId!==a.identity))throw Error('请先刷新 API 并核对工位绑定');
  if(!a?.models.includes(model))throw Error('账号或模型不可用，请刷新模型后重新选择');
  if(account==='plus'||account==='sub2api'){
   const allowed=a.efforts?.[model]??efforts;
   if(!efforts.includes(effort??'medium')||!allowed.includes(effort??'medium'))throw Error('不支持所选推理强度，请更新工位设置');
   if(!['standard','science'].includes(environment??'standard'))throw Error('未知 Python 环境');
  }else if(account==='dsh'){
   if(environment!=null||effort!=null&&(!dshLevels.includes(effort)||!a.reasoning?.choices?.includes(effort)))throw Error('请刷新 Harness 并选择可用的推理强度');
  }else if(account==='agy'){
   const {choices}=googleThoughtFor(a.google,model);
   if(environment!=null||effort!=null&&!choices.includes(effort))throw Error('请刷新 Google 账号并选择可用的思考深度');
  }else if(effort!=null||environment!=null)throw Error('当前通道不支持该配置');
  return a;
 };
 let timer,refreshing=null;
 function changed(immediate=false){
  if(immediate){clearTimeout(timer);timer=undefined;save();notify()}
  else timer??=setTimeout(()=>{timer=undefined;save();notify()},150);
 }
 const gate=makeGate(notify,approvalTtl);
 const viewFor=new Map();
 function finalize(ex,dir){
  if(ex.scanPending){collect({home,dir,tmp,ex});seal(home,tmp,ex)}
  else if(ex.before)finishScan(ex,dir);
 }
 const team=id=>data.steps.filter(s=>s.groupId===id);
 const status=id=>teamStatus(team(id),last);
 function enqueue(step,view){
  step.status='queued';step.queuedAt=Date.now();viewFor.set(step.id,view);queue.add(step.id);
 }
 const activeReaders=new Map();
 async function parallel(unit,signal){
   // 所有副本都同步建好并核对版本后，才能同时启动只读客户端。
   let release;
   const barrier=new Promise(resolve=>release=resolve);
   const jobs=unit.map(s=>{
    const abort=new AbortController();activeReaders.set(s.id,abort);
    return executeStep(s.id,AbortSignal.any([signal,abort.signal]),barrier);
   });
   const versions=unit.map(s=>last(s)?.snapshot?.version);
   release(!!versions[0]&&versions.every(v=>v===versions[0])&&unit.every(s=>s.status==='running'));
   const results=await Promise.allSettled(jobs);
   for(const s of unit)activeReaders.delete(s.id);
   const error=results.find(r=>r.status==='rejected');
   if(error)throw error.reason;
 }
 const queue=new WriteQueue(async(id,signal)=>{
  if(chat.has(id))return chat.run(id,signal);
  const cohort=team(id).filter(s=>s.readOnly&&s.status==='queued');
  const unit=cohort.length?cohort:[data.steps.find(s=>s.id===id)];
  const view=viewFor.get(unit[0].id);
  if(cohort.length)await parallel(unit,signal);
  else await executeStep(id,signal);
  const gid=unit[0].groupId;
  if(gid&&!queue.paused&&!writeHolds.has(unit[0].project)){
   const g=status(gid);
   if(g.next&&!g.selected.length){
    enqueue(team(gid).find(s=>s.id===g.next),view);changed(true);
   }
  }
 },id=>{
  if(!writeHolds.size)return true;
  const m=chat.pendingMessage(id);
  if(m)return m.mode==='discuss'||!writeHolds.has(m.project);
  const step=data.steps.find(s=>s.id===id||s.groupId===id);
  return !writeHolds.has(step?.project);
 });
 const media=attachments(home);
 for(const p of data.projects)try{media.collect(p)}catch{/* 清理失败不影响加载项目 */}
 function validateImages(projectId,ids,members){
  if(!Array.isArray(ids)||ids.length>4||new Set(ids).size!==ids.length)throw Error('每条消息最多 4 张不同截图');
  if(ids.length)for(const m of members){
   if(!vision(accounts.find(a=>a.id===m.account),m.model))throw Error(displayName(m.slot)+' 不支持图片，请移除截图或取消点名');
  }
  return ids.map(id=>media.get(projectId,id).info);
 }
 const chat=createChat({data,queue,project,checkBinding,clean,validateImages,viewFor,changed,execute:executeStep,parallel,checkChat});
 async function executeStep(id,signal,barrier){
  const step=data.steps.find(x=>x.id===id);
  const ex={id:randomUUID(),stepId:id,started:Date.now(),logs:[],answer:'',changes:[],status:'running',
    native:!!step.native,readOnly:!!step.readOnly,account:step.account,model:step.model,effort:step.effort,environment:step.environment,billingConfirmed:step.billingConfirmed};
  const account=accounts.find(x=>x.id===step.account);
  step.executionIds.push(ex.id);data.executions[ex.id]=ex;
  step.status='running';changed(true);
  let dir,watch,diskError;
  const controller=new AbortController();
  const combined=AbortSignal.any([signal,controller.signal]);
  const emit=(type,value)=>{
   if(ex.ended)return;
   capture(account,type,value);
   if(type==='delta')ex.answer=(ex.answer+clean(value)).slice(-48000);
   if(type==='session')ex.session=clean(value);
   if(type==='identity'){
    ex.identity=clean(value);
    if(step.account==='plus'){
     step.expectedIdentity??=ex.identity;
     if(step.chatId){
      const msg=currentThread(data.projects.find(p=>p.id===step.project)).messages.find(m=>m.id===step.chatId);
      for(const who of msg.members)if(who.account==='plus')who.expectedIdentity??=ex.identity;
     }
    }
   }
   if(type==='exit')ex.exit=value;
   if(type==='script')(ex.scripts??=[]).push(value);
   if(type==='terminal')(ex.terminals??=[]).push({name:clean(value.name),code:value.code});
   if(type==='effort')ex.sentEffort=value;
   if(type==='usage')ex.usage=mergeUsage(ex.usage,value);
   if(type==='log'){
    ex.logs.push({time:Date.now(),text:clean(value)});
    if(ex.logs.length>120)ex.logs.shift();
   }
   changed();
  };
  try{
   checkBinding(step);
   if(!step.readOnly)requireWrite(step.project);
   if(step.chatId&&step.account==='agy')requireGoogle();
   if(step.chatId&&(account.stale||account.identity!==step.expectedIdentity))throw Error('工位身份变化，已停止派发');
   requireDispatch(step.account,step);
   if(capabilities(step).paid!==!!account.paid)throw Error('计费渠道状态不一致，已停止派发');
   if(account.paid&&!step.billingConfirmed)throw Error('未授权本次按量调用');
   const p=project(step.project),policy=policyFor(step.account,p,step);
   if(!p.testOnly&&(step.permission!=='B-personal'||step.account!=='plus'&&step.externalConfirmed!==true))throw Error('未确认个人项目授权');
   dir=p.dir;
   ex.tier=policy.tier;
   const pendingScans=(writeHolds.get(p.id)||[]).map(id=>data.steps.find(s=>s.id===id))
    .filter(s=>s.project===p.id).map(last).filter(x=>x.direct&&x.scanPending);
   const {work,lockFile}=prepare({native:step.native,readOnly:step.readOnly,home,tmp,dir,ex,scope:policy.scope,projectRoot:p.testOnly?project('demo').dir:dir,pendingScans});
   ex.jobId=ex.id;ex.approvals=[];
   if(!step.native&&(capabilities(step).managed||['plus','sub2api'].includes(step.account))&&run===runAgent)ex.pythonId=randomUUID();
   changed(true);
   if(barrier&&!await barrier)throw Error('未能取得统一的只读版本，未派发');
   const task=structuredClone(step);
   if(step.chatId){
    const thread=currentThread(p),m=thread.messages.find(x=>x.id===step.chatId);
    if(!m||m.status!=='running'||thread.id!==step.threadId||!m.stepIds.includes(id))throw Error('本场已结束');
    combined.throwIfAborted();
    if(step.discussion){
     m.version??=ex.snapshot.version;
     if(m.version!==ex.snapshot.version)throw Error('讨论期间项目已变更，请重新点名');
     ex.discussionBudget={reads:limits.reads,requests:limits.requests};
    }
    task.text=chatPrompt(thread,m,step,data.steps,last,data.executions[step.executionIds.at(-2)]);
    if(m.images?.length){
     if(!vision(account,step.model))throw Error('当前工位不支持图片，未发送');
     task.images=m.images.map(({id})=>{
      const {file,info,bytes}=media.get(p.id,id);
      return ['plus','sub2api'].includes(step.account)?{file}:{mime:info.mime,data:bytes.toString('base64')};
     });
    }
   }
   if(step.groupId)task.text=dispatchText(home,team(step.groupId),step,last,ex);
   const authorize=(action,extra)=>gate.ask({executionId:ex.id,view:viewFor.get(id),project:p.name,
    slot:step.slot,native:!!step.native,identity:ex.identity||account.name,model:step.model,effort:ex.sentEffort||step.effort,environment:step.environment,work},action,extra?AbortSignal.any([combined,extra]):combined,
    ({view,...record})=>{
     if(record.label==='运行隔离 Python 脚本')record.target=record.target.split('\n\n')[0];
     if(record.label==='追加一次 Sub2API 按量请求')record.target=record.target.split('\n\n')[0];
     if(capabilities(step).managed&&record.label.endsWith('确认发送'))record.target='已核对本轮输入 · '+Buffer.byteLength(record.target)+' 字节';
     else if(step.account==='agy'&&!step.native&&!step.managed)record.target=step.attachment?'已选模拟文本 · '+step.attachment:'仅任务文本';
     record.target=clean(record.target);ex.approvals.push(record);changed(true);
    });
   watch=setInterval(()=>{
    try{budget(work,0);budget(home,0)}catch(e){diskError=e;controller.abort()}
   },500);
   combined.throwIfAborted();
   await run({step:task,dir:work,scope:policy.scope,lockFile,authorize,signal:combined,emit,jobId:ex.jobId,pythonId:ex.pythonId});
   step.status='done';
  }catch(e){
   step.status=e.review?'review':'failed';step.error=clean(e.message);
   if(e.auth||step.account==='plus'&&/unauthenticated|unauthorized|login required|not signed in|401 Unauthorized/i.test(e.message)){
    step.status='review';ex.authRequired=true;account.stale=true;
    step.error='订阅登录失效或账号已切换，请在原生客户端重新登录原账号后核对。没有改用付费 API。';
   }
   if(e.pendingTree)ex.pendingTree=true;
   if(e.queryJob)ex.queryJob=e.queryJob;
  }finally{
   clearInterval(watch);viewFor.delete(id);gate.close(ex.id);
   if(diskError){step.status='review';step.error=diskError.message}
   if(signal.aborted){step.status='review';step.error='已中断，请核对变更后再继续'}
   let finalized=false;
   if(ex.jobId&&(ex.pendingTree||!cleared(ex))){
    ex.pendingTree=true;step.status='review';step.error='进程组未确认退出，暂不扫描和交接写锁';
   }else if(dir)try{finalize(ex,dir);finalized=true}
   catch(err){step.status='review';step.error='文件扫描失败：'+clean(err.message)}
   if(finalized&&step.discussion&&step.status==='review'&&ex.snapshot&&!ex.scanPending&&!ex.pendingTree&&
      !ex.authRequired&&!diskError&&!ex.transaction&&!ex.changes.length&&!ex.snapshot.items?.length&&
      (signal.aborted||step.error==='任务超时，请核对现场')){
    step.status=signal.aborted?'cancelled':'failed';
    step.error=signal.aborted?'已停止本次只读发言':'本次只读发言超时';
   }
   if(step.status==='done')try{
    if(step.account==='agy'&&!step.native&&!step.managed&&ex.changes.length)throw Error('模拟分析出现文件变更，已禁止合入');
    if(step.chatId&&step.readOnly)takeHand(ex);
    if(step.chatId&&(ex.exit!==0||step.readOnly&&(!ex.answer.trim()||ex.changes.length)))throw Error('群聊未正常返回，或只读副本出现改动');
    if(step.chatId){
     const finalCodes=new Map((ex.scripts||[]).map(r=>[r.name?.toLowerCase(),r.code]));
     if([...finalCodes.values()].some(code=>code!==0))throw Error('脚本未成功退出，禁止合入');
     if(ex.snapshot.items.some(f=>f.blocked||f.conflict))throw Error('存在受保护变更或冲突，禁止合入');
    }
    validateResult(step,ex);
    if(step.review)verifyReviewVersion(dir,project(step.project).scope,ex);
   }catch(e){step.status='failed';step.error=clean(e.message)}
   ex.ended=Date.now();ex.status=step.status;ex.error=step.error;
   if(step.status==='review')updateReviews();
   changed(true);
  }
 }
 // 重启仅核对受监管的执行，不重发提示、审批或磁盘操作。
 let recoveredRead=false;
 for(const step of data.steps){
  for(const id of step.executionIds||[]){
   const ex=data.executions[id];
   if(ex?.transaction){
    const tx=ex.transaction;
    step.status='review';step.error='上次合入或恢复未完成，请核对 '+tx.name+
     (tx.operationId?' 和同目录保留文件 .ws-held-'+tx.operationId:' 及备份');
   }
  }
  const ex=last(step);
  if(step.status!=='review'||!ex?.jobId||step.archived)continue;
  ex.pendingTree=true;
  try{
   if(!cleared(ex))continue;
   delete ex.pendingTree;
   const interruptedRead=step.discussion&&step.readOnly&&!ex.direct&&ex.scanPending&&ex.status==='review'&&
    ex.error==='服务异常退出，执行未完成'&&!ex.authRequired&&!step.executionIds.some(id=>data.executions[id]?.transaction);
   if(ex.scanPending)finalize(ex,project(step.project).dir);
   if(interruptedRead&&!ex.scanPending&&ex.snapshot?.items?.length===0&&ex.changes?.length===0){
    step.status=ex.status='cancelled';step.error=ex.error='服务已重启，未完成的只读发言可以继续';
    recoveredRead=true;
   }
   ex.ended??=Date.now();
  }catch(e){step.error='现场核对失败：'+clean(e.message)}
 }
 updateReviews();
 if(recoveredRead||queue.paused||writeHolds.size)changed(true);
 function findExecution(id){
  if(!Object.hasOwn(data.executions,id))throw Error('执行记录不存在');
  const ex=data.executions[id],step=data.steps.find(s=>s.id===ex.stepId);
  if(!step||step.archived||!ex.snapshot?.items||!ex.ended||ex.pendingTree||ex.scanPending||ex.pruned)throw Error('当前记录不可合入或回滚');
  return {ex,dir:project(step.project).dir};
 }
 const busy=()=>!!queue.current||queue.pending.length>0||!!refreshing;
 let browsing=false,quotaStarted=false;
 async function idleQuota(){
  if(quotaStarted||busy()||queue.paused)return;
  quotaStarted=true;
  await Promise.all(accounts.filter(a=>['plus','agy'].includes(a.id)).map(async a=>{
   const key=a.id==='plus'?'rate':'google',before=a[key],identity=a.identity;
   if(Date.now()-(before?.updatedAt||0)<300000)return;
   try{
    const temp=fs.mkdtempSync(path.join(tmp,'ws-catalog-')),sample={id:a.id,models:[]};
    await lookup(a.id,temp,(k,v)=>capture(sample,k,v));
    // 自动查询只更新同一账号的额度和图片支持信息，不切换身份、模型、工位或手动刷新的结果。
    if(!sample.identity||sample.identity!==identity||a.identity!==identity||busy()||queue.paused||
      a[key]!==before||sample.stale||!sample[key]||!sample[key].updatedAt)return;
    if(key==='google'&&(!before||!Object.keys(sample.google.groups||{}).length))return;
    if(sample.imageModels)a.imageModels=sample.imageModels;
    a[key]=key==='rate'?sample.rate:{...before,groups:sample.google.groups,updatedAt:sample.google.updatedAt};
    if(key==='google')delete a.quotaError;
    changed(true);
   }catch(e){
    if(key==='google'&&e.quotaUnavailable&&a.identity===identity&&a[key]===before&&!busy()){
     capture(a,'quotaFailure',e.message);changed(true);
    }
   }
  }));
 }
 async function refresh(id){
  const a=accounts.find(x=>x.id===id);
  if(!a)throw Error('未知账号');
  if(busy()||queue.paused)throw Error('请在写入队列空闲后刷新');
  refreshing=id;notify();
  try{
   const dir=fs.mkdtempSync(path.join(tmp,'ws-catalog-'));
   const target=['agy','sub2api','dsapi'].includes(id)?{...structuredClone(a),identity:null,stale:true,models:[]}:a;
   await lookup(id,dir,(type,value)=>capture(target,type,value));
   if(target!==a){
    if(!target.identity||!target.models.length||target.stale)throw Error('未验证账号或模型');
    if(id==='agy'&&target.identity!==a.identity){delete target.overageOffFor;delete a.overageOffFor}
    Object.assign(a,target);delete a.lastError;
    if(id==='agy')delete a.quotaError;
   }
   return {ok:true,models:a.models};
  }catch(e){
   if(id==='agy'&&e.quotaUnavailable)capture(a,'quotaFailure',e.message);
   else{a.lastError=clean(e.message);if(id!=='dsh')a.stale=true}
   throw Error(id==='agy'&&e.quotaUnavailable?a.quotaError:a.lastError);
  }finally{refreshing=null;changed(true)}
 }
 return {
  state:()=>({...data,projects:data.projects.filter(p=>!p.removed).map(visibleProject),tiers,verified,dispatchBlocks,usageToday:usageToday(data),library,paused:queue.paused,writeHolds:Object.fromEntries(writeHolds),refreshing,runtimeIssue:runtimeIssue(),
   googleThought:Object.fromEntries(googleAccount.models.map(model=>[model,googleThoughtFor(googleAccount.google,model)])),
   access:Object.fromEntries(data.slots.map(s=>[s.id,capabilities(s)])),release:'5.3',vision:Object.fromEntries(accounts.map(a=>[a.id,a.models.filter(id=>vision(a,id))])),chatLimits:limits,groups:[...new Set(data.steps.map(s=>s.groupId).filter(Boolean))].map(status),approvals:gate.cards()}),
  files:q=>{const dir=project(q.get('project')).dir;return q.has('name')?preview(dir,q.get('name')):tree(dir)},
  busy,
  connect:view=>{
   const detach=gate.connect(view);
   if(view&&!quotaStarted){
    const attempt=()=>{if(quotaStarted)return;if(!busy()&&!queue.paused)void idleQuota();else timer=setTimeout(attempt,5000).unref()};
    let timer=setTimeout(attempt,800).unref();
    return ()=>{clearTimeout(timer);detach()};
   }
   return detach;
  },
  diff:q=>{
   const {ex,dir}=findExecution(q.get('executionId'));
   return inspect(home,dir,ex,q.get('name'));
  },
  action(k,d,view){
   if(k==='google-consent'){
    if(refreshing||!googleAccount.identity||d.identity!==googleAccount.identity||typeof d.confirmed!=='boolean'||d.confirmed&&googleAccount.stale)
     throw Error('请刷新 Google 身份后重新确认');
    if(d.confirmed)googleAccount.overageOffFor=googleAccount.identity;
    else delete googleAccount.overageOffFor;
    try{changed(true)}catch(e){delete googleAccount.overageOffFor;throw e}
    return {ok:true};
   }
   if(k==='attachment-save')return media.save(project(d.project).id,d);
   if(k==='attachment-read'){
    const {info,bytes}=media.get(project(d.project).id,d.id);
    return {...info,src:'data:'+info.mime+';base64,'+bytes.toString('base64')};
   }
   if(['summary-save','chat-send','chat-next','chat-resume','chat-steer','chat-stop','thread-new'].indexOf(k)>=0){
    if(refreshing&&k!=='chat-stop')throw Error('账号刷新中');
    return chat.action(k,d,view);
   }
   if(k==='reveal'){
    if(Object.keys(d).some(key=>key!=='project'))throw Error('只接受项目编号');
    const p=project(d.project);
    if(p.testOnly||p.kind!=='personal')throw Error('只能打开已登记的个人项目');
    return reveal(p.dir);
   }
   if(k==='storage')return storage(home,tmp,data);
   if(k==='prune'){
    if(refreshing||d.confirmed!==true||!Object.hasOwn(data.executions,d.executionId))throw Error('请在空闲时明确确认清理的记录');
    const owner=data.steps.find(s=>s.id===data.executions[d.executionId].stepId);
    requireWrite(owner?.project);
    if(owner?.groupId&&team(owner.groupId).some(s=>['waiting','running','queued','review'].includes(s.status)))throw Error('协作未结束，保留快照');
    return queue.exclusive(()=>{const result=prune(home,tmp,data.executions[d.executionId]);changed(true);return result});
   }
   if(k==='project-browse'){
    if(browsing)throw Error('已打开目录选择器');
    browsing=true;
    return Promise.resolve().then(browse).then(dir=>({dir})).finally(()=>{browsing=false});
   }
   if(k==='thread-delete'||k==='thread-restore'){
    const p=project(d.project),t=p.threads.find(item=>item.id===d.threadId);
    if(!t||d.confirmed!==true||!t.messages.length)throw Error('请确认目标会话');
    if(k==='thread-restore'){
     if(!t.deletedAt||t.deletedAt!==d.deletedAt)throw Error('回收站已更新，请重新打开');
     delete t.deletedAt;
    }else{
     if(t.deletedAt||d.lastMessageId!==t.messages.at(-1).id||d.current!==(t===currentThread(p)))throw Error('会话已更新，请重新确认');
     if(t.messages.some(m=>['queued','running','paused','stopping'].includes(m.status))||
        data.steps.some(s=>s.project===p.id&&s.threadId===t.id&&['queued','running','waiting','review'].includes(s.status)))
      throw Error('会话仍有任务，请先结束或核对');
     // 保留原始顺序、附件引用与执行记录，恢复时不覆盖正在使用的新会话。
     if(t===currentThread(p)){t.archived=true;p.threads.push(newThread())}
     t.deletedAt=Date.now();
    }
    changed(true);return {ok:true};
   }
   if(k==='project-remove'){
    const p=data.projects.find(p=>p.id===d.project&&!p.removed);
    if(!p||p.kind!=='personal'||d.confirmed!==true)throw Error('只能移除已确认的个人项目');
    if(data.steps.some(s=>s.project===p.id&&['waiting','queued','running','review'].includes(s.status))||
       p.threads.some(t=>t.messages.some(m=>['running','queued','paused','stopping'].includes(m.status))))throw Error('项目仍有任务，请先结束或核对');
    p.removed=true;changed(true);
    try{media.collect(p,true)}catch{/* 仅清理未发送的缓存 */}
    return {ok:true};
   }
   if(k==='project-open'){
    if(refreshing)throw Error('请稍后再试');
    return queue.exclusive(()=>{const result=openProject(d);changed(true);return result});
   }
   if(k==='native-rollback'){
    if(refreshing||d.confirmed!==true)throw Error('请先确认回滚');
    return queue.exclusive(()=>{
     const {ex,dir}=findExecution(d.executionId);
     requireWrite(data.steps.find(s=>s.id===ex.stepId).project);
     if(!ex.direct)throw Error('仅限原生项目');
     const result=rollbackNative(home,dir,ex,()=>changed(true));
     changed(true);return result;
    });
   }
   if(k==='createProject'){
    if(refreshing)throw Error('请在空闲时创建项目');
    return queue.exclusive(()=>{const result=addProject(d);changed(true);return result});
   }
   if(k==='approval')return gate.decide(d,view);
   if(k==='reconcile'){
    if(refreshing||!Array.isArray(d.names)||!d.names.length||d.names.length>200||d.names.some(n=>typeof n!=='string'))throw Error('请选择 1 到 200 个文件');
    if(!['merge','rollback'].includes(d.mode)||d.confirmed!==true)throw Error('需要明确确认');
    return queue.exclusive(()=>{
     const {ex,dir}=findExecution(d.executionId);
     const owner=data.steps.find(s=>s.id===ex.stepId);
     requireWrite(owner.project);
     if(ex.direct)throw Error('原生任务请使用整步回滚');
     if(owner.account==='agy'&&!owner.managed)throw Error('Antigravity 模拟分析不可写回');
     if(d.mode==='merge')policyFor(owner.account,project(owner.project),owner);
     if(owner.readOnly||(owner.chatId||owner.groupId||owner.account!=='plus')&&d.mode==='merge'&&(owner.status!=='done'||last(owner)!==ex))throw Error('只读、未成功或过期的步骤不能合入');
     const results=[];
     for(const name of new Set(d.names)){
      const tx={name,mode:d.mode,at:Date.now(),operationId:randomUUID()};
      ex.transaction=tx;changed(true);
      try{
       applyOne({home,dir,ex,name,mode:d.mode,operationId:tx.operationId});tx.ok=true;
      }catch(e){tx.ok=false;tx.error=clean(e.message)}
      (ex.operations??=[]).push(tx);results.push(tx);
      delete ex.transaction;changed(true);
     }
     return {results};
    });
   }
   const slot=data.slots.find(s=>s.id===d.slot);
   const step=data.steps.find(s=>s.id===d.id);
   if(k==='team'||k==='advance'){
    requireWrite(k==='team'?d.project:step?.project);
    if(queue.paused||refreshing||queue.pending.length>=12)throw Error('队列待核对、已满或正在刷新');
    if(k==='team'){
     const steps=planTeam(d,project(d.project),data.slots,checkBinding,clean);
     for(const s of steps)s.expectedIdentity=accounts.find(a=>a.id===s.account).identity;
     if(queue.pending.length+steps.length>12)throw Error('队列已满');
     data.steps.push(...steps);
     for(const s of steps)if(s.status==='queued'){
      viewFor.set(s.id,view);if(!s.readOnly||s.index===0)queue.add(s.readOnly?s.groupId:s.id);
     }
     changed(true);return {id:steps[0].groupId};
    }
    if(!step?.groupId||step.archived||step.status!=='waiting'||d.confirmed!==true)throw Error('请确认等待中的步骤');
    const g=status(step.groupId);
    if(g.next!==step.id)throw Error(g.message);
    if(JSON.stringify(g.selected)!==JSON.stringify(d.selected))throw Error('已选版本有变化，请重新确认');
    if(!project(step.project).testOnly&&d.personalConfirmed!==true)throw Error('请确认个人项目协作范围');
    checkBinding(step);requireDispatch(step.account,step);policyFor(step.account,project(step.project),step);
    enqueue(step,view);changed(true);return {id:step.id};
   }
   if(k==='refresh')return refresh(d.account);
   if(k==='bind'){
    if(!slot)throw Error('未找到工位');
    requireDispatch(d.account,d);
    checkBinding(d);delete slot.native;if(d.native===true)slot.native=true;slot.account=d.account;slot.model=d.model;
    delete slot.googleId;delete slot.analysisOnly;delete slot.managed;delete slot.providerId;delete slot.search;
    if(slot.account==='agy'){slot.googleId=d.googleId;if(d.managed===true||d.native===true)slot.managed=true;else slot.analysisOnly=true}
    if(['dsapi','sub2api'].includes(slot.account))slot.providerId=d.providerId;
    if(slot.account==='plus'&&slot.native&&d.search===true)slot.search=true;
    if(['plus','sub2api'].includes(slot.account)){
     slot.effort=d.effort??'medium';slot.environment=d.environment??'standard';
    }else{
     delete slot.effort;delete slot.environment;
     if(slot.account==='dsh'&&d.effort!=null)slot.effort=d.effort;
     if(slot.account==='agy'&&d.effort!=null)slot.effort=d.effort;
    }
   }else if(k==='submit'||k==='retry'){
    if(queue.paused||refreshing)throw Error('队列待核对或正在刷新账号');
    if(queue.pending.length>=12)throw Error('队列已满，请稍候');
    const retry=k==='retry';
    if(!retry&&slot?.native)throw Error('原生工位请使用新版群聊');
    if(retry){
     if(step?.chatId)throw Error('请在群聊重新点名并确认预算');
     if(!step||step.archived||!['failed','cancelled'].includes(step.status)||(!last(step)&&!step.groupId)||(last(step)?.id??null)!==d.executionId)throw Error('当前执行记录不能重试');
    }else{
     if(!slot||typeof d.text!=='string'||!d.text.trim()||d.text.length>4000)throw Error('请选择成员并输入 1 至 4000 字的任务');
     if(d.account!==slot.account||d.model!==slot.model)throw Error('工位绑定已变更，请刷新确认');
     if(slot.account==='agy'&&(slot.googleId!==d.googleId||slot.managed!==d.managed))throw Error('Google 账号已变化，请重新确认');
     if(['dsapi','sub2api'].includes(slot.account)&&(slot.providerId!==d.providerId||d.effort!==slot.effort||d.environment!==slot.environment))throw Error('API 绑定已变化，请重新确认');
     if(slot.account==='dsh'&&d.effort!==slot.effort)throw Error('Harness 推理强度已变化，请重新确认');
     if(d.effort!==undefined&&d.effort!==slot.effort||d.environment!==undefined&&d.environment!==slot.environment)throw Error('工位配置已变更，请刷新确认');
    }
    if(retry&&step.groupId){
     const {selected}=dependencies(team(step.groupId),step,last);
     if(JSON.stringify(selected)!==JSON.stringify(d.selected))throw Error('请核对交接版本后重试');
    }
    const account=checkBinding(retry?step:slot),p=project(retry?step.project:d.project);
    requireWrite(p.id);
    const policy=policyFor(account.id,p,retry?step:slot);
    requireDispatch(account.id,retry?step:slot);
    if(!p.testOnly&&d.personalConfirmed!==true)throw Error('个人项目每次发送前须确认数据使用范围');
    if(!p.testOnly&&account.id!=='plus'&&d.externalConfirmed!==true)throw Error('请确认本次项目内容的外发范围');
    if(account.paid&&d.billingConfirmed!==true)throw Error(account.name+' 按量调用需要单次确认');
    const item=retry?step:{id:randomUUID(),project:p.id,slot:slot.id,model:slot.model,account:slot.account,permission:policy.tier+(p.testOnly?'-test':'-personal'),text:clean(d.text.trim()),created:Date.now(),executionIds:[]};
    if(account.id==='agy'&&!retry){
     item.googleId=slot.googleId;if(slot.managed)item.managed=true;else item.analysisOnly=true;
     if(slot.effort!=null)item.effort=slot.effort;
     if(!slot.managed&&d.attachment!=null){
      const file=preview(p.dir,d.attachment);
      if(typeof file.text!=='string'||Buffer.byteLength(file.text)>16384||file.text.includes('\0'))throw Error('仅允许 16 KiB 以内的模拟文本附件');
      item.attachment=file.name;
     }
    }
    if(['dsapi','sub2api'].includes(account.id)&&!retry){item.providerId=slot.providerId;item.expectedIdentity=slot.providerId}
    if(account.id==='dsh'&&!retry)item.effort=slot.effort;
    if(['plus','sub2api'].includes(account.id)){
     item.expectedIdentity??=(retry?last(item)?.identity:undefined)??account.identity;
     item.effort??=retry?'medium':slot.effort??'medium';
     item.environment??=retry?'standard':slot.environment??'standard';
    }
    item.externalConfirmed=!p.testOnly&&d.externalConfirmed===true;
    item.status='queued';item.billingConfirmed=!!account.paid;item.queuedAt=Date.now();
    delete item.error;delete item.reviewed;
    if(!retry)data.steps.push(item);
    viewFor.set(item.id,view);changed(true);queue.add(item.id);return {id:item.id};
   }else if(k==='cancel'&&step){
    if(step.chatId)return chat.action('chat-stop',{project:step.project,id:step.chatId,threadId:step.threadId},view);
    if(step.status==='waiting'){
     for(const s of team(step.groupId))if(s.status==='waiting'&&s.index>=step.index)s.status='cancelled';
     changed(true);return {ok:true};
    }
    if(activeReaders.has(step.id)){activeReaders.get(step.id).abort();return {ok:true}}
    if(step.readOnly&&queue.pending.includes(step.groupId)){
     queue.cancel(step.groupId);
     for(const s of team(step.groupId))if(s.readOnly&&s.status==='queued'){s.status='cancelled';viewFor.delete(s.id)}
    }else if(queue.cancel(step.id)==='removed'){step.status='cancelled';viewFor.delete(step.id)}
   }else if(k==='ack'&&step?.status==='review'){
    const ex=last(step);
    if(queue.current||ex?.jobId&&!cleared(ex))throw Error('进程组仍在运行或核验失败，队列保持暂停');
    if((ex?.before||ex?.scanPending)&&!step.archived)finalize(ex,project(step.project).dir);
    for(const id of step.executionIds||[]){
     const run=data.executions[id];
     if(run?.transaction){
      (run.operations??=[]).push({...run.transaction,ok:false,error:'异常退出，结果待人工核实'});
      delete run.transaction;
     }
    }
    if(ex){delete ex.pendingTree;ex.ended??=Date.now()}
    step.status='cancelled';step.reviewed=Date.now();
    updateReviews();changed(true);
    if(!queue.paused)queue.resume();
   }else throw Error('无效操作');
   changed(true);return {ok:true};
  }
 };
}

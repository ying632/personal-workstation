import './project-temp.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {jobEmpty,stopJob,jobHost,launchJob} from '../src/safety/job.js';
import {once} from 'node:events';
import {spawn,execFileSync} from 'node:child_process';
import {setTimeout as wait} from 'node:timers/promises';
import {createApp} from '../src/workstation.js';
import {nativeApproval,makeGate} from '../src/safety/policy-gate.js';
import {antigravity,oauthIdentity,parseQuota} from '../src/adapters/antigravity.js';
const models=['gpt-6.3-astra','deepseek-flash','gpt-6.3-astra','gemini-4-neon'];
const accounts=['plus','dsh','sub2api','agy'];
async function setup(handler=async()=>{}){
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'v5-unit-')),dir=path.join(tmp,'existing'),home=path.join(tmp,'store');
 fs.mkdirSync(dir);const file=f=>path.join(dir,f);
 fs.writeFileSync(file('doc.txt'),'old');
 const calls=[];
 const app=createApp(home,()=>{},{tmp,checkTree:()=>true,lookup:async(id,d,emit)=>{
  emit('identity',id+'-demo');emit('models',id==='agy'?[models[3],'gemini-4-carbon','claude-opus-5-5','claude-sonnet-5-5','gemini-4-hydrogen','gemini-helium']:[models[accounts.indexOf(id)]]);
  if(id==='agy')emit('googleUsage',{groups:{}});
 },run:async c=>{calls.push(c);await handler(c);c.emit('delta','结果-'+c.step.slot+'-'+c.step.round+' @3');c.emit('exit',0)}});
 const state=()=>app.state(),project=app.action('project-open',{dir,confirmed:true}).id;
 for(const [i,account] of accounts.entries()){
  if(i)await app.action('refresh',{account});
  app.action('bind',{slot:i+1,account,model:models[i],native:true,...i===2?{providerId:'sub2api-demo'}:i===3?{googleId:'agy-demo'}:{}});
 }
 app.action('google-consent',{identity:'agy-demo',confirmed:true});
 const threadId=state().projects.at(-1).threads.at(-1).id;
 const members=ids=>ids.map(slot=>{const s=state().slots[slot-1],a=state().accounts.find(x=>x.id===s.account);return {...s,slot,identity:a.identity,billingConfirmed:!!a.paid,externalConfirmed:true}});
 const send=(ids,d={})=>app.action('chat-send',{project,threadId,mode:'execute',direct:true,members:members(ids),text:'sample',confirmed:true,personalConfirmed:true,googleConfirmed:true,executionRequests:10,...d});
 const idle=async()=>{for(let i=0;i<400;i++){if(!app.busy())return;await wait(20)}assert.fail('timeout')};
 const runs=()=>Object.values(state().executions);
 const undo=(i=0)=>app.action('native-rollback',{executionId:runs()[i].id,confirmed:true}).results;
 return {app,dir,home,tmp,file,state,project,threadId,calls,send,idle,runs,undo};
}
test('扫描失败只锁本项目，重启后讨论副本不进入新输出目录，原件与核对记录保留',async t=>{
 const a=await setup(async({step,dir})=>{
  if(step.readOnly){
   assert.ok(!fs.existsSync(path.join(dir,'outputs','temp-run')));
   assert.ok(fs.existsSync(path.join(dir,'outputs','prior','sample.txt')));
   assert.notEqual(dir,a.dir);return;
  }
  if(step.project==='demo')return;
  fs.mkdirSync(a.file('outputs/temp-run'));
  fs.symlinkSync(path.join(a.tmp,'external'),a.file('outputs/temp-run/cache'),'junction');
 });
 t.after(()=>fs.rmSync(a.tmp,{recursive:true,force:true}));
 fs.mkdirSync(path.join(a.tmp,'external'));
 fs.mkdirSync(a.file('outputs/prior'),{recursive:true});
 fs.writeFileSync(a.file('outputs/prior/sample.txt'),'safe');
 a.send([1]);await a.idle();
 const review=a.state().steps[0];
 assert.equal(review.status,'review');assert.match(review.error,/链接/);
 assert.equal(a.state().paused,false);assert.throws(()=>a.send([1]),/仅可只读/);
 assert.throws(()=>a.app.action('ack',{id:review.id}),/链接/);
 a.send([1],{mode:'discuss',executionRequests:undefined});await a.idle();
 assert.equal(a.state().steps.at(-1).status,'done',a.state().steps.at(-1).error);
 assert.ok(a.runs().at(-1).snapshot.excluded.includes('outputs/temp-run'));
 const demo=a.state().projects.find(p=>p.id==='demo');
 a.send([1],{project:'demo',threadId:demo.threads.at(-1).id});await a.idle();
 assert.equal(a.state().steps.at(-1).status,'done');
 const reopened=createApp(a.home,()=>{},{tmp:a.tmp,checkTree:()=>true,run:()=>assert.fail()});
 assert.equal(reopened.state().paused,false);
 assert.deepEqual(reopened.state().writeHolds,{[a.project]:[review.id]});
 assert.ok(fs.lstatSync(a.file('outputs/temp-run/cache')).isSymbolicLink());
});
test('Google 确认按身份持久化，撤销、伪造、切换身份时拒绝派发',async t=>{
 const a=await setup();t.after(()=>fs.rmSync(a.tmp,{recursive:true,force:true}));
 const current=app=>app.state().accounts.find(x=>x.id==='agy');
 const reload=()=>createApp(a.home,()=>{},{tmp:a.tmp,checkTree:()=>true,run:()=>assert.fail(),lookup:async(id,dir,emit)=>{
  emit('identity','changed');emit('models',[models[3]]);emit('googleUsage',{groups:{}});
 }});
 assert.equal(current(reload()).overageOffFor,'agy-demo');
 const save=(identity,confirmed)=>a.app.action('google-consent',{identity,confirmed});
 assert.throws(()=>save('wrong',true));assert.throws(()=>save('agy-demo','yes'));
 save('agy-demo',false);assert.throws(()=>a.send([4]),/账号与额度/);
 assert.equal(a.state().steps.length,0);assert.equal(a.calls.length,0);
 save('agy-demo',true);a.send([4]);save('agy-demo',false);
 await a.idle();assert.equal(a.calls.length,0);
 assert.equal(a.state().steps.at(-1).status,'failed');
 assert.match(a.state().steps.at(-1).error,/账号与额度/);
 save('agy-demo',true);
 const other=reload();await other.action('refresh',{account:'agy'});
 assert.equal(current(other).identity,'changed');assert.equal(current(other).overageOffFor,undefined);
});
test('V1 已有目录登记、去重、保护系统及工作站、排除大文件与依赖',async()=>{
 const a=await setup();
 const open=dir=>a.app.action('project-open',{dir,confirmed:true});
 assert.equal(open(a.dir).id,a.project);
 for(const dir of [path.parse(a.dir).root,process.env.SystemRoot,a.home,a.tmp,process.cwd()])assert.throws(()=>open(dir));
 fs.mkdirSync(a.file('node_modules'));fs.writeFileSync(a.file('node_modules/pkg'),'dep');
 fs.writeFileSync(a.file('large.bin'),'');fs.truncateSync(a.file('large.bin'),51*1024*1024);
 a.send([1]);await a.idle();assert.equal(a.calls[0].dir,a.dir);
 assert.deepEqual(a.runs()[0].snapshot.excluded.sort(),['large.bin','node_modules']);
 assert.equal(a.runs()[0].changes.length,0);
});
test('V2 V3 四人只读并行、逐个互评，暂停和旧页面拒绝直写',async()=>{
 const a=await setup();
 assert.throws(()=>a.send([1],{direct:false}));assert.throws(()=>a.send([]));
 const {id}=a.send([1,2,3,4],{mode:'discuss',executionRequests:undefined,pause:true,rounds:2});
 await a.idle();assert.equal(a.calls.length,4);
 a.app.action('chat-next',{project:a.project,threadId:a.threadId,id,completed:1});await a.idle();
 assert.equal(a.calls.length,8);
 for(const c of a.calls){assert.notEqual(c.dir,a.dir);assert.equal(c.step.readOnly,true)}
 assert.match(a.calls.at(-1).step.text,/结果-3-2/);
 assert.equal(fs.readFileSync(a.file('doc.txt'),'utf8'),'old');
});
test('V4 V6 直接新增、改写、删除，Git 暂存与未暂存各自恢复',async()=>{
 const git=(...args)=>execFileSync('git',args,{cwd:a.dir,windowsHide:true,encoding:'utf8',stdio:['ignore','pipe','pipe']});
 const a=await setup(async({dir})=>{
  fs.writeFileSync(path.join(dir,'doc.txt'),'generated');fs.mkdirSync(a.file('new'));
  fs.writeFileSync(a.file('new/data.txt'),'data');fs.unlinkSync(a.file('gone.txt'));git('add','-A');
 });
 git('init','-q');git('config','core.autocrlf','false');git('add','doc.txt');
 git('-c','user.email=test@example.invalid','-c','user.name=Test','commit','-qm','base');
 fs.writeFileSync(a.file('doc.txt'),'staged');git('add','doc.txt');fs.writeFileSync(a.file('doc.txt'),'manual');fs.writeFileSync(a.file('gone.txt'),'present');
 const before=git('status','--porcelain');a.send([1]);await a.idle();
 const ex=a.runs()[0];assert.equal(ex.status,'done',ex.error);assert.equal(ex.changes.length,3);
 assert.throws(()=>a.app.action('reconcile',{mode:'merge',executionId:ex.id,names:['doc.txt'],confirmed:true}));
 assert.ok(a.undo().every(r=>r.ok));assert.equal(git('status','--porcelain'),before);assert.equal(git('show',':doc.txt'),'staged');
 assert.equal(fs.readFileSync(a.file('doc.txt'),'utf8'),'manual');assert.ok(!fs.existsSync(a.file('new')));
 assert.throws(()=>a.undo());
});
test('V5 原生协议只批准一次，断开、超时、错误窗口与持久授权均拒绝',async()=>{
 const cmd=nativeApproval('item/commandExecution/requestApproval',{command:'python sim.py'},'.');
 assert.equal(cmd.allow.decision,'accept');assert.equal(cmd.result.decision,'decline');
 const acp=options=>nativeApproval('session/request_permission',{options,toolCall:{title:'edit',rawInput:{path:'a'}}},'.');
 assert.ok(!acp([{kind:'allow_always',optionId:'forever'}]).allow);
 assert.equal(acp([{kind:'allow_once',optionId:'once'}]).allow.outcome.optionId,'once');
 const gate=makeGate(()=>{},50),disconnect=gate.connect('w');
 const ask=()=>gate.ask({view:'w',executionId:'a'},{canAllow:true,label:'edit'},new AbortController().signal,()=>{});
 const first=ask(),reply={id:gate.cards()[0].id,executionId:'a',allow:true};
 assert.throws(()=>gate.decide(reply,'other'));gate.decide(reply,'w');assert.equal(await first,true);assert.throws(()=>gate.decide(reply,'w'));
 assert.equal(await ask(),false);const last=ask();disconnect();assert.equal(await last,false);
});
test('V6 V7 原生执行单写，后一个读到前一个产出，回滚保护后续手改',async()=>{
 const seen=[];
 const a=await setup(async c=>{
  seen.push(fs.readFileSync(a.file('doc.txt'),'utf8'));await wait(25);
  fs.writeFileSync(a.file('doc.txt'),'by'+c.step.slot);
 });
 a.send([1,3]);await a.idle();assert.deepEqual(seen,['old','by1']);
 assert.equal(a.undo(0)[0].ok,false);assert.equal(a.undo(1)[0].ok,true);
 fs.writeFileSync(a.file('doc.txt'),'later');assert.equal(a.undo(0)[0].ok,false);
 assert.equal(fs.readFileSync(a.file('doc.txt'),'utf8'),'later');
});
test('V7 原生任务中断，保存未完成变更、核对后允许回滚，不启动后续工位',async()=>{
 const a=await setup(async c=>{fs.writeFileSync(a.file('doc.txt'),'partial');await wait(5000,null,{signal:c.signal})});
 const {id}=a.send([1,3]);await wait(50);
 a.app.action('chat-stop',{project:a.project,threadId:a.threadId,id});await a.idle();
 assert.equal(a.calls.length,1);assert.equal(a.state().paused,false);
 assert.deepEqual(a.state().writeHolds[a.project],[a.state().steps[0].id]);
 assert.throws(()=>a.send([1]),/仅可只读/);
 assert.throws(()=>a.undo(),/仅可只读/);
 a.app.action('ack',{id:a.state().steps[0].id});assert.ok(a.undo()[0].ok);
 assert.equal(fs.readFileSync(a.file('doc.txt'),'utf8'),'old');
});
test('Windows 监管器保护超过 260 字符的路径，退出后释放文件',async t=>{
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'ws-long-'));
 t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
 const deep=path.join(tmp,...Array(10).fill('abcdefghijklmnopqrstuvwxyz1234'));
 fs.mkdirSync(deep,{recursive:true});
 const file=path.join(deep,'中文 样本.txt'),lease=path.join(deep,'lease.txt');
 fs.writeFileSync(file,'保留');fs.writeFileSync(lease,file);
 const cp=launchJob(randomUUID(),process.execPath,['-e',
  "const fs=require('fs');try{fs.writeFileSync(process.argv[1],'changed');process.exitCode=2}catch(e){if(!['EPERM','EBUSY','EACCES'].includes(e.code))throw e}",file],
  {cwd:tmp,env:{...process.env,WS_READ_LEASE:lease}});
 cp.stdin.end();assert.equal((await once(cp,'close'))[0],0);
 assert.equal(fs.readFileSync(file,'utf8'),'保留');fs.writeFileSync(file,'released');
});
test('临时浏览器数据不复制，原件仍锁定，其他产物及版本核对不受影响',async t=>{
 const profile='outputs/ws-dev-ab12XY/Google/Chrome/User Data',sample=profile+'/Default/cache.dat';
 const keep='outputs/ws-dev-ab12XY/result.txt';
 const a=await setup(async({dir,lockFile,step})=>{
  assert.ok(fs.readFileSync(lockFile,'utf8').split('\n').includes(a.file(sample)));
  assert.equal(fs.existsSync(path.join(dir,profile)),!step.readOnly);
  assert.equal(fs.readFileSync(path.join(dir,keep),'utf8'),'output');
 });
 t.after(()=>fs.rmSync(a.tmp,{recursive:true,force:true}));
 fs.mkdirSync(path.dirname(a.file(sample)),{recursive:true});
 fs.writeFileSync(a.file(sample),'cache');fs.writeFileSync(a.file(keep),'output');
 a.send([4],{mode:'discuss',executionRequests:undefined});await a.idle();
 a.send([4]);await a.idle();
 assert.equal(a.calls.length,2);
 for(const ex of a.runs()){
  assert.equal(ex.status,'done',ex.error);assert.equal(ex.changes.length,0);
  const backup=path.join(a.home,'snapshots',ex.id,'before');
  assert.equal(fs.existsSync(path.join(backup,sample)),false);
  assert.equal(fs.readFileSync(path.join(backup,keep),'utf8'),'output');
 }
 fs.symlinkSync(a.tmp,a.file(profile+'/alias'),'junction');
 a.send([4]);await a.idle();assert.equal(a.calls.length,2);
 assert.match(a.state().steps.at(-1).error,/链接/);
});
test('V7 Windows Job 实测主动停止与宿主强关均清空下级进程',async()=>{
 jobHost();
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'v5-job-'));
 const job=new URL('../src/safety/job.js',import.meta.url).href;
 const worker=path.join(tmp,'worker.cjs'),beat=path.join(tmp,'heartbeat.cjs');
 fs.writeFileSync(worker,"require('node:child_process').spawn(process.execPath,['heartbeat.cjs',process.argv[2]],{windowsHide:true});setInterval(()=>{},500);");
 fs.writeFileSync(beat,"setInterval(()=>require('node:fs').appendFileSync(process.argv[2],'x'),60)");
 for(const hard of [false,true]){
  const id=randomUUID(),mark=path.join(tmp,id);
  const owner=spawn(process.execPath,['--input-type=module','-e',
   "import {launchJob} from '"+job+"';launchJob('"+id+"',process.execPath,['worker.cjs','"+id+"'],{cwd:process.cwd()});setInterval(()=>{},500);"
  ],{cwd:tmp,windowsHide:true,stdio:'ignore'});
  try{
   for(let n=0;n<120&&!fs.existsSync(mark);n++)await wait(50);
   assert.ok(fs.existsSync(mark));assert.equal(jobEmpty(id),false);
   if(hard)owner.kill();else stopJob(id);
   for(let n=0;n<50&&!jobEmpty(id);n++)await wait(100);
   assert.ok(jobEmpty(id));
   const count=fs.statSync(mark).size;await wait(250);assert.equal(fs.statSync(mark).size,count);
  }finally{if(!owner.killed)owner.kill();if(!jobEmpty(id))stopJob(id)}
 }
});
test('V8 实时切换 Google 思考深度与 Plus 默认联网设置',async()=>{
 const gid=oauthIdentity('Signed in as u@example.invalid (Google OAuth).');
 const groups=parseQuota({status:'SUCCESS',command:{data:{groups:['gemini','3p'].map(key=>({
  buckets:['5h','weekly'].map(window=>({id:key+'-'+window,window,remaining_fraction:0.8,reset_time:'2027-01-01T00:00:00Z'}))
 }))}}});
 const makeAgy=(effort)=>{
  const setCalls=[],events=[];
  let curModel='gemini-4-neon',curThought='high',onmsg;
  const cfg=()=>[{id:'mode',currentValue:'default'},
   {id:'model',currentValue:curModel,options:[{value:'gemini-4-neon',name:'Neon'},{value:'gemini-4-hydrogen',name:'Hydrogen'}]},
   {id:'thought_level',currentValue:curThought,options:['low','medium','high','xhigh'].map(value=>({value,name:value}))}];
  const params={step:{googleId:gid,model:'gemini-4-hydrogen',native:true,readOnly:false,effort,text:'hi'},dir:'temp',
   google:{identity:gid,groups,updatedAt:Date.now()},verifyAccount:async()=>{},checkRules:()=>{},authorize:async()=>true,
   emit:(k,v)=>events.push([k,v]),onEvent:f=>onmsg=f,onCancel(){},isAborted:()=>false,send(){},
   call:async(k,p,ms)=>{
    if(k==='session/prompt')assert.equal(ms,null,'Google 原生执行不设整轮时限');
    if(k==='initialize')return {protocolVersion:1,agentInfo:{version:'1.6.6'},authMethods:[{id:'oauth-personal'}],agentCapabilities:{sessionCapabilities:{close:{}}}};
    if(k==='session/new')return {sessionId:'s',configOptions:cfg(),_meta:{antigravity:{tier:{id:'g1-pro-tier'}}}};
    if(k==='session/set_config_option'){
     setCalls.push([p.configId,p.value]);
     if(p.configId==='model')curModel=p.value;
     if(p.configId==='thought_level')curThought=p.value;
     return {configOptions:cfg()};
    }
    if(k==='session/prompt'){onmsg('session/update',{sessionId:'s',update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:'ok'}}});return {stopReason:'end_turn'}}
   }};
  return {params,setCalls,events};
 };
 const ok=makeAgy('xhigh');
 await antigravity(ok.params);
 assert.deepEqual(ok.setCalls,[['model','gemini-4-hydrogen'],['thought_level','xhigh']]);
 assert.deepEqual(ok.events.find(([k])=>k==='effort'),['effort','xhigh']);
 assert.deepEqual(ok.events.find(([k])=>k==='googleUsage')[1].thoughtLevels,{choices:['low','medium','high','xhigh'],current:'high'});
 assert.equal(ok.events.find(([k])=>k==='googleUsage')[1].thoughtByModel['gemini-4-neon'].current,'high');
 assert.equal(ok.events.find(([k])=>k==='googleThought')[1].model,'gemini-4-hydrogen');
 const bad=makeAgy('invalid');
 await assert.rejects(antigravity(bad.params),/不支持所选思考深度/);
 const a=await setup();
 a.app.action('bind',{slot:1,account:'plus',model:'gpt-6.3-astra',native:true,effort:'high',environment:'standard',search:true});
 assert.equal(a.state().slots[0].search,true);assert.equal(a.state().slots[0].effort,'high');
 a.app.action('bind',{slot:1,account:'plus',model:'gpt-6.3-astra',native:true,effort:'low',environment:'standard',search:false});
 assert.equal(a.state().slots[0].search,undefined);assert.equal(a.state().slots[0].effort,'low');
 a.app.action('bind',{slot:4,account:'agy',model:'gemini-4-neon',native:true,googleId:'agy-demo',effort:'xhigh'});
 assert.equal(a.state().slots[3].effort,'xhigh');
 assert.throws(()=>a.app.action('bind',{slot:4,account:'agy',model:'gemini-4-neon',native:true,googleId:'agy-demo',effort:'max'}),/思考深度/);
 a.app.action('bind',{slot:4,account:'agy',model:'gemini-4-neon',native:true,googleId:'agy-demo'});
 assert.equal(a.state().slots[3].effort,undefined);
});
test('V9 Google 按模型验证档位，拒绝不兼容的绑定及旧工位入队',async()=>{
 const a=await setup();
 const bind=(model,effort)=>a.app.action('bind',{slot:4,account:'agy',native:true,googleId:'agy-demo',model,effort});
 for(const model of ['gemini-4-neon','gemini-4-hydrogen','gemini-helium']){
  bind(model,'xhigh');assert.equal(a.state().slots[3].effort,'xhigh');
 }
 for(const model of ['gemini-4-carbon','claude-opus-5-5','claude-sonnet-5-5']){
  assert.deepEqual(a.state().googleThought[model].choices,['low','medium','high']);
  bind(model,'high');
  assert.throws(()=>bind(model,'xhigh'),/思考深度/);
  assert.equal(a.state().slots[3].effort,'high');
 }
 const google=a.state().accounts.find(x=>x.id==='agy').google;
 google.thoughtByModel['gemini-4-neon']={choices:['low','high'],current:'high'};
 assert.throws(()=>bind('gemini-4-neon','xhigh'),/思考深度/);
 bind('gemini-helium','xhigh');
 bind('gemini-4-carbon','low');
 a.state().slots[3].effort='xhigh';
 assert.throws(()=>a.send([4]),/思考深度/);
 assert.equal(a.state().steps.length,0);
 assert.equal(a.calls.length,0);
});
test('V10 重启清理旧版 Carbon 超高档，保留兼容档和 Plus 默认联网',async()=>{
 const a=await setup();
 const file=path.join(a.home,'state.json');
 const data=JSON.parse(fs.readFileSync(file,'utf8'));
 data.slots[0].search=true;
 data.slots[2]={...data.slots[3],id:3,model:'gemini-helium',effort:'xhigh'};
 Object.assign(data.slots[3],{model:'gemini-4-carbon',effort:'xhigh'});
 fs.writeFileSync(file,JSON.stringify(data));
 const reopened=createApp(a.home,()=>{},{tmp:a.tmp,checkTree:()=>true});
 for(const {slots} of [reopened.state(),JSON.parse(fs.readFileSync(file,'utf8'))]){
  assert.equal(slots[0].search,true);
  assert.equal(slots[2].effort,'xhigh');
  assert.equal(slots[3].model,'gemini-4-carbon');
  assert.equal(slots[3].effort,undefined);
 }
});

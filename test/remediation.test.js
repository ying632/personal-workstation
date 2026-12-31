import './project-temp.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as sleep} from 'node:timers/promises';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createApp} from '../src/workstation.js';
import {runTransport} from '../src/adapters/index.js';
import {officialModels} from '../src/adapters/acp-adapter.js';
import {runtimePath} from '../src/adapters/codex-adapter.js';
import {jobEmpty} from '../src/safety/job.js';
import {makeGate} from '../src/safety/policy-gate.js';
const tmp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'ws-15-'));
const payload={project:'demo',slot:1,account:'plus',model:'gpt-6.1-sol',text:'test'};
const until=async f=>{for(let i=0;i<600;i++){if(f())return;await sleep(25)}assert.fail('等待超时')};
const script=path.resolve(import.meta.dirname,'../验收/阶段1.5/heartbeat.mjs');
test('工作站进程意外退出时，监管器停止写入子进程',{skip:process.platform!=='win32'},async()=>{
 const dir=tmp(),job=randomUUID(),pulse=path.join(dir,'pulse.txt');
 const parent=spawn(process.execPath,['--input-type=module','-e',`
  import {launchJob} from '${new URL('../src/safety/job.js',import.meta.url).href}';
  const cp=launchJob(process.argv[1],process.execPath,[process.argv[2],'writer'],{});
  process.stdin.once('data',()=>process.exit(0));
  setTimeout(()=>process.exit(1),10000);
 `,job,script],{cwd:dir,windowsHide:true,stdio:['pipe','ignore','ignore']});
 await until(()=>fs.existsSync(pulse));assert.ok(!jobEmpty(job));
 const exit=once(parent,'exit');parent.stdin.end('x');await exit;
 await until(()=>jobEmpty(job));
 const size=fs.statSync(pulse).size;await sleep(550);
 assert.equal(fs.statSync(pulse).size,size);
});
for(const mode of ['abort','timeout','drop']){
 test('Windows Job 实测：'+mode+' 后无残留写入',{skip:process.platform!=='win32'},async()=>{
  const dir=tmp(),jobId=randomUUID(),abort=new AbortController(),pulse=path.join(dir,'pulse.txt');
  const running=runTransport({dir,jobId,exe:process.execPath,args:[script,mode],step:{account:'plus',text:'test',readOnly:false},signal:abort.signal,emit:()=>{},isCodex:true,timeoutMs:mode==='timeout'?1300:undefined}).catch(e=>e);
  await until(()=>fs.existsSync(pulse));
  assert.equal(jobEmpty(jobId),false);
  if(mode==='abort')abort.abort();
  const result=await running;
  assert.ok(result.review);
  if(mode==='abort')assert.match(result.message,/已中断/);
  if(mode==='timeout')assert.match(result.message,/任务超时/);
  assert.equal(jobEmpty(jobId),true);
  const pid=Number(fs.readFileSync(path.join(dir,'writer.pid')));
  const size=fs.statSync(pulse).size;
  await sleep(550);
  assert.equal(fs.statSync(pulse).size,size);
  assert.throws(()=>process.kill(pid,0),e=>e.code==='ESRCH');
 });
}
test('Sub2API 原生执行在第 280 秒申请审批，跨过五分钟后仍能完成',{skip:process.platform!=='win32'},async t=>{
 const dir=tmp(),jobId=randomUUID(),abort=new AbortController(),gate=makeGate(()=>{});
 const disconnect=gate.connect('test'),client=path.join(dir,'fake-codex.mjs');
 fs.writeFileSync(client,`
  import fs from 'node:fs';
  import {createInterface} from 'node:readline';
  const send=data=>console.log(JSON.stringify(data));
  const input=createInterface({input:process.stdin});
  input.on('close',()=>process.exit(0));
  input.on('line',line=>{
   const {id,method,result}=JSON.parse(line);
   if(method==='initialize')send({id,result:{}});
   if(method==='thread/start')send({id,result:{thread:{id:'t'},model:'mock',modelProvider:'sub2api',sandbox:{type:'workspaceWrite'},approvalPolicy:'on-request'}});
   if(method==='turn/start'){
    send({id,result:{turn:{id:'r'}}});
    send({method:'item/agentMessage/delta',params:{threadId:'t',delta:'ready'}});
    const poll=setInterval(()=>{if(fs.existsSync('ask')){
     clearInterval(poll);
     send({id:123,method:'item/commandExecution/requestApproval',params:{threadId:'t',command:'mock test'}});
    }},20);
   }
   if(id===123)send({method:'turn/completed',params:{threadId:'t',turn:{status:result.decision==='accept'?'completed':'failed'}}});
  });`);
 const step={account:'sub2api',model:'mock',text:'test',providerId:'test',expectedIdentity:'test',chatId:'test',
  native:true,readOnly:false,discussion:false,executionRequests:'unlimited',externalConfirmed:true,billingConfirmed:true};
 const route={open(){},error:()=>null,requests:()=>1};
 let ready=false;
 t.mock.timers.enable({apis:['setTimeout','Date'],now:Date.now()});
 const result=runTransport({dir,jobId,exe:process.execPath,args:[client],step,route,isCodex:true,signal:abort.signal,
  emit:k=>{if(k==='delta')ready=true},authorize:(action,signal)=>gate.ask({executionId:jobId,view:'test'},action,signal,()=>{})}).catch(e=>e);
 try{
  await until(()=>ready);
  t.mock.timers.tick(280000);fs.writeFileSync(path.join(dir,'ask'),'');
  await until(()=>gate.cards().length===1);
  t.mock.timers.tick(40000);
  const [card]=gate.cards();assert.ok(card);
  assert.ok(gate.decide({id:card.id,executionId:jobId,allow:true},'test').ok);
  t.mock.timers.reset();
  assert.equal(await result,undefined);assert.ok(jobEmpty(jobId));
 }finally{t.mock.timers.reset();disconnect();abort.abort();await result}
});
for(const readOnly of [false,true]){
 test('ACP 模拟时钟：'+(readOnly?'讨论保留五分钟截止':'执行超过一小时仍可完成'),{skip:process.platform!=='win32'},async t=>{
  const dir=tmp(),jobId=randomUUID(),abort=new AbortController();
  const client=path.join(dir,'fake.mjs');
  fs.writeFileSync(client,`
   import fs from 'node:fs';
   import {createInterface} from 'node:readline';
   const input=createInterface({input:process.stdin});
   input.on('close',()=>process.exit(0));
   input.on('line',line=>{
    const {id,method}=JSON.parse(line);
    const reply=result=>console.log(JSON.stringify({id,result}));
    if(method==='initialize')reply({protocolVersion:1});
    if(method==='session/new')reply({sessionId:'test',configOptions:[{id:'model',currentValue:JSON.stringify(['deepseek-official','mock'])}]});
    if(method==='session/prompt'){
     fs.writeFileSync('ready','');
     const poll=setInterval(()=>{if(fs.existsSync('finish')){clearInterval(poll);reply({stopReason:'end_turn'})}},20);
    }
   });`);
  t.mock.timers.enable({apis:['setTimeout']});
  const result=runTransport({dir,jobId,exe:process.execPath,args:[client],step:{account:'dsh',native:true,model:'mock',billingConfirmed:true,text:'test',readOnly,discussion:readOnly},signal:abort.signal,emit:()=>{}}).catch(e=>e);
  try{
   await until(()=>fs.existsSync(path.join(dir,'ready')));
   t.mock.timers.tick(readOnly?300000:3600000);
   t.mock.timers.reset();
   fs.writeFileSync(path.join(dir,'finish'),'');
   const error=await result;
   if(readOnly)assert.match(error.message,/任务超时/);
   else assert.equal(error,undefined);
   assert.equal(jobEmpty(jobId),true);
  }finally{t.mock.timers.reset();abort.abort();await result}
 });
}
test('未确认清空时拒绝手动交接，清空后才扫描最后一次写入',async()=>{
 let empty=false,dir;
 const app=createApp(tmp(),()=>{},{checkTree:()=>empty,run:async c=>{dir=c.dir}});
 const a=app.action('submit',payload);
 app.action('submit',payload);await until(()=>app.state().paused);
 assert.throws(()=>app.action('ack',a),/暂停/);
 const [first,second]=app.state().steps;
 assert.equal(second.status,'queued');
 fs.writeFileSync(path.join(dir,'late.txt'),'test');
 empty=true;app.action('ack',a);await until(()=>!app.busy());
 assert.equal(second.status,'done');
 assert.equal(app.state().executions[first.executionIds[0]].changes[0].name,'late.txt');
});
test('v1 备份迁移、重试记录不覆盖、按量重新确认、旧请求拒绝',async()=>{
 const home=tmp(),noop=()=>{},app=createApp(home,noop);
 const snap=app.state(),old=randomUUID(),id=randomUUID();
 const data={...snap,version:1,steps:[{...payload,id,account:'dsh',model:'deepseek-v4-flash',status:'failed',error:'fail',billingConfirmed:true}],executions:{[id]:{stepId:id,id:old,logs:[{text:'fail'}],session:'old-session',exit:1}}};
 fs.writeFileSync(path.join(home,'state.json'),JSON.stringify(data));
 const next=createApp(home,noop,{run:async({emit})=>emit('session','new-session')});
 assert.equal(next.state().version,2);
 assert.ok(fs.readdirSync(home).some(s=>s.endsWith('.bak')));
 const before=JSON.stringify(next.state().executions[old]);
 const args={id,executionId:old};
 assert.throws(()=>next.action('retry',args),/单次确认/);
 next.action('retry',{...args,billingConfirmed:true});
 assert.throws(()=>next.action('retry',{...args,billingConfirmed:true}));
 await until(()=>!next.busy());
 const restored=createApp(home,noop).state();
 assert.equal(restored.steps[0].executionIds.length,2);
 assert.equal(JSON.stringify(restored.executions[old]),before);
 assert.equal(restored.executions[restored.steps[0].executionIds[1]].session,'new-session');
});
test('模型缓存、额度刷新、失败保留上次数据、跨渠道模型排除',async()=>{
 const home=tmp();
 let fail=false;
 const app=createApp(home,()=>{},{lookup:async(id,dir,emit)=>{
  if(fail)throw Error('离线');
  emit('models',['fresh','fresh']);emit('rateLimits',{primary:{windowDurationMins:300,usedPercent:0,resetsAt:1800000000},secondary:{windowDurationMins:10080,usedPercent:100}});
 }});
 await app.action('refresh',{account:'plus'});
 fail=true;await assert.rejects(app.action('refresh',{account:'plus'}));
 const plus=createApp(home,()=>{}).state().accounts[0];
 assert.deepEqual(plus.models,['fresh']);assert.equal(plus.stale,true);
 assert.equal(plus.rate.primary.usedPercent,0);assert.equal(plus.rate.secondary.usedPercent,100);
 assert.deepEqual(officialModels({options:[{options:[{value:'["deepseek-official","m"]'},{value:'["deepseek-account","other"]'}]}]}),['m']);
 assert.ok(!runtimePath({LOCALAPPDATA:tmp()}).includes('阶段0'));
 assert.equal(runtimePath({WORKSTATION_CODEX_EXE:process.execPath}),process.execPath);
});

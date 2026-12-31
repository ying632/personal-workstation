import './project-temp.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {createApp} from '../src/workstation.js';
import {verified} from '../src/safety/policy-gate.js';
import {chatPrompt,limits} from '../src/orchestrator/chat.js';
import {relay} from '../src/adapters/sub2api.js';
import {managed,parsePlan} from '../src/adapters/managed.js';

async function setup(handler=async()=>{}){
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'ws44-'));
 const home=path.join(tmp,'state'),calls=[];
 const options={tmp,checkTree:()=>true,run:async c=>{
  calls.push(c);
  await handler(c);
  c.emit('delta','观点-'+c.step.slot+'-'+c.step.round+' 请 @2 复核');
  c.emit('exit',0);
 },lookup:async(account,dir,emit)=>{
  emit('identity',account+'-test');emit('models',[verified[account]]);
  if(account==='agy')emit('googleUsage',{groups:{}});
 }};
 const restart=()=>createApp(home,()=>{},options);
 const app=restart(),state=()=>app.state();
 for(const [slot,account] of [[2,'dsapi'],[3,'sub2api'],[4,'agy']]){
  await app.action('refresh',{account});
  app.action('bind',{slot,account,model:verified[account],...account==='agy'?{managed:true,googleId:'agy-test'}:{providerId:account+'-test'}});
 }
 app.action('google-consent',{identity:'agy-test',confirmed:true});
 const project=app.action('createProject',{name:'群聊测试',confirmed:true}).id;
 const p=()=>state().projects.find(x=>x.id===project),t=()=>p().threads.at(-1);
 const member=slot=>{
  const s=state().slots[slot-1],a=state().accounts.find(x=>x.id===s.account);
  return {...s,slot,identity:a.identity,billingConfirmed:!!a.paid,externalConfirmed:true};
 };
 const action=(key,d={})=>app.action(key,{project,threadId:t().id,...d},'test-view');
 const send=(ids,extra={})=>action('chat-send',{text:'讨论初始方案',mode:'discuss',members:ids.map(member),personalConfirmed:true,confirmed:true,googleConfirmed:true,...extra});
 const idle=async()=>{for(let i=0;i<500;i++){if(!app.busy())return;await wait(10)}assert.fail('队列未结束')};
 const file='src/sim.py',apply=(index,mode='merge')=>app.action('reconcile',{executionId:state().steps[index].executionIds[0],names:[file],mode,confirmed:true}).results[0].ok;
 return {app,p,t,member,send,state,action,idle,calls,apply,file,restart,home};
}
const resumeData=m=>({id:m.id,completed:m.completed,confirmed:true,attempt:m.resumeCount||0});
const steerData=(m,text)=>({...resumeData(m),status:m.status,revision:m.adjustments?.length||0,text});
async function untilReady(f){
 for(let i=0;i<500;i++){if(f())return;await wait(10)}
 assert.fail('未到达模拟插话点');
}
test('四人五轮中途插话只重启未完成的发言，调整随原讨论传递并保留旧记录',async()=>{
 const a=await setup(async({step:s,signal,emit})=>{
  if(s.round===2&&s.slot===4&&!s.text.includes('只谈技术可行性')){
   emit('delta','旧回答片段');await wait(5000,null,{signal});
  }
 });
 a.send([1,2,3,4],{rounds:5});await untilReady(()=>a.calls.length===8);
 const m=a.t().messages[0],d=steerData(m,'先忽略成本，只谈技术可行性');
 for(const patch of [{status:'paused'},{completed:0},{revision:2},{confirmed:false},{text:'  '},{text:'a'.repeat(4001)},{images:['new']}])
  assert.throws(()=>a.action('chat-steer',{...d,...patch}));
 assert.equal(a.calls.at(-1).signal.aborted,false);
 a.action('chat-steer',d);assert.throws(()=>a.action('chat-steer',d));await a.idle();
 assert.equal(m.status,'done');assert.equal(m.completed,5);assert.equal(m.stepIds.length,20);
 assert.equal(a.t().messages.length,1);assert.equal(a.calls.length,21);
 assert.equal(a.calls[7].signal.aborted,true);
 assert.equal(a.calls[8].step.slot,4);assert.equal(a.calls[8].step.round,2);
 assert.equal(a.state().steps[7].executionIds.length,2);
 assert.match(a.calls[8].step.text,/观点-3-2/);
 for(const c of a.calls.slice(8)){
  assert.match(c.step.text,/只谈技术可行性/);assert.doesNotMatch(c.step.text,/旧回答片段/);
  assert.ok(c.step.readOnly&&Buffer.byteLength(c.step.text)<=limits.bytes);
 }
 assert.throws(()=>a.action('chat-steer',steerData(m,'不能复活已完成任务')));
});
test('独立首轮仅中断在途成员，保留每轮暂停，轮间再次调整后按新要求继续',async()=>{
 const a=await setup(async({step:s,signal})=>{
  if(s.slot!==1&&s.round===1&&!s.text.includes('先看实测'))await wait(5000,null,{signal});
 });
 a.send([1,2,3],{rounds:2,pause:true});
 await untilReady(()=>a.state().steps[0]?.status==='done'&&a.calls.length===3);
 const m=a.t().messages[0];
 a.action('chat-steer',steerData(m,'先看实测'));await a.idle();
 assert.equal(m.status,'paused');assert.deepEqual(a.calls.map(c=>c.step.slot),[1,2,3,2,3]);
 for(const c of a.calls.slice(3)){assert.match(c.step.text,/先看实测/);assert.doesNotMatch(c.step.text,/观点-1-1/)}
 a.action('chat-steer',steerData(m,'改为比较误差'));await a.idle();
 assert.equal(m.status,'done');assert.equal(m.adjustments.length,2);
 for(const c of a.calls.slice(5))assert.match(c.step.text,/先看实测[\s\S]*改为比较误差/);
});
test('主动停止优先于插话，重启后手动带调整续跑，不带入后发独立话题',async()=>{
 const a=await setup(async({step:s,signal})=>{if(!s.text.includes('最新补充')&&s.slot===1)await wait(5000,null,{signal})});
 const {id}=a.send([1]);await untilReady(()=>a.calls.length===1);
 const m=a.t().messages[0];
 a.action('chat-steer',steerData(m,'补充一'));a.action('chat-stop',{id});await a.idle();
 assert.equal(a.calls.length,1);assert.equal(m.status,'stopped');
 a.send([2],{text:'后发独立消息'});await a.idle();
 const app=a.restart();
 app.action('chat-steer',{...steerData(m,'最新补充'),threadId:m.threadId,project:m.project});
 await untilReady(()=>!app.busy());
 assert.equal(a.calls.length,3);assert.match(a.calls[2].step.text,/补充一[\s\S]*最新补充/);
 assert.doesNotMatch(a.calls[2].step.text,/后发独立消息/);
});
test('调整不得自动重试执行或待核对步骤，核对后才能带文字继续',async()=>{
 const a=await setup(async({step:s,signal})=>{if(!s.text.includes('先看输出'))await wait(5000,null,{signal})});
 const {id}=a.send([1],{mode:'execute'});await untilReady(()=>a.calls.length===1);
 const m=a.t().messages[0];assert.throws(()=>a.action('chat-steer',steerData(m,'不要中断写入')),/先停止/);
 a.action('chat-stop',{id});await a.idle();
 assert.throws(()=>a.action('chat-steer',steerData(m,'先看输出')),/核对/);
 assert.equal(m.adjustments,undefined);
 a.app.action('ack',{id:m.stepIds[0]});
 a.action('chat-steer',steerData(m,'先看输出'));await a.idle();
 assert.equal(m.status,'done');assert.equal(a.calls.length,2);
 assert.match(a.calls.at(-1).step.text,/先看输出/);
});
test('五轮第 2 轮 Youkai 中断，重启后只补 13 条，保留历史并隔离后发消息',async()=>{
 let fail=true;
 const a=await setup(async({step:s})=>{if(fail&&s.round===2&&s.slot===4){fail=false;throw Error('额度查询超时')}});
 a.send([1,2,3,4],{rounds:5});await a.idle();
 const m=a.t().messages[0],d={...resumeData(m),project:m.project,threadId:m.threadId};
 assert.equal(m.completed,1);assert.equal(m.status,'failed');assert.equal(a.calls.length,8);
 for(const change of [{attempt:1},{confirmed:false},{completed:0},{threadId:'old'}])assert.throws(()=>a.action('chat-resume',{...d,...change}));
 a.app.action('google-consent',{identity:'agy-test',confirmed:false});
 assert.throws(()=>a.action('chat-resume',d),/Google/);
 a.app.action('google-consent',{identity:'agy-test',confirmed:true});
 a.send([4],{text:'后发隐私消息'});await a.idle();
 const app=a.restart();assert.equal(a.calls.length,9);
 app.action('chat-resume',d);assert.throws(()=>app.action('chat-resume',d));
 while(app.busy())await wait(10);
 const state=app.state(),steps=state.steps.filter(s=>s.chatId===m.id);
 const messages=state.projects.find(p=>p.id===m.project).threads.at(-1).messages;
 assert.equal(messages.length,2);assert.equal(messages[0].completed,5);assert.equal(messages[0].status,'done');
 assert.equal(new Set(steps.map(s=>s.round+'.'+s.slot)).size,20);
 assert.equal(steps.length,20);assert.equal(steps[7].executionIds.length,2);
 assert.equal(state.executions[steps[7].executionIds[0]].status,'failed');
 assert.deepEqual(a.calls.slice(9).map(c=>c.step.slot),[4,1,2,3,4,1,2,3,4,1,2,3,4]);
 assert.match(a.calls[9].step.text,/观点-3-2/);
 for(const c of a.calls.slice(9))assert.doesNotMatch(c.step.text,/后发隐私消息/);
});
test('首轮部分失败、再次失败及每轮暂停保持原进度',async()=>{
 let failed=true;
 const a=await setup(async({step:s})=>{if(failed&&s.slot!==1)throw Error('临时错误')});
 a.send([1,2,3],{rounds:2,pause:true});await a.idle();
 const m=a.t().messages[0],old=resumeData(m);
 a.action('chat-resume',old);await a.idle();
 assert.throws(()=>a.action('chat-resume',old));
 failed=false;a.action('chat-resume',resumeData(m));await a.idle();
 assert.equal(m.status,'paused');assert.deepEqual(a.calls.map(c=>c.step.slot),[1,2,3,2,3,2,3]);
 assert.doesNotMatch(a.calls.at(-1).step.text,/观点-1-1/);
 a.action('chat-next',resumeData(m));await a.idle();assert.equal(m.status,'done');
});
test('中断只读且扫描干净后直接续跑，项目变化则阻止模型派发',async()=>{
 let hold=true;
 const a=await setup(async({signal})=>{if(hold)await wait(10000,null,{signal})});
 const {id}=a.send([1,2]);await wait(40);a.action('chat-stop',{id});await a.idle();
 assert.ok(a.state().steps.every(s=>s.status==='cancelled'));hold=false;
 const m=a.t().messages[0];
 fs.writeFileSync(path.join(a.p().dir,'docs/changed.md'),'变更');
 a.action('chat-resume',resumeData(m));await a.idle();
 assert.equal(a.calls.length,2);assert.equal(m.status,'failed');
});
test('模拟服务在只读发言中退出，重新打开核对进程和副本后手动继续',async()=>{
 let checkpoint;
 const a=await setup(async()=>{checkpoint??=fs.readFileSync(file)});
 const file=path.join(a.home,'state.json');
 a.send([1,2]);await a.idle();
 const m=a.t().messages[0];
 fs.writeFileSync(file,checkpoint);
 const app=a.restart();
 assert.deepEqual(app.state().steps.map(s=>s.status),['cancelled','cancelled']);
 assert.equal(a.calls.length,2);assert.equal(app.busy(),false);
 app.action('chat-resume',{...resumeData(m),completed:0,project:m.project,threadId:m.threadId});
 while(app.busy())await wait(10);
 assert.equal(a.calls.length,4);assert.ok(app.state().steps.every(s=>s.status==='done'));
});
test('执行重试跳过已完成成员，给中断成员提供上次执行记录',async()=>{
 let fail=true;
 const a=await setup(async({step:s,emit})=>{if(s.slot===2&&fail){fail=false;emit('delta','上次部分输出');throw Error('异常')}});
 a.send([1,2,3],{mode:'execute'});await a.idle();
 const m=a.t().messages[0];a.action('chat-resume',resumeData(m));await a.idle();
 assert.equal(m.status,'done');assert.deepEqual(a.calls.map(c=>c.step.slot),[1,2,2,3]);
 assert.match(a.calls[2].step.text,/上次部分输出/);
});
test('G1 无点名、重复、身份错位、缺授权及轮数越界均零调用',async()=>{
 const a=await setup();
 for(const [ids,extra] of [[[]],[[1,1]],[[1],{rounds:2}],[[1,2],{rounds:6}],[[1,2],{mode:'execute',rounds:2}],[[1],{confirmed:false}],[[1],{personalConfirmed:false}],[[4],{googleConfirmed:false}],[[1],{threadId:'old'}]]){
  assert.throws(()=>a.send(ids,extra));
 }
 for(const invalid of [{identity:'bad'},{billingConfirmed:false},{externalConfirmed:false},{model:'bad'}])
  assert.throws(()=>a.send([],{members:[a.member(1),{...a.member(2),...invalid}]}));
 assert.equal(a.calls.length+a.state().steps.length+a.t().messages.length,0);
});
test('多人讨论省略轮数时只发送一轮，不进入轮间暂停',async()=>{
 const a=await setup();
 a.send([1,2,3,4],{pause:true});await a.idle();
 const m=a.t().messages.at(-1);
 assert.equal(m.rounds,1);assert.equal(m.completed,1);assert.equal(m.pause,false);
 assert.equal(m.status,'done');assert.equal(a.calls.length,4);
});
for(const ids of [[1,4],[1,2,3,4]])test('G1 只唤醒 '+ids+'，同版并行，次轮依次互评，正文提及无效',async()=>{
 let active=0,peak=0;
 const a=await setup(async()=>{peak=Math.max(peak,++active);await wait(30);active--});
 a.send(ids,{rounds:2});await a.idle();
 assert.deepEqual(a.calls.map(c=>c.step.slot),[...ids,...ids]);
 assert.equal(peak,ids.length);
 const runs=Object.values(a.state().executions);
 assert.equal(runs.length,ids.length*2);
 assert.equal(new Set(runs.map(e=>e.snapshot.version)).size,1);
 for(const {step:s} of a.calls){
  assert.ok(s.readOnly&&s.discussion);
  const names=['','Fairy','Ghost','Jinni','Youkai'];
  assert.ok(s.text.includes('你的显示名是 '+names[s.slot]+'。本场成员为 '+ids.map(id=>names[id]).join('、')));
  assert.doesNotMatch(s.text,/"成员":\d|你是成员\s*\d/);
  for(const id of ids){
   if(s.round===2)assert.ok(s.text.includes('"成员":"'+names[id]+'"'));
   assert.equal(s.text.includes('观点-'+id+'-1'),s.round===2);
   assert.equal(s.text.includes('观点-'+id+'-2'),s.round===2&&ids.indexOf(id)<ids.indexOf(s.slot));
  }
 }
 assert.equal(a.t().messages[0].status,'done');
});
test('G2 暂停后换人追问，继续原名单，过期续聊无效，新话题隔离',async()=>{
 const a=await setup(),{id}=a.send([1,4],{rounds:2,pause:true});
 await a.idle();assert.equal(a.t().messages[0].status,'paused');
 a.send([2],{text:'插话补充'});await a.idle();
 assert.match(a.calls.at(-1).step.text,/观点-4-1/);
 a.action('chat-next',{id,completed:1});
 assert.throws(()=>a.action('chat-next',{id,completed:1}));
 await a.idle();
 assert.deepEqual(a.calls.map(c=>c.step.slot),[1,4,2,1,4]);
 assert.match(a.calls.at(-1).step.text,/插话补充.*观点-2-1/);
 a.action('thread-new');a.send([4],{text:'另一件事'});await a.idle();
 assert.doesNotMatch(a.calls.at(-1).step.text,/讨论初始方案|观点-|插话补充/);
 assert.ok(a.p().threads[0].archived);
});
test('G2 长对话按 UTF-8 字节裁剪，保留目标、近期结论和当前任务',()=>{
 const m={id:'n',text:'现在的请求',members:[{slot:1}],rounds:1};
 const steps=Array.from({length:40},(_,i)=>({slot:1,chatId:i,text:'追问',id:i,threadId:'t',project:'p',status:'done',readOnly:true,round:1}));
 steps.push({...steps[0],chatId:m.id});
 const text=chatPrompt({id:'t',messages:[{text:'初始目的'}]},m,steps.at(-1),steps,s=>({status:'done',answer:'裁掉开头'+'中'.repeat(4000)+'意见'+s.id}));
 assert.ok(Buffer.byteLength(text)<=limits.bytes);assert.match(text,/初始目的.*意见39/s);
 assert.doesNotMatch(text,/裁掉开头|意见0/);assert.ok(text.endsWith(m.text));
});
test('保存前一条长回复时保留标题，提示成员判断本条需求并核实交付路径',()=>{
 const m={id:'n',text:'保存为md',members:[{slot:1}],rounds:1};
 const prior={slot:1,chatId:'p',text:'整理一份清单',threadId:'t',project:'p',status:'done',readOnly:true,round:1};
 const step={...prior,chatId:'n',readOnly:false,native:true};
 const answer='# 清单开头\n'+'中'.repeat(3600)+'结尾';
 const prompt=chatPrompt({id:'t',messages:[{id:'p',text:prior.text},m]},m,step,[prior,step],()=>({status:'done',answer}));
 assert.match(prompt,/清单开头.*结尾/s);assert.match(prompt,/报告路径/);assert.match(prompt,/指代不清/);
 assert.ok(Buffer.byteLength(prompt)<=limits.bytes);assert.ok(prompt.endsWith(m.text));
});
test('G3/G4 执行继承结论，合入后全员拿到最新文件和摘要，回滚后摘要消失',async()=>{
 const a=await setup(async({dir,step,emit})=>{
  const f=path.join(dir,'src/sim.py');
  if(!step.readOnly){fs.writeFileSync(f,'print(42)');emit('script',{code:0})}
  else if(step.text.endsWith('检查结果'))assert.equal(fs.readFileSync(f,'utf8'),'print(42)');
 });
 a.send([4]);await a.idle();a.send([1],{mode:'execute',text:'实施'});await a.idle();
 assert.match(a.calls.at(-1).step.text,/观点-4-1/);
 assert.ok(!fs.existsSync(path.join(a.p().dir,a.file)));assert.ok(a.apply(1));
 a.send([1,2,3,4],{text:'检查结果',rounds:1});await a.idle();
 assert.equal(a.t().messages.at(-1).status,'done');
 for(const c of a.calls.slice(2))assert.match(c.step.text,/已合入":\[.*src\/sim.py.*脚本退出码":\[0\]/);
 assert.ok(a.apply(1,'rollback'));a.send([1],{text:'再次核对'});await a.idle();
 assert.match(a.calls.at(-1).step.text,/已合入":\[\]/);
});
test('G5 多人单写排队，独立候选，同名冲突不覆盖',async()=>{
 let active=0,peak=0;
 const a=await setup(async({step,dir})=>{
  peak=Math.max(peak,++active);await wait(20);fs.writeFileSync(path.join(dir,'src/sim.py'),String(step.slot));active--;
 });
 a.send([3,1],{mode:'execute'});await a.idle();
 assert.equal(peak,1);assert.deepEqual(a.calls.map(x=>x.step.slot),[3,1]);
 assert.notEqual(a.calls[0].dir,a.calls[1].dir);assert.ok(a.apply(0));assert.equal(a.apply(1),false);
 assert.equal(fs.readFileSync(path.join(a.p().dir,a.file),'utf8'),'3');
});
test('G5 讨论拒绝脚本及写入，异常副本不可合入',async()=>{
 for(const tool of ['write_text','run_python'])assert.throws(()=>parsePlan(JSON.stringify({calls:[{tool,args:{path:'src/sim.py'}}],answer:''}),true));
 const a=await setup(async({dir})=>fs.writeFileSync(path.join(dir,'src/sim.py'),'bad'));
 a.send([1]);await a.idle();
 assert.equal(a.t().messages[0].status,'failed');assert.throws(()=>a.apply(0));
 assert.ok(!fs.existsSync(path.join(a.p().dir,a.file)));
});
test('G6 一次确认只覆盖受控讨论，批量超过四个工具即拒绝',async()=>{
 const a=await setup();let n=0;
 const opts={step:{account:'dsapi',billingConfirmed:true,discussion:true,readOnly:true,chatId:'a',text:'模拟'},scope:a.p().scope,dir:a.p().dir,emit:()=>{},signal:new AbortController().signal,verify:async()=>{},authorize:async()=>assert.fail('讨论重复确认'),
 request:async()=>({text:JSON.stringify({answer:'',calls:Array.from({length:++n===1?3:2},()=>({tool:'list_files',args:{}}))})})};
 await assert.rejects(managed(opts),/4 次只读/);assert.equal(n,2);
 await assert.rejects(managed({...opts,step:{...opts.step,discussion:false,readOnly:false},authorize:async()=>false}),/未获批准/);
 assert.equal(n,2);
});
test('G6 停止中断当前及后续轮次、禁止重试绕过确认',async()=>{
 const a=await setup(async({signal})=>wait(10000,null,{signal}));
 const {id}=a.send([2,4],{rounds:5});await wait(20);
 a.action('chat-stop',{id});a.action('chat-stop',{id});await a.idle();
 assert.equal(a.t().messages[0].status,'stopped');assert.equal(a.calls.length,2);
 assert.ok(a.calls.every(c=>c.signal.aborted));assert.throws(()=>a.action('chat-next',{id,completed:0}));
 assert.throws(()=>a.app.action('retry',{id:a.state().steps[0].id}));
});
test('G6 服务重启后旧话题保留，暂停讨论不自动续费',async()=>{
 const a=await setup();a.send([1,2],{rounds:2,pause:true});await a.idle();
 const restored=a.restart();
 assert.equal(restored.state().projects.at(-1).threads.at(-1).messages[0].status,'stopped');
 assert.equal(restored.busy(),false);assert.equal(a.calls.length,2);
});
test('G1 未验收的 Google 模型不能直接入场，显式确认临时模型不改变绑定',async()=>{
 const a=await setup();
 a.state().accounts.find(x=>x.id==='agy').models.push('gemini-4-neon');
 a.app.action('bind',{slot:4,account:'agy',model:'gemini-4-neon',managed:true,googleId:'agy-test'});
 assert.throws(()=>a.send([1,4]));
 const member={...a.member(4),temporaryModel:verified.agy};
 assert.throws(()=>a.send([],{members:[member]}));
 assert.throws(()=>a.send([],{members:[{...member,temporaryModel:'gemini-4-neon',temporaryConfirmed:true}]}));
 a.send([],{members:[{...member,temporaryConfirmed:true}]});await a.idle();
 assert.equal(a.calls[0].step.model,verified.agy);
 assert.equal(a.state().slots[3].model,'gemini-4-neon');
});
test('G2 暂停期间文件变化后不在新版本自动续聊',async()=>{
 const a=await setup();
 const {id}=a.send([1,4],{rounds:2,pause:true});await a.idle();
 fs.writeFileSync(path.join(a.p().dir,'docs/extra.md'),'changed');
 a.action('chat-next',{id,completed:1});await a.idle();
 assert.equal(a.calls.length,2);assert.equal(a.t().messages[0].status,'failed');
 assert.match(a.state().steps[2].error,/项目已变更/);
});
test('G5 脚本末次退出失败禁止合入并停止后续执行',async()=>{
 const a=await setup(async({emit,dir})=>{
  fs.writeFileSync(path.join(dir,'src/sim.py'),'raise ValueError()');emit('script',{code:1,name:'src/sim.py'});
 });
 a.send([1,3],{mode:'execute'});await a.idle();
 assert.equal(a.calls.length,1);assert.throws(()=>a.apply(0));
 assert.deepEqual(a.state().steps.map(s=>s.status),['failed','cancelled']);
});
test('G6 Sub2API 讨论每人每轮最多五个请求，无第六次外发',async()=>{
 let count=0;
 const step={chatId:'chat',discussion:true,readOnly:true,billingConfirmed:true,model:verified.sub2api,providerId:'test',expectedIdentity:'test'};
 const remote={identity:'test',request:async()=>{count++;return new Response('ok')}};
 const r=await relay({step,remote,emit:()=>{},signal:new AbortController().signal,authorize:async()=>assert.fail('不应多次确认')});
 try{
  r.open();
  for(let i=1;i<=6;i++){
   const response=await fetch(r.url+'/responses',{method:'POST',headers:{Authorization:'Bearer '+r.token},body:JSON.stringify({model:step.model,stream:true})});
   await response.text();assert.equal(response.status,i<=5?200:403);
  }
  assert.equal(count,5);assert.match(r.error().message,/请求上限/);
 }finally{r.close()}
});
test('直接发送仅授权本次执行，拒绝错误上限及未确认按量，旧版请求保留审批',async()=>{
 const a=await setup();
 assert.throws(()=>a.send([2],{mode:'execute',executionRequests:11}));
 assert.throws(()=>a.send([2],{executionRequests:10}));
 assert.throws(()=>a.send([],{mode:'execute',executionRequests:10,members:[{...a.member(2),billingConfirmed:false}]}));
 a.send([2,4],{mode:'execute',executionRequests:10});await a.idle();
 a.send([2],{mode:'execute'});await a.idle();
 assert.deepEqual(a.calls.map(c=>c.step.executionRequests),[10,10,undefined]);
 for(const c of a.calls.slice(0,2)){
  let count=0;
  await assert.rejects(managed({...c,verify:async()=>{},authorize:async()=>assert.fail('重复审批'),
   request:async()=>{count++;return {text:JSON.stringify({calls:[{tool:'list_files',args:{}}],answer:''})}}}),/模型请求上限/);
  assert.equal(count,10);
 }
});
test('直接按量执行仅合并发送确认，删除拒绝仍有效',async()=>{
 const a=await setup();const labels=[];
 a.send([2],{mode:'execute',executionRequests:10});await a.idle();
 const c=a.calls[0],file=path.join(c.dir,'src/sample.txt');fs.writeFileSync(file,'keep');
 await assert.rejects(managed({...c,verify:async()=>{},authorize:async card=>{labels.push(card.label);return false},
  request:async()=>({text:JSON.stringify({calls:[{tool:'delete_file',args:{path:'src/sample.txt'}}],answer:''})})}),/未获批准/);
 assert.deepEqual(labels,['删除副本文件']);assert.equal(fs.readFileSync(file,'utf8'),'keep');
});
test('直接发送 Sub2API 执行第十一次请求在本地被拒',async()=>{
 const a=await setup();a.send([3],{mode:'execute',executionRequests:10});await a.idle();
 const {step}=a.calls[0];let count=0;
 const remote={identity:step.providerId,request:async()=>{count++;return new Response('ok')}};
 const r=await relay({step,remote,emit:()=>{},signal:new AbortController().signal,authorize:async()=>assert.fail('重复审批')});
 try{
  r.open();
  for(let i=1;i<=11;i++){
   const res=await fetch(r.url+'/responses',{method:'POST',headers:{Authorization:'Bearer '+r.token},body:JSON.stringify({model:step.model,stream:true})});
   await res.text();assert.equal(res.status,i<=10?200:403);
  }
  assert.equal(count,10);
 }finally{r.close()}
});

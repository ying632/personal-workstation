import './project-temp.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {createApp} from '../src/workstation.js';
import {capabilities,verified,scopes,requireDispatch} from '../src/safety/policy-gate.js';
import {managed,parsePlan} from '../src/adapters/managed.js';
const temp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'ws43-unit-'));
const noop=()=>{};
const setup=async run=>{
 const tmp=temp(),app=createApp(path.join(tmp,'state'),noop,{tmp,checkTree:()=>true,run:async c=>{await run(c);c.emit('exit',0);c.emit('delta','reply-'+c.step.account)},
 lookup:async(id,dir,emit)=>{
  emit('identity',id+'-fixture');emit('models',[verified[id],'unverified']);
  if(id==='agy')emit('googleUsage',{groups:{}});
 }});
 for(const [slot,account] of [[2,'dsapi'],[3,'sub2api'],[4,'agy']]){
  await app.action('refresh',{account});
  app.action('bind',{slot,account,model:verified[account],...account==='agy'?{managed:true,googleId:'agy-fixture'}:{providerId:account+'-fixture'}});
 }
 const project=app.action('createProject',{name:'临时',confirmed:true});
 const member=slot=>({...app.state().slots[slot-1],slot,task:'分工'+slot,billingConfirmed:[2,3].includes(slot),externalConfirmed:true});
 const base={project:project.id,personalConfirmed:true,mode:'parallel',members:[1,2,3,4].map(member),text:'模拟分工'};
 const submit=extra=>app.action('team',{...base,...extra});
 const idle=async()=>{for(let i=0;i<400;i++){if(!app.busy())return;await wait(20)}assert.fail('队列没有结束')};
 const group=()=>app.state().groups[0];
 const apply=(index,mode='merge')=>{
  const s=app.state().steps[index],executionId=s.executionIds.at(-1);
  return app.action('reconcile',{mode,executionId,names:app.state().executions[executionId].changes.map(f=>f.name),confirmed:true}).results.every(x=>x.ok);
 };
 const advance=()=>app.action('advance',{id:group().next,confirmed:true,personalConfirmed:true,selected:group().selected});
 return {app,member,base,project,submit,group,apply,advance,idle};
};
test('准入按模型和执行方式核对，旧 Google 纯文本、Harness、未知模型无法借用 B 档',()=>{
 for(const account of Object.keys(verified)){
  assert.ok(capabilities({account,model:verified[account],managed:true}).personal);
  assert.equal(capabilities({account,model:'unverified',managed:true}).personal,false);
 }
 assert.ok(!capabilities({account:'agy',model:verified.agy,analysisOnly:true}).personal);
 assert.ok(!capabilities({account:'dsh',model:verified.dsapi,managed:true}).team);
 assert.throws(()=>requireDispatch('unknown',{}));
});
test('缺少逐步计费、外发、身份或者换绑时整个计划原子拒绝，重试须重新授权',async()=>{
 const a=await setup(async()=>{throw Error('模拟失败')});
 for(const [i,patch] of [[1,{billingConfirmed:false}],[2,{providerId:'changed'}],[2,{billingConfirmed:false}],[3,{managed:false}],[3,{externalConfirmed:false}]]){
  const members=structuredClone(a.base.members);Object.assign(members[i],patch);assert.throws(()=>a.submit({members}));
 }
 assert.equal(a.app.state().steps.length,0);
 a.submit();await a.idle();const s=a.app.state().steps[1];
 const retry={id:s.id,executionId:s.executionIds[0],personalConfirmed:true,selected:[],externalConfirmed:true};
 assert.throws(()=>a.app.action('retry',retry),/按量/);
 assert.throws(()=>a.app.action('retry',{...retry,externalConfirmed:false,billingConfirmed:true}),/外发/);
});
test('四通道同版并行后汇审，工位换绑不改变汇审身份，四份回复完整交接',async()=>{
 let review,active=0,peak=0;
 const a=await setup(async({step})=>{
  if(step.review){review=step;return}
  assert.ok(step.readOnly);peak=Math.max(peak,++active);await wait(40);active--;
 });
 a.submit({reviewer:a.member(4)});a.app.action('bind',{slot:4,account:'plus',model:'gpt-6.1-sol'});
 await a.idle();assert.equal(peak,4);assert.equal(review.account,'agy');assert.equal(review.googleId,'agy-fixture');
 for(const id of ['plus','dsapi','sub2api','agy'])assert.ok(review.text.includes('reply-'+id));
 assert.equal(a.group().message,'汇审已返回');
});
test('四工位排队写入后按已合入结果汇审，缺失合入不交接',async()=>{
 let review,active=0;
 const a=await setup(async({step,dir})=>{
  assert.equal(++active,1);
  if(!step.review)fs.writeFileSync(path.join(dir,'outputs',step.slot+'.txt'),step.account);
  else{for(let i=1;i<=4;i++)assert.equal(fs.readFileSync(path.join(dir,'outputs',i+'.txt'),'utf8'),a.member(i).account);review=step}
  active--;
 });
 a.submit({mode:'produce',reviewer:a.member(3)});await a.idle();
 assert.equal(review,undefined);assert.ok(a.group().blocked);
 for(let i=0;i<4;i++)assert.ok(a.apply(i));
 a.advance();await a.idle();assert.equal(review.providerId,'sub2api-fixture');assert.equal(a.group().message,'汇审已返回');
});
test('跨通道顺序接力与逐步撤销，保留前一成员成果',async()=>{
 const a=await setup(async({step,dir})=>{
  const file=path.join(dir,'docs/note.md');
  if(step.index)assert.equal(fs.readFileSync(file,'utf8'),String(step.index));
  fs.writeFileSync(file,String(step.index+1));
 });
 a.submit({mode:'relay'});
 for(let i=0;i<4;i++){await a.idle();assert.ok(a.apply(i));if(i<3)a.advance()}
 assert.ok(a.apply(3,'rollback'));assert.equal(fs.readFileSync(path.join(a.project.dir,'docs/note.md'),'utf8'),'3');
});
test('受控工具禁止只读写入、任意命令、越界及读取后未经批准的二次外发',async()=>{
 const plan=(tool,args)=>JSON.stringify({calls:[{tool,args}],answer:''});
 assert.throws(()=>parsePlan(plan('write_text',{path:'x',content:'x'}),true));
 assert.throws(()=>parsePlan(plan('shell',{}),false));
 const dir=temp(),signal=new AbortController().signal;
 fs.writeFileSync(path.join(dir,'test.txt'),'mock-only');
 for(const account of ['dsapi','agy']){
  const common={step:{account,managed:true,billingConfirmed:true,text:'模拟测试'},dir,scope:scopes.demo,signal,verify:noop,emit:noop};
  await assert.rejects(managed({...common,authorize:async()=>true,request:async()=>({text:plan('write_text',{path:'../outside.txt',content:'x'})})}),/禁止访问/);
  let calls=0;
  await assert.rejects(managed({...common,authorize:async c=>!c.target.includes('mock-only'),request:async()=>{calls++;return {text:plan('read_text',{path:'test.txt'})}}}),/未获批准/);
  assert.equal(calls,1);
 }
});

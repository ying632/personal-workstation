import './project-temp.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {setTimeout as sleep} from 'node:timers/promises';
import {createApp} from '../src/workstation.js';
import {broker,readerTools} from '../src/safety/tools.js';
import {launchJob,jobEmpty} from '../src/safety/job.js';
import {once} from 'node:events';
const write=(dir,n,value)=>fs.writeFileSync(path.join(dir,n),value);
const read=(dir,n)=>fs.readFileSync(path.join(dir,n),'utf8');
const temp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'ws-stage3-'));
const until=async f=>{for(let i=0;i<600;i++){if(f())return;await sleep(20)}assert.fail('等待超时')};
function setup(run,options={}){
 const tmp=temp(),home=path.join(tmp,'state');
 const app=createApp(home,()=>{},{tmp,checkTree:()=>true,...options,run:async c=>{
  await run(c);c.emit('exit',0);c.emit('delta','模拟结果'+c.step.slot);
 }});
 const state=()=>app.state(),steps=()=>state().steps,group=()=>state().groups[0],root=state().root;
 const member=(slot,expected=[])=>({...state().slots[slot-1],slot,task:'任务'+slot,expected});
 function bind(slot=2){app.action('bind',{...member(1),slot})}
 const submit=(mode,extra={})=>app.action('team',{mode,text:'原始验收需求',project:'demo',
  members:[member(1),member(3)],reviewer:mode==='produce'?member(4):undefined,...extra});
 const idle=()=>until(()=>!app.busy());
 const ex=i=>state().executions[steps()[i].executionIds.at(-1)];
 const advance=()=>app.action('advance',{id:group().next,selected:group().selected,confirmed:true});
 const apply=(i,mode='merge',names=ex(i).changes.map(f=>f.name))=>app.action('reconcile',{executionId:ex(i).id,names,mode,confirmed:true}).results;
 return {app,tmp,home,state,steps,group,root,bind,member,submit,idle,ex,advance,apply};
}
test('B1 排队写入同名脚本与 PNG，双份候选、手选后汇审和退出码交接',async()=>{
 let active=0,review;
 const a=setup(async({dir,step,emit})=>{
  assert.equal(++active,1);await sleep(30);
  if(step.review){review=step.text;assert.equal(read(dir,'src/sim.py'),'A')}
  else{
   write(dir,'src/sim.py',step.index?'B':'A');
   const image=fs.readFileSync(path.resolve(import.meta.dirname,'../验收/阶段2.2/plot.png'));
   write(dir,'outputs/plot.png',Buffer.concat([image,Buffer.from([step.index])]));
   emit('script',{name:'src/sim.py',code:0});
  }
  active--;
 });
 a.bind();a.submit('produce',{members:[a.member(1),a.member(2)]});await a.idle();
 assert.match(a.group().title,/排队写入/);assert.match(a.group().message,/同名/);
 assert.equal(review,undefined);assert.equal(a.steps()[2].status,'waiting');
 assert.notEqual(a.ex(0).snapshot.items.find(f=>f.name.endsWith('.png')).after.hash,a.ex(1).snapshot.items.find(f=>f.name.endsWith('.png')).after.hash);
 assert.ok(a.apply(0).every(x=>x.ok));assert.ok(a.apply(1).every(x=>!x.ok));
 assert.equal(a.group().conflicts.length,2);
 assert.throws(()=>a.app.action('advance',{id:a.group().next,selected:[],confirmed:true}),/变化/);
 a.advance();await a.idle();
 for(const s of ['原始验收需求',a.ex(0).snapshot.version,'客户端退出码','"code":0','outputs/plot.png','实际变更','模拟结果2'])assert.ok(review.includes(s));
 assert.equal(a.ex(2).handoff.length,2);assert.equal(a.steps()[2].status,'done');
});
test('B1 成员失败、缺失产物、脚本失败均阻止汇审，单步重试保留原绑定和历史',async()=>{
 let attempt=0;
 const a=setup(async({step,dir,emit})=>{
  if(step.index!==0){if(!step.review)write(dir,'outputs/other','OK');return}
  attempt++;
  if(attempt===1)throw Error('成员故意失败');
  if(attempt===2)emit('script',{name:'x.py',code:1});
  if(attempt===4)write(dir,'outputs/result','OK');
 });
 a.submit('produce',{members:[a.member(1,['outputs/result']),a.member(3)]});await a.idle();
 const [s,b,r]=a.steps(),original=s.model;
 a.app.action('bind',{...a.member(3),slot:1});
 for(const reason of [/Fairy.*故意失败/,/脚本未成功/,/缺失/]){
  assert.match(a.group().message,reason);assert.equal(r.status,'waiting');
  a.app.action('retry',{id:s.id,executionId:a.ex(0).id,selected:[]});await a.idle();
 }
 assert.equal(a.ex(0).model,original);assert.equal(b.executionIds.length,1);assert.equal(s.executionIds.length,4);
 assert.match(a.state().executions[s.executionIds[0]].error,/故意失败/);
 a.apply(0);a.apply(1);a.advance();await a.idle();assert.equal(r.status,'done');
});
test('B2 接力独立基线，撤销 B 精准恢复 A，拒绝冲突',async()=>{
 const n='docs/note.md';
 const a=setup(async({dir,step})=>{
  assert.equal(read(dir,n),step.index?'A稿':'初稿');
  if(step.index)assert.match(step.text,/实际变更.*note.md/);
  write(dir,n,step.index?'B稿':'A稿');
 });
 write(a.root,n,'初稿');a.submit('relay');assert.equal(a.steps().length,2);await a.idle();
 assert.equal(a.steps()[1].status,'waiting');assert.equal(read(a.root,n),'初稿');
 assert.ok(a.apply(0)[0].ok);a.advance();await a.idle();assert.equal(a.steps()[1].status,'done');
 assert.notEqual(a.ex(0).snapshot.baselineHash,a.ex(1).snapshot.baselineHash);
 assert.ok(a.apply(1)[0].ok);assert.equal(read(a.root,n),'B稿');
 assert.ok(!a.apply(0,'rollback')[0].ok);assert.ok(a.apply(1,'rollback')[0].ok);
 assert.equal(read(a.root,n),'A稿');assert.equal(a.ex(0).snapshot.items[0].status,'applied');
});
test('B3 父子项目相同文件不同时写入，后合入者检测冲突',async()=>{
 let active=0,peak=0;
 const a=setup(async({dir,step})=>{
  peak=Math.max(peak,++active);await sleep(30);
  write(dir,step.project==='demo'?'src/sim.py':'sim.py',step.project);active--;
 });
 for(const project of ['demo','src'])a.app.action('submit',{...a.member(1),project,text:'写入'});
 await a.idle();assert.equal(peak,1);assert.ok(a.ex(0).ended<=a.ex(1).started);
 assert.ok(a.apply(0)[0].ok);assert.ok(!a.apply(1)[0].ok);
 assert.equal(read(a.root,'src/sim.py'),'demo');
});
test('B4 实际主进程退出且子进程写入，清空 Job 和扫描后才交锁',async()=>{
 let pulse,size,job;
 const script=path.resolve(import.meta.dirname,'../验收/阶段1.5/heartbeat.mjs');
 const a=setup(async({dir,step,jobId})=>{
  if(!step.index){
   job=jobId;pulse=path.join(dir,'pulse.txt');
   const child=launchJob(jobId,process.execPath,[script,'drop'],{cwd:dir});
   const exited=once(child,'close');await until(()=>fs.existsSync(pulse));
   assert.equal(jobEmpty(jobId),false);assert.equal(a.steps()[1].status,'queued');
   await exited;size=fs.statSync(pulse).size;
  }else{
   write(dir,'second.txt','OK');
   assert.equal(jobEmpty(job),true);assert.ok(a.ex(0).changes.some(x=>x.name==='pulse.txt'));
   await sleep(260);assert.equal(fs.statSync(pulse).size,size);
  }
 },{checkTree:jobEmpty});
 a.submit('produce');await a.idle();assert.equal(a.steps()[1].status,'done');assert.ok(size>0);
});
test('4 个只读工位真正并行、版本相同、等齐再汇审，工具双重限制',async()=>{
 let active=0,peak=0,count=0;
 const a=setup(async({dir,step})=>{
  if(step.review){assert.equal(count,4);return}
  peak=Math.max(peak,++active);await sleep(100);active--;count++;
 });
 a.bind();a.submit('parallel',{members:[1,2,3,4].map(i=>a.member(i)),reviewer:a.member(1)});
 await a.idle();assert.equal(peak,4);assert.equal(a.steps()[4].status,'done');
 assert.equal(new Set(a.steps().map((s,i)=>a.ex(i).snapshot.version)).size,1);
 assert.deepEqual(readerTools.map(d=>d.name),['list_files','read_text','read_lines']);
 for(const name of ['write_text','patch_text','delete_file','run_python']){
  const call=broker({readOnly:true,dir:a.root,emit(){},signal:new AbortController().signal});
  await assert.rejects(call(name,{path:'src/sim.py'}),/未获准/);
 }
});
test('只读后项目改变或交接后人工编辑，均停止派发',async()=>{
 for(const mode of ['parallel','relay']){
  let runs=0;
  const a=setup(async({dir})=>{
   runs++;if(mode==='relay')write(dir,'docs/note.md','A');
   else write(a.root,'docs/note.md','人工');
  });
  a.submit(mode,mode==='parallel'?{reviewer:a.member(4)}:{});await a.idle();
  if(mode==='relay'){a.apply(0);write(a.root,'docs/note.md','人工');a.advance();await a.idle()}
  assert.equal(runs,mode==='parallel'?2:1);assert.match(a.group().message,/不一致/);assert.equal(read(a.root,'docs/note.md'),'人工');
 }
});
test('拒绝 C 档、过期绑定和未经确认的临时个人项目',async()=>{
 const a=setup(async()=>{});
 assert.throws(()=>a.submit('parallel',{members:[a.member(1),a.member(2)]}),/Plus/);
 assert.throws(()=>a.submit('relay',{members:[a.member(1),{...a.member(3),model:'wrong'}]}),/变更/);
 const project=a.app.action('createProject',{name:'临时',confirmed:true}).id;
 assert.throws(()=>a.submit('parallel',{project}),/确认/);assert.equal(a.steps().length,0);
 a.submit('parallel',{project,personalConfirmed:true});await a.idle();assert.ok(a.steps().every(s=>s.status==='done'));
});
test('汇审过程中原件变化禁止通过，空产出不能进入汇审',async()=>{
 const a=setup(async({step})=>{if(step.review)write(a.root,'docs/note.md','external')});
 a.submit('parallel',{reviewer:a.member(4)});await a.idle();
 assert.match(a.group().message,/汇审期间项目版本发生变化/);
 const b=setup(async()=>{});
 b.submit('produce');await b.idle();assert.match(b.group().message,/缺失产物/);
 assert.equal(b.steps()[2].status,'waiting');
});

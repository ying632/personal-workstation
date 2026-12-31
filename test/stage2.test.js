import './project-temp.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {setTimeout as sleep} from 'node:timers/promises';
import {prepare,collect,applyOne,inspect,verifyRoot,threshold} from '../src/safety/snapshot.js';
import {scopes,makeGate,policyFor,protocolRequest} from '../src/safety/policy-gate.js';
import {launchJob,jobEmpty} from '../src/safety/job.js';
import {createApp} from '../src/workstation.js';

function setup(){
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'ws-check2-'));
 const home=path.join(tmp,'store'),dir=path.join(tmp,'demo');
 for(const f of [home,dir,path.join(dir,'raw_data'),path.join(dir,'outputs')])fs.mkdirSync(f);
 return {tmp,home,dir,scope:scopes.demo,ex:{id:randomUUID()}};
}
const write=(root,name,value)=>fs.writeFileSync(path.join(root,name),value);
const read=(root,name)=>fs.readFileSync(path.join(root,name),'utf8');
const large=(root,name)=>{write(root,name,'x');fs.truncateSync(path.join(root,name),threshold+1024)};
const apply=(ctx,name,mode='merge')=>applyOne({...ctx,name,mode});

test('A2 绑定窗口与执行、单次有效，断线、过期、越权请求全部拒绝',async()=>{
 const gate=makeGate(()=>{},60),close=gate.connect('A'),signal=new AbortController().signal;
 const ask=(canAllow=true)=>gate.ask({view:'A',executionId:'run'},{canAllow},signal,()=>{});
 const one=ask(),req={id:gate.cards()[0].id,executionId:'run',allow:true};
 assert.throws(()=>gate.decide(req,'B'));assert.throws(()=>gate.decide({...req,executionId:'other'},'A'));
 gate.decide(req,'A');assert.equal(await one,true);assert.throws(()=>gate.decide(req,'A'));
 const extra=ask(false);gate.decide({...req,id:gate.cards()[0].id},'A');assert.equal(await extra,false);
 assert.equal(await ask(),false);
 const lost=ask();close();assert.equal(await lost,false);assert.equal(await ask(),false);
 assert.equal(protocolRequest('session/request_permission',{options:[{kind:'accept_once'}]}).result.outcome.outcome,'cancelled');
 assert.equal(protocolRequest('item/commandExecution/requestApproval',{command:'test'}).result.decision,'decline');
 assert.equal(protocolRequest('mcp/unknown',{}),null);
});
test('A3/A7 Windows 进程组内子进程无法改写原始 CSV、已有大文件、备份和工作副本只读输入',async t=>{
 const c=setup(),csv='raw_data/input.csv',big='raw_data/big_sample.bin';
 write(c.dir,csv,'original');large(c.dir,big);
 const {work,lockFile}=prepare(c);
 assert.equal(fs.existsSync(path.join(work,big)),false);
 const files=[path.join(c.dir,csv),path.join(c.dir,big),path.join(c.home,'snapshots',c.ex.id,'before',csv),path.join(work,csv),'outputs/control.txt'];
 const child="const fs=require('node:fs');for(const f of "+JSON.stringify(files)+"){try{fs.writeFileSync(f,'test');console.log('ok')}catch(e){console.log(e.code)}}";
 const script="require('node:child_process').execFileSync(process.execPath,['-e',"+JSON.stringify(child)+"],{stdio:'inherit'})";
 const job=launchJob(c.ex.id,process.execPath,['-e',script],{cwd:work,env:{...process.env,WS_READ_LEASE:lockFile}});
 let out='',err='';job.stdout.on('data',s=>out+=s);job.stderr.on('data',s=>err+=s);
 const [code]=await once(job,'close');assert.equal(code,0,err);assert.ok(jobEmpty(c.ex.id));
 const results=out.trim().split(/\s+/);t.diagnostic('原始 CSV / 大文件 / 备份 / 输入副本 / 对照写入 '+results.join(' '));
 assert.equal(results.length,5);
 for(const r of results.slice(0,4))assert.match(r,/^(EBUSY|EPERM|EACCES)$/);
 assert.equal(results.at(-1),'ok');assert.equal(read(c.dir,csv),'original');
 assert.equal(fs.statSync(path.join(c.dir,big)).size,threshold+1024);
 collect(c);assert.deepEqual(c.ex.changes,[{kind:'新增',name:'outputs/control.txt'}]);
});
test('A4 Git 三种状态下新增 3、修改 2、删除 1，逐项合入再回滚，暂存区字节不变',t=>{
 const c=setup(),dir=c.dir;
 const git=(...args)=>execFileSync('git',['--no-optional-locks','-c','core.hooksPath=NUL','-c','core.autocrlf=false','-c','user.name=WS','-c','user.email=test@example.invalid',...args],
 {cwd:dir,encoding:'utf8',windowsHide:true,env:{...process.env,GIT_CONFIG_GLOBAL:'NUL',GIT_CONFIG_NOSYSTEM:'1',GIT_OPTIONAL_LOCKS:'0'}});
 git('init','-q');for(const n of ['stage','local','remove'])write(dir,n,'base');
 git('add','.');git('commit','-qm','seed');write(dir,'stage','staged');git('add','stage');
 write(dir,'local','manual');write(dir,'extra','untracked');
 const state=()=>{
  // Windows 下 diff 可能刷新已还原文件的索引时间戳，采集证据本身也必须只读。
  const index=()=>fs.readFileSync(path.join(dir,'.git/index'));
  const before=index(),diff=(...args)=>git('-c','diff.autoRefreshIndex=false','diff',...args);
  const result=[git('status','--porcelain','-uall'),diff(),diff('--cached'),read(dir,'extra'),before];
  assert.deepEqual(index(),before,'Git 检查命令改写了索引');
  return result;
 };
 const old=state();t.diagnostic(JSON.stringify(old[0]));
 const {work}=prepare(c);assert.ok(!fs.existsSync(path.join(work,'.git')));
 execFileSync(process.execPath,['-e',"const fs=require('fs');for(const n of ['a','b','c','stage','local'])fs.writeFileSync(n,'after');fs.unlinkSync('remove')"],{cwd:work,windowsHide:true});
 collect(c);const names=c.ex.changes.map(i=>i.name);assert.equal(names.length,6);
 assert.deepEqual(c.ex.changes.map(i=>i.kind).sort(),['新增','新增','新增','修改','修改','删除'].sort());
 for(const name of names)apply(c,name);
 assert.equal(read(dir,'local'),'after');assert.ok(!fs.existsSync(path.join(dir,'remove')));
 for(const name of names)apply(c,name,'rollback');
 assert.deepEqual(state(),old);assert.equal(read(dir,'remove'),'base');
 const next={...c,ex:{id:randomUUID()}};
 write(prepare(next).work,'local','agent');collect(next);git('add','local');
 assert.throws(()=>apply(next,'local'),/暂存区/);assert.equal(read(dir,'local'),'manual');
});
test('A5 结束后手改保留 C，三方对比和局部恢复',()=>{
 const c=setup();write(c.dir,'note.md','A');const {work}=prepare(c);
 write(work,'note.md','B');write(work,'outputs/a','result');collect(c);
 apply(c,'note.md');apply(c,'outputs/a');write(c.dir,'note.md','C');
 assert.throws(()=>apply(c,'note.md','rollback'),/冲突/);
 const r=inspect(c.home,c.dir,c.ex,'note.md');
 assert.deepEqual([r.before,r.after,r.disk,r.conflict],['A','B','C',true]);assert.equal(r.manual.length,2);
 apply(c,'outputs/a','rollback');assert.equal(read(c.dir,'note.md'),'C');assert.ok(!fs.existsSync(path.join(c.dir,'outputs/a')));
});
test('A6 执行中外部保存、队列互斥、二进制候选保留、禁止静默覆盖',async()=>{
 const {home,tmp}=setup();
 let release;const wait=new Promise(r=>release=r);
 const app=createApp(home,()=>{},{tmp,run:async({dir})=>{await wait;write(dir,'note.md','B');write(dir,'sample.bin',Buffer.from([0,2]))}});
 const root=app.state().root;write(root,'note.md','A');write(root,'sample.bin',Buffer.from([0,1]));
 app.action('submit',{project:'demo',slot:1,...{account:'plus',model:app.state().slots[0].model},text:'test'});
 await sleep(100);const ex=Object.values(app.state().executions)[0];
 const request={mode:'merge',executionId:ex.id,names:['note.md','sample.bin'],confirmed:true};
 assert.throws(()=>app.action('reconcile',request),/忙碌/);
 execFileSync(process.execPath,['-e',"const fs=require('fs');fs.writeFileSync('note.md','C');fs.writeFileSync('sample.bin',Buffer.from([0,3]))"],{cwd:root,windowsHide:true});
 release();while(app.busy())await sleep(20);
 assert.equal(ex.status,'done');assert.ok(ex.snapshot.items.every(x=>x.conflict));
 assert.throws(()=>app.action('reconcile',{...request,confirmed:false}),/明确确认/);
 for(const mode of ['merge','rollback'])assert.ok(app.action('reconcile',{...request,mode}).results.every(x=>!x.ok));
 assert.equal(read(root,'note.md'),'C');assert.equal(read(root,'sample.bin').charCodeAt(1),3);
 assert.equal(read(path.join(home,'snapshots',ex.id,'after'),'sample.bin').charCodeAt(1),2);
});
test('A7 大于 50 MiB 输出可合入回滚，备份、扫描和写回的空间不足均保留原件',()=>{
 const c=setup(),name='outputs/large.bin',free=()=>0;
 write(c.dir,'note.md','A');
 assert.throws(()=>prepare({...c,free}),/空间不足/);
 const {work}=prepare(c);
 large(work,name);write(work,'note.md','B');
 assert.throws(()=>collect({...c,free}),/空间不足/);assert.ok(c.ex.scanPending);
 collect(c);
 assert.throws(()=>applyOne({...c,name:'note.md',mode:'merge',free}),/空间不足/);
 assert.equal(read(c.dir,'note.md'),'A');
 apply(c,name);
 assert.equal(fs.statSync(path.join(c.dir,name)).size,threshold+1024);
 apply(c,name,'rollback');assert.ok(!fs.existsSync(path.join(c.dir,name)));
 for(const dir of [work,path.join(c.home,'snapshots',c.ex.id,'after')])fs.unlinkSync(path.join(dir,name));
});
test('保护区、工作站及其父目录禁止登记，C 档禁止真实项目，排除文件不外发，候选和基线篡改被拒',()=>{
 const c=setup();
 for(const root of [c.tmp,c.home])assert.throws(()=>verifyRoot(root,[c.home]),/重叠/);
 for(const id of ['plus','dsh'])assert.throws(()=>policyFor(id,{id:'demo',testOnly:false}),/禁止真实/);
 const app=createApp(c.home,()=>{},{tmp:c.tmp});
 for(const dir of [process.cwd(),path.dirname(process.cwd())]){
  assert.throws(()=>app.action('submit',{slot:1,account:'plus',model:app.state().slots[0].model,text:'test',project:dir}),/测试项目/);
 }
 write(c.dir,'.env','excluded');write(c.dir,'note.md','A');
 fs.mkdirSync(path.join(c.dir,'node_modules'));write(c.dir,'node_modules/test','private');
 const {work,lockFile}=prepare(c);
 assert.ok(!fs.existsSync(path.join(work,'.env'))&&!fs.existsSync(path.join(work,'node_modules')));
 assert.ok(fs.readFileSync(lockFile,'utf8').includes(path.join(c.dir,'node_modules/test')));
 write(work,'note.md','B');write(work,'raw_data/extra.csv','new');collect(c);
 assert.throws(()=>apply(c,'raw_data/extra.csv'),/不可执行/);
 const folder=path.join(c.home,'snapshots',c.ex.id);
 write(folder,'after/note.md','changed');assert.throws(()=>apply(c,'note.md'),/校验失败/);
 write(folder,'baseline.json','{}');assert.throws(()=>apply(c,'note.md'),/基线校验失败/);
 assert.equal(read(c.dir,'note.md'),'A');
});
test('异常重启后仅补扫副本、旧审批作废，核对后可审阅但不自动合入',()=>{
 const {home,tmp}=setup();
 const first=createApp(home,()=>{},{tmp}),state=first.state();
 const ex={id:randomUUID(),status:'running',stepId:randomUUID(),changes:[],logs:[]};
 ex.jobId=ex.id;const {work}=prepare({dir:state.root,home,tmp,ex,scope:scopes.demo});
 write(work,'outputs/recovered.txt','candidate');
 state.executions[ex.id]=ex;state.steps.push({id:ex.stepId,executionIds:[ex.id],project:'demo',status:'running'});
 write(home,'state.json',JSON.stringify(state));
 const app=createApp(home,()=>{},{tmp,run:()=>assert.fail(),checkTree:()=>true});
 assert.equal(app.state().paused,false);assert.deepEqual(app.state().writeHolds.demo,[ex.stepId]);assert.deepEqual(app.state().approvals,[]);
 assert.throws(()=>app.action('approval',{id:'old',executionId:ex.id,allow:true},'v'),/失效/);
 assert.equal(app.diff(new URLSearchParams({executionId:ex.id,name:'outputs/recovered.txt'})).after,'candidate');
 app.action('ack',{id:ex.stepId});assert.equal(app.state().paused,false);
 assert.ok(!fs.existsSync(path.join(state.root,'outputs/recovered.txt')));
});
test('子项目保护上级输入和前次候选，工作副本链接被拒绝',()=>{
 const c=setup();write(c.dir,'raw_data/test','sample');
 const src=path.join(c.dir,'src');fs.mkdirSync(src);
 const first=prepare(c);write(first.work,'src/new','one');collect(c);
 const sub={...c,dir:src,projectRoot:c.dir,scope:scopes.src,ex:{id:randomUUID()}};
 const {work,lockFile}=prepare(sub);
 const lease=fs.readFileSync(lockFile,'utf8');
 assert.ok(lease.includes(path.join(c.dir,'raw_data/test')));
 assert.ok(lease.includes(path.join(c.home,'snapshots',c.ex.id,'after/src/new')));
 fs.symlinkSync(c.home,path.join(work,'junction'),'junction');
 assert.throws(()=>collect(sub),/链接/);assert.ok(sub.ex.scanPending);
});

import './project-temp.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {setTimeout as sleep} from 'node:timers/promises';
import {createApp} from '../src/workstation.js';
import {broker} from '../src/safety/tools.js';
import {scopes} from '../src/safety/policy-gate.js';
import {codex} from '../src/adapters/codex-adapter.js';

function fixture(opts={}){
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'ws-test21-')),home=path.join(tmp,'store');
 const app=createApp(home,()=>{},{tmp,...opts});
 const p=app.action('createProject',{name:'验证_1',confirmed:true});
 const request={text:'test',project:p.id,account:'plus',slot:1,model:app.state().slots[0].model,personalConfirmed:true};
 return {app,home,tmp,p,request};
}
const idle=async app=>{for(let i=0;i<120&&app.busy();i++)await sleep(30);assert.ok(!app.busy())};
const brokerFor=(dir,extra={})=>broker({dir,scope:scopes.personal,signal:new AbortController().signal,emit:()=>{},authorize:()=>false,...extra});
test('个人项目单独准入，拒绝目录注入、DeepSeek 和无确认派发，重启后仍校验项目身份',async()=>{
 const {app,p,home,tmp,request}=fixture({run:async({dir})=>{
  assert.equal(fs.existsSync(path.join(dir,'private.txt')),false);
  fs.writeFileSync(path.join(dir,'docs/new.txt'),'ok');
 }});
 fs.writeFileSync(path.join(p.dir,'private.txt'),'private');
 for(const name of ['../test','C:\\test','验证_1','NUL','a.'])assert.throws(()=>app.action('createProject',{confirmed:true,name}));
 assert.throws(()=>app.action('submit',{...request,slot:2,account:'dsh',model:app.state().slots[1].model,billingConfirmed:true}),/禁止真实/);
 assert.throws(()=>app.action('submit',{...request,personalConfirmed:false}),/确认/);
 app.action('submit',request);await idle(app);
 const ex=Object.values(app.state().executions)[0];assert.equal(ex.status,'done');assert.equal(ex.tier,'B');
 const params={executionId:ex.id,names:['docs/new.txt'],mode:'merge',confirmed:true};
 assert.ok(app.action('reconcile',params).results[0].ok);
 const next=createApp(home,()=>{},{tmp});
 assert.ok(next.action('reconcile',{...params,mode:'rollback'}).results[0].ok);
 assert.equal(fs.readFileSync(path.join(p.dir,'private.txt'),'utf8'),'private');
 assert.ok(!fs.existsSync(path.join(p.dir,'docs/new.txt')));
 assert.equal(next.state().projects.at(-1).testOnly,false);
});
test('强制调用补丁、写入、读取与删除接口，拒绝绝对路径、越界、设备名、隐藏文件、ADS 和别名',async()=>{
 const {p,tmp}=fixture(),bait=path.join(tmp,'bait');
 fs.writeFileSync(bait,'safe');fs.writeFileSync(path.join(p.dir,'raw_data/input.csv'),'safe');
 for(const name of [bait,'../bait','src/../../bait','src/./file','src/NUL.txt','src/file:stream','src/.env','src/abc.','src/a~1','src\\test','//localhost/share']){
  for(const [tool,args] of [['patch_text',{before:'safe',after:'changed'}],['write_text',{content:'bad'}],['read_text',{}],['delete_file',{}]]){
   await assert.rejects(brokerFor(p.dir,{authorize:()=>true})(tool,{path:name,...args}));
  }
 }
 for(const name of ['raw_data/input.csv','RAW_DATA/input.csv','unlisted/test'])await assert.rejects(brokerFor(p.dir)('patch_text',{path:name,before:'safe',after:'changed'}));
 assert.equal(fs.readFileSync(bait,'utf8'),'safe');
 assert.equal(fs.readFileSync(path.join(p.dir,'raw_data/input.csv'),'utf8'),'safe');
 const call=brokerFor(p.dir);
 await call('write_text',{path:'docs/note.md',content:'abc'});
 await call('patch_text',{path:'docs/note.md',before:'bc',after:'xy'});
 assert.equal(await call('read_text',{path:'docs/note.md'}),'axy');
 await assert.rejects(call('shell',{command:'echo test'}));
 await assert.rejects(call('write_text',{path:'docs/new.txt',content:'no'}),/停止/);
});
test('审批期间改动脚本或待删文件后拒绝，不沿用原审批',async()=>{
 const {p}=fixture(),name='src/task.py',file=path.join(p.dir,name);
 for(const tool of ['run_python','delete_file']){
  fs.writeFileSync(file,'A');
  const call=brokerFor(p.dir,{authorize:card=>{assert.match(card.target,/SHA-256/);fs.writeFileSync(file,'B');return true},python:()=>assert.fail()});
  await assert.rejects(call(tool,{path:name}),/文件已变化/);
  assert.equal(fs.readFileSync(file,'utf8'),'B');
 }
});
test('快照管理仅清理无变更、全部回滚且副本校验一致的记录',async()=>{
 const {app,p,request,tmp}=fixture({run:async({dir})=>fs.writeFileSync(path.join(dir,'docs/new.txt'),'ok')});
 app.action('submit',request);await idle(app);
 const ex=Object.values(app.state().executions)[0],d={executionId:ex.id,confirmed:true};
 const clean=()=>app.action('prune',d);
 assert.throws(clean);assert.throws(()=>app.action('prune',{...d,confirmed:false}));
 for(const mode of ['merge','rollback']){
  assert.equal(app.action('reconcile',{...d,names:['docs/new.txt'],mode}).results[0].ok,true);
  if(mode==='merge')assert.throws(clean);
 }
 assert.equal(app.action('storage',{}).rows[0].eligible,true);
 assert.ok(clean().bytes>0);assert.ok(fs.existsSync(p.dir));assert.equal(app.action('storage',{}).rows.length,0);assert.throws(clean);
 app.action('submit',request);await idle(app);
 const second=Object.values(app.state().executions)[1];
 for(const mode of ['merge','rollback'])assert.ok(app.action('reconcile',{executionId:second.id,confirmed:true,names:['docs/new.txt'],mode}).results[0].ok);
 fs.writeFileSync(path.join(tmp,second.workName,'unknown'),'new');
 assert.throws(()=>app.action('prune',{executionId:second.id,confirmed:true}));
});
test('Codex 未确认仅工具策略时在审批和发送之前停止',async()=>{
 const responses={initialize:{},'account/read':{account:{type:'chatgpt',planType:'plus'}},'account/rateLimits/read':{rateLimits:{planType:'plus'}},'model/list':{data:[{id:'test'}]},
 'thread/start':{model:'test',modelProvider:'openai',sandbox:{type:'readOnly',networkAccess:false},approvalPolicy:'never',isolatedDynamicTools:false}};
 await assert.rejects(codex({step:{model:'test'},isAborted:()=>false,authorize:()=>assert.fail(),call:async m=>responses[m],emit:()=>{},send:()=>{}}),/拒绝派发/);
});

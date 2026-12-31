import './project-temp.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import {setTimeout as sleep} from 'node:timers/promises';
import {createApp} from '../src/workstation.js';
import {overlap} from '../src/safety/write-queue.js';

const make=(run,home=fs.mkdtempSync(path.join(os.tmpdir(),'ws-check-')))=>createApp(home,()=>{},{run});
const task=(app,project='demo',n=1)=>{
 const s=app.state().slots[n-1];
 return {slot:s.id,account:s.account,model:s.model,text:'测试',project};
};
async function until(f){
 for(let i=0;i<100;i++){if(f())return;await sleep(10)}assert.fail('等待任务超时');
}
test('父子目录严格排队、执行中换绑、重启保留执行记录',async()=>{
 const home=fs.mkdtempSync(path.join(os.tmpdir(),'ws-check-'));
 let active=0,peak=0;
 const seen=[];
 const app=make(async({dir,step,emit})=>{
  active++;peak=Math.max(peak,active);seen.push([dir,step.model]);emit('session','test-id');emit('log','test output');
  await sleep(90);fs.writeFileSync(path.join(dir,'new.txt'),'sample');active--;emit('exit',0);
 },home);
 const [a,b]=app.state().projects;
 assert.ok(overlap(a.dir,b.dir));assert.ok(overlap(b.dir,a.dir));assert.ok(!overlap(a.dir,home));
 const first=task(app);const {id}=app.action('submit',first);
 await until(()=>active);
 app.action('bind',{slot:1,account:'plus',model:'gpt-6.2-sol'});
 assert.throws(()=>app.action('submit',first));
 app.action('submit',task(app,'src'));
 assert.equal(app.state().steps.at(-1).status,'queued');
 await until(()=>!app.busy());
 assert.deepEqual(seen.map(x=>x[1]),['gpt-6.1-sol','gpt-6.2-sol']);assert.equal(peak,1);
 assert.ok(!overlap(a.dir,seen[0][0])&&!overlap(b.dir,seen[1][0]));
 assert.ok(fs.existsSync(path.join(seen[0][0],'src/sim.py')));
 assert.ok(fs.existsSync(path.join(seen[1][0],'sim.py')));
 assert.equal(fs.existsSync(path.join(a.dir,'new.txt')),false);
 const recovered=make(null,home).state();
 const ex=recovered.executions[recovered.steps.find(s=>s.id===id).executionIds[0]];
 assert.equal(ex.session,'test-id');assert.equal(recovered.steps.length,2);
 assert.deepEqual(ex.changes,[{kind:'新增',name:'new.txt'}]);
 assert.equal(ex.exit,0);
});
test('计费保护、拒绝任意目录和越界文件、文本预览',()=>{
 const a=make(null);
 assert.throws(()=>a.action('submit',task(a,'demo',2)),/确认/);
 assert.throws(()=>a.action('submit',task(a,'other')),/测试项目/);
 assert.throws(()=>a.files(new URLSearchParams('project=src&name=../docs/note.md')));
 assert.throws(()=>a.files(new URLSearchParams('project=demo&name=../../state.json')));
 fs.writeFileSync(path.join(a.state().root,'test.svg'),'<script>alert(1)</script>');
 assert.equal(a.files(new URLSearchParams('project=demo&name=test.svg')).text,'<script>alert(1)</script>');
});
test('中断后父子目录暂停写入，其他项目不被阻塞，核对后恢复原队列',async t=>{
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'ws-scope-'));
 t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
 const seen=[];
 const app=createApp(path.join(tmp,'home'),()=>{},{tmp,run:async({signal,step})=>{
  seen.push(step.id);
  if(seen.length===1)await new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}));
 }});
 const ids=[1,2,3].map(()=>app.action('submit',task(app)).id);
 await until(()=>seen.length);
 app.action('cancel',{id:ids[2]});app.action('cancel',{id:ids[0]});
 await until(()=>app.state().writeHolds.demo);
 assert.deepEqual(app.state().writeHolds.src,[ids[0]]);
 assert.throws(()=>app.action('submit',task(app,'src')),/仅可只读/);
 assert.deepEqual(seen,[ids[0]]);assert.throws(()=>app.action('submit',task(app)));
 const project=app.action('createProject',{name:'另一个项目',confirmed:true}).id;
 const other=app.action('submit',{...task(app,project),personalConfirmed:true}).id;
 await until(()=>seen.includes(other));
 assert.deepEqual(seen,[ids[0],other]);await until(()=>app.state().steps.at(-1).status==='done');
 app.action('ack',{id:ids[0]});await until(()=>!app.busy());assert.deepEqual(seen,[ids[0],other,ids[1]]);
});
test('异常启动不重跑',()=>{
 const home=fs.mkdtempSync(path.join(os.tmpdir(),'ws-check-'));
 make(null,home);
 const file=path.join(home,'state.json'),state=JSON.parse(fs.readFileSync(file));
 state.steps=[{status:'queued',id:'x'},{status:'running',id:'y'}];fs.writeFileSync(file,JSON.stringify(state));
 const app=make(()=>assert.fail(),home);
 assert.ok(app.state().paused);assert.ok(app.state().steps.every(x=>x.status==='review'));
});

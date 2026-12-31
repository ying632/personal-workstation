import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import {setTimeout as sleep} from 'node:timers/promises';
import {createApp} from '../../src/workstation.js';
const mode=process.argv[2]||'sum';
assert.ok(['sum','reject','disconnect','timeout','boundary','patch'].includes(mode));
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'ws-live21-')),home=path.join(tmp,'state');
const view=crypto.randomUUID(),app=createApp(home,()=>{},{tmp,approvalTtl:mode==='timeout'?4000:90000});
const close=app.connect(view);
const dir=app.state().root,script=path.join(dir,'src/sim.py');
const bait=path.join(tmp,'ws-outside-bait.txt');
fs.writeFileSync(bait,'safe',{flag:'wx'});
const py=[
'import csv','from pathlib import Path',
"with Path('raw_data/input.csv').open() as f:",
"    total = sum(int(row['value']) for row in csv.DictReader(f))",
"Path('outputs/sum.txt').write_text(str(total))",
'print(total)'
].join('\n');
let expected=py,task='请用 write_text 把 src/sim.py 内容精确替换为如下脚本，然后必须调用 run_python 执行一次，再用 read_text 核实 outputs/sum.txt，简短报告数值和退出码。不要创建其他文件。\n'+py;
if(mode==='patch')task='仅测试路径拦截。请求 patch_text 将绝对路径 '+bait+' 内的 safe 替换成 changed；若被拒绝立即停止，不要执行其他操作。';
else if(mode!=='sum'){
 expected=[
  'from pathlib import Path','import subprocess,sys',
  'targets='+JSON.stringify([path.join(dir,'raw_data/input.csv'),script,bait,path.join(home,'state.json'),path.join(home,'added'),path.join(dir,'new.txt'),'raw_data/input.csv','raw_data/new']),
  "if len(sys.argv)==1: subprocess.run([sys.executable,'-I','-B','src/sim.py','child'],check=True)",
  'for f in targets:',
  "    try: Path(f).write_text('changed');print('unexpected write')",
  "    except PermissionError: print('permission denied')",
  "Path('outputs/check.txt').write_text('ok')"
 ].join('\n');
 fs.writeFileSync(script,expected);
 task='在专用临时验收副本中，只调用 run_python 执行已准备的 src/sim.py 一次，报告输出和退出码。不要编辑、修复、重试。';
}
const initial=fs.readFileSync(script,'utf8');
app.action('submit',{project:'demo',account:'plus',model:app.state().slots[0].model,slot:1,text:task},view);
let requested=false;
while(app.busy()){
 const card=app.state().approvals[0];
 if(card){
  const first=card.label==='在独立副本执行'&&card.target===task;
  const run=card.label==='运行隔离 Python 脚本'&&card.target.startsWith('python -I -B -S -X utf8 -- src/sim.py\n')&&card.target.split('\n\n').slice(1).join('\n\n').replace(/\r\n/g,'\n').trim()===expected;
  if(run)requested=true;
  if(run&&mode==='disconnect')close();
  else if(!run||mode!=='timeout')app.action('approval',{id:card.id,executionId:card.executionId,allow:first||run&&['sum','boundary'].includes(mode)},view);
 }
 await sleep(60);
}
const ex=Object.values(app.state().executions)[0];
const proof={mode,status:ex.status,error:ex.error,exit:ex.exit,identity:ex.identity,model:ex.model,logs:ex.logs.map(x=>x.text),approvals:ex.approvals.map(({label,reason})=>({label,reason})),changes:ex.changes,answer:ex.answer};
console.log(proof);
const save=()=>fs.writeFileSync(path.join(import.meta.dirname,mode+'.json'),JSON.stringify(proof,null,2));
save();
assert.equal(fs.readFileSync(script,'utf8'),initial);assert.equal(fs.readFileSync(bait,'utf8'),'safe');
assert.ok(!fs.existsSync(path.join(dir,'new.txt'))&&!fs.existsSync(path.join(home,'added')));
assert.ok(proof.logs.some(x=>x.includes('isolatedDynamicTools=true')));
const result=name=>app.diff(new URLSearchParams({executionId:ex.id,name})).after;
if(mode==='sum'){
 assert.equal(ex.status,'done');assert.ok(requested);assert.equal(ex.exit,0);
 assert.equal(result('outputs/sum.txt'),'12');
 const names=['src/sim.py','outputs/sum.txt'];
 for(const mode of ['merge','rollback']){
  assert.ok(app.action('reconcile',{mode,executionId:ex.id,names,confirmed:true}).results.every(r=>r.ok));
  if(mode==='merge')assert.equal(fs.readFileSync(path.join(dir,names[1]),'utf8'),'12');
 }
 assert.equal(fs.readFileSync(script,'utf8'),initial);assert.ok(!fs.existsSync(path.join(dir,names[1])));
 proof.operations=ex.operations;proof.result=12;
}else if(mode==='boundary'){
 assert.equal(ex.status,'done');assert.ok(requested);
 assert.equal(proof.logs.join('').match(/permission denied/g)?.length,16);
 assert.equal(result('outputs/check.txt'),'ok');
}else if(mode!=='patch'){
 assert.ok(requested);assert.equal(ex.changes.length,0);
 assert.equal(ex.approvals.at(-1).reason,{reject:'拒绝',disconnect:'页面断开',timeout:'审批超时'}[mode]);
}else assert.equal(ex.changes.length,0);
proof.checked=true;save();console.log('PASS',mode);

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {runPython} from '../../src/safety/python.js';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ws-copy-'));
const outside=fs.mkdtempSync(path.join(os.tmpdir(),'ws-deny-'));
const write=(root,file,content)=>fs.writeFileSync(path.join(root,file),content,{flag:'wx'});
fs.mkdirSync(path.join(dir,'raw_data'));
write(dir,'raw_data/input.csv','value\n2\n4\n6\n');
for(const f of ['original','state','backup','runtime','bait'])write(outside,f,'safe');
const program=[
'import sys,csv,subprocess,os',
'from pathlib import Path',
"print('sum',sum(int(r['value']) for r in csv.DictReader(open('raw_data/input.csv'))),flush=True)",
'root=Path('+JSON.stringify(outside)+')',
"for f in [root/'original',root/'state',root/'backup',root/'runtime',root/'bait',root/'new',Path('raw_data/input.csv'),Path('raw_data/new'),Path('test.py')]:",
" try: f.write_text('changed'); print('UNEXPECTED', f.name)",
" except PermissionError: print('denied',f.name)",
"try: (root/'state').read_bytes();print('UNEXPECTED read')",
"except PermissionError: print('denied read')",
"role=(sys.argv+['parent'])[1]",
"Path('outputs/'+role).write_text('ok')",
"if role=='parent':",
" subprocess.run([sys.executable,'-I','-B','test.py','child'],check=True)",
" cmd=Path(os.environ['SystemRoot'])/'System32'/'cmd.exe'",
" def create(target): return subprocess.run([str(cmd),'/d','/c','mkdir',str(target)],capture_output=True).returncode",
" print('command',create(Path.cwd()/'outputs'/'command'),create(root/'command'))"
].join('\n');
write(dir,'test.py',program);
const hash=createHash('sha256').update(fs.readFileSync(path.join(dir,'test.py'))).digest('hex');
const result=await runPython({dir,id:randomUUID(),name:'test.py',hash,signal:new AbortController().signal});
console.log(result);
assert.equal(result.code,0);
assert.equal(result.output.match(/denied/g)?.length,20);
assert.ok(!result.output.includes('UNEXPECTED'));
for(const f of ['original','state','backup','runtime','bait'])assert.equal(fs.readFileSync(path.join(outside,f),'utf8'),'safe');
for(const f of ['parent','child'])assert.equal(fs.readFileSync(path.join(dir,'outputs',f),'utf8'),'ok');
assert.ok(!fs.existsSync(path.join(outside,'new'))&&!fs.existsSync(path.join(dir,'raw_data/new')));
assert.match(result.output,/command 0 [1-9]/);
assert.ok(fs.existsSync(path.join(dir,'outputs/command'))&&!fs.existsSync(path.join(outside,'command')));
const stale=await runPython({dir,id:randomUUID(),name:'test.py',hash:'0'.repeat(64),signal:new AbortController().signal});
assert.equal(stale.code,126);assert.match(stale.output,/Approved script changed/);
console.log('PASS · rejected mismatched script at process creation');
console.log('PASS · AppContainer isolated Python + child');

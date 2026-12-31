import './project-temp.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {broker,Recoverable} from '../src/safety/tools.js';
import {scopes} from '../src/safety/policy-gate.js';
import {createApp} from '../src/workstation.js';
import {codex} from '../src/adapters/codex-adapter.js';
import {preview} from '../src/store/state.js';
import {fingerprint} from '../src/safety/runtime.js';
const temp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'ws-22-'));
function agent(overrides={}){
 const dir=temp(),cards=[];
 fs.writeFileSync(path.join(dir,'sim.py'),'print(12');
 const call=broker({dir,scope:scopes.demo,signal:new AbortController().signal,emit:()=>{},authorize:c=>{cards.push(c);return true},...overrides});
 return {call,dir,cards};
}
const run={path:'sim.py'};
test('语法错误返回 stderr，修复后脚本重新审批并返回成功',async()=>{
 const {call,cards}=agent({python:async({dir})=>fs.readFileSync(path.join(dir,'sim.py'),'utf8')==='print(12)'?{code:0,output:'12'}:{code:1,output:'stderr\nSyntaxError'}});
 await assert.rejects(call('run_python',run),e=>e instanceof Recoverable&&e.message.includes('SyntaxError')&&e.message.includes('退出码 1'));
 await call('patch_text',{...run,before:'print(12',after:'print(12)'});
 assert.match(await call('run_python',run),/退出码 0\n12/);
 assert.equal(cards.length,2);assert.notEqual(cards[0].target,cards[1].target);
});
test('文件不存在、补丁不唯一、超长文件可恢复，长文本支持按行读取',async()=>{
 const {dir,call}=agent();
 await assert.rejects(call('read_text',{path:'missing'}),Recoverable);
 await assert.rejects(call('patch_text',{...run,before:'missing',after:'x'}),Recoverable);
 fs.writeFileSync(path.join(dir,'long.txt'),'abcd\n'.repeat(30000)+'END');
 await assert.rejects(call('read_text',{path:'long.txt'}),Recoverable);
 assert.match(await call('read_lines',{path:'long.txt',startLine:30000,endLine:30001}),/abcd\nEND/);
 assert.equal(await call('read_text',run),'print(12');
});
test('超过 5 次执行或连续 4 次业务错误停止，安全拒绝和监管异常不能恢复',async()=>{
 const a=agent({python:async()=>({code:0,output:'ok'})});
 for(let i=0;i<5;i++)await a.call('run_python',run);
 await assert.rejects(a.call('run_python',run),/5 次/);assert.equal(a.cards.length,5);
 const b=agent();
 for(let i=0;i<3;i++)await assert.rejects(b.call('read_text',{path:'absent'}),Recoverable);
 await assert.rejects(b.call('read_text',{path:'absent'}),/连续 4/);
 await assert.rejects(b.call('read_text',run),/已停止/);
 for(const opts of [{authorize:()=>false},{python:async()=>({code:126,output:'JobHost'})},{python:async()=>{throw Error('进程组未清空')}}]){
  const {call}=agent(opts);
  await assert.rejects(call('run_python',run),e=>!(e instanceof Recoverable));
  await assert.rejects(call('read_text',run),/已停止/);
 }
});
test('工位换绑不改变入队档位和运行环境，过期配置、非法档位被拒绝',async()=>{
 const tmp=temp(),executed=[];
 const app=createApp(path.join(tmp,'home'),()=>{},{tmp,run:async({step})=>executed.push(step)});
 const base={slot:1,account:'plus',model:app.state().slots[0].model};
 assert.equal(app.state().slots[0].effort,'medium');
 assert.throws(()=>app.action('bind',{...base,effort:'invalid'}));
 app.action('bind',{...base,effort:'high',environment:'science'});
 const data={...base,effort:'high',environment:'science',project:'demo',text:'check'};
 app.action('submit',data);app.action('bind',{...base,effort:'low',environment:'standard'});
 assert.throws(()=>app.action('submit',data),/已变更/);
 while(app.busy())await sleep(10);
 assert.equal(executed[0].effort,'high');assert.equal(executed[0].environment,'science');
});
test('客户端模型可用档位约束 turn/start，已恢复的工具错误不残留失败标记',async()=>{
 let event,params;
 const mock={send(){},emit(){},isAborted:()=>false,onEvent:f=>event=f,onCancel(){},enableTools(){},authorize:()=>true,recoverableCount:()=>1,
  call:async(m,p)=>{
   if(m==='turn/start'){
    params=p;
    event('item/completed',{threadId:'t',item:{type:'dynamicToolCall',status:'failed'}});
    event('turn/completed',{threadId:'t',turn:{status:'completed'}});return {turn:{id:'x'}};
   }
   return {'account/read':{account:{type:'chatgpt',planType:'plus'}},'account/rateLimits/read':{rateLimits:{planType:'plus'}},
    'model/list':{data:[{id:'m',supportedReasoningEfforts:[{reasoningEffort:'high'}]}]},
    'thread/start':{thread:{id:'t'},model:'m',modelProvider:'openai',sandbox:{type:'readOnly',networkAccess:false},isolatedDynamicTools:true,approvalPolicy:'never'}}[m];
  }};
 await assert.rejects(codex({...mock,step:{model:'m',effort:'low'}}),/不支持/);
 assert.equal(params,undefined);
 await codex({...mock,step:{model:'m',effort:'high'}});
 assert.equal(params.effort,'high');
});
test('个人目录入口仅接受已有个人项目编号，拒绝传入盘符或其他参数',()=>{
 const tmp=temp(),app=createApp(path.join(tmp,'home'),()=>{},{tmp,reveal:dir=>dir});
 const p=app.action('createProject',{name:'测试',confirmed:true});
 assert.equal(app.action('reveal',{project:p.id}),p.dir);
 for(const d of [{project:'demo'},{project:'C:\\'},{project:p.id,path:'..'}])assert.throws(()=>app.action('reveal',d));
});
test('PNG / JPEG 只预览验证过的位图，伪装为图片的脚本无效，篡改改变缓存指纹',()=>{
 const dir=temp();
 for(const ext of ['jpg','png']){
  const n='plot.'+ext;
  fs.copyFileSync(path.resolve(import.meta.dirname,'../验收/阶段2.2',n),path.join(dir,n));
  assert.match(preview(dir,n).image,/^data:image\/(jpeg|png);base64,/);
  const before=fingerprint(dir).sha256;
  fs.writeFileSync(path.join(dir,n),'<script>alert(1234)</script>');
  assert.throws(()=>preview(dir,n),/图片无效/);
  assert.notEqual(fingerprint(dir).sha256,before);
 }
});

import './project-temp.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {createApp} from '../src/workstation.js';
import {deepseek} from '../src/adapters/acp-adapter.js';
import {codex} from '../src/adapters/codex-adapter.js';
import {runAgent,runTransport} from '../src/adapters/index.js';
import {mergeUsage,usageToday} from '../src/store/usage.js';
const agy={account:'agy',text:'test'};
const noop=()=>{};
const idle=async app=>{for(let i=0;i<300;i++){if(!app.busy())return;await wait(10)}assert.fail('timeout')};
const build=(run,lookup)=>{
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'ws41-'));
 return createApp(path.join(tmp,'home'),noop,{tmp,run,lookup,checkTree:()=>true});
};
test('Google 禁止从运行时、传输层以及请求参数恢复旧权限',async()=>{
 for(const run of [runAgent,runTransport])await assert.rejects(run({step:agy}),/暂停任务派发/);
 const app=build(()=>assert.fail());
 assert.equal(app.state().verified.agy,'gemini-4-hydrogen');
 assert.throws(()=>app.action('bind',{...agy,slot:2,model:'fake',metadata:true,billingConfirmed:true}),/暂停任务派发/);
 assert.equal(app.state().slots[1].account,'dsh');
});
test('每日按执行去重、过滤昨天及旧账号，区分不支持计数和零，保留最近上下文',()=>{
 const now=new Date(2026,11,30,12),started=+now-10000;
 const a={account:'plus',identity:'A',started};
 const usage=mergeUsage(mergeUsage({}, {tokens:10,used:8,size:100}),{tokens:20});
 const data={accounts:[{id:'plus',identity:'A'},{id:'dsh'},{id:'agy',identity:'Z'}],
  slots:[{account:'plus'},{account:'plus'}],
  executions:{one:{...a,usage},two:{...a,usage:{tokens:5}},yesterday:{...a,usage,started:started-86400000},
  foreign:{...a,identity:'B',usage:{tokens:900}},d:{started,account:'dsh',usage:{used:20,size:200}},g:{started,account:'agy',identity:'Z',usage:{tokens:0}}}};
 const r=usageToday(data,now);
 assert.deepEqual(r.plus,{tokens:25,reported:2,attempts:2,context:{used:8,size:100,started}});
 assert.equal(r.dsh.tokens,null);assert.equal(r.dsh.context.used,20);assert.equal(r.agy.tokens,0);
});
test('Harness 原生档位、切换确认、拒批及仅限官方按量通道',async()=>{
 for(const scenario of ['ok','mismatch','denied','billing','unavailable']){
  const calls=[],record=[];
  const current=JSON.stringify(['deepseek-official','deepseek-v4-flash']);
  const options=(effort,m=current)=>[{id:'model',currentValue:m},{id:'reasoning_effort',currentValue:effort,options:['off','low','high','max'].map(value=>({value}))}];
  const action=()=>deepseek({dir:'test',step:{model:'deepseek-v4-flash',billingConfirmed:scenario!=='billing',effort:scenario==='unavailable'?'invalid':'max'},
   authorize:async()=>scenario!=='denied',isAborted:()=>false,emit:(k,v)=>record.push([k,v]),onEvent:noop,onCancel:noop,
   call:async(k,p)=>{
    calls.push(k);
    if(k==='initialize')return {protocolVersion:1};
    if(k==='session/new')return {sessionId:'s',configOptions:options('high')};
    if(k==='session/set_config_option'){
     assert.equal(p.configId,'reasoning_effort');assert.equal(p.value,'max');
     return {configOptions:options('max',scenario==='mismatch'?'deepseek-account':current)};
    }
    if(k==='session/prompt')return {stopReason:'end_turn',usage:{totalTokens:27}};
   }});
  if(scenario==='ok'){
   await action();assert.ok(record.some(([k,v])=>k==='effort'&&v==='max'));assert.equal(calls.at(-1),'session/prompt');
  }else{await assert.rejects(action());assert.ok(!calls.includes('session/prompt'))}
 }
});
test('Harness 入队档位固化，换绑后不串号，不改变按量审批或开放个人项目',async()=>{
 let seen;
 const app=build(async({step})=>{seen=step},async(id,dir,emit)=>emit('dshLevels',{choices:['off','low','high','max'],current:'high'}));
 const b={slot:2,account:'dsh',model:'deepseek-v4-flash',effort:'low'};
 await app.action('refresh',{account:'dsh'});
 app.action('bind',b);
 const payload={...b,text:'check',project:'demo'};
 assert.throws(()=>app.action('submit',payload),/按量/);
 assert.throws(()=>app.action('bind',{...b,effort:'medium'}));
 assert.throws(()=>app.action('bind',{...b,environment:'standard'}));
 app.action('submit',{...payload,billingConfirmed:true});
 app.action('bind',{slot:2,account:'plus',model:'gpt-6.1-sol'});await idle(app);
 assert.equal(seen.account,'dsh');assert.equal(seen.effort,'low');
});
test('Plus 账号变更在创建会话前阻止，认证失败暂停本项目写入并提示重登，不切按量接口',async()=>{
 let turns=0;
 const app=build(async({step,emit})=>{
  turns++;
  await codex({step,emit,send:noop,call:async k=>{
   assert.ok(['initialize','account/read'].includes(k));
   if(k==='account/read')return {account:{type:'chatgpt',planType:'plus'},userId:'foreign'};
  }});
 },async(id,dir,emit)=>emit('identity','ChatGPT Plus · 00000000'));
 await app.action('refresh',{account:'plus'});
 const s={project:'demo',text:'check',account:'plus',slot:1,model:'gpt-6.1-sol'};
 app.action('submit',s);app.action('submit',s);
 for(let i=0;i<60&&!app.state().writeHolds.demo;i++)await wait(20);
 const state=app.state();assert.equal(turns,1);assert.deepEqual(state.writeHolds.demo,[state.steps[0].id]);
 assert.equal(state.steps[1].status,'queued');assert.equal(state.steps[0].status,'review');
 assert.equal(Object.values(state.executions)[0].authRequired,true);
 assert.equal(state.accounts[0].identity,'ChatGPT Plus · 00000000');assert.match(state.steps[0].error,/重新登录/);
});

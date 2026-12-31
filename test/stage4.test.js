import './project-temp.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {antigravity,parseQuota,requireQuota,oauthIdentity,verifyGoogleAccount,googleStatus} from '../src/adapters/antigravity.js';
import {createApp} from '../src/workstation.js';
import {policyFor} from '../src/safety/policy-gate.js';
const model='gemini-4-hydrogen';
const id=name=>oauthIdentity('Signed in as '+name+'@example.invalid (Google OAuth).');
const usage=(fraction=0.7)=>({status:'SUCCESS',command:{data:{groups:['gemini','3p'].map(key=>({
 buckets:['5h','weekly'].map(window=>({id:key+'-'+window,window,remaining_fraction:fraction,reset_time:'2027-01-01T00:00:00Z'}))
}))}}});
const info=()=>({identity:id('a'),groups:parseQuota(usage()),updatedAt:Date.now()});
test('只重查 Google 状态，临时失败最多重试三次，登录异常、中断和零额度不重试',async()=>{
 const ac=new AbortController(),tries=[],delays=[];
 let result=['bad',JSON.stringify(usage(null)),JSON.stringify(usage())];
 const query=()=>googleStatus({},ac.signal,{model,read:async(_,args)=>{
  tries.push(args.join(' '));return args[0]==='login'?'Signed in as a@example.invalid (Google OAuth).':result.shift();
 },delay:async ms=>delays.push(ms)});
 requireQuota(await query(),model);assert.deepEqual(delays,[600,1500]);
 result=Array(4).fill('network error sk-sensitive123456');
 await assert.rejects(query(),e=>e.quotaUnavailable&&/网络.*3 次/.test(e.message)&&!e.message.includes('sensitive'));
 assert.deepEqual(delays.slice(2),[600,1500,3000]);
 result=['401 Unauthorized'];await assert.rejects(query(),e=>e.googleAuth);
 result=[JSON.stringify(usage(0))];const empty=await query();
 assert.throws(()=>requireQuota(empty,model),/用完/);
 assert.equal(delays.length,5);assert.ok(tries.every(s=>['login --status','usage --json'].includes(s)));
 await assert.rejects(googleStatus({},ac.signal,{read:async(_,args)=>args[0]==='login'?'Signed in as a@example.invalid (Google OAuth).':'timeout',
  delay:async()=>ac.abort()}),{name:'AbortError'});
});
test('手动查询故障保留上次 Google 额度及身份，成功后清除故障提示',async()=>{
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'ws-quota-'));let fail=false;
 const app=createApp(path.join(tmp,'home'),()=>{},{tmp,lookup:async(_,dir,emit)=>{
  if(fail)throw Object.assign(Error('Google 状态查询超时'),{quotaUnavailable:true});
  emit('identity',id('a'));emit('models',[model]);emit('googleUsage',info());
 }});
 const refresh=()=>app.action('refresh',{account:'agy'});
 await refresh();const account=app.state().accounts.find(a=>a.id==='agy'),start=account.google.updatedAt;
 fail=true;await assert.rejects(refresh(),/超时/);
 assert.equal(account.google.updatedAt,start);assert.match(account.quotaError,/超时/);assert.equal(account.stale,false);
 fail=false;await refresh();assert.equal(account.quotaError,undefined);
});
function mock(){
 const calls=[],events=[];
 let onmessage;
 const config=m=>[{id:'mode',currentValue:'default'},{id:'model',currentValue:m,options:[{value:model,name:'Hydrogen'},{value:'gemini-pro-orchestrator'},{value:'unsupported'}]}];
 const session={sessionId:'s',configOptions:config('another'),_meta:{antigravity:{tier:{id:'g1-pro-tier'}}}};
 const params={step:{googleId:id('a'),model,text:'test'},dir:'temp',google:info(),verifyAccount:async()=>{},checkRules:()=>{},authorize:async()=>true,
  emit:(k,v)=>events.push([k,v]),onEvent:f=>onmessage=f,onCancel(){},isAborted:()=>false,send(){},
  call:async(k,p)=>{
   calls.push(k);
   if(k==='initialize')return {protocolVersion:1,agentInfo:{version:'1.6.6'},authMethods:[{id:'oauth-personal'}],agentCapabilities:{sessionCapabilities:{close:{}}}};
   if(k==='session/new'){assert.deepEqual(p.mcpServers,[]);return session}
   if(k==='session/set_config_option')return {configOptions:config(p.value)};
   if(k==='session/prompt'){
    for(const sessionId of ['other','s'])onmessage('session/update',{sessionId,update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:sessionId}}});
    return {stopReason:'end_turn'};
   }
  }};
 return {calls,events,session,params};
}
test('Google OAuth 身份脱敏与登录方式限定',()=>{
 assert.equal(id('a'),id('A'));assert.notEqual(id('a'),id('b'));assert.ok(!id('a').includes('@'));
 for(const s of ['','Signed in as a@example.invalid (API key).','Not signed in'])assert.throws(()=>oauthIdentity(s),/登录/);
});
test('Google 状态查询的进程故障不会被误报为登录失效',async t=>{
 const home=fs.mkdtempSync(path.join(os.tmpdir(),'ws-google-failure-'));
 t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
 const runtime={exe:process.execPath,home,env:{...process.env,WS_READ_LEASE:path.join(home,'missing.txt')}};
 await assert.rejects(verifyGoogleAccount(runtime,new AbortController().signal),e=>!e.googleAuth&&/监管器/.test(e.message));
 assert.throws(()=>oauthIdentity('Not signed in'),e=>e.googleAuth===true);
});
test('官方额度分组，零、未知、过期和不完整数据分别拦截',()=>{
 const g=info();assert.equal(g.groups.gemini.primary.windowDurationMins,300);assert.ok(g.groups['3p'].secondary.resetsAt>0);
 requireQuota(g,model);requireQuota(g,'claude-opus-5-5');
 assert.throws(()=>requireQuota({...g,updatedAt:0},model),/暂不可用/);
 for(const f of [null,1.5,-1])assert.throws(()=>requireQuota({...g,groups:parseQuota(usage(f))},model),/暂不可用/);
 assert.throws(()=>requireQuota({...g,groups:parseQuota(usage(0))},model),/用完/);
 const bad=usage();bad.command.data.groups[0].buckets.pop();assert.equal(parseQuota(bad).gemini,undefined);
});
test('认证、套餐、余额、拒批、账号变更及模式异常时绝不发送且不回退 API',async()=>{
 for(const mutate of [
  m=>m.session._meta.antigravity.tier.id='free',
  m=>m.params.google.identity=id('another'),
  m=>m.params.google.groups={},
  m=>m.params.authorize=async()=>false,
  m=>m.params.verifyAccount=async()=>{throw Error('换号')},
  m=>{m.session.configOptions[1].currentValue=model;m.session.configOptions[0].currentValue='auto'}
 ]){
  const m=mock();mutate(m);await assert.rejects(antigravity(m.params));
  assert.ok(!m.calls.includes('session/prompt'));assert.ok(!m.calls.includes('authenticate'));
 }
});
test('仅发现已知单模型，校验切换结果，隔离不同会话，不重复发送',async()=>{
 const m=mock();await antigravity(m.params);
 assert.deepEqual(m.calls,['initialize','session/new','session/set_config_option','session/prompt','session/close']);
 assert.deepEqual(m.events.find(([k])=>k==='models')[1],[model]);
 assert.deepEqual(m.events.filter(([k])=>k==='delta'),[['delta','s']]);
 const n=mock();await antigravity({...n.params,metadata:true});
 assert.deepEqual(n.calls,['initialize','session/new','session/close']);
});
test('纯文本 Google 只发送审批中展示的输入，工具及审批后配置变化均阻止继续',async()=>{
 const m=mock(),attachment={name:'模拟.csv',text:'value\n2\n'};
 let shown,actual;
 const call=m.params.call;
 await antigravity({...m.params,attachment,authorize:async card=>{shown=card.target;return true},
  call:async(k,p)=>{if(k==='session/prompt')actual=p.prompt[0].text;return call(k,p)}});
 assert.ok(shown.endsWith(actual));assert.ok(actual.endsWith(JSON.stringify(attachment)));
 const n=mock();await assert.rejects(antigravity({...n.params,checkRules:()=>{throw Error('权限变更')}}),/权限变更/);
 assert.ok(!n.calls.includes('session/prompt'));
 const v=mock();let receive;
 await assert.rejects(antigravity({...v.params,onEvent:f=>receive=f,call:async(k,p)=>{
  if(k==='session/prompt')receive('session/update',{sessionId:'s',update:{sessionUpdate:'tool_call',kind:'read'}});
  return v.params.call(k,p);
 }}),/禁止使用任何工具/);
});
test('工位共享单个 Google 账号、模拟换号拒绝旧绑定、断线保留历史、C 档拒绝个人项目及协作',async()=>{
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'ws-stage4-'));
 let who='a',offline=false;
 const app=createApp(path.join(tmp,'home'),()=>{},{tmp,checkTree:()=>true,
  lookup:async(k,emitDir,emit)=>{
   if(offline)throw Error('断线');
   emit('identity',id(who));emit('models',[model]);emit('googleUsage',{groups:info().groups});
  },run:async({dir,emit})=>{fs.writeFileSync(path.join(dir,'unexpected.txt'),'unsafe');emit('exit',0)}});
 const bind={account:'agy',model,googleId:id(who),slot:1};
 const payload={...bind,project:'demo',text:'test'};
 assert.throws(()=>app.action('bind',bind));
 await app.action('refresh',{account:'agy'});
 // 旧版绑定不可沿用。
 assert.throws(()=>app.action('bind',bind),/暂停任务派发/);
 for(const slot of [1,3])Object.assign(app.state().slots[slot-1],{account:'agy',model,googleId:id('a'),effort:undefined,environment:undefined});
 assert.equal(app.state().accounts.filter(a=>a.id==='agy').length,1);
 assert.throws(()=>app.action('team',{project:'demo',mode:'relay',text:'x',members:[1,3].map(slot=>({...bind,slot,task:'x'}))}),/Plus/);
 const p=app.action('createProject',{name:'临时',confirmed:true});
 assert.throws(()=>app.action('submit',{...payload,project:p.id,personalConfirmed:true}),/禁止真实/);
 assert.throws(()=>policyFor('agy',{...p,kind:'personal',testOnly:false}),/禁止真实/);
 assert.throws(()=>app.action('submit',payload),/暂停任务派发/);
 const s={...payload,id:'legacy-google',status:'failed',executionIds:['before']};
 app.state().steps.push(s);
 app.state().executions.before={id:'before',stepId:s.id,ended:1,snapshot:{items:[]}};
 assert.throws(()=>app.action('retry',{id:s.id,executionId:'before'}),/暂停任务派发/);
 assert.throws(()=>app.action('reconcile',{executionId:s.executionIds[0],mode:'merge',names:['unexpected.txt'],confirmed:true}),/不可写回/);
 who='b';await app.action('refresh',{account:'agy'});
 assert.throws(()=>app.action('submit',payload),/绑定/);
 assert.throws(()=>app.action('retry',{id:s.id,executionId:s.executionIds[0]}),/绑定/);
 app.action('bind',{...bind,googleId:id('b'),analysisOnly:true});
 offline=true;await assert.rejects(app.action('refresh',{account:'agy'}),/断线/);
 const a=app.state().accounts.find(a=>a.id==='agy');
 assert.equal(a.stale,true);assert.equal(a.identity,id('b'));assert.ok(a.google.groups.gemini);
 assert.throws(()=>app.action('submit',{...payload,googleId:id('b')}),/刷新/);
});

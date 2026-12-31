import './project-temp.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as wait} from 'node:timers/promises';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createApp} from '../src/workstation.js';
import {provider,catalog,relay} from '../src/adapters/sub2api.js';
import {codex} from '../src/adapters/codex-adapter.js';
import {requireAnalysisRules} from '../src/adapters/agy-runtime.js';
import rules from '../runtime/agy-analysis.json' with {type:'json'};
const noop=()=>{};
const tmp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'ws42-test-'));
const step={account:'sub2api',slot:3,providerId:'A',expectedIdentity:'A',billingConfirmed:true,project:'demo',text:'ok',model:'gpt-6.3-astra',effort:'high',environment:'standard'};
test('Sub2API 未固定的主机、缺少的凭据和无效目录均拒绝，模型只接受文本系列',async()=>{
 assert.throws(()=>provider('[model_providers.sub2api]\nbase_url="https://example.invalid/v1"\nwire_api="responses"\nenv_key="SUB2API_API_KEY"','fake-key'),/配置/);
 assert.throws(()=>provider('',''),/配置/);
 const models=await catalog({request:async()=>Response.json({data:[step.model,step.model,'gpt-5-image','other'].map(id=>({id}))})},new AbortController().signal,noop);
 assert.deepEqual(models,[step.model]);
 await assert.rejects(catalog({request:async()=>Response.json({data:[]})},new AbortController().signal,noop));
});
test('Sub2API 只准批准后的本地请求，拒绝错密钥、额外调用和未授权模型',async()=>{
 let sent=0,asked=0;
 const remote={identity:'A',request:async(route,signal,body)=>{
  assert.equal(route,'responses');assert.equal(JSON.parse(body).client_metadata,undefined);
  sent++;return new Response('ok');
 }};
 const start=step=>relay({step,remote,signal:new AbortController().signal,emit:noop,authorize:async()=>{asked++;return false}});
 await assert.rejects(start({...step,providerId:'B'}));await assert.rejects(start({...step,billingConfirmed:false}));
 for(const wrong of [true,false]){
  const r=await start(step);
  const post=async(token=r.token,model=step.model)=>{
   const response=await fetch(r.url+'/responses',{method:'POST',headers:{Authorization:'Bearer '+token},body:JSON.stringify({model,stream:true,client_metadata:{example:true}})});
   await response.text();return response.status;
  };
  try{
   assert.equal(await post(),403);r.open();assert.equal(await post('invalid'),403);
   if(wrong){assert.equal(await post(r.token,'wrong'),403);assert.equal(sent,0);continue}
   assert.equal(await post(),200);assert.equal(await post(),403);assert.equal(sent,1);assert.equal(asked,1);
  }finally{r.close()}
 }
});
test('Codex 第三方通道拒绝错误提供商，不读取 Plus 登录与额度',async()=>{
 const methods=[];
 await assert.rejects(codex({step,route:{},emit:noop,isAborted:()=>false,send:noop,call:async(k,p)=>{
  methods.push(k);
  if(k==='thread/start'){
   assert.equal(p.modelProvider,'sub2api');
   return {...p,modelProvider:'openai',sandbox:{type:'readOnly'}};
  }
 }}),/拒绝派发/);
 assert.deepEqual(methods,['initialize','thread/start']);
});
test('工位变更不改变已入队的提供商，按量确认、换号、断线、个人项目隔离与用量归属',async()=>{
 let id='A',seen;
 const root=tmp(),app=createApp(path.join(root,'store'),noop,{tmp:root,checkTree:()=>true,lookup:async(a,dir,emit)=>{
  if(!id)throw Error('offline');emit('identity',id);emit('models',[step.model]);
 },run:async({step,emit})=>{seen=step;emit('identity',step.providerId);emit('usage',{tokens:23})}});
 const refresh=()=>app.action('refresh',{account:'sub2api'});
 await refresh();app.action('bind',step);
 const personal=app.action('createProject',{name:'模拟',confirmed:true});
 assert.throws(()=>app.action('submit',{...step,project:personal.id,personalConfirmed:true}),/外发/);
 assert.throws(()=>app.action('submit',{...step,billingConfirmed:false}),/按量/);
 assert.throws(()=>app.action('submit',{...step,providerId:'B'}),/绑定/);
 assert.throws(()=>app.action('submit',{...step,effort:undefined}),/绑定/);
 app.action('submit',step);app.action('bind',{slot:3,account:'plus',model:step.model});
 for(let i=0;i<100&&!seen;i++)await wait(20);
 assert.equal(seen.account,'sub2api');assert.equal(seen.expectedIdentity,'A');
 assert.equal(app.state().usageToday.sub2api.tokens,23);assert.equal(app.state().usageToday.plus.tokens,null);
 app.action('bind',step);id='B';await refresh();
 assert.throws(()=>app.action('submit',step),/绑定/);assert.equal(app.state().usageToday.sub2api.tokens,null);
 id=null;await assert.rejects(refresh());assert.throws(()=>app.action('bind',{...step,providerId:'B'}),/刷新/);
});
test('Google 独立配置变动即拒绝，附件不允许越界、超限或伪造',async()=>{
 const root=tmp(),dir=path.join(root,'.gemini','antigravity-cli');fs.mkdirSync(dir,{recursive:true});
 const file=path.join(dir,'settings.json');fs.writeFileSync(file,JSON.stringify(rules));assert.equal(requireAnalysisRules(root),file);
 fs.writeFileSync(file,JSON.stringify({...rules,toolPermission:'auto'}));assert.throws(()=>requireAnalysisRules(root),/权限/);
 const b={account:'agy',slot:4,googleId:'G',analysisOnly:true,model:'gemini-4-hydrogen'};
 const app=createApp(path.join(root,'store'),noop,{tmp:root,checkTree:()=>true,run:()=>assert.fail(),
  lookup:async(a,dir,emit)=>{emit('identity','G');emit('models',[b.model]);emit('googleUsage',{groups:{}})}});
 await app.action('refresh',b);app.action('bind',b);
 fs.writeFileSync(path.join(app.state().root,'large.txt'),'0'.repeat(16385));
 for(const attachment of ['../x.txt','large.txt',{text:'forged'}])assert.throws(()=>app.action('submit',{...b,text:'x',project:'demo',attachment}));
 assert.equal(app.state().steps.length,0);
});

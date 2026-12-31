import './project-temp.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {setTimeout as wait} from 'node:timers/promises';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createApp} from '../src/workstation.js';
import {limits,confirmedExecution} from '../src/orchestrator/chat.js';
import {relay} from '../src/adapters/sub2api.js';
import {managed} from '../src/adapters/managed.js';
import {scopes} from '../src/safety/policy-gate.js';
import {utf8Env} from '../src/adapters/index.js';
import {launchJob} from '../src/safety/job.js';
import {parseBlocks} from '../web/markdown.js';
const temp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'ws52-'));
const plan={account:'sub2api',billingConfirmed:true,externalConfirmed:true,model:'gpt-6.3-astra',chatId:'mock',discussion:false,readOnly:false,providerId:'mock',expectedIdentity:'mock',executionRequests:'unlimited'};
test('5.2 执行连续 35 次请求无续批，手动停止后不再转发',async()=>{
 assert.equal(limits.executionRequests,'unlimited');
 assert.equal(confirmedExecution({...plan,billingConfirmed:false}),false);
 assert.equal(confirmedExecution({...plan,readOnly:true}),false);
 let count=0;
 const stop=new AbortController(),remote={identity:'mock',request:async()=>{count++;return new Response('ok')}};
 const r=await relay({step:plan,remote,emit(){},signal:stop.signal,authorize:async()=>assert.fail('不应续批')});
 try{
  r.open();
  const send=()=>fetch(r.url+'/responses',{method:'POST',headers:{Authorization:'Bearer '+r.token},body:JSON.stringify({model:plan.model,stream:true})});
  for(let i=0;i<35;i++)assert.equal(await (await send()).text(),'ok');
  stop.abort();assert.equal((await send()).status,403);assert.equal(count,35);
 }finally{r.close()}
});
test('5.2 受控执行超过十轮仍能正常结束',async()=>{
 let n=0,answer;
 await managed({step:{...plan,account:'dsapi',text:'模拟'},dir:temp(),scope:scopes.demo,signal:new AbortController().signal,
  emit:(k,v)=>{if(k==='delta')answer=v},authorize:async()=>assert.fail('不应续批'),verify:async()=>{},
  request:async()=>({text:JSON.stringify(++n===14?{calls:[],answer:'完成'}:{calls:[{tool:'list_files',args:{}}],answer:''})})});
 assert.equal(n,14);assert.equal(answer,'完成');
});
test('5.2 Markdown 结构、代码原文与不可信 HTML',()=>{
 const html='<img src=x onerror=alert(1)><script>x</script>';
 const b=parseBlocks('# 结论\n## 分析\n### 证据\n#### 细节\n> 引用\n- 一\n- 二\n1. 三\n|项|值|\n|---|---|\n|a|b|\n~~~python\nprint("中文")\n~~~\n'+html);
 assert.deepEqual(b.map(x=>x.tag),['h1','h2','h3','h4','blockquote','ul','ol','table','pre','p']);
 assert.deepEqual(b[7].rows,[['项','值'],['a','b']]);assert.equal(b[8].text,'print("中文")');assert.equal(b.at(-1).text,html);
});
test('5.2 Windows 监管进程以 UTF-8 列目录并读中文文档',async()=>{
 const dir=temp(),sub=path.join(dir,'工作站');fs.mkdirSync(sub);fs.writeFileSync(path.join(sub,'验收.md'),'测试通过');
 const env=utf8Env(process.env);
 const exe=process.env.WS_TEST_PWSH||path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
 const child=launchJob(randomUUID(),exe,['-NoProfile','-Command','chcp.com; Get-ChildItem -Name; Get-ChildItem 工作站 -Name; Get-Content 工作站/验收.md -Encoding utf8; $env:PYTHONUTF8; $env:PYTHONIOENCODING'],{cwd:dir,env});
 child.stdin.end();let out='';child.stdout.setEncoding('utf8').on('data',s=>out+=s);
 assert.equal((await once(child,'close'))[0],0,out);
 assert.match(out,/65001\s+工作站\s+验收\.md\s+测试通过\s+1\s+utf-8/);
});
test('移除内置示例后重复启动不再创建测试项目，空列表仍可打开个人项目',()=>{
 const tmp=temp(),home=path.join(tmp,'home'),file=path.join(home,'state.json');
 const app=()=>createApp(home,()=>{},{tmp});
 app();
 const data=JSON.parse(fs.readFileSync(file,'utf8'));
 data.root=null;data.projects=[];
 fs.writeFileSync(file,JSON.stringify(data));
 const a=app();
 assert.equal(a.state().projects.length,0);
 assert.throws(()=>a.files(new URLSearchParams({project:'demo'})));
 const dir=path.join(tmp,'个人项目');fs.mkdirSync(dir);
 const {id}=a.action('project-open',{dir,confirmed:true});
 const b=app();
 assert.deepEqual(b.state().projects.map(p=>p.id),[id]);
 b.action('project-remove',{project:id,confirmed:true});
 assert.deepEqual(app().state().projects,[]);
});
test('5.2 目录移除不删文件，忙碌和固定项目不可移除，重新登记恢复历史',async()=>{
 const tmp=temp(),dir=path.join(tmp,'中文目录');fs.mkdirSync(dir);fs.writeFileSync(path.join(dir,'数据.md'),'原件');
 const a=createApp(path.join(tmp,'home'),()=>{},{tmp,browse:async()=>dir});
 assert.equal((await a.action('project-browse',{})).dir,dir);
 const open=()=>a.action('project-open',{dir,confirmed:true}).id;
 const id=open(),p=a.state().projects.at(-1),remove=project=>a.action('project-remove',{project,confirmed:true});
 assert.throws(()=>remove('demo'));p.threads[0].messages.push({status:'running'});
 assert.throws(()=>remove(id));p.threads[0].messages[0].status='done';
 remove(id);assert.ok(!a.state().projects.some(p=>p.id===id));
 assert.throws(()=>a.files(new URLSearchParams({project:id})));
 assert.equal(fs.readFileSync(path.join(dir,'数据.md'),'utf8'),'原件');
 assert.equal(open(),id);assert.equal(a.state().projects.at(-1).threads[0].messages.length,1);
});
test('5.2 首次连接只在空闲时刷新过期订阅，多个窗口不重复刷新',async()=>{
 const tmp=temp(),seen=[];
 const app=createApp(path.join(tmp,'home'),()=>{},{tmp,lookup:async(id,dir,emit)=>{
  seen.push(id);emit('identity',id);await wait(35);
  emit('rateLimits',{primary:{usedPercent:12,windowDurationMins:300}});
 }});
 const accounts=app.state().accounts,a=accounts.find(a=>a.id==='plus');
 a.identity='plus';accounts.find(a=>a.id==='agy').google={updatedAt:Date.now()};
 const off=app.connect('one'),off2=app.connect('two');
 for(let i=0;i<80&&!a.rate;i++)await wait(25);
 off();off2();assert.deepEqual(seen,['plus']);assert.equal(a.rate.primary.usedPercent,12);assert.equal(app.busy(),false);
});

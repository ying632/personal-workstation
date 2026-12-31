import './project-temp.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {relay} from '../src/adapters/sub2api.js';
import {antigravity} from '../src/adapters/antigravity.js';
import {createApp} from '../src/workstation.js';
import {parseDraft,draftKey,cleanDrafts,inferMode,estimateContext} from '../web/composer.js';
import {takeHand} from '../src/orchestrator/chat.js';
import {attachments,dimensions,vision,maxImage} from '../src/store/attachments.js';

const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aZkAAAAASUVORK5CYII=','base64');
function temporary(t){
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'ws53-'));
 t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));return tmp;
}
async function setup(t){
 const tmp=temporary(t),home=path.join(tmp,'store'),calls=[];
 const models={plus:'gpt-6.3-astra',dsh:'deepseek-flash',agy:'gemini-4-neon',sub2api:'gpt-6.3-astra'};
 const app=createApp(home,()=>{},{tmp,lookup:async(a,d,emit)=>{
  emit('identity',a);emit('models',[models[a]]);
  if(a==='agy')emit('googleUsage',{groups:{}});
 },run:async({step,emit})=>{
  calls.push(step);
  emit('delta',step.text.startsWith('仅基于话题')?'待确认草稿':'结果 @3\n[[HAND: 需要核对样本]]');emit('exit',0);
 }});
 for(const [i,account] of ['plus','dsh','sub2api','agy'].entries()){
  await app.action('refresh',{account});
  app.action('bind',{slot:i+1,account,model:models[account],native:true,providerId:'sub2api',googleId:'agy'});
 }
 app.action('google-consent',{identity:'agy',confirmed:true});
 const state=()=>app.state(),project='demo',thread=()=>state().projects.find(p=>p.id===project).threads.at(-1);
 const base={project,threadId:thread().id,confirmed:true};
 function send(ids,params={}){
  const members=ids.map(slot=>{
   const s=state().slots[slot-1],a=state().accounts.find(a=>a.id===s.account);
   return {...s,slot,identity:a.identity,billingConfirmed:!!a.paid,externalConfirmed:true};
  });
  return app.action('chat-send',{...base,mode:'discuss',rounds:1,members,text:'模拟',googleConfirmed:true,...params});
 }
 async function idle(){
  for(let i=0;i<400;i++){if(!app.busy())return;await wait(20)}
  assert.fail('模拟任务超时');
 }
 return {home,calls,app,state,thread,send,idle,base};
}
test('单独删除会话与恢复：隔离项目、拒绝在途和待核对任务、持久化、保留当前话题和执行记录',async t=>{
 const {app,thread,send,idle,base,home,state}=await setup(t);
 const project=()=>state().projects.find(p=>p.id===base.project);
 const first=thread();
 const {id}=send([1]);
 const remove={...base,current:true,lastMessageId:id};
 assert.throws(()=>app.action('thread-delete',remove),/仍有任务/);
 await idle();
 assert.throws(()=>app.action('thread-delete',{...remove,project:'src'}));
 assert.throws(()=>app.action('thread-delete',{...remove,confirmed:false}));
 assert.throws(()=>app.action('thread-delete',{...remove,lastMessageId:'stale'}));
 const step=state().steps.find(s=>s.threadId===first.id);
 const status=step.status;step.status='review';
 assert.throws(()=>app.action('thread-delete',remove),/仍有任务/);step.status=status;
 app.action('thread-new',base);const next=thread();
 assert.throws(()=>app.action('thread-delete',remove),/已更新/);
 app.action('thread-delete',{...remove,current:false});
 assert.deepEqual(project().threads.map(t=>t.id),[next.id]);
 const saved=project().deletedThreads[0];
 assert.equal(saved.id,first.id);
 const reloaded=createApp(home,()=>{},{tmp:path.dirname(home)});
 assert.equal(reloaded.state().projects[0].deletedThreads[0].id,first.id);
 assert.throws(()=>app.action('thread-restore',{...base,deletedAt:0}));
 app.action('thread-restore',{...base,deletedAt:saved.deletedAt});
 assert.deepEqual(project().threads.map(t=>t.id),[first.id,next.id]);
 assert.equal(project().threads[0].messages[0].id,id);
 const second=send([1],{threadId:next.id});await idle();
 app.action('thread-delete',{...base,current:true,threadId:next.id,lastMessageId:second.id});
 assert.notEqual(thread().id,next.id);assert.equal(thread().messages.length,0);
 assert.equal(project().threads[0].id,first.id);
 assert.ok(state().steps.some(s=>s.threadId===next.id));
 assert.equal(project().deletedThreads[0].id,next.id);
 assert.throws(()=>app.action('thread-delete',{...base,current:true,threadId:thread().id}));
});
test('发送先返回排队凭据，开始快照前可取消，连续提交不会重复调度',async t=>{
 const {app,thread,send,idle,base,calls}=await setup(t);
 const {id}=await send([1]);
 assert.ok(app.busy());
 assert.equal(thread().messages.at(-1).status,'queued');
 assert.deepEqual(thread().messages.at(-1).stepIds,[]);
 assert.throws(()=>send([1]));
 app.action('chat-stop',{...base,id});
 await idle();
 assert.equal(thread().messages.at(-1).status,'stopped');
 assert.equal(calls.length,0);
 send([1]);await idle();assert.equal(calls.length,1);
});
test('交付命令与针对现有文件的限制分开识别，保留创作和新建范围',()=>{
 for(const text of [
  '按照你们讨论的方案，你来制作一下吧','按刚才的设计制作一个可交付版本','请实际制作一段 30 秒的样片，配好字幕',
  '请在具备写入和执行权限的工作环境中，实际制作30秒动画 MV，采用最新分镜，在 outputs/sample/ 下生成音频、MP4、MIDI 和实测验收报告。直接执行制作，无需再次讨论方案，不修改现有项目文件。',
  '请实际制作《示例》原创歌曲及动画，允许创建必要文件和运行制作脚本，不修改现有项目文件。',
  '不用再讨论，直接执行制作','不要只给方案，帮我做出来','请渲染一个视频','把原型做成可运行的网页',
  '不要改动现有代码，在 outputs/ 下生成验收报告','保留已有文件，导出 MP4','不覆盖原文件，另存为 PDF',
  '请只在 outputs/ 中新建演示文稿，不修改已有项目文件','不动原文件，给我一份独立的 PDF 文件',
  '你来做一个演示动画','根据刚才的分镜做出成片','请制作一个测试脚本并运行',
  '我不需要方案了，直接制作出来','不要再给我步骤，直接制作成品','制作时长30秒的视频',
  '从工程中读取素材并输出一个新视频，原文件不能改动','帮我把这个方案落地','将讨论结果整理成一份可下载的报告'
 ])assert.equal(inferMode(text),'execute',text);
});
test('创作意向、限制、疑问、引用、操作说明均不提升权限',()=>{
 for(const text of [
  '你们讨论一下，最终可以制作一段动画，先讨论出一个方案','按照刚才的讨论，你来制作一下可以吗',
  '我想知道，制作一个视频','制作环境有什么要求','制作一个 MV 的成本','制作方案','制作一段动画，先给我方案',
  '请解释实际制作需要哪些步骤','不修改现有项目文件','不修改现有项目文件，先给个方案','不修改现有项目文件，修改脚本',
  '不要执行，只讨论制作','只读，实际制作一下','先别制作视频，给个思路','实际制作视频，但禁止写入文件',
  '暂不执行，制作一段动画','不允许创建任何文件，导出 MP4','不改原文件，也不要生成新文件','未经确认别执行，创建新文件',
  '请复述“请实际制作视频，直接执行制作”','无需再次讨论方案','制作完成了吗','制作过程中出现错误了','制作的文件在哪',
  '先给我一个制作视频的方案','能否新建一个文件而不修改原文件','给我一个视频制作方案','请先讨论，再决定是否制作',
  '把视频制作步骤发我','制作一个视频的方案给我看看','举个例子，制作一个视频','不允许制作文件，只讨论'
 ])assert.equal(inferMode(text),'discuss',text);
});
test('新建交付任务走原生执行，保留原文及范围，策划仍走只读',async t=>{
 const {send,idle,calls}=await setup(t);
 const plan='请先讨论制作方案',order='请实际制作一个样片，在 outputs/demo 下生成 MP4，不修改现有项目文件。';
 for(const text of [plan,order]){
  send([3],{mode:inferMode(text),text,direct:true,...(text===order?{executionRequests:'unlimited'}:{})});
  await idle();
 }
 assert.deepEqual(calls.map(s=>s.readOnly),[true,false]);
 assert.equal(calls[1].native,true);assert.match(calls[1].text,/不修改、覆盖或删除已有文件/);
 assert.ok(calls[1].text.endsWith(order));
});
test('统一输入只认当前消息的明确操作，旧草稿不能强制执行',()=>{
 for(const text of ['如何执行','你看看清单','别执行','不要修改代码','运行报错了','执行模式有什么限制','修改方案','执行失败，帮忙看看','能否修改文件','修复问题可以吗','运行脚本？','你怎么看','修改后的方案有哪些问题','运行脚本后卡住了','部署一直失败，帮我看看','那你先别开发','执行前需要准备啥','执行次数','运行需要多久','不要改，直接帮我看看','先别动，然后帮我修改'])assert.equal(inferMode(text),'discuss',text);
 for(const text of ['请直接实施','你来执行一下','帮我修改代码','把标题改为蓝色','修复一下bug','运行脚本','帮我直接进行修改','那你先看着改一下吧','按照清单直接实施','你看看清单，有没有可能合并，然后你帮我直接进行修改','先分析，然后直接修改','帮我写一个脚本'])assert.equal(inferMode(text),'execute',text);
 for(const text of ['执行','直接执行吧','你来执行','按这个改','按刚才的方案做吧','按方案执行','开始执行','就这么改','直接做吧','照这个做','执行上面的方案','方案看过了，按这个改','按这个方案修改','请执行仿真，读取数据并运行脚本。','请完善 docs/note.md，补充实验记录。'])assert.equal(inferMode(text),'execute',text);
 for(const text of ['好的','继续','开始吧','先别执行','只讨论，帮我修改代码','我让执行的时候会说的','读和执行的模式不能合并吗','执行选项太繁琐了','执行模式怎么合并','执行之前先问我','执行了没','“执行”是什么意思','> 请执行','执行这个方案可以吗','修改代码的风险','执行的结果是什么','先讨论，然后再决定是否执行','先别改，按方案执行','把标题改为蓝色，等我确认'])assert.equal(inferMode(text),'discuss',text);
 assert.equal(inferMode('继续','execute'),'discuss');
 for(const text of ['好的，执行吧','照刚才说的执行','按你说的办','执行：整理成方案','请执行仿真，运行脚本并核对结果。'])assert.equal(inferMode(text),'execute',text);
 for(const text of ['执行由我来决定','执行这个选项我不喜欢','执行结果，帮忙看看','执行这两个字只是例子'])assert.equal(inferMode(text),'discuss',text);
});
test('群聊交付物、分句指令与实际操作请求',()=>{
 for(const s of ['我需要你直接修改','我想把这份清单保存为.md','我需要你帮我把上面整理成一份文档','把输入框缩小点','把刚才那几个问题处理一下'])assert.equal(inferMode(s),'execute',s);
 for(const s of ['整理上面的内容，给个md文件的清单','你操作一下，保存为md','给我一个 PDF 文件','把大家刚才的回复整理成 Markdown 文件',
  '给我一份xlsx表格','保存到 docs/report.md','整理一下，导出为 CSV','界面不要有太多内容，你来改一下','继续精简消息框',
  '那你刷新一下看看效果','你重新打开本工作站','你们先看一下，然后把按钮改成绿色','先比较两种实现，再帮我修改代码',
  '先给我个方案，然后直接实施','整理成文档','把清单存成 .md','把刚才的结果写到 docs/a.md'])assert.equal(inferMode(s),'execute',s);
});
test('群聊问题、引用、故障和明确限制不授权写入',()=>{
 for(const s of ['把这份文件的内容给我看看','把文件给我分析一下','你看着办','保存为md，报错了','修改代码，失败了','我只需要你分析一下，写个文档'])assert.equal(inferMode(s),'discuss',s);
 for(const s of ['你们看看现在效果怎么样','接着操作，在哪批准','保存为md可以吗','保存为 md 时失败了','直接执行可以吗','你继续',
  '界面上的按钮可以删掉，给个方案','分析一下，给我一份修改建议','给个 Markdown 格式的示例','请解释“生成文件，保存为md”',
  '先别写文件，整理成md','只读，保存为md','整理成文档，不要保存','看看这个md文件的清单','只在聊天里给我 Markdown 内容',
  '只要方案，先不要动手','运行脚本，报错了，怎么回事','请把下列话翻译为英文：“你来改一下”','以下是日志，执行任务',
  '告诉我怎么操作，保存为md','如果没问题，帮我修改','生成文件之前先问我','把“运行脚本”翻译成英文'])assert.equal(inferMode(s),'discuss',s);
});
test('省略交付物或指代方案仅承接刚完成的用户讨论',()=>{
 const prev={mode:'discuss',status:'done',text:'整理一下，给我一份报告和两种方案'};
 for(const text of ['md文件即可','那就按第二种来','按照上面的方案来']){
  assert.equal(inferMode(text,prev),'execute',text);
  for(const last of [null,{...prev,status:'failed'},{...prev,mode:'execute'},{...prev,summaryTarget:'m'},{...prev,text:'不要执行，给个方案'},{...prev,text:'你好',answer:'整理报告和方案'}])
   assert.equal(inferMode(text,last),'discuss',text);
 }
 for(const text of ['继续','好','下一步呢','别执行','按第二种来可以吗'])assert.equal(inferMode(text,prev),'discuss',text);
});
test('5.3 U2 续问保留接收人，显式点名替换，正文、未知成员及重置不扩展名单',()=>{
 assert.deepEqual(parseDraft('继续 @3',[1,2]),{ids:[1,2],body:'继续 @3'});
 assert.deepEqual(parseDraft('＠成员4 @3 正文',[1]),{ids:[4,3],body:'正文'});
 assert.deepEqual(parseDraft('@所有人 继续',[1]).ids,[1,2,3,4]);
 assert.deepEqual(parseDraft('@5 ?',[1]).ids,[]);assert.deepEqual(parseDraft('继续').ids,[]);
});
test('5.3 U3 仅清理失效、过期、损坏的工作站草稿',()=>{
 const now=Date.now(),key=draftKey('p','t'),projects=[{id:'p',threads:[{id:'t'},{id:'old'},{id:'bad'}]}];
 const storage=Object.assign(Object.create({getItem(k){return this[k]},removeItem(k){delete this[k]}}),{
  [key]:JSON.stringify({updated:now}),[draftKey('p','old')]:JSON.stringify({updated:now-31*86400000}),
  [draftKey('p','bad')]:'{',[draftKey('x','t')]:JSON.stringify({updated:now}),other:'1'
 });
 cleanDrafts(storage,projects,now);assert.deepEqual(Object.keys(storage),[key,'other']);
});
test('5.3 U4 附件按项目隔离、内容校验、回收、模型声明优先',t=>{
 const home=temporary(t),media=attachments(home);
 assert.throws(()=>dimensions(png,'image/jpeg'));assert.throws(()=>dimensions(Buffer.alloc(maxImage+1),'image/png'));
 assert.throws(()=>media.get('demo','../xxx'));
 const pic=media.save('demo',{bytes:png,mime:'image/png',name:'../test.png'});
 assert.equal(pic.name,'test.png');assert.equal(pic.width,1);
 assert.throws(()=>media.get('src',pic.id));
 const {file}=media.get('demo',pic.id);fs.writeFileSync(file,'changed');assert.throws(()=>media.get('demo',pic.id),/变化/);
 media.collect({id:'demo',threads:[]},true);assert.ok(!fs.existsSync(file));
 assert.equal(vision({id:'plus',imageModels:[]},'gpt-6.3-astra'),false);
});
test('5.3 U4 混选不支持图片的成员整条拒绝，三通道模拟传图不写入状态',async t=>{
 const a=await setup(t),pic=a.app.action('attachment-save',{project:'demo',bytes:png,mime:'image/png',name:'demo.png'});
 const images=[pic.id];
 assert.throws(()=>a.send([1,2],{images}),/Ghost 不支持图片/);
 assert.throws(()=>a.send([1],{images:Array(5).fill(pic.id)}),/最多 4/);
 assert.equal(a.calls.length,0);assert.equal(a.thread().messages.length,0);
 a.send([1,3,4],{images});await a.idle();assert.equal(a.calls.length,3);
 for(const step of a.calls){
  const [img]=step.images;
  if(step.account==='agy')assert.equal(img.data,png.toString('base64'));
  else assert.deepEqual(fs.readFileSync(img.file),png);
 }
 assert.deepEqual(a.thread().messages[0].images,[pic]);
 assert.ok(!fs.readFileSync(path.join(a.home,'state.json'),'utf8').includes(png.toString('base64')));
 const restored=createApp(a.home,()=>{},{tmp:path.dirname(a.home)});
 assert.equal(restored.action('attachment-read',{project:'demo',id:pic.id}).src,'data:image/png;base64,'+png.toString('base64'));
});
test('5.3 U5 纪要必须确认，旧消息保留，提示词截断后仅携带新发言，版本冲突拒绝',async t=>{
 const a=await setup(t);
 assert.throws(()=>a.send([1],{summaryRequest:true}),/四条消息/);
 for(let i=0;i<4;i++){a.send([1],{text:'早期原文'+i+'甲'.repeat(1000)});await a.idle()}
 const cut=a.thread().messages.at(-1).id;
 const {id}=a.send([1],{summaryRequest:true});await a.idle();
 assert.match(a.calls.at(-1).text,/早期原文0/);assert.ok(a.calls.at(-1).readOnly);
 assert.ok(!a.thread().summary);
 a.send([1],{text:'新增消息'});await a.idle();
 const before=a.calls.at(-1).text;assert.match(before,/早期原文/);assert.doesNotMatch(before,/待确认草稿/);
 const save=opts=>a.app.action('summary-save',{...a.base,id,version:0,text:'项目目标XYZ',...opts});
 assert.throws(()=>save({confirmed:false}));save();assert.throws(()=>save());
 assert.equal(a.thread().summaryUntilMessageId,cut);
 a.send([1]);await a.idle();const after=a.calls.at(-1).text;
 assert.match(after,/话题纪要.*项目目标XYZ.*新增消息/s);assert.doesNotMatch(after,/早期原文|待确认草稿/);
 assert.ok(Buffer.byteLength(after)<Buffer.byteLength(before)/2);
 assert.equal(a.thread().messages.length,7);
 assert.ok(estimateContext(a.thread(),a.state().steps,a.state().executions)<500);
 const next=a.send([1],{summaryRequest:true});await a.idle();
 assert.doesNotMatch(a.calls.at(-1).text,/早期原文/);
 save({id:next.id,version:1,text:'第二版'});assert.equal(a.thread().summary,'第二版');
});
test('5.3 U6 仅提取末行举手，模型正文点名和举手均不自动派发',async t=>{
 const ex={answer:'[[HAND: 内容]]\n正文'};takeHand(ex);assert.equal(ex.handRaise,undefined);
 const a=await setup(t);a.send([1]);await a.idle();assert.equal(a.calls.length,1);
 const run=Object.values(a.state().executions)[0];assert.equal(run.answer,'结果 @3');assert.equal(run.handRaise,'需要核对样本');
});

test('5.3 U4 Sub2API 首次请求缺图不转发，完整图像块原样传入模拟服务',async()=>{
 const model='gpt-6.3-astra',received=[];
 const remote={imageModels:[model],identity:'mock',request:async(k,signal,data)=>{received.push(JSON.parse(data));return new Response('ok')}};
 const step={model,providerId:'mock',expectedIdentity:'mock',images:[{}],billingConfirmed:true};
 for(const withImage of [false,true]){
  const service=await relay({remote,step,signal:AbortSignal.timeout(5000),emit(){}});
  try{
   service.open();
   const content=withImage?[{type:'input_image',image_url:'data:image/png;base64,'+png.toString('base64')}]:[];
   const result=await fetch(service.url+'/responses',{method:'POST',headers:{Authorization:'Bearer '+service.token},
    body:JSON.stringify({model,stream:true,input:[{role:'user',content}]})});
   assert.equal(result.status,withImage?200:403);await result.text();
   assert.equal(received.length,withImage?1:0);
   if(withImage)assert.deepEqual(received[0].input[0].content,content);
   else assert.match(service.error().message,/截图未完整传入/);
  }finally{service.close()}
 }
});
test('5.3 U4 Google ACP 未声明图片时无提示调用，支持时使用 image 块',async()=>{
 const prompts=[],model='gemini-4-neon',data=png.toString('base64');
 const quota={usedPercent:0};let onmsg;
 function run(image){
  return antigravity({
   step:{native:true,model,googleId:'mock',text:'读图',images:[{mime:'image/png',data}]},
   google:{identity:'mock',updatedAt:Date.now(),groups:{gemini:{primary:quota,secondary:quota}}},
   verifyAccount:async()=>{},emit(){},onCancel(){},onEvent:f=>onmsg=f,isAborted:()=>false,
   call:async(k,p)=>{
    if(k==='initialize')return {protocolVersion:1,agentInfo:{version:'1.6.6'},authMethods:[{id:'oauth-personal'}],agentCapabilities:{promptCapabilities:{image}}};
    if(k==='session/new')return {sessionId:'s',configOptions:[{id:'mode',currentValue:'default'},{id:'model',currentValue:model,options:[{value:model}]}],_meta:{antigravity:{tier:{id:'g1-pro-tier'}}}};
    if(k==='session/prompt'){
     prompts.push(p.prompt);onmsg('session/update',{sessionId:'s',update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:'ok'}}});
     return {stopReason:'end_turn'};
    }
   }
  });
 }
 await assert.rejects(run(false),/不支持图片/);assert.equal(prompts.length,0);
 await run(true);assert.deepEqual(prompts,[[{type:'text',text:'读图'},{type:'image',mimeType:'image/png',data}]]);
});

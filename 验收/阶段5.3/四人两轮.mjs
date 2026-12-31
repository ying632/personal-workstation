import {createServer,host} from '../../src/server/http.js';
import {createApp} from '../../src/workstation.js';
import {listenForTest} from '../../scripts/test-listener.mjs';
import {createRequire} from 'node:module';
import {randomBytes} from 'node:crypto';
import {setTimeout as wait} from 'node:timers/promises';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const {chromium}=createRequire(import.meta.url)('playwright');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'ws-ui53-')),folder=path.join(tmp,'工作站');
fs.mkdirSync(folder);fs.writeFileSync(path.join(folder,'验收.md'),'原始文件');
const token=randomBytes(32).toString('hex'),sent=[],errors=[];
const gates=new Map(),keys=[],network=[],observations={};
let interrupt=false,failSingle=false,holdAt='';
const point=()=>{let release;const wait=new Promise(ok=>release=ok);return {wait,release}};
for(const k of ['1.1','1.2','1.3','1.4','2.3'])gates.set(k,point());
const until=async f=>{for(let i=0;i<240;i++){if(f())return;await wait(50)}throw Error('等待模拟发言超时 '+keys.join(','))};
const app=createApp(path.join(tmp,'home'),()=>web.publish(),{tmp,browse:async()=>folder,checkTree:()=>true,
 lookup:async(id,dir,emit)=>{
  emit('identity',id);emit('models',[{plus:'gpt-6.3-astra',sub2api:'gpt-6.3-astra',agy:'gemini-4-neon',dsh:'deepseek-flash'}[id]]);
  if(id==='agy')emit('googleUsage',{groups:{gemini:{primary:{usedPercent:19,windowDurationMins:300}}},labels:{},modelGroups:{'gemini-4-neon':'gemini'},updatedAt:Date.now()});
 },
 run:async({step,emit,signal})=>{
  const k=step.round+'.'+step.slot;
  keys.push(k);sent.push(step);
  if(holdAt===k){
   holdAt='';emit('delta','中断前还没说完的部分');await wait(30000,null,{signal});
  }
  if(interrupt&&k==='2.4'){interrupt=false;throw Error('Google 额度查询暂时失败')}
  if(failSingle){failSingle=false;throw Error('临时故障')}
  if(gates.has(k))await gates.get(k).wait;
  const token='[R'+step.round+'-S'+step.slot+']';
  const answers=['','成员 1 先核对总数，再发布结果。','成员2 建议缺失值应单独标注。','成员 3 建议先复测异常点。','成员4 给出复测后的通过标准。'];
  emit('delta',token+' '+(step.round===1?answers[step.slot]:'已参考首轮四条意见。'+(step.slot===4?'共识是先核对总数和缺失值。分歧在于复测范围，优先复测异常点。':'同意先核对数据，再复测异常点。')));
  emit('exit',0);
 }});
const web=createServer({app,token,onShutdown:()=>web.close()});await listenForTest(web.server,host);
const origin='http://127.0.0.1:'+web.server.address().port;
const browser=await chromium.launch({executablePath:'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',headless:true});
const context=await browser.newContext({viewport:{width:1440,height:920},permissions:['clipboard-read','clipboard-write','notifications']});
const page=await context.newPage();page.setDefaultTimeout(8500);
page.on('pageerror',e=>errors.push(e.message));page.on('dialog',async d=>{errors.push(d.message());await d.dismiss()});
const save=name=>page.screenshot({path:path.join(process.env.WS_SCREENSHOTS||import.meta.dirname,name+'.png')});
const box=async id=>page.locator('#'+id).boundingBox();
const fill=text=>page.fill('#message',text);
const done=()=>page.waitForFunction(()=>document.querySelector('#stop').disabled&&!document.querySelector('#message').value);
const click=name=>page.getByRole('button',{name,exact:true}).first().click();
const ready=()=>page.waitForSelector('#people button');
const checkWidth=async()=>{await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r()))));const over=await page.evaluate(()=>['html','body','main','#center','#bottom','#composer','#people','.actions','#left','#right','#feed','.bubble','.reply-row','.markdown','#scroll'].filter(k=>{
 const n=document.querySelector(k);return n.clientWidth>0&&n.scrollWidth-n.clientWidth>1;
}).map(k=>[k,document.querySelector(k).clientWidth,document.querySelector(k).scrollWidth]));assert.deepEqual(over,[])};
const pass=s=>console.log('PASS',s);
try{
 for(const [i,account] of ['plus','dsh','sub2api','agy'].entries()){
  await app.action('refresh',{account});const model=app.state().accounts.find(a=>a.id===account).models[0];
  app.action('bind',{slot:i+1,account,model,native:true,providerId:'sub2api',googleId:'agy'});
 }
 page.on('request',r=>{if(/^https?:/.test(r.url())&&new URL(r.url()).origin!==origin)network.push(new URL(r.url()).origin)});
 page.on('console',m=>{if(m.type()==='error'||/Content Security Policy/.test(m.text()))errors.push(m.text())});
 await page.goto(origin+'/#'+token);await ready();
 const measure=async mode=>{
  await page.focus('#message');await page.mouse.move(1,1);await wait(300);
  const o=await page.evaluate(()=>{
   const css=q=>getComputedStyle(document.querySelector(q));
   const values={};
   for(const q of ['#terms','#modeLabel','#slots .slot-usage','#contextSize','#slots .status','#send','#message','#composer','.chat-meta','.reply-row .line b','.version']){
    if(!document.querySelector(q))continue;
    const c=css(q);values[q]=[c.fontSize,c.color,c.backgroundColor,c.borderTopColor,c.outline,!!document.querySelector(q).getClientRects().length];
   }
   return values;
  });
  observations[mode]=o;
  await save('焦点-'+mode);console.log(mode,JSON.stringify(o));
 };
 observations.welcome=await page.locator('#ideas button').evaluateAll(bs=>bs.map(b=>b.dataset.idea));
 observations.hover=await page.locator('#slots .choose').evaluateAll(bs=>bs.map(b=>b.title));
 await fill('@Jinni 你怎么看');await measure('只读');
 await fill('@Jinni 请修改代码');await measure('执行');
 await fill('@所有人 请评价样例，第二轮归纳共识与分歧');
 await page.click('#optionsToggle');await page.getByRole('radio',{name:'2 轮'}).check();await page.check('#pause');
 await page.click('#googleSetup');await page.check('#googleConsent input');
 await page.waitForSelector('#googleConsent input:enabled');await page.click('#close');await page.waitForSelector('#send:enabled');
 await save('两轮设置');assert.equal(sent.length,0);
 await page.click('#send');
 const round=async n=>page.waitForFunction(n=>document.querySelector('#roundStatus').innerText.includes('第 '+n+' / 2 轮'),n);
 await until(()=>sent.length===4);await round(1);
 assert.deepEqual(keys.slice().sort(),['1.1','1.2','1.3','1.4']);
 assert.ok(sent.every(x=>x.readOnly&&x.discussion&&x.text.includes('先独立回答')&&!x.text.includes('[R1-')));
 assert.ok(await page.isDisabled('#send'));await save('首轮并行');
 pass('四个只读成员均已进入首轮，无同轮消息泄漏，进行中禁用发送');
 for(const k of ['1.1','1.2','1.3','1.4'])gates.get(k).release();
 await page.getByRole('button',{name:'继续第 2 轮'}).waitFor();await wait(450);assert.equal(sent.length,4);
 await save('首轮暂停');pass('每轮暂停真实生效，未提前派发');
 await click('继续第 2 轮');await until(()=>sent.length===7);await round(2);
 await page.waitForFunction(()=>document.querySelectorAll('article.chat[data-status=done]').length===6);
 observations.progress=await page.innerText('#roundStatus');console.log('第二轮已完成2人、第三人在发言时的进度条',observations.progress);
 for(const width of [1440,390]){
  await page.setViewportSize({width,height:width===390?844:1100});await checkWidth();
  await page.evaluate(()=>{const n=document.querySelector('#scroll');n.scrollTop=n.scrollHeight});await save('第二轮进度-'+width);
 }
 gates.get('2.3').release();await done();await until(()=>sent.length===8);
 await page.waitForFunction(()=>document.querySelectorAll('article.chat[data-status=done]').length===8);
 assert.deepEqual(keys.slice(4),['2.1','2.2','2.3','2.4']);
 for(const step of sent.slice(4)){
  assert.ok(step.text.includes('本场成员为 Fairy、Ghost、Jinni、Youkai'));
  assert.doesNotMatch(step.text,/成员\s*[1-4]|"成员":[1-4]/);
  assert.ok(step.readOnly&&step.discussion&&step.text.includes('收敛共识'));
  for(let i=1;i<=4;i++){
   assert.ok(step.text.includes('[R1-S'+i+']'));
   assert.equal(step.text.includes('[R2-S'+i+']'),i<step.slot);
  }
 }
 const t=app.state().projects.find(p=>p.id==='demo').threads.at(-1);
 const visible=await page.locator('.answer').allTextContents();
 for(const name of ['Fairy','Ghost','Jinni','Youkai'])assert.ok(visible.some(v=>v.includes(name)));
 assert.doesNotMatch(visible.join(''),/成员\s*[1-4]/);
 const m=t.messages[0];assert.equal(m.status,'done');assert.equal(m.completed,2);assert.equal(m.stepIds.length,8);
 assert.equal(t.messages.length,1);assert.match(await page.locator('.bubble').last().innerText(),/共识.*分歧/);
 pass('第二轮按点名顺序互评，每人看见首轮四条和本轮先前意见，最后一人收到收敛要求，2/2 轮正常结束');
 observations.steps=keys;observations.end={completed:m.completed,status:m.status,compactDisabled:await page.isDisabled('#compact'),title:await page.getAttribute('#compact','title'),quick:await page.getByText('整理本场结论',{exact:true}).count()};
 console.log('结束状态',JSON.stringify(observations.end));
 for(const width of [390,1440]){
  await page.setViewportSize({width,height:width===390?844:1240});await checkWidth();
  await page.evaluate(()=>{const n=document.querySelector('#scroll');n.scrollTop=n.scrollHeight});await save('两轮结束-'+width);
 }
 await measure('结束');await wait(500);assert.equal(sent.length,8);assert.deepEqual(network,[]);assert.deepEqual(errors,[]);
 fs.writeFileSync(path.join(process.env.WS_SCREENSHOTS||import.meta.dirname,'实测.json'),JSON.stringify(observations,null,2));
 pass('8 次模拟发言，没有自动第九次、外部请求、控制台错误或页面横向溢出');
 interrupt=true;
 await fill('@所有人 请讨论五轮，评价样例');
 await page.click('#optionsToggle');await page.getByRole('radio',{name:'5 轮'}).check();await page.uncheck('#pause');
 await page.click('#send');
 const sessions=()=>app.state().projects.find(p=>p.id==='demo').threads.at(-1).messages;
 await until(()=>sessions()[1]?.status==='failed');await done();
 const badge=page.locator('#roundStatus .resume-task');
 await badge.waitFor();assert.equal(await badge.innerText(),'从第 2 轮 · Youkai 继续');
 assert.match(await page.innerText('#roundStatus'),/7\/20.*剩 13 条.*含按量/);
 await fill('@Youkai 为什么中断了？');await page.click('#send');
 await until(()=>sessions()[2]?.status==='done');await done();
 await page.reload();await ready();await badge.waitFor();
 assert.equal(sent.length,17);
 await fill('继续修改其他文档');assert.doesNotMatch(await page.getAttribute('#send','title'),/从第 2 轮/);
 await fill('接着');assert.match(await page.getAttribute('#send','title'),/从第 2 轮 · Youkai/);
 for(const width of [390,1440]){
  await page.setViewportSize({width,height:width===390?844:1000});await checkWidth();await save('五轮接续-'+width);
 }
 await fill('继续');await page.press('#message','Enter');
 await until(()=>sessions()[1].status==='done');await done();
 assert.equal(sessions().length,3);assert.equal(sessions()[1].stepIds.length,20);
 assert.deepEqual(keys.slice(17),['2.4',...['3','4','5'].flatMap(r=>[1,2,3,4].map(s=>r+'.'+s))]);
 for(const s of sent.slice(17))assert.ok(!s.text.includes('为什么中断了'));
 await page.waitForFunction(()=>document.querySelectorAll('article.chat[data-status=done]').length===29);
 const history=page.locator('.run-choice').first();
 const retryRow=page.locator('article.chat').filter({has:page.locator('.run-choice')}).first();
 await retryRow.hover();await retryRow.locator('.brief').click();
 await history.selectOption({index:1});await page.getByText('Google 额度查询暂时失败',{exact:true}).first().waitFor({state:'attached'});
 pass('五轮中断后另发消息再刷新，输入继续补完 13 条，历史失败和后发内容保持隔离');
 for(const name of ['Fairy','Ghost']){
  failSingle=true;await fill('@'+name+' 请评价样例');await page.click('#send');
  await until(()=>sessions().at(-1).status==='failed'&&sessions().at(-1).members[0].slot===(name==='Fairy'?1:2));await done();
 }
 const before=sent.length;
 await fill('接着来');assert.equal(await badge.count(),2);await page.press('#message','Enter');await wait(250);
 assert.equal(sent.length,before);assert.equal(sessions().length,5);
 await page.locator('#roundStatus .resume-task').filter({hasText:'Ghost'}).click();
 await until(()=>sessions()[4].status==='done');await done();
 await fill('留着这份草稿');await page.locator('#feed .resume-task').filter({hasText:'Fairy'}).click();
 await until(()=>sessions()[3].status==='done');
 assert.equal(await page.inputValue('#message'),'留着这份草稿');
 assert.equal(sent.length,before+2);assert.deepEqual(network,[]);assert.deepEqual(errors,[]);
 pass('多场中断不误派，选定后仅续跑对应成员，按钮不覆盖新草稿');
 failSingle=true;await fill('@Fairy 请执行项目测试');await page.click('#send');
 await until(()=>sessions()[5]?.status==='failed');await done();
 assert.equal(sessions()[5].mode,'execute');
 await fill('继续讨论');assert.doesNotMatch(await page.getAttribute('#send','title'),/从 Fairy 继续/);
 await fill('接着');assert.match(await page.innerText('#modeLabel'),/继续执行/);
 await page.click('#send');await until(()=>sessions()[5].status==='done');await done();
 assert.equal(sessions().length,6);assert.equal(sent.length,before+4);
 assert.deepEqual(network,[]);assert.deepEqual(errors,[]);
 pass('“继续讨论”不会恢复写入任务，“接着”直接从中断的执行成员恢复');
 const base=sent.length;
 holdAt='2.4';
 await fill('@所有人 请讨论技术方案的成本与可行性');
 await page.click('#optionsToggle');await page.getByRole('radio',{name:'5 轮'}).check();
 await page.click('#send');await until(()=>sent.length===base+8);
 await page.waitForFunction(()=>document.querySelector('#roundStatus').innerText.includes('第 2 / 5 轮'));
 await fill('先考虑开发周期');await click('退出调整');await fill('另起一个问题');assert.ok(await page.isDisabled('#send'));
 await click('插话');await fill('@Fairy 只给一个人');assert.ok(await page.isDisabled('#send'));
 await fill('@所有人 先讨论可行性');assert.ok(await page.isEnabled('#send'));
 await fill('先不考虑成本，重点讨论技术可行性，接着来');
 assert.match(await page.innerText('#send'),/插话并继续/);
 assert.match(await page.innerText('#blockHint'),/未完成.*按量/);
 for(const width of [1440,390]){
  await page.setViewportSize({width,height:width===390?844:960});await checkWidth();
  await page.evaluate(()=>{const n=document.querySelector('#scroll');n.scrollTop=n.scrollHeight});
  await save('中途插话-'+width);
 }
 await page.press('#message','Enter');
 await until(()=>sessions()[6].status==='done');await done();
 const session=sessions()[6];
 assert.equal(session.adjustments.length,1);
 assert.equal(session.adjustments[0].text,'先不考虑成本，重点讨论技术可行性');
 assert.equal(session.stepIds.length,20);assert.equal(sent.length,base+21);
 assert.equal(keys[base+8],'2.4');
 assert.ok(sent.slice(base+8).every(s=>s.readOnly&&s.text.includes('重点讨论技术可行性')));
 assert.equal(await page.locator('.adjustment').count(),1);
 pass('回车直接打断第二轮 Youkai，原讨论保留 7 条，后续 13 条带上用户调整');
 await page.setViewportSize({width:1440,height:960});await page.reload();await ready();
 await page.locator('.adjustment').waitFor();assert.equal(await page.locator('.adjustment').count(),1);
 holdAt='1.1';await fill('@Fairy 请讨论验证步骤');await page.click('#send');
 await until(()=>sent.length===base+22);await page.click('#stop');await badge.waitFor();
 await fill('继续，优先考虑最小测试范围');assert.match(await page.innerText('#send'),/调整后继续/);
 await page.press('#message','Enter');await until(()=>sessions()[7].status==='done');await done();
 assert.equal(sessions()[7].adjustments[0].text,'优先考虑最小测试范围');
 failSingle=true;await fill('@Ghost 请评估技术可行性');await page.click('#send');
 await until(()=>sessions()[8]?.status==='failed');await done();
 await page.locator('#roundStatus .adjust-task').click();await fill('只给两条建议');
 await page.click('#send');await until(()=>sessions()[8].status==='done');await done();
 assert.equal(sessions().length,9);assert.equal(sessions()[8].adjustments[0].text,'只给两条建议');
 assert.match(sent.at(-1).text,/只给两条建议/);
 assert.equal(await page.locator('.adjustment').count(),3);
 await page.evaluate(()=>{const n=document.querySelector('#scroll');n.scrollTop=n.scrollHeight});
 await checkWidth();await save('调整记录');
 assert.deepEqual(network,[]);assert.deepEqual(errors,[]);
 pass('停止后发送“继续，…”和“调整后继续”按钮均生效，调整记录刷新后仍在');
 const brief='请实际制作一段30秒动画，在 outputs/sample/ 下生成带声 MP4 和实测报告。无需再次讨论方案，不修改现有项目文件。';
 await fill('@Jinni 先讨论一下怎么制作动画，给出一个方案');
 assert.match(await page.innerText('#terms'),/只读/);
 await fill('@Jinni 按照你们讨论的方案，你来制作一下吧');
 assert.match(await page.innerText('#modeLabel'),/直接写入/);
 await fill('@Jinni '+brief);
 assert.match(await page.innerText('#modeLabel'),/直接写入.*保留原文件/);
 for(const width of [390,1440]){
  await page.setViewportSize({width,height:width===390?844:980});await checkWidth();await save('制作意图-'+width);
 }
 const prev=sent.length;
 await page.click('#send');await until(()=>sessions()[9]?.status==='done');await done();
 assert.equal(sent.length,prev+1);assert.ok(sent.at(-1).native&&!sent.at(-1).readOnly&&sent.at(-1).slot===3);
 assert.ok(sent.at(-1).text.endsWith(brief));assert.match(sent.at(-1).text,/不修改、覆盖或删除已有文件/);
 pass('Jinni 从策划到制作分别识别，模拟执行保留原文、目录与原文件限制');
 holdAt='1.3';await fill('@Jinni 只讨论一下可行性');await page.click('#send');
 await until(()=>sent.length===prev+2);await page.waitForSelector('#stop:enabled');
 await fill('请实际制作一段动画');
 assert.ok(await page.isDisabled('#send'));assert.match(await page.innerText('#modeLabel'),/已识别为执行/);
 await page.locator('#roundStatus').getByRole('button',{name:'转为执行草稿'}).click();
 assert.equal(sent.length,prev+2);await page.click('#stop');await until(()=>sessions()[10]?.status==='stopped');
 await page.waitForSelector('#send:enabled');assert.match(await page.innerText('#modeLabel'),/直接写入/);
 await fill('继续，实际制作一段动画');assert.match(await page.innerText('#modeLabel'),/直接写入/);
 await fill('继续，先评估一下方案');assert.match(await page.innerText('#modeLabel'),/只读/);
 await fill('');assert.equal(sent.length,prev+2);
 pass('插话与续聊不能吞掉新执行指令，转换只起草，不中断或自动发送');
 const slot=app.state().slots.find(s=>s.id===3),account=app.state().accounts.find(a=>a.id===slot.account);
 app.action('chat-send',{project:'demo',threadId:sessions()[0].threadId,mode:'discuss',text:brief,confirmed:true,
  members:[{...slot,slot:3,identity:account.identity,billingConfirmed:true,externalConfirmed:true}]},'mock');
 await until(()=>sessions()[11]?.status==='done');await done();
 await page.locator('#feed').getByRole('button',{name:'转为执行草稿'}).click();
 assert.ok((await page.inputValue('#message')).endsWith(brief));assert.match(await page.innerText('#modeLabel'),/直接写入/);
 assert.equal(sent.length,prev+3);assert.deepEqual(errors,[]);assert.deepEqual(network,[]);
 pass('旧版误派只读可恢复为单人执行草稿，不自动重发');
} catch(e){console.log('errors',errors,'toast',await page.textContent('#toast'),'calls',sent.length);await save('新版异常');throw e}
finally{for(const g of gates.values())g.release();await browser.close();web.close()}

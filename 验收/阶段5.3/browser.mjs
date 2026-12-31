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
const wide=['~~~js','x'.repeat(400),'~~~','|'+('表格|'.repeat(14)),'|'+('---|'.repeat(14)),'|'+('一二三|'.repeat(14))].join('\n');
const app=createApp(path.join(tmp,'home'),()=>web.publish(),{tmp,browse:async()=>folder,checkTree:()=>true,
 lookup:async(id,dir,emit)=>{
  emit('identity',id);emit('models',[{plus:'gpt-6.3-astra',sub2api:'gpt-6.3-astra',agy:'gemini-4-neon',dsh:'deepseek-flash'}[id]]);
  if(id==='agy')emit('googleUsage',{groups:{gemini:{primary:{usedPercent:19,windowDurationMins:300}}},labels:{},modelGroups:{'gemini-4-neon':'gemini'},updatedAt:Date.now()});
 },
 run:async({step,emit})=>{
  sent.push(step);
  emit('delta',step.text.startsWith('仅基于话题')?'草稿初版':step.text.endsWith('查看截图')?'图示已收到。\n'+wide+'\n[[HAND: 补充核对颜色]]':'**成员 '+step.slot+'** 已核对示例。');
  emit('exit',0);
 }});
const web=createServer({app,token,onShutdown:()=>web.close()});await listenForTest(web.server,host);
const origin='http://127.0.0.1:'+web.server.address().port;
const browser=await chromium.launch({executablePath:'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',headless:true});
const context=await browser.newContext({viewport:{width:1440,height:920},permissions:['clipboard-read','clipboard-write','notifications']});
const page=await context.newPage();page.setDefaultTimeout(8500);
page.on('pageerror',e=>errors.push(e.message));page.on('dialog',async d=>{errors.push(d.message());await d.dismiss()});
const save=name=>page.screenshot({path:path.join(process.env.WS_SCREENSHOTS||import.meta.dirname,name+'.png')});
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
 await page.goto(origin+'/#'+token);await ready();
 await page.click('#openProject');await click('浏览文件夹…');await page.waitForFunction(()=>!!document.querySelector('.project-name').value);
 assert.equal(await page.inputValue('.project-name'),folder);await click('打开项目');await page.waitForSelector('#manageProject');
 const home=await page.inputValue('#project');
 await fill('@1 临时草稿');await wait(380);
 const draftCount=()=>page.evaluate(()=>Object.keys(localStorage).filter(k=>k.startsWith('ws_draft:')).length);
 assert.equal(await draftCount(),1);await fill('');await wait(380);assert.equal(await draftCount(),0);
 const picks=async()=>page.locator('#people button[aria-pressed=true]').evaluateAll(list=>list.map(b=>b.dataset.slot));
 const send=async()=>{await page.click('#send');await done()};
 const go=async id=>{await page.selectOption('#project',id);await page.waitForFunction(x=>localStorage.lastProject===x,id)};
 const selectedRound=()=>page.locator('#rounds input:checked').inputValue();
 const input=()=>page.inputValue('#message');
 const png=await page.evaluate(()=>{
  const c=document.createElement('canvas');c.width=160;c.height=96;const ctx=c.getContext('2d');ctx.fillStyle='#375bd9';ctx.fillRect(0,0,160,96);ctx.fillStyle='white';ctx.font='26px sans-serif';ctx.fillText('TEST',43,58);
  return c.toDataURL().split(',')[1];
 });
 const attach=async(type,n)=>{
  await page.evaluate(({type,png})=>{
   const dt=new DataTransfer();dt.items.add(new File([Uint8Array.from(atob(png),c=>c.charCodeAt(0))],'图.png',{type:'image/png'}));
   const target=document.querySelector('#message');
   if(type==='paste')target.dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true}));
   else for(const k of ['dragover','drop'])target.dispatchEvent(new DragEvent(k,{dataTransfer:dt,bubbles:true,cancelable:true}));
  },{type,png});
  await page.waitForFunction(n=>document.querySelectorAll('#shots img').length===n,n);
 };
 assert.equal(await page.locator('#routing').count(),0);
 await fill('@1 你怎么看');assert.match(await page.innerText('#terms'),/只读/);
 await fill('@1 直接修改代码');assert.match(await page.innerText('#modeLabel'),/直接写入/);
 await fill('@1 先别动手');assert.match(await page.innerText('#terms'),/只读/);
 await fill('@Fairy @Jinni 查看截图');await page.click('#optionsToggle');
 await page.getByRole('radio',{name:'3 轮'}).check();await page.check('#pause');
 await attach('paste',1);await attach('drop',2);
 await page.setInputFiles('#photoFile',{name:'图.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
 await page.waitForFunction(()=>document.querySelectorAll('#shots img').length===3);
 await page.locator('#shots .remove-shot').last().click();await save('贴图草稿');
 await go('demo');assert.equal(await input(),'');assert.deepEqual(await picks(),[]);
 await go(home);await page.reload();await ready();
 assert.equal(await input(),'@Fairy @Jinni 查看截图');assert.match(await page.innerText('#terms'),/只读/);
 await page.waitForSelector('#shots img');assert.equal(await page.locator('#shots img').count(),2);
 assert.equal(await selectedRound(),'3');assert.ok(await page.isChecked('#pause'));
 await fill('@2 查看截图');assert.ok(await page.isDisabled('#send'));assert.match(await page.innerText('#blockHint'),/@Ghost 不支持图片/);
 assert.equal(sent.length,0);await save('不支持图片');
 await fill('@1 查看截图');assert.match(await page.innerText('#terms'),/含 2 张截图/);
 await send();assert.equal(sent.length,1);assert.equal(sent[0].images.length,2);assert.ok(sent[0].readOnly);
 assert.deepEqual(await picks(),['1']);assert.equal(await page.locator('#shots img').count(),0);
 assert.equal(await page.evaluate(()=>Object.keys(localStorage).filter(k=>k.startsWith('ws_draft:')).length),0);
 await page.locator('.chat-head img').first().click();await page.waitForSelector('.zoom-img');await page.click('#close');
 await checkWidth();await save('看图与举手');
 pass('统一输入、三种贴图入口、移除与放大、切换与刷新恢复、通道拦截、发送清草稿');
 assert.doesNotMatch(await page.innerText('.answer'),/HAND/);assert.match(await page.innerText('.hand'),/核对颜色/);
 await page.click('.hand button');assert.match(await input(),/^@Fairy 请继续补充/);assert.equal(sent.length,1);
 await fill('');await page.locator('.reply-row').last().hover();await page.locator('.reply-row .brief').last().click();
 await page.click('.invites [aria-label="请 Jinni 补充"]');assert.match(await input(),/^@Jinni 请结合/);assert.equal(sent.length,1);
 await send();assert.equal(sent.length,2);assert.deepEqual(await picks(),['3']);assert.match(await page.innerText('#terms'),/只读/);
 assert.match(await page.locator('.answer').last().innerText(),/Jinni 已核对示例/);
 await fill('再评估一下');
 assert.match(await page.innerText('#send'),/按量发送/);
 await page.mouse.move(1,1);await wait(220);
 assert.equal(await page.locator('#send').evaluate(b=>getComputedStyle(b).backgroundColor),'rgb(216, 250, 0)');
 assert.equal(await page.locator('#terms').evaluate(b=>getComputedStyle(b).color),'rgb(255, 203, 112)');
 await fill('帮我修改代码');await wait(220);
 assert.equal(await page.locator('#send').evaluate(b=>getComputedStyle(b).backgroundColor),'rgb(255, 90, 31)');
 await fill('再评估一下');
 await page.press('#message','Enter');await done();assert.equal(sent[2].slot,3);
 await fill('@1');await page.press('#message','Tab');assert.deepEqual(await picks(),['1']);
 await page.click('#clearPeople');assert.deepEqual(await picks(),[]);assert.ok(await page.isDisabled('#send'));
 await fill('@1 帮我修改代码');await send();assert.equal(sent[3].readOnly,false);assert.equal(sent[3].executionRequests,'unlimited');
 await page.reload();await ready();assert.equal(await input(),'');assert.deepEqual(await picks(),[]);
 pass('举手与旁听只预填、按量延续及清空、回车追问、明确操作直接进入不限次执行');
 await page.click('#compact');assert.equal(await page.inputValue('#modal select'),'');assert.equal(sent.length,4);
 await page.selectOption('#modal select','3');await page.getByText('按量生成纪要',{exact:true}).waitFor();assert.equal(sent.length,4);
 await page.selectOption('#modal select','1');await click('生成纪要');await page.waitForSelector('.minutes-edit');
 assert.equal(sent.length,5);assert.equal(await page.inputValue('.minutes-edit'),'草稿初版');
 assert.match(sent[4].text,/@Jinni done/);assert.doesNotMatch(sent[4].text,/成员\s*[1-4]|@[1-4] done/);
 await click('取消');assert.equal(await page.locator('.minutes').count(),0);
 await click('查看纪要草稿');await page.fill('.minutes-edit','第一版纪要');await click('确认启用纪要');
 await page.click('.minutes summary');await click('编辑纪要');await page.fill('.minutes-edit','重新核对后的纪要');await click('确认启用纪要');
 await page.waitForFunction(()=>document.querySelector('.minutes pre')?.textContent==='重新核对后的纪要');
 assert.equal(await page.locator('.chat-head').count(),5);assert.equal(sent.length,5);await save('压缩与编辑');
 pass('选择生成成员、按量告知、确认前取消、重新查看和编辑、历史保留');
 await fill('@所有人 讨论样例');assert.equal(await selectedRound(),'1');
 await page.click('#googleSetup');await page.check('#googleConsent input');
 await page.waitForSelector('#googleConsent input:enabled');await page.click('#close');await page.waitForSelector('#send:enabled');
 await send();assert.equal(sent.length,9);assert.match(sent.at(-1).text,/重新核对后的纪要/);
 assert.equal(await page.locator('.bubble').count(),9);
 await page.waitForSelector('#toast',{state:'hidden'});
 for(const width of [1440,390]){
  await page.setViewportSize({width,height:width===1440?1160:844});await checkWidth();
  await page.evaluate(()=>{const sc=document.querySelector('#scroll');sc.scrollTop=sc.scrollHeight});
  await save('四成员-'+width);
  const widths=await page.evaluate(()=>['.snippet pre','.table-wrap'].map(key=>{const n=document.querySelector(key);return n.scrollWidth>n.clientWidth}));
  assert.deepEqual(widths,[true,true]);
  await page.locator('.chat-head').first().scrollIntoViewIfNeeded();await save('宽内容-'+width);
 }
 await page.click('#newTopic');await click('确认开启');
 await page.waitForFunction(()=>!document.querySelector('.chat-head'));
 assert.deepEqual(await picks(),[]);assert.ok(await page.isDisabled('#compact'));assert.equal(sent.length,9);
 assert.deepEqual(errors,[]);pass('四成员气泡、宽表和代码仅内部滚动、1440/390、开启新话题清除接收人，共 9 次指定模拟调用');
} catch(e){console.log('errors',errors,'toast',await page.textContent('#toast'),'calls',sent.length);await save('新版异常');throw e}
finally{await browser.close();web.close()}

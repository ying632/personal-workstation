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
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'ws-hdd-')),folder=path.join(tmp,'工作站');
fs.mkdirSync(folder);fs.writeFileSync(path.join(folder,'验收.md'),'原始文件');
const token=randomBytes(32).toString('hex'),sent=[],errors=[];
const app=createApp(path.join(tmp,'home'),()=>web.publish(),{tmp,browse:async()=>folder,checkTree:()=>true,
 lookup:async(id,dir,emit)=>{
  emit('identity',id);emit('models',[{plus:'gpt-6.3-astra',sub2api:'gpt-6.3-astra',agy:'gemini-4-neon',dsh:'deepseek-flash'}[id]]);
  if(id==='plus')emit('rateLimits',{primary:{windowDurationMins:300,usedPercent:32,resetsAt:Date.now()/1000+1800}});
  if(id==='agy')emit('googleUsage',{groups:{gemini:{primary:{usedPercent:88,windowDurationMins:300,resetsAt:Date.now()/1000+3600}}},labels:{},modelGroups:{'gemini-4-neon':'gemini'},updatedAt:Date.now()});
 },
 run:async({step,emit,authorize,dir})=>{
  sent.push(step);
  if(step.text.endsWith('模拟项目待核对'))throw Object.assign(Error('模拟任务需复核'),{review:true});
  if(step.text.endsWith('模拟只读失败'))throw Error('模拟只读失败');
  if(!step.readOnly){
   const ok=await authorize({label:'运行仿真脚本',target:'python sim.py --input sample.csv',canAllow:true});
   if(!ok)throw Error('操作已拒绝');
   fs.writeFileSync(path.join(dir,'验收.md'),'已验证采样间隔');
   emit('terminal',{code:0,name:'python sim.py'});
  }
  const replies=['','## 采样分析\\n**采样率**保持一致，建议对齐时间戳。\\n|时间|幅值|\\n|---|---|\\n|0.1 s|2.41|\\n~~~python\\nprint(len(samples))\\n~~~','需要检查缺失样本。','建议先画出残差，再核对峰值。','可补充对照曲线，比较原始波形。'];
  emit('delta',step.readOnly?replies[step.slot].replaceAll('\\n','\n'):'已更新验收记录。');emit('exit',0);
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
 const n=document.querySelector(k);return n&&n.clientWidth>0&&n.scrollWidth-n.clientWidth>1;
}).map(k=>[k,document.querySelector(k).clientWidth,document.querySelector(k).scrollWidth]));assert.deepEqual(over,[])};
const pass=s=>console.log('PASS',s);
try{
 for(const [i,account] of ['plus','dsh','sub2api','agy'].entries()){
  await app.action('refresh',{account});const model=app.state().accounts.find(a=>a.id===account).models[0];
  app.action('bind',{slot:i+1,account,model,native:true,providerId:'sub2api',googleId:'agy'});
 }
 const network=[],violations=[];
 page.on('request',r=>{if(/^https?:/.test(r.url())&&new URL(r.url()).origin!==origin)network.push(r.url())});
 page.on('console',m=>{if(/Content Security Policy|Refused to/i.test(m.text()))violations.push(m.text())});
 const response=await page.goto(origin+'/#'+token);await ready();await page.waitForSelector('#content table');
 assert.match(response.headers()['content-security-policy'],/script-src 'self'/);
 assert.equal(await page.locator('html').getAttribute('data-theme'),'hdd');
 const active=()=>page.locator('#people [aria-pressed=true]').evaluateAll(bs=>bs.map(b=>b.dataset.slot));
 const viewport=async(width,height=width===1440?960:844)=>{await page.setViewportSize({width,height});await checkWidth()};
 const css=(selector,key)=>page.locator(selector).first().evaluate((n,key)=>getComputedStyle(n)[key],key);
 const onScreen=async selector=>{
  const rect=await page.locator(selector).first().boundingBox();
  assert.ok(rect&&rect.x>=0&&rect.x+rect.width<=page.viewportSize().width+1&&rect.y>=0&&rect.y+rect.height<=page.viewportSize().height+1,selector+JSON.stringify(rect));
 };
 await page.emulateMedia({reducedMotion:'reduce'});
 assert.equal(await css('.signal-lamps','animationName'),'none');
 assert.equal(await css('#project option','colorScheme'),'dark');
 const openMenu=async(selector,name)=>{
  const menu=page.locator(selector).first();
  await menu.click();
  assert.ok(await menu.evaluate(n=>n.matches(':open')&&getComputedStyle(n,'::picker(select)').appearance==='base-select'));
  await onScreen(selector+' option:checked');await save(name);
 };
 const escapeMenu=async()=>{
  await page.keyboard.press('Escape');
  await page.waitForFunction(()=>!document.querySelector('select:open'));
 };
 assert.equal(await page.inputValue('#project'),'demo');
 await openMenu('#project','项目菜单-1440');
 assert.equal(await css('#project option:not(:checked)','backgroundColor'),'rgb(27, 31, 41)');
 assert.equal(await css('#project option:checked','backgroundColor'),'rgb(216, 250, 0)');
 await page.keyboard.press('ArrowDown');await page.keyboard.press('Enter');
 await page.waitForFunction(()=>localStorage.getItem('lastProject')==='src');
 await openMenu('#project','项目菜单-切换');
 await page.keyboard.press('ArrowUp');await escapeMenu();assert.equal(await page.inputValue('#project'),'src');
 await page.selectOption('#project','demo');await page.waitForSelector('#content table');
 await page.click('#theme');await openMenu('#project','项目菜单-浅色');
 assert.equal(await css('#project option:checked','backgroundColor'),'rgb(232, 238, 255)');
 await escapeMenu();await page.click('#theme');
 await viewport(390);await page.click('#leftToggle');
 await page.locator('#project').evaluate(n=>n.add(new Option('长名称测试'+ 'LongProject'.repeat(5),'test-long')));
 await openMenu('#project','项目菜单-390');
 await onScreen('#project option:last-child');
 assert.ok(await page.locator('#project option:last-child').evaluate(n=>n.scrollWidth<=n.clientWidth&&n.clientHeight>50));
 await escapeMenu();await page.locator('#project option:last-child').evaluate(n=>n.remove());
 await page.click('#leftToggle');await viewport(1440);
 for(const sel of ['.slot-model','.slot-effort']){
  await openMenu('.s1 '+sel,'工位'+sel);await escapeMenu();
 }
 await page.click('.s1 .gear');await openMenu('#modal select','工位设置菜单');await escapeMenu();await page.click('#close');
 assert.equal(sent.length,0);
 pass('原生下拉主题、键盘切换和取消、长名称换行、窄屏与工位菜单');
 assert.equal(await page.locator('#slots .seat svg').count(),4);
 await page.waitForFunction(()=>[...document.querySelectorAll('#slots .seat img')].filter(i=>i.complete&&i.naturalWidth===480).length===4);
 assert.doesNotMatch(await page.textContent('#slots'),/仙灵|幽魂|魔精|妖怪/);
 assert.deepEqual(await page.locator('#slots .identity b').allTextContents(),['Fairy','Ghost','Jinni','Youkai']);
 assert.equal(await page.locator('#slots progress.low').count(),1);
 for(const w of [1440,1071,1070,390]){
  await viewport(w);await onScreen('#theme');await onScreen('#rightToggle');await onScreen('#send');
  await save('欢迎页-'+w);
  if(w===390){await page.click('#leftToggle');await onScreen('#slots');await save('工位抽屉');await page.click('#leftToggle')}
  await fill('@');await page.waitForSelector('.mention');await onScreen('#mentions');await save('点名-'+w);
  await fill('');await page.press('#message','Escape');
 }
 pass('欢迎页、暗色下拉、额度警戒、减少动效、390 / 1070 / 1071 / 1440 边界和抽屉');
 await viewport(1440);
 const mentions=['','@Fairy','@Ghost','@Jinni','@Youkai'];
 const pick=id=>page.click('#people [data-slot="'+id+'"]');
 await pick(4);assert.equal(await page.inputValue('#message'),'@Youkai ');
 await pick(2);assert.equal(await page.inputValue('#message'),'@Youkai @Ghost ');
 await pick(4);assert.equal(await page.inputValue('#message'),'@Ghost ');
 await page.click('#slots .s1 .choose');assert.equal(await page.inputValue('#message'),'@Ghost @Fairy ');
 await fill('@4 看看样本');assert.deepEqual(await active(),['4']);
 await fill('@yo');await page.click('#mention-4');assert.equal(await page.inputValue('#message'),'@Youkai ');
 await fill('');await pick('all');assert.equal(await page.inputValue('#message'),'@所有人 ');
 pass('成员按钮、工位、多选、取消、联想显示英文名，仍可手输数字点名');
 for(const [q,id] of [['f',1],['fairy',1],['仙',1],['仙灵',1],['1',1],['plus',1],['幽魂',2],['jInNi',3],['妖怪',4],['all','all']]){
  await fill('@'+q);await page.waitForSelector('#mention-'+id+'[aria-selected=true]');
  if(['fairy','仙灵','1'].includes(q))await save('联想-'+q);
  const expected=id==='all'?'@所有人':mentions[id];
  assert.equal(await page.textContent('#mention-'+id+' b'),expected);
  await page.press('#message','Tab');assert.equal(await page.inputValue('#message'),expected+' ');
 }
 assert.equal(await page.locator('#routing,#quickRoute').count(),0);
 for(const [name,write] of [['分析数据',false],['运行仿真',true],['整理文档',true]]){
  await fill('');await click(name);
  assert.equal(await page.locator('#composer.executing').count(),Number(write));
 }
 await fill('@Ghost @仙灵 分析采样间隔');assert.deepEqual(await active(),['1','2']);await save('只读');
 await fill('@Jinni 帮我修改脚本');assert.deepEqual(await active(),['3']);await save('执行');
 await page.click('#theme');await page.reload();await ready();assert.equal(await page.locator('html').getAttribute('data-theme'),'light');
 assert.equal(await page.inputValue('#message'),'@Jinni 帮我修改脚本');assert.deepEqual(await active(),['3']);await save('浅色');
 await page.click('#theme');await page.click('#accounts');await save('账号额度-1440');await viewport(390);await save('账号额度-390');await page.click('#close');
 await viewport(1440);assert.equal(sent.length,0);pass('别名、数字、通道联想、只读和执行色、主题记忆、草稿恢复、账号额度，无模型派发');
 for(const [mode,text,expected] of [['discuss','@1 帮我修改脚本','@Fairy 只读讨论，帮我修改脚本'],['execute','@1 继续','@Fairy 继续'],['discuss','@4 @2 看看 @1 的建议','@Youkai @Ghost 看看 @1 的建议']]){
  await page.evaluate(({mode,text})=>{
   const key=Object.keys(localStorage).find(k=>k.startsWith('ws_draft:demo:'));
   localStorage.setItem(key,JSON.stringify({text,mode,updated:Date.now()}));
  },{mode,text});
  await page.reload();await ready();
  assert.ok(await page.isHidden('#modeLabel'));assert.match(await page.textContent('#terms'),/只读/);
  assert.equal(await page.inputValue('#message'),expected);
 }
 pass('移除模式切换，三个示例按文字判断，旧草稿不继承执行权限');
 await fill('');await page.click('#openProject');await click('浏览文件夹…');await page.waitForFunction(()=>!!document.querySelector('.project-name').value);await click('打开项目');await page.waitForSelector('#manageProject');
 await page.click('#manageProject');await click('删除项目');await save('移除项目确认');
 assert.match(await page.textContent('#modal'),/整个项目/);await click('取消');
 assert.equal(await page.locator('#projectPane #removeProject').count(),0);
 await fill('@Fairy 查看样本');
 assert.ok(await page.isHidden('#sendOptions'));assert.ok(await page.isHidden('#optionsToggle'));
 await fill('@Fairy 按这个改');
 assert.match(await page.textContent('#modeLabel'),/直接写入项目/);
 await page.click('#optionsToggle');await page.check('#searchOption input');
 await page.click('#optionsToggle');assert.match(await page.textContent('#terms'),/联网/);
 await fill('@Fairy 先别执行');assert.ok(await page.isHidden('#modeLabel'));assert.match(await page.textContent('#terms'),/只读/);
 await fill('@Fairy 查看样本');
 let posts=0,release;
 const waitForRelease=new Promise(r=>release=r);
 await page.route('**/api/chat-send',async route=>{
  posts++;await waitForRelease;
  await route.fulfill({status:400,json:{error:'模拟拒绝'}});
 });
 await page.press('#message','Enter');await page.waitForSelector('#outbox');
 assert.match(await page.textContent('#outbox'),/正在发送/);
 assert.equal(await page.textContent('#outbox .request'),'@Fairy 查看样本');
 assert.ok(await page.isDisabled('#send'));await page.press('#message','Enter');
 await save('发送中');release();await page.waitForSelector('#outbox',{state:'hidden'});
 assert.equal(posts,1);assert.equal(await page.inputValue('#message'),'@Fairy 查看样本');
 assert.equal(sent.length,0);assert.match(await page.textContent('#toast'),/模拟拒绝/);
 await page.unroute('**/api/chat-send');
 await page.waitForSelector('#toast',{state:'hidden'});
 pass('按本条指令判断、折叠选项、联网提示、延迟反馈、防重发和失败保留草稿');
 await fill('讨论样本');await pick('all');
 assert.ok(await page.isDisabled('#send'));await page.click('#optionsToggle');
 const pickedRound=()=>page.locator('#rounds input:checked').inputValue();
 assert.equal(await pickedRound(),'1');assert.ok(await page.isDisabled('#pause'));
 await save('默认轮数');await page.press('#rounds input:checked','ArrowRight');assert.equal(await pickedRound(),'2');
 for(const n of [3,5,4]){
  await page.getByRole('radio',{name:n+' 轮'}).check();assert.equal(await pickedRound(),String(n));
  assert.match(await page.textContent('#terms'),new RegExp('API ≤ '+(5*n)+' 次'));
 }
 await page.check('#pause');
 for(const width of [1440,1071,390,360]){
  await viewport(width);await onScreen('#rounds');await onScreen('#pause');await save('轮数-'+width);
 }
 await page.click('#theme');await save('轮数-浅色');await page.click('#theme');
 await page.reload();await ready();await page.click('#optionsToggle');
 assert.equal(await pickedRound(),'4');assert.ok(await page.isChecked('#pause'));
 await page.getByRole('radio',{name:'1 轮'}).check();
 assert.ok(await page.isDisabled('#pause'));assert.doesNotMatch(await page.textContent('#terms'),/每轮暂停/);
 await page.click('#optionsToggle');
 pass('默认一轮、方向键和点击选轮、计费提示、草稿恢复、双主题与窄屏布局');
 await viewport(1440);
 assert.equal(await page.locator('#composer #googleConsent').count(),0);
 await page.click('#googleSetup');await page.check('#googleConsent input');
 await page.waitForSelector('#googleConsent input:enabled');await save('Google账号设置');
 await page.click('#close');await page.waitForSelector('#send:enabled');
 await page.reload();await ready();await page.waitForSelector('#send:enabled');
 assert.ok(await page.isHidden('#googleSetup'));assert.equal(sent.length,0);
 await page.click('#accounts');await page.uncheck('#googleConsent input');
 await page.waitForSelector('#googleConsent input:enabled');await page.click('#close');
 assert.ok(await page.isDisabled('#send'));
 await page.click('#googleSetup');await page.check('#googleConsent input');
 await page.waitForSelector('#googleConsent input:enabled');await page.click('#close');
 await page.waitForSelector('#send:enabled');
 pass('Google 确认仅在账号设置中，刷新页面后保留，撤销即阻止发送');
 await page.click('#send');await done();
 assert.equal(await pickedRound(),'1');assert.ok(!await page.isChecked('#pause'));
 assert.deepEqual(sent.map(s=>s.slot).sort(),[1,2,3,4]);assert.ok(sent.every(s=>s.readOnly&&s.text.endsWith('讨论样本')&&s.text.includes('你的显示名是 '+mentions[s.slot].slice(1)+'。')));
 assert.equal(await page.locator('.bubble').count(),4);
 const requests=page.locator('.chat-head .request');
 assert.equal(await requests.first().textContent(),'@Fairy @Ghost @Jinni @Youkai 讨论样本');
 assert.doesNotMatch(await page.textContent('.chat-meta'),/@/);
 await page.reload();await ready();await page.waitForSelector('.chat-head .recipient');
 assert.deepEqual(await requests.first().locator('.recipient').allTextContents(),mentions.slice(1));
 pass('发送中和已发送气泡显示实际成员，刷新后仍在，正文与派发分离');
 const accents=await page.locator('.reply-row>.line b').evaluateAll(nodes=>nodes.map(n=>getComputedStyle(n,'::before').backgroundImage));
 assert.equal(new Set(accents).size,4);
 await viewport(1440,1120);await save('四人群聊');
 await page.click('#theme');assert.equal(await css('.bubble','backgroundImage'),'none');
 await checkWidth();await page.click('#theme');
 for(const width of [1440,390]){
  await viewport(width,width===1440?1280:844);
  await page.evaluate(()=>document.querySelector('#scroll').scrollTop=0);
  await save('对话-'+width);
  await page.evaluate(()=>document.querySelector('#scroll').scrollTop=99999);
  await save('多人-'+width);
  assert.equal(await css('.reply-row>.line .seat','width'),width===390?'30px':'40px');
  const row=page.locator('.reply-row').first();
  const panel=row.locator('.bubble-foot');
  assert.ok(await panel.isHidden());await row.hover();
  await row.locator('.reply-tools .copy').click();
  await page.waitForFunction(()=>document.querySelector('#toast').textContent.includes('已复制'));
  await row.locator('.brief').click();assert.ok(await panel.isVisible());
  await panel.locator('summary').first().click();await checkWidth();await save('回复详情-'+width);
  await row.locator('.brief').click();assert.ok(await panel.isHidden());
  assert.equal(await page.locator('.reply-row .seat img:visible').count(),4);
  assert.doesNotMatch(await page.textContent('#feed'),/仙灵|幽魂|魔精|妖怪/);
 }
 await viewport(1440);await fill('@Fairy 执行');
 assert.match(await page.textContent('#modeLabel'),/直接写入项目/);assert.ok(await page.isHidden('#sendOptions'));
 await page.click('#send');await page.waitForSelector('.approval time');
 assert.equal(sent[4].search,false);
 assert.equal(sent[4].readOnly,false);assert.ok(sent[4].text.endsWith('执行'));
 assert.equal(await requests.last().textContent(),'@Fairy 执行');
 for(const width of [1440,390]){
  await viewport(width);await save('审批-'+width);await onScreen('.approval .primary');
 }
 await click('允许一次');await done();const lastReply=page.locator('.reply-row').last();await lastReply.hover();await lastReply.locator('.brief').click();await page.locator('#feed').getByText(/审阅变更/).first().click();await page.waitForSelector('.versions');
 for(const width of [390,1440]){
  await viewport(width);await save('差异-'+width);
  assert.equal(await css('.patch .ins','backgroundColor'),'rgb(16, 46, 35)');
  assert.equal(await css('.patch .del','backgroundColor'),'rgb(51, 21, 27)');
 }
 assert.equal(sent.length,5);
 await page.click('#close');
 await fill('继续');assert.deepEqual(await active(),['1']);assert.ok(await page.isHidden('#modeLabel'));
 await page.press('#message','Enter');await done();
 assert.equal(sent.length,6);assert.ok(sent[5].readOnly);assert.ok(sent[5].text.endsWith('继续'));
 assert.equal(await requests.last().textContent(),'@Fairy 继续');
 pass('讨论后说执行可写入，下一条继续沿用成员并恢复只读');
 await fill('模拟只读失败');await page.press('#message','Enter');await done();
 await page.locator('.refill').last().click();
 assert.equal(await page.inputValue('#message'),'@Fairy 模拟只读失败');
 assert.match(await page.textContent('#terms'),/只读/);assert.equal(sent.length,7);
 await fill('');pass('失败消息可放回输入框，原成员和只读范围保留，不会重发');
 await page.route('**/avatars/ghost',r=>r.fulfill({status:204}));
 await page.reload();await ready();
 assert.equal(await page.locator('#slots .s2 .seat img').count(),0);
 assert.equal(await page.locator('#slots .s2 .seat svg').count(),1);
 assert.equal(await page.locator('#slots .seat img').count(),3);
 await fill('@Fairy 模拟项目待核对');await page.click('#send');await done();
 await page.waitForSelector('#reviewBadge:not([hidden])');assert.ok(await page.isHidden('#review'));
 await page.click('#reviewBadge');assert.match(await page.textContent('#modal'),/只读讨论/);
 await click('查看任务');assert.ok(await page.isHidden('dialog'));
 for(const width of [390,1071,1440]){await viewport(width);await onScreen('#reviewBadge');await save('标题状态-'+width)}
 await fill('按这个改');assert.ok(await page.isDisabled('#send'));await save('项目写入待核对');
 await fill('请分析');assert.ok(await page.isEnabled('#send'));await page.click('#send');await done();
 assert.equal(sent.length,9);assert.ok(sent.at(-1).readOnly);
 await fill('你操作一下，保存为md');assert.ok(await page.isDisabled('#send'));
 assert.match(await page.textContent('#modeLabel'),/已识别为执行/);assert.ok(await page.isVisible('#downloadReply'));
 await viewport(390);await onScreen('#downloadReply');await save('待核对时下载上条回复');
 const [download]=await Promise.all([page.waitForEvent('download'),page.click('#downloadReply')]);
 assert.equal(download.suggestedFilename(),'Fairy-回复.md');
 assert.match(fs.readFileSync(await download.path(),'utf8'),/^## 采样分析/);
 assert.equal(sent.length,9);assert.equal(await page.inputValue('#message'),'你操作一下，保存为md');
 await fill('@Ghost 保存为md');assert.ok(await page.isHidden('#downloadReply'));
 await fill('@Fairy 先别执行，看看清单');assert.ok(await page.isEnabled('#send'));assert.ok(await page.isHidden('#downloadReply'));
 pass('识别出保存请求时保留项目保护，允许本地下载上一条同成员回复，无重复派发');
 await viewport(1440);
 await page.selectOption('#project','demo');await fill('@Youkai 执行');
 assert.ok(await page.isHidden('#review'));assert.ok(await page.isHidden('#reviewBadge'));assert.ok(await page.isEnabled('#send'));
 await save('其他项目可执行');pass('异常项目仍能只读追问，拒绝写入，切换项目可执行且沿用账号确认');
 await fill('@Youkai 给两个方案');await page.click('#send');await done();
 assert.equal(sent.at(-1).readOnly,true);
 await fill('那就按第二种来');assert.match(await page.textContent('#modeLabel'),/直接写入/);
 await fill('怎么保存为md');assert.match(await page.textContent('#terms'),/只读/);
 await fill('你整理一下上面的内容，给个md文件的清单');assert.match(await page.textContent('#modeLabel'),/直接写入/);
 assert.ok(await page.isHidden('#downloadReply'));await save('识别交付文件');
 await fill('你操作一下，保存为md');await page.click('#send');await page.waitForSelector('.approval time');
 assert.equal(sent.at(-1).readOnly,false);assert.equal(sent.at(-1).slot,4);
 assert.ok(sent.at(-1).text.endsWith('你操作一下，保存为md'));assert.match(sent.at(-1).text,/可补充对照曲线/);
 await click('允许一次');await done();assert.equal(sent.length,11);
 pass('模拟 Youkai 从给方案转为按方案操作，保存为 MD 自动派发执行，复用上条内容');
 assert.ok(await page.isVisible('#projectTopics'));
 assert.equal(await page.locator('#projectTopics .delete-topic').count(),1);
 const newTopic=async()=>{
  const count=app.state().projects.find(p=>p.id==='demo').threads.length;
  await page.click('#newTopic');await click('确认开启');
  await page.waitForFunction(n=>document.querySelectorAll('#projectTopics .topic-link').length===Math.min(n,3)&&
   document.querySelector('#projectTopics [aria-current] span')?.textContent==='新话题'&&!document.querySelector('#feed article'),count+1);
 };
 await newTopic();
 const topics=page.locator('#projectTopics .topic-link');
 assert.equal(await topics.count(),2);
 await fill('@Youkai 暂存文字');await topics.last().click();
 assert.ok(await page.isHidden('#composer'));assert.match(await page.textContent('#topic'),/历史.*给两个方案/);
 assert.equal(await topics.last().getAttribute('aria-current'),'page');
 await topics.first().click();assert.equal(await page.inputValue('#message'),'@Youkai 暂存文字');
 for(const name of ['第二个话题，检查一下上次讨论的设计方案是否有遗漏','第三个话题']){
  await fill('@Fairy '+name);await page.click('#send');await done();await newTopic();
 }
 assert.equal(await topics.count(),3);await checkWidth();await save('话题列表-1440');
 const positions=()=>page.evaluate(()=>['#memberPane','#slots','.s1.slot','.s4.slot','#queue'].map(q=>document.querySelector(q).getBoundingClientRect().y));
 assert.equal(await page.textContent('#topicCount'),'4');
 for(const [w,h] of [[1440,960],[1366,768],[1280,720],[390,844],[360,580]]){
  await viewport(w,h);if(w<=740)await page.click('#leftToggle');
  await onScreen('#queue');await onScreen('#topicsToggle');
  const fixed=await positions();
  await page.click('#topicsToggle');assert.ok(await page.isHidden('#projectTopics'));
  assert.equal(await page.getAttribute('#topicsToggle','aria-expanded'),'false');
  assert.deepEqual(await positions(),fixed);
  if(w===1440||w===390)await save('折叠会话-'+w);
  await page.press('#topicsToggle','Space');assert.ok(await page.isVisible('#projectTopics'));
  await page.locator('#projectTopics').evaluate(n=>n.scrollTop=n.scrollHeight);
  assert.deepEqual(await positions(),fixed);
  await page.locator('#projectTopics').evaluate(n=>n.scrollTop=0);
  if(h>=720)assert.ok(await page.locator('#slots').evaluate(n=>n.scrollHeight<=n.clientHeight+1),'四个成员应全部可见 '+w);
  await save('固定工位-'+w);
  await page.locator('#slots .s4 .slot-model').scrollIntoViewIfNeeded();
  await onScreen('#slots .s4 .slot-model');await onScreen('#queue');
  await page.locator('#slots').evaluate(n=>n.scrollTop=0);
  if(w<=740)await page.click('#leftToggle');
 }
 await viewport(1440);await page.click('#topicsToggle');
 await page.reload();await ready();await page.waitForSelector('#topicsToggle');
 assert.ok(await page.isHidden('#projectTopics'));
 await page.selectOption('#project','src');assert.ok(await page.isHidden('#topicsToggle'));
 await page.selectOption('#project','demo');assert.ok(await page.isHidden('#projectTopics'));
 await page.click('#topicsToggle');assert.ok(await page.isVisible('#projectTopics'));
 pass('会话列表折叠、刷新和回切项目保留偏好，五种窗口尺寸下工位固定、队列可见');
 await page.click('#allTopics');await page.locator('#modal .hist').last().click();
 assert.match(await page.textContent('#projectTopics [aria-current]'),/给两个方案/);
 await click('返回当前话题');await viewport(390);await page.click('#leftToggle');
 await onScreen('#projectTopics');await checkWidth();await save('话题列表-390');await topics.nth(1).click();
 assert.ok(await page.isHidden('#left'));assert.ok(await page.isHidden('#composer'));
 await click('返回当前话题');await viewport(1440);
 await page.selectOption('#project','src');assert.ok(await page.isHidden('#projectTopics'));
 await page.selectOption('#project','demo');assert.equal(await topics.count(),3);
 const prev=await topics.nth(1).textContent();
 await page.fill('#message','会话切换保留草稿');
 await page.locator('#projectTopics .delete-topic').first().click();await click('取消');
 await page.locator('#projectTopics .delete-topic').first().click();await save('删除会话确认');await click('删除此会话');
 await page.waitForFunction(()=>document.querySelector('#topicCount').textContent==='3');
 assert.equal(await page.inputValue('#project'),'demo');assert.equal(await page.inputValue('#message'),'会话切换保留草稿');
 assert.notEqual(await topics.nth(1).textContent(),prev);
 await page.click('#history');await page.click('.topic-bin');await save('回收站');await click('恢复');
 await page.waitForFunction(()=>document.querySelector('#topicCount').textContent==='4');
 assert.equal(await topics.nth(1).textContent(),prev);
 assert.equal(await page.inputValue('#message'),'会话切换保留草稿');
 await fill('@Fairy 执行');await page.click('#send');await page.waitForSelector('.approval time');
 await page.locator('#projectTopics .delete-topic').first().click();await click('删除此会话');
 await page.waitForFunction(()=>document.querySelector('#modal .failure')?.textContent.includes('仍有任务'));
 await click('取消');await click('允许一次');await done();
 await fill('未发送的草稿');
 await page.locator('#projectTopics .delete-topic').first().click();await click('删除此会话');
 assert.match(await page.textContent('#modal .failure'),/未发送/);
 await click('取消');assert.equal(await page.inputValue('#message'),'未发送的草稿');
 await fill('');await page.locator('#projectTopics .delete-topic').first().click();await click('删除此会话');
 await page.waitForFunction(()=>document.querySelector('#projectTopics [aria-current] span')?.textContent==='新话题'&&!document.querySelector('#feed article'));
 assert.equal(await page.inputValue('#project'),'demo');
 assert.ok(await page.isVisible('#composer'));
 pass('项目移除独立入口、取消确认、会话删除与恢复，保留当前项目及草稿');
 pass('项目下方显示近期话题、全部入口及回看位置，跨项目隔离，切换保留草稿，手机抽屉正确关闭');
 pass('四枚本机头像已加载，模拟缺图时单工位回退 SVG，英文显示名和别名兼容');
 assert.deepEqual(network,[]);assert.deepEqual(violations,[]);assert.deepEqual(errors,[]);
 pass('模拟四人讨论、执行与只读追问，英文显示名与工位一致，审批倒计时、Diff、无跨域请求、无 CSP 或 JS 错误');
} catch(e){console.log('errors',errors,'toast',await page.textContent('#toast'),'calls',sent.length);await save('界面异常');throw e}
finally{await browser.close();web.close()}

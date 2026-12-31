import {avatar,loadPictures,seats,displayName,replyNames} from './avatars.js';
import {inferMode,parseDraft,draftKey,cleanDrafts,estimateContext,preservesOriginals} from './composer.js';
import {markdown} from './markdown.js';
const $=s=>document.querySelector(s);
const el=(tag,cls,text)=>{
 const n=document.createElement(tag);if(cls)n.className=cls;if(text!=null)n.textContent=text;return n;
};
const paths={
 panel:'M3 4h18v16H3zM10 4v16',help:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M9 9a3 3 0 1 1 4 3q-1 .6-1 2M12 17h.01',
 box:'M12 2 3 7v10l9 5 9-5V7zM3 7l9 5 9-5M12 12v10M8 5l9 5',down:'m6 9 6 6 6-6',right:'m9 6 6 6-6 6',
 queue:'M8 6h13M8 12h13M8 18h13M3 6h.1M3 12h.1M3 18h.1',
 chat:'M6 3h12q3 0 3 3v9q0 3-3 3H9l-5 3V6q0-3 2-3zM8 9h9M8 13h6',clock:'M3 5v5h5M3 10a9 9 0 1 1 2 8M12 7v6l3 2',
 data:'M4 4h16v16H4zM4 10h16M10 10v10M4 15h16',code:'m7 7-5 5 5 5M17 7l5 5-5 5M15 4 9 20',
 doc:'M5 3h9l5 5v13H5zM14 3v6h5M8 13h8M8 17h5',
 copy:'M8 8h12v13H8zM5 16H3V3h12v2',
 more:'M5 12h.01M12 12h.01M19 12h.01',
 send:'M12 20V4M5 11l7-7 7 7',shield:'M12 2 4 5v6q0 7 8 11 8-4 8-11V5zM9 12l2 2 4-4',
 reload:'M21 5v6h-6M21 11a9 9 0 1 0-2 7',
 trash:'M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7',
 eye:'M1 12Q12-4 23 12 12 28 1 12M15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0',
 close:'M6 6l12 12M6 18 18 6',folder:'M2 5h8l2 3h10v12H2z',
 gear:'M3 7h3m4 0h11M3 17h11m4 0h3M10 7a2 2 0 1 1-4 0 2 2 0 0 1 4 0M18 17a2 2 0 1 1-4 0 2 2 0 0 1 4 0',
 1:'M12 2l10 6-10 6L2 8zM3 13l9 5 9-5M3 17l9 5 9-5',
 2:'M12 2l9 16H3zM7 12h10l-5 9z',3:'M12 2l3 7 7 3-7 3-3 7-3-7-7-3 7-3z',
 4:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z'
};
function icon(name,cls){
 const i=el('i',cls),svg=document.createElementNS('http://www.w3.org/2000/svg','svg'),path=document.createElementNS(svg.namespaceURI,'path');
 svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('class','icon');svg.setAttribute('aria-hidden','true');
 path.setAttribute('d',paths[name]);svg.append(path);i.append(svg);return i;
}
document.querySelectorAll('[data-icon]').forEach(i=>i.prepend(icon(i.dataset.icon)));
function setTheme(light){
 document.documentElement.dataset.theme=light?'light':'hdd';
 $('#theme').title=light?'切换 H.D.D. 暗色主题':'切换浅色主题';
 $('#theme').setAttribute('aria-label',$('#theme').title);
}
setTheme(localStorage.getItem('ws.theme')==='light');
$('#theme').onclick=()=>{
 setTheme(document.documentElement.dataset.theme==='hdd');
 localStorage.setItem('ws.theme',document.documentElement.dataset.theme);
};
const token=location.hash.slice(1)||sessionStorage.getItem('ws');
if(token)sessionStorage.setItem('ws',token);
const requestedProject=new URLSearchParams(location.search).get('project')||localStorage.getItem('lastProject');
history.replaceState(null,'',location.pathname);
const view=crypto.randomUUID();
const headers={authorization:'Bearer '+token,'x-ws-view':view};
let state,project=null,selected='',timer,stream=true,busy=false;
const closedFolders=new Set();
const labels={waiting:'待交接',queued:'排队中',running:'执行中',review:'待核对',done:'已完成',cancelled:'已中止',failed:'失败'};
function toast(text){
 const t=$('#toast');t.textContent=text;t.hidden=false;clearTimeout(timer);timer=setTimeout(()=>t.hidden=true,4500);
}
async function api(path,data){
 const res=await fetch('/api/'+path,data?{method:'POST',headers:{...headers,'content-type':'application/json'},body:JSON.stringify(data)}:{headers});
 const result=await res.json();if(!res.ok)throw Error(result.error);return result;
}
function button(name,fn,cls){
 const b=el('button',cls,name);b.type='button';b.onclick=fn;return b;
}
const dialog=$('dialog'),modal=$('#modal');
function show(title,...nodes){dialog.classList.remove('wide');$('#title').textContent=title;modal.replaceChildren(...nodes);dialog.showModal()}
$('#close').onclick=()=>dialog.close();
const desktopLeft=()=>!matchMedia('(max-width:740px)').matches;
$('#leftToggle').onclick=()=>{
 document.body.classList.remove('show-right');
 document.body.classList.toggle(desktopLeft()?'hide-left':'show-left');
 fitLayout();
};
$('#rightToggle').onclick=()=>{
 document.body.classList.remove('show-left');
 document.body.classList.toggle(matchMedia('(max-width:1070px)').matches?'show-right':'hide-right');
 fitLayout();
};
// 只保存用户拖出的尺寸。窗口缩小或切换抽屉时，临时限幅不覆盖个人偏好。
const splits=[...document.querySelectorAll('.split')].map(handle=>{
 const id=handle.getAttribute('aria-controls'),pane=$('#'+id);
 const vertical=handle.classList.contains('vertical'),key='layout.v1.'+id;
 return {handle,id,pane,key,vertical,dimension:vertical?'width':'height',
  sign:id==='right'||id==='message'?-1:1,preferred:Number(localStorage.getItem(key))||null};
});
function growInput(){
 const field=$('#message');
 if(splits.find(s=>s.id==='message').preferred||!field.clientWidth)return;
 const scroll=field.scrollTop;
 field.style.height='48px';
 field.style.height=Math.max(48,Math.min(field.scrollHeight,220,innerHeight*.45))+'px';
 field.scrollTop=scroll;
}
function fitLayout(){
 const w=$('main').clientWidth,h=$('main').clientHeight;
 const rightVisible=w>1070&&!document.body.classList.contains('hide-right');
 for(const s of splits){
  const {handle,pane,id,dimension,preferred}=s;
  const [min,max]={
   left:[200,Math.min(420,w-360-(rightVisible?220:0))],
   right:[220,Math.min(560,w-360-$('#left').offsetWidth)],
   tree:[90,h-55-110],
   message:[48,Math.floor(innerHeight*.45)]
  }[id];
  s.min=min;s.max=Math.max(min,max);
  if(id==='left'&&w<=740||id==='right'&&!rightVisible)pane.style.width='';
  else if(preferred||s.vertical){
   const fallback=id==='left'?Math.min(292,Math.max(236,w*.2)):Math.min(358,Math.max(262,w*.23));
   pane.style[dimension]=Math.max(min,Math.min(s.max,preferred||fallback))+'px';
  }else if(id==='message')growInput();
  else pane.style[dimension]='';
  handle.setAttribute('aria-valuemin',min);
  handle.setAttribute('aria-valuemax',s.max);
  handle.setAttribute('aria-valuenow',Math.round(pane.getBoundingClientRect()[dimension]));
 }
}
for(const s of splits){
 const {handle,pane,dimension,sign,vertical,key}=s;
 const size=()=>pane.getBoundingClientRect()[dimension];
 const position=e=>vertical?e.clientX:e.clientY;
 function adjust(n){
  s.preferred=n===null?null:Math.round(Math.max(s.min,Math.min(s.max,n)));
  fitLayout();
 }
 function save(){
  if(s.preferred===null)localStorage.removeItem(key);
  else localStorage.setItem(key,String(s.preferred));
 }
 let drag;
 handle.title=handle.getAttribute('aria-label')+' · 拖动或用方向键调整，双击恢复默认';
 handle.onpointerdown=e=>{
  if(e.button!==0||drag)return;
  handle.setPointerCapture(e.pointerId);
  drag={id:e.pointerId,start:position(e),size:size()};
  handle.classList.add('dragging');
 };
 handle.onpointermove=e=>{
  if(drag?.id===e.pointerId)adjust(drag.size+sign*(position(e)-drag.start));
 };
 handle.onlostpointercapture=e=>{
  if(drag?.id!==e.pointerId)return;
  drag=null;handle.classList.remove('dragging');save();
 };
 handle.ondblclick=()=>{adjust(null);save()};
 handle.onkeydown=e=>{
  const step=(vertical?{ArrowLeft:-1,ArrowRight:1}:{ArrowUp:-1,ArrowDown:1})[e.key];
  if(!step&&e.key!=='Home')return;
  e.preventDefault();adjust(step?size()+sign*step*12:null);save();
 };
}
window.addEventListener('resize',fitLayout);
fitLayout();
new ResizeObserver(growInput).observe($('#center'));
const activeProject=()=>state?.projects.find(p=>p.id===project);
const personal=()=>activeProject()?.testOnly===false;
const privacy='任务、读取内容、工具结果和交接记录可能发送给所选工位的服务方。请勿放入密钥、隐私数据或未经授权外发的文件。';
$('#info').onclick=()=>show('使用说明',el('p','',personal()?privacy:'当前是临时测试项目，仅使用模拟文件。'),el('p','',activeProject()?.dir),
 el('p','','先点名，后续追问沿用这组成员。平时只读，明确说「执行」「按这个改」或「帮我运行脚本」才会动手。只授权本条，下一条重新判断。发送前可看输入框上方的执行提示。'),
 el('p','','只想讨论时可以写「只读讨论」。多人讨论可调整轮数和每轮暂停，支持联网的工位执行时可调整联网设置。'),
 el('p','','草稿仅保存在当前浏览器，截图保存在本机。每条最多 4 张，每张不超过 8 MB。草稿和未发送的附件会定期清理。'),
 el('p','','讨论在只读副本中进行。原生执行直接修改工程，敏感请求在发起窗口审批，掉线或超时拒绝。部分操作会由客户端自行允许。'),el('p','','执行前保存基线。隐藏项、依赖、超过 50 MiB 的文件及外部操作不纳入回滚。按量成员发送即计费，Harness 的内部请求数由客户端决定。'));
const slotById=id=>state.slots.find(s=>s.id===id);
$('#emptyOpen').onclick=()=>$('#openProject').click();
$('#emptyCreate').onclick=()=>$('#createProject').click();
$('#openProject').onclick=()=>{
 if(!state)return;
 const dir=el('input','project-name'),error=el('p','failure');
 dir.placeholder='粘贴本机项目目录的完整路径';dir.setAttribute('aria-label','已有项目目录');
 const open=button('打开项目',async()=>{
  open.disabled=true;
  try{
   const result=await api('project-open',{dir:dir.value.trim().replace(/^"|"$/g,''),confirmed:true});
   dialog.close();await refresh();await changeProject(result.id);
  }catch(e){error.textContent=e.message;open.disabled=false}
 },'primary');
 const browse=button('浏览文件夹…',async()=>{
  browse.disabled=true;error.textContent='';
  try{const result=await api('project-browse',{});if(result.dir)dir.value=result.dir}
  catch(e){error.textContent=e.message}finally{browse.disabled=false}
 });
 show('打开已有目录',dir,browse,el('p','','仅登记目录，打开时不会调用成员。原生执行将直接修改此目录。请勿选择含有密钥或不可外发数据的工程。'),error,open);
 dir.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)open.click()};dir.focus();
};
$('#manageProject').onclick=()=>{
 const p=activeProject();
 if(!p||!personal())return;
 const remove=button('删除项目',()=>{
  const error=el('p','failure');
  show('从工作站删除项目「'+p.name+'」？',el('p','',p.dir),
   el('p','','整个项目和它的所有会话都会从工作站列表消失。磁盘文件和历史记录保留，可通过“打开已有目录”恢复。'),
   error,button('取消',()=>dialog.close()),button('确认移除整个项目',async()=>{
    try{await api('project-remove',{project:p.id,confirmed:true});dialog.close();await refresh();toast('已移除项目，文件仍保留在原目录')}
    catch(e){error.textContent=e.message}
   },'danger'));
 },'danger');
 show('管理项目 · '+p.name,el('p','',p.dir),el('p','','只想删除一条会话？请在会话标题右侧点击垃圾桶。'),remove);
};
$('#createProject').onclick=()=>{
 if(!state?.library)return toast('等待工作站连接');
 const name=el('input','project-name');name.maxLength=40;name.placeholder='输入项目名，例如 流量分析';
 const location=el('pre','',state.library),error=el('p','failure');
 name.oninput=()=>location.textContent=state.library+'\\'+name.value;
 const create=button('创建空项目',async()=>{
  create.disabled=true;
  try{
   const p=await api('createProject',{name:name.value,confirmed:true});
   dialog.close();await refresh();await changeProject(p.id);$('#scope').click();
  }catch(e){error.textContent=e.message;create.disabled=false}
 },'primary');
 show('新建个人项目',el('p','','创建独立的本地目录，不会导入已有文件。'),name,location,
  el('p','','原始输入放入 raw_data，脚本放入 src，文档放入 docs。原生工位使用本机工具，直接修改项目。'),
  el('p','',privacy),error,create);
 name.focus();
};
const sizeLabel=n=>n==null?'未统计':n<1024?n+' B':n<1048576?(n/1024).toFixed(1)+' KiB':(n/1048576).toFixed(1)+' MiB';
async function showStorage(){
 try{
  const {rows,bytes}=await api('storage',{});
  show('快照管理',el('b','','已统计 '+sizeLabel(bytes)+' · '+rows.length+' 次执行'),
   el('p','','统计备份、候选和工作副本。仅无变更或全部回滚且存储校验一致的记录可清理。历史对话和操作日志保留。'),
   ...rows.reverse().map(r=>{
    const row=el('div','storage-row'),title=stamp(r.at)+' · '+account(r.account).engine+' · '+r.id.slice(0,8);
    row.append(el('div','',title),el('span','grow'),el('span','',sizeLabel(r.bytes)));
    if(!r.eligible)row.append(el('small','','保留'));
    else row.append(button('清理',()=>show('清理本次快照',el('p','',title),el('p','','将永久移除该次执行的备份与临时副本，保留项目文件和日志。'),
      button('确认清理',async()=>{
       try{await api('prune',{executionId:r.id,confirmed:true});await refresh();await showStorage()}
       catch(e){show('清理未完成',el('p','failure',e.message))}
      },'primary'),button('返回',showStorage))));
    return row;
   }));
 }catch(e){toast(e.message)}
}
$('#storage').onclick=showStorage;
const account=id=>state.accounts.find(x=>x.id===id);
function options(select,items,value){
 select.replaceChildren(...items.map(([id,name])=>new Option(name,id)));select.value=String(value);
}
const selectedRun=new Map();
function windowName(w){
 const n=w.windowDurationMins;
 return n%1440===0?n/1440+' 天':n%60===0?n/60+' 小时':n+' 分钟';
}
const remaining=w=>Math.round(Math.max(0,Math.min(100,100-w.usedPercent))*10)/10;
const modelLabel=(id,m)=>['dsapi','dsh'].includes(id)&&m==='deepseek-flash'?'DeepSeek V4.1 Flash':account(id).google?.labels?.[m]||m;
const googleGroup=(a,model)=>a.google?.groups?.[a.google.modelGroups?.[model]];
const googleReady=(a=account('agy'))=>!!a?.identity&&!a.stale&&a.identity===a.overageOffFor;
function openGoogleSettings(){
 if(dialog.open)dialog.close();
 showAccounts();
 $('#googleConsent').scrollIntoView({block:'center'});
 $('#googleConsent input').focus({preventScroll:true});
}
$('#googleSetup').onclick=openGoogleSettings;
function googleCard(card,a){
 const g=a.google;
 card.append(el('p','',state.dispatchBlocks?.agy||'原生执行使用 Google Pro 和当前模型的工具。按模型组共享额度。'));
 if(a.identity)card.append(el('small','',a.identity+(a.stale?' · 上次验证':' · 已验证')));
 const label=el('label'),check=el('input'),note=el('small');
 label.id='googleConsent';check.type='checkbox';check.autocomplete='off';
 check.checked=!!a.identity&&a.overageOffFor===a.identity;
 check.disabled=!a.identity||a.stale&&!check.checked;
 label.append(check,document.createTextNode('我已在 Google 关闭超额使用 AI 点数'));
 note.textContent='本机记住此账号的确认，所有项目共用。工作站无法读取或更改 Google 的开关。若在 Google 重新开启，请在此取消确认。';
 check.onchange=async()=>{
  check.disabled=true;
  try{
   await api('google-consent',{identity:a.identity,confirmed:check.checked});
   note.textContent=check.checked?'已保存到本机，切换 Google 账号后需要重新确认。':'已撤销确认，后续 Google 任务将暂停派发。';
  }catch(e){note.textContent=e.message}
  await refresh();
  const current=account('agy');
  check.checked=!!current.identity&&current.overageOffFor===current.identity;
  check.disabled=current.identity!==a.identity||!current.identity||current.stale&&!check.checked;
 };
 card.append(label,note);
 const members=state.slots.filter(s=>s.account===a.id&&s.googleId===a.identity).map(s=>displayName(s.id));
 card.append(el('p','',members.length?members.join('、')+' · 同一账号按模型组共享额度':'未绑定工位'));
 if(a.quotaError)card.append(el('p','failure',a.quotaError+(g?'。下方为上次成功记录，仅供参考，派发前会重新查询。':'')));
 if(a.lastError)card.append(el('p','failure',a.lastError));
 if(!g||a.stale)card.append(el('p','','请刷新模型与额度。需要重新登录时，打开工作站目录中的「登录 Google 工作站.cmd」。'));
 if(g){
  for(const [key,name] of [['gemini','Gemini'],['3p','Claude / GPT']]){
   const rate=g.groups[key];card.append(el('b','',name+' · 共享额度'));
   if(!rate?.primary||!rate.secondary){card.append(el('p','','暂不可用，已暂停该组发送'));continue}
   for(const w of [rate.primary,rate.secondary]){
    const bar=el('progress');bar.max=100;bar.value=remaining(w);bar.classList.toggle('low',w.usedPercent>=85);
    card.append(el('div','',(w.windowDurationMins===300?'5 小时':'每周')+'剩余 '+remaining(w)+'%　'+(w.resetsAt?stamp(w.resetsAt*1000)+' 重置':'重置时间未知')),bar);
   }
  }
  card.append(el('small','',(a.stale||a.quotaError?'上次成功记录 · ':'查询于 ')+stamp(g.updatedAt)));
 }
 card.append(el('p','','与同一 Google 账号的其他客户端共享。'));
 const list=el('details');list.append(el('summary','',a.models.length+' 个已识别模型'),el('pre','',a.models.map(id=>g?.labels[id]||id).join('\n')));
 card.append(list);return card;
}
const windowsOf=a=>[a.rate?.primary,a.rate?.secondary].filter(Boolean);
function appendUsage(card,a){
 const u=state.usageToday?.[a.id];if(!u)return;
 const words=u.tokens==null?(u.attempts?'未报告用量':'今天暂无记录'):u.tokens.toLocaleString('zh-CN')+(u.reported<u.attempts?' · 部分执行未报告':'');
 const p=el('div','today-usage');
 p.append(el('b','','本站今日 Token　'+words));
 if(u.context)p.append(el('small','',(a.id==='plus'?'末次用量 / 模型窗口':'最近会话上下文')+'　'+u.context.used.toLocaleString('zh-CN')+' / '+u.context.size.toLocaleString('zh-CN')));
 if(a.id==='dsh')p.append(el('small','','按本机 Harness 通道统计，计费账号未核验。'));
 card.append(p);
}
function showAccounts(){
 const cards=state.accounts.map(a=>{
  const card=el('section','account-card');
  const head=el('div','line');
  const reload=button(state.refreshing===a.id?'刷新中…':'刷新模型'+(a.paid?'':'与额度'),async()=>{
   reload.disabled=true;reload.textContent='刷新中…';
   try{await api('refresh',{account:a.id})}catch(e){toast(e.message)}
   await refresh();if(dialog.open&&$('#title').textContent==='账号与额度')showAccounts();
  },'reload-account');
  reload.disabled=!!state.refreshing;
  head.append(el('b','',a.name),el('span','grow'),reload);
  card.append(head);appendUsage(card,a);
  if(a.id==='agy')return googleCard(card,a);
  card.append(el('p','',a.id==='plus'?'Plus 订阅 · 原生执行支持本机终端和工具':a.id==='dsapi'?'官方 API · deepseek-flash 对应 DeepSeek V4.1 Flash（1214）。按消息授权，受控工具，非思考模式。':a.id==='sub2api'?'第三方 Responses API · 独立计费，不使用 Plus 额度。':'Harness · 本机官方 API，按量计费'));
  const members=state.slots.filter(s=>s.account===a.id).map(s=>displayName(s.id));
  card.append(el('small','',members.join('、')||'未绑定工位'));
  if(['dsapi','sub2api'].includes(a.id)&&a.identity)card.append(el('small','',a.identity+(a.stale?' · 上次验证':' · 已验证')));
  if(a.paid)card.append(el('p','','按量计费，点击按量发送或按 Enter 即授权本条消息。官方余额暂不可用。'));
  if(['plus','sub2api'].includes(a.id)&&state.runtimeIssue)card.append(el('p','failure',state.runtimeIssue));
  if(a.lastError)card.append(el('p','failure','刷新失败，保留上次记录。'+a.lastError));
  if(!a.paid&&!a.rate)card.append(el('p','','额度暂不可用，请刷新。'));
  if(a.rate){
   for(const w of windowsOf(a)){
    const bar=el('progress');bar.max=100;bar.value=remaining(w);bar.classList.toggle('low',w.usedPercent>=85);
    const reset=w.resetsAt?stamp(w.resetsAt*1000)+' 重置':'重置时间未知';
    card.append(el('div','',windowName(w)+'剩余 '+remaining(w)+'%　'+reset),bar);
   }
   card.append(el('small','',(a.stale?'上次成功记录 · ':'额度更新于 ')+stamp(a.rate.updatedAt)));
  }
  const list=el('details');list.append(el('summary','',a.models.length+' 个模型 · '+(a.updatedAt?stamp(a.updatedAt)+' 更新':'默认列表')),el('pre','',a.models.join('\n')));
  card.append(list);return card;
 });
 show('账号与额度',...cards,el('small','','刷新只查询客户端信息，不发送模型任务。按本机日期和执行开始时间统计，每次执行仅计一次官方累计值。绑定同一账号的工位共享额度，上下文占用不计入 Token 总数。'));
}
$('#accounts').onclick=showAccounts;
const levelNames={off:'关',low:'低',medium:'中',high:'高',max:'最高',xhigh:'超高'};
const envNames={standard:'轻量 · Python 3.9',science:'科研 · Python 3.12'};
const pendingBinds=new Set();
function settings(s){
 if(!s)return '';
 if(s.native||s.direct)return (s.readOnly?' · 只读':' · 原生')+(s.effort?' · 推理'+levelNames[s.sentEffort||s.effort]:'');
 if(s.account==='dsh'||!s.environment&&s.effort)return ' · 推理'+(levelNames[s.sentEffort||s.effort]||'随 Harness');
 if(!s.effort)return '';
 return ' · 推理'+levelNames[s.sentEffort||s.effort]+' · '+(s.environment==='science'?'科研':'轻量');
}
function effortChoicesFor(acc,model){
 if(['plus','sub2api'].includes(acc.id))return acc.efforts?.[model]||['low','medium','high'];
 if(acc.id==='dsh')return acc.reasoning?.choices||[];
 if(acc.id==='agy')return state.googleThought?.[model]?.choices||[];
 return [];
}
function slotPayload(s,patch={}){
 const acc=account(patch.account??s.account);
 const model=patch.model??s.model;
 const native=patch.native!==undefined?patch.native:!!s.native;
 const payload={
  slot:s.id,account:acc.id,model,native,
  googleId:acc.id==='agy'?acc.identity:undefined,
  analysisOnly:!native&&acc.id==='agy'&&!!s.analysisOnly,
  managed:acc.id==='agy'&&(native||!!s.managed),
  providerId:['dsapi','sub2api'].includes(acc.id)?acc.identity:undefined
 };
 if(['plus','sub2api'].includes(acc.id)){
  const choices=effortChoicesFor(acc,model);
  const wanted=patch.effort!==undefined?patch.effort:(s.effort||'medium');
  payload.effort=choices.includes(wanted)?wanted:choices.includes('medium')?'medium':choices[0];
  payload.environment=patch.environment??s.environment??'standard';
  if(acc.id==='plus'&&native)payload.search=patch.search!==undefined?!!patch.search:!!s.search;
 }else if(acc.id==='dsh'||acc.id==='agy'){
  const wanted=patch.effort!==undefined?patch.effort:s.effort;
  if(wanted&&(acc.id!=='agy'||effortChoicesFor(acc,model).includes(wanted)))payload.effort=wanted;
 }
 return payload;
}
async function quickBind(s,patch,label){
 if(pendingBinds.has(s.id))return;
 const latest=slotById(s.id);
 if(latest.account!==s.account||latest.model!==s.model){renderSlots();return toast('工位已更新，请重新选择')}
 const payload=slotPayload(latest,patch);
 if(s.account==='agy'&&latest.effort&&patch.model&&!payload.effort)label+=' · 思考深度已回到默认';
 pendingBinds.add(s.id);
 renderSlots();sendState();
 try{
  await api('bind',payload);
  await refresh();
  toast(displayName(s.id)+' 已更新：'+label);
 }catch(e){
  toast(e.message);
  await refresh();
 }finally{pendingBinds.delete(s.id);renderSlots();sendState()}
}
function bind(s){
 const a=el('select'),m=el('select');
 options(a,state.accounts.map(x=>[x.id,x.name+(x.paid?'（按量计费）':'（订阅）')]),s.account);
 for(const option of a.options)if(state.dispatchBlocks?.[option.value]){option.disabled=true;option.textContent+=' · 暂停派发'}
 const native=el('label','consent'),direct=el('input');
 direct.type='checkbox';direct.checked=!!s.native;native.append(direct,document.createTextNode('原生执行 · 直接修改工程，执行前保存基线'));
 const note=el('p'),googleMode=el('select');googleMode.setAttribute('aria-label','Google 执行方式');
 options(googleMode,[['managed','受控工具 · 副本和隔离脚本'],['text','纯文本 · 仅模拟单发']],s.analysisOnly?'text':'managed');
 function models(){
  const acc=account(a.value),list=acc.models;
  native.hidden=acc.id==='dsapi';
  if(native.hidden)direct.checked=false;
  googleMode.hidden=acc.id!=='agy'||direct.checked;note.hidden=!['agy','sub2api','dsapi'].includes(acc.id);
  note.textContent=state.dispatchBlocks?.[a.value]||(!list.length||acc.stale?'请先在账号与额度中刷新模型。':acc.id==='agy'?'使用 Pro 套餐，发送前请关闭超额点数。':'按量计费。输入框显示当次上限，发送即授权。');
  const current=list.includes(m.value)?m.value:list.includes(s.model)?s.model:list[0];
  options(m,list.map(x=>[x,(acc.id==='dsapi'?modelLabel(acc.id,x)+' · '+x:acc.google?.labels?.[x]||x)+(state.verified?.[acc.id]===x?' · 已验收':'')]),current);
  if(acc.id==='agy')for(const opt of m.options)opt.disabled=acc.stale||!googleGroup(acc,opt.value);
 }
 const harness=el('section','advanced'),dsh=el('select');
 dsh.setAttribute('aria-label','Harness 推理强度');
 harness.append(el('div','','Harness 推理强度'),dsh,el('small','','每次新建会话，不接续桌面聊天。Harness 内部请求按实际用量结算。'));
 const googleThought=el('section','advanced'),agyLevel=el('select');
 agyLevel.setAttribute('aria-label','Google 思考深度');
 googleThought.append(el('div','','思考深度'),agyLevel,el('small','','对应 Antigravity 原生思考深度，默认跟随客户端配置。'));
 const advanced=el('section','advanced'),level=el('select'),environment=el('select');
 level.setAttribute('aria-label','推理强度');environment.setAttribute('aria-label','Python 环境');
 options(environment,Object.entries(envNames),s.environment||'standard');
 const searchPref=el('label','search-pref'),searchBox=el('input');
 searchBox.type='checkbox';searchBox.checked=!!s.search;searchPref.append(searchBox,document.createTextNode('原生执行默认开启联网搜索'));
 advanced.append(el('div','','推理强度'),level,el('div','','Python 环境'),environment,
  el('small','','科研环境包含 NumPy、SciPy、Matplotlib、Pandas、SymPy 和 python-docx。两种环境均限制联网，脚本只可写 outputs/。'),searchPref);
 function capabilities(){
  advanced.hidden=!['plus','sub2api'].includes(a.value);
  for(const node of [...advanced.children].slice(2,5))node.hidden=direct.checked;
  searchPref.hidden=!(a.value==='plus'&&direct.checked);
  harness.hidden=a.value!=='dsh';
  googleThought.hidden=a.value!=='agy';
  const h=account('dsh').reasoning;
  options(dsh,[['',h?'跟随 Harness（当前'+(levelNames[h.current]||'未知')+'）':'跟随 Harness · 刷新模型后可选'],...(h?.choices||[]).map(k=>[k,levelNames[k]])],s.account==='dsh'?s.effort||'':'');
  if(a.value==='agy'){
   const g=state.googleThought?.[m.value],gChoices=g?.choices||[];
   const wanted=agyLevel.options.length?agyLevel.value:s.account==='agy'?s.effort||'':'';
   const fallback=wanted&&!gChoices.includes(wanted);
   options(agyLevel,[['',g?.current?'跟随默认（当前'+levelNames[g.current]+'）':'跟随默认'],...gChoices.map(k=>[k,levelNames[k]])],fallback?'':wanted);
   googleThought.querySelector('small').textContent=fallback?'该模型不支持原档位，已切换为跟随默认。':'对应 Antigravity 原生思考深度，默认跟随客户端配置。';
  }
  const choices=account(a.value).efforts?.[m.value]||['low','medium','high'];
  const desired=level.value||s.effort||'medium';
  options(level,choices.map(k=>[k,levelNames[k]]),choices.includes(desired)?desired:choices.includes('medium')?'medium':choices[0]);
 }
 direct.onchange=()=>{models();capabilities()};
 a.onchange=()=>{direct.checked=a.value!=='dsapi';models();capabilities()};m.onchange=capabilities;models();capabilities();
 show(displayName(s.id)+' · 工位设置',el('div','','账号'),a,el('div','','模型'),m,native,googleMode,note,advanced,harness,googleThought,el('p','','仅影响后续新任务，已入队任务和重试沿用原配置。'),
 button('保存设置',async()=>{try{await api('bind',{slot:s.id,account:a.value,model:m.value,native:direct.checked,googleId:a.value==='agy'?account(a.value).identity:undefined,analysisOnly:!direct.checked&&a.value==='agy'&&googleMode.value==='text',managed:a.value==='agy'&&googleMode.value==='managed',providerId:['dsapi','sub2api'].includes(a.value)?account(a.value).identity:undefined,...(['plus','sub2api'].includes(a.value)?{effort:level.value,environment:environment.value,...(a.value==='plus'&&direct.checked?{search:searchBox.checked}:{})}:a.value==='dsh'?{effort:dsh.value||undefined}:a.value==='agy'?{effort:agyLevel.value||undefined}:{})});dialog.close();await refresh();toast('工位设置已更新')}catch(e){show('无法保存',el('p','',e.message))}},'primary'));
}
function picked(list){
 return el('pre','',list.map(f=>displayName(f.slot)+'　'+f.name+'　'+(f.hash?.slice(0,12)||'删除')).join('\n'));
}
function teamHeader(g){
 const box=el('section','team-heading');
 box.append(el('b','',g.title),el('div','',g.goal),el('small',g.blocked?'failure':'',g.message));
 if(g.next&&!state.paused&&!state.writeHolds?.[project]){
  const s=state.steps.find(x=>x.id===g.next);
  const label=s.review?'确认汇审':'继续接力';
  box.append(button(label,()=>show(label+' · '+displayName(s.slot),el('p','',s.text),
   el('p','','将使用以下已合入的版本。其他候选保留在相应执行记录中。'),
   ...(g.conflicts.length?[el('p','failure','同名产物已选择其中一份，请核对 '+g.conflicts.join('、'))]:[]),picked(g.selected),
   ...(personal()?[el('p','',privacy)]:[]),button('确认并排队',async()=>{
    try{await api('advance',{id:s.id,selected:g.selected,confirmed:true,personalConfirmed:personal()});dialog.close();await refresh()}
    catch(e){show('无法继续',el('p','failure',e.message))}
   },'primary')),'retry'));
 }
 return box;
}

let slotRenderPending=false;
$('#slots').addEventListener('focusout',()=>{
 if(!slotRenderPending)return;
 setTimeout(()=>{if(slotRenderPending&&state)renderSlots()},0);
});
function renderSlots(){
 if(document.activeElement?.matches('#slots .slot-controls select')){slotRenderPending=true;return}
 slotRenderPending=false;
 $('#slots').replaceChildren(...state.slots.map(s=>{
  const task=state.steps.find(x=>x.slot===s.id&&['running','queued'].includes(x.status))||
   state.steps.find(x=>x.slot===s.id&&x.project===project&&x.status==='review');
  const box=el('div','slot s'+s.id);box.dataset.status=task?.status||'idle';
  const select=button('',()=>choose(s.id),'choose'),ident=el('span','identity');
  ident.append(el('b','',seats[s.id].name),el('span','status '+(task?.status||''),task?labels[task.status]:'空闲'));
  const acc=account(s.account);
  if(!acc.models.includes(s.model))ident.append(el('small','failure','模型不可用，请重新选择'));
  if(acc.paid)ident.append(el('small','paid-note',(acc.id==='dsh'?'Harness':acc.id==='dsapi'?'官方 API':'Codex · Sub2API')+' · 按量计费'));
  else{
   const shared=state.slots.filter(x=>x.account===s.account).length>1;
   const google=acc.id==='agy',rate=googleGroup(acc,s.model);
   const w=google?rate?.primary:windowsOf(acc)[0];
   const usageHint=!google&&state.runtimeIssue?'运行时缺失':w?(acc.stale||acc.quotaError||w.resetsAt*1000<Date.now()?'上次 ':'')+windowName(w)+'余 '+remaining(w)+'%':'额度待刷新';
   ident.append(el('small','slot-usage',(google?s.managed?'Google Pro':'Pro · 文本':'Codex Plus')+' · '+usageHint+(shared?' · 共享':'')));
   if(w){const progress=el('progress');progress.max=100;progress.value=remaining(w);progress.classList.toggle('low',w.usedPercent>=85);ident.append(progress)}
  }
  if(!state.access[s.id].personal)ident.append(el('small','failure','仅模拟项目'));
  if(!s.native)ident.append(el('small','slot-usage',s.analysisOnly?'纯文本分析':'受控副本'));
  select.title=(s.native?'原生执行 · 直接写入':s.analysisOnly?'纯文本分析':'受控副本')+' · '+state.access[s.id].tier+' 档 · '+acc.name+' · '+s.model+(acc.rate?' · '+stamp(acc.rate.updatedAt)+' 更新':'');select.append(avatar(s.id),ident);
  const gear=button('',()=>bind(s),'gear');gear.append(icon('gear'));gear.title=displayName(s.id)+' 设置';gear.setAttribute('aria-label',gear.title);
  gear.disabled=pendingBinds.has(s.id);
  const controls=el('div','slot-controls');
  const modelSel=el('select','slot-model');
  modelSel.setAttribute('aria-label',displayName(s.id)+' 模型');
  modelSel.title='切换 '+displayName(s.id)+' 模型';
  const list=acc.models.length?acc.models:[s.model];
  const entries=list.map(x=>[x,modelLabel(acc.id,x)]);
  if(!list.includes(s.model))entries.unshift([s.model,modelLabel(acc.id,s.model)+'（不可用）']);
  options(modelSel,entries,s.model);
  if(acc.id==='agy')for(const opt of modelSel.options)opt.disabled=acc.stale||!googleGroup(acc,opt.value);
  modelSel.disabled=pendingBinds.has(s.id)||!!state.dispatchBlocks?.[acc.id]||acc.stale&&acc.id!=='plus'&&acc.id!=='dsh';
  modelSel.onchange=()=>{
   const nextModel=modelSel.value;
   modelSel.blur();
   quickBind(s,{model:nextModel},modelLabel(acc.id,nextModel));
  };
  controls.append(modelSel);
  const eChoices=effortChoicesFor(acc,s.model);
  if(eChoices.length){
   const effSel=el('select','slot-effort');
   effSel.setAttribute('aria-label',displayName(s.id)+' 推理强度');
   effSel.title=acc.id==='agy'?'切换思考深度':'切换推理强度';
   const prefix=acc.id==='agy'?'思考':'推理';
   const opts=['dsh','agy'].includes(acc.id)?[['',prefix+'默认'],...eChoices.map(k=>[k,prefix+levelNames[k]])]:eChoices.map(k=>[k,prefix+levelNames[k]]);
   options(effSel,opts,s.effort||(['dsh','agy'].includes(acc.id)?'':'medium'));
   effSel.disabled=modelSel.disabled;
   effSel.onchange=()=>{
    const val=effSel.value||null;
    effSel.blur();
    quickBind(s,{effort:val},val?prefix+levelNames[val]:prefix+'默认');
   };
   controls.append(effSel);
  }
  if(acc.id==='plus'&&s.native){
   const webBtn=button('联网',()=>{
    const search=!slotById(s.id).search;
    quickBind(s,{search},search?'开启默认联网':'关闭默认联网');
   },'slot-search');
   webBtn.disabled=pendingBinds.has(s.id);
   webBtn.setAttribute('aria-pressed',String(!!s.search));
   webBtn.title=s.search?'已默认开启联网搜索，点击关闭':'点击默认开启联网搜索';
   controls.append(webBtn);
  }
  box.append(select,gear,controls);return box;
 }));

 const count=state.steps.filter(s=>['queued','running','waiting'].includes(s.status)).length;
 $('#queue').classList.toggle('active',!!count&&!state.paused);
 const reviews=state.steps.filter(s=>s.status==='review');
 $('#qcount').textContent=state.paused?'已暂停':reviews.length?reviews.length+' 项待核对':count?count+' 项':'空闲';
 const held=state.writeHolds?.[project]||[];
 const local=reviews.filter(s=>held.includes(s.id)),badge=$('#reviewBadge'),banner=$('#review');
 badge.hidden=state.paused||!local.length;
 badge.title='可继续只读讨论，点击查看写入受限原因';
 badge.onclick=()=>show('本项目写入待核对',el('p','','仍可只读讨论，核对完成前暂停写入。'),
  ...local.flatMap(s=>{
   const ex=state.executions[s.executionIds?.at(-1)];
   return [el('b','',displayName(s.slot)+' · '+stamp(s.created)),el('p','failure',s.error||'任务待核对'),
    ...(ex?.direct&&ex.scanPending?[el('p','','只读副本会跳过待核对任务新建的输出目录。')]:[]),
    button('查看任务',()=>focusStep(s),'primary')];
  }));
 banner.hidden=!state.paused&&!state.runtimeIssue;
 if(state.paused){
  const review=reviews.find(s=>!state.writeHolds?.[s.project]?.includes(s.id))||reviews[0];
  banner.replaceChildren('全局队列暂停，请核对进程和文件状态。');
  if(review)banner.append(button('查看任务',()=>focusStep(review)));
 }else banner.textContent=state.runtimeIssue||'';
}
const feed=$('#feed'),scrollBox=$('#scroll');
const stamp=t=>new Date(t).toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'});
async function act(k,id){
 try{await api(k,{id});await refresh()}catch(e){toast(e.message)}
}
function retryStep(s,ex,selected){
 const paid=account(s.account).paid;
 const issue=button(paid?'确认本次计费并重试':'确认重试',async()=>{
  issue.disabled=true;dialog.close();
  try{await api('retry',{id:s.id,executionId:ex?.id??null,selected,billingConfirmed:!!paid,personalConfirmed:personal(),externalConfirmed:personal()});selectedRun.delete(s.id);await refresh()}
  catch(e){toast(e.message)}
 },'primary');
 show('重试这一步',el('p','',account(s.account).name+' · '+s.model+settings(s)),el('p','','将沿用原任务指令，在当前文件上重新执行，旧记录会保留。请先核实上次是否已经产生结果。'),
 el('p','',s.text.slice(0,200)),...(selected?.length?[picked(selected)]:[]),...(personal()?[el('p','',privacy)]:[]),...(paid?[el('p','failure','本次重试会重新使用 '+account(s.account).name+' 按量通道，实际费用由服务方结算。')]:[]),issue,button('取消',()=>dialog.close()));
}
$('#scope').onclick=()=>{
 const p=state.projects.find(x=>x.id===project),scope=p.scope;
 if(p.linked||state.slots.some(s=>s.native))return show('项目保护范围',el('p','',p.dir),
 el('p','','讨论使用只读副本。原生执行直接修改项目，可使用本机工具。客户端发起的授权请求须在发起窗口处理，超时或关闭页面会拒绝。'),
 el('p','','基线排除隐藏文件、依赖目录和超过 50 MiB 的文件，单独保存 Git 索引。回滚保留手动修改，不会撤销联网、外部文件或提交。'),el('p','',privacy));
 if(!scope)return toast('请重启新版服务');
 show('项目保护范围',el('p','',p.dir),
  el('p','','只读输入　'+(scope.readonly.join('、')||'无指定输入目录')),
  el('p','','工作副本　'+scope.writable.map(x=>x==='.'?'项目根目录':x).join('、')),
  el('p','','输出目录　'+scope.output+'/'),
  el('p','','隐藏文件、依赖目录和已有超过 50 MiB 的文件不放入副本。工作站只允许手动确认合入。原件已变化时会保留当前版本。'),
  el('p','',personal()?'B 档 · 脚本与删除须单次审批。Codex 可选择轻量或科研环境，其他受控通道使用轻量环境。脚本仅可写 outputs/。'+privacy:'测试项目仅使用无敏感信息的模拟文件。'));
};
let expiryTimer;
function tickApprovals(){
 const timers=document.querySelectorAll('#approvals time');
 for(const t of timers)t.textContent=Math.max(0,Math.ceil((Number(t.dataset.expires)-Date.now())/1000))+' s';
}
function renderApprovals(){
 const box=$('#approvals'),cards=state.approvals||[];
 box.hidden=!cards.length;
 box.replaceChildren(...cards.map(c=>{
  const panel=el('section','approval');
  const warning=el('div','warning'),clock=el('time');clock.dataset.expires=c.expires;
  warning.append(avatar(c.slot),el('b','','WARNING // 待绳匠授权'),el('strong','',displayName(c.slot)),el('span','grow'),clock);
  panel.append(warning,el('b','',c.label),el('p','',c.project+'　'+c.identity+' / '+c.model+settings(c)+(c.attempt?' · 第 '+c.attempt+' 次运行':'')),el('pre','',c.target));
  const actions=el('div','line');
  async function decide(allow){
   try{await api('approval',{id:c.id,executionId:c.executionId,allow});await refresh()}catch(e){toast(e.message)}
  }
  if(c.work)panel.append(el('small','',c.work));
  if(c.target.length>500||c.label==='使用 Google AI Pro 进行模拟分析'||c.label.endsWith('确认发送')||c.label.includes('Sub2API'))actions.append(button('核对发送全文',()=>show('本次授权内容',el('pre','',c.target),button('返回审批',()=>dialog.close()))));
  if(c.label==='运行隔离 Python 脚本')actions.append(button('查看完整脚本',()=>show('本次脚本及校验值',el('pre','',c.target),button('返回审批',()=>dialog.close()))));
  if(c.mine){
   if(c.canAllow)actions.append(button(c.label.includes('本轮有效')?'允许本轮':'允许一次',()=>decide(true),'primary'));
   actions.append(button('拒绝',()=>decide(false),'deny'),el('small','',c.canAllow?'仅限此次请求，90 秒后自动拒绝':'当前档位禁止额外授权'));
  }else actions.append(el('small','','等待任务发起窗口确认'));
  panel.append(actions);return panel;
 }));
 clearInterval(expiryTimer);
 if(cards.length){tickApprovals();expiryTimer=setInterval(tickApprovals,1000)}
}
function showBitmap(src,title){
 const b=button('',()=>{const img=el('img','zoom-img');img.src=src;img.alt=title;show(title,img);dialog.classList.add('wide')},'bitmap');
 const img=el('img');img.src=src;img.alt=title;b.append(img);b.title='放大预览';return b;
}
function versionPanel(title,body,meta,image){
 const node=el('section');
 if(image){node.append(el('b','',title),showBitmap(image,title));return node}
 node.append(el('b','',title),el('pre','',!meta?'（不存在）':body===null?'二进制或较大文件 · '+meta.size+' B\n'+meta.hash:body||'（空文件）'));
 return node;
}
function diffPanel(rows){
 const p=el('div','patch');
 const row=([sign,n,text])=>el('pre',sign==='+'?'ins':sign==='-'?'del':'',sign+' '+(n||'')+'  '+text);
 if(rows.length<=36)p.append(...rows.map(row));
 else{
  const more=el('details');
  more.append(el('summary','','展开中间 '+(rows.length-20)+' 行变更'));
  more.ontoggle=()=>{if(more.open&&more.childElementCount===1)more.append(...rows.slice(10,-10).map(row))};
  p.append(...rows.slice(0,10).map(row),more,...rows.slice(-10).map(row));
 }
 return p;
}
async function reviewFiles(ex,focus){
 const list=ex.snapshot.items;
 const summary=el('p','',ex.direct?'点击文件查看执行前、执行后和磁盘当前内容。整步回滚将跳过手改冲突。':'点击文件查看三方对比。勾选待合入文件后确认写回，已合入的文件可以单独回滚。');
 const options=el('div','change-list'),detail=el('div','comparison'),controls=el('div','line');
 const selection=new Map();
 let revision=0;
 async function display(file){
  const rev=++revision;
  detail.replaceChildren(el('p','','正在核对…'));
  try{
   const {before,after,disk,item,current,diff,manual,conflict,images}=await api('diff?'+new URLSearchParams({executionId:ex.id,name:file.name}));
   if(rev!==revision)return;
   const nodes=[el('b','',item.name)];
   if(conflict&&item.status!=='rolledBack'){
    nodes.push(el('p','failure','磁盘内容已改变，保留当前版本。本次产出仍保存在执行记录中。'));
    const box=selection.get(item.name)?.box;if(box){box.checked=false;box.disabled=true}
   }
   if(item.blocked)nodes.push(el('p','failure','该路径受保护，不允许合入。'));
   if(diff.length)nodes.push(el('h4','','任务变更'),diffPanel(diff));
   if(manual.length&&item.status!=='rolledBack')nodes.push(el('h4','','磁盘与预期版本的差异'),diffPanel(manual));
   const versions=el('div','versions');
   versions.append(versionPanel('任务前',before,item.before,images?.before),versionPanel(ex.direct?'任务后':'候选结果',after,item.after,images?.after),versionPanel('磁盘当前',disk,current,images?.disk));
   nodes.push(versions);detail.replaceChildren(...nodes);
  }catch(e){detail.replaceChildren(el('p','failure',e.message))}
 }
 for(const file of list){
  const row=el('div','change-row'),box=el('input');box.type='checkbox';
  box.setAttribute('aria-label',file.name);
  box.hidden=!!ex.direct;box.disabled=file.blocked||file.status==='rolledBack';
  selection.set(file.name,{file,box});
  const status=file.blocked?'只读':file.status==='rolledBack'?'已恢复':file.status==='applied'?(ex.direct?'已写入':'已合入'):file.conflict?'需核对':'待合入';
  row.append(box,button(file.kind+'　'+file.name,()=>display(file)),el('span','grow'),el('small','',status));options.append(row);
 }
 async function apply(mode){
  const undo=mode==='rollback',name=undo?'回滚':'合入';
  const selected=[...selection.values()].filter(x=>x.box.checked);
  if(!selected.length||selected.some(x=>x.file.status!==(undo?'applied':'pending'))){
   summary.textContent='请仅勾选'+(undo?'已合入':'待合入')+'的文件。';return;
  }
  const names=selected.map(x=>x.file.name);
  const confirm=button('确认'+name+' '+names.length+' 项',async()=>{
   confirm.disabled=true;
   try{
    const {results}=await api('reconcile',{executionId:ex.id,names,mode,confirmed:true});
    await refresh();await loadTree();
    const ok=results.filter(r=>r.ok).length;
    show(name+'结果',el('p','','已完成 '+ok+' 项，共 '+results.length+' 项。'),
      ...results.map(r=>el('p',r.ok?'':'failure',r.name+'　'+(r.ok?'成功':r.error))),
      button('返回变更列表',()=>reviewFiles(state.executions[ex.id])));
   }catch(e){show('未执行',el('p','failure',e.message))}
  },'primary');
  show('确认'+name,el('p','','以下文件将写入、覆盖或移除。版本冲突的文件会跳过。'),
   el('pre','',selected.map(({file:f})=>(undo?({新增:'移除',删除:'恢复',修改:'还原'})[f.kind]:f.kind)+'  '+f.name).join('\n')),
   confirm,button('返回',()=>reviewFiles(ex)));
 }
 if(ex.direct){
  if(!ex.snapshot.rolledBack)controls.append(button('回滚本步',()=>undoNative(ex),'primary'));
 }else controls.append(button('合入所选',()=>apply('merge'),'primary'),button('回滚所选',()=>apply('rollback')));
 show('变更审阅 · '+list.length+' 个文件',summary,options,controls,detail);
 dialog.classList.add('wide');
 if(list.length)display(list.find(x=>x.name===focus)||list[0]);
}
function undoNative(ex){
 const ok=button('确认回滚',async()=>{
  ok.disabled=true;
  try{
   const {results}=await api('native-rollback',{executionId:ex.id,confirmed:true});
   await refresh();await loadTree();
   show('回滚结果',el('p','','已恢复 '+results.filter(x=>x.ok).length+' 项'),...results.map(r=>el('p',r.ok?'':'failure',r.name+' · '+(r.ok?'已恢复':r.error))));
  }catch(e){show('保留当前版本',el('p','failure',e.message))}
 },'primary');
 show('回滚本步',el('p','','恢复本步前的文件及 Git 暂存状态。发生冲突时保留当前版本。'),el('pre','',ex.changes.map(c=>c.name).join('\n')),ok,button('取消',()=>dialog.close()));
}
const thumbnails=new Map();
function appendResults(item,ex,line){
 const bar=el('div','chat-strip');
 for(const f of ex.snapshot.items){
  if(f.blocked||!f.after||!/\.(png|jpe?g)$/i.test(f.name))continue;
  const key=ex.id+'/'+f.name;
  if(!thumbnails.has(key)){
   if(thumbnails.size>=12)thumbnails.delete(thumbnails.keys().next().value);
   thumbnails.set(key,api('diff?'+new URLSearchParams({executionId:ex.id,name:f.name})).then(x=>x.images?.after).catch(()=>null));
  }
  thumbnails.get(key).then(src=>{if(src&&bar.isConnected)bar.append(showBitmap(src,f.name))});
 }
 if(ex.snapshot.items.some(f=>!f.blocked&&f.status==='pending'))line.append(button('待合入',()=>reviewFiles(ex),'retry'));
 if(ex.direct)bar.append(el('small','',ex.snapshot.rolledBack?'已回滚':'已直接写入'),...(ex.snapshot.rolledBack?[]:[button('回滚本步',()=>undoNative(ex),'retry')]));
 else if(ex.snapshot.items.some(f=>f.status==='applied'))bar.append(button('回滚',()=>reviewFiles(ex),'retry'));
 item.append(bar);
}
function copyButton(label,text){
 return button(label,async()=>{
  try{await navigator.clipboard.writeText(text);toast('已复制')}
  catch{toast('无法访问剪贴板，请手动选择并复制')}
 },'copy');
}
function replyTools(line,panel,answer,expanded){
 const tools=el('div','reply-tools');
 if(answer){
  const copy=copyButton('',answer);
  copy.setAttribute('aria-label',copy.title='复制全文');
  copy.append(icon('copy'));
  tools.append(copy);
 }
 const toggle=button('',()=>setOpen(panel.hidden),'brief');
 toggle.setAttribute('aria-controls',panel.id);
 function setOpen(on){
  panel.hidden=!on;
  toggle.setAttribute('aria-label',toggle.title=on?'收起详情':'查看详情');
  toggle.replaceChildren(icon(on?'close':'more'));
  toggle.setAttribute('aria-expanded',String(on));
 }
 setOpen(expanded);
 tools.append(toggle);
 line.append(tools);
}
function renderFeed(){
 if(archive&&archive!=='legacy'&&!activeProject().threads.some(t=>t.id===archive))archive=null;
 const t=archive==='legacy'?null:activeProject().threads.find(x=>x.id===archive)||thread();
 const steps=state.steps.filter(s=>s.project===project&&(t?s.threadId===t.id:!s.threadId));
 const messages=new Map(t?.messages.map(m=>[m.id,m])||[]);
 const seen=new Set();
 $('#welcome').hidden=!!(archive||steps.length||messages.size);
 const atBottom=scrollBox.scrollHeight-scrollBox.clientHeight-scrollBox.scrollTop<90;
 historyPhotos.disconnect();
 const open=new Set([...feed.querySelectorAll('details[open]')].map(d=>d.closest('article')?.id+d.className));
 const expanded=new Set([...feed.querySelectorAll('.bubble-foot:not([hidden])')].map(n=>n.id));
 feed.replaceChildren(...steps.map((s,index)=>{
  const item=el('article');item.id='step-'+s.id;
  const msg=messages.get(s.chatId);
  if(msg)item.className='chat';
  const group=s.groupId&&state.groups.find(g=>g.id===s.groupId);
  if(group&&!s.archived&&s.index===0)item.append(teamHeader(group));
  const runs=(s.executionIds||[s.id]).map(id=>state.executions[id]).filter(Boolean);
  const latest=runs.at(-1);
  const ex=runs.find(x=>x.id===selectedRun.get(s.id))||latest,line=el('div','line');
  line.append(avatar(s.slot),el('b','',displayName(s.slot)));
  if(!msg||s.status!=='done'||!ex?.answer)line.append(el('small','run-state',msg?.mode==='execute'&&s.status==='queued'?'排队执行中':labels[s.status]));
  if(!msg)line.append(el('span','grow'),el('small','',stamp(s.created)));
  if(!msg&&['running','queued','waiting'].includes(s.status))line.append(button(s.status==='running'?'中断':'取消',()=>act('cancel',s.id)));
  if(s.status==='review')line.append(button('核对',()=>show('核对现场',
   el('p','failure',s.error||'任务待核对'),
   el('p','',latest?.scanPending?'文件扫描尚未完成。处理报错后再核对，扫描通过前不会恢复写入。':'请先检查任务目录和系统进程，确认没有遗留写入。核对通过后关闭本次任务，不会重跑。'),
   el('p','',state.projects.find(p=>p.id===s.project)?.dir||'项目目录不可用'),
   button('已核对，尝试恢复',()=>{dialog.close();act('ack',s.id)},'primary'))));
  if(!msg&&(group?group.retry?.[s.id]:latest)&&ex===latest&&!s.archived&&['failed','cancelled'].includes(s.status)&&!state.paused&&!state.writeHolds?.[s.project])line.append(button('重试',()=>retryStep(s,latest,group?.retry?.[s.id]),'retry'));
  if(msg){
   if(!seen.has(msg.id)){item.append(messageHeader(msg));seen.add(msg.id)}
   else if(steps[index-1]?.chatId!==msg.id)item.append(el('small','version','接续 · '+msg.text.slice(0,32)));
   for(const note of msg.adjustments||[])if(note.round===s.round&&note.slot===s.slot)item.append(adjustmentCard(note));
   if(ex!==latest)line.append(el('small','run-state','历史记录'));
   const meta=[modelLabel(s.account,s.model),s.discussion?'第 '+s.round+' 轮 · '+(s.round===1?'独立观点':'依次互评'):'',stamp(s.created)];
   item.append(el('small','version',meta.filter(Boolean).join(' · ')));
  }else item.append(el('div','request',group?(s.review?'汇审':(s.index+1)+' · '+(s.readOnly?'只读':s.mode==='produce'?'排队写入':'接力'))+'　'+s.text:s.text),line);
  if(group&&s.status==='waiting'&&!s.archived){
   item.append(el('small',group.blocked?'failure':'',group.message));
   if(group.next===s.id)item.append(button('查看交接',()=>focusStep(steps.find(x=>x.groupId===s.groupId)),'retry'));
  }
  if((group||msg&&!s.discussion)&&ex?.snapshot?.version)item.append(el('small','version','起始版本 '+ex.snapshot.version.slice(0,12)+(ex.scripts?.length?' · 脚本退出码 '+ex.scripts.map(x=>x.code).join(' → '):'')));
  if(ex?.direct&&ex.ended&&!ex.terminals?.length)item.append(el('small','version','客户端退出码 '+(ex.exit??'未返回')));
  if(ex?.snapshot?.outside?.length)item.append(el('p','failure','文件超过基线上限，无法自动恢复：'+ex.snapshot.outside.join('、')));
  if(ex?.terminals?.length)item.append(el('small','version','终端退出码 '+ex.terminals.map(r=>r.code).join(' → ')));
  if(runs.length>1){
   const chooser=el('select','run-choice');chooser.setAttribute('aria-label','执行历史');
   options(chooser,runs.map((r,i)=>[r.id,'第 '+(i+1)+' 次 · '+(labels[r.status]||r.status)+' · '+stamp(r.started)]).reverse(),ex.id);
   chooser.onchange=()=>{selectedRun.set(s.id,chooser.value);renderFeed()};
   item.append(chooser);
  }
  if(s.status==='queued'&&runs.length)item.append(el('p','retry-notice','重试正在排队，以下为上一次执行记录。'));
  const answer=replyNames(ex?.answer);
  if(answer){
   if(!msg)line.append(copyButton('复制全文',answer));
   item.append(markdown(answer,copyButton));
  }
  else if(s.status==='running'&&ex===latest)item.append(el('div','answer',ex.session?'正在等待成员回复…':ex.snapshot?'正在核对账号并启动客户端…':'正在准备项目文件…'));
  if(ex?.error||s.error&&ex===latest)item.append(el('p','failure',ex?.error||s.error));
  const detail=el('details');detail.open=open.has(item.id);
  detail.append(el('summary','',account(s.account).engine+'　'+s.model+settings(ex||s)+'　·　执行记录'));
  const info=[ex?.identity||account(s.account).name,'任务 '+s.id,ex?.sentEffort?'已发送推理强度 '+ex.sentEffort:'',ex?'执行 '+ex.id:'','权限 '+(ex?.tier||'C')+' 档 · '+(personal()?'个人项目':'测试项目'),ex?.session?'会话 '+ex.session:'',ex?.usage?.tokens?'Token '+ex.usage.tokens:'',ex?.usage?.size?(s.account==='plus'?'末次用量 / 模型窗口 ':'上下文 ')+ex.usage.used+' / '+ex.usage.size:'',ex?.exit!=null?'客户端退出码 '+ex.exit:''];
  detail.append(el('pre','',info.filter(Boolean).join('\n')));
  if(ex?.handoff?.length)detail.append(el('pre','','交接执行记录\n'+ex.handoff.join('\n')),picked(ex.selected));
  for(const log of ex?.logs||[])detail.append(el('pre','',stamp(log.time)+'  '+log.text));
  if(ex?.snapshot)detail.append(el('pre','',(ex.direct?'原生执行 · 已保存基线':'独立副本 '+ex.workName)+'\n只读或未复制：'+[...ex.snapshot.readonly,...ex.snapshot.excluded].join('、')));
  for(const r of ex?.approvals||[])detail.append(el('pre','',stamp(r.time)+' '+r.label+' · '+r.reason+'\n'+r.target));
  for(const r of ex?.operations||[])detail.append(el('pre','',stamp(r.at)+' '+(r.mode==='merge'?'合入':'回滚')+' '+r.name+' · '+(r.ok?'完成':r.error)));
  item.append(detail);
  if(s.archived)item.append(el('small','','旧测试目录已清理，仅保留执行记录。'));
  else if(ex?.pruned)item.append(el('small','','已清理本次快照'));
  else if(ex?.snapshot?.items?.length||ex?.direct&&(ex.snapshot.gitChanged||ex.snapshot.createdFolders?.length||ex.snapshot.removedFolders?.length)){
   if(msg&&!s.readOnly&&(s.status==='done'||ex.direct&&ex.ended&&!ex.scanPending))appendResults(item,ex,line);
   if(ex.snapshot.items.length)item.append(button('审阅变更 · '+ex.changes.length,()=>reviewFiles(ex),'change'));
   for(const f of ex.snapshot.items)item.append(button((f.blocked?'受保护':f.status==='applied'?(ex.direct?'已写入':'已合入'):f.status==='rolledBack'?'已回滚':f.kind)+' '+f.name,()=>reviewFiles(ex,f.name),'change'));
  }else for(const f of ex?.changes||[])item.append(button(f.kind+' '+f.name,()=>{if(f.kind==='删除')return toast('该文件已删除');document.body.classList.remove('hide-right');document.body.classList.add('show-right');selected=f.name;loadTree()},'change'));
  if(msg){
   item.dataset.status=s.status;
   const row=el('div','reply-row s'+s.slot),bubble=el('div','bubble'),foot=el('div','bubble-foot');
   foot.id='reply-details-'+s.id;
   replyTools(line,foot,answer,expanded.has(foot.id));
   row.append(line,foot,bubble);
   for(const part of [...item.children]){
    if(part.matches('.chat-head,.adjustment'))continue;
    (part.matches('.answer,.failure,.retry-notice')?bubble:foot).append(part);
   }
   item.append(row);
   if(ex?.status==='done'&&ex.handRaise&&!archive&&!msg.summaryTarget){
    const hand=el('div','hand','✋ '+displayName(s.slot)+' 想补充 · '+replyNames(ex.handRaise));
    hand.append(button('请他补充',()=>follow(s.slot,'请继续补充你刚才提到的内容。')));
    item.append(hand);
   }
   if(msg.stepIds.at(-1)===s.id){
    if(!archive&&interrupted(msg))item.append(resumeBar(msg));
    if(t.summaryUntilMessageId===msg.id){
     const card=el('details','minutes');card.open=open.has(item.id+'minutes');
     card.append(el('summary','','以上内容已压缩为话题纪要 · 点击查看'),el('pre','',t.summary));
     if(!archive)card.append(button('编辑纪要',()=>editMinutes()));
     item.append(card);
    }
    if(!archive&&msg.summaryTarget&&msg.status==='done'&&msg.summaryBase===(t.summaryVersion||0))
     item.append(button('查看纪要草稿',()=>editMinutes(msg),'proposal'));
    if(msg===t.messages.at(-1))addInvites(foot,msg);
   }
  }
  return item;
 }));
 for(const m of messages.values())if(!seen.has(m.id))feed.append(messageHeader(m));
 if(atBottom)scrollBox.scrollTop=scrollBox.scrollHeight;
}
function mentionName(id){
 return id==='all'?'@所有人':'@'+displayName(id);
}
function userRequest(members,text){
 const request=el('div','request');
 const names=el('span','recipients'+(members.length>1?' multi':''));
 for(const {slot} of members)names.append(el('b','recipient s'+slot,mentionName(slot)),' ');
 request.append(names);
 request.append(text);
 return request;
}
function adjustmentCard(note){
 const node=el('section','adjustment');
 node.append(el('small','','我的调整 · 第 '+note.round+' 轮 · '+stamp(note.at)),el('div','',note.text));
 return node;
}
function messageHeader(m){
 const node=el('section','chat-head');
 const request=userRequest(m.members,m.summaryTarget?'整理话题纪要':m.text);
 if(m.images?.length){
  const pics=el('div','photos');pics.append(...m.images.map(i=>photo(i.id)));request.append(pics);
 }
 const meta=el('div','chat-meta');
 meta.append(el('span','mode-'+m.mode,modes[m.mode]+(m.mode==='discuss'?' '+m.rounds+' 轮':'')),document.createTextNode(chatStatus[m.status]+' · '+stamp(m.created)));
 node.append(request,meta);
 for(const note of m.adjustments||[])if(note.round*m.members.length>m.stepIds.length)node.append(adjustmentCard(note));
 if(m.reason)node.append(el('small','failure',m.reason));
 if(!archive&&!m.stepIds.length&&interrupted(m))node.append(resumeBar(m));
 // 对旧版错派成只读的最近请求，仅提供草稿入口，重新派发仍由用户发送。
 const reclassify=!archive&&m===thread().messages.at(-1)&&m.status==='done'&&m.mode==='discuss'&&
  m.members.length===1&&!m.adjustments?.length&&inferMode(m.text)==='execute';
 if(!m.summaryTarget&&(reclassify||['stopped','failed'].includes(m.status)))node.append(button(reclassify?'转为执行草稿':'放回输入框',()=>{
  const restore=()=>{
   resetComposer();
   dialog.close();archive=null;shots=(m.images||[]).map(i=>i.id);renderShots();temporaryCheck.checked=false;searchScope='';
   roundCount.value=String(m.mode==='discuss'&&m.members.length>1?m.rounds:1);$('#pause').checked=!!m.pause;
   setNames(m.members.map(a=>a.slot),reclassify?m.text:restoredText(m));renderFeed();input.focus();
  };
  if(input.value.trim()||shots.length)show('替换当前草稿？',el('p','','原消息将放回输入框，不会自动发送。'),button('替换草稿',restore,'primary'),button('取消',()=>dialog.close()));
  else restore();
 },'refill'));
 return node;
}
async function focusStep(step){
 dialog.close();if(step.project!==project)await changeProject(step.project);
 archive=step.threadId===thread().id?null:step.threadId||'legacy';renderFeed();sendState();
 $('#step-'+step.id)?.scrollIntoView({block:'center',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
}
function historyList(only){
 const list=state.steps.filter(s=>!only||['queued','running','review','waiting'].includes(s.status));
 if(!only)list.reverse();
 show(only?'写入队列':'历史记录',...(!list.length?[el('p','',only?'没有等待中的任务。':'还没有任务记录。')]:list.map(s=>button(stamp(s.created)+'　'+displayName(s.slot)+'　'+labels[s.status]+'　'+s.text.slice(0,48),()=>focusStep(s),'hist'))));
}
$('#queue').onclick=()=>{document.body.classList.remove('show-left');historyList(true)};
function openTopic(id){
 dialog.close();document.body.classList.remove('show-left');
 archive=id;renderFeed();sendState();scrollBox.scrollTop=scrollBox.scrollHeight;
}
function topicRow(t,link){
 const row=el('div','topic-row');row.append(link);
 if(!t.messages.length)return row;
 const remove=button('',()=>confirmTopicDelete(t),'delete-topic');
 remove.title='删除会话';remove.setAttribute('aria-label','删除会话 · '+topicLabel(t));
 remove.append(icon('trash'));row.append(remove);
 return row;
}
function confirmTopicDelete(t){
 const owner=project,current=t.id===thread().id,error=el('p','failure');
 const payload={project:owner,threadId:t.id,current,lastMessageId:t.messages.at(-1).id,confirmed:true};
 const remove=button('删除此会话',async()=>{
  if(current&&owner===project&&(input.value.trim()||shots.length||uploadCount)){
   error.textContent='当前有未发送的草稿，请先保存或清空。';return;
  }
  remove.disabled=true;
  try{
   await api('thread-delete',payload);
   dialog.close();await refresh();toast('会话已移入历史记录中的回收站');
  }catch(e){remove.disabled=false;error.textContent=e.message}
 },'danger');
 show('删除这条会话？',el('b','',topicLabel(t)),el('p','',activeProject().name+' · '+stamp(t.created)+' · '+t.messages.length+' 条'),
  el('p','',(current?'将开启空白会话。':'')+'可在“历史记录”的回收站中恢复。项目文件和其他会话不受影响。'),
  error,button('取消',()=>dialog.close()),remove);
}
function deletedTopics(){
 const p=activeProject(),error=el('p','failure');
 const rows=(p.deletedThreads||[]).slice().sort((a,b)=>b.deletedAt-a.deletedAt).map(t=>{
  const row=el('div','topic-row');
  row.append(el('span','grow',t.title+' · '+t.count+' 条'),button('恢复',async()=>{
   try{
    await api('thread-restore',{project:p.id,threadId:t.id,deletedAt:t.deletedAt,confirmed:true});
    dialog.close();await refresh();toast('已恢复到历史记录');
   }catch(e){error.textContent=e.message}
  },'restore-topic'));
  return row;
 });
 show('会话回收站 · '+p.name,el('p','','恢复的会话可在历史记录中查看，当前对话保持不变。'),...rows,error);
}
const topicsToggle=$('#topicsToggle');
$('#allTopics').onclick=()=>{
 document.body.classList.remove('show-left');$('#history').click();
};
const topicsKey=()=> 'layout.v1.topicsCollapsed.'+project;
function setTopicsCollapsed(collapsed){
 topicsToggle.setAttribute('aria-expanded',String(!collapsed));
 topicsToggle.title=collapsed?'展开会话列表':'折叠会话列表';
 $('#projectTopics').hidden=topicsToggle.hidden||collapsed;
}
topicsToggle.onclick=()=>{
 const collapsed=topicsToggle.getAttribute('aria-expanded')==='true';
 setTopicsCollapsed(collapsed);
 if(collapsed)localStorage.setItem(topicsKey(),'1');
 else localStorage.removeItem(topicsKey());
};
function renderProjectTopics(){
 const nav=$('#projectTopics'),threads=activeProject().threads;
 $('#allTopics').hidden=threads.length<=3&&!activeProject().deletedThreads?.length;
 topicsToggle.hidden=threads.length===1&&!threads[0].messages.length;
 if(topicsToggle.hidden){nav.hidden=true;nav.replaceChildren();delete nav.dataset.key;return}
 const shown=threads.slice(-3).reverse();
 const selectedId=archive||thread().id;
 const older=archive&&threads.find(t=>t.id===archive);
 if(older&&!shown.includes(older))shown[shown.length-1]=older;
 const key=[project,selectedId,threads.length,...shown.map(t=>t.id+'-'+t.messages.length)].join(':');
 if(nav.dataset.key===key)return;
 nav.dataset.key=key;
 $('#topicCount').textContent=threads.length;
 setTopicsCollapsed(localStorage.getItem(topicsKey())==='1');
 const rows=shown.map(t=>{
  const current=t.id===thread().id;
  const b=button('',()=>openTopic(current?null:t.id),'topic-link');
  const title=topicLabel(t).replace(/\s+/g,' ').trim();
  b.append(el('span','',title),el('small','',current?'当前':t.messages.length+' 条'));
  b.title=stamp(t.created)+' · '+(t.messages[0]?.text.slice(0,140)||title);
  if(t.id===selectedId)b.setAttribute('aria-current','page');
  return topicRow(t,b);
 });
 nav.replaceChildren(...rows);
}
$('#history').onclick=()=>{
 const rows=activeProject().threads.slice().reverse().map(t=>topicRow(t,button((t.archived?'历史':'当前')+' · '+stamp(t.created)+' · '+topicLabel(t),()=>openTopic(t.archived?t.id:null),'hist')));
 const count=activeProject().deletedThreads?.length;
 if(count)rows.push(button('会话回收站 · '+count,deletedTopics,'topic-bin'));
 if(state.steps.some(s=>s.project===project&&!s.threadId))rows.push(button('4.3 及更早的任务记录',()=>openTopic('legacy'),'hist'));
 show('历史记录 · '+activeProject().name,...rows);
};
async function changeProject(id){
 if(!state?.projects.some(p=>p.id===id))return toast('项目列表正在更新，请稍后再选');
 if(draftId)persistNow();
 project=id;$('#project').value=id;selected=id==='demo'?'raw_data/input.csv':id==='src'?'sim.py':'';closedFolders.clear();
 $('#content').textContent='选择文件预览';$('#size').textContent='';
 $('#reveal').hidden=$('#manageProject').hidden=!personal();
 $('.badge').textContent=personal()?'个人项目':'测试沙盒';
 googleScope='';temporaryCheck.checked=false;
 localStorage.setItem('lastProject',id);archive=null;
 renderSlots();
 restoreDraft();sendState();
 $('#ideas').hidden=id!=='demo';document.body.classList.remove('show-left');
 renderFeed();await loadTree();
}
$('#project').onchange=e=>changeProject(e.target.value);
let files=[],treeSeq=0;
async function loadTree(){
 const seq=++treeSeq;
 try{
  const list=await api('files?project='+project);
  if(seq!==treeSeq)return;
  files=list;drawTree();if(selected)await readFile(selected);
 }catch(e){if(seq===treeSeq)$('#content').textContent=e.message}
}
function drawTree(){
 const buttons=[];
 for(const f of files){
  const parts=f.name.split('/'),name=parts.pop();
  if(parts.some((_,i)=>closedFolders.has(parts.slice(0,i+1).join('/'))))continue;
  const b=button('',()=>{
   if(f.folder){
    if(closedFolders.has(f.name))closedFolders.delete(f.name);else closedFolders.add(f.name);
    drawTree();
   }else{selected=f.name;drawTree();readFile(selected)}
  },f.folder?'folder':f.name===selected?'current':'');
  for(const _ of parts)b.append(el('span','indent'));
  if(f.folder)b.append(icon(closedFolders.has(f.name)?'right':'down'),icon('folder'));
  else{const ext=name.split('.').pop();b.append(el('span','indent'),icon(ext==='csv'?'data':ext==='py'?'code':'doc',ext))}
  b.append(document.createTextNode(name));b.title=f.name;
  const scope=state.projects.find(p=>p.id===project)?.scope;
  const locked=scope?.readonly.some(d=>f.name.toLowerCase()===d||f.name.toLowerCase().startsWith(d+'/'));
  const badge=f.size>50*1024*1024?'大文件只读':locked?'只读':scope?.output===f.name?'输出':'';
  if(badge)b.append(el('small','file-scope',badge));
  buttons.push(b);
 }
 $('#tree').replaceChildren(...buttons);
}
async function readFile(name){
 const area=$('#content'),id=project;
 area.replaceChildren();$('#size').textContent='';
 try{
  const {text,image}=await api('files?project='+project+'&name='+encodeURIComponent(name));
  if(name!==selected||project!==id)return;
  area.append(el('b','',name));$('#size').textContent=(files.find(f=>f.name===name)?.size??0)+' B';
  if(image){area.append(showBitmap(image,name));return}
  if(name.endsWith('.csv')&&text.length<6000&&!text.includes('"')&&text.split('\n').length<100){
   const table=el('table');
   text.trim().split(/\r?\n/).forEach((row,i)=>{const tr=el('tr');for(const v of row.split(','))tr.append(el(i?'td':'th','',v));table.append(tr)});
   area.append(table);
  }else area.append(el('pre','',text));
 }catch(e){if(name===selected&&id===project)area.textContent=e.message}
}
$('#reload').onclick=loadTree;
$('#reveal').onclick=async()=>{try{await api('reveal',{project})}catch(e){toast(e.message)}};
const input=$('#message');
let action='discuss',archive=null,previous=[],draftId='',draftTimer,shots=[],uploadCount=0;
const sendOptions=$('#sendOptions');
const roundCount=$('#composer').elements.namedItem('roundCount');
function expandOptions(open){
 sendOptions.hidden=!open;
 $('#optionsToggle').setAttribute('aria-expanded',String(open));
}
$('#optionsToggle').onclick=()=>expandOptions(sendOptions.hidden);
const thread=()=>activeProject()?.threads.at(-1);
const running=m=>['queued','running','stopping'].includes(m.status);
const topicLabel=t=>t.messages[0]?.text.slice(0,26)||'新话题';
const modes={discuss:'讨论',execute:'执行'};
const chatStatus={running:'进行中',queued:'排队中',stopping:'停止中',stopped:'已停止',failed:'未完成',paused:'轮间暂停',done:'已结束'};
function draft(value=input.value){return parseDraft(value,previous,state.slots.map(s=>s.id))}
function namePrefix(ids){
 const prefix=ids.join(',')==='1,2,3,4'?mentionName('all'):ids.map(mentionName).join(' ');
 return prefix?prefix+' ':'';
}
function setNames(ids,body=draft().body){
 previous=[];closeMentions();
 input.value=namePrefix(ids)+body;persistSoon();
 sendState();input.focus();
}
function choose(id){
 if(archive||!state)return;
 const {ids}=draft();
 document.body.classList.remove('show-left');
 if(id==='all')setNames(ids.length===4?[]:state.slots.map(s=>s.id));
 else setNames(ids.includes(id)?ids.filter(x=>x!==id):[...ids,id]);
}
function initPills(){
 const pills=$('#people');
 if(pills.childElementCount)return;
 for(const id of ['all',1,2,3,4]){
  const b=button('',()=>choose(id));b.dataset.slot=id;
  if(id!=='all'){
   b.classList.add('s'+id);b.append(avatar(id),el('span','',seats[id].name));
  }else b.append(document.createTextNode('@所有人'));
  b.setAttribute('aria-label',mentionName(id));
  pills.append(b);
 }
}
const menu=$('#mentions');
let mention=null,composing=false;
function closeMentions(){
 mention=null;menu.hidden=true;input.setAttribute('aria-expanded','false');
 input.removeAttribute('aria-activedescendant');
}
function highlightMention(index){
 const rows=menu.children;
 mention.index=(index+rows.length)%rows.length;
 for(const [i,row] of [...rows].entries())row.setAttribute('aria-selected',i===mention.index);
 const active=rows[mention.index];
 input.setAttribute('aria-activedescendant',active.id);
 active.scrollIntoView({block:'nearest'});
}
function pickMention(id){
 if(!mention||input.value!==mention.value)return closeMentions();
 const {start,end,value}=mention;
 const left=parseDraft(value.slice(0,start),start&&value.slice(0,start).trim()?previous:[]),right=value.slice(end);
 const ids=id==='all'?state.slots.map(s=>s.id):[...new Set([...left.ids,id])];
 // 在正文里明确选人时同时更新接收人。手输的正文引用仍按普通文本处理。
 const ref=left.body?mentionName(id)+(/^\s/.test(right)?'':' '):'';
 const before=namePrefix(ids)+left.body+ref;
 const next=before+right;
 closeMentions();
 if(next.length>input.maxLength)return toast('点名后超过输入长度限制，请缩短消息');
 previous=[];input.value=next;persistSoon();input.focus();input.setSelectionRange(before.length,before.length);
 sendState();
}
function suggestMentions(){
 closeMentions();
 if(!state||archive||composing||input.selectionStart!==input.selectionEnd)return;
 const value=input.value,end=input.selectionStart;
 const match=value.slice(0,end).match(/(?:^|[^\w.+%@＠-])[@＠]([\p{L}\p{N}_.-]*)$/u);
 if(!match)return;
 const query=match[1].toLowerCase(),start=end-query.length-1;
 const {ids}=draft(value.slice(0,start));
 const choices=[{id:'all',model:'全部 '+state.slots.length+' 位成员',search:'所有人 全部 all',selected:ids.length===state.slots.length}];
 for(const s of state.slots){
  const a=account(s.account),model=modelLabel(s.account,s.model);
  const search=[s.id,displayName(s.id),seats[s.id].cn,s.name,'成员'+s.id,a.name,a.id,s.model,model,({agy:'Google 谷歌 Antigravity',dsh:'Harness DeepSeek 深度求索',plus:'Codex Plus',sub2api:'Sub2API Codex'})[a.id]||''].join(' ').toLowerCase();
  choices.push({id:s.id,model,search,selected:ids.includes(s.id),paid:a.paid});
 }
 const items=choices.filter(c=>/^[1-4]$/.test(query)?c.id===Number(query):c.search.includes(query));
 if(!items.length)return;
 if(query){
  const rank=c=>c.id==='all'?Number(!['all','所有人'].includes(query)):Number(![seats[c.id].name.toLowerCase(),seats[c.id].cn].some(s=>s.startsWith(query)));
  items.sort((a,b)=>rank(a)-rank(b));
 }
 mention={start,end,value,items,index:0};
 menu.replaceChildren(...items.map(c=>{
  const row=el('div','mention'),all=c.id==='all';
  row.id='mention-'+c.id;row.setAttribute('role','option');
  row.append(all?el('i','seat s1','@'):avatar(c.id),el('b','',mentionName(c.id)),el('small','',c.model));
  if(c.paid)row.append(el('span','metered','按量'));
  if(c.selected)row.append(el('span','checked','已选'));
  row.onclick=()=>pickMention(c.id);
  return row;
 }));
 menu.style.maxHeight=Math.max(80,input.getBoundingClientRect().top-18)+'px';
 menu.hidden=false;input.setAttribute('aria-expanded','true');highlightMention(0);
}
menu.onmousedown=e=>e.preventDefault();
input.onblur=closeMentions;
input.onselectionchange=()=>{
 if(mention&&(input.selectionStart!==mention.end||input.selectionEnd!==mention.end))closeMentions();
};
input.addEventListener('compositionstart',()=>{composing=true;closeMentions()});
input.addEventListener('compositionend',()=>{composing=false;sendState();suggestMentions()});
const temporaryCheck=$('#temporaryConsent input');
const searchCheck=$('#searchOption input');
let googleScope='',searchScope='';
function searchLabel(){
 const label=searchCheck.indeterminate?'联网按各工位设置':searchCheck.dataset.mixed==='true'?(searchCheck.checked?'本条全部联网':'本条全部不联网'):'联网';
 searchCheck.parentElement.lastChild.textContent=label;
}
searchCheck.onchange=()=>{searchLabel();sendState()};
function deliveryPlan(ids){
 const discussion=action==='discuss',multi=discussion&&ids.length>1;
 const rounds=multi?Number(roundCount.value):1;
 const members=ids.map(id=>{
  const s=slotById(id),a=account(s.account);
  const member={...s,slot:id,identity:a.identity,billingConfirmed:!!a.paid,externalConfirmed:true};
  if(!state.access[id].team&&(discussion||personal()||ids.length>1)&&s.account==='agy'&&s.managed&&a.models.includes(state.verified.agy))
   member.temporaryModel=state.verified.agy;
  return member;
 });
 const paid=members.filter(m=>m.billingConfirmed);
 const google=members.filter(m=>m.account==='agy');
 const scope=JSON.stringify([project,google.map(m=>[m.slot,m.identity,m.model,m.temporaryModel,m.managed])]);
 return {discussion,multi,rounds,members,paid,google,scope};
}
function showDelivery(ids){
 const {discussion,rounds,members,paid,google,scope}=deliveryPlan(ids);
 const label=$('#temporaryConsent'),terms=$('#terms'),send=$('#send');
 terms.hidden=!ids.length;
 const setup=google.length&&!googleReady();
 $('#googleSetup').hidden=!setup;
 if(scope!==googleScope){temporaryCheck.checked=false;googleScope=scope}
 const temporary=google.filter(m=>m.temporaryModel).map(m=>mentionName(m.slot)+' 使用 '+modelLabel('agy',m.temporaryModel));
 label.hidden=!temporary.length||!!setup;
 label.title=temporary.length?'同意本条临时切换模型，'+temporary.join('、'):'';
 label.querySelector('span').textContent=label.title;
 const names=paid.map(m=>mentionName(m.slot)+' '+({dsapi:'DeepSeek',sub2api:'Sub2API',dsh:'Harness'}[m.account]||account(m.account).name));
 const plus=discussion?[]:members.filter(m=>m.native&&m.account==='plus');
 $('#searchOption').hidden=!plus.length;
 const key=plus.map(m=>m.slot+':'+!!m.search).join(',');
 if(key!==searchScope){
  searchScope=key;
  const mixed=plus.some(m=>!!m.search!==!!plus[0].search);
  searchCheck.indeterminate=mixed;
  searchCheck.dataset.mixed=String(mixed);
  searchCheck.checked=!mixed&&!!plus[0]?.search;
  searchLabel();
 }
 const cap=state.chatLimits.requests;
 const summary=discussion?ids.length+' 人 × '+rounds+' 轮':ids.length+' 人依次执行';
 const count=paid.filter(m=>m.account!=='dsh').length;
 const cost=names.length?names.join('、')+' 按量'+(count?(discussion?'，API 最多 '+count*rounds*cap+' 次计费请求':'，执行不限模型请求次数，按实际用量计费，可手动停止'):'')+(paid.some(m=>m.account==='dsh')?'，Harness 按实际用量':''):'';
 terms.dataset.paid=String(!!paid.length);
 const direct=!discussion&&members.some(m=>m.native);
 const compact=[discussion?'只读':'',shots.length?'含 '+shots.length+' 张截图':'',ids.length>1?(discussion?rounds+' 轮'+(rounds>1&&$('#pause').checked?' · 每轮暂停':''):'依次执行'):'',
  plus.length&&(searchCheck.indeterminate||searchCheck.checked)?(searchCheck.indeterminate?'部分联网':'联网'):'',
  count&&discussion?'API ≤ '+count*rounds*cap+' 次':'',paid.length?(discussion?'按量':'按量 · 不限次数'):''].filter(Boolean);
 terms.textContent=(compact.join(' · ')||'发送详情')+' ›';
 const detail=members.map(m=>mentionName(m.slot)+' '+account(m.account).name+' · '+modelLabel(m.account,m.temporaryModel||m.model));
 const mode=discussion?(ids.length>1?'只读讨论，首轮并行，后续按点名顺序互评。':'只读讨论。'):
  direct?'按点名顺序执行，原生执行前保存基线，直接写入项目，按客户端权限请求审批。':'按点名顺序执行。';
 const scopeText=mode+'仅向点名成员发送上下文和所需文件，仅授权本条消息。'+(!discussion?'工作站不限制本次模型请求次数，仍可手动停止。':'');
 terms.title=[summary,shots.length?'含 '+shots.length+' 张截图，将发送给以上所有接收人':'',...detail,scopeText,cost].filter(Boolean).join('\n');
 terms.setAttribute('aria-label','查看发送详情，'+terms.textContent);
 terms.onclick=()=>show('发送详情 · '+summary,...(shots.length?[el('p','','含 '+shots.length+' 张截图，将发送给以下所有接收人。')]:[]),...detail.map(line=>el('p','',line)),el('p','',scopeText),
  ...(cost?[el('p','chat-cost',cost+'。费用按实际用量结算。')]:[]),...(temporary.length?[el('p','',label.title)]:[]));
 send.classList.toggle('paid',!!paid.length);
 send.querySelector('span').textContent=paid.length?'按量发送':'';
 send.title=(paid.length?'按量发送 · '+cost:'发送消息')+'（Enter 发送，Shift + Enter 换行）';
 send.setAttribute('aria-label',send.title);
 return setup||temporary.length&&!temporaryCheck.checked;
}
temporaryCheck.onchange=sendState;
$('#rounds').onchange=$('#pause').onchange=()=>{sendState();persistSoon()};
$('#clearPeople').onclick=()=>setNames([],draft().body);
function currentMode(text){
 const t=thread(),last=t.messages.at(-1);
 return inferMode(text,last&&last.id!==t.summaryUntilMessageId?last:null);
}
// 仅由本人点击，下载当前话题最后一条完整的单人回复。没有派发或项目写入。
function downloadableReply(){
 const {body,ids}=draft(),last=thread().messages.at(-1);
 if(archive||!state.writeHolds?.[project]?.length||currentMode(body)!=='execute'||
    !/(?:\bmd\b|\bmarkdown\b)/i.test(body)||ids.length!==1||last?.status!=='done'||
    last.summaryTarget||last.members.length!==1||last.members[0].slot!==ids[0])return;
 const step=state.steps.find(s=>s.id===last.stepIds.at(-1));
 const answer=state.executions[step?.executionIds?.at(-1)]?.answer;
 if(answer)return {answer:replyNames(answer),slot:ids[0]};
}
$('#downloadReply').onclick=()=>{
 const reply=downloadableReply();
 if(!reply)return;
 const link=el('a'),url=URL.createObjectURL(new Blob([reply.answer],{type:'text/markdown;charset=utf-8'}));
 link.href=url;link.download=displayName(reply.slot)+'-回复.md';link.click();
 setTimeout(()=>URL.revokeObjectURL(url),30000);
};
const interrupted=m=>!m.summaryTarget&&m.completed<m.rounds&&['failed','stopped'].includes(m.status);
const resumable=m=>interrupted(m)||m.status==='paused';
const hiddenReminders=new Set();
const defaultPlaceholder=input.placeholder;
let steerId=null,draftingDuring=null;
const liveDiscussion=m=>m?.mode==='discuss'&&!m.summaryTarget&&['queued','running'].includes(m.status);
function matchesAudience(m){
 if(!/^[@＠]/.test(input.value.trimStart()))return true;
 const ids=draft().ids;
 return ids.length===m.members.length&&m.members.every(w=>ids.includes(w.slot));
}
function selectAdjustment(m){
 if(m&&m.threadId!==thread().id)return;
 draftingDuring=m?null:thread().messages.find(liveDiscussion)?.id;
 steerId=m?.id||null;sendState();persistSoon();input.focus();
}
function adjustmentButton(m){
 const b=button('调整后继续',()=>selectAdjustment(m),'adjust-task');
 b.title='输入新要求，保留原成员、进度和轮次';
 return b;
}
function resumeInfo(m){
 const steps=state.steps.filter(s=>s.chatId===m.id),total=m.members.length*m.rounds;
 const done=steps.filter(s=>s.status==='done').length;
 const missing=m.members.filter(w=>!steps.some(s=>s.round===m.completed+1&&s.slot===w.slot&&s.status==='done'));
 const next=missing.length?missing:m.members,round=m.completed+(missing.length?1:2);
 const remaining=[...missing,...Array.from({length:m.rounds-m.completed-1},()=>m.members).flat()];
 const paid=remaining.filter(w=>w.billingConfirmed),apiCount=paid.filter(w=>w.account!=='dsh').length;
 const google=remaining.some(w=>w.account==='agy');
 const who=round===1&&m.mode==='discuss'?next.map(w=>displayName(w.slot)).join('、'):displayName(next[0].slot);
 const label=done===total?'完成本场':m.status==='paused'?'继续第 '+round+' 轮':'从'+(m.rounds>1?'第 '+round+' 轮 · ':' ')+who+' 继续';
 const cost=paid.length?'含按量'+(m.mode==='discuss'&&apiCount?' · API ≤ '+apiCount*state.chatLimits.requests+' 次':''):'';
 const review=steps.find(s=>s.status==='review');
 const block=review?'请先核对中断任务':state.paused?'队列暂停，请先核对':m.mode==='execute'&&state.writeHolds?.[project]?.length?'请先核对项目写入':
  google&&!googleReady()?'请核对 Google 设置':state.refreshing?'正在刷新':!stream?'正在重连':busy?'正在发送…':
  thread().messages.some(row=>running(row)&&(row.id!==m.id||!liveDiscussion(m)))?'本场进行中':remaining.some(w=>pendingBinds.has(w.slot))?'正在切换成员':'';
 const detail=[done+'/'+total+' · 剩 '+(total-done)+(m.mode==='execute'?' 项 · 可能写入项目':' 条'),cost].filter(Boolean).join(' · ');
 return {label,detail,cost,google,review,block,next,steps};
}
const continueOnly=/^(?:请你?|麻烦你?|那就?|你们?|帮我|直接)?(?:从中断(?:处|的地方|的位置|的部分))?(?:继续|接着|接上|续上)(?:上次的?|之前的?|刚才的?|往下)?(?:讨论|执行|进行|工作|任务|做|来|干|下去|说|完成|开始|聊|跑|往下说)?(?:一下)?(?:吧|啊)?[！!。.…～~]*$/u;
function continuation(){
 const body=draft().body.trim(),command=body.replace(/\s/g,'');
 if(continueOnly.test(command))return {cue:command,text:''};
 // 只识别独立的续聊短句，避免把“继续修改别的文件”等新任务接到旧任务上。
 const prefix=body.match(/^([^，,。；;：:\n]{1,24})[，,。；;：:\n]+\s*([\s\S]+)$/u);
 const suffix=body.match(/^([\s\S]+)[，,。；;\n]+\s*([^，,。；;\n]{1,24})$/u);
 for(const [cue,text] of [[prefix?.[1],prefix?.[2]],[suffix?.[2],suffix?.[1]]]){
  if(cue&&text.trim()&&continueOnly.test(cue.replace(/\s/g,'')))return {cue,text:text.trim()};
 }
 return {cue:'',text:body};
}
function resumeCandidates(t){
 if(archive)return [];
 const pinned=t.messages.find(m=>m.id===steerId);
 if(pinned)return [pinned];
 if(shots.length||uploadCount||t.messages.some(running))return [];
 const {cue,text}=continuation();
 if(!cue)return [];
 // 裸续聊只恢复原权限。新交付命令不能被之前中断的只读讨论吞掉。
 if(text&&currentMode(text)==='execute'&&!/执行/.test(cue))return [];
 const mode=/讨论|说|聊/.test(cue)?'discuss':/执行/.test(cue)?'execute':text?'discuss':null;
 const explicit=/^[@＠]/.test(input.value.trimStart())?draft().ids:[];
 return t.messages.filter(m=>resumable(m)&&(!mode||mode===m.mode)&&explicit.every(id=>m.members.some(w=>w.slot===id))).reverse();
}
function resumeBar(m,command=false,reminder=false){
 const info=resumeInfo(m),bar=el('div','resume-bar');
 const title=el('span','resume-title',m.text.slice(0,22));title.title=m.text;
 const btn=button(info.label,()=>continueChat(m,command),'resume-task');
 btn.disabled=!!info.block;btn.dataset.message=m.id;
 btn.title=info.block||[m.text,m.members.map(w=>mentionName(w.slot)).join(' '),info.detail,
  m.mode==='execute'?'未完成的成员将重新尝试，可能再次计费或写入，请先核对已有改动。':'保留已完成的发言，沿用原轮数。'].join('\n');
 bar.append(title,el('small','',info.detail),btn);
 if(!command)bar.append(adjustmentButton(m));
 else if(continuation().text)btn.textContent='带调整'+info.label;
 if(info.review)bar.append(button('核对任务',()=>focusStep(info.review)));
 else if(info.google&&!googleReady())bar.append(button('Google 设置',openGoogleSettings));
 else if(info.google&&(account('agy').quotaError||info.steps.some(s=>s.status==='failed'&&/Google.*(?:额度|查询)/.test(s.error)))){
  const refreshBtn=button('刷新额度',async()=>{
   refreshBtn.disabled=true;
   try{await api('refresh',{account:'agy'});toast('Google 额度已刷新，未派发任务')}catch(e){toast(e.message)}
   finally{await refresh();refreshBtn.disabled=false}
  });
  refreshBtn.disabled=!!(busy||state.refreshing||thread().messages.some(running));bar.append(refreshBtn);
 }
 if(reminder){
  const hide=button('×',()=>{hiddenReminders.add(m.id);sendState()});hide.title='收起提示，仍可发送“继续”';bar.append(hide);
 }
 return bar;
}
async function continueChat(m,command=false){
 if(busy||archive||m.threadId!==thread().id||m.project!==project)return;
 const info=resumeInfo(m),original=input.value;
 if(info.block)return toast(info.block);
 const text=command?continuation().text:'';
 if(command&&adjustmentBlock(m,text))return toast(adjustmentBlock(m,text));
 if(!text&&!resumable(m))return toast('请输入调整内容');
 const target=info.steps.find(s=>s.status!=='done');
 busy=true;sendState();
 try{
  await api(text?'chat-steer':m.status==='paused'?'chat-next':'chat-resume',{project,threadId:m.threadId,id:m.id,completed:m.completed,attempt:m.resumeCount||0,confirmed:true,
   ...(text?{text,status:m.status,revision:m.adjustments?.length||0}:{})});
  hiddenReminders.delete(m.id);
  for(const s of info.steps)if(s.status!=='done')selectedRun.delete(s.id);
  if(command&&m.project===project&&thread().id===m.threadId&&original===input.value&&!shots.length){
   resetComposer();previous=m.members.map(w=>w.slot);persistNow(true);
  }
  await refresh();
  if(m.project===project&&thread().id===m.threadId&&!archive){
   const node=target&&$('#step-'+target.id);
   if(node)node.scrollIntoView({block:'center'});else scrollBox.scrollTop=scrollBox.scrollHeight;
  }
 }catch(e){toast(e.message);await refresh()}
 finally{busy=false;sendState()}
}
function adjustmentBlock(m,text){
 if(!resumable(m)&&!liveDiscussion(m))return m.status==='stopping'?'正在停止，请稍候':'本场已结束，请退出调整后另发消息';
 if(shots.length||uploadCount)return '调整仅支持文字，请先移除图片';
 if(text&&!matchesAudience(m))return '调整沿用原名单，请移除单独点名';
 if(m.mode==='discuss'&&text&&currentMode(text)==='execute')return '已识别为执行，请作为新任务发送';
 if(!text&&(liveDiscussion(m)||!draft().body.trim()))return '输入调整内容后发送';
 return '';
}
function sendState(){
 if(!activeProject())return;
 initPills();
 const {ids:chosen,body}=draft(),t=thread(),active=t.messages.find(running);
 const candidates=resumeCandidates(t),single=candidates.length===1?candidates[0]:null;
 const adjusting=single&&(steerId===single.id||!!continuation().text);
 input.placeholder=adjusting||liveDiscussion(active)&&draftingDuring!==active.id?'输入新要求，按 Enter 打断并继续当前讨论':defaultPlaceholder;
 if(adjusting&&!liveDiscussion(single))input.placeholder='输入调整内容，按 Enter 从中断处继续';
 for(const b of feed.querySelectorAll('.resume-task')){
  const m=t.messages.find(m=>m.id===b.dataset.message);
  b.disabled=!m||!resumable(m)||!!resumeInfo(m).block;
 }
 const ids=single?single.members.map(w=>w.slot):chosen;
 const elsewhere=otherActive();
 for(const b of $('#people').children){
  const id=b.dataset.slot;
  b.setAttribute('aria-pressed',id==='all'?ids.length===4:ids.includes(Number(id)));
  if(id!=='all'){const s=slotById(+id);b.title=displayName(s.id)+' · '+account(s.account).name+' · '+s.model}
 }
 for(const [i,b] of [...$('#slots').children].entries())b.classList.toggle('selected',ids.includes(state.slots[i].id));
 action=currentMode(body);
 if(single)action=single.mode;
 $('#clearPeople').hidden=!ids.length;
 const multi=ids.length>1&&action==='discuss';
 $('#turns').hidden=!multi;
 $('#pause').disabled=!multi||roundCount.value==='1';
 $('#pause').parentElement.title=$('#pause').disabled?'选择两轮及以上可开启每轮暂停':'每轮结束后等你确认再继续';
 const needsConsent=showDelivery(ids);
 const optionsToggle=$('#optionsToggle');
 optionsToggle.hidden=!multi&&$('#searchOption').hidden;
 optionsToggle.textContent=multi?'轮次':'联网设置';
 if(optionsToggle.hidden)expandOptions(false);
 const writeBlocked=action==='execute'&&state.writeHolds?.[project]?.length;
 $('#send').disabled=!!(writeBlocked||needsConsent||archive||active||busy||ids.some(id=>pendingBinds.has(id))||!stream||state.paused||state.refreshing||!ids.length||!body.trim());
 if(!ids.length||needsConsent||active)$('#send').title=needsConsent?'请核对 Google 设置':active?'本场进行中，可先起草下一条消息':'请先点名成员';
 $('#composer').hidden=!!archive;
 const executing=action==='execute';
 $('#composer').classList.toggle('executing',executing);
 const direct=ids.some(id=>slotById(id).native);
 $('#modeLabel').textContent=executing?(direct?'本条将直接写入项目':ids.length?'本条将在副本中执行':'本条将执行'):'';
 if(executing&&preservesOriginals(body))$('#modeLabel').textContent+=' · 已注明保留原文件';
 const incompatible=shots.length?deliveryPlan(ids).members.filter(m=>!state.vision[m.account]?.includes(m.temporaryModel||m.model)):[];
 $('#blockHint').textContent=!stream?'正在重连':state.paused?'队列暂停，请先核对任务':writeBlocked?'本项目写入待核对，可先只读讨论':state.refreshing?'正在刷新':active?'本场进行中':busy?'正在发送…':needsConsent?'请核对 Google 设置':!ids.length?'请先点名':'';
 $('#downloadReply').hidden=!writeBlocked||!downloadableReply();
 if(writeBlocked){
  $('#modeLabel').textContent='已识别为执行';
  $('#blockHint').textContent='本项目写入待核对，请查看标题旁的待核对任务';
  $('#send').title=$('#blockHint').textContent;
 }
 if(uploadCount||incompatible.length){
  $('#send').disabled=true;
  $('#blockHint').textContent=uploadCount?'正在上传截图':incompatible.map(m=>mentionName(m.slot)).join('、')+' 不支持图片，请取消点名或移除截图';
 }
 if(candidates.length){
  const info=single&&resumeInfo(single),send=$('#send');
  for(const sel of ['#terms','#turns','#optionsToggle','#temporaryConsent','#googleSetup','#searchOption','#downloadReply'])$(sel).hidden=true;
  expandOptions(false);
  const block=single&&(info.block||adjustmentBlock(single,continuation().text));
  send.disabled=!!(busy||!stream||state.refreshing||state.paused||block);
  send.title=info?info.label+' · '+info.detail:'选择要继续的任务';
  send.setAttribute('aria-label',send.title);
  send.classList.toggle('paid',!!info?.cost);
  send.querySelector('span').textContent=info?.cost?'按量继续':'';
  $('#modeLabel').textContent=info?(single.mode==='execute'?'继续执行 · 可能写入':'继续讨论'):'';
  $('#blockHint').textContent=info?info.block||'沿用原成员和进度':'有多项中断，请选择要继续的任务';
  if(adjusting){
   const live=liveDiscussion(single),label=live?'插话并继续':'调整后继续';
   send.title=label+' · '+info.detail;
   send.setAttribute('aria-label',send.title);send.classList.add('paid');
   send.querySelector('span').textContent=label;
   $('#modeLabel').textContent=single.mode==='execute'?'调整执行 · 可能写入':'调整讨论 · 只读';
   $('#blockHint').textContent=block||(live?'未完成的发言将重答':'沿用原成员和进度')+(info.cost?' · '+info.cost:'');
  }
 }
 $('.mode-strip').hidden=!$('#modeLabel').textContent&&!$('#blockHint').textContent;
 if(!archive)updateSummaryBar(t);
 growInput();
 if(mention&&(archive||mention.value!==input.value))closeMentions();
 $('#compact').hidden=!!archive;
 renderProjectTopics();
 const viewed=archive&&activeProject().threads.find(x=>x.id===archive);
 $('#topic').textContent=archive?(viewed?'历史 · '+topicLabel(viewed):'历史话题'):'项目群聊'+(t.messages.length?' · '+topicLabel(t):'');
 $('#topic').title=topicLabel(viewed||t);
 $('#stop').disabled=!active&&!elsewhere&&!t.messages.some(m=>m.status==='paused');
 $('#stop').title=elsewhere&&!active?'停止项目「'+elsewhere.p.name+'」的本场任务':'停止本场任务和后续轮次';
 $('#newTopic').disabled=!!active||!!archive||busy;
 renderOutbox(t);
 const area=$('#roundStatus');area.replaceChildren();
 if(archive)area.append(el('b','','正在回看历史记录'),el('span','grow'),button('返回当前话题',()=>openTopic(null)));
 else if(active){
  const progress=active.mode==='discuss'?'第 '+Math.min(active.completed+1,active.rounds)+' / '+active.rounds+' 轮':active.members.length>1?'依次执行':'';
  area.append(el('b','',modes[active.mode]+' · '+chatStatus[active.status]),el('span','',progress));
  if(liveDiscussion(active)){
   const hint=active.adjustments?.at(-1);
   area.append(el('span','steer-hint',draftingDuring===active.id?'正在起草下一条消息':hint?'已调整 · '+hint.text.slice(0,28):adjusting?'沿用原成员和轮次':'可直接输入新要求打断讨论'));
   if(!adjusting)area.append(button('插话',()=>selectAdjustment(active),'adjust-task'));
  }
 }
 else if(single&&adjusting){
  area.append(el('span','resume-title',single.text.slice(0,28)),el('b','',resumeInfo(single).label));
  const {review,google}=resumeInfo(single);
  if(review)area.append(button('核对任务',()=>focusStep(review)));
  else if(google&&!googleReady())area.append(button('Google 设置',openGoogleSettings));
 }
 else if(candidates.length){
  for(const m of candidates)area.append(resumeBar(m,true));
 }else{
  for(const m of t.messages.filter(m=>m.status==='paused')){
   area.append(el('span','',m.text.slice(0,18)+' · 第 '+m.completed+' 轮结束'),button('继续第 '+(m.completed+1)+' 轮',()=>continueChat(m)),adjustmentButton(m),button('结束本场',()=>chatAction('chat-stop',m)));
  }
  const latest=t.messages.findLast(m=>interrupted(m)&&!hiddenReminders.has(m.id));
  if(latest&&(latest.rounds>1||latest===t.messages.at(-1)))area.append(resumeBar(latest,false,true));
 }
 if(!archive&&steerId){
  const newTask=single?.mode==='discuss'&&currentMode(continuation().text)==='execute';
  if(newTask){
   $('#modeLabel').textContent='已识别为执行';
   $('#blockHint').textContent=active?'请等本场结束或停止讨论后发送':'请单独发送，原讨论保持只读';
   $('#send').querySelector('span').textContent='暂未发送';
   $('#send').title=$('#blockHint').textContent;
   $('#send').setAttribute('aria-label',$('#send').title);
  }
  area.append(button(newTask?'转为执行草稿':'退出调整',()=>selectAdjustment(null)));
 }
 if(!active&&elsewhere)area.append(button('进行中 · '+elsewhere.p.name,()=>changeProject(elsewhere.p.id)),el('small','','立即停止将中断该项目本场任务'));
 area.hidden=!area.childElementCount;
}
async function chatAction(k,m){
 try{
  await api(k,{project:m?.project??project,threadId:m?.threadId??thread().id,id:m?.id,completed:m?.completed});
  if(k==='thread-new'){archive=null;resetComposer();persistNow(true)}
  await refresh();
 }catch(e){toast(e.message)}
}
function otherActive(){
 for(const p of state.projects){
  const m=p.threads.at(-1).messages.find(x=>['running','stopping'].includes(x.status));
  if(p.id!==project&&m)return {p,m};
 }
}
$('#stop').onclick=()=>{
 const m=thread().messages.find(running)||otherActive()?.m||thread().messages.findLast(m=>m.status==='paused');
 if(m)chatAction('chat-stop',m);
};
$('#newTopic').onclick=()=>{
 if(!state)return;
 const create=()=>{dialog.close();chatAction('thread-new')};
 if(!thread().messages.length&&!input.value&&!shots.length)return create();
 show('开启新话题',el('p','','旧话题保留在历史记录中，不再发送给成员。暂停的讨论将结束，当前草稿会清空。'),button('确认开启',create,'primary'),button('取消',()=>dialog.close()));
};
input.oninput=()=>{
 if(/^[@＠]/.test(input.value.trimStart()))previous=[];
 const live=thread()?.messages.find(liveDiscussion);
 if(!steerId&&live&&draftingDuring!==live.id&&draft().body.trim()&&matchesAudience(live)&&!shots.length)steerId=live.id;
 sendState();suggestMentions();persistSoon();
};
input.onkeydown=e=>{
 if(composing||e.isComposing||e.keyCode===229)return;
 if(e.altKey&&/^[1-4]$/.test(e.key)){e.preventDefault();choose(+e.key);return}
 if(mention){
  if(e.key==='Escape'){e.preventDefault();closeMentions();return}
  if(e.key==='ArrowDown'||e.key==='ArrowUp'){
   e.preventDefault();highlightMention(mention.index+(e.key==='ArrowDown'?1:-1));return;
  }
  if((e.key==='Tab'||e.key==='Enter')&&!e.shiftKey){
   e.preventDefault();pickMention(mention.items[mention.index].id);return;
  }
 }
 if(e.key==='Enter'&&!e.shiftKey){
  if(e.repeat){e.preventDefault();return}
  e.preventDefault();if(!$('#send').disabled)$('#composer').requestSubmit();
  else if(!draft().ids.length&&!resumeCandidates(thread()).length)toast('请先点名成员');
  else if($('#blockHint').textContent)toast($('#blockHint').textContent);
 }
};
$('#ideas').onclick=e=>{
 const b=e.target.closest('button');if(!b)return;
 setNames(draft().ids,b.dataset.idea);
};
let outgoing=null;
function renderOutbox(t){
 const box=$('#outbox');
 const show=outgoing&&!archive&&project===outgoing.project&&t.id===outgoing.threadId&&
  !(outgoing.id?t.messages.some(m=>m.id===outgoing.id):t.messages.length>outgoing.count);
 box.hidden=!show;
 if(!show){box.replaceChildren();return}
 const status=outgoing.id?'已入队，等待任务状态…':'正在发送…';
 if(box.lastChild?.textContent!==status)
  box.replaceChildren(userRequest(outgoing.members,outgoing.text),el('small','',status));
}
$('#composer').onsubmit=async e=>{
 e.preventDefault();
 if(busy||composing||mention||uploadCount||$('#send').disabled)return;
 const candidates=resumeCandidates(thread());
 if(candidates.length===1)return continueChat(candidates[0],true);
 if(candidates.length>1){
  $('#roundStatus .resume-task:enabled')?.focus();
  return toast('请选择要继续的任务，不会重复发送原消息');
 }
 const {ids,body}=draft(),text=body.trim();
 if(!ids.length||!text)return toast('请先点名成员并输入消息');
 if(currentMode(text)!==action){sendState();return}
 const {discussion,multi,rounds,members,google,scope}=deliveryPlan(ids);
 if(google.length&&(!googleReady()||scope!==googleScope||google.some(m=>m.temporaryModel)&&!temporaryCheck.checked)){sendState();return}
 for(const m of members){
  if(account(m.account).stale)return toast('请先刷新 '+displayName(m.slot)+' 的账号');
  if(m.temporaryModel)m.temporaryConfirmed=true;
  else if(!state.access[m.slot].team&&(discussion||personal()||ids.length>1))
   return toast(displayName(m.slot)+' 仅支持模拟项目单人执行，请重新选择');
 }
 for(const m of members)if(m.native&&m.account==='plus')m.search=!discussion&&(searchCheck.indeterminate?!!m.search:searchCheck.checked);
 const payload={project,images:[...shots],direct:!discussion,threadId:thread().id,mode:action,text,members,rounds,pause:multi&&rounds>1&&$('#pause').checked,
  confirmed:true,personalConfirmed:personal(),googleConfirmed:!!google.length&&googleReady(),
  ...(!discussion?{executionRequests:state.chatLimits.executionRequests}:{})};
 const original=input.value;
 outgoing={project,threadId:payload.threadId,members,text,count:thread().messages.length};
 busy=true;sendState();scrollBox.scrollTop=scrollBox.scrollHeight;
 try{
  const result=await api('chat-send',payload);
  outgoing.id=result.id;
  if(project===payload.project&&thread().id===payload.threadId&&input.value===original&&shots.join()===payload.images.join()){
   resetComposer();previous=[...ids];persistNow(true);
  }
  sendState();
  if(!thread().messages.some(m=>m.id===result.id))await refresh();
  if(project===payload.project&&thread().id===payload.threadId&&!archive)scrollBox.scrollTop=scrollBox.scrollHeight;
 }catch(e){
  toast(e instanceof TypeError?'连接中断，请核对历史记录后再决定是否重发':e.message);
 }finally{outgoing=null;busy=false;sendState()}
};
const originalTitle=document.title,alerts=new Set(),notifyButton=$('#notify');
let alertTitle='';
const notificationsOn=()=>window.Notification&&Notification.permission==='granted'&&localStorage.getItem('ws.notifications')==='on';
function paintNotifications(){
 const on=!!notificationsOn();
 notifyButton.setAttribute('aria-pressed',String(on));
 notifyButton.textContent=on?'提醒已开':'提醒';
 notifyButton.title=on?'关闭后台桌面提醒':'开启待审批和任务结束桌面提醒';
}
paintNotifications();
notifyButton.onclick=async()=>{
 if(!window.Notification)return toast('当前浏览器不支持桌面通知，仍会更新标签页标题');
 if(notificationsOn())localStorage.removeItem('ws.notifications');
 else{
  const permission=await Notification.requestPermission();
  if(permission!=='granted')return toast('未获得通知权限，仍会更新标签页标题');
  localStorage.setItem('ws.notifications','on');
 }
 paintNotifications();
};
document.addEventListener('visibilitychange',()=>{
 if(document.hidden)return;
 alertTitle='';document.title=originalTitle;
 for(const n of alerts)n.close();
 alerts.clear();
});
function updateAlerts(prev,next){
 if(!prev||!document.hidden)return;
 const pending=next.approvals.filter(c=>c.mine);
 const fresh=pending.some(c=>!prev.approvals.some(p=>p.id===c.id));
 const messages=s=>s.projects.flatMap(p=>p.threads.at(-1).messages);
 const prior=new Map(messages(prev).map(m=>[m.id,m.status]));
 const ended=messages(next).filter(m=>['failed','stopped','done'].includes(m.status)&&prior.get(m.id)!==m.status);
 const status=pending.length?'待审批':ended.some(m=>m.status!=='done')?'任务未完成':ended.length?'已完成':'';
 if(!status&&alertTitle==='待审批'){alertTitle='';document.title=originalTitle}
 if(!status||(!fresh&&!ended.length))return;
 alertTitle=status;document.title='['+status+'] '+originalTitle;
 if(!notificationsOn()||pending.length&&!fresh)return;
 try{
  const n=new Notification(originalTitle+' · '+status,{body:pending.length?'请回到任务发起窗口核对审批。':'点击查看本次任务结果。',tag:'workstation-'+view});
  alerts.add(n);n.onclose=()=>alerts.delete(n);
  n.onclick=()=>{window.focus();n.close()};
 }catch{ /* 系统通知不可用时保留标题提醒 */ }
}
const loginNotices=new Set();
let version=0,appliedVersion=0,lastFiles='';
async function refresh(){
 const seq=++version;
 try{
  const data=await api('state');if(seq<appliedVersion)return;
  appliedVersion=seq;
  if(!state||state.projects.map(p=>p.id).join()!==data.projects.map(p=>p.id).join())options($('#project'),data.projects.map(p=>[p.id,p.name]),project);
  const initial=!state;
  const projectsChanged=initial||state.projects.length!==data.projects.length;
  updateAlerts(state,data);
  state=data;
  if(projectsChanged)cleanDrafts(localStorage,state.projects);
  const empty=!state.projects.length;
  document.body.classList.toggle('no-project',empty);
  $('#emptyProjects').hidden=!empty;
  if(empty){
   project=null;archive=null;draftId='';dirty=false;treeSeq++;
   resetComposer();feed.replaceChildren();$('#tree').replaceChildren();$('#content').textContent='';
   return;
  }
  if(initial||!activeProject()){
   changeProject(state.projects.some(p=>p.id===requestedProject)?requestedProject:state.projects[0].id);
   fitLayout();
  }
  else if(draftId!==draftKey(project,thread().id)){persistNow();archive=null;restoreDraft()}
  renderSlots();renderApprovals();renderFeed();sendState();previewMinutes();
  const login=state.steps.find(s=>s.status==='review'&&state.executions[s.executionIds?.at(-1)]?.authRequired);
  if(login&&!dialog.open&&!loginNotices.has(login.executionIds.at(-1))){
   loginNotices.add(login.executionIds.at(-1));
   show('需要重新登录',el('p','failure',login.error),el('p','','相关项目暂停写入，原任务不会自动重跑。登录后可先核对现场，再手动重试。'),button('查看任务',()=>focusStep(login),'primary'));
  }
  const key=state.steps.length+':'+Object.values(state.executions).filter(x=>x.ended).length;
  if(lastFiles!==key){lastFiles=key;loadTree()}
 }catch(e){toast(e.message)}
}
// 同一轮准备和流式输出会连续推送更新，合并等待中的状态读取，保留最后一次。
let readingUpdates=false,updatePending=false;
async function refreshUpdates(){
 updatePending=true;
 if(readingUpdates)return;
 readingUpdates=true;
 try{while(updatePending){updatePending=false;await refresh()}}
 finally{readingUpdates=false}
}
async function connect(){
 const conn=$('#conn');
 try{
  const res=await fetch('/api/events',{headers});
  if(res.status===403){stream=false;sendState();conn.textContent='未授权';show('请从启动脚本打开工作站',el('p','','当前窗口没有有效的会话令牌。请双击“启动工作站.cmd”重新打开。'));return}
  if(!res.ok)throw Error();
  stream=true;conn.textContent='已连接';conn.className='online';
  const reader=res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf='';
  for(;;){
   const {value,done}=await reader.read();if(done)break;
   buf+=value;const lines=buf.split('\n\n');buf=lines.pop();
   if(lines.some(l=>l==='data: ready'||l==='data: update'))refreshUpdates();
  }
 }catch{}
 stream=false;sendState();conn.textContent='正在重连';conn.className='';setTimeout(connect,2200);
}
let dirty=false;
function persistSoon(){
 dirty=true;clearTimeout(draftTimer);
 draftTimer=setTimeout(persistNow,300);
}
function persistNow(force=false){
 clearTimeout(draftTimer);
 if(!draftId||(!dirty&&!force))return;
 try{
  if(!state.projects.some(p=>draftId.startsWith('ws_draft:'+p.id+':'))||(!input.value.trim()&&!shots.length))localStorage.removeItem(draftId);
  else localStorage.setItem(draftId,JSON.stringify({text:input.value,steerId,ids:draft().ids,rounds:roundCount.value,pause:$('#pause').checked,images:shots,updated:Date.now()}));
  dirty=false;
 }catch{toast('浏览器存储空间不足，草稿暂未保存')}
}
window.addEventListener('pagehide',()=>persistNow());
document.addEventListener('visibilitychange',()=>{if(document.hidden)persistNow()});
function resetComposer(){
 steerId=null;draftingDuring=null;
 closeMentions();input.value='';previous=[];shots=[];renderShots();searchScope='';
 expandOptions(false);action='discuss';roundCount.value='1';$('#pause').checked=false;
}
function restoredText({text,mode}){
 // 旧版用户手动指定的只读草稿和重填消息不能因取消选择器而升级为写入。
 const {body}=parseDraft(text);
 if(mode!=='discuss'||currentMode(body)!=='execute')return text;
 return text.slice(0,text.length-body.length)+'只读讨论，'+body;
}
function restoreDraft(){
 resetComposer();googleScope='';temporaryCheck.checked=false;
 draftId=draftKey(project,thread().id);dirty=false;
 try{
  const d=JSON.parse(localStorage.getItem(draftId));
  if(!d||typeof d.text!=='string')return;
  input.value=restoredText(d);
  if(thread().messages.some(m=>m.id===d.steerId))steerId=d.steerId;
  // 只转换旧版点选生成的数字前缀，保留正文和只读保护。
  const prefix=input.value.match(/^(?:@[1-4] )+/)?.[0];
  if(prefix){
   const named=prefix.replace(/@([1-4])/g,(_,id)=>mentionName(id))+input.value.slice(prefix.length);
   if(named.length<=input.maxLength)input.value=named;
  }
  previous=!/^[@＠]/.test(d.text.trimStart())&&Array.isArray(d.ids)?d.ids.filter(n=>[1,2,3,4].includes(n)):[];
  if(/^[1-5]$/.test(d.rounds))roundCount.value=String(d.rounds);
  $('#pause').checked=!!d.pause;
  shots=Array.isArray(d.images)?d.images.slice(0,4):[];renderShots();
 }catch{toast('无法读取本话题草稿')}
}
const photoCache=new Map();
const historyPhotos=new IntersectionObserver(entries=>{
 for(const {target,isIntersecting} of entries)if(isIntersecting&&target.isConnected){
  historyPhotos.unobserve(target);target.loadPhoto();
 }
},{root:scrollBox,rootMargin:'400px'});
function photo(id,removable=false){
 const wrap=el('div','photo'),owner=project,key=owner+':'+id;
 const pending=el('small','','加载中');wrap.append(pending);
 wrap.loadPhoto=()=>{
  if(!photoCache.has(key)){
   const result=api('attachment?project='+encodeURIComponent(owner)+'&id='+encodeURIComponent(id));
   photoCache.set(key,result);
   if(photoCache.size>10)photoCache.delete(photoCache.keys().next().value);
  }
  photoCache.get(key).then(pic=>pending.replaceWith(showBitmap(pic.src,pic.name))).catch(()=>{
   photoCache.delete(key);pending.textContent='截图不可用';
  });
 };
 if(removable)wrap.loadPhoto();else historyPhotos.observe(wrap);
 if(removable){
  const del=button('×',()=>{shots=shots.filter(x=>x!==id);renderShots();persistSoon();sendState()},'remove-shot');
  del.setAttribute('aria-label','移除截图');wrap.append(del);
 }
 return wrap;
}
function renderShots(){
 const bar=$('#shots');bar.hidden=!shots.length;
 bar.replaceChildren(...shots.map(id=>photo(id,true)));
}
async function upload(files){
 if(!draftId||archive||busy||!files.length)return;
 const key=draftId,owner=project;
 if(files.length+shots.length+uploadCount>4)return toast('每条消息最多 4 张截图');
 if(files.some(f=>!['image/png','image/jpeg','image/webp'].includes(f.type)||!f.size||f.size>8388608))return toast('请使用单张不超过 8 MB 的 PNG、JPG 或 WebP');
 uploadCount+=files.length;sendState();
 try{
  for(const f of files){
   if(key!==draftId)break;
   const res=await fetch('/api/attachment?project='+encodeURIComponent(owner)+'&name='+encodeURIComponent(f.name),{method:'POST',headers:{...headers,'content-type':f.type},body:f});
   const info=await res.json();if(!res.ok)throw Error(info.error);
   if(key!==draftId)break;
   shots.push(info.id);renderShots();persistSoon();
  }
 }catch(e){toast(e.message)}
 finally{uploadCount-=files.length;sendState();input.focus()}
}
$('#attach').onclick=()=>$('#photoFile').click();
$('#photoFile').onchange=e=>{upload([...e.target.files]);e.target.value=''};
$('#composer').onpaste=e=>{
 const images=[...e.clipboardData.files].filter(f=>f.type.startsWith('image/'));
 if(images.length){e.preventDefault();upload(images)}
};
const composer=$('#composer');
composer.ondragover=e=>{if(e.dataTransfer.types.includes('Files')){e.preventDefault();composer.classList.add('dropping')}};
composer.ondragleave=e=>{if(!composer.contains(e.relatedTarget))composer.classList.remove('dropping')};
composer.ondrop=e=>{e.preventDefault();composer.classList.remove('dropping');upload([...e.dataTransfer.files])};

function follow(slot,text){
 const fill=()=>{
  dialog.close();archive=null;resetComposer();
  setNames([slot],text);input.setSelectionRange(input.value.length,input.value.length);
 };
 if(input.value.trim()||shots.length)show('替换当前草稿？',el('p','','只填入追问，不自动发送。'),button('替换草稿',fill,'primary'),button('取消',()=>dialog.close()));
 else fill();
}
function addInvites(item,m){
 if(archive||m.summaryTarget||m.mode!=='discuss'||m.status!=='done'||state.paused||state.refreshing||
   state.steps.some(s=>['queued','running'].includes(s.status))||
   state.projects.some(p=>p.threads.at(-1).messages.some(running)))return;
 const choices=state.slots.filter(s=>{
  const a=account(s.account);
  return !m.members.some(x=>x.slot===s.id)&&!a.stale&&a.models.includes(s.model)&&state.access[s.id].team&&!state.dispatchBlocks?.[a.id]&&(!activeProject().linked||s.native);
 });
 if(!choices.length)return;
 const row=el('div','invites','请其他成员补充');
 for(const s of choices){
  const b=button('',()=>follow(s.id,'请结合上面的讨论给出你的补充意见或不同看法。'));
  b.title=displayName(s.id)+' · '+s.model+(account(s.account).paid?' · 按量':'');
  b.setAttribute('aria-label','请 '+displayName(s.id)+' 补充');b.append(avatar(s.id),document.createTextNode(displayName(s.id)+(account(s.account).paid?' 按量':'')));row.append(b);
 }
 item.prepend(row);
}
let waitingForMinutes=null,contextThread,contextSize;
function updateSummaryBar(t){
 const count=t.messages.filter(m=>!m.summaryTarget).length;
 if(contextThread!==t){
  contextSize=estimateContext(t,state.steps,state.executions);contextThread=t;
 }
 const size=contextSize;
 $('#contextSize').textContent='约 '+Math.ceil(size/1024)+' KB';
 $('#compact').classList.toggle('near',size>state.chatLimits.bytes*.8);
 $('#compact').disabled=count<4||busy||state.paused||!!state.refreshing||t.messages.some(m=>running(m)||m.status==='paused');
 $('#compact').title='估算话题文本量，普通上下文上限 36 KB。'+(count<4?'至少需要 4 条用户消息。':'选择成员只读整理纪要。');
}
$('#compact').onclick=()=>{
 const t=thread(),owner=project,choose=el('select'),hint=el('p'),settings=button('前往账号与额度',openGoogleSettings);
 const slots=state.slots.filter(s=>!account(s.account).stale&&!state.dispatchBlocks?.[s.account]&&state.access[s.id].team&&account(s.account).models.includes(s.model)&&(!personal()||!activeProject().linked||s.native)).sort((a,b)=>Number(account(a.account).paid)-Number(account(b.account).paid));
 options(choose,[['','请选择一位成员'],...slots.map(s=>[s.id,displayName(s.id)+' · '+s.model+(account(s.account).paid?' · 按量':' · 订阅')])],'');
 const start=button('生成纪要',async()=>{
  const id=Number(choose.value),s=slots.find(s=>s.id===id);
  if(!s||t.id!==thread().id||project!==owner)return toast('话题已切换，请重新选择');
  const a=account(s.account);
  if(s.account==='agy'&&!googleReady()){choose.onchange();return}
  start.disabled=true;
  try{
   const result=await api('chat-send',{summaryRequest:true,project,threadId:t.id,mode:'discuss',text:'整理纪要',rounds:1,
    confirmed:true,personalConfirmed:personal(),googleConfirmed:s.account==='agy'&&googleReady(),
    members:[{...s,slot:id,identity:a.identity,externalConfirmed:true,billingConfirmed:!!a.paid}]});
   waitingForMinutes={id:result.id,threadId:t.id};dialog.close();await refresh();
  }catch(e){hint.textContent=e.message;start.disabled=false}
 },'primary');
 choose.onchange=()=>{
  const s=slots.find(x=>x.id===Number(choose.value)),a=s&&account(s.account);
  settings.hidden=a?.id!=='agy'||googleReady();start.disabled=!s||!settings.hidden;
  hint.textContent=a?.paid?(a.id==='dsh'?'Harness 按实际用量计费。':'按量生成，本次最多 5 次 API 请求。'):'仅在点击生成后发起一次只读任务。';
  start.textContent=a?.paid?'按量生成纪要':'生成纪要';
 };
 choose.onchange();
 show('压缩上下文',el('p','','将话题文字和文件变更摘要发给所选成员，使用本项目只读权限。长记录会节选，原图不会重发。确认纪要后才替换后续对话的历史上下文。'),choose,hint,settings,start);
};
function previewMinutes(){
 if(!waitingForMinutes||dialog.open||thread().id!==waitingForMinutes.threadId)return;
 const proposal=thread().messages.find(m=>m.id===waitingForMinutes.id);
 if(!proposal||running(proposal))return;
 waitingForMinutes=null;
 if(proposal.status==='done'&&proposal.summaryBase===(thread().summaryVersion||0))editMinutes(proposal);
}
function editMinutes(proposal){
 const t=thread(),owner=project,box=el('textarea','minutes-edit'),error=el('p','failure');
 box.value=proposal?replyNames(state.executions[state.steps.find(s=>s.id===proposal.stepIds[0])?.executionIds.at(-1)]?.answer||''):t.summary;
 const save=button('确认启用纪要',async()=>{
  save.disabled=true;
  try{
   await api('summary-save',{id:proposal?.id,version:t.summaryVersion||0,text:box.value,confirmed:true,threadId:t.id,project:owner});
   dialog.close();await refresh();toast('纪要已启用，原始消息仍保留');
  }catch(e){save.disabled=false;error.textContent=e.message}
 },'primary');
 show('核对话题纪要',el('p','','仅影响之后发送的上下文。可修改后启用，最多 12 KB。'),box,error,save,button('取消',()=>dialog.close()));
 dialog.classList.add('wide');
}

loadPictures().finally(connect);

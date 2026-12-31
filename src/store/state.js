import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {canonical,inside,overlap} from '../safety/write-queue.js';
import {scopes,tiers} from '../safety/policy-gate.js';
import {initThreads,newThread} from '../orchestrator/chat.js';
import {fileURLToPath} from 'node:url';
import {bitmap} from '../safety/image.js';

const fallback=[
 {id:'plus',name:'ChatGPT Plus',engine:'Codex',models:['gpt-6.1-sol','gpt-6.1-terra','gpt-6.2-sol','gpt-6.2-astra','gpt-6.3-astra']},
 {id:'dsh',name:'DeepSeek 本机',engine:'DeepSeek',models:['deepseek-v4-flash'],paid:true}
];
const seed={
 'docs/note.md':'# 仿真实验记录\n\n目标：读取样本，核对计算结果。\n\n## 输入\nraw_data/input.csv\n\n## 输出\n将计算结果写入 outputs/ 目录。\n',
 'raw_data/input.csv':'t,value\n0,2\n1,4\n2,6\n',
 'src/sim.py':'from pathlib import Path\nimport csv\nroot = Path(__file__).resolve().parent.parent\n# 读取样本，计算 value 列的和\n'
};
export function initStore(home,tmp,library=path.join(tmp,'工作站项目')){
 fs.mkdirSync(home,{recursive:true});
 const file=path.join(home,'state.json');
 let data;
 if(fs.existsSync(file)){
  data=JSON.parse(fs.readFileSync(file,'utf8'));
  if(data.version===1){
   fs.copyFileSync(file,path.join(home,'state-v1-'+randomUUID()+'.bak'),fs.constants.COPYFILE_EXCL);
   const next={};
   for(const step of data.steps){
    const old=data.executions[step.id];
    step.executionIds=[];
    if(!old)continue;
    const id=old.id||randomUUID();
    if(Object.hasOwn(next,id))throw Error('执行记录编号重复，已保留旧版文件');
    next[id]={...old,id,stepId:step.id,status:step.status,error:step.error,account:step.account,model:step.model,legacy:true};
    step.executionIds.push(id);
   }
   data.executions=next;data.version=2;
  }
  if(data.version!==2)throw Error('工作站数据版本不匹配');
  for(const step of data.steps)if(['running','queued','waiting'].includes(step.status)){
   if(step.chatId&&step.status==='queued'){
    step.status='cancelled';step.error='服务重启，此步未派发';continue;
   }
   const ex=data.executions[step.executionIds?.at(-1)];
   if(step.status==='running'&&ex&&!ex.ended){
    ex.status='review';ex.error='服务异常退出，执行未完成';
   }
   step.status='review';step.error='上次服务退出时任务尚未完成，未自动重跑';
  }
 }
 // root 为 null 表示已主动移除示例，不再因临时目录清理而重新生成。
 if(!data||(data.root!==null&&!fs.existsSync(data.root))){
  const root=fs.mkdtempSync(path.join(tmp,'ws-stage1-'));
  for(const d of ['docs','raw_data','src','outputs'])fs.mkdirSync(path.join(root,d));
  for(const [name,text] of Object.entries(seed))fs.writeFileSync(path.join(root,name),text,{flag:'wx'});
  fs.chmodSync(path.join(root,'raw_data/input.csv'),0o444);
  const slots=['plus','dsh','plus','plus'].map((account,i)=>({id:i+1,name:'成员 '+(i+1),account,model:i===2?'gpt-6.2-sol':i===3?'gpt-6.1-terra':fallback.find(a=>a.id===account).models[0]}));
  if(data)for(const step of data.steps)if(['demo','src'].includes(step.project))step.archived=true;
  function priorThreads(id){
   const threads=data?.projects.find(p=>p.id===id)?.threads||[];
   for(const t of threads)t.archived=true;
   return [...threads,newThread()];
  }
  const personal=data?.projects.filter(p=>p.kind==='personal')||[];
  data={version:2,accounts:data?.accounts,root,slots:data?.slots??slots,steps:data?.steps??[],executions:data?.executions??{},projects:[
    {id:'demo',name:'仿真实验',threads:priorThreads('demo'),dir:root},{id:'src',name:'仿真实验 / src',threads:priorThreads('src'),dir:path.join(root,'src')},...personal]};
 }
 data.accounts??=structuredClone(fallback);
 if(!data.accounts.some(a=>a.id==='sub2api'))data.accounts.push({id:'sub2api',name:'Codex · Sub2API',engine:'Codex / Sub2API',models:[],paid:true});
 if(!data.accounts.some(a=>a.id==='dsapi'))data.accounts.push({id:'dsapi',name:'DeepSeek · 官方 API',engine:'DeepSeek / 受控工具',models:[],paid:true});
 if(!data.accounts.some(a=>a.id==='agy'))data.accounts.push({id:'agy',name:'Antigravity · Google AI Pro',engine:'Antigravity',models:[]});
 for(const slot of data.slots)if(slot.account==='plus'){
  slot.effort??='medium';slot.environment??='standard';
 }
 for(const p of data.projects){
  initThreads(p);
  p.testOnly=p.kind!=='personal';p.scope=scopes[p.linked?'native':p.testOnly?p.id:'personal'];
 }
 function validName(name){
  if(typeof name!=='string'||!/^[-_a-z0-9\u4e00-\u9fff]{1,40}$/i.test(name)||/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(name))
   throw Error('项目名请用 1 至 40 个汉字、字母、数字、短横线或下划线，避开系统保留名');
 }
 function folderKey(dir){
  const stat=fs.lstatSync(dir,{bigint:true});
  if(!stat.isDirectory()||stat.isSymbolicLink()||canonical(dir)!==path.resolve(dir).toLowerCase())throw Error('项目目录或上级路径异常');
  return stat.dev+'-'+stat.ino;
 }
 function checkDirectory(dir){
  if(typeof dir!=='string'||!/^[A-Za-z]:[\\/]/.test(dir)||/[:*?"<>|\x00-\x1f]/.test(dir.slice(2)))throw Error('请填写本机绝对目录路径');
  const full=path.resolve(dir);
  if(full===path.parse(full).root||full.split(path.sep).slice(1).some(n=>n.startsWith('.')||/[ .]$/.test(n)))throw Error('请使用独立工程目录');
  const key=folderKey(full),user=process.env.USERPROFILE;
  const inTemp=fs.existsSync(tmp)&&inside(canonical(tmp),canonical(full))&&canonical(tmp)!==canonical(full);
  const denied=[home,process.env.SystemRoot,process.env.ProgramFiles,process.env['ProgramFiles(x86)'],process.env.ProgramData,!inTemp&&process.env.LOCALAPPDATA,process.env.APPDATA,
   fileURLToPath(new URL('../../',import.meta.url)),...(user?['.codex','.ssh','.aws','.gemini',...(inTemp?[]:['AppData']),'AppData/Local/PersonalWorkstation'].map(n=>path.join(user,n)):[])];
  if(user&&inside(canonical(full),canonical(user))||denied.some(d=>d&&fs.existsSync(d)&&overlap(full,d)))throw Error('与系统或工作站受保护目录重叠');
  return {full,key};
 }
 function openProject({dir,confirmed}){
  if(confirmed!==true)throw Error('请确认登记目录');
  const {full,key}=checkDirectory(dir);
  const existing=data.projects.find(p=>p.key===key&&p.dir.toLowerCase()===full.toLowerCase());
  for(const other of data.projects){
   if(other.removed||other===existing)continue;
   if(fs.existsSync(other.dir)&&overlap(full,other.dir))throw Error('与已有项目重叠，请直接选择该项目');
  }
  if(existing){delete existing.removed;return {id:existing.id,dir:existing.dir}}
  const name=path.basename(full);
  const p={id:'local-'+randomUUID(),name:data.projects.some(x=>x.name===name)?full:name,dir:full,key,kind:'personal',linked:true,testOnly:false,scope:scopes.native};
  initThreads(p);data.projects.push(p);return {id:p.id,dir:full};
 }
 function addProject({name,confirmed}){
  validName(name);
  if(confirmed!==true||tiers.plus!=='B')throw Error('请先确认个人项目使用范围');
  if(!fs.existsSync(library))fs.mkdirSync(library);
  if(data.projects.some(p=>!p.removed&&p.linked&&inside(path.resolve(p.dir).toLowerCase(),path.resolve(library).toLowerCase())))throw Error('新目录位于已登记项目内');
  folderKey(library);
  const dir=path.join(library,name);
  if(data.projects.some(p=>p.name.toLowerCase()===name.toLowerCase())||fs.existsSync(dir))throw Error('同名项目或目录已存在，未覆盖');
  fs.mkdirSync(dir);
  for(const part of ['docs','src','raw_data','outputs'])fs.mkdirSync(path.join(dir,part));
  const p={id:'local-'+randomUUID(),name,dir,kind:'personal',key:folderKey(dir),testOnly:false,scope:scopes.personal};
  initThreads(p);data.projects.push(p);
  return {id:p.id,dir};
 }
 const save=()=>{
  const next=file+'.'+randomUUID()+'.tmp';
  fs.writeFileSync(next,JSON.stringify(data),{flag:'wx',mode:0o600,flush:true});
  // Windows 偶发短暂占用时只重试原子替换，同一临时文件、同一状态，不重跑任务。
  for(let attempt=0;;attempt++){
   try{fs.renameSync(next,file);break}
   catch(e){
    if(e.code!=='EBUSY'||attempt>=4)throw e;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,10*2**attempt);
   }
  }
 };
 function project(id){
  const p=data.projects.find(x=>x.id===id&&!x.removed);
  if(p?.kind==='personal'){
   if(p.linked){if(checkDirectory(p.dir).key!==p.key)throw Error('登记目录身份变化，请核对');return p}
   validName(p.name);folderKey(library);
   if(!/^local-[a-f0-9-]{36}$/.test(id)||p.dir!==path.join(library,p.name)||folderKey(p.dir)!==p.key)throw Error('个人项目目录不匹配，请核对原件');
   return p;
  }
  if(!data.root)throw Error('请选择有效项目');
  if(!p||!['demo','src'].includes(id))throw Error('请选择测试项目');
  if(!/^ws-stage1-[a-zA-Z0-9]{6}$/.test(path.basename(data.root))||canonical(path.dirname(data.root))!==canonical(tmp))throw Error('仅允许工作站专用测试目录');
  if(p.dir!==(id==='demo'?data.root:path.join(data.root,'src'))||fs.lstatSync(data.root).isSymbolicLink()||fs.lstatSync(p.dir).isSymbolicLink()||!inside(canonical(data.root),canonical(p.dir)))throw Error('项目路径异常，已阻止访问');
  return p;
 }
 save();
 return {data,save,project,addProject,openProject};
}

export function tree(dir){
 const files=[];
 function walk(root,depth){
  if(depth>7||files.length>=400)return;
  for(const entry of fs.readdirSync(root,{withFileTypes:true}).sort((a,b)=>Number(b.isDirectory())-Number(a.isDirectory())||a.name.localeCompare(b.name))){
   if(entry.isSymbolicLink()||entry.name.startsWith('.')||['__pycache__','node_modules'].includes(entry.name))continue;
   if(files.length>=400)return;
   const full=path.join(root,entry.name);
   const name=path.relative(dir,full).split(path.sep).join('/');
   if(!inside(canonical(dir),canonical(full)))continue;
   const stat=fs.statSync(full);
   if(entry.isDirectory()){files.push({name,folder:true});walk(full,depth+1)}
   else if(entry.isFile()&&stat.nlink===1)files.push({name,size:stat.size,modified:stat.mtimeMs});
  }
 }
 walk(dir,0);return files;
}
export function preview(dir,name){
 const item=tree(dir).find(x=>!x.folder&&x.name===name);
 if(!item)throw Error('文件不存在或禁止访问');
 const target=path.join(dir,name);
 if(!inside(canonical(dir),canonical(target)))throw Error('文件超出测试目录');
 if(/\.(png|jpe?g)$/i.test(name)){
  const image=bitmap(target,item);
  if(!image)throw Error('图片无效或超过预览限制（6 MiB、1600 万像素、单边 8192）');
  return {name,image};
 }
 if(item.size>128*1024||!/\.(txt|md|csv|py|m|js|json|ts|svg|html|log|css|xml|cpp|h|c|yaml|yml)$/i.test(name))throw Error('仅预览 128 KB 以内的文本文件');
 return {name,text:fs.readFileSync(target,'utf8')};
}

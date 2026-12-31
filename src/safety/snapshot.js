import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {canonical,inside} from './write-queue.js';
import {writable,scopes} from './policy-gate.js';
import {lineDiff} from './diff.js';
import {bitmap} from './image.js';

export const threshold=50*1024*1024;
export const reserve=64*1024*1024;
const excluded=new Set(['node_modules','__pycache__','.venv','.git']);
// 仅识别工作站临时运行目录下的浏览器用户数据。普通 outputs 文件仍完整备份。
const browserProfile=/^outputs\/ws-dev-[a-z0-9]{6}\/(?:Google\/Chrome|Microsoft\/Edge)\/User Data$/i;
const underProfile=(profiles,name)=>profiles?.some(root=>name===root||name.startsWith(root+'/'));
const isFile=(name)=>fs.lstatSync(name,{throwIfNoEntry:false});
export function freeSpace(dir){
 const stat=fs.statfsSync(dir);return stat.bavail*stat.bsize;
}
export function budget(dir,bytes,free=freeSpace){
 if(free(dir)<bytes+reserve)throw Error('磁盘空间不足，已停止写入并保留原件');
}
function hash(file){
 const fd=fs.openSync(file,'r'),h=createHash('sha256'),buf=Buffer.allocUnsafe(64*1024);
 try{let n;while((n=fs.readSync(fd,buf,0,buf.length,null)))h.update(buf.subarray(0,n));return h.digest('hex')}
 finally{fs.closeSync(fd)}
}
function fileInfo(file,name){
 const st=isFile(file);
 if(!st)return null;
 if(!st.isFile()||st.isSymbolicLink()||st.nlink!==1)throw Error('拒绝链接或特殊文件 '+name);
 return {name,size:st.size,hash:hash(file)};
}
export function checked(root,name,create=false){
 if(!name||name.includes('\\')||path.isAbsolute(name))throw Error('路径无效');
 const base=canonical(root);
 if(isFile(root).isSymbolicLink())throw Error('不接受目录链接');
 const parts=name.split('/');let dir=root;
 for(const [index,part] of parts.entries()){
  if(!part||part.startsWith('.')||/[.: ]$|[:<>?"*|\x00-\x1f]/.test(part)||/^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(part)||excluded.has(part.toLowerCase()))throw Error('禁止访问 '+name);
  dir=path.join(dir,part);
  const stat=isFile(dir);
  if(stat?.isSymbolicLink())throw Error('路径越界 '+name);
  if(stat){
   const real=canonical(dir);
   if(!inside(base,real))throw Error('路径越界 '+name);
   if(path.basename(real)!==part.toLowerCase())throw Error('禁止路径别名 '+name);
  }
  if(index<parts.length-1){
   if(stat&&!stat.isDirectory())throw Error('路径类型发生变化 '+name);
   if(!stat&&create)fs.mkdirSync(dir);
  }
 }
 return dir;
}
export function verifyRoot(dir,protectedRoots){
 const root=canonical(dir);
 if(isFile(dir).isSymbolicLink())throw Error('项目不能是链接');
 for(const other of protectedRoots){
  const p=canonical(other);
  if(inside(root,p)||inside(p,root))throw Error('项目与受保护目录重叠');
 }
}
function inventory(root,light=false,originalFolders=[]){
 const files=[],folders=[],skipped=[],names=new Set();
 const walk=(base,prefix,depth)=>{
  if(depth>24||files.length+folders.length>10000)throw Error('目录超出当前测试范围');
  for(const f of fs.readdirSync(base,{withFileTypes:true})){
   const name=prefix+f.name,target=path.join(base,f.name),key=name.toLowerCase();
   if(names.has(key))throw Error('路径别名冲突 '+name);names.add(key);
   if(f.isSymbolicLink())throw Error('不允许链接 '+name);
   // 原生任务未能完成扫描时，只读副本不进入它在 outputs 下新建的目录。
   // 仅比对已验证的旧基线，原项目的核对、写入和回滚仍使用完整扫描。
   if(f.isDirectory()&&prefix.toLowerCase()==='outputs/'&&originalFolders.some(set=>!set.has(key))){
    skipped.push(name);continue;
   }
   if(f.name.startsWith('.')||excluded.has(f.name.toLowerCase())){skipped.push(name);continue}
   if(f.isDirectory()){folders.push(name);walk(target,name+'/',depth+1)}
   else if(f.isFile()){
    if(light&&fs.statSync(target).size>threshold){skipped.push(name);continue}
    files.push(fileInfo(target,name));
   }
   else throw Error('文件类型无法保护 '+name);
  }
 };
 walk(root,'',0);return {files,folders,skipped};
}
// 排除项不复制到任务副本。已有文件随原始样本一起只读打开，无法保护时停止派发。
function protectExcluded(dir,names,locks){
 let count=0;
 function walk(file,depth){
  if(depth>32||++count>10000)throw Error('排除目录超过只读保护上限，已停止派发');
  const stat=fs.lstatSync(file);
  if(stat.isSymbolicLink())throw Error('排除目录含链接，无法保护');
  if(stat.isDirectory()){
   for(const child of fs.readdirSync(file))walk(path.join(file,child),depth+1);
  }else if(stat.isFile())locks.push(file);
  else throw Error('排除项无法保护');
 }
 for(const name of names)walk(path.join(dir,name),0);
}
function gitState(root){
 const gitDir=path.join(root,'.git');
 if(!isFile(gitDir))return null;
 const headFile=path.join(gitDir,'HEAD');
 if(!isFile(gitDir).isDirectory()||isFile(gitDir).isSymbolicLink())throw Error('仅支持独立 Git 测试仓库');
 if(!fileInfo(headFile,'Git HEAD')||fs.statSync(headFile).size>4096)throw Error('Git HEAD 文件异常');
 const cmd=(...args)=>execFileSync('git',['--no-optional-locks','-c','core.fsmonitor=false','-c','core.hooksPath=NUL',...args],
 {cwd:root,env:{...process.env,GIT_OPTIONAL_LOCKS:'0',GIT_TERMINAL_PROMPT:'0'},encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','pipe'],timeout:15000});
 const index=fileInfo(path.join(gitDir,'index'),'index');
 let head;
 try{head=cmd('rev-parse','--verify','HEAD').trim()}catch{head='unborn:'+cmd('symbolic-ref','HEAD').trim()}
 return {head,ref:fs.readFileSync(headFile,'utf8').trim(),status:cmd('status','--porcelain=v1','-uall'),index:index?.hash??null};
}
function copyVerified(src,dst,expected){
 fs.copyFileSync(src,dst,fs.constants.COPYFILE_EXCL);
 if(hash(dst)!==expected)throw Error('文件在复制期间发生变化，已中止');
}
function baseDir(home,id){
 if(!/^[0-9a-f-]{36}$/i.test(id))throw Error('无效执行编号');
 const parent=path.join(home,'snapshots');
 return checked(parent,id);
}
function blob(home,id,phase,name,create=false){
 return checked(baseDir(home,id),phase+'/'+name,create);
}
function workPath(tmp,ex){
 if(!/^ws-copy-[a-z0-9]{6}$/i.test(ex.workName))throw Error('无效副本编号');
 const work=path.join(tmp,ex.workName);
 if(!isFile(work)?.isDirectory()||isFile(work).isSymbolicLink()||!inside(canonical(tmp),canonical(work)))throw Error('任务副本缺失或路径改变');
 return work;
}
const versionOf=(inv,git)=>createHash('sha256').update(JSON.stringify([inv.files,inv.folders,git])).digest('hex');
function visibleInventory(dir,scope,originalFolders){
 const inv=inventory(dir,scope===scopes.native,originalFolders);
 if(scope===scopes.personal){
  const allowed=name=>['docs','src','raw_data','outputs'].includes(name.split('/')[0].toLowerCase());
  inv.files=inv.files.filter(f=>allowed(f.name));
  inv.folders=inv.folders.filter(allowed);
 }
 return inv;
}
export function verifyReviewVersion(dir,scope,ex){
 if(versionOf(visibleInventory(dir,scope),gitState(dir))!==ex.snapshot.version)
  throw Error('汇审期间项目版本发生变化，请重新核对');
}
export function prepare({native=false,readOnly=false,dir,home,tmp,ex,scope,free=freeSpace,projectRoot=dir,pendingScans=[]}){
 verifyRoot(dir,[home]);
 verifyRoot(projectRoot,[home]);
 if(!inside(canonical(projectRoot),canonical(dir)))throw Error('项目目录关系异常');
 const direct=native&&!readOnly;
 const originalFolders=native&&readOnly?pendingScans.map(old=>new Set(baseline(home,old).folders.map(f=>f.toLowerCase()))):[];
 const inv=visibleInventory(dir,scope,originalFolders),git=gitState(dir);
 const profiles=native?inv.folders.filter(name=>browserProfile.test(name)):[];
 const held=name=>underProfile(profiles,name);
 const small=inv.files.filter(f=>f.size<=threshold&&!held(f.name));
 const bytes=small.reduce((s,f)=>s+f.size,0);
 budget(home,bytes*2,free);budget(tmp,bytes*2,free);
 const parent=path.join(home,'snapshots');fs.mkdirSync(parent,{recursive:true});
 if(isFile(parent).isSymbolicLink())throw Error('备份目录异常');
 const folder=baseDir(home,ex.id);fs.mkdirSync(folder);
 const work=direct?dir:fs.mkdtempSync(path.join(tmp,'ws-copy-'));
 const locks=[],readonly=[];
 if(!native)protectExcluded(dir,inv.skipped,locks);
 if(projectRoot!==dir){
  const inputs=fs.readdirSync(projectRoot).filter(n=>scopes.demo.readonly.includes(n.toLowerCase()));
  protectExcluded(projectRoot,inputs,locks);
 }
 if(!native)protectExcluded(parent,fs.readdirSync(parent).filter(n=>n!==ex.id),locks);
 if(!direct)for(const d of inv.folders)if(!held(d))fs.mkdirSync(checked(work,d,true),{recursive:true});
 for(const f of inv.files){
  // inventory 已递归拒绝链接、特殊文件及重名项。保留原件锁和版本指纹，不将浏览器配置复制到任务中。
  if(held(f.name)){
   const file=path.join(dir,f.name);
   const absolute=path.resolve(file);
   if(canonical(file)!==(process.platform==='win32'?absolute.toLowerCase():absolute))throw Error('浏览器数据路径已变化');
   locks.push(file);continue;
  }
  const src=checked(dir,f.name);
  if(f.size>threshold){readonly.push(f.name);locks.push(src);continue}
  const saved=blob(home,ex.id,'before',f.name,true);
  copyVerified(src,saved,f.hash);locks.push(saved);
  if(direct)continue;
  const dest=checked(work,f.name,true);copyVerified(saved,dest,f.hash);
  if(readOnly||!writable(f.name,scope)){
   readonly.push(f.name);locks.push(src,dest);fs.chmodSync(dest,0o444);
  }
 }
 if(git?.index){
  const saved=path.join(folder,'git-index');
  copyVerified(path.join(dir,'.git','index'),saved,git.index);locks.push(saved);
 }
 const manifest={files:inv.files,folders:inv.folders,git,readonly,excluded:inv.skipped,scope,profiles};
 const baselineFile=path.join(folder,'baseline.json');
 fs.writeFileSync(baselineFile,JSON.stringify(manifest),{flag:'wx',flush:true});locks.push(baselineFile);
 const runtime=path.join(home,'runtime.json');if(isFile(runtime))locks.push(runtime);
 const lockFile=path.join(folder,'lease.txt');
 fs.writeFileSync(lockFile,locks.join('\n'),{flag:'wx',flush:true});
 ex.snapshot={version:versionOf(inv,git),scope,readonly,excluded:[...inv.skipped,...profiles],git,baselineHash:hash(baselineFile)};
 if(direct){ex.direct=true;ex.snapshot.direct=true}
 else ex.workName=path.basename(work);
 ex.scanPending=true;
 return {work,lockFile};
}
function baseline(home,ex){
 const file=path.join(baseDir(home,ex.id),'baseline.json');
 if(fileInfo(file,'基线')?.hash!==ex.snapshot.baselineHash)throw Error('基线校验失败，请保留现场');
 return JSON.parse(fs.readFileSync(file,'utf8'));
}
export function checkHandoff(home,ex,selected){
 const hashes=new Map(baseline(home,ex).files.map(f=>[f.name.toLowerCase(),f.hash]));
 for(const {name,hash} of selected){
  if((hashes.get(name.toLowerCase())??null)!==hash)throw Error('交接文件与已选版本不一致，请核对 '+name);
 }
}
export function collect({dir,tmp,home,ex,free=freeSpace}){
 const work=ex.direct?dir:workPath(tmp,ex),base=baseline(home,ex);
 const prior=new Map(base.files.map(f=>[f.name,f])),after=inventory(work,!!ex.direct);
 const post=new Map(after.files.map(f=>[f.name,f]));
 const changes=[],items=[],readonly=new Set(base.readonly);
 const names=new Set([...prior.keys(),...post.keys()]);
 const seen=new Set();
 if(ex.direct){
  const beforeNames=new Set(base.files.map(f=>f.name.toLowerCase()));
  const afterNames=new Set(after.files.map(f=>f.name.toLowerCase()));
  const mixed=[...base.excluded.filter(n=>afterNames.has(n.toLowerCase())),...after.skipped.filter(n=>beforeNames.has(n.toLowerCase()))];
  if(mixed.length)ex.snapshot.outside=mixed;
  const git=gitState(dir);
  ex.snapshot.afterGit=git;
  ex.snapshot.gitChanged=base.git?.index!==git?.index||base.git?.head!==git?.head||base.git?.ref!==git?.ref;
  ex.snapshot.createdFolders=after.folders.filter(f=>!base.folders.includes(f));
  ex.snapshot.removedFolders=base.folders.filter(f=>!after.folders.includes(f));
 }
 for(const name of names){
  const protectedProfile=underProfile(base.profiles,name);
  if(protectedProfile&&!ex.direct&&!post.has(name))continue;
  if(ex.direct&&(base.excluded.includes(name)||after.skipped.includes(name)))continue;
  if(seen.has(name.toLowerCase()))throw Error('拒绝仅大小写不同的变更 '+name);
  seen.add(name.toLowerCase());
  const a=prior.get(name),b=post.get(name);
  if(a?.size>threshold&&!b)continue;
  if(a?.hash===b?.hash)continue;
  const kind=!a?'新增':!b?'删除':'修改';
  const blocked=protectedProfile||readonly.has(name)||!writable(name,base.scope)||
    (b?.size>threshold&&!name.startsWith(base.scope.output+'/'));
  const current=fileInfo(checked(dir,name),name);
  const item={name,kind,before:a||null,after:b||null,blocked,conflict:current?.hash!==(ex.direct?b:a)?.hash,status:ex.direct?'applied':'pending'};
  if(b&&!blocked){
   budget(home,b.size,free);
   const dst=blob(home,ex.id,'after',name,true);
   if(!isFile(dst))copyVerified(checked(work,name),dst,b.hash);
   else if(fileInfo(dst,name)?.hash!==b.hash)throw Error('候选内容已变化，请核对现场');
  }
  items.push(item);changes.push({name,kind});
 }
 ex.snapshot.items=items;ex.snapshot.ignored=after.skipped;
 ex.changes=changes;ex.scanPending=false;
}
function readVersion(file,info){
 if(!info)return '';
 if(info.size>128*1024)return null;
 const current=fileInfo(file,info.name);
 if(current?.hash!==info.hash)throw Error('文件版本已改变，请重新查看');
 const data=fs.readFileSync(file);
 if(data.includes(0))return null;
 try{return new TextDecoder('utf-8',{fatal:true}).decode(data)}catch{return null}
}
export function inspect(home,dir,ex,name){
 const item=ex.snapshot?.items?.find(i=>i.name===name);
 if(!item)throw Error('没有此变更');
 const currentPath=checked(dir,name),current=fileInfo(currentPath,name);
 const before=readVersion(blob(home,ex.id,'before',name),item.before);
 const after=item.blocked?null:readVersion(blob(home,ex.id,'after',name),item.after);
 const disk=readVersion(currentPath,current);
 const expected=item.status==='applied'?item.after:item.before;
 const images={before:bitmap(blob(home,ex.id,'before',name),item.before),
  after:item.blocked?null:bitmap(blob(home,ex.id,'after',name),item.after),disk:bitmap(currentPath,current)};
 return {item,current,before,after,disk,images,conflict:expected?.hash!==current?.hash,
  diff:lineDiff(before,after),manual:lineDiff(expected===item.before?before:after,disk)};
}

// 保留被替换的实际磁盘版本，所有新建和恢复均禁止覆盖并发保存的文件。
function replace(dst,src,expected,target,operationId){
 const held=path.join(path.dirname(dst),'.ws-held-'+operationId);
 if(isFile(held))throw Error('临时保留文件已存在，已停止操作');
 let displaced=false;
 try{
  if(expected){
   fs.renameSync(dst,held);displaced=true;
   if(fileInfo(held,'原件')?.hash!==expected.hash)throw Error('原件在提交期间被编辑');
  }
  if(target)copyVerified(src,dst,target.hash);
  if(displaced)fs.unlinkSync(held);
 }catch(err){
  if(displaced){
   if(!isFile(dst)){
    try{
     copyVerified(held,dst,hash(held));fs.unlinkSync(held);displaced=false;
    }catch{}
   }
   if(displaced)throw Error('写入未完成，请核对保留版本 '+held+' · '+err.message);
  }
  throw err;
 }
}
export function applyOne({home,dir,ex,name,mode,free=freeSpace,operationId=randomUUID()}){
 if(!/^[a-f0-9-]{36}$/i.test(operationId))throw Error('无效操作编号');
 const item=ex.snapshot?.items?.find(i=>i.name===name);
 const undo=mode==='rollback';
 if(!['merge','rollback'].includes(mode)||!item||item.blocked||ex.scanPending||
   item.status!==(undo?'applied':'pending'))throw Error('该文件不可执行此操作');
 const base=baseline(home,ex);
 if(ex.direct&&!undo)throw Error('原生任务已直接写入');
 if(!writable(name,base.scope)||base.readonly.includes(name))throw Error('只读文件不可合入');
 const git=gitState(dir);
 const ref=ex.direct?ex.snapshot.afterGit:base.git;
 if(ref?.index!==git?.index||base.git?.head!==git?.head||ex.direct&&base.git?.ref!==git?.ref)throw Error('Git 暂存区或 HEAD 已改变，已保留当前状态');
 const expected=undo?item.after:item.before,target=undo?item.before:item.after;
 const dst=checked(dir,name);
 if(fileInfo(dst,name)?.hash!==expected?.hash)throw Error('当前版本存在冲突，已保留手动修改');
 const src=blob(home,ex.id,undo?'before':'after',name);
 if(target){
  if(fileInfo(src,name)?.hash!==target.hash)throw Error('候选或备份文件校验失败');
  budget(dir,target.size,free);
 }
 checked(dir,name,true);
 replace(dst,src,expected,target,operationId);
 item.status=undo?'rolledBack':'applied';
 item[undo?'rolledBackAt':'appliedAt']=Date.now();
 item.conflict=false;
 return item;
}

// 原生执行只逆转本步骤的变更。先核对现场，用户手改的文件及其索引均保留。
export function rollbackNative(home,dir,ex,save){
 if(!ex.direct||!ex.ended||ex.scanPending||ex.pendingTree||ex.snapshot.rolledBack)throw Error('当前任务不可回滚');
 const base=baseline(home,ex),snap=ex.snapshot,post=snap.afterGit;
 const git=gitState(dir),results=[];
 if(base.git?.head!==git?.head||base.git?.ref!==git?.ref||post?.head!==git?.head||post?.ref!==git?.ref||post?.index!==git?.index)
  throw Error('Git 分支、HEAD 或索引已改变，保留当前状态');
 if(git&&isFile(path.join(dir,'.git','index.lock')))throw Error('Git 暂存区正忙');
 const root=baseDir(home,ex.id),saved=path.join(root,'git-index');
 if(base.git?.index&&fileInfo(saved,'原始索引')?.hash!==base.git.index)throw Error('原始 Git 索引校验失败');
 function attempt(name,run){
  const tx={name,mode:'rollback',operationId:randomUUID(),at:Date.now()};
  ex.transaction=tx;save();
  try{run(tx.operationId);tx.ok=true}catch(e){tx.error=e.message;tx.ok=false}
  results.push(tx);(ex.operations??=[]).push(tx);delete ex.transaction;save();
 }
 for(const f of snap.items.filter(f=>f.status==='applied')){
  attempt(f.name,operationId=>applyOne({home,dir,ex,name:f.name,mode:'rollback',operationId}));
 }
 if(results.every(r=>r.ok)){
  for(const d of snap.removedFolders||[])if(!isFile(checked(dir,d)))attempt(d,()=>fs.mkdirSync(checked(dir,d,true)));
  for(const d of [...(snap.createdFolders||[])].reverse()){
   const target=checked(dir,d);
   if(isFile(target)?.isDirectory()&&!fs.readdirSync(target).length)attempt(d,()=>fs.rmdirSync(target));
  }
  if(git&&git.index!==base.git.index)attempt('Git 暂存区',id=>{
   const dest=path.join(dir,'.git','index');
   const current=gitState(dir);
   if(current?.head!==git.head||current?.ref!==git.ref||current?.index!==post.index||isFile(dest+'.lock'))throw Error('Git 暂存区已变动');
   replace(dest,saved,post.index?{hash:post.index}:null,base.git.index?{hash:base.git.index}:null,id);
  });
 }
 if(results.every(r=>r.ok))snap.rolledBack=true;
 save();return {results};
}

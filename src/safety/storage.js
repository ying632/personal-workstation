import path from 'node:path';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {canonical} from './write-queue.js';

function inspectRoots(home,tmp,ex){
 const parent=path.join(home,'snapshots');
 if(!/^[\da-f-]{36}$/.test(ex.id)||!ex.direct&&!/^ws-copy-[a-zA-Z0-9]{6}$/.test(ex.workName)||fs.lstatSync(parent).isSymbolicLink())throw Error('存储位置异常');
 const roots=[path.join(parent,ex.id)];if(!ex.direct)roots.push(path.join(tmp,ex.workName));
 const hash=createHash('sha256'),entries=[];
 let bytes=0;
 function visit(file,depth){
  if(depth>32||entries.length>50000)throw Error('目录范围过大');
  const st=fs.lstatSync(file,{bigint:true});
  if(st.isSymbolicLink()||!st.isDirectory()&&(!st.isFile()||st.nlink!==1n))throw Error('拒绝清理链接或特殊文件');
  entries.push({file,dir:st.isDirectory()});
  hash.update(JSON.stringify([file,String(st.dev),String(st.ino),String(st.ctimeNs),String(st.mtimeNs),String(st.size)]));
  if(st.isDirectory())for(const child of fs.readdirSync(file).sort())visit(path.join(file,child),depth+1);
  else bytes+=Number(st.size);
 }
 for(const dir of roots){
  if(path.dirname(canonical(dir))!==canonical(path.dirname(dir)))throw Error('目录位置已变化');
  visit(dir,0);
 }
 return {bytes,entries,key:hash.digest('hex')};
}
export function seal(home,tmp,ex){
 try{ex.snapshot.seal=inspectRoots(home,tmp,ex).key}catch{/* 保留不能安全清理的记录 */}
}
function plan(home,tmp,ex){
 const files=inspectRoots(home,tmp,ex);
 const eligible=(!ex.direct||ex.snapshot.rolledBack||!ex.snapshot.gitChanged&&!ex.snapshot.createdFolders?.length&&!ex.snapshot.removedFolders?.length)&&ex.ended&&!ex.scanPending&&!ex.pendingTree&&!ex.transaction&&ex.snapshot.items?.every(i=>i.status==='rolledBack')&&ex.snapshot.seal===files.key;
 return {...files,eligible:!!eligible};
}
export function storage(home,tmp,data){
 const rows=[];
 for(const ex of Object.values(data.executions)){
  if(!ex.snapshot||ex.pruned)continue;
  const row={id:ex.id,at:ex.started,account:ex.account};
  try{
   const {bytes,eligible}=plan(home,tmp,ex);
   rows.push({...row,bytes,eligible});
  }catch{rows.push({...row,eligible:false,bytes:null})}
 }
 return {rows,bytes:rows.reduce((s,r)=>s+(r.bytes||0),0)};
}
export function prune(home,tmp,ex){
 if(!ex?.snapshot||ex.pruned)throw Error('记录已清理或不存在');
 const {entries,eligible,bytes}=plan(home,tmp,ex);
 if(!eligible)throw Error('未回滚、仍有候选、缺少校验或目录发生变化，保留文件');
 for(const {dir,file} of entries.reverse()){
  if(dir)fs.rmdirSync(file);
  else{
   if((fs.statSync(file).mode&0o200)===0)fs.chmodSync(file,0o600);
   fs.unlinkSync(file);
  }
 }
 ex.pruned={bytes,time:Date.now()};
 return ex.pruned;
}

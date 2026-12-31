import fs from 'node:fs';
import path from 'node:path';
export function canonical(dir){
 const real=fs.realpathSync.native(dir);
 return process.platform==='win32'?real.toLowerCase():real;
}
export function inside(root,child){
 const rel=path.relative(root,child);
 return rel===''||(!path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep));
}
export function overlap(left,right){
 const a=canonical(left),b=canonical(right);
 return inside(a,b)||inside(b,a);
}
export class WriteQueue{
 pending=[]; current=null; paused=false;
 constructor(worker,ready=()=>true){this.worker=worker;this.ready=ready}
 exclusive(fn){
  if(this.paused||this.current||this.pending.some(this.ready))throw Error('写入队列忙碌或待核对');
  this.current={id:'reconcile'};
  try{return fn()}finally{this.current=null;queueMicrotask(()=>this.drain())}
 }
 // 先让入队响应写回浏览器，再开始同步快照。等待期间仍计入 busy，可取消。
 add(id){this.pending.push(id);setImmediate(()=>this.drain())}
 cancel(id){
  if(this.current?.id===id){this.current.abort.abort();return 'active'}
  const i=this.pending.indexOf(id);
  if(i===-1)throw Error('任务已经结束');
  this.pending.splice(i,1);return 'removed';
 }
 resume(){this.paused=false;this.drain()}
 async drain(){
  if(this.paused||this.current||!this.pending.length)return;
  // 被本项目核对挡住的任务留在原位，其余任务仍按入队顺序运行。
  const index=this.pending.findIndex(this.ready);
  if(index===-1)return;
  const [id]=this.pending.splice(index,1),abort=new AbortController();
  this.current={id,abort};
  try{await this.worker(id,abort.signal)}
  catch(e){this.paused=true;console.error('写入队列暂停',e.message)}
  finally{this.current=null;if(!this.paused)queueMicrotask(()=>this.drain())}
 }
}

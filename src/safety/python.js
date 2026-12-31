import fs from 'node:fs';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {once} from 'node:events';
import {launchJob,jobEmpty,stopJob} from './job.js';
import {budget,checked} from './snapshot.js';

const verify=promisify(execFile);
async function cachedRuntime(environment,signal){
 const script=fileURLToPath(new URL('./verify-runtime.js',import.meta.url));
 const {stdout}=await verify(process.execPath,[script,environment],{windowsHide:true,timeout:60000,signal});
 return stdout.trim();
}
// Windows 会传播目录 ACL。每次运行前复核整个副本，包含先前脚本的隐藏输出。
function checkTree(root){
 let count=0;
 function visit(file,level){
  const st=fs.lstatSync(file);
  if(level>32||++count>20000||st.isSymbolicLink()||(!st.isDirectory()&&(!st.isFile()||st.nlink!==1)))
   throw Error('工作副本含链接、特殊文件或超出隔离范围');
  if(st.isDirectory())for(const n of fs.readdirSync(file))visit(path.join(file,n),level+1);
 }
 visit(root,0);
}
export async function runPython({dir,name,id,signal,hash,environment='standard',timeout=120000}){
 signal.throwIfAborted();
 if(!/^ws-copy-[a-z0-9]{6}$/i.test(path.basename(dir))||!name.toLowerCase().endsWith('.py')||!fs.lstatSync(checked(dir,name)).isFile())throw Error('无效的脚本或副本');
 checkTree(dir);
 const outputs=path.join(dir,'outputs');
 if(!fs.existsSync(outputs))fs.mkdirSync(outputs);
 if(fs.lstatSync(outputs).isSymbolicLink()||!fs.lstatSync(outputs).isDirectory())throw Error('输出目录不安全');
 budget(dir,0);
 const dest=await cachedRuntime(environment,signal);
 checkTree(dir);
 const exe=path.join(dest,'python.exe');
 const env={SystemRoot:process.env.SystemRoot,WINDIR:process.env.SystemRoot,TEMP:outputs,TMP:outputs,PATH:dest,USERPROFILE:process.env.USERPROFILE,LOCALAPPDATA:process.env.LOCALAPPDATA};
 if(environment==='science')Object.assign(env,{MPLBACKEND:'Agg',MPLCONFIGDIR:path.join(outputs,'.mpl'),OPENBLAS_NUM_THREADS:'2',OMP_NUM_THREADS:'2'});
 signal.throwIfAborted();
  if(!/^[0-9a-f]{64}$/i.test(hash)||!id)throw Error('脚本审批信息不完整');
  env.WS_SCRIPT_HASH=hash;
  const child=launchJob(id,exe,['-I','-B','-S','-X','utf8','--',name],{cwd:dir,env},true);
  let aborted=false,reap;
  const streams={stdout:'',stderr:''};
  const cut=new Set();
  for(const key of Object.keys(streams))child[key].setEncoding('utf8').on('data',s=>{
   streams[key]+=s;
   if(streams[key].length>48000){cut.add(key);streams[key]=streams[key].slice(-48000)}
  });
  child.stdin.end();
  const stop=()=>{
   if(aborted)return;
   aborted=true;stopJob(id);
   reap=setInterval(()=>stopJob(id),250);
  };
  child.once('spawn',()=>{if(signal.aborted)stop()});
  signal.addEventListener('abort',stop,{once:true});
  const timer=setTimeout(stop,timeout);
  try{
   const [code]=await once(child,'close');
   if(!jobEmpty(id))throw Object.assign(Error('隔离进程组未清空'),{pendingTree:true,review:true});
   if(aborted||signal.aborted)throw Object.assign(Error('隔离脚本已中断或超时'),{review:true});
   const output=Object.entries(streams).map(([key,s])=>key+(cut.has(key)?'（保留末尾 48000 字符）':'')+'\n'+s).join('\n');
   return {code,output,...streams};
  }finally{clearTimeout(timer);clearInterval(reap);signal.removeEventListener('abort',stop)}
}

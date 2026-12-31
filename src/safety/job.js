import {spawn,spawnSync,execFileSync} from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import {createHash,randomUUID} from 'node:crypto';

const base=path.resolve(import.meta.dirname,'../../build');
function pruneBuilds(current){
 if(fs.lstatSync(base).isSymbolicLink())throw Error('拒绝清理构建目录链接');
 for(const name of fs.readdirSync(base)){
  if(!/^JobHost-[0-9a-f]{16}\.exe$/.test(name)||name===path.basename(current))continue;
  const file=path.join(base,name);
  try{
   const st=fs.lstatSync(file);
   if(st.isFile()&&st.nlink===1)fs.unlinkSync(file);
  }catch(e){
   // Windows 拒绝删除尚在使用的构建。留待下次维护。
   if(!['ENOENT','EPERM','EACCES','EBUSY'].includes(e.code))throw e;
  }
 }
}
export function cleanBuilds(){const active=jobHost();pruneBuilds(active);return path.basename(active)}
export function jobHost(){
 if(process.platform!=='win32')throw Error('当前版本必须在 Windows 上使用进程树保护');
 const source=path.join(import.meta.dirname,'JobHost.cs');
 const box=path.join(import.meta.dirname,'Container.cs');
 const version=createHash('sha256').update(fs.readFileSync(source)).update(fs.readFileSync(box)).digest('hex').slice(0,16);
 fs.mkdirSync(base,{recursive:true});
 if(fs.lstatSync(base).isSymbolicLink())throw Error('拒绝构建目录链接');
 const binary=path.join(base,'JobHost-'+version+'.exe');
 if(!fs.existsSync(binary)){
  const csc=path.join(process.env.SystemRoot,'Microsoft.NET','Framework64','v4.0.30319','csc.exe');
  const temp=path.join(base,randomUUID()+'.exe');
  execFileSync(csc,['/nologo','/target:exe','/platform:x64','/out:'+temp,source,box],{windowsHide:true,timeout:20000});
  if(!fs.existsSync(binary))fs.renameSync(temp,binary);
  else fs.unlinkSync(temp);
  pruneBuilds(binary);
 }
 const st=fs.lstatSync(binary);
 if(!st.isFile()||st.nlink!==1)throw Error('运行时构建异常');
 return binary;
}
function control(op,id){
 if(!/^[a-f0-9-]{36}$/i.test(id))return false;
 try{return spawnSync(jobHost(),[op,id],{windowsHide:true,stdio:'ignore',timeout:4000}).status===0}
 catch{return false}
}
export const jobEmpty=id=>control('check',id);
export const stopJob=id=>control('stop',id);
export function launchJob(id,exe,args,options,box=false){
 if(!path.isAbsolute(exe))throw Error('运行时路径必须是绝对路径');
 return spawn(jobHost(),[box?'box':'run',id,String(process.pid),exe,...args],{...options,windowsHide:true,stdio:'pipe'});
}

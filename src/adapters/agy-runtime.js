import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import trusted from '../../runtime/antigravity.json' with {type:'json'};
import analysis from '../../runtime/agy-analysis.json' with {type:'json'};
import {isDeepStrictEqual} from 'node:util';

export function requireAnalysisRules(home){
 const file=path.join(home,'.gemini','antigravity-cli','settings.json');
 try{
  const st=fs.lstatSync(file);
  if(st.isFile()&&!st.isSymbolicLink()&&st.nlink===1&&st.size<4096&&
     isDeepStrictEqual(JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,'')),analysis))return file;
 }catch{}
 throw Error('Google 独立分析权限缺失或变化，已拒绝派发');
}

export function agyRuntime(){
 const base=path.join(process.env.LOCALAPPDATA,'PersonalWorkstation');
 const home=path.join(base,'google-profile'),exe=path.join(base,'runtime','antigravity','agy.exe');
 if(!fs.existsSync(exe))throw Error('工作站未安装 Antigravity CLI');
 const hash=createHash('sha512'),fd=fs.openSync(exe,'r'),buf=Buffer.alloc(1024*1024);
 try{let n;while((n=fs.readSync(fd,buf,0,buf.length,null)))hash.update(buf.subarray(0,n))}
 finally{fs.closeSync(fd)}
 if(hash.digest('hex')!==trusted.sha512)throw Error('Antigravity CLI 版本已变化，需复验后再使用');
 fs.mkdirSync(home,{recursive:true});
 const env={HOME:home,USERPROFILE:home};
 for(const [k,v] of Object.entries(process.env)){
  if(/^(SystemRoot|WINDIR|SystemDrive|ComSpec|TEMP|TMP|APPDATA|LOCALAPPDATA|PROGRAMDATA|ProgramFiles|ProgramFiles\(x86\)|PROCESSOR_ARCHITECTURE|PATH|PATHEXT|USERNAME|USERDOMAIN|LANG|HTTP_PROXY|HTTPS_PROXY|NO_PROXY)$/i.test(k))env[k]=v;
 }
 return {exe,home,env,args:['acp','--sandbox','--disable-telemetry','--include-default-customizations=false']};
}

// 仅切换工作站独立配置，执行结束恢复只读分析设置。意外退出后只恢复已知的临时内容。
const nativeSettings={agentMode:'',toolPermission:'strict',allowNonWorkspaceAccess:false};
export function restoreRules(home){
 const file=path.join(home,'.gemini','antigravity-cli','settings.json'),backup=file+'.ws-readonly';
 if(!fs.existsSync(backup))return;
 const read=f=>{
  const st=fs.lstatSync(f);
  if(!st.isFile()||st.isSymbolicLink()||st.nlink!==1||st.size>4096)throw Error('Google 权限配置路径异常');
  return JSON.parse(fs.readFileSync(f,'utf8').replace(/^\uFEFF/,''));
 };
 if(!isDeepStrictEqual(read(backup),analysis))throw Error('分析权限备份异常');
 if(fs.existsSync(file)&&!isDeepStrictEqual(read(file),nativeSettings))throw Error('Google 独立配置被外部修改，保留现场');
 fs.renameSync(backup,file);
}
export function nativeRules(home){
 const file=requireAnalysisRules(home);
 fs.renameSync(file,file+'.ws-readonly');
 try{fs.writeFileSync(file,JSON.stringify(nativeSettings),{flag:'wx',flush:true})}
 catch(e){restoreRules(home);throw e}
 return file;
}

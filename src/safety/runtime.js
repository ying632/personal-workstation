import path from 'node:path';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
export const root=path.join(process.env.LOCALAPPDATA,'PersonalWorkstation','runtime');
export const manifest=new URL('../../runtime/python.json',import.meta.url);
export function fingerprint(dir){
 const h=createHash('sha256');
 let count=0,bytes=0;
 function scan(file,name){
  const st=fs.lstatSync(file);
  if(st.isSymbolicLink())throw Error('运行时包含链接');
  if(st.isDirectory()){
   for(const child of fs.readdirSync(file).sort())scan(path.join(file,child),name+'/'+child);
  }else{
   if(!st.isFile()||st.nlink!==1)throw Error('运行时包含异常文件');
   h.update(JSON.stringify([name,st.size])).update(fs.readFileSync(file));count++;bytes+=st.size;
  }
 }
 scan(dir,'');
 return {sha256:h.digest('hex'),count,bytes};
}
export function getRuntime(environment){
 if(!['standard','science'].includes(environment))throw Error('未知 Python 环境');
 const entry=JSON.parse(fs.readFileSync(manifest,'utf8'))[environment];
 if(!entry||!/^ws-py-(standard|science)-[a-f0-9]{16}$/.test(entry.dir)||!entry.dir.startsWith('ws-py-'+environment+'-'))throw Error('缺少运行时清单');
 const dir=path.join(root,entry.dir);
 if(!fs.existsSync(dir)||fs.lstatSync(root).isSymbolicLink()||fingerprint(dir).sha256!==entry.sha256)throw Error('Python 运行时缺失或完整性校验失败，请重新构建并复验');
 return dir;
}

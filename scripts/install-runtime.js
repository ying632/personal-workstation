import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {execFileSync} from 'node:child_process';
import trusted from '../runtime/codex.json' with {type:'json'};

const source=path.resolve(process.argv[2]||'');
const meta=JSON.parse(fs.readFileSync(path.join(source,'codex-package.json')));
if(meta.target!=='x86_64-pc-windows-msvc'||meta.version!==trusted.version||meta.entrypoint!=='bin/codex.exe'||await digest(path.join(source,meta.entrypoint))!==trusted.sha256)throw Error('请提供已验证的 '+trusted.version+' Windows x64 运行时目录');
const parent=path.join(process.env.LOCALAPPDATA,'PersonalWorkstation','runtime');
fs.mkdirSync(parent,{recursive:true});
const root=path.join(parent,'codex');
const staging=fs.existsSync(root)?root:path.join(parent,'codex-'+randomUUID());
if(staging!==root)fs.cpSync(source,staging,{recursive:true,errorOnExist:true,force:false,filter:p=>{
 if(fs.lstatSync(p).isSymbolicLink())throw Error('拒绝复制链接');
 return true;
}});
async function digest(file){
 const h=createHash('sha256');
 for await (const chunk of createReadStream(file))h.update(chunk);
 return h.digest('hex');
}
let count=0;
for(const rel of fs.readdirSync(source,{recursive:true})){
 if(fs.statSync(path.join(source,rel)).isDirectory())continue;
 if(await digest(path.join(source,rel))!==await digest(path.join(staging,rel)))throw Error('运行时文件校验失败 '+rel);
 count++;
}
if(staging!==root)fs.renameSync(staging,root);
const version=execFileSync(path.join(root,meta.entrypoint),['--version'],{encoding:'utf8',windowsHide:true}).trim();
console.log({root,count,version});

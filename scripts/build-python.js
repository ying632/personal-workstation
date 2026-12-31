import path from 'node:path';
import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {root,manifest,fingerprint} from '../src/safety/runtime.js';

const bundle=String.raw`
import sys,zipfile,pathlib
base=pathlib.Path(sys.base_prefix)/'Lib'
with zipfile.ZipFile(sys.argv[1],'x') as out:
 for top in base.iterdir():
  if top.name in ('site-packages','ensurepip','test','idlelib','tkinter','turtledemo','venv','__pycache__'): continue
  for f in top.rglob('*.py') if top.is_dir() else [top]:
   if f.suffix=='.py': out.write(f,str(f.relative_to(base)))
`;
const specs={standard:[path.join(process.env.LOCALAPPDATA,'Programs','Python','Python39'),'39'],science:[process.argv[2],'312']};
const result={};
fs.mkdirSync(root,{recursive:true});
if(fs.lstatSync(root).isSymbolicLink())throw Error('拒绝运行时链接');
for(const [env,[source,ver]] of Object.entries(specs)){
 if(!source||!path.isAbsolute(source))throw Error('需要指定 Python 3.12 目录');
 const exe=path.join(source,'python.exe');
 const version=execFileSync(exe,['-I','-S','--version'],{encoding:'utf8',windowsHide:true}).trim();
 if(!version.startsWith('Python 3.'+ver.slice(1)+'.'))throw Error(version);
 const dest=fs.mkdtempSync(path.join(root,'ws-py-build-'));
 const run=args=>execFileSync(exe,['-I','-B',...args],{cwd:dest,windowsHide:true,stdio:'inherit',timeout:240000});
 const base='python'+ver;
 run(['-S','-c',bundle,base+'.zip']);
 const dll=path.join(source,'DLLs');
 for(const file of ['python.exe','python3.dll',base+'.dll','vcruntime140.dll','vcruntime140_1.dll'])
  fs.copyFileSync(path.join(source,file),path.join(dest,file),fs.constants.COPYFILE_EXCL);
 for(const file of fs.readdirSync(dll).filter(n=>/\.(dll|pyd)$/i.test(n)))
  fs.copyFileSync(path.join(dll,file),path.join(dest,file),fs.constants.COPYFILE_EXCL);
 if(env==='science'){
  run(['-m','pip','--isolated','--disable-pip-version-check','install','--no-index','--only-binary=:all:','--no-compile','--find-links',path.join(root,'wheels312'),'--target',path.join(dest,'packages'),'-r',path.resolve(import.meta.dirname,'../runtime/science.txt')]);
  // pip 移入的包目录可能禁止继承，只在新建的专用依赖树内恢复父目录继承。
  fingerprint(dest);
  execFileSync('pwsh.exe',['-NoProfile','-File',path.join(import.meta.dirname,'inherit-packages.ps1'),'-Directory',path.join(dest,'packages')],{windowsHide:true,timeout:120000});
 }
 fs.writeFileSync(path.join(dest,base+'._pth'),base+'.zip\n.\n'+(env==='science'?'packages\n':''),{flag:'wx'});
 const info=fingerprint(dest);
 const dir='ws-py-'+env+'-'+info.sha256.slice(0,16);
 const final=path.join(root,dir);
 if(!fs.existsSync(final))fs.renameSync(dest,final);
 else if(fingerprint(final).sha256!==info.sha256)throw Error('同名缓存校验失败');
 result[env]={dir,version,...info};
 console.log(env,result[env]);
}
const candidate=new URL('./python-'+randomUUID()+'.json',manifest);
fs.writeFileSync(candidate,JSON.stringify(result,null,2)+'\n',{flag:'wx'});
fs.renameSync(candidate,manifest);

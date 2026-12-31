import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {execFileSync} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {runtimePath} from '../src/adapters/codex-adapter.js';

const args=process.argv.slice(2);
const live=args.includes('--live'),promote=args.includes('--promote');
const value=k=>args.includes(k)?args[args.indexOf(k)+1]:null;
const root=path.resolve(import.meta.dirname,'..');
const config=path.join(root,'runtime','codex.json');
const previous=JSON.parse(fs.readFileSync(config));
const file=value('--exe')||runtimePath();
const digest=()=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
if(!path.isAbsolute(file)||!fs.lstatSync(file).isFile())throw Error('请提供已核实来源的 Codex 绝对路径');
const sha256=digest();
const expected=(value('--sha256')||previous.sha256).toLowerCase();
if(expected!==sha256)throw Error('运行时校验失败。请核对官方来源并显式提供已确认的候选 SHA-256');
if(promote&&(!live||!value('--sha256')))throw Error('更新受信清单需要 --live 与明确指定的 --sha256');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'ws-recheck-'));
const output=execFileSync(file,['--version'],{cwd:temp,encoding:'utf8',windowsHide:true,timeout:20000,
 env:{...process.env,CODEX_HOME:temp}}).trim();
const version=output.match(/^codex-cli ([0-9]+[.][0-9]+[.][0-9]+(?:-[a-z0-9.-]+)?)$/i)?.[1];
if(!version)throw Error('无法核对 CLI 版本');
console.log({version,sha256});
if(!live){
 console.log('仅核对版本和摘要。未调用模型、未更新信任配置。');
}else{
 // 复验副本与常用工作台分开，验收期间旧清单继续生效。
 const evidence=path.join(temp,'验收','阶段2.1');
 fs.mkdirSync(evidence,{recursive:true});
 fs.cpSync(path.join(root,'src'),path.join(temp,'src'),{recursive:true});
 fs.mkdirSync(path.join(temp,'runtime'));
 fs.copyFileSync(path.join(root,'runtime','python.json'),path.join(temp,'runtime','python.json'));
 fs.writeFileSync(path.join(temp,'runtime','codex.json'),JSON.stringify({version,sha256}));
 for(const name of ['container.mjs','plus.mjs'])fs.copyFileSync(path.join(root,'验收','阶段2.1',name),path.join(evidence,name));
 const run=(script,...argv)=>execFileSync(process.execPath,[path.join(evidence,script),...argv],{
  cwd:temp,env:{...process.env,WORKSTATION_CODEX_EXE:file},windowsHide:true,stdio:'inherit',timeout:390000});
 run('container.mjs');
 for(const mode of ['sum','boundary','reject','disconnect','timeout','patch']){
  if(digest()!==sha256)throw Error('复验期间运行时发生变化');
  run('plus.mjs',mode);
  if(JSON.parse(fs.readFileSync(path.join(evidence,mode+'.json'))).checked!==true)throw Error('未通过 '+mode);
 }
 execFileSync(process.execPath,['--test',...fs.readdirSync(path.join(root,'test')).filter(n=>n.endsWith('.test.js')).map(n=>path.join(root,'test',n))],{cwd:root,stdio:'inherit',windowsHide:true,timeout:180000});
 console.log('复验记录',evidence);
 if(promote){
  if(digest()!==sha256||JSON.parse(fs.readFileSync(config)).sha256!==previous.sha256)throw Error('文件已变更，停止更新');
  const tmp=config+'.'+randomUUID()+'.tmp';
  fs.writeFileSync(tmp,JSON.stringify({version,sha256})+'\n',{flag:'wx',flush:true});
  fs.copyFileSync(config,config+'.'+randomUUID()+'.bak',fs.constants.COPYFILE_EXCL);
  fs.renameSync(tmp,config);
  console.log('受信版本已更新，请使用已复验的相同文件重启工作台。');
 }
}

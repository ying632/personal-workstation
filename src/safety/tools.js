import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {checked,budget} from './snapshot.js';
import {writable} from './policy-gate.js';
import {tree} from '../store/state.js';
import {runPython} from './python.js';

function spec(name,description,...keys){
 return {type:'function',name,description,deferLoading:false,inputSchema:{type:'object',
  properties:Object.fromEntries(keys.map(key=>[key,{type:'string'}])),required:keys,additionalProperties:false}};
}
export const definitions=[
 spec('list_files','列出工作副本文件。使用 / 分隔的相对路径。'),
 spec('read_text','读取副本中的 UTF-8 文本文件。','path'),
 {...spec('read_lines','按行分段读取不超过 8 MiB 的 UTF-8 文件。行号从 1 开始，含结束行，最多 2000 行。','path','startLine','endLine'),
  inputSchema:{type:'object',properties:{path:{type:'string'},startLine:{type:'integer',minimum:1},endLine:{type:'integer',minimum:1}},required:['path','startLine','endLine'],additionalProperties:false}},
 spec('write_text','在副本中新建或完整替换 UTF-8 文件，禁止修改输入数据。','path','content'),
 spec('patch_text','在副本内把唯一出现的原文替换为新文本。','path','before','after'),
 spec('delete_file','逐项请求删除副本内指定文件。','path'),
 spec('run_python','申请运行副本内 .py 脚本。目录为副本根，仅 outputs/ 可写。返回标准输出、错误和退出码。每次需要新审批。','path')
];
export const readerTools=definitions.filter(d=>['list_files','read_text','read_lines'].includes(d.name));
export class Recoverable extends Error {}
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
function target(dir,name){
 if(typeof name!=='string'||name.length>240||name.includes('~')||name.includes('\\')||name.startsWith('/')||path.isAbsolute(name))throw Error('仅可使用副本相对路径');
 const file=checked(dir,name);
 const st=fs.lstatSync(file,{throwIfNoEntry:false});
 if(st&&(!st.isFile()||st.nlink!==1))throw Error('拒绝链接及特殊文件');
 return {file,st};
}
function textAt(file){
 const bytes=fs.readFileSync(file);
 if(bytes.includes(0))throw Error('不能处理二进制文件');
 return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);
}
export function broker({readOnly=false,dir,scope,emit,authorize,signal,pythonId,python=runPython,environment='standard'}){
 let stopped=false,failures=0,runs=0;
 const check=()=>{if(stopped||signal.aborted)throw Error('工具调用已停止')};
 async function perform(tool,args){
   check();
   const def=(readOnly?readerTools:definitions).find(d=>d.name===tool);
   if(!def||!args||typeof args!=='object'||Array.isArray(args)||
      Object.keys(args).length!==def.inputSchema.required.length||
      !def.inputSchema.required.every(k=>Object.hasOwn(args,k)&&(def.inputSchema.properties[k].type==='integer'?Number.isSafeInteger(args[k])&&args[k]>0:typeof args[k]==='string')))throw Error('工具或参数未获准');
   const name=args.path;
   emit('log','副本工具 '+tool+' '+(name||''));
   if(tool==='list_files')return tree(dir).filter(f=>!f.folder).map(f=>f.name).join('\n');
   const {file,st}=target(dir,name);
   if(tool==='read_text'||tool==='read_lines'){
    if(!st)throw new Recoverable('文件不存在，请用 list_files 核对路径');
    if(tool==='read_text'){
     if(st.size>131072)throw new Recoverable('超过 128 KiB，请用 read_lines 分段读取');
     return textAt(file);
    }
    const {startLine:a,endLine:b}=args;
    if(b<a||b-a>=2000)throw Error('行范围参数无效');
    if(st.size>8*1024*1024)throw new Recoverable('超出分段读取的 8 MiB 上限');
    const lines=textAt(file).split(/\r?\n/);
    if(a>lines.length)throw new Recoverable('起始行超出文件，共 '+lines.length+' 行');
    const part=lines.slice(a-1,b).join('\n');
    if(Buffer.byteLength(part)>131072)throw new Recoverable('分段超过 128 KiB，请缩小行范围');
    return '第 '+a+'–'+Math.min(b,lines.length)+' 行，共 '+lines.length+' 行\n'+part;
   }
   if(!writable(name,scope))throw Error('受保护路径，已拒绝');
   if(st?.size>131072)throw Error('编辑、删除和运行仅支持 128 KiB 以内的文件');
   if(tool==='run_python'||tool==='delete_file'){
    const run=tool==='run_python';
    if(run&&runs>=5)throw Error('已达到本轮 5 次脚本执行上限');
    if(!st||run&&(!name.toLowerCase().endsWith('.py')||name.toLowerCase().startsWith('outputs/')))throw Error('目标文件不可执行此操作');
    const bytes=fs.readFileSync(file),hash=digest(bytes);
    const details=run?'python -I -B -S -X utf8 -- '+name+'\n仅可写 outputs/ · 禁止联网\nSHA-256 '+hash+'\n\n'+new TextDecoder('utf-8',{fatal:true}).decode(bytes):name+'\nSHA-256 '+hash;
    if(!await authorize({label:run?'运行隔离 Python 脚本':'删除副本文件',target:details,canAllow:true,...(run?{environment,attempt:runs+1}:{})},signal))throw Error('本次操作未获批准');
    check();
    if(target(dir,name).file!==file||digest(fs.readFileSync(file))!==hash)throw Error('审批后文件已变化，需重新审批');
    if(!run){fs.unlinkSync(file);return '副本文件已删除'}
    runs++;
    const {output,code}=await python({dir,name,id:pythonId,signal,hash,environment});
    check();
    emit('script',{name,code,hash,attempt:runs});
    const msg='AppContainer · python '+name+' · 第 '+runs+' 次\n退出码 '+code+'\n'+output;
    emit('log',msg);
    if(!Number.isInteger(code)||code<0||code>255||code===125||code===126)throw Error('运行时或进程监管异常，退出码 '+code);
    if(code!==0)throw new Recoverable(msg);
    check();return msg;
   }
   let content=args.content;
   if(tool==='patch_text'){
    const old=textAt(file),i=old.indexOf(args.before);
    if(!args.before)throw Error('补丁参数不能为空');
    if(i<0||old.lastIndexOf(args.before)!==i)throw new Recoverable('补丁原文未唯一匹配，请重新读取并提供唯一片段');
    content=old.slice(0,i)+args.after+old.slice(i+args.before.length);
   }
   if(typeof content!=='string'||Buffer.byteLength(content)>131072||content.includes('\0'))throw Error('文本内容无效或过大');
   budget(dir,Buffer.byteLength(content));
   checked(dir,name,true);
   fs.writeFileSync(file,content,{flag:st?'w':'wx',flush:true});
   return '已写入副本 '+name;
 }
 return async(tool,args)=>{
  try{
   const result=await perform(tool,args);
   failures=0;return result;
  }catch(e){
   if(e instanceof Recoverable&&!signal.aborted){
    failures++;
    emit('log','可恢复错误 '+failures+'/4 · '+tool+' · '+e.message);
    if(failures<4)throw e;
    e=Error('连续 4 次工具错误，已结束本轮');
   }
   stopped=true;emit('log','已停止工具调用 · '+e.message);throw e;
  }
 };
}

import fs from 'node:fs';
import {budget} from '../safety/snapshot.js';
import path from 'node:path';
import {randomUUID,createHash} from 'node:crypto';

const uuid=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const types={'image/png':'png','image/jpeg':'jpg','image/webp':'webp'};
export const maxImage=8*1024*1024;
const hash=b=>createHash('sha256').update(b).digest('hex');
export function dimensions(b,mime){
 if(!Buffer.isBuffer(b)||b.length<24||b.length>maxImage)throw Error('图片无效或超过 8 MB');
 let width,height;
 if(mime==='image/png'&&b.subarray(0,16).toString('hex')==='89504e470d0a1a0a0000000d49484452'&&b.subarray(-8).toString('hex')==='49454e44ae426082'){
  width=b.readUInt32BE(16);height=b.readUInt32BE(20);
 }else if(mime==='image/jpeg'&&b.readUInt16BE(0)===0xffd8&&b.readUInt16BE(b.length-2)===0xffd9){
  for(let i=2;i+9<b.length;){
   if(b[i++]!==255)break;
   while(b[i]===255)i++;
   const marker=b[i++];if(i+7>b.length||marker===218||marker===217)break;
   const n=b.readUInt16BE(i);if(n<2||i+n>b.length)break;
   if([192,193,194].includes(marker)&&n>=8){height=b.readUInt16BE(i+3);width=b.readUInt16BE(i+5);break}
   i+=n;
  }
 }else if(mime==='image/webp'&&b.length>=30&&b.toString('ascii',0,4)==='RIFF'&&b.toString('ascii',8,12)==='WEBP'&&b.readUInt32LE(4)+8===b.length){
  const key=b.toString('ascii',12,16);
  if(key==='VP8X'){width=1+b.readUIntLE(24,3);height=1+b.readUIntLE(27,3)}
  if(key==='VP8L'&&b[20]===47){const v=b.readUInt32LE(21);width=1+(v&16383);height=1+((v>>>14)&16383)}
  if(key==='VP8 '){width=b.readUInt16LE(26)&16383;height=b.readUInt16LE(28)&16383}
 }
 if(!width||!height||width>16384||height>16384||width*height>32000000)throw Error('图片损坏、尺寸过大或格式不符，请用 PNG、JPG 或 WebP');
 return {width,height};
}
export function vision(account,model){
 if(account.imageModels)return account.imageModels.includes(model);
 // 本机 5.3 发布前读取的 model/list 和 ACP initialize。刷新后以客户端实时声明为准。
 if(account.id==='agy')return /^(gemini-|claude-)/.test(model);
 return ['plus','sub2api'].includes(account.id)&&/^gpt-(?:6(?:\.[123])?-(?:astra|sol|terra|luna)|5\.6-luna)$/.test(model);
}
export function attachments(home){
 function directory(project){
  if(!['src','demo'].includes(project)&&!(project.startsWith('local-')&&uuid.test(project.slice(6))))throw Error('附件项目无效');
  let dir=home;
  for(const part of ['attachments',project]){
   dir=path.join(dir,part);
   if(!fs.existsSync(dir))fs.mkdirSync(dir);
   const st=fs.lstatSync(dir);if(!st.isDirectory()||st.isSymbolicLink())throw Error('附件目录异常');
  }
  return dir;
 }
 function save(project,{bytes,mime,name}){
  const dimensionsOfImage=dimensions(bytes,mime),id=randomUUID(),dir=directory(project);
  const info={id,name:String(name||'截图').split(/[\\/]/).pop().slice(0,120),mime,size:bytes.length,...dimensionsOfImage};
  budget(dir,bytes.length+2048);
  fs.writeFileSync(path.join(dir,id+'.'+types[mime]),bytes,{flag:'wx'});
  fs.writeFileSync(path.join(dir,id+'.json'),JSON.stringify({...info,hash:hash(bytes)}),{flag:'wx'});
  return info;
 }
 function get(project,id){
  if(typeof id!=='string'||!uuid.test(id))throw Error('附件编号无效');
  const dir=directory(project);
  function read(file,max){
   const st=fs.lstatSync(file,{throwIfNoEntry:false});
   if(!st?.isFile()||st.nlink!==1||st.size>max)throw Error('截图不存在或已过期，请重新贴图');
   return fs.readFileSync(file);
  }
  const {hash:expected,...info}=JSON.parse(read(path.join(dir,id+'.json'),2048));
  if(id!==info.id||!Object.hasOwn(types,info.mime))throw Error('截图元信息异常');
  const file=path.join(dir,id+'.'+types[info.mime]),bytes=read(file,maxImage);
  if(hash(bytes)!==expected)throw Error('图片内容已变化，请重新上传');
  return {info,file,bytes};
 }
 function collect(p,removed=false){
  if(!fs.existsSync(path.join(home,'attachments',p.id)))return;
  const dir=directory(p.id),keep=new Set(p.threads.flatMap(t=>t.messages.flatMap(m=>m.images?.map(i=>i.id)||[])));
  for(const name of fs.readdirSync(dir)){
   const id=name.split('.')[0];
   if(!uuid.test(id)||keep.has(id)||!/\.(png|jpg|webp|json)$/.test(name))continue;
   const target=path.join(dir,name),st=fs.lstatSync(target);
   if(st.isFile()&&st.nlink===1&&(removed||Date.now()-st.mtimeMs>30*86400000))fs.unlinkSync(target);
  }
 }
 return {save,get,collect};
}

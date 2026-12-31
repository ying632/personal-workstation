import fs from 'node:fs';
import {createHash} from 'node:crypto';

// 只接受位图，限制编码大小、边长及解码像素，SVG 继续以文本显示。
export function bitmap(file,info){
 if(!info||!/\.(png|jpe?g)$/i.test(info.name)||info.size>6*1024*1024||info.size<24)return null;
 const st=fs.lstatSync(file);
 if(!st.isFile()||st.nlink!==1||st.size!==info.size)throw Error('图片文件已变化');
 const b=fs.readFileSync(file);
 if(info.hash&&createHash('sha256').update(b).digest('hex')!==info.hash)throw Error('图片版本已改变');
 let w,h,type;
 if(/\.png$/i.test(info.name)&&b.subarray(0,8).toString('hex')==='89504e470d0a1a0a'&&b.toString('ascii',12,16)==='IHDR'){
  type='png';w=b.readUInt32BE(16);h=b.readUInt32BE(20);
 }else if(/\.jpe?g$/i.test(info.name)&&b.readUInt16BE(0)===0xffd8){
  type='jpeg';
  for(let i=2;i+9<b.length;){
   if(b[i++]!==255)return null;
   while(b[i]===255)i++;
   const marker=b[i++];
   if(i+7>b.length||marker===218||marker===217)return null;
   const n=b.readUInt16BE(i);
   if(n<2||i+n>b.length)return null;
   if([192,193,194].includes(marker)&&n>=8){h=b.readUInt16BE(i+3);w=b.readUInt16BE(i+5);break}
   i+=n;
  }
 }
 if(!w||!h||w>8192||h>8192||w*h>16000000)return null;
 return 'data:image/'+type+';base64,'+b.toString('base64');
}

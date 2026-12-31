// 只创建固定的 DOM 元素。模型输出不作为 HTML、地址或属性解释。
const cells=line=>line.trim().replace(/^\||\|$/g,'').split('|').map(c=>c.trim());
const separator=line=>line?.includes('|')&&cells(line).every(v=>/^:?-{3,}:?$/.test(v));
export function parseBlocks(source){
 const lines=source.replace(/\r\n?/g,'\n').split('\n'),blocks=[];
 for(let i=0;i<lines.length;){
  const line=lines[i++],fence=line.match(/^\s*(```|~~~)\s*([^\s]*)/);
  if(!line.trim())continue;
  if(fence){
   const code=[];
   while(i<lines.length&&lines[i].trim()!==fence[1])code.push(lines[i++]);
   if(i<lines.length)i++;
   blocks.push({tag:'pre',lang:fence[2],text:code.join('\n')});continue;
  }
  const title=line.match(/^(#{1,4})\s+(.+)/);
  if(title){blocks.push({tag:'h'+title[1].length,text:title[2]});continue}
  if(line.includes('|')&&separator(lines[i])){
   const rows=[cells(line)];i++;
   while(i<lines.length&&lines[i].includes('|')&&!/^\s*(```|~~~)/.test(lines[i]))rows.push(cells(lines[i++]));
   blocks.push({tag:'table',rows});continue;
  }
  const list=line.match(/^\s*([-*+]|\d+[.)])\s+(.+)/);
  if(list){
   const tag=/^\d/.test(list[1])?'ol':'ul';
   if(!lines[i-2]?.trim()||blocks.at(-1)?.tag!==tag)blocks.push({tag,items:[]});
   blocks.at(-1).items.push(list[2]);continue;
  }
  blocks.push(/^>\s?/.test(line)?{tag:'blockquote',text:line.replace(/^>\s?/,'')}:{tag:'p',text:line});
 }
 return blocks;
}
function node(tag,text){
 const n=document.createElement(tag);
 if(text!=null)n.textContent=text;
 return n;
}
function inline(parent,text){
 const parts=/\x60([^\x60\n]+)\x60|\*\*([^*\n]+)\*\*|\*([^*\n]+)\*|__([^_\n]+)__|(?<![\w])_([^_\n]+)_(?![\w])/g;
 let offset=0;
 for(const match of text.matchAll(parts)){
  const [,code,bold,italic,heavy,em]=match;
  parent.append(text.slice(offset,match.index),node(code?'code':bold||heavy?'strong':'em',code||bold||italic||heavy||em));
  offset=match.index+match[0].length;
 }
 parent.append(text.slice(offset));
 return parent;
}
export function markdown(source,copyButton){
 const box=node('div');box.className='answer markdown';
 for(const b of parseBlocks(source)){
  const n=node(b.tag);
  if(b.tag==='pre'){
   const block=node('section'),bar=node('div');
   block.className='snippet';bar.append(node('span',b.lang||'代码'),copyButton('复制代码',b.text));
   n.append(node('code',b.text));block.append(bar,n);box.append(block);
  }else if(b.tag==='table'){
   const wrap=node('div');wrap.className='table-wrap';
   for(const [i,cells] of b.rows.entries()){
    const tr=node('tr');
    for(const text of cells)tr.append(inline(node(i?'td':'th'),text));
    n.append(tr);
   }
   wrap.append(n);box.append(wrap);
  }else if(b.items){
   for(const item of b.items)n.append(inline(node('li'),item));
   box.append(n);
  }else box.append(inline(n,b.text));
 }
 return box;
}

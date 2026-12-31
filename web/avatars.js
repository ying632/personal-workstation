// 界面与群聊提示词共用显示名，路由和权限仍使用工位编号。
export const seats=[null,
 {name:'Fairy',cn:'仙灵',ink:'#38d6ff',shade:'#0d2633'},
 {name:'Ghost',cn:'幽魂',ink:'#2ee6a6',shade:'#0e2922'},
 {name:'Jinni',cn:'魔精',ink:'#b97cff',shade:'#231636'},
 {name:'Youkai',cn:'妖怪',ink:'#ff5a36',shade:'#331712'}
];
export const displayName=id=>seats[id]?seats[id].name:'成员 '+id;
// 在显示和引用旧回复时转换称呼。原始回答、用户输入和代码保留原样。
export function replyNames(text){
 if(!text||!/(?:成员|工位|[@＠])[\t ]*[1-4]/.test(text))return text;
 let fence='';
 return text.split('\n').map(line=>{
  if(fence){
   if(line.trim()===fence)fence='';
   return line;
  }
  const start=line.match(/^\s*(\x60{3,}|~{3,})/);
  if(start){fence=start[1];return line}
  return line.replace(/(\x60+)(.*?)\1|https?:\/\/\S+|\]\([^)]+\)|(?<![\/\\])(?:成员|工位)[\t ]*([1-4](?:[\t ]*[、/和与及][\t ]*[1-4])*)(?![\w%％]|[.][a-zA-Z0-9])|(?<![\w.])[@＠]([1-4])(?![\w.]|\d)/g,
   (match,code,body,ids,mention)=>ids?ids.replace(/[1-4]/g,displayName):mention?'@'+displayName(mention):match);
 }).join('\n');
}
export const byName=new Map(seats.flatMap((s,id)=>s?[[s.name.toLowerCase(),id],[s.cn,id]]:[]));
const shapes=[null,[
 'M4 13 12 16 14 20 4 17Z M44 13 36 16 34 20 44 17Z M3 22 10 24 14 30 5 26Z M45 22 38 24 34 30 43 26Z',
 'M12 18A13 13 0 0 1 36 18M12 29A13 13 0 0 0 36 29M22 7H26M22 41H26',
 'M24 10 35 24 24 38 13 24Z M24 15 17 24 24 33 31 24Z',
 'M24 18 28 24 24 30 20 24Z'
],[
 'M8 24V20Q8 6 24 6T40 20V23H35V26H40V39L33 35 27 41 22 36 16 40 8 35H14V32H6V27H12V24Z',
 'M13 24V18Q14 10 24 10M29 12 32 14M4 38H8M37 30H44',
 'M12 19 22 22 20 28 15 27Z M36 19 26 22 28 28 33 27Z',
 'M17 31H21L23 28 25 34 28 30H31'
],[
 'M24 4 41 14V34L24 44 7 34V14Z M24 9 11 16V32L24 39 37 32V16Z',
 'M8 15 24 24 40 15M24 24V42M3 19V12L9 9M45 28V36L39 39',
 'M24 11Q25 22 36 23Q25 24 24 35Q22 24 12 23Q23 22 24 11Z',
 'M31 11V17M28 14H34'
],[
 'M5 4 16 13 23 12 24 16 26 12 33 13 43 4 40 21 44 19 39 31 35 29 31 38 24 44 17 38 13 29 9 31 4 19 8 21Z',
 'M14 17 9 11 12 20M34 17 39 11 36 20M15 31 24 37 33 31',
 'M10 20 24 24 38 20 32 28 24 32 16 28Z',
 'M24 21 28 26 24 30 20 26Z'
]];
export function avatar(id){
 const s=seats[id],host=document.createElement('i');
 host.className='seat s'+id;host.setAttribute('aria-hidden','true');
 if(!s)return host;
 const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');
 svg.setAttribute('viewBox','0 0 48 48');
 for(const [index,d] of shapes[id].entries()){
  const p=document.createElementNS(ns,'path');
  p.setAttribute('d',d);p.setAttribute('fill-rule','evenodd');
  const stroke=index===1||(index===3&&(id===2||id===3));
  const color=index===3?'#fff':id===4&&index>0?s.shade:s.ink;
  p.setAttribute('fill',stroke?'none':color);
  if(stroke){
   p.setAttribute('stroke',color);p.setAttribute('stroke-width','2');p.setAttribute('stroke-linecap','round');
  }
  if(index===0&&id===2)p.setAttribute('opacity','.35');
  svg.append(p);
 }
 host.append(svg);
 if(pictures.has(id)){
  const image=document.createElement('img');
  image.alt='';image.src=pictures.get(id);
  image.onerror=()=>image.remove();host.append(image);
 }
 return host;
}
const pictures=new Map();
export async function loadPictures(){
 // 每次打开页面检查一次。无图片时仅使用本地 SVG。
 await Promise.all(seats.slice(1).map(async(s,i)=>{
  try{
   const res=await fetch('/avatars/'+s.name.toLowerCase());
   if(res.status===200){
    const reader=new FileReader(),data=await res.blob();
    await new Promise((ok,fail)=>{reader.onload=ok;reader.onerror=fail;reader.readAsDataURL(data)});
    pictures.set(i+1,reader.result);
   }
  }catch{/* 离线或缺图时仍可使用内置徽记 */}
 }));
}

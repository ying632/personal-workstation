// 小文本使用最长公共子序列，超限时按公共前后缀缩小比较范围。
export function lineDiff(before,after){
 if(before===null||after===null)return [];
 const lines=s=>s===''?[]:s.split(/\r?\n/);
 const a=lines(before),b=lines(after);
 let i=0,j=0,endA=a.length,endB=b.length;
 while(i<endA&&j<endB&&a[i]===b[j]){i++;j++}
 while(endA>i&&endB>j&&a[endA-1]===b[endB-1]){endA--;endB--}
 const rows=[],m=endA-i,n=endB-j,x0=i,y0=j;
 const costs=m*n<=500000?new Uint32Array((m+1)*(n+1)):null;
 const get=(x,y)=>costs?.[(x-x0)*(n+1)+(y-y0)]||0;
 if(costs)for(let x=endA-1;x>=i;x--)for(let y=endB-1;y>=j;y--){
  costs[(x-x0)*(n+1)+(y-y0)]=a[x]===b[y]?get(x+1,y+1)+1:Math.max(get(x+1,y),get(x,y+1));
 }
 while(i<endA||j<endB){
  if(i<endA&&j<endB&&a[i]===b[j]){i++;j++;continue}
  if(j>=endB||i<endA&&get(i+1,j)>=get(i,j+1))rows.push(['-',i+1,a[i++]]);
  else rows.push(['+',j+1,b[j++]]);
  if(rows.length>=800){rows.push(['…',0,'预览截断，请核对完整版本']);break}
 }
 return rows;
}

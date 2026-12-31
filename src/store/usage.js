// 单次执行的累计用量只取最新快照。上下文占用不是总 Token，缺失时不反推。
const count=n=>Number.isSafeInteger(n)&&n>=0;
export function mergeUsage(previous,report){
 const next={...previous};
 if(count(report?.tokens))next.tokens=report.tokens;
 if(count(report?.used)&&count(report?.size)&&report.size>0){
  next.used=report.used;next.size=report.size;
 }
 return next;
}
export function usageToday(data,now=new Date()){
 const start=new Date(now);start.setHours(0,0,0,0);
 const end=new Date(start);end.setDate(end.getDate()+1);
 const results=Object.fromEntries(data.accounts.map(a=>[a.id,{attempts:0,reported:0,tokens:null,context:null}]));
 for(const ex of Object.values(data.executions)){
  if(!(ex.started>=start.getTime()&&ex.started<end.getTime()))continue;
  const a=data.accounts.find(a=>a.id===ex.account);
  if(!a||a.id!=='dsh'&&(!a.identity||a.identity!==ex.identity))continue;
  const row=results[a.id],u=ex.usage;
  row.attempts++;
  if(count(u?.tokens)){row.tokens=(row.tokens??0)+u.tokens;row.reported++}
  if(count(u?.used)&&count(u.size)&&u.size>0&&(!row.context||row.context.started<ex.started)){
   row.context={used:u.used,size:u.size,started:ex.started};
  }
 }
 return results;
}

import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {setTimeout as wait} from 'node:timers/promises';
import {host,proof,createServer} from './server/http.js';

if(+process.versions.node.split('.')[0]<24)throw Error('请先安装 Node.js 24 或更高版本');
const home=path.join(process.env.LOCALAPPDATA,'PersonalWorkstation','stage1');
const runtime=path.join(home,'runtime.json'),port=43187;
const origin='http://'+host+':'+port;
const command=process.argv[2]||'start';
const random=n=>randomBytes(n).toString('hex');
fs.mkdirSync(home,{recursive:true});
async function current(){
  try{
    const {token}=JSON.parse(fs.readFileSync(runtime,'utf8'));
    if(!/^[0-9a-f]{64}$/.test(token))return;
    const nonce=random(16);
    const r=await fetch(origin+'/health?nonce='+nonce,{redirect:'error',signal:AbortSignal.timeout(900)});
    if(r.ok&&(await r.json()).proof===proof(token,nonce))return token;
  }catch{}
}
async function serve(){
  const token=random(32);
  let web,app;
  function shutdown(){
    web.close();
    if(fs.existsSync(runtime)&&JSON.parse(fs.readFileSync(runtime,'utf8')).token===token)fs.unlinkSync(runtime);
  }
  const {createApp}=await import('./workstation.js');
  const proxy={state:()=>app.state(),files:q=>app.files(q),busy:()=>app.busy(),action:(...args)=>app.action(...args),connect:v=>app.connect(v),diff:q=>app.diff(q)};
  web=createServer({token,app:proxy,onShutdown:shutdown});
  await new Promise((resolve,reject)=>web.server.once('error',reject).listen(port,host,resolve));
  try{
    app=createApp(home,()=>web.publish(),{library:path.join(process.env.USERPROFILE,'工作站项目')});
    const tmp=runtime+'.'+process.pid;
    fs.writeFileSync(tmp,JSON.stringify({token,port,pid:process.pid}),{mode:0o600});
    fs.renameSync(tmp,runtime);
    process.on('SIGINT',()=>{if(!app.busy())shutdown()});
  }catch(e){web.close();throw e}
}
async function main(){
  if(command==='serve')return serve();
  let token=await current();
  if(command==='stop'){
    if(!token)return console.log('工作站未运行。');
    const r=await fetch(origin+'/api/shutdown',{method:'POST',redirect:'error',headers:{Origin:origin,Authorization:'Bearer '+token,'Content-Type':'application/json'},body:'{}'});
    if(!r.ok)throw Error((await r.json()).error);
    for(let i=0;i<60&&await current();i++)await wait(80);
    if(await current())throw Error('正在等待服务退出');
    return console.log('工作站已停止。');
  }
  if(command!=='start')throw Error('仅支持 start 或 stop');
  if(!token){
    const log=path.join(home,'service.log'),fd=fs.openSync(log,'a');
    const child=spawn(process.execPath,['--use-system-ca',import.meta.filename,'serve'],{detached:true,windowsHide:true,stdio:['ignore',fd,fd]});
    fs.closeSync(fd);child.unref();
    for(let i=0;i<100&&!token;i++){await wait(100);token=await current();if(child.exitCode!==null&&!token&&i>12)break}
    if(!token)throw Error('工作站启动失败。请检查端口 '+port+' 和日志 '+log);
  }
  console.log('工作站已运行，地址 '+origin);
  if(process.argv.includes('--no-open'))return;
  const requested=process.argv.find(x=>x.startsWith('--project='))?.slice(10);
  const query=/^local-[a-f0-9-]{36}$/.test(requested)?'?project='+requested:'';
  const opener=spawn('rundll32.exe',['url.dll,FileProtocolHandler',origin+'/'+query+'#'+token],{windowsHide:true,stdio:'ignore'});
  opener.on('error',err=>{console.error('浏览器打开失败',err.message);process.exitCode=1});
}
main().catch(e=>{console.error(e.message);process.exitCode=1});

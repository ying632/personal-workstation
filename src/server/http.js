import {dimensions,maxImage} from '../store/attachments.js';
import http from 'node:http';
import {createHmac, timingSafeEqual} from 'node:crypto';
import {lstatSync,readFileSync} from 'node:fs';

export const host = '127.0.0.1';
export const proof = (token,nonce)=>createHmac('sha256',token).update(nonce).digest('hex');
const assets = new Map([
  ['/', ['index.html','text/html']], ['/app.js',['app.js','text/javascript']],
  ['/avatars.js',['avatars.js','text/javascript']], ['/hdd.css',['hdd.css','text/css']],
  ['/composer.js',['composer.js','text/javascript']], ['/markdown.js',['markdown.js','text/javascript']], ['/style.css',['style.css','text/css']], ['/mark.svg',['mark.svg','image/svg+xml']]
]);

function same(a,b) {
  const buf=Buffer.from(a ?? ''), want=Buffer.from(b);
  return buf.length===want.length && timingSafeEqual(buf,want);
}
async function body(req) {
  const chunks=[];
  let n=0;
  for await (const buf of req) {
    n+=buf.length;
    if(n>32768) throw Error('请求太大');
    chunks.push(buf);
  }
  const obj=JSON.parse(Buffer.concat(chunks).toString());
  if(!obj || typeof obj!=='object' || Array.isArray(obj))throw Error('参数格式无效');
  return obj;
}

export function createServer({token,app,onShutdown}){
  const streams=new Set();
  let closing=false;
  const server=http.createServer(async(req,res)=>{
    const authority=host+':'+server.address().port,origin='http://'+authority;
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Cross-Origin-Resource-Policy','same-origin');
    res.setHeader('Content-Security-Policy',"default-src 'self'; img-src 'self' data:; script-src 'self'; style-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'none'");
    const json=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(data))};
    const deny=()=>json(403,{error:'访问被拒绝，请重新双击启动脚本'});
    try {
      if(req.headers.host!==authority || (req.headers.origin!==undefined && req.headers.origin!==origin))return deny();
      if(closing)return json(503,{error:'服务正在关闭'});
      const url=new URL(req.url,origin);
      if(url.origin!==origin)return deny();
      const key=url.pathname;
      const view=/^[\da-f-]{36}$/i.test(req.headers['x-ws-view']||'')?req.headers['x-ws-view']:null;
      const portrait=key.match(/^\/avatars\/(fairy|ghost|jinni|youkai)$/);
      if(req.method==='GET'&&portrait){
        const root=new URL('../../web/avatars/',import.meta.url);
        if(lstatSync(root,{throwIfNoEntry:false})?.isDirectory()){
          for(const ext of ['png','webp','jpg','jpeg']){
            const file=new URL(portrait[1]+'.'+ext,root);
            const stat=lstatSync(file,{throwIfNoEntry:false});
            if(!stat?.isFile()||stat.nlink!==1||stat.size>8*1024*1024)continue;
            const bytes=readFileSync(file),mime='image/'+(ext==='jpg'?'jpeg':ext);
            try{dimensions(bytes,mime)}catch{continue}
            res.writeHead(200,{'Content-Type':mime});return res.end(bytes);
          }
        }
        res.writeHead(204);return res.end();
      }
      if(req.method==='GET' && assets.has(key)){
        const [name,mime]=assets.get(key);
        const data=readFileSync(new URL('../../web/'+name,import.meta.url));
        res.writeHead(200,{'Content-Type':mime+'; charset=utf-8'});return res.end(data);
      }
      if(req.method==='GET' && key==='/health'){
        const nonce=url.searchParams.get('nonce')||'';
        if(!/^[0-9a-f]{32}$/.test(nonce))return deny();
        return json(200,{proof:proof(token,nonce)});
      }
      if(!same(req.headers.authorization,'Bearer '+token))return deny();
      if(req.method==='GET' && key==='/api/events'){
        if(streams.size>=12)return json(429,{error:'打开的窗口过多'});
        res.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8','Connection':'keep-alive'});
        const detach=app.connect?.(view);
        streams.add(res);res.on('close',()=>{streams.delete(res);detach?.()});res.write('data: ready\n\n');return;
      }
      if(req.method==='GET' && key==='/api/state'){
        const state=app.state();
        const approvals=state.approvals?.map(({view:owner,...c})=>({...c,mine:!!view&&view===owner}));
        return json(200,{...state,approvals,connectedWindows:streams.size});
      }
      if(req.method==='GET' && key==='/api/diff')return json(200,app.diff(url.searchParams));
      if(req.method==='GET' && key==='/api/files')return json(200,app.files(url.searchParams));
      if(key==='/api/attachment'&&req.method==='GET'){
        const data=app.action('attachment-read',{project:url.searchParams.get('project'),id:url.searchParams.get('id')},view);
        return json(200,data);
      }
      if(key==='/api/attachment'&&req.method==='POST'){
        if(req.headers.origin!==origin)return deny();
        const chunks=[];let size=0;
        for await(const chunk of req){if((size+=chunk.length)>maxImage)throw Error('单张截图上限 8 MB');chunks.push(chunk)}
        return json(200,app.action('attachment-save',{project:url.searchParams.get('project'),bytes:Buffer.concat(chunks),mime:req.headers['content-type'],name:url.searchParams.get('name')},view));
      }
      if(req.method==='POST'){
        if(req.headers.origin!==origin||req.headers['content-type']?.split(';')[0]!=='application/json')return deny();
        const data=await body(req);
        if(key==='/api/google-consent')return json(200,await app.action('google-consent',data,view));
        if(key==='/api/shutdown'){
          if(app.busy())return json(409,{error:'还有任务正在运行或排队，请完成或中断后再停止服务'});
          closing=true;json(200,{ok:true});setImmediate(onShutdown);return;
        }
        if(['/api/summary-save','/api/project-browse','/api/project-remove','/api/project-open','/api/native-rollback','/api/chat-send','/api/chat-next','/api/chat-resume','/api/chat-steer','/api/chat-stop','/api/thread-new','/api/thread-delete','/api/thread-restore','/api/team','/api/advance','/api/reveal','/api/createProject','/api/storage','/api/prune','/api/submit','/api/bind','/api/cancel','/api/ack','/api/retry','/api/refresh','/api/approval','/api/reconcile'].includes(key))return json(200,await app.action(key.slice(5),data,view));
      }
      json(404,{error:'接口不存在'});
    } catch(e){if(!res.headersSent)json(400,{error:e instanceof SyntaxError?'请求格式错误':e.message});else res.destroy()}
  });
  function publish(event='update'){
    for(const res of streams){
      if(res.writableLength>64000)res.destroy();
      else res.write('data: '+event+'\n\n');
    }
  }
  const timer=setInterval(()=>publish('ping'),15000).unref();
  function close(){
    clearInterval(timer);
    for(const res of streams)res.end();
    server.close();server.closeAllConnections();
  }
  return {server,close,publish};
}

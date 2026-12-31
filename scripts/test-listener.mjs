import {randomInt} from 'node:crypto';
import {once} from 'node:events';
// Windows 动态端口可能命中浏览器和 Node fetch 禁用的端口。仅测试服务挑选高位端口。
export async function listenForTest(server,host){
 for(let attempt=0;attempt<12;attempt++){
  const ready=once(server,'listening');
  server.listen(randomInt(30000,40000),host);
  try{await ready;return}
  catch(err){if(!['EACCES','EADDRINUSE'].includes(err.code))throw err}
 }
 throw Error('没有可用的本地测试端口');
}

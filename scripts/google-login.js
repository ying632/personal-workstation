import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {agyRuntime} from '../src/adapters/agy-runtime.js';

try{
 const {env,exe,home}=agyRuntime();
 console.log('请在 Google 官方页面登录工作站专用账号，完成后回到工作站刷新「账号与额度」。');
 const proc=spawn(exe,['login'],{env,cwd:home,stdio:'inherit',windowsHide:true});
 const [code]=await once(proc,'close');
 if(code)throw Error('登录未完成，请检查浏览器授权。');
 console.log('登录完成。若账号发生变化，请刷新并重新绑定工位。');
}catch(e){console.error(e.message);process.exitCode=1}

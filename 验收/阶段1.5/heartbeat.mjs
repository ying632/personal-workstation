import fs from 'node:fs';
import {spawn} from 'node:child_process';
const mode=process.argv[2];
if(mode==='writer'){
 fs.writeFileSync('writer.pid',String(process.pid));
 const id=setInterval(()=>fs.appendFileSync('pulse.txt','.'),45);
 setTimeout(()=>clearInterval(id),12000);
}else{
 const p=spawn(process.execPath,[import.meta.filename,'writer'],{windowsHide:true,stdio:'ignore'});
 p.unref();
 if(mode==='drop')setTimeout(()=>process.exit(0),700);
 else setTimeout(()=>process.exit(0),13000);
}

import './project-temp.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {initStore} from '../src/store/state.js';
import {parseDraft} from '../web/composer.js';
import {displayName,replyNames} from '../web/avatars.js';

test('回复称呼使用英文名，保留代码、链接、文件名、轮次与其他数字',()=>{
 assert.equal(replyNames('**成员 1** 同意成员2，成员 3/4 请 @2 核对。'),'**Fairy** 同意Ghost，Jinni/Youkai 请 @Ghost 核对。');
 assert.equal(replyNames('工位 3 与成员 1、2、4'),'Jinni 与Fairy、Ghost、Youkai');
 const raw='第 2/2 轮，成员 10，成员 1.5，成员2.md，a@1.net，https://example.com/成员1\n\x60成员 2\x60\n~~~js\n成员 1/2 @4\n~~~';
 assert.equal(replyNames(raw),raw);
 assert.equal(replyNames(raw+'\n成员4'),raw+'\nYoukai');
});

test('HDD 英文、中文、数字与旧工位名称都映射到同一编号',()=>{
 for(const [n,[key,cn]] of [['Fairy','仙灵'],['Ghost','幽魂'],['Jinni','魔精'],['Youkai','妖怪']].entries()){
  const id=n+1;
  assert.equal(displayName(id),key);
  for(const alias of [key,key.toUpperCase(),cn,id,'成员'+id,'成员 '+id])
   assert.deepEqual(parseDraft('＠'+alias+'，测试',[3,4]),{ids:[id],body:'测试'});
 }
});
test('HDD 混选去重、按点名次序、正文引用不增员',()=>{
 assert.deepEqual(parseDraft('@Ghost @2 @Fairy @妖怪 @魔精 讨论 @所有人'),{ids:[2,1,4,3],body:'讨论 @所有人'});
 for(const alias of ['all','ALL','所有人'])assert.deepEqual(parseDraft('@'+alias+' 看看').ids,[1,2,3,4]);
 for(const name of ['Fairytale','2a','allied','10','Ghost_2','5'])assert.deepEqual(parseDraft('@'+name+' 原文',[3]).ids,[]);
 assert.deepEqual(parseDraft('提到 @Ghost 和 @all',[1]).ids,[1]);
});
test('HDD 界面使用本地资源和安全 DOM，不引入远端脚本、样式或字体',()=>{
 for(const file of fs.readdirSync(new URL('../web/',import.meta.url)).filter(f=>/\.(js|html|css|svg)$/.test(f))){
  const source=fs.readFileSync(new URL('../web/'+file,import.meta.url),'utf8');
  assert.doesNotMatch(source,/innerHTML|outerHTML|insertAdjacentHTML|document\.write\s*\(|@import|@font-face|(?:src|href)=["']https?:|url\(["']?https?:/i,file);
 }
});

test('群聊保存遇到 EBUSY 仅重试原子替换，长期占用有界退出，其他错误立即上报',t=>{
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'ws-hdd-state-')),home=path.join(tmp,'store');
 t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
 const {save,data}=initStore(home,tmp);
 const rename=fs.renameSync,file=path.join(home,'state.json'),attempts=[];
 let code='EBUSY',failures=2;
 t.mock.method(fs,'renameSync',(from,to)=>{
  if(to===file){
   attempts.push(from);
   if(failures-->0)throw Object.assign(Error(code),{code});
  }
  return rename(from,to);
 });
 data.steps.push({id:'single'});save();
 assert.equal(attempts.length,3);assert.equal(new Set(attempts).size,1);
 const good=fs.readFileSync(file,'utf8');assert.equal(JSON.parse(good).steps.length,1);
 failures=20;attempts.length=0;data.steps.push({id:'next'});
 assert.throws(save,/EBUSY/);assert.equal(attempts.length,5);assert.equal(fs.readFileSync(file,'utf8'),good);
 code='EACCES';attempts.length=0;assert.throws(save,/EACCES/);assert.equal(attempts.length,1);
});

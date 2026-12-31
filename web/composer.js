import {byName} from './avatars.js';
const prefix=new RegExp('^[@＠](所有人|all|(?:成员\\s*)?[1-4]|'+[...byName.keys()].join('|')+')(?![0-9a-zA-Z_])[\\s，,、：:]*','i');
// 权限上限由用户这一条消息决定。上一条只用于解析省略的交付物或方案，
// 不从模型回复、附件、历史模式或失败的任务推导授权。
const stopAction=/先别|别再|不要(?!有太多|太多|那么多|那么大|这么多)|别(?:执行|运行|修|写|改|动|删|操作|保存|启动|做|碰|导出|开发|生成)|不(?:需要|可以|可|准|允许|用|必|执行|修改|改|动|做|运行|写|保存|落盘|操作|生成|创建|导出)|禁止|无需|暂不|先不|只读|只(?:说|看|分析|讨论|给(?:思路|建议|内容|方案|代码|文本)|要建议|解释|回复|输出|要内容|要方案|要文本)|仅(?:看|讨论|分析|需回答|输出|回复)|假设|如果|例如|比如|举例|等我|等确认|等通知|先等|先停|暂停执行|先暂停|再决定|再考虑|暂缓|先讨论|先问我|确认后|等批准|未经确认|在聊天里|在对话里/;
const question=/[?？]|能否|能不能|是否|怎么|为何|哪些|什么|哪里|有无|可否|有何|哪种|哪个|哪儿|在哪|咋办|如何|为什么|会不会|可不可以|有没有|多久|多少|为啥|能不|可不|行不行|可行|了没|没做|[吗呢么嘛][。！!]?$/;
const explain=/^(?:讨论|分析|看[看下]|看一下|解释|评估|评审|确认|检查|比较|建议|说说|列出|介绍|说明|教我|告诉我|研究|判断|描述|预览|复述|翻译|考虑|想了解)/;
const deliverable=/(?:\.?(?:md|markdown|pdf|docx?|xlsx?|pptx?|csv|txt|json|html|zip)\b|文件|文档|工作簿|电子表格|演示文稿|压缩包)/i;
const fileRequest=/(?:保存为|保存到|保存成|存成|存为|另存|落盘|写入|写到|导出为|导出到|生成文件|输出到|打包成|放到)/;
const actionVerb=/^(?:执行|实施|落实|修改|改动|改一下|调整|修复|整改|优化|精简|重构|开发|编写|写个|写一|新建|创建|新增|添加|补齐|更新|实现|写入|运行|跑一下|跑一遍|跑测试|测试|复测|部署|安装|启动|重启|生成|保存|替换|重命名|应用补丁|改成|改为|改一改|完善|落地|合并到|打包|导出|刷新|打开|重新打开|重新运行|重新启动|重新测试|重新生成|同步一下|操作一下|动手|开工)/;
const preface=/^(?:(?:我(?:想要|想|希望|需要)(?:让)?|然后|随后|接下来|最后|顺便|并且|并|同时|请你|麻烦你|麻烦|帮忙|帮我|给我(?!一?[份个]|\.?[a-zA-Z])|替我|请|那就|那|你们|你来|你|直接|现在|进行|立即|马上|接着|继续|开始|先|再|来|一下|就|看着(?=改))\s*)+/;
const reportProblem=/失败|报错|出错|异常|一直|很慢|卡住|闪退|耗时|不生效|没反应|打不开|出现|似乎|有问题|不对|不行|未成功|无法|不能|不了/;
function orderOf(s){return s.trim().replace(/^(?:我)?想请/,'请').replace(preface,'').replace(/^只需(?:要)?(?:你们?)?(?=做|制作|创建|新建|导出|生成)/,'').replace(/[。！!]+$/,'').trim()}
// 先辨别哪些话在限定交付范围。只对明确的新成果请求放行，原文完整传给工位。
const keepOriginal=/(?:不要|不用|无需|禁止|不能|不得|不允许|不准|不|别)(?:再|去|直接)?(?:修改|更改|改动|改写|覆盖|改|动|碰|删除)(?:任何|项目中|项目里|项目内|已经)?(?:我[的们]?)?(?:现有|已有|既有|原有|原始|原来|原)(?:的)?(?:项目|工程|源|输入|数据|素材|代码|配置)?(?:文件|代码|工程|项目|素材|数据|脚本|目录|文档|件)(?!夹以外)|(?:现有|已有|原有|原始|原来|原)的?(?:项目|工程|源)?(?:文件|代码|素材|数据|文档)(?:都)?(?:不要|不许|禁止|不能|不得|不用|无需|别)(?:修改|覆盖|改动|改|动|碰|删除)/u;
const skipPlanning=/^(?:请|你)?(?:(?:无需|不需要|不用|不必|不要|别)(?:再一次|再次|再|继续)?(?:重复)?(?:讨论|分析|解释|复述)(?:一下)?(?:方案|思路|计划|步骤|了)?|(?:不要|别)(?:再)?只(?:给我?|提供|输出|讨论)(?:方案|建议|思路|步骤|代码))$/u;
const planOnly=/(?:先|只|仅)(?:给我?|出|做|要|提供|聊聊?|看|整理|讨论|分析)(?:一下|个|一份|一个|出)?(?:制作|执行|实施|可执行)?(?:方案|建议|计划|思路)(?:就好|就行|即可|吧)?$/u;
const noMorePlan=/^(?:我)?(?:不需要|无需|不要|不用|不必|别)(?:再)?(?:给我|提供|重复)?(?:制作|执行|实施)?(?:方案|思路|建议|步骤|计划)(?:了)?$/u;
const forbidsWork=/(?:别|不要|禁止|不得|不准|不允许|不)(?:实际|真正)?(?:制作|写入|创建|执行|动手|落盘|生成|保存|运行|交付)/u;
const editExisting=/^(?:修改|改动|覆盖|删除|重命名|替换|重构|更新|修复|调整|改写)|^(?:把|将).{0,80}(?:修改|覆盖|删掉|替换|改成|改为)/u;
const product=/(?:视频|动画|音频|音轨|歌曲|配乐|成品|成片|短片|样片|海报|图片|图表|网页|页面|网站|应用|游戏|原型|演示稿|幻灯片|报告|表格|脚本|\b(?:mp[34]|wav|flac|midi?|mov|webm|gif|png|jpe?g|svg|mv|ppt)\b)/iu;
function creation(order){
 if(!order||question.test(order)||explain.test(order)||reportProblem.test(order))return false;
 if(/(?:方案|思路|建议|方法|教程|步骤|流程|可行性|成本|风险|示例|计划|进度|要求|说明|原因|耗时|做法|注意事项|权限)(?:吧|即可|就行|给我看看|给我看|发我|发给我)?$/.test(order)&&!fileRequest.test(order))return false;
 if(/^(?:制作|生成|导出|创建|渲染|交付|做出)(?:环境|时(?!长)|前|后|过程|完|了|过|的|失败|工具|条件|能力|方式|按钮|选项|功能|需求|模式|说明|步骤|要求|需要|应该|可以|会|太|中|方面|由我|只是)/.test(order))return false;
 if(/^(?:实际|真正|动手|正式|直接|马上|开始|立刻|帮我|负责)*(?:制作|做出来|做出|做成|做个|做一(?:个|份|段|首|版|套|张)|制成|渲染|生成|导出|创建|新建|另存|打包)/.test(order))return true;
 if(/^(?:按|照|根据|基于|依照|把|将|用|在|到|只在|仅在|输出到).{1,120}?(?:制作|做出|做成|做个|制成|渲染|生成|导出|创建|新建|另存|写入|保存|打包)/.test(order))return true;
 if(/^(?:从|将|把|根据|按|基于|用|在).{1,120}(?:输出|整理成|汇总成|转成|导出为)/.test(order)&&(product.test(order)||deliverable.test(order)))return true;
 return (deliverable.test(order)||product.test(order))&&/^(?:给我|来一|交付|实际交付|做|提供|出一|输出|保存|写个|写一|整理成|汇总成|只生成|仅生成|只创建|仅创建)/.test(order);
}
export const preservesOriginals=text=>keepOriginal.test(text);
function constraints(clean){
 const raw=clean.split(/[，,。！!；;\n]+/).map(x=>x.trim()).filter(Boolean);
 const keep=preservesOriginals(clean);
 const clauses=raw.map(s=>{
  if(skipPlanning.test(s)||noMorePlan.test(s))return '';
  return keep?s.replace(keepOriginal,'保留原件'):s;
 }).filter(Boolean);
 return {keep,clauses,guard:clauses.join('，')};
}
function actionIn(order){
 if(!order||question.test(order)||explain.test(order))return false;
 if(/^(?:把|将|按|照|根据|基于).{1,72}(?:落地|做出来|做完)(?:一下|吧)?$/.test(order))return true;
 if(/^执行[：:]\s*\S/.test(order))return true;
 if(/^(?:给|写|输出|发|提供|整理|生成).*(?:示例|语法|格式|内容|思路|方案|建议|解释|用法|说明|分析|评价|看法)$/.test(order)&&!fileRequest.test(order)&&!/(?:md|markdown|pdf|docx?|xlsx?|pptx?)\s*(?:文件|文档)/i.test(order))return false;
 // 区分“执行模式”“保存按钮”“运行报错了”和真正的命令。
 if(/^(?:执行|运行|修改|优化|测试|开发|部署|更新|生成|保存|打开|刷新|导出|启动|重启|安装|操作)(?:选项|按钮|功能|入口|指令|流程|条件|要求|规则|方案|计划|内容|范围|问题|任务时|的时候|速度|太|很|会|需要|之前|之后|完|了|过|还没|没|不|被|有|好像|由我|要我|这两个字|这个词|这个选项|模式|环境|过程|时|中|后|前|的|器|完成|成功|权限|状态|记录|日志)/.test(order))return false;
 if(reportProblem.test(order)&&!/^修复/.test(order))return false;
 if(/^(?:把|将|对|按|根据|帮|给|拿|用|从).*(?:看看|看一下|评估|分析|讲解|解读|解释|检查|列出来|读一下|总结)(?:一下|下|吧)?$/.test(order))return false;
 if(/^(?:把|将|给|对|针对).{1,72}(?:缩小|放大|调大|调小|调高|调低|移除|隐藏|去掉|修好|做好|处理一下|精简一下|合并起来|补上)(?:一些|一点|点|一下|吧)?$/.test(order))return true;
 if(/^(?:执行|实施|落实)(?:这|上|前|刚才|刚刚|你说的|我们讨论的|已确认的).{0,30}(?:方案|计划|清单|建议)吧?$/.test(order))return true;
 if(/(?:思路|可行性|步骤|风险|原因|注意事项|方式|进度|情况|结果|权限|什么意思|次数|上限|成本|教程|方法|示例|格式说明)$/.test(order))return false;
 if(/^(?:把|将|对|按|照|基于|根据|按照|针对|整理|汇总|做|写|出|给|发|生成|输出|提供|制成|转换|形成|创建|导出|保存|存|另存|新建|做成|弄|来一|一[份个])/.test(order)&&
    (fileRequest.test(order)||deliverable.test(order)&&/^(?:给|来一|一[份个]|提供)|出一|生成|保存|导出|做成|制成|写成|整理成|整理为|汇总成|形成|转为|转成|创建|新建|打包|弄个|写个|写一|做个/.test(order)))return true;
 if(/(?:方案|建议|建议书|清单)$/.test(order))return false;
 if(/(?:日志|记录)$/.test(order)&&!/^(?:完善|写入|保存|生成|新建|创建)/.test(order))return false;
 if(/^(?:(?:按|照|按照).{1,36}|这么|这样)?(?:改|做|动手|开工|动手改|动手做|执行|办|操作)(?:起来|一下|下)?吧?$/.test(order))return true;
 if(/^(?:把|将|对|按|照|按照|针对|根据|基于|依照).{1,80}?(?:实施|执行|落实|改成|改为|改好|改掉|改一下|修改|调整|修复|优化|重构|更新|完善|生成|保存|写入|替换|重命名|改一改|开发|实现|运行|测试|打开|删除|删掉|加上|移到|换成|合并到|设为|设置为|精简|补齐|整改)/.test(order))return true;
 return actionVerb.test(order)||creation(order);
}
export function inferMode(text,previous){
 const t=text.trim();
 if(!t||/^[「『“"'~>]|^\x60|(?:^|\n)\s*(?:>|~~~|\x60\x60\x60)|\x60\x60\x60/.test(t))return 'discuss';
 // 引号里的命令、日志和代码不能独立触发派发。
 const clean=t.replace(/“[^”]*”|「[^」]*」|『[^』]*』|"[^"]*"|'[^']*'|\x60[^\x60]*\x60/g,'引用');
 const {keep,clauses,guard}=constraints(clean);
 if(stopAction.test(guard)||forbidsWork.test(guard)||/仅供|假如|举个例子|等你确认|先征求|再动手前|未授权|不许|先确认再|只需(?:要)?(?:你)?(?:给建议|说|讲|回|分析|看|解释)|下列是|以下(?:为|是)(?:日志|例子|示例|原文|报错)/.test(guard))return 'discuss';
 if(clauses.some((s,i)=>planOnly.test(s)&&!(s.includes('先')&&/^(?:然后|再)?(?:直接|实际|立即)/.test(clauses[i+1]||''))))return 'discuss';
 if(keep&&(!clauses.some(s=>creation(orderOf(s)))||clauses.some(s=>editExisting.test(orderOf(s)))))return 'discuss';
 const last=clauses.at(-1)||'';
 if(/^(?:给|出|提供|说说|讨论|分析|讲讲|看看|想要|帮我想)(?:我)?(?:下|一?[个份点]|一下)?(?:.{0,14})(?:方案|建议|思路|原因|做法|意见|风险|可行性|效果怎么样)$/.test(last)&&!deliverable.test(last))return 'discuss';
 if(question.test(last)||reportProblem.test(last)&&!/^修复/.test(orderOf(last)))return 'discuss';
 // 问法或说明里列举的步骤不当作命令，除非用户另外明确指定动作。
 const order=orderOf(last);
 if(clauses.length>1&&clauses.slice(0,-1).some(s=>question.test(s)||/^(?:解释|说明|比如|示例|讨论|假如|翻译|告诉我|研究|了解|知道)/.test(orderOf(s))))
  return /^(?:然后|现在|接着|你来|帮我|请你|请直接|请帮我|直接)/.test(last)&&actionIn(order)?'execute':'discuss';
 if(clauses.some(s=>actionIn(orderOf(s))))return 'execute';
 // 省略宾语时只承接当前话题上一次已完成的讨论。单说“继续”不重跑。
 if(previous?.status==='done'&&previous.mode==='discuss'&&!previous.summaryTarget&&!stopAction.test(previous.text)){
  if(/^(?:按|照|按照)(?:上面|刚才|你说|这个|那个|第[一二三四五六\d]+|方案[一二三四五六A-F\d])(?:的)?(?:个|条|种|套|方案|建议)?来吧?$/i.test(order)&&/方案|建议|思路|选择|选项|清单|设计/.test(previous.text))return 'execute';
  if(/^(?:用)?\.?(?:md|markdown|pdf|docx?|xlsx?|pptx?|csv|txt)(?:文件)?(?:就行|即可|吧|好了)$/i.test(order)&&/整理|汇总|报告|清单|文件|导出|保存|文档/.test(previous.text))return 'execute';
 }
 return 'discuss';
}
export function parseDraft(value,previous=[],all=[1,2,3,4]){
 const ids=new Set();
 let body=value.trimStart(),match;
 while((match=body.match(prefix))){
  const key=match[1].toLowerCase();
  if(key==='所有人'||key==='all')for(const id of all)ids.add(id);
  else ids.add(byName.get(key)??Number(key.slice(-1)));
  body=body.slice(match[0].length);
 }
 return {ids:ids.size?[...ids]:/^[@＠]/.test(value.trimStart())?[]:previous.filter(id=>all.includes(id)),body};
}
export const draftKey=(project,thread)=>'ws_draft:'+project+':'+thread;
export function cleanDrafts(storage,projects,now=Date.now()){
 const valid=new Set(projects.flatMap(p=>p.threads.map(t=>draftKey(p.id,t.id))));
 for(const key of Object.keys(storage)){
  if(!key.startsWith('ws_draft:'))continue;
  try{
   const d=JSON.parse(storage.getItem(key));
   if(!valid.has(key)||!d?.updated||now-d.updated>30*86400000)storage.removeItem(key);
  }catch{storage.removeItem(key)}
 }
}
export function estimateContext(t,steps,executions){
 const first=t.messages.findIndex(m=>m.id===t.summaryUntilMessageId)+1;
 const recent=t.messages.slice(first).filter(m=>!m.summaryTarget);
 const ids=new Set(recent.map(m=>m.id));
 const parts=[t.summary||'',...recent.map(m=>m.text)];
 for(const s of steps)if(ids.has(s.chatId))parts.push(executions[s.executionIds.at(-1)]?.answer||'');
 return new TextEncoder().encode(parts.join('\n')).length;
}

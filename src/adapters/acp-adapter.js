export const dshLevels=['off','low','high','max'];
function levels(config){
 return dshLevels.filter(k=>config?.options?.some(o=>o.value===k));
}
export function officialModels(config){
 const list=[];
 function visit(items){
  for(const opt of items||[]){
   if(opt.options)visit(opt.options);
   if(typeof opt.value!=='string')continue;
   try{
    const [provider,id]=JSON.parse(opt.value);
    if(provider==='deepseek-official'&&typeof id==='string')list.push(id);
   }catch{}
  }
 }
 visit(config?.options);
 if(config?.currentValue)visit([{value:config.currentValue}]);
 return [...new Set(list)];
}
export async function deepseek({step,dir,text,metadata,authorize,call,send,emit,onEvent,onCancel,isAborted}){
 if(!metadata&&!step.billingConfirmed)throw Error('未确认本次按量计费');
 const init=await call('initialize',{clientInfo:{name:'personal_workstation',version:'0.1.0'},protocolVersion:1,clientCapabilities:{}});
 if(init.protocolVersion!==1)throw Error('ACP 协议不兼容');
 const session=await call('session/new',{cwd:dir,mcpServers:[]});
 const sessionId=session.sessionId;
 const config=session.configOptions?.find(o=>o.id==='model');
 const list=officialModels(config);
 if(!list.length)throw Error('没有发现 DeepSeek 官方 API 模型，未切换计费渠道');
 emit('models',list);
 const canSee=init.agentCapabilities?.promptCapabilities?.image===true;
 emit('imageModels',canSee?list:[]);
 if(step.images?.length&&!canSee)throw Error('DeepSeek Harness 暂不支持图片，请移除截图');
 const reasoning=session.configOptions?.find(o=>o.id==='reasoning_effort');
 emit('dshLevels',{choices:levels(reasoning),current:reasoning?.currentValue});
 if(metadata){
  if(init.agentCapabilities?.sessionCapabilities?.close)await call('session/close',{sessionId});
  return;
 }
 const expected=JSON.stringify(['deepseek-official',step.model]);
 if(!list.includes(step.model))throw Error('模型已不可用，请刷新工位设置');
 let options=session.configOptions;
 if(config.currentValue!==expected){
  const updated=await call('session/set_config_option',{sessionId,configId:'model',value:expected});
  options=updated.configOptions;
  if(options?.find(o=>o.id==='model')?.currentValue!==expected)throw Error('模型切换未确认，已停止发送');
 }
 const current=()=>options?.find(o=>o.id==='reasoning_effort');
 if(step.effort!=null){
  if(!levels(current()).includes(step.effort))throw Error('Harness 不支持所选推理强度，请刷新并重新选择');
  if(current().currentValue!==step.effort){
   ({configOptions:options}=await call('session/set_config_option',{sessionId,configId:'reasoning_effort',value:step.effort}));
   if(current()?.currentValue!==step.effort||options?.find(o=>o.id==='model')?.currentValue!==expected)throw Error('模型或推理强度未确认，已停止发送');
  }
 }
 if(dshLevels.includes(current()?.currentValue))emit('effort',current().currentValue);
 emit('identity','DeepSeek 本机 API · 计费账号未核实');emit('session',sessionId);
 let failed=false;
 onCancel(()=>send({method:'session/cancel',params:{sessionId}}));
 onEvent((method,p)=>{
  if(method!=='session/update'||p.sessionId!==sessionId)return;
  const u=p.update;
  if(u.sessionUpdate==='agent_message_chunk'&&u.content?.type==='text')emit('delta',u.content.text);
  if(u.sessionUpdate==='tool_call')emit('log',u.title+' '+(u.rawInput?.command||u.rawInput?.path||''));
  if(u.sessionUpdate==='tool_call_update'){
   if(u.status==='failed')failed=true;
   const code=u.rawOutput?.exitCode??u.rawOutput?.exit_code;
   if(Number.isInteger(code))emit('terminal',{name:u.title||'Harness',code});
   emit('log',[u.status,...(u.content||[]).map(x=>x.content?.text)].filter(Boolean).join('\n'));
  }
  if(u.sessionUpdate==='usage_update')emit('usage',{used:u.used,size:u.size});
 });
 if(isAborted())return;
 if(!step.native&&!await authorize({label:'在副本执行 · 按量 API',target:step.text,canAllow:true}))throw Error('本次任务未获批准');
 if(isAborted())return;
 const r=await call('session/prompt',{sessionId,prompt:[{type:'text',text},...(step.images||[]).map(({data,mime})=>({type:'image',data,mimeType:mime}))]},null);
 if(Number.isSafeInteger(r.usage?.totalTokens))emit('usage',{tokens:r.usage.totalTokens});
 if(init.agentCapabilities?.sessionCapabilities?.close)await call('session/close',{sessionId});
 if(r.stopReason!=='end_turn'||failed)throw Error('任务未完整执行，请核对工具日志');
}

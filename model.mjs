// 外部模式仅允许显式启用一次。限制请求次数不能保证免费，先核实平台额度。
export function createReviewer(env,send=fetch){
  let used=false;
  return async function suggest(title){
    const remote=env.AI_URL;
    const headers={'Content-Type':'application/json'};
    const error=(status,message)=>Object.assign(new Error(message),{status});
    let endpoint='http://127.0.0.1:17561/api/chat';
    if(remote){
      const url=URL.parse(remote);
      if(!url||url.protocol!=='https:'||url.username||url.password||url.search||url.hash||
        !env.AI_KEY||!env.AI_MODEL||env.AI_ONCE!=='1') throw error(503,'请核对外部模型配置及单次授权');
      if(used) throw error(429,'本次服务已尝试调用一次外部模型，不再重复请求');
      used=true;
      endpoint=url.href;
      headers.Authorization='Bearer '+env.AI_KEY;
    }
    const request={model:remote?env.AI_MODEL:'qwen2.5:0.5b-instruct',stream:false,
      messages:[{role:'user',content:'请用中文为下列任务提出一条可以实际执行的验收建议，说明输入和预期结果。任务：'+title}],
      ...(remote?{max_tokens:128,...(['qwen-plus','qwen3.5-35b-a3b'].includes(env.AI_MODEL)?{enable_thinking:false}:{})}:{options:{num_predict:80,num_thread:4,temperature:0.1}})};
    try{
      const response=await send(endpoint,{method:'POST',headers,redirect:'error',signal:AbortSignal.timeout(180000),body:JSON.stringify(request)});
      if(!response.ok) throw Error();
      const body=await response.json();
      const answer=remote?body.choices?.[0]?.message?.content:body.message?.content;
      if(typeof answer!=='string'||!answer.trim())throw Error();
      return (remote?'外部模型':'本机 Qwen')+'建议 · '+answer.trim();
    }catch{throw error(502,'模型暂不可用，请检查服务和配置。仍可手动登记验收依据。')}
  }
}

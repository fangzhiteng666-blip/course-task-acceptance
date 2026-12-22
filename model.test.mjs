import assert from 'node:assert/strict';
import {createReviewer} from './model.mjs';
// 仅模拟协议，使用保留域名与虚构配置，禁止网络访问。
const cfg={AI_URL:'https://example.invalid/compatible-mode/v1/chat/completions',AI_MODEL:'qwen-plus',AI_ONCE:'1',AI_KEY:'dummy'};
let calls=0;
const ask=createReviewer(cfg,async(url,init)=>{
  calls++;
  assert.equal(url,cfg.AI_URL);
  assert.equal(init.headers.Authorization,'Bearer dummy');
  assert.equal(init.redirect,'error');
  const data=JSON.parse(init.body);
  assert.equal(data.enable_thinking,false);
  assert.equal(data.max_tokens,128);
  assert.equal(data.messages.length,1);
  assert.ok(data.messages[0].content.endsWith('按关键词检索图书'));
  return Response.json({choices:[{message:{content:'模拟建议'}}]});
});
await assert.rejects(createReviewer({...cfg,AI_ONCE:''},()=>{calls++})('测试'),{status:503});
const first=ask('按关键词检索图书');
await assert.rejects(ask('另一项'),{status:429});
assert.equal(await first,'外部模型建议 · 模拟建议');
assert.equal(calls,1);
for(const response of [new Response(null,{status:401}),Response.json({choices:[]})]){
  const bad=createReviewer(cfg,async()=>response);
  await assert.rejects(bad('任务'),{status:502});
  await assert.rejects(bad('任务'),{status:429});
}
console.log('PASS offline protocol only, no network: authorization, request, result, concurrency, failure, no retry');

const alternate=createReviewer({...cfg,AI_MODEL:'qwen3.5-35b-a3b'},async(url,init)=>{
  const request=JSON.parse(init.body)
  assert.equal(request.model,'qwen3.5-35b-a3b')
  assert.equal(request.enable_thinking,false)
  return Response.json({choices:[{message:{content:'模拟返回'}}]})
})
assert.equal(await alternate('测试'),'外部模型建议 · 模拟返回')
console.log('PASS offline qwen3.5-35b-a3b request')

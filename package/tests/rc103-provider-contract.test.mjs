// Response shapes copied from the providers' official documentation, checked on 2026-12-28.
// They are fixtures: they prove how SumAI reads a documented reply, not that a live call was made.
import test from 'node:test';
import assert from 'node:assert/strict';
import {race} from '../scripts/race.mjs';
import {recoveryAdvice} from '../scripts/recovery-advice.mjs';
import {isComplete,isTruncated} from '../scripts/completion.mjs';
const KEYS={openai:'OPENAI_API_KEY',anthropic:'ANTHROPIC_API_KEY',gemini:'GEMINI_API_KEY',deepseek:'DEEPSEEK_API_KEY',mistral:'MISTRAL_API_KEY',xai:'XAI_API_KEY',groq:'GROQ_API_KEY',openrouter:'OPENROUTER_API_KEY'};
const env=Object.fromEntries(Object.entries(KEYS).map(([p,k])=>[k,`fixture-${p}-key`]));
const now=()=>Date.parse('2026-12-28T12:00:00Z');
const rates={inputUsdPerMillion:1,outputUsdPerMillion:2,cachedInputUsdPerMillion:.5,cacheWriteUsdPerMillion:1.25};
const ask=(provider,reply,extra={})=>{
  let calls=0;const local=['ollama','llamacpp','lmstudio','vllm'].includes(provider);
  const fetcher=async()=>{calls++;return typeof reply==='function'?reply():Response.json(reply);};
  return race({prompt:'What is 101*3?',targets:[{id:'a',provider,model:'m'}],maxTokens:64,timeoutMs:5000,...(local?{}:{allowCloud:true,pricing:{catalog:{schemaVersion:1,catalogVersion:'t',entries:[{provider,model:'m',currency:'USD',effectiveFrom:'2026-12-01',retrievedAt:'2026-12-28',source:{kind:'provider_price_page',reference:'fixture'},rates}]}}}),...extra},{env,now,fetcher})
    .then(r=>({report:r,result:r.results[0],cost:r.budget.observedEstimatedUsd,calls:()=>calls}));
};
const chat=(message,finish_reason='stop',usage)=>({choices:[{index:0,message:{role:'assistant',...message},finish_reason}],...(usage?{usage}:{})});

test('xAI documented usage: reasoning is outside completion_tokens and billed as output',async()=>{
  const usage={prompt_tokens:32,completion_tokens:9,total_tokens:135,prompt_tokens_details:{text_tokens:32,audio_tokens:0,image_tokens:0,cached_tokens:6},completion_tokens_details:{reasoning_tokens:94,audio_tokens:0,accepted_prediction_tokens:0,rejected_prediction_tokens:0},num_sources_used:0};
  const {result,cost}=await ask('xai',chat({content:'101 multiplied by 3 is 303.',refusal:null},'stop',usage));
  // 103 output tokens exceed the 64 asked for, but xAI limits visible tokens only.
  assert.equal(result.status,'ok');assert.equal(result.usage.outputTokens,103);assert.equal(result.usage.visibleOutputTokens,9);assert.equal(result.usage.reasoningTokens,94);
  assert.deepEqual(result.usage.categories,{uncachedInput:26,cachedInput:6,cacheWrite:0,output:103});assert.equal(cost,(26+3+206)/1e6);
  const over=await ask('xai',chat({content:'x'},'stop',{...usage,completion_tokens:65,total_tokens:32+65+94}));
  assert.equal(over.result.error,'reported_output_limit_exceeded');
});
test('the xAI reading applies to xAI only and never to contradictory totals',async()=>{
  const usage={prompt_tokens:32,completion_tokens:9,total_tokens:135,completion_tokens_details:{reasoning_tokens:94}};
  for(const [p,u] of [['groq',usage],['xai',{...usage,total_tokens:134}]]){const {result,cost}=await ask(p,chat({content:'303'},'stop',u));assert.equal(result.usage.categories,null);assert.equal(cost,null);}
  const folded=await ask('xai',chat({content:'303'},'stop',{prompt_tokens:32,completion_tokens:50,total_tokens:82,completion_tokens_details:{reasoning_tokens:40}}));
  assert.equal(folded.result.usage.outputTokens,50);assert.equal(folded.cost,132/1e6);
});
test('DeepSeek documented cache counters are priced when they repeat the standard detail',async()=>{
  const u={prompt_tokens:100,completion_tokens:5,total_tokens:105,prompt_tokens_details:{cached_tokens:80},prompt_cache_hit_tokens:80,prompt_cache_miss_tokens:20,completion_tokens_details:{reasoning_tokens:2}};
  assert.equal((await ask('deepseek',chat({content:'303',reasoning_content:'think'},'stop',u))).cost,(20+40+10)/1e6);
  assert.equal((await ask('deepseek',chat({content:'303'},'stop',{...u,prompt_cache_miss_tokens:21}))).cost,null);
  assert.equal((await ask('groq',chat({content:'303'},'stop',u))).cost,null);
});
test('OpenAI text and cache-write details are priced in their own category',async()=>{
  const u={prompt_tokens:2000,completion_tokens:10,total_tokens:2010,prompt_tokens_details:{cached_tokens:500,cache_write_tokens:1000,audio_tokens:0,text_tokens:2000},completion_tokens_details:{reasoning_tokens:4,audio_tokens:0,accepted_prediction_tokens:0,rejected_prediction_tokens:0,text_tokens:6}};
  const {result,cost}=await ask('openai',chat({content:'303',refusal:null},'stop',u));
  assert.deepEqual(result.usage.categories,{uncachedInput:500,cachedInput:500,cacheWrite:1000,output:10});assert.equal(result.usage.accountingComplete,false);assert.equal(cost,(500+250+1250+20)/1e6);
  assert.equal((await ask('openai',chat({content:'303'},'stop',{...u,prompt_tokens_details:{cached_tokens:1500,cache_write_tokens:1000}}))).cost,null);
  assert.equal((await ask('openai',chat({content:'303'},'stop',{...u,prompt_tokens_details:{text_tokens:2001}}))).cost,null);
});
test('Mistral thinking chunks are left out and the answer chunks are kept',async()=>{
  const content=[{type:'thinking',thinking:[{type:'text',text:'secret steps'}]},{type:'text',text:'30'},{type:'text',text:'3'}];
  const {result,cost}=await ask('mistral',chat({content},'stop',{prompt_tokens:10,completion_tokens:5,total_tokens:15,prompt_tokens_details:null}));
  assert.equal(result.text,'303');assert.equal(isComplete(result),true);assert.equal(cost,20/1e6);
  for(const bad of [['303'],[{text:'303'}],[{type:'text',text:303}]])assert.equal((await ask('mistral',chat({content:bad}))).result.error,'invalid_response_shape');
  assert.equal((await ask('openai',chat({content}))).result.error,'no_text_response');
});
test('OpenRouter and Anthropic null counters mean not reported',async()=>{
  assert.equal((await ask('openrouter',chat({content:'303'},'stop',{prompt_tokens:10,completion_tokens:5,total_tokens:15,prompt_tokens_details:{cached_tokens:0,audio_tokens:0,cache_write_tokens:0,video_tokens:0},completion_tokens_details:{reasoning_tokens:2,audio_tokens:null,accepted_prediction_tokens:null},cost:.0012,is_byok:false}))).cost,20/1e6);
  const {result,cost}=await ask('anthropic',{type:'message',role:'assistant',content:[{type:'thinking',thinking:'',signature:'s'},{type:'text',text:'303'}],stop_reason:'end_turn',usage:{input_tokens:10,output_tokens:5,cache_creation_input_tokens:null,cache_read_input_tokens:null,cache_creation:null,server_tool_use:null,output_tokens_details:{thinking_tokens:3},service_tier:'standard',inference_geo:'global'}});
  assert.equal(result.text,'303');assert.equal(result.usage.reasoningTokens,3);assert.equal(cost,20/1e6);
});
const gem=(finishReason,text='303')=>({candidates:[{content:{role:'model',parts:[{text}]},finishReason}]}),anth=stop_reason=>({role:'assistant',content:[{type:'text',text:'303'}],stop_reason});
for(const [provider,reply,finish] of [
  ['mistral',chat({content:'303'},'model_length'),'length'],['openai',chat({content:'303'},'content_filter'),'blocked'],
  ['deepseek',chat({content:'303'},'insufficient_system_resource'),'incomplete'],['deepseek',chat({content:'303'},'aborted'),'incomplete'],
  ['anthropic',anth('model_context_window_exceeded'),'max_tokens'],['anthropic',anth('pause_turn'),'incomplete'],['anthropic',anth('refusal'),'refusal'],
  ['gemini',gem('CONTINUATION'),'MAX_TOKENS'],['gemini',gem('SAFETY'),'blocked'],['gemini',gem('RECITATION'),'blocked'],['gemini',gem('MALFORMED_FUNCTION_CALL'),'tool_calls'],
  ['gemini',gem('NEW_REASON'),null],['openai',chat({content:'303'},'model_length'),null]
])test(`documented stop reason ${provider} ${reply.stop_reason??reply.candidates?.[0].finishReason??reply.choices[0].finish_reason} is not a complete answer`,async()=>{
  const {report,result}=await ask(provider,reply);
  assert.equal(result.finish,finish);assert.equal(isComplete(result),false);assert.equal(isTruncated(result),['length','max_tokens','MAX_TOKENS'].includes(finish));assert.equal(report.provisionalTargetId,null);
});
test('a limit used up by reasoning is named as such and never retried',async()=>{
  const retry={maxAttempts:3,baseDelayMs:0,maxDelayMs:0,categories:['provider_server_error','rate_limit_or_quota','timeout','transport_or_response_error']};
  for(const [p,reply] of [['openai',chat({content:''},'length')],['deepseek',chat({content:null,reasoning_content:'…'},'length')],['mistral',chat({content:[{type:'thinking',thinking:[]}]},'length')],
    ['anthropic',{content:[{type:'thinking',thinking:'…'}],stop_reason:'max_tokens'}],['gemini',{candidates:[{content:{role:'model'},finishReason:'MAX_TOKENS'}]}],['ollama',{message:{role:'assistant',content:'',thinking:'…'},done:true,done_reason:'length'}]]){
    const {result,calls}=await ask(p,reply,{retry,maxCloudCalls:3});
    assert.equal(result.error,'output_limit_before_text',p);assert.equal(result.errorCategory,'output_limit_reached');assert.equal(calls(),1);
  }
  assert.equal((await ask('openai',chat({content:''},'stop'))).result.error,'no_text_response');
});
test('a failure reported inside a 200 reply is a failure, even with partial text',async()=>{
  const partial=chat({content:'half an ans'},'error');partial.choices[0].error={code:502,message:'upstream secret detail'};
  for(const p of ['openrouter','mistral']){const {report,result}=await ask(p,partial);assert.equal(result.error,'provider_reported_error');assert.equal(result.errorCategory,'transport_or_response_error');assert.equal(JSON.stringify(report).includes('secret detail'),false);}
});
const google={error:{code:400,message:'API key not valid. Please pass a valid API key.',status:'INVALID_ARGUMENT',details:[{'@type':'type.googleapis.com/google.rpc.ErrorInfo',reason:'API_KEY_INVALID',domain:'googleapis.com'}]}};
const grok={code:'invalid-argument',error:'Incorrect API key provided. You can obtain an API key from https://console.x.ai.'};
test('Google and xAI report a wrong key with status 400; both real replies are recognised',async()=>{
  for(const [p,body] of [['gemini',google],['xai',grok]]){
    const {report,result}=await ask(p,()=>Response.json(body,{status:400}),{circuitBreaker:{failureThreshold:6}});
    assert.equal(result.error,'api_key_rejected');assert.equal(result.errorCategory,'authentication_or_permission');assert.equal(report.circuit.states[0].open,true);assert.equal(JSON.stringify(report).includes('console.x.ai'),false);
  }
});
test('other 400 replies, other providers and unreadable bodies keep the plain status',async()=>{
  for(const [p,make] of [['gemini',()=>Response.json({error:{code:400,status:'INVALID_ARGUMENT',details:[{reason:'BAD_FIELD'}]}},{status:400})],['xai',()=>Response.json({error:'Model not found'},{status:400})],['openai',()=>Response.json(grok,{status:400})],
    ['xai',()=>new Response('not json',{status:400})],['gemini',()=>new Response(null,{status:400})],['gemini',()=>new Response(new Uint8Array(3*1024*1024),{status:400})]]){
    const {result}=await ask(p,make);assert.equal(result.error,'http_400');assert.equal(result.errorCategory,'request_rejected');
  }
});
test('a stalled 400 body ends at the deadline',async()=>{
  const {result}=await ask('gemini',()=>new Response(new ReadableStream({}),{status:400}),{timeoutMs:1000});
  assert.equal(result.error,'timeout');assert.ok(result.latencyMs<3000);
});
test('402 means an empty balance: no retry, and the circuit opens',async()=>{
  const {report,result,calls}=await ask('deepseek',()=>Response.json({},{status:402}),{retry:{maxAttempts:3,baseDelayMs:0,maxDelayMs:0},maxCloudCalls:3,circuitBreaker:{failureThreshold:6}});
  assert.equal(result.errorCategory,'insufficient_balance');assert.equal(calls(),1);assert.equal(report.circuit.states[0].open,true);
});
test('recovery advice accepts reports that carry the new failure codes',async()=>{
  const cloudRates={rates:{a:{inputUsdPerMillion:1,outputUsdPerMillion:2}}};
  for(const [provider,make,reason] of [['gemini',()=>Response.json(google,{status:400}),'authentication_or_permission'],['openai',()=>Response.json(chat({content:''},'length')),'output_limit_reached'],
    ['openrouter',()=>Response.json(chat({content:'x'},'error')),'transport_or_response_error'],['deepseek',()=>Response.json({},{status:402}),'insufficient_balance']]){
    const originalRequest={prompt:'What is 101*3?',targets:[{id:'a',provider,model:'m'}],maxTokens:64,allowCloud:true,...cloudRates};
    const report=await race(originalRequest,{env,now,fetcher:async()=>make()});
    const out=recoveryAdvice({originalRequest,originalPlannedAtMs:now(),report,alternatives:[{id:'next',request:{prompt:'What is 101*3?',targets:[{id:'b',provider:'ollama',model:'m'}],maxTokens:64,allowCloud:false}}],limits:{maxCalls:4,maxCloudCalls:2,maxOutputTokens:2000,estimatedBudgetUsd:1},history:[],minSamples:10,ranking:'reliability_first'},env,{now});
    assert.equal(out.findings[0].reason,reason);assert.equal(out.recommendedAlternativeId,'next');
  }
});
test('vLLM sends null for counters it does not track',async()=>{
  // Usage block captured from a real vLLM 0.32.0 server on 2026-12-28.
  const {result}=await ask('vllm',chat({content:'Hello!',refusal:null,reasoning:null},'stop',{prompt_tokens:30,total_tokens:39,completion_tokens:9,prompt_tokens_details:null,completion_tokens_details:null}));
  assert.equal(result.usage.accountingComplete,true);
});

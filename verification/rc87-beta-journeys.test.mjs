// Controlled beta simulation; NOT live provider, production payment or real-user evidence.
// Run from a verified RC87 checkout: node --test verification/rc87-beta-journeys.test.mjs
// No external services, credentials or model-generated code. All responses are operator fixtures.
import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createUsageAccount } from '../package/scripts/usage-accounting.mjs';
import { signEntitlement } from '../package/scripts/license.mjs';
import { runCommercialRace, runCommercialCombined } from '../package/scripts/task-orchestrator.mjs';
import { acceptance } from '../package/scripts/acceptance.mjs';
import { buildTrace, writeTrace } from '../package/scripts/trace-export.mjs';
import { createMemoryEventStore, createPaymentGateway, signWebhookPayload, claimFounderEntitlement } from '../package/scripts/payments.mjs';
import { runIsolatedTests } from '../package/scripts/isolated-test.mjs';

const NOW = Date.UTC(2026,11,31,23,59);
const DAY = 86_400_000;
const keys = generateKeyPairSync('ed25519');
const policy = Object.freeze({perTaskLimitUsd:0,dailyLimitUsd:0,monthlyLimitUsd:0});
const baseEnv = Object.freeze({SUMAI_OLLAMA_MODEL:'synthetic-local'});
const local = {prompt:'Return the integer 42',providers:['ollama'],allowCloud:false,privacy:{mode:'local_only'},check:{kind:'number',expected:42,absoluteTolerance:0},maxTokens:64};
const two = {...local,providers:undefined,targets:[{id:'a',provider:'ollama',model:'fixture-a'},{id:'b',provider:'lmstudio',model:'fixture-b'}]};
delete two.providers;
const localReply = (text='42') => Response.json({message:{content:text},done:true,done_reason:'stop',prompt_eval_count:7,eval_count:1});
const compatibleReply = (text='42') => Response.json({choices:[{message:{content:text},finish_reason:'stop'}],usage:{prompt_tokens:7,completion_tokens:1}});
const MOCK = (url,text='42') => {
  const u = new URL(url);
  assert.equal(u.hostname,'127.0.0.1','unapproved egress');
  assert.ok(['11434','1234','8080','8000'].includes(u.port),'unapproved test endpoint');
  return u.port==='11434'?localReply(text):compatibleReply(text);
};
const opts = (now=NOW,revoked=[]) => ({publicKeys:{beta:keys.publicKey},nowMs:now,graceMs:0,revoked});
const lic = (plan='free',id='beta-fixture',expiresAt=plan==='founder_lifetime'?null:NOW+30*DAY) => signEntitlement({
  schemaVersion:1,licenseId:id,plan,issuedAt:NOW-DAY,expiresAt,keyId:'beta',deviceId:null
},keys.privateKey,'beta');
const originalFetch = globalThis.fetch;
globalThis.fetch = async () => { throw new Error('network prohibited by beta harness'); };
async function temp(fn) {
  const dir = await mkdtemp(join(tmpdir(),'sumai-beta-journey-'));
  try { return await fn(dir); }
  finally { await rm(dir,{recursive:true,force:true}); }
}
function actor(dir,id,plan='free',now=()=>NOW) {
  let calls=0;
  const path=join(dir,id+'.json');
  const account=createUsageAccount({path,planId:plan,now});
  const envelope=lic(plan,id);
  const run=(taskId,input=local,extra={})=>runCommercialRace({input,taskId,envelope,licenseOptions:opts(now()),account,spendPolicy:policy,env:baseEnv,raceOptions:{fetcher:async url=>{calls++;return MOCK(url);}},...extra});
  return {account,run,envelope,path,calls:()=>calls};
}
const completed = async (p)=>assert.equal((await p).status,'completed');
const usage = async (a,total,advanced) => {
  const s=await a.snapshot();
  assert.equal(s.totalUsed,total);assert.equal(s.advancedUsed,advanced);assert.equal(s.reserved,0);
  return s;
};

test('01 newcomer: real loopback HTTP adapter, one planned and one fixed smoke request',async()=>{
  let calls=0, request;
  const server=createServer(async (req,res)=>{
    calls++;
    let body=''; for await(const c of req)body+=c;
    request={method:req.method,url:req.url,payload:JSON.parse(body)};
    res.writeHead(200,{'content-type':'application/json'});
    res.end(JSON.stringify({message:{content:'42'},done:true,done_reason:'stop',prompt_eval_count:7,eval_count:1}));
  });
  server.listen(11434,'127.0.0.1');
  await once(server,'listening'); // fail instead of contacting an existing external or local service
  try {
    const input={provider:'ollama',model:'operator-fixture',maxTokens:64};
    const plan=await acceptance(input,{env:{},execute:false});
    assert.equal(plan.status,'planned');assert.equal(plan.plannedCloudCalls,0);assert.equal(calls,0);
    const guardedFetch=async (url,options)=>{
      assert.equal(String(url),'http://127.0.0.1:11434/api/chat');
      return originalFetch(url,options);
    };
    const out=await acceptance(input,{env:{},execute:true,fetcher:guardedFetch});
    assert.equal(out.status,'pass');assert.equal(calls,1);assert.equal(request.method,'POST');
    assert.equal(request.payload.model,'operator-fixture');
    assert.match(request.payload.messages[0].content,/19 \+ 23/);
  } finally { server.closeAllConnections(); await new Promise(resolve=>server.close(resolve)); }
});

test('02 free learner: 20 advanced + 80 standard tasks, then both gates refuse before dispatch',()=>temp(async dir=>{
  const a=actor(dir,'learner');
  for(let i=0;i<20;i++)await completed(a.run('advanced-'+i,two));
  await assert.rejects(a.run('advanced-over',two),{code:'advanced_quota_exceeded'});
  for(let i=0;i<80;i++)await completed(a.run('standard-'+i));
  await assert.rejects(a.run('total-over'),{code:'task_quota_exceeded'});
  assert.deepEqual((await usage(a.account,100,20)).remaining,{total:0,advanced:0});assert.equal(a.calls(),120);
}));

test('03 busy user: concurrent tasks at final free slot and idempotent replay',()=>temp(async dir=>{
  const a=actor(dir,'busy');
  for(let i=0;i<99;i++)await completed(a.run('prior-'+i));
  const results=await Promise.allSettled(Array.from({length:8},(_,i)=>a.run('final-'+i)));
  const success=results.filter(r=>r.status==='fulfilled');
  assert.equal(success.length,1);assert.equal(success[0].value.status,'completed');
  for(const r of results.filter(r=>r.status==='rejected'))assert.equal(r.reason.code,'task_quota_exceeded');
  assert.equal((await a.run(success[0].value.taskId)).status,'already_committed');
  await usage(a.account,100,0);assert.equal(a.calls(),100);
}));

test('04 month-end user: simultaneous independent accounts, rollover and clock rollback',()=>temp(async dir=>{
  let clock=NOW;
  const a=actor(dir,'first','free',()=>clock),b=actor(dir,'second','free',()=>clock);
  await Promise.all([completed(a.run('shared-id',two)),completed(b.run('shared-id'))]);
  await usage(a.account,1,1);await usage(b.account,1,0);
  clock=NOW+120_000;
  const s=await usage(a.account,0,0);assert.equal(s.monthKey,'2027-01');
  await completed(a.run('next-month'));await usage(a.account,1,0);
  clock=NOW;assert.equal((await a.account.snapshot()).monthKey,'2027-01');await usage(a.account,1,0);
  // B never performed a January task; rollback must preserve its December usage.
  await usage(b.account,1,0);
  clock=NOW+120_000;await usage(b.account,0,0);
}));

test('05 power user: Pro remains entitled above both free limits; Free cannot unlock Pro-only feature',()=>temp(async dir=>{
  const free=actor(dir,'free-user'),pro=actor(dir,'pro-user','pro_monthly');
  await assert.rejects(free.run('locked',local,{feature:'analyticsExport'}),{code:'feature_not_entitled'});assert.equal(free.calls(),0);
  for(let i=0;i<105;i++)await completed(pro.run('pro-'+i,i<25?two:local,{feature:'analyticsExport'}));
  const s=await usage(pro.account,105,25);assert.deepEqual(s.remaining,{total:null,advanced:null});assert.equal(pro.calls(),130);
}));

test('06 subscriber: mock checkout → signed entitlement → renewal → refund → access revoked',()=>temp(async dir=>{
  const secret='synthetic-signing-secret-not-a-real-key';
  const store=createMemoryEventStore(),revoked=[];
  const gateway=createPaymentGateway({provider:'mock',adapter:{testMode:true,async createCheckout({plan}){return {id:'fixture-checkout',url:'https://sandbox.invalid/'+plan};}},webhookSecret:secret,store});
  assert.equal((await gateway.createCheckout({plan:'pro_monthly'})).id,'fixture-checkout');
  const send=event=>{const raw=JSON.stringify(event);return gateway.handleWebhook({rawBody:raw,signatureHeader:signWebhookPayload(raw,Math.floor(NOW/1000),secret),nowMs:NOW});};
  const event=(id,type,data)=>({id,type,data});
  const licenseId='mock-license';
  const buy=event('buy','checkout.completed',{licenseId,plan:'pro_monthly',expiresAt:NOW+DAY});
  const grant=send(buy);assert.equal(grant.action,'grant');assert.equal(send(buy).status,'duplicate');
  const a=actor(dir,'subscriber','pro_monthly');
  const purchased=lic(grant.plan,grant.licenseId,grant.expiresAt);
  await completed(a.run('purchase-use',local,{envelope:purchased}));
  const renew=send(event('renew','subscription.renewed',{licenseId,plan:'pro_monthly',expiresAt:NOW+30*DAY}));
  assert.equal(renew.action,'grant');
  const renewed=lic(renew.plan,renew.licenseId,renew.expiresAt);
  await completed(a.run('renewed-use',local,{envelope:renewed,licenseOptions:opts(NOW+2*DAY)}));
  const refund=send(event('refund','payment.refunded',{licenseId}));assert.equal(refund.action,'revoke');revoked.push(refund.licenseId);
  await assert.rejects(a.run('after-refund',local,{envelope:renewed,licenseOptions:opts(NOW,revoked)}),{code:'entitlement_required'});
  assert.equal(a.calls(),2);await usage(a.account,2,0);
}));

test('07 Founder users: authoritative backend fixture sells last slot only once, license mismatch rejected',()=>temp(async dir=>{
  let used=499;
  const backend={async claimFounderSlot({limit}){assert.equal(limit,500);if(used>=limit)return {granted:false,slot:null,reason:'sold_out'};return {granted:true,slot:++used};}};
  const results=await Promise.all([claimFounderEntitlement(backend,{customerId:'candidate-a'}),claimFounderEntitlement(backend,{customerId:'candidate-b'})]);
  assert.equal(results.filter(x=>x.granted).length,1);assert.equal(results.find(x=>x.granted).slot,500);
  const winner=actor(dir,'founder','founder_lifetime');
  await completed(winner.run('lifetime-use',two,{feature:'customJudgeRubrics'}));
  const free=actor(dir,'free');
  await assert.rejects(free.run('wrong-account',local,{envelope:winner.envelope}),{code:'plan_mismatch'});
  assert.equal(free.calls(),0);assert.deepEqual((await usage(winner.account,1,1)).remaining,{total:null,advanced:null});
}));

test('08 outage user: failed task releases quota, explicit retry uses one task, replay never dispatches',()=>temp(async dir=>{
  const a=actor(dir,'outage');
  const x=await a.run('retry-id',local,{raceOptions:{fetcher:async()=>new Response('',{status:503})}});
  assert.equal(x.status,'released');await usage(a.account,0,0);
  await completed(a.run('retry-id'));assert.equal((await a.run('retry-id')).status,'already_committed');
  await usage(a.account,1,0);assert.equal(a.calls(),1);
}));

test('09 privacy-conscious team: denied cloud transfer, allowed local fallback and redacted support',()=>temp(async dir=>{
  const a=actor(dir,'private');
  const env={...baseEnv,OPENAI_API_KEY:'fixture-credential-1234'};
  const denied={...two,targets:[two.targets[0],{id:'cloud',provider:'openai',model:'fixture'}],allowCloud:true};
  await assert.rejects(a.run('deny',denied,{env}),{code:'privacy_local_only_violation'});assert.equal(a.calls(),0);
  const attempted=[];
  const input={...two,prompt:'private user scenario 1907',check:undefined,mode:'fallback',routing:{session:{previousTargetId:'b'}}};
  delete input.check;
  const out=await a.run('fallback',input,{raceOptions:{fetcher:async url=>{attempted.push(new URL(url).port);return attempted.length===1?new Response('',{status:503}):MOCK(url,'private answer 1907');}}});
  assert.equal(out.status,'completed');assert.deepEqual(attempted,['1234','11434']);
  assert.throws(()=>buildTrace(out.result),{code:'trace_export_opt_in_required'});
  const trace=buildTrace(out.result,{optIn:true,hashModels:true,env});
  const path=join(dir,'support.json');await writeTrace(path,trace);
  const data=await readFile(path,'utf8');
  assert.ok(!data.includes(input.prompt)&&!data.includes('private answer 1907')&&!data.includes(env.OPENAI_API_KEY));
  await assert.rejects(writeTrace(path,trace));await usage(a.account,1,1);
}));

test('10 comparison analyst: real fixture race then independently approved combined review without race replay',()=>temp(async dir=>{
  const a=actor(dir,'analyst');
  const calls=[];
  const fetcher=async url=>{const port=new URL(url).port;calls.push(port);return MOCK(url,port==='8000'?JSON.stringify({preferredLabel:'R1',rationale:'Both match reference',synthesis:'42'}):'42');};
  const initial=await a.run('race',two,{raceOptions:{fetcher}});
  assert.equal(initial.status,'completed');assert.equal(calls.length,2);
  // The combined API reviews previously obtained candidates; it must not rerun the race.
  const candidates=initial.result.review.candidates.map(c=>{
    const id=initial.result.review.identityMap.find(x=>x.label===c.label);
    assert.ok(id);return {label:c.label,text:c.text,provider:id.provider,model:id.model};
  });
  assert.equal(candidates.length,2);
  const judgeRequest={prompt:local.prompt,candidates,judge:{provider:'vllm',model:'fixture-judge'},allowCloud:false,approveCandidateTransfer:true,privacy:{mode:'local_only'}};
  const input={raceRequest:two,judgeRequest,limits:{maxCalls:3,maxCloudCalls:0,maxOutputTokens:4096,estimatedBudgetUsd:0}};
  const go=payload=>runCommercialCombined({input:payload,taskId:'combined',envelope:a.envelope,licenseOptions:opts(),account:a.account,spendPolicy:policy,env:{},combinedOptions:{fetcher}});
  await assert.rejects(go({...input,judgeRequest:{...judgeRequest,approveCandidateTransfer:false}}),{code:'candidate_transfer_approval_required'});
  assert.equal(calls.length,2);
  const out=await go(input);assert.equal(out.status,'completed');assert.equal(out.result.status,'advisory_verdict');assert.equal(calls.length,3);
  assert.equal(out.result.reservation.calls,3);assert.equal(calls[2],'8000');
  // Two separately submitted commercial tasks presently consume two units.
  await usage(a.account,2,2);
  assert.equal((await go(input)).status,'already_committed');assert.equal(calls.length,3);
}));

test('11 safety-conscious evaluator: unauthorized code execution denied, corrupted quota state fails closed',()=>temp(async dir=>{
  await assert.rejects(runIsolatedTests({source:'export const identity=x=>x',cases:[{name:'example',export:'identity',args:[1],expected:1}],authorization:{approved:false,scope:'run_candidate_code_in_isolated_child'}}),{code:'execution_authorization_required'});
  const a=actor(dir,'corrupt');await writeFile(a.path,'{invalid');
  await assert.rejects(a.run('blocked'),{code:'usage_state_corrupt'});assert.equal(a.calls(),0);
}));

test('12 BYOK budget user: missing pricing, zero-spend refusal, synthetic cached/reasoning accounting and unknown cost',()=>temp(async dir=>{
  const a=actor(dir,'budget');
  const env={OPENAI_API_KEY:'fixture-only-not-a-real-key'};
  const date=new Date().toISOString().slice(0,10);
  const entry={provider:'openai',model:'fixture-model',currency:'USD',effectiveFrom:date,retrievedAt:date,source:{kind:'operator_entry',reference:'synthetic test only'},rates:{inputUsdPerMillion:2,outputUsdPerMillion:8,cachedInputUsdPerMillion:0.5}};
  const pricing={catalog:{schemaVersion:1,catalogVersion:'beta-fixture',entries:[entry]},onStale:'refuse'};
  const input={prompt:'Return 42',targets:[{id:'x',provider:'openai',model:'fixture-model'}],allowCloud:true,maxTokens:100,privacy:{mode:'allowlist',allowedProviders:['openai']}};
  let calls=0;
  const fetcher=async url=>{
    assert.equal(String(url),'https://api.openai.com/v1/chat/completions');calls++;
    return Response.json({choices:[{message:{content:'42'},finish_reason:'stop'}],usage:{prompt_tokens:1000,completion_tokens:50,total_tokens:1050,prompt_tokens_details:{cached_tokens:800},completion_tokens_details:{reasoning_tokens:30}}});
  };
  const extra={env,raceOptions:{fetcher}};
  await assert.rejects(a.run('missing',input,extra),{code:'missing_price_estimate'});
  await assert.rejects(a.run('zero-budget',{...input,pricing},{...extra,estimateUsd:0}),{code:'spend_limit_exceeded'});
  assert.equal(calls,0);await usage(a.account,0,0);
  // This fake spend policy exists only in the injected-response test, never in an actual network session.
  const syntheticPolicy={perTaskLimitUsd:1,dailyLimitUsd:1,monthlyLimitUsd:1};
  const paid=await a.run('mock-paid',{...input,pricing},{...extra,spendPolicy:syntheticPolicy});
  assert.equal(paid.status,'completed');assert.equal(paid.result.budget.observedEstimatedUsd,0.0012);
  assert.equal(paid.result.budget.observedByTarget[0].reasoningTokens,30);
  const noCache={...pricing,catalog:{...pricing.catalog,entries:[{...entry,rates:{inputUsdPerMillion:2,outputUsdPerMillion:8}}]}};
  const unknown=await a.run('mock-unpriced',{...input,pricing:noCache},{...extra,spendPolicy:syntheticPolicy});
  assert.equal(unknown.status,'completed');assert.equal(unknown.result.budget.observedEstimatedUsd,null);
  assert.equal(unknown.result.budget.observedByTarget[0].reason,'unpriced_token_category');
  assert.equal(calls,2);await usage(a.account,2,0);
}));

import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {calculate,calculation,compare,literal} from '../scripts/calc.mjs';
import {arithmeticIn,questionResult,checkClaims,assemble,readings} from '../scripts/claim-check.mjs';
import {checkCode,codeBlocks} from '../scripts/code-check.mjs';
import {claimsForReview,claimReviewPlan,claimReview} from '../scripts/claim-review.mjs';

const value=(e,o)=>calculation(e,o).value,code=c=>e=>e.code===c;
const status=s=>arithmeticIn(s).map(a=>a.status);
const ids=report=>Object.fromEntries(report.claims.map(c=>[c.claimId,c.status]));

test('RC104 calculator is exact where binary floating point is not',()=>{
  assert.equal(value('0.1+0.2'),'0.3');
  assert.equal(value('2^100'),'1267650600228229401496703205376');
  assert.equal(value('-2^2'),'-4');assert.equal(value('2^3^2'),'512');
  assert.deepEqual([value('1/3'),calculation('1/3').exact,calculation('1/3').fraction],['0.333333333333',false,'1/3']);
  assert.equal(value('(1,5+2)*2',{decimalComma:true}),'7');assert.equal(value('max(1;5;3)-min(4,2)'),'3');
  assert.equal(value('avg(1;2;3;4)'),'2.5');assert.equal(value('-7 - mod(-7;3)'),'-9');
  assert.equal(value('round(-2.5)'),'-3');assert.equal(value('5!'),'120');assert.equal(value('sqrt(2)^2'),'2');assert.equal(calculation('sqrt(2)').exact,false);
});
test('RC104 calculator refuses code, unbounded work and undefined results',()=>{
  for(const e of ['process.exit()','constructor(1)','__proto__','1;2','2 3','','(1','a+1','1+','toString()'])assert.throws(()=>calculate(e),code('invalid_expression'),e);
  assert.throws(()=>calculate('9^9^9'),code('number_too_large'));assert.throws(()=>calculate('10^1000*10^1000*10^1000'),code('number_too_large'));
  assert.throws(()=>calculate('1/0'),code('division_by_zero'));assert.throws(()=>calculate('sqrt(-1)'),code('undefined_result'));
  assert.throws(()=>calculate('('.repeat(60)+'1'+')'.repeat(60)),code('expression_too_deep'));assert.throws(()=>calculate('1'.repeat(501)),code('invalid_expression'));
});
test('RC104 recomputes arithmetic in prose, in both number styles',()=>{
  for(const s of ['Toplam 3 + 4 = 7 eder.','1. 12 × 12 = 144.','1.250 + 250 = 1.500','3,5 * 2 = 7','15% of 200 is 30',"200'ün %15'i 30 eder",'$\\frac{1}{2} + \\frac{1}{4} = 0.75$','√16 = 4','5+7 = 12 - 3 tane kaldı','Oran 5/20 = 25%','15 + 5 = 20%'])assert.deepEqual(status(s),['verified'],s);
  for(const s of ['2 + 2 = 5','17*23 = 381',"200'ün %15'i 35",'10/3 = 3'])assert.deepEqual(status(s),['refuted'],s);
  assert.deepEqual(status('10/3 = 3.33'),['rounded']);assert.deepEqual(status('10/3 = 3.35'),['refuted']);
  assert.deepEqual(status('2*3 + 1 = 6 + 1 = 7'),['verified','verified']);
});
test('RC104 leaves algebra, units, code and whole division alone instead of guessing',()=>{
  for(const s of ['x + 3 = 5','2x = 6','f(2) = 4 + 3','E = mc^2','a[1] = 2','100 cm = 1 m','17 / 5 = 3 kalan 2','17 / 5 = 3 (integer division)','17 mod 5 = 2','π ≈ 3.14','3x + 2 = 8','a == 2 + 3','n => 2 * 3'])assert.deepEqual(status(s),[],s);
});
test('RC104 reads a number in every plausible way before calling it different',()=>{
  assert.deepEqual(readings('1.250'),['1.250','1250']);assert.deepEqual(readings('1.234.567,8'),['1234567.8']);assert.deepEqual(readings('0.125'),['0.125']);
  assert.ok(compare(literal('1e3'),literal('1000'))===0);
});
test('RC104 a question that is one calculation gets a computed reference',()=>{
  assert.equal(questionResult('17*23 kaç eder?').text,'391');assert.equal(questionResult('(12+8)/4 nedir?').text,'5');
  for(const q of ['2024-05-03 tarihinde ne oldu?','3-5 yaş için oyun','x+2=5 ise x kaç?','1.250*2 kaç?','Merhaba'])assert.equal(questionResult(q),null,q);
  const r=checkClaims({question:'17*23 kaç eder?',answers:[{id:'a',text:'Sonuç 391 olur.'},{id:'b',text:'Cevap: 381'}]});
  assert.deepEqual(r.reference.answers.map(a=>a.status),['matches','differs']);assert.equal(r.review,'recommended');
});
const capital=[{id:'a',text:"Türkiye'nin başkenti Ankara'dır. Nüfusu yaklaşık 85 milyon kişidir. Su 100 derecede kaynar. 2 + 2 = 4."},{id:'b',text:"Türkiye'nin başkenti İstanbul'dur. Nüfusu yaklaşık 60 milyon kişidir. Su 100 derecede kaynar. 2 + 2 = 5"},{id:'c',text:"Türkiye'nin başkenti Ankara'dır. Su 100 derecede kaynamaz."}];
test('RC104 finds factual, numeric and logical conflicts between answers',()=>{
  const r=checkClaims({question:'?',answers:capital}),kinds=r.conflicts.map(c=>c.kinds[0]);
  for(const k of ['factual','numeric','logical'])assert.ok(kinds.includes(k),k);
  assert.equal(ids(r)['a#4'],'verified');assert.equal(ids(r)['b#4'],'refuted');assert.equal(ids(r)['b#1'],'contradicted');
});
test('RC104 agreement never becomes verification, even when every model agrees',()=>{
  const r=checkClaims({answers:['a','b','c','d'].map(id=>({id,text:'Napolyon savaşı 1950 yılında kazandı.'}))});
  assert.deepEqual([...new Set(r.claims.map(c=>c.status))],['agreed_unverified']);assert.equal(r.totals.verified,0);
  assert.deepEqual(assemble(r).supported,[]);
});
test('RC104 a verified calculation does not vouch for the sentence around it',()=>{
  const r=checkClaims({answers:[{id:'a',text:'Osmanlı ordusu Viyana önünde kışı geçirdiği için toplam asker sayısı 2 + 2 = 4 oldu.'}]});
  assert.equal(r.claims[0].status,'unverified');assert.equal(r.claims[0].arithmetic[0].status,'verified');
});
test('RC104 the assembled answer keeps sources, drops refuted claims and shows both sides',()=>{
  const out=assemble({question:'?',answers:capital});
  assert.deepEqual(out.supported.map(c=>[c.text,c.sources]),[['2 + 2 = 4.',['a']]]);
  assert.deepEqual(out.removed.map(c=>[c.source,c.computed]),[['b','4']]);
  assert.ok(out.conflicts.every(c=>c.sides.length===2&&c.sides.every(s=>s.source)));
  assert.ok(!JSON.stringify([out.supported,out.unverified]).includes('İstanbul'));
});
test('RC104 code blocks are parsed, never run',()=>{
  globalThis.touched=0;
  const r=checkCode('```js\nglobalThis.touched=1;export const f=a=>a+1;\n```\n```js\nfunction(\n```\n```json\n{"a":1,"a":2}\n```\n```python\nprint(1)\n```\n```js\nconst x=await y();\n```\n```js\nimport a from "b"\n```\n```js\nlet z');
  assert.deepEqual(r.map(b=>b.status+':'+(b.reason??'')),['passed:','failed:syntax_error','failed:syntax_error','not_checked:language_not_supported','passed:','not_checked:module_imports','failed:block_not_closed']);
  assert.equal(globalThis.touched,0);delete globalThis.touched;assert.equal(codeBlocks('~~~\na\n~~~').length,1);
});
test('RC104 hostile and huge answers stay bounded',()=>{
  const start=performance.now();
  const r=checkClaims({question:'x',answers:Array.from({length:6},(_,i)=>({id:'m'+i,text:(`Cümle ${i} burada çok önemli bir değer 5 taşır. `).repeat(4000)+'='.repeat(5000)+'('.repeat(5000)}))});
  assert.ok(performance.now()-start<5000);assert.ok(r.claims.length<=360&&r.conflicts.length<=40);assert.ok(r.coverage.answers.every(a=>a.omittedClaims>0&&a.textClipped));
  for(const bad of [null,{},{answers:[]},{answers:[{id:'a',text:''}]},{answers:[{id:'a',text:'x'},{id:'a',text:'y'}]},{answers:[{id:'a b',text:'x'}]},{answers:Array(7).fill({id:'a',text:'x'})},{answers:[{id:'a',text:'x'}],extra:1}])assert.throws(()=>checkClaims(bad),code('invalid_claim_check'));
});

const report=()=>checkClaims({question:'Başkent?',answers:capital});
const base=()=>({question:'Başkent?',claims:claimsForReview(report()).map((c,i)=>({id:'c'+(i+1),text:c.text})),reviewer:{provider:'openai',model:'fixture'},authorProviders:['ollama','anthropic'],approveClaimTransfer:true,allowCloud:true,estimatedBudgetUsd:1,rate:{inputUsdPerMillion:1,outputUsdPerMillion:2}});
const env={OPENAI_API_KEY:'fixture-openai-key-not-real'};
const answer=text=>async()=>new Response(JSON.stringify({choices:[{message:{content:text},finish_reason:'stop'}],usage:{prompt_tokens:10,completion_tokens:5,total_tokens:15}}),{headers:{'Content-Type':'application/json'}});
test('RC104 review asks only about open claims, contradictions first, each once',()=>{
  const list=claimsForReview(report());
  assert.equal(list[0].status,'contradicted');assert.ok(!list.some(c=>['verified','refuted'].includes(c.status)));
  assert.equal(new Set(list.map(c=>c.text.toLowerCase())).size,list.length);
  assert.deepEqual(claimsForReview(checkClaims({question:'2+2 kaç?',answers:[{id:'a',text:'2+2 = 4'}]})),[]);
});
test('RC104 review refuses before any call: no consent, no budget, same provider, nothing open',async()=>{
  let calls=0;const fetcher=async()=>{calls++;throw new Error('no');};
  for(const [change,expected] of [[{approveClaimTransfer:false},'claim_transfer_approval_required'],[{allowCloud:false},'cloud_consent_required'],[{estimatedBudgetUsd:undefined},'cloud_consent_required'],[{authorProviders:['openai']},'reviewer_provider_not_distinct'],[{claims:[]},'claim_review_not_needed'],[{estimatedBudgetUsd:0},'estimated_budget_exceeded'],[{privacy:{mode:'local_only'}},'privacy_local_only_violation'],[{question:'fixture-openai-key-not-real'},'credential_in_input']])
    await assert.rejects(claimReview({...base(),...change},{env,fetcher}),code(expected),expected);
  assert.equal(calls,0);assert.equal(claimReviewPlan(base(),env).plannedCloudCalls,1);
});
test('RC104 review accepts only a complete verdict list and stays an opinion',async()=>{
  const x=base(),good={claims:x.claims.map(c=>({id:c.id,verdict:'supported',reason:'Bilinen bilgi.'}))};
  const r=await claimReview(x,{env,fetcher:answer(JSON.stringify(good))});
  assert.equal(r.status,'reviewed');assert.match(r.disclaimer,/not verification/);
  for(const bad of [{claims:good.claims.slice(1)},{claims:good.claims.map(c=>({...c,verdict:'true'}))},{...good,extra:1},{claims:good.claims.map(c=>({...c,id:'c1'}))}])assert.equal((await claimReview(x,{env,fetcher:answer(JSON.stringify(bad))})).reason,'invalid_verdict_schema');
  const echo={claims:good.claims.map(c=>({...c,reason:'fixture-openai-'+'key-not-real'}))};
  assert.notEqual((await claimReview(x,{env,fetcher:answer(JSON.stringify(echo))})).status,'reviewed');
  assert.equal((await claimReview(x,{env,fetcher:async()=>new Response('{}',{status:500})})).status,'no_verdict');
});
test('RC104 commands read stdin and fail with a code only',()=>{
  const run=(script,args,input)=>spawnSync(process.execPath,[fileURLToPath(new URL('../scripts/'+script,import.meta.url)),...args],{input,encoding:'utf8'});
  const ok=run('claim-check.mjs',['--assemble'],JSON.stringify({answers:[{id:'a',text:'2+2 = 4'}]}));
  assert.equal(ok.status,0);assert.equal(JSON.parse(ok.stdout).supported.length,1);
  assert.deepEqual(JSON.parse(run('claim-check.mjs',['--x'],'{}').stdout),{status:'error',error:'invalid_cli_option'});
  assert.deepEqual(JSON.parse(run('claim-review.mjs',['--plan'],'{"a":1,"a":2}').stdout),{status:'error',error:'invalid_json_input'});
});

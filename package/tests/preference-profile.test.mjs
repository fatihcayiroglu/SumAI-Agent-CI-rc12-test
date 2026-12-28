import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {preferenceProfile,PREFERENCE_RULES} from '../scripts/preference-profile.mjs';

const asOf='2026-06-30T12:00:00.000Z',DAY=86400000,a={provider:'openai',model:'a'},b={provider:'gemini',model:'b'},targets=[{id:'t1',...a},{id:'t2',...b}];
const ids=r=>r.order.map(t=>t.id);let n=0;
const votes=(model,vote,count,{perDay=2,start=1,task='general'}={})=>Array.from({length:count},(_,i)=>({answer:'x'+n++,at:new Date(Date.parse(asOf)-(start+Math.floor(i/perDay))*DAY).toISOString(),task,...model,vote}));
const run=(v,more={})=>preferenceProfile({votes:v,task:'general',asOf,targets,...more});

test('a clear and repeated preference moves a model ahead',()=>{
  const r=run([...votes(b,1,14),...votes(a,-1,12)]);
  assert.deepEqual(r.order.map(t=>t.id),['t2','t1']);assert.equal(r.reason,'clear_preference');assert.equal(r.kind,'personal_preference_not_accuracy');
});
test('few votes, votes of one day and mixed votes decide nothing',()=>{
  assert.equal(run([...votes(b,1,3),...votes(a,-1,3)]).reason,'not_enough_votes');
  assert.equal(run([...votes(b,1,20,{perDay:20}),...votes(a,-1,20,{perDay:20})]).reason,'not_enough_votes');
  const mixed=run([...votes(b,1,8),...votes(b,-1,5),...votes(a,1,6),...votes(a,-1,6)]);
  assert.equal(mixed.reason,'no_clear_difference');assert.deepEqual(ids(mixed),['t1','t2']);
});
test('a flood of votes on one day weighs like five, one answer like one vote',()=>{
  const flood=preferenceProfile({votes:votes(b,1,1000,{perDay:1000,start:0}),task:'general',asOf});
  assert.ok(flood.models[0].weight<=PREFERENCE_RULES.maxVotesPerDay);assert.equal(flood.models[0].sufficient,false);assert.equal(flood.ignored.overDailyLimit,995);
  const same=votes(b,1,1)[0],r=preferenceProfile({votes:Array.from({length:50},(_,i)=>({...same,vote:i===49?-1:1})),task:'general',asOf});
  assert.deepEqual([r.models[0].liked,r.models[0].disliked,r.ignored.repeated],[0,1,49]);
});
test('old votes fade, very old and future ones are left out',()=>{
  const weight=start=>preferenceProfile({votes:votes(b,1,10,{start}),task:'general',asOf}).models[0]?.weight??0;
  assert.ok(weight(60)<weight(1)/3);assert.equal(weight(200),0);
  assert.equal(preferenceProfile({votes:votes(b,1,4,{start:-9}),task:'general',asOf}).ignored.inFuture,4);
});
test('kinds of task stay apart',()=>{
  const r=run([...votes(b,1,14,{task:'code'}),...votes(a,-1,12,{task:'code'})]);
  assert.equal(r.models.length,0);assert.equal(r.ignored.otherTask,26);assert.deepEqual(ids(r),['t1','t2']);
});
test('a liked model never passes one that was measured to be more accurate',()=>{
  const v=[...votes(b,1,14),...votes(a,-1,12)],accuracy=[{...a,lower:.8,upper:.98},{...b,lower:.1,upper:.4}],r=run(v,{accuracy});
  assert.deepEqual(ids(r),['t1','t2']);assert.equal(r.reason,'accuracy_comes_first');
  assert.equal(run(v,{accuracy:[{...a,lower:.5,upper:.9},{...b,lower:.4,upper:.8}]}).changed,true);
});
test('texts, unknown fields and wrong values are refused',()=>{
  const v=votes(b,1,1)[0];
  for(const x of [{...v,text:'private words'},{...v,vote:5},{...v,at:'soon'},{...v,provider:'nobody'},{...v,answer:'a b'},null])assert.throws(()=>preferenceProfile({votes:[x],task:'general',asOf}),{code:'invalid_preference_input'});
  assert.throws(()=>preferenceProfile({votes:votes(b,1,2001),task:'general',asOf}),{code:'invalid_preference_input'});
});
test('the command line gives the same result as the module',()=>{
  const input={votes:votes(b,1,3),task:'general',asOf,targets},script=fileURLToPath(new URL('../scripts/preference-profile.mjs',import.meta.url));
  const good=spawnSync(process.execPath,[script],{input:JSON.stringify(input),encoding:'utf8'}),bad=spawnSync(process.execPath,[script],{input:'{"votes":1}',encoding:'utf8'});
  assert.deepEqual(JSON.parse(good.stdout),JSON.parse(JSON.stringify(preferenceProfile(input))));
  assert.equal(bad.status,1);assert.deepEqual(JSON.parse(bad.stderr),{status:'error',code:'invalid_preference_input'});
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {checkSchedule,nextRun,fits,startRun,advance} from '../scripts/automation.mjs';
const at=(s,after)=>{const n=nextRun(s,Date.parse(after));return n===null?null:new Date(n).toISOString();},berlin='Europe/Berlin';
test('RC113: once, every month and the shape of schedules',()=>{
  const once={every:'once',date:'2026-07-04',at:'09:30',timeZone:'Europe/Istanbul'};
  assert.equal(at(once,'2026-07-01T00:00:00Z'),'2026-07-04T06:30:00.000Z');
  assert.equal(at(once,'2026-07-04T06:30:00Z'),null,'a single time never comes back');
  const month={every:'month',day:31,at:'08:00',timeZone:'UTC'};
  assert.equal(at(month,'2026-01-31T08:00:00Z'),'2026-02-28T08:00:00.000Z');
  assert.equal(at(month,'2028-02-01T00:00:00Z'),'2028-02-29T08:00:00.000Z');
  assert.equal(at(month,'2026-12-31T09:00:00Z'),'2027-01-31T08:00:00.000Z');
  for(const bad of [null,{},{...once,date:'2026-02-30'},{...once,date:undefined},{...once,weekday:1},{...month,day:0},{...month,day:32},{every:'day',at:'9:00',timeZone:'UTC'},{every:'day',at:'09:00',timeZone:'Mars/Base'},{every:'day',at:'09:00',day:1,timeZone:'UTC'},{event:'start',at:'09:00'},{event:'file',match:'../x'},{event:'file',match:'*',into:'A'},{event:'flow',after:'w1',on:'always'},{event:'shell'}])assert.throws(()=>checkSchedule(bad),{code:'invalid_schedule'},JSON.stringify(bad));
  assert.equal(nextRun({event:'start'},0),null);
});
test('RC113: clock changes neither lose nor double a time',()=>{
  const night={every:'day',at:'02:30',timeZone:berlin};
  assert.equal(at(night,'2026-03-28T12:00:00Z'),'2026-03-29T01:30:00.000Z','02:30 does not exist: one hour later on the clock');
  assert.equal(at(night,'2026-03-29T01:30:00Z'),'2026-03-30T00:30:00.000Z');
  const first=at(night,'2026-10-24T12:00:00Z');
  assert.equal(at(night,first),'2026-10-26T01:30:00.000Z','the hour that comes twice counts once');
  // A whole year, minute by minute steps from one run to the next: exactly one per day.
  let t=Date.parse('2026-01-01T12:00:00Z'),n=0;while((t=nextRun(night,t))<Date.parse('2027-01-01T12:00:00Z'))n++;
  assert.equal(n,365);
});
test('RC113: file patterns match literally and quickly',()=>{
  for(const [m,name,yes] of [['*.csv','Rapor.CSV',true],['*.csv','rapor.csv.txt',false],['a*b*c','a1b2c',true],['a*b*c','acb',false],['ab*ba','aba',false],['tam.txt','tam.txt',true],['a.c','abc',false],['*','x',true]])assert.equal(fits(m,name),yes,m+' '+name);
  const began=Date.now();assert.equal(fits('*a'.repeat(49)+'*b','a'.repeat(100)),false);assert.ok(Date.now()-began<200);
});
test('RC113: a standing permission runs its step, but not an outside call that may have happened',async()=>{
  const run=()=>startRun({name:'x',steps:[{id:'a',tool:'read_page',input:{url:'https://example.com/'}},{id:'b',tool:'mcp:s1:do',input:{}}]}),calls=[],invoke=async tool=>{calls.push(tool);return {text:'ok',outside:true};};
  let r=await advance(run(),{invoke,trusted:s=>s.id==='a'});assert.deepEqual([r.status,r.waiting.step,calls],['waiting_approval','b',['read_page']]);
  r=run();r.status='running';r.steps[0].status='done';r.steps[1].status='running';calls.length=0;
  r=await advance(r,{invoke,trusted:()=>true});assert.deepEqual([r.status,r.waiting.uncertain,calls],['waiting_approval',true,[]]);
});

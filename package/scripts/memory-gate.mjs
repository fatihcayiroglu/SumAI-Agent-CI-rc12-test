// Bounded loopback-only retention gate. Not a proof of leak absence.
import {snapshotRequest} from './request-data.mjs';
import {createServer,request} from 'node:http';
import {localFetch,OLLAMA_URL} from './local-network.mjs';
import {performance} from 'node:perf_hooks';
import {release} from './release-info.mjs';
import {verifyPackage} from './integrity.mjs';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {race} from './race.mjs';
import {isMainModule} from './main-module.mjs';
const MiB=1024*1024;
export const policy=Object.freeze({rounds:1000,interval:100,warmup:200,heapGrowthBytes:8*MiB,arrayBufferGrowthBytes:8*MiB,externalGrowthBytes:16*MiB});
const fields=['heapUsed','arrayBuffers','external','rss'];
export function assessRetention(samples){
  samples=snapshotRequest(samples,"invalid_sample");
  if(!Array.isArray(samples)||samples.length!==11)throw Error('invalid_sample_count');
  for(let i=0;i<samples.length;i++){
    const s=samples[i];
    if(s?.round!==i*policy.interval||fields.some(k=>!Number.isSafeInteger(s[k])||s[k]<0))throw Error('invalid_sample');
  }
  const median=(rows,k)=>rows.map(s=>s[k]).sort((a,b)=>a-b)[1];
  const early=samples.slice(2,5),late=samples.slice(8,11);
  const metrics={};
  for(const [k,limit] of [['heapUsed',policy.heapGrowthBytes],['arrayBuffers',policy.arrayBufferGrowthBytes],['external',policy.externalGrowthBytes]]){
    const baseline=median(early,k),final=median(late,k),growth=final-baseline;
    metrics[k]={baseline,final,growth,limit,pass:growth<=limit};
  }
  return {status:Object.values(metrics).every(m=>m.pass)?'retention_gate_pass':'retention_gate_fail',metrics,rssInformational:{earlyMedian:median(early,'rss'),lateMedian:median(late,'rss'),maxSample:Math.max(...samples.map(s=>s.rss))}};
}
export async function runRetentionFixture(mode,{rounds=policy.rounds,interval=policy.interval}={}){
  if(!['fetch','native'].includes(mode)||!Number.isSafeInteger(rounds)||rounds<1||rounds>policy.rounds||!Number.isSafeInteger(interval)||interval<1||interval>rounds||rounds%interval!==0)throw Error('invalid_fixture_options');
  if(typeof global.gc!=='function')throw Error('gc_required');
  const targets=Array.from({length:6},(_,i)=>({id:'m'+i,provider:'ollama',model:'fixture-'+i}));
  const text='synthetic sample '.repeat(5000),body=JSON.stringify({message:{content:text},done:true,done_reason:'stop'});
  let calls=0,active=0,peak=0;const samples=[],times=[];
  const server=createServer(async(req,res)=>{try{if(req.method!=='POST'||req.url!=='/api/chat'||req.headers.authorization!==undefined){res.writeHead(400);res.end();return;}for await(const _ of req){}calls++;active++;peak=Math.max(peak,active);await new Promise(r=>setTimeout(r,2));active--;res.writeHead(200,{'content-type':'application/json'});res.end(body);}catch{res.destroy();}});
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  const endpoint=new URL(`http://127.0.0.1:${server.address().port}/api/chat`);
  const send=(_url,options,callback)=>request(endpoint,options,callback);
  const fetcher=(url,options)=>{
    if(url!==OLLAMA_URL)throw Error('fixture_failed');
    return mode==='native'?localFetch(url,options,{send}):fetch(endpoint,{...options,redirect:'error'});
  };
  const sample=async round=>{await new Promise(r=>setImmediate(r));global.gc();await new Promise(r=>setImmediate(r));global.gc();const m=process.memoryUsage();samples.push({round,...Object.fromEntries(fields.map(k=>[k,m[k]]))});};
  try{
    await sample(0);
    for(let i=1;i<=rounds;i++){
      const start=performance.now();
      const r=await race({prompt:'Synthetic loopback workload',targets,allowCloud:false,maxConcurrency:2,timeoutMs:10000},{env:{},fetcher});
      if(r.results.length!==6||r.results.some(x=>x.status!=='ok'||x.text!==text)||!r.provisionalTargetId||r.budget.attemptedCloudCalls!==0)throw Error('fixture_failed');
      times.push(performance.now()-start);
      if(i%interval===0)await sample(i);
    }
    if(calls!==rounds*6||peak!==2||active!==0)throw Error('fixture_failed');
  }finally{server.closeAllConnections();await new Promise(r=>server.close(r));}
  times.sort((a,b)=>a-b);const pct=p=>Number(times[Math.ceil(times.length*p)-1].toFixed(2));
  return {rounds,calls,peakConcurrent:peak,responseCharacters:text.length,samples,p50Ms:pct(.5),p95Ms:pct(.95),peakRssKiB:process.resourceUsage().maxRSS};
}
export async function memoryGate({nativeDiagnostic=false}={}){
  if(typeof global.gc!=='function')throw Error('gc_required');
  const integrity=await verifyPackage(fileURLToPath(new URL('../',import.meta.url)));
  const fixture=await runRetentionFixture(nativeDiagnostic?'native':'fetch');
  const assessment=assessRetention(fixture.samples);
  return {...assessment,version:release.version,integrity,runtime:process.version,platform:process.platform,arch:process.arch,...fixture,policy,
    ...(nativeDiagnostic?{status:assessment.status==='retention_gate_pass'?'native_retention_diagnostic_pass':'native_retention_diagnostic_fail',transport:'native',cloudCalls:0}:{}),
    disclaimer:nativeDiagnostic?'Separate native local HTTP diagnostic using the same provisional retention thresholds, not a substitute for required fetch-based matrix evidence. Synthetic loopback only, forced GC; RSS informational; no proof of leak absence or production capacity.':'Synthetic loopback only, forced GC, provisional engineering thresholds. RSS is informational; passing is not proof of leak absence or production capacity.'};
}

if(isMainModule(import.meta.url)){
  try{const nativeDiagnostic=process.argv.length===3&&process.argv[2]==='--native-diagnostic';if(process.argv.length!==2&&!nativeDiagnostic)throw Error('invalid_option');const r=await memoryGate({nativeDiagnostic});console.log(JSON.stringify(r,null,2));if(r.status!==(nativeDiagnostic?'native_retention_diagnostic_pass':'retention_gate_pass'))process.exitCode=1;}catch{console.log(JSON.stringify({status:'error',error:'memory_gate_failed'}));process.exitCode=1;}
}

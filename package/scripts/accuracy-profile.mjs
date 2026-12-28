import {readInputBytes} from './input-body.mjs';
import {parseStrictJson} from './strict-json.mjs';
// Explicit offline labeled evidence. No network, persistence, or authentication.
import {pathToFileURL} from 'node:url';
import {evaluate} from './evaluate.mjs';
import {EXECUTABLE_PROVIDER_IDS} from './providers.mjs';
import {hasDenseEntries} from './dense-array.mjs';
import {snapshotRequest} from './request-data.mjs';
import {isMainModule} from './main-module.mjs';
const fail=()=>Object.assign(new Error('invalid_accuracy_profile'),{code:'invalid_accuracy_profile'});
const exact=(x,keys)=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const int=(x,min,max)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
const tasks=['general','code','math','writing','analysis'];
const providers=EXECUTABLE_PROVIDER_IDS.filter(p=>p!=='custom');
const outcomes=['correct','incorrect','incomplete','error','notCalled','missing'];
const model=x=>typeof x==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9_.:/-]{0,127}$/.test(x)&&!x.includes('..');
const key=(provider,model)=>JSON.stringify([provider,model]);
export function buildProfile(input,env=process.env){
  let source;
  try{source=snapshotRequest(input,'invalid_accuracy_profile');}catch{throw fail();}
  if(!exact(source,['task','evaluation'])||!tasks.includes(source.task))throw fail();
  const e=evaluate(source.evaluation,env);
  const prompts=source.evaluation.cases.map(c=>c.prompt.trim().normalize('NFC').replace(/\s+/gu,' '));
  if(new Set(prompts).size!==prompts.length)throw fail(); // repeated exact prompts are not independent samples
  if(e.models.some(m=>!providers.includes(m.provider)))throw fail(); // custom identity is endpoint dependent
  return {schemaVersion:1,task:source.task,caseCount:e.caseCount,models:e.models.map(m=>({provider:m.provider,model:m.model,...Object.fromEntries(outcomes.map(k=>[k,m[k]]))}))};
}
export function accuracyEvidence(configs,profile,task,minSamples=10){
  let safeConfigs,safeProfile;
  try{safeConfigs=snapshotRequest(configs,'invalid_accuracy_profile');safeProfile=snapshotRequest(profile,'invalid_accuracy_profile');}catch{throw fail();}
  if(!Array.isArray(safeConfigs)||!hasDenseEntries(safeConfigs)||safeConfigs.length<1||safeConfigs.length>100||safeConfigs.some(p=>!p||typeof p!=='object'||Array.isArray(p)||typeof p.id!=='string'||typeof p.model!=='string'))throw fail();
  if(!exact(safeProfile,['schemaVersion','task','caseCount','models'])||safeProfile.schemaVersion!==1||!tasks.includes(task)||safeProfile.task!==task||!int(safeProfile.caseCount,1,200)||!int(minSamples,10,200)||!Array.isArray(safeProfile.models)||safeProfile.models.length<1||safeProfile.models.length>6)throw fail();
  const seen=new Map();
  for(const m of safeProfile.models){
    if(!exact(m,['provider','model',...outcomes])||!providers.includes(m.provider)||!model(m.model)||!safeConfigs.some(p=>p.id===m.provider&&p.model===m.model)||outcomes.some(k=>!int(m[k],0,safeProfile.caseCount))||outcomes.reduce((n,k)=>n+m[k],0)!==safeProfile.caseCount)throw fail();
    const k=key(m.provider,m.model);if(seen.has(k))throw fail();seen.set(k,m);
  }
  const get=p=>seen.get(key(p.id,p.model));
  const eligible=p=>{const m=get(p);return m&&safeProfile.caseCount>=minSamples&&m.correct+m.incorrect+m.incomplete+m.error>=minSamples;};
  return {configs:safeConfigs,caseCount:safeProfile.caseCount,get,eligible};
}
export function accuracyOrder(configs,profile,task,minSamples=10){
  const {configs:safeConfigs,get,eligible}=accuracyEvidence(configs,profile,task,minSamples);
  // Shared denominator; all missing, incomplete and failed cases count against accuracy.
  // Unsampled models keep their slots; equal observed accuracy preserves input order.
  const ranked=safeConfigs.filter(eligible).sort((a,b)=>get(b).correct-get(a).correct);
  let i=0;return safeConfigs.map(p=>eligible(p)?ranked[i++]:p);
}
if(isMainModule(import.meta.url)){try{if(process.argv.length!==2)throw fail();const inputBytes=await readInputBytes(process.stdin,16_000_000,()=>fail());console.log(JSON.stringify(buildProfile(parseStrictJson(new TextDecoder('utf-8',{fatal:true}).decode(inputBytes),{exactNumbers:true})),null,2));}catch{console.log(JSON.stringify({status:'error',error:'invalid_accuracy_profile'}));process.exitCode=1;}}

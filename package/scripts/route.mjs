import {snapshotFields} from './request-data.mjs';
import {hasDenseEntries} from './dense-array.mjs';
import {compareCosts} from './estimate.mjs';
import {performanceOrder} from './policy.mjs';
import {accuracyOrder} from './accuracy-profile.mjs';
import {PROVIDERS as PROVIDER_CATALOG,selectCapableTargets} from './providers.mjs';
// User-configured capabilities, not inferred model intelligence or benchmarks.
const fail=(code='invalid_routing')=>Object.assign(new Error(code),{code});
const TASKS=['general','code','math','writing','analysis'];
const POLICIES=['given-order','local-first','lowest-estimate','task-fit','observed-performance','observed-accuracy'];
// RC87: optional session stickiness. A caller that continues a conversation can name the
// target it used last; if that target is still configured and eligible it is moved to the
// front, so fallback keeps the same provider (and any provider-side prompt cache) instead of
// switching. It never adds a target, never bypasses capability or privacy filtering and never
// changes which targets a parallel race calls.
function sticky(ordered,session){
  if(session===undefined)return {ordered,session:null};
  if(!session||typeof session!=='object'||Array.isArray(session)||Object.keys(session).some(k=>!['previousTargetId'].includes(k))||typeof session.previousTargetId!=='string'||!/^[a-z][a-z0-9_-]{0,39}$/.test(session.previousTargetId))throw fail();
  const i=ordered.findIndex(p=>p.targetId===session.previousTargetId);
  if(i<0)return {ordered,session:{previousTargetId:session.previousTargetId,kept:false,reason:'previous_target_unavailable',cacheContinuity:'switched'}};
  return {ordered:[ordered[i],...ordered.slice(0,i),...ordered.slice(i+1)],session:{previousTargetId:session.previousTargetId,kept:true,reason:i===0?'already_first':'promoted_previous_target',cacheContinuity:'same_target_first'}};
}
export function route(configs, costs, routing){
  if(routing===undefined)return {ordered:configs,policy:'given-order',task:null};
  routing=snapshotFields(routing,{policy:"invalid_routing",task:"invalid_routing",capabilities:"invalid_routing",history:"invalid_routing",minSamples:"invalid_routing",accuracyProfile:"invalid_routing",requirements:"invalid_routing",session:"invalid_routing"},"invalid_routing");
  if(!routing||typeof routing!=='object'||Array.isArray(routing)||Object.keys(routing).some(k=>!['policy','task','capabilities','history','minSamples','accuracyProfile','requirements','session'].includes(k)))throw fail();
  const {session,...rest}=routing;
  const out=policyRoute(configs,costs,rest);
  if(session===undefined)return out;
  const s=sticky(out.ordered,session);
  return {...out,ordered:s.ordered,session:s.session};
}
function policyRoute(configs,costs,routing){
  const {policy='given-order',task,capabilities={},history,minSamples,accuracyProfile,requirements}=routing;
  if(!POLICIES.includes(policy)|| (task!==undefined&&!TASKS.includes(task))||!capabilities||typeof capabilities!=='object'||Array.isArray(capabilities))throw fail();
  if(policy==='task-fit'&&task===undefined)throw fail();
  for(const [id,tasks] of Object.entries(capabilities))if(!configs.some(p=>p.targetId===id)||!Array.isArray(tasks)||tasks.length>5||!hasDenseEntries(tasks)||tasks.some(t=>!TASKS.includes(t))||new Set(tasks).size!==tasks.length)throw fail();
  // Optional provider capability requirements filter targets before any policy runs.
  // Unknown capabilities and missing declarations are treated as unsupported.
  let pool=configs;
  if(requirements!==undefined){
    let selected;
    try{selected=selectCapableTargets(configs.map(c=>({id:c.targetId,provider:c.id})),requirements);}catch{throw fail();}
    if(selected.eligible.length===0)throw fail('no_capable_provider');
    const allowed=new Set(selected.eligible.map(t=>t.id));
    pool=configs.filter(c=>allowed.has(c.targetId));
  }
  if(policy==='observed-accuracy'){
    if(history!==undefined||Object.keys(capabilities).length!==0||task===undefined)throw fail();
    return {ordered:accuracyOrder(pool,accuracyProfile,task,minSamples),policy,task};
  }
  if(accuracyProfile!==undefined)throw fail();
  if(policy==='observed-performance'){
    if(Object.keys(capabilities).length!==0)throw fail();
    return {ordered:performanceOrder(pool,history,minSamples),policy,task:task??null};
  }
  if(history!==undefined||minSamples!==undefined)throw fail();
  if(policy==='lowest-estimate'){
    const prices=new Map(configs.map((p,i)=>[p.targetId,costs[i]]));
    return {ordered:pool.slice().sort((a,b)=>compareCosts(prices.get(a.targetId),prices.get(b.targetId))),policy,task:task??null};
  }
  const local=p=>Object.hasOwn(PROVIDER_CATALOG,p.id)&&PROVIDER_CATALOG[p.id].mode==='local';
  const score=p=>policy==='local-first'?(local(p)?0:1):policy==='task-fit'?(Object.hasOwn(capabilities,p.targetId)&&capabilities[p.targetId].includes(task)?0:1):0;
  return {ordered:pool.slice().sort((a,b)=>{const x=score(a),y=score(b);return x===y?0:x<y?-1:1}),policy,task:task??null};
}

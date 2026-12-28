import {snapshotFields} from './request-data.mjs';
import {hasDenseEntries} from './dense-array.mjs';
import {compareCosts} from './estimate.mjs';
import {performanceOrder} from './policy.mjs';
import {accuracyOrder,accuracyEvidence,wilsonInterval95,DIFFICULTIES} from './accuracy-profile.mjs';
import {PROVIDERS as PROVIDER_CATALOG,selectCapableTargets} from './providers.mjs';
// User-configured capabilities, not inferred model intelligence or benchmarks.
const fail=(code='invalid_routing')=>Object.assign(new Error(code),{code});
const TASKS=['general','code','math','writing','analysis'];
const POLICIES=['given-order','local-first','lowest-estimate','task-fit','observed-performance','observed-accuracy','accuracy-cost','difficulty-adaptive'];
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
  routing=snapshotFields(routing,{policy:"invalid_routing",task:"invalid_routing",capabilities:"invalid_routing",history:"invalid_routing",minSamples:"invalid_routing",accuracyProfile:"invalid_routing",requirements:"invalid_routing",session:"invalid_routing",minAccuracyPercent:"invalid_routing",difficulty:"invalid_routing",difficultyProfiles:"invalid_routing"},"invalid_routing");
  const {session,...rest}=routing;
  // Do not let cache continuity override an explicitly selected accuracy/cost policy.
  if(['accuracy-cost','difficulty-adaptive'].includes(rest.policy)&&session!==undefined)throw fail();
  const out=policyRoute(configs,costs,rest);
  if(session===undefined)return out;
  const s=sticky(out.ordered,session);
  return {...out,ordered:s.ordered,session:s.session};
}
function policyRoute(configs,costs,routing){
  const {policy='given-order',task,capabilities={},history,minSamples,accuracyProfile,requirements,minAccuracyPercent,difficulty,difficultyProfiles}=routing;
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
  if(policy==='difficulty-adaptive'){
    if(history!==undefined||accuracyProfile!==undefined||Object.keys(capabilities).length!==0||task===undefined||!Number.isSafeInteger(minAccuracyPercent)||minAccuracyPercent<1||minAccuracyPercent>100||!DIFFICULTIES.includes(difficulty))throw fail();
    return {...difficultyRoute(configs,pool,costs,difficultyProfiles,difficulty,task,minSamples,minAccuracyPercent),policy,task};
  }
  if(difficulty!==undefined||difficultyProfiles!==undefined)throw fail();
  if(policy==='accuracy-cost'){
    if(history!==undefined||Object.keys(capabilities).length!==0||task===undefined||!Number.isSafeInteger(minAccuracyPercent)||minAccuracyPercent<1||minAccuracyPercent>100)throw fail();
    return {...accuracyCostRoute(configs,pool,costs,accuracyProfile,task,minSamples,minAccuracyPercent),policy,task};
  }
  if(minAccuracyPercent!==undefined)throw fail();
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

// Use only the caller's selected difficulty stratum. Never infer difficulty from
// prompt length, merge buckets, or extrapolate from easier tasks. Validate every
// supplied profile, including currently unused buckets, before selecting.
function difficultyRoute(configs,pool,costs,profiles,difficulty,task,minSamples=10,minAccuracyPercent){
  if(!profiles||typeof profiles!=='object'||Array.isArray(profiles)||!Object.hasOwn(profiles,difficulty)||Object.keys(profiles).some(k=>!DIFFICULTIES.includes(k)))throw fail();
  const evidence=new Map(Object.entries(profiles).map(([tier,profile])=>[tier,accuracyEvidence(configs,profile,task,minSamples)])).get(difficulty);
  const prices=new Map(configs.map((p,i)=>[p.targetId,costs[i]]));
  const rows=pool.map(p=>{
    const m=evidence.get(p),sampled=Boolean(evidence.eligible(p));
    const interval=m?wilsonInterval95(m.correct,evidence.caseCount):null;
    const meets=sampled&&interval.lower>=minAccuracyPercent/100;
    return {p,correct:m?.correct??null,attempted:m?m.correct+m.incorrect+m.incomplete+m.error:0,
      interval,tier:meets?0:sampled?1:2,price:prices.get(p.targetId)};
  });
  // Eligible cheapest-first only when the conservative bound meets the threshold.
  // Otherwise prefer the stronger bound, then price. Unsampled targets stay last.
  rows.sort((a,b)=>a.tier-b.tier||(a.tier===0?
    compareCosts(a.price,b.price)||b.interval.lower-a.interval.lower:
    a.tier===1?b.interval.lower-a.interval.lower||compareCosts(a.price,b.price):0));
  return {ordered:rows.map(r=>r.p),decision:{
    evidence:'caller_supplied_difficulty_labeled_cases',difficulty,difficultySource:'caller_selected',
    thresholdBasis:'descriptive_wilson_lower_95',caseCount:evidence.caseCount,minSamples,minAccuracyPercent,
    thresholdMet:rows.some(r=>r.tier===0),
    targets:rows.map(r=>({targetId:r.p.targetId,correct:r.correct,attempted:r.attempted,observedAccuracyInterval95:r.interval,
      status:['meets_threshold','below_threshold','insufficient_evidence'][r.tier],priceKnown:r.price!==null})),
    disclaimer:'Difficulty and labels are caller supplied, not authenticated. Wilson bounds are descriptive, not future accuracy guarantees. Threshold is a routing preference; fallback may use other approved targets.'
  }};
}


// Caller-supplied labeled evidence, never a claim of future accuracy.
// Eligibility uses the entire comparable case denominator, including missing
// and failed cases. Validate against all approved models first, even when a
// provider capability requirement then excludes some from the routing pool.
function accuracyCostRoute(configs,pool,costs,profile,task,minSamples=10,minAccuracyPercent){
  const evidence=accuracyEvidence(configs,profile,task,minSamples);
  const prices=new Map(configs.map((p,i)=>[p.targetId,costs[i]]));
  const rows=pool.map(p=>{
    const m=evidence.get(p), sampled=Boolean(evidence.eligible(p));
    const meets=sampled&&m.correct*100>=minAccuracyPercent*evidence.caseCount;
    return {p,correct:m?.correct??null,attempted:m?m.correct+m.incorrect+m.incomplete+m.error:0,
      tier:meets?0:sampled?1:2,price:prices.get(p.targetId)};
  });
  // Qualifying models: cheapest known estimate, then accuracy; below-threshold
  // models: best observed accuracy, then price. Unmeasured models keep their
  // original relative order. The threshold is a preference, not an admission
  // rule; fallback may still use the remaining explicitly approved models.
  rows.sort((a,b)=>a.tier-b.tier||(a.tier===0?
    compareCosts(a.price,b.price)||b.correct-a.correct:
    a.tier===1?b.correct-a.correct||compareCosts(a.price,b.price):0));
  return {ordered:rows.map(r=>r.p),decision:{
    evidence:'caller_supplied_labeled_cases',caseCount:evidence.caseCount,minSamples,minAccuracyPercent,
    thresholdMet:rows.some(r=>r.tier===0),
    targets:rows.map(r=>({targetId:r.p.targetId,correct:r.correct,attempted:r.attempted,
      status:['meets_threshold','below_threshold','insufficient_evidence'][r.tier],
      priceKnown:r.price!==null})),
    disclaimer:'Observed labeled accuracy is not a guarantee. Threshold is a routing preference; fallback may use other approved targets.'
  }};
}

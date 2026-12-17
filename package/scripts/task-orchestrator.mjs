// Unified commercial task entry: signed entitlement -> feature/spend gate -> atomic
// usage reservation -> validated orchestration -> commit on success / release on failure.
// SECURITY NOTE: client-side enforcement is tamper-evident at best. Authoritative quota,
// founder-slot and entitlement revocation decisions belong to the commercial backend.
import {race,planDetails} from './race.mjs';
import {judge,judgePlanDetails} from './judge.mjs';
import {combinedPlan,combinedReview} from './combined.mjs';
import {executeGatedTask} from './commercial-gate.mjs';
import {snapshotRequest,snapshotEnv} from './request-data.mjs';

const fail=code=>Object.assign(new Error(code),{code});
const usd=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0;
// An explicit estimate may raise, never lower, a determinable planned estimate; otherwise a caller
// could pass 0 to slip a priced cloud task under the spend limits.
function requireEstimate(explicit,planned){
  if(explicit!==undefined&&!usd(explicit))throw fail('missing_price_estimate');
  const estimate=usd(planned)?(explicit===undefined?planned:Math.max(explicit,planned)):explicit;
  if(!usd(estimate))throw fail('missing_price_estimate');
  return estimate;
}
// Plan and execute the same immutable request: snapshot once so the request cannot change between
// estimation/reservation and dispatch. Hostile inputs keep their module-specific error codes.
function stableRequest(input,env,plan,code){
  const environment=snapshotEnv(env);
  let request;
  try{request=snapshotRequest(input,code);}catch(error){plan(input,environment);throw error;}
  return {request,environment};
}

export async function runCommercialRace({input,taskId,envelope,licenseOptions,account,spendPolicy,approved=false,estimateUsd,spentTodayUsd=0,spentThisMonthUsd=0,advanced,feature,env=process.env,raceOptions={}}={}){
  const {request,environment}=stableRequest(input,env,planDetails,'invalid_race_input');
  const planned=planDetails(request,environment).planned;
  // Multi-target races are advanced by business rule; a caller may not downgrade them.
  if(advanced!==undefined&&typeof advanced!=='boolean')throw fail('invalid_task_kind');
  if(advanced===false&&planned.targets.length>1)throw fail('invalid_task_kind');
  const isAdvanced=planned.targets.length>1||advanced===true;
  const estimate=requireEstimate(estimateUsd,planned.plannedEstimatedUsd);
  const gated=await executeGatedTask({taskId,advanced:isAdvanced,envelope,licenseOptions,account,estimateUsd:estimate,spentTodayUsd,spentThisMonthUsd,spendPolicy,approved,feature,execute:()=>race(request,{...raceOptions,env:environment}),success:out=>out.status!=='failed'});
  return {...gated,planned};
}

export async function runCommercialJudge({input,taskId,envelope,licenseOptions,account,spendPolicy,approved=false,estimateUsd,spentTodayUsd=0,spentThisMonthUsd=0,feature,env=process.env,judgeOptions={}}={}){
  const {request,environment}=stableRequest(input,env,judgePlanDetails,'invalid_judge_input');
  const planned=judgePlanDetails(request,environment).planned;
  const estimate=requireEstimate(estimateUsd,planned.plannedEstimatedUsd);
  const gated=await executeGatedTask({taskId,advanced:true,envelope,licenseOptions,account,estimateUsd:estimate,spentTodayUsd,spentThisMonthUsd,spendPolicy,approved,feature,execute:()=>judge(request,{...judgeOptions,env:environment}),success:out=>out.status==='advisory_verdict'});
  return {...gated,planned};
}

export async function runCommercialCombined({input,taskId,envelope,licenseOptions,account,spendPolicy,approved=false,estimateUsd,spentTodayUsd=0,spentThisMonthUsd=0,feature,env=process.env,combinedOptions={}}={}){
  const {request,environment}=stableRequest(input,env,combinedPlan,'invalid_combined_input');
  const planned=combinedPlan(request,environment);
  const estimate=requireEstimate(estimateUsd,planned.reservation.estimatedUsd);
  const gated=await executeGatedTask({taskId,advanced:true,envelope,licenseOptions,account,estimateUsd:estimate,spentTodayUsd,spentThisMonthUsd,spendPolicy,approved,feature,execute:()=>combinedReview(request,{...combinedOptions,env:environment}),success:out=>out.status==='advisory_verdict'});
  return {...gated,planned};
}

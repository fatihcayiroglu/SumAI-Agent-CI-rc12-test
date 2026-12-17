// Unified commercial task entry: signed entitlement -> feature/spend gate -> atomic
// usage reservation -> validated orchestration -> commit on success / release on failure.
// SECURITY NOTE: client-side enforcement is tamper-evident at best. Authoritative quota,
// founder-slot and entitlement revocation decisions belong to the commercial backend.
import {race,planDetails} from './race.mjs';
import {judge,judgePlanDetails} from './judge.mjs';
import {combinedPlan,combinedReview} from './combined.mjs';
import {executeGatedTask} from './commercial-gate.mjs';

const fail=code=>Object.assign(new Error(code),{code});
function requireEstimate(explicit,planned){const estimate=explicit===undefined?planned:explicit;if(typeof estimate!=='number'||!Number.isFinite(estimate)||estimate<0)throw fail('missing_price_estimate');return estimate;}

export async function runCommercialRace({input,taskId,envelope,licenseOptions,account,spendPolicy,approved=false,estimateUsd,spentTodayUsd=0,spentThisMonthUsd=0,advanced,feature,env=process.env,raceOptions={}}={}){
  const planned=planDetails(input,env).planned;
  const isAdvanced=advanced===undefined?planned.targets.length>1:advanced;
  if(typeof isAdvanced!=='boolean')throw fail('invalid_task_kind');
  const estimate=requireEstimate(estimateUsd,planned.plannedEstimatedUsd);
  const gated=await executeGatedTask({taskId,advanced:isAdvanced,envelope,licenseOptions,account,estimateUsd:estimate,spentTodayUsd,spentThisMonthUsd,spendPolicy,approved,feature,execute:()=>race(input,{env,...raceOptions}),success:out=>out.status!=='failed'});
  return {...gated,planned};
}

export async function runCommercialJudge({input,taskId,envelope,licenseOptions,account,spendPolicy,approved=false,estimateUsd,spentTodayUsd=0,spentThisMonthUsd=0,feature,env=process.env,judgeOptions={}}={}){
  const planned=judgePlanDetails(input,env).planned;
  const estimate=requireEstimate(estimateUsd,planned.plannedEstimatedUsd);
  const gated=await executeGatedTask({taskId,advanced:true,envelope,licenseOptions,account,estimateUsd:estimate,spentTodayUsd,spentThisMonthUsd,spendPolicy,approved,feature,execute:()=>judge(input,{env,...judgeOptions}),success:out=>out.status==='advisory_verdict'});
  return {...gated,planned};
}

export async function runCommercialCombined({input,taskId,envelope,licenseOptions,account,spendPolicy,approved=false,estimateUsd,spentTodayUsd=0,spentThisMonthUsd=0,feature,env=process.env,combinedOptions={}}={}){
  const planned=combinedPlan(input,env);
  const estimate=requireEstimate(estimateUsd,planned.reservation.estimatedUsd);
  const gated=await executeGatedTask({taskId,advanced:true,envelope,licenseOptions,account,estimateUsd:estimate,spentTodayUsd,spentThisMonthUsd,spendPolicy,approved,feature,execute:()=>combinedReview(input,{env,...combinedOptions}),success:out=>out.status==='advisory_verdict'});
  return {...gated,planned};
}

// Saved step-by-step workflows and their timetable (RC109). The steps are fixed before the start: no
// step, tool or target can be added by a result. A step with an effect waits for its own approval of
// exactly the input it would get, and is never repeated by itself.
import {snapshotRequest} from './request-data.mjs';
import {hasDenseEntries} from './dense-array.mjs';
import {toolInfo,permission,callDigest,checkToolInput,runBuiltIn,isPure} from './tools.mjs';
import {readInputBytes} from './input-body.mjs';
import {parseStrictJson} from './strict-json.mjs';
import {isMainModule} from './main-module.mjs';

const fail=(code='invalid_workflow',extra={})=>Object.assign(new Error(code),{code,...extra});
export const WORKFLOW_LIMITS=Object.freeze({steps:12,inputs:6,totalMs:300000,insertChars:60000,resultChars:100000});
const NAME=/^[a-z][a-z0-9_]{0,39}$/,REF=/\{\{\s*(input\.)?([a-z][a-z0-9_]{0,39})\s*\}\}/g;
const only=(x,keys)=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).every(k=>keys.includes(k));
const strings=x=>typeof x==='string'?[x]:x&&typeof x==='object'?Object.values(x).flatMap(strings):[];
const mapped=(x,f)=>typeof x==='string'?f(x):Array.isArray(x)?x.map(y=>mapped(y,f)):x&&typeof x==='object'?Object.fromEntries(Object.entries(x).map(([k,v])=>[k,mapped(v,f)])):x;
export function checkWorkflow(raw){
  const w=snapshotRequest(raw,'invalid_workflow');
  if(!only(w,['name','inputs','steps'])||typeof w.name!=='string'||!w.name.trim()||w.name.length>80)throw fail();
  const inputs=w.inputs??[];
  if(!Array.isArray(inputs)||inputs.length>WORKFLOW_LIMITS.inputs||!hasDenseEntries(inputs)||inputs.some(i=>typeof i!=='string'||!NAME.test(i))||new Set(inputs).size!==inputs.length)throw fail();
  if(!Array.isArray(w.steps)||w.steps.length<1||w.steps.length>WORKFLOW_LIMITS.steps||!hasDenseEntries(w.steps))throw fail();
  const seen=new Set();
  const steps=w.steps.map(s=>{
    if(!only(s,['id','tool','input','onError','retries'])||typeof s.id!=='string'||!NAME.test(s.id)||seen.has(s.id)||!['stop','skip',undefined].includes(s.onError)||!(s.retries===undefined||Number.isInteger(s.retries)&&s.retries>=0&&s.retries<=2))throw fail();
    const info=toolInfo(s.tool);if(!info)throw fail('unknown_tool');
    const input=checkToolInput(s.tool,s.input??{});
    for(const text of strings(input))for(const m of text.matchAll(REF))if(m[1]?!inputs.includes(m[2]):!seen.has(m[2]))throw fail('unknown_reference',{reference:m[2]});
    // Trying again could pay twice or act twice.
    if(s.retries&&!['none','network'].includes(info.risk))throw fail('retry_not_allowed');
    seen.add(s.id);
    return {id:s.id,tool:s.tool,input,onError:s.onError??'stop',retries:s.retries??0};
  });
  return {name:w.name.trim(),inputs,steps};
}
export function startRun(raw,values={}){
  const workflow=checkWorkflow(raw),given=snapshotRequest(values,'invalid_workflow_input');
  if(!only(given,workflow.inputs)||workflow.inputs.some(i=>typeof given[i]!=='string'||given[i].length>WORKFLOW_LIMITS.insertChars))throw fail('invalid_workflow_input');
  return {status:'ready',reason:null,workflow,inputs:given,steps:workflow.steps.map(s=>({id:s.id,tool:s.tool,status:'waiting',attempts:0,text:null,error:null,ms:0})),waiting:null};
}
/** Finished steps stay; everything after them starts over. Effects are asked about again. */
export function reopen(run){
  if(!['failed','stopped'].includes(run.status))throw fail('workflow_finished');
  for(const s of run.steps)if(s.status!=='done')Object.assign(s,{status:'waiting',attempts:0,text:null,error:null});
  return Object.assign(run,{status:'ready',reason:null,waiting:null});
}
const codeOf=e=>/^[a-z][a-z0-9_]{0,63}$/.test(e?.code??'')?e.code:'tool_failed';
/** Works until the end, an error, a stop, or a step that needs approval. `approval` is the digest the
 * person saw; `invoke(tool,input,{signal,step})` runs tools with effects; `save(run)` is awaited before each. */
export async function advance(run,{invoke,policy={},approval=null,signal,now=Date.now,save=async()=>{},onEvent=_event=>{}}={}){
  if(['completed','failed','stopped'].includes(run.status))throw fail('workflow_finished');
  const deadline=now()+WORKFLOW_LIMITS.totalMs,emit=s=>onEvent({id:s.id,status:s.status,error:s.error});
  const finish=(status,reason=null)=>{run.status=status;run.reason=reason;run.waiting=null;if(status!=='completed')for(const s of run.steps)if(['waiting','running'].includes(s.status))s.status=status==='stopped'?'stopped':'skipped';return save(run).then(()=>run);};
  const value=(all,input,id)=>input?run.inputs[id]:run.steps.find(s=>s.id===id)?.text??'';
  run.status='running';
  for(const [i,step] of run.workflow.steps.entries()){
    const state=run.steps[i];
    if(['done','skipped'].includes(state.status))continue;
    if(signal?.aborted)return finish('stopped','cancelled');
    if(now()>deadline)return finish('failed','workflow_time_limit');
    const input=mapped(step.input,s=>s.replace(REF,(...a)=>value(...a).slice(0,WORKFLOW_LIMITS.insertChars))),risk=toolInfo(step.tool).risk,digest=callDigest(step.tool,input);
    // The process ended while an effect was under way: it may have happened, so it is asked about again.
    const uncertain=state.status==='running'&&risk!=='none';
    let allowed;try{allowed=permission(step.tool,policy);}catch{allowed='off';}
    if(allowed==='off'){state.status='failed';state.error='tool_switched_off';emit(state);return finish('failed','tool_switched_off');}
    if(allowed==='ask'&&approval!==digest){
      run.status='waiting_approval';run.waiting={step:step.id,tool:step.tool,risk,input,digest,uncertain};await save(run);return run;
    }
    approval=null; // one approval, one call
    for(;;){
      state.status='running';state.attempts++;run.waiting=null;emit(state);
      if(risk!=='none')await save(run);
      const began=now();
      try{
        const out=isPure(step.tool)?runBuiltIn(step.tool,input,policy):await invoke(step.tool,input,{signal,step:step.id});
        if(signal?.aborted)throw fail('cancelled');
        state.text=out.text.slice(0,WORKFLOW_LIMITS.resultChars);state.outside=out.outside===true;state.error=null;state.status='done';state.ms+=now()-began;if(out.cost)state.cost=out.cost;emit(state);break;
      }catch(e){
        state.ms+=now()-began;state.error=codeOf(e);if(e?.cost)state.cost=e.cost;
        if(signal?.aborted){state.status='stopped';emit(state);return finish('stopped','cancelled');}
        if(state.attempts<=step.retries)continue;
        state.status=step.onError==='skip'?'skipped':'failed';emit(state);
        if(step.onError==='skip')break;
        return finish('failed',state.error);
      }
    }
    await save(run);
  }
  return finish('completed',run.steps.some(s=>s.status==='skipped')?'some_steps_skipped':null);
}
const TIME=/^([01]\d|2[0-3]):([0-5]\d)$/;
export function checkSchedule(raw){
  const s=snapshotRequest(raw,'invalid_schedule');
  if(!only(s,['every','at','weekday','timeZone'])||!['hour','day','week'].includes(s.every)||typeof s.at!=='string'||!TIME.test(s.at)||(s.every==='week')!==(s.weekday!==undefined)||s.weekday!==undefined&&!(Number.isInteger(s.weekday)&&s.weekday>=1&&s.weekday<=7))throw fail('invalid_schedule');
  try{new Intl.DateTimeFormat('en',{timeZone:s.timeZone});}catch{throw fail('invalid_schedule');}
  if(typeof s.timeZone!=='string')throw fail('invalid_schedule');
  return {every:s.every,at:s.at,...(s.weekday?{weekday:s.weekday}:{}),timeZone:s.timeZone};
}
function wall(ms,format){const p=Object.fromEntries(format.formatToParts(ms).map(x=>[x.type,Number(x.value)]));return Date.UTC(p.year,p.month-1,p.day,p.hour%24,p.minute);}
/** The first moment after `after`, in milliseconds. Hours that a clock change removes move forward. */
export function nextRun(raw,after){
  const s=checkSchedule(raw),[,h,m]=TIME.exec(s.at).map(Number);
  const f=new Intl.DateTimeFormat('en-US',{timeZone:s.timeZone,year:'numeric',month:'numeric',day:'numeric',hour:'numeric',minute:'numeric',hourCycle:'h23'});
  if(s.every==='hour'){let t=Math.floor(after/60000)*60000+60000;for(let i=0;i<61;i++,t+=60000)if(new Date(wall(t,f)).getUTCMinutes()===m)return t;throw fail('invalid_schedule');}
  const today=new Date(wall(after,f));
  for(let d=0;d<9;d++){
    const local=Date.UTC(today.getUTCFullYear(),today.getUTCMonth(),today.getUTCDate()+d,h,m);
    if(s.weekday&&(new Date(local).getUTCDay()||7)!==s.weekday)continue;
    let t=local;for(let i=0;i<3;i++)t+=local-wall(t,f);
    if(wall(t,f)<local)t+=3600000;
    if(t>after)return t;
  }
  throw fail('invalid_schedule');
}
if(isMainModule(import.meta.url)){
  try{
    const args=process.argv.slice(2);if(args.length>1||args.length&&!['--check','--next'].includes(args[0]))throw fail('unknown_option');
    const bytes=await readInputBytes(process.stdin,2000000,()=>fail('input_too_large'));
    let x;try{x=parseStrictJson(new TextDecoder('utf-8',{fatal:true}).decode(bytes),{exactNumbers:true});}catch{throw fail('invalid_json_input');}
    const show=o=>process.stdout.write(JSON.stringify(o,null,2)+'\n');
    if(args[0]==='--check'){const w=checkWorkflow(x);show({status:'valid',...w,steps:w.steps.map(s=>({...s,risk:toolInfo(s.tool).risk,needsApproval:permission(s.tool)!=='allow'}))});}
    else if(args[0]==='--next'){if(!only(x,['schedule','after']))throw fail('invalid_schedule');const t=Date.parse(x.after);if(!Number.isFinite(t))throw fail('invalid_schedule');show({next:new Date(nextRun(x.schedule,t)).toISOString()});}
    else{
      if(!only(x,['workflow','inputs']))throw fail();
      // From the command line only tools without effects run; the first other step stops with its input shown.
      const run=await advance(startRun(x.workflow,x.inputs??{}),{invoke:()=>{throw fail('tool_needs_host');}});
      show({status:run.status,reason:run.reason,steps:run.steps.map(({ms:_ms,...s})=>s),waiting:run.waiting});
    }
  }catch(e){process.stderr.write(JSON.stringify({status:'error',code:/^[a-z_]+$/.test(e?.code??'')?e.code:'invalid_workflow'})+'\n');process.exitCode=1;}
}

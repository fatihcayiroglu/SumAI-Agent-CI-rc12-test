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
 * person saw; `trusted(step)` tells of a standing permission the person gave for that step; `invoke(tool,input,{signal,step})` runs tools with effects; `save(run)` is awaited before each. */
export async function advance(run,{invoke,policy={},trusted=_step=>false,approval=null,signal,now=Date.now,save=async()=>{},onEvent=_event=>{}}={}){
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
    // A standing permission does not cover a call of an outside tool that may already have happened.
    if(allowed==='ask'&&approval!==digest&&!(trusted(step)&&!(uncertain&&risk==='external'))){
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
const TIME=/^([01]\d|2[0-3]):([0-5]\d)$/,DATE=/^(20\d\d)-(\d\d)-(\d\d)$/,PATTERN=/^[\p{L}\p{M}\p{N} ._*-]{1,100}$/u;
/** Two families: a time ({every,at,...,timeZone}) or an event ({event,...}). An event may hand one text to a workflow input (`into`). */
export function checkSchedule(raw){
  const s=snapshotRequest(raw,'invalid_schedule'),bad=()=>{throw fail('invalid_schedule');};
  if(s?.event!==undefined){
    const into=s.into===undefined?{}:{into:s.into};
    if(s.into!==undefined&&(typeof s.into!=='string'||!NAME.test(s.into)))bad();
    if(s.event==='start'&&only(s,['event']))return {event:'start'};
    if(s.event==='file'&&only(s,['event','match','into'])&&typeof s.match==='string'&&PATTERN.test(s.match))return {event:'file',match:s.match,...into};
    if(s.event==='flow'&&only(s,['event','after','on','into'])&&typeof s.after==='string'&&/^[a-z0-9]{1,40}$/.test(s.after)&&['completed','failed'].includes(s.on))return {event:'flow',after:s.after,on:s.on,...into};
    bad();
  }
  const extra={once:'date',week:'weekday',month:'day'}[s?.every];
  if(!only(s,['every','at','timeZone',...(extra?[extra]:[])])||!['once','hour','day','week','month'].includes(s.every)||typeof s.at!=='string'||!TIME.test(s.at)||typeof s.timeZone!=='string')bad();
  if(s.every==='week'&&!(Number.isInteger(s.weekday)&&s.weekday>=1&&s.weekday<=7)||s.every==='month'&&!(Number.isInteger(s.day)&&s.day>=1&&s.day<=31))bad();
  if(s.every==='once'){const m=typeof s.date==='string'&&DATE.exec(s.date);if(!m||new Date(Date.UTC(+m[1],m[2]-1,+m[3])).toISOString().slice(0,10)!==s.date)bad();}
  try{new Intl.DateTimeFormat('en',{timeZone:s.timeZone});}catch{bad();}
  return {every:s.every,at:s.at,...(extra?{[extra]:s[extra]}:{}),timeZone:s.timeZone};
}
/** Does a file name fit a pattern in which * stands for any text? */
export function fits(match,name){
  const parts=match.toLowerCase().split('*'),n=name.toLowerCase(),first=parts.shift();if(!parts.length)return n===first;
  const last=parts.pop();if(!n.startsWith(first)||!n.endsWith(last)||n.length<first.length+last.length)return false;
  let at=first.length;for(const p of parts){const i=n.indexOf(p,at);if(i<0)return false;at=i+p.length;}
  return at<=n.length-last.length;
}
function wall(ms,format){const p=Object.fromEntries(format.formatToParts(ms).map(x=>[x.type,Number(x.value)]));return Date.UTC(p.year,p.month-1,p.day,p.hour%24,p.minute);}
/** The first moment after `after`, in milliseconds; null when there is none (an event, or a single time that has passed).
 * Hours that a clock change removes move forward; an hour that it repeats counts once. */
export function nextRun(raw,after){
  const s=checkSchedule(raw);if(s.event)return null;
  const [,h,m]=TIME.exec(s.at).map(Number),f=new Intl.DateTimeFormat('en-US',{timeZone:s.timeZone,year:'numeric',month:'numeric',day:'numeric',hour:'numeric',minute:'numeric',hourCycle:'h23'});
  if(s.every==='hour'){let t=Math.floor(after/60000)*60000+60000;for(let i=0;i<61;i++,t+=60000)if(new Date(wall(t,f)).getUTCMinutes()===m)return t;throw fail('invalid_schedule');}
  const moment=local=>{let t=local;for(let i=0;i<3;i++)t+=local-wall(t,f);return wall(t,f)<local?t+3600000:t;};
  if(s.every==='once'){const t=moment(Date.parse(s.date+'T00:00Z')+(h*60+m)*60000);return t>after?t:null;}
  const today=new Date(wall(after,f)),y=today.getUTCFullYear(),month=today.getUTCMonth(),date=today.getUTCDate();
  if(s.every==='month'){for(let i=0;i<3;i++){const t=moment(Date.UTC(y,month+i,Math.min(s.day,new Date(Date.UTC(y,month+i+1,0)).getUTCDate()),h,m));if(t>after)return t;}throw fail('invalid_schedule');}
  for(let d=0;d<9;d++){
    const local=Date.UTC(y,month,date+d,h,m);
    if(s.weekday&&(new Date(local).getUTCDay()||7)!==s.weekday)continue;
    const t=moment(local);if(t>after)return t;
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
    else if(args[0]==='--next'){if(!only(x,['schedule','after']))throw fail('invalid_schedule');const t=Date.parse(x.after);if(!Number.isFinite(t))throw fail('invalid_schedule');const n=nextRun(x.schedule,t);show({next:n===null?null:new Date(n).toISOString()});}
    else{
      if(!only(x,['workflow','inputs']))throw fail();
      // From the command line only tools without effects run; the first other step stops with its input shown.
      const run=await advance(startRun(x.workflow,x.inputs??{}),{invoke:()=>{throw fail('tool_needs_host');}});
      show({status:run.status,reason:run.reason,steps:run.steps.map(({ms:_ms,...s})=>s),waiting:run.waiting});
    }
  }catch(e){process.stderr.write(JSON.stringify({status:'error',code:/^[a-z_]+$/.test(e?.code??'')?e.code:'invalid_workflow'})+'\n');process.exitCode=1;}
}

// What one person liked, per kind of task (RC107). Offline. Votes are taste: they are never
// accuracy, never enter an evidence policy, and never carry a question or an answer.
import {snapshotRequest} from './request-data.mjs';
import {hasDenseEntries} from './dense-array.mjs';
import {EXECUTABLE_PROVIDER_IDS} from './providers.mjs';
import {wilsonInterval95} from './accuracy-profile.mjs';
import {readInputBytes} from './input-body.mjs';
import {parseStrictJson} from './strict-json.mjs';
import {isMainModule} from './main-module.mjs';

const fail=(code='invalid_preference_input')=>Object.assign(new Error(code),{code}),DAY=86400000;
const TASKS=['general','code','math','writing','analysis'],MODEL=/^[\w./:@+-]{1,200}$/;
// Fixed on purpose: a tunable threshold would be the first thing a manipulator lowers.
export const PREFERENCE_RULES=Object.freeze({halfLifeDays:30,maxAgeDays:180,maxVotesPerDay:5,minWeight:5,minDays:3,maxVotes:2000});
const VOTE=['answer','at','task','provider','model','vote'],keyOf=x=>JSON.stringify([x.provider,x.model]);
const known=x=>EXECUTABLE_PROVIDER_IDS.includes(x.provider)&&typeof x.model==='string'&&MODEL.test(x.model);
const unit=x=>typeof x==='number'&&x>=0&&x<=1;
function list(raw,max,fields,ok){
  if(!Array.isArray(raw)||raw.length>max||!hasDenseEntries(raw))throw fail();
  return raw.map(x=>{if(x===null||typeof x!=='object'||Array.isArray(x)||Object.keys(x).some(k=>!fields.includes(k)))throw fail();if(!ok(x))throw fail();return x;});
}
export function preferenceProfile(raw){
  const input=snapshotRequest(raw,'invalid_preference_input');
  if(Object.keys(input).some(k=>!['votes','task','asOf','targets','accuracy'].includes(k))||!TASKS.includes(input.task)||typeof input.asOf!=='string')throw fail();
  const now=Date.parse(input.asOf),R=PREFERENCE_RULES;if(!Number.isFinite(now))throw fail();
  const votes=list(input.votes,R.maxVotes,VOTE,v=>typeof v.answer==='string'&&/^[\w-]{1,64}$/.test(v.answer)&&typeof v.at==='string'&&Number.isFinite(Date.parse(v.at))&&TASKS.includes(v.task)&&known(v)&&[1,-1].includes(v.vote));
  const accuracy=list(input.accuracy??[],50,['provider','model','lower','upper'],a=>known(a)&&unit(a.lower)&&unit(a.upper)&&a.lower<=a.upper);
  // One answer is one vote, however often it is sent; the latest opinion counts.
  const latest=new Map(),ignored={otherTask:0,repeated:0,tooOld:0,inFuture:0,overDailyLimit:0};
  for(const v of votes){
    if(v.task!==input.task){ignored.otherTask++;continue;}
    const age=now-Date.parse(v.at),was=latest.get(v.answer);
    if(age<-5*60000){ignored.inFuture++;continue;}
    if(age>R.maxAgeDays*DAY){ignored.tooOld++;continue;}
    if(was)ignored.repeated++;
    if(!was||Date.parse(v.at)>=Date.parse(was.at))latest.set(v.answer,v);
  }
  const groups=new Map();
  for(const v of latest.values()){
    const g=groups.get(keyOf(v))??{provider:v.provider,model:v.model,days:new Map()},day=new Date(Date.parse(v.at)).toISOString().slice(0,10),d=g.days.get(day)??{up:0,down:0};
    if(v.vote===1)d.up++;else d.down++;
    g.days.set(day,d);groups.set(keyOf(v),g);
  }
  const models=[...groups.values()].map(g=>{
    let up=0,down=0,liked=0,disliked=0;
    for(const [day,d] of g.days){
      // A burst of votes on one day weighs no more than a few honest ones.
      const n=d.up+d.down,cap=Math.min(1,R.maxVotesPerDay/n),w=cap*2**(-Math.max(0,now-Date.parse(day))/DAY/R.halfLifeDays);
      up+=d.up*w;down+=d.down*w;liked+=d.up;disliked+=d.down;ignored.overDailyLimit+=Math.max(0,n-R.maxVotesPerDay);
    }
    const weight=up+down,sufficient=weight>=R.minWeight&&g.days.size>=R.minDays;
    return {provider:g.provider,model:g.model,liked,disliked,days:g.days.size,weight:Math.round(weight*100)/100,sufficient,interval95:sufficient?wilsonInterval95(up,weight):null};
  }).sort((a,b)=>(b.interval95?.lower??-1)-(a.interval95?.lower??-1)||b.weight-a.weight);
  const base={schemaVersion:1,task:input.task,asOf:input.asOf,rules:R,kind:'personal_preference_not_accuracy',models,ignored};
  if(input.targets===undefined)return base;
  const targets=list(input.targets,20,['id','provider','model'],t=>EXECUTABLE_PROVIDER_IDS.includes(t.provider)&&typeof t.model==='string');
  const of=t=>models.find(m=>m.provider===t.provider&&m.model===t.model&&m.sufficient)?.interval95,measured=t=>accuracy.find(a=>a.provider===t.provider&&a.model===t.model);
  const blocked=[];
  const before=(a,b)=>{ // only a clear difference moves a model, and never past one measured to be more accurate
    const x=of(a),y=of(b);if(!x||!y||x.lower<=y.upper)return false;
    const p=measured(a),q=measured(b);
    if(p&&q&&p.upper<q.lower){if(!blocked.some(o=>o.liked===a&&o.accurate===b))blocked.push({liked:a,accurate:b});return false;}
    return true;
  };
  const left=[...targets],order=[];
  while(left.length)order.push(left.splice(left.findIndex(t=>!left.some(o=>o!==t&&before(o,t))),1)[0]);
  const changed=order.some((t,i)=>t!==targets[i]);
  return {...base,order,changed,reason:changed?'clear_preference':blocked.length?'accuracy_comes_first':targets.filter(of).length<2?'not_enough_votes':'no_clear_difference',keptBehindMoreAccurate:blocked};
}
if(isMainModule(import.meta.url)){
  try{
    if(process.argv.length>2)throw fail('unknown_option');
    process.stdout.write(JSON.stringify(preferenceProfile(parseStrictJson((await readInputBytes(process.stdin,2*1024*1024,()=>fail('input_too_large'))).toString('utf8'),{exactNumbers:true})),null,2)+'\n');
  }catch(e){process.stderr.write(JSON.stringify({status:'error',code:/^[a-z_]+$/.test(e?.code??'')?e.code:'invalid_preference_input'})+'\n');process.exitCode=1;}
}

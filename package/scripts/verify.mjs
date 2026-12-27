import {Script} from 'node:vm';
import {parseStrictJson} from './strict-json.mjs';
import {snapshotRequest} from './request-data.mjs';
import {hasDenseEntries} from './dense-array.mjs';
import {validateSchema,checkSchema} from './schema-check.mjs';
const fail=()=>Object.assign(new Error('invalid_check'),{code:'invalid_check'});
// Expected values are supplied by the user, not inferred from candidate consensus.
export function validateCheck(check){
  if(check===undefined)return null;
  let x;
  try{x=snapshotRequest(check,'invalid_check');}catch{throw fail();}
  if(!x||typeof x!=='object'||Array.isArray(x)||!Object.hasOwn(x,'kind'))throw fail();
  if(x.kind==='exact-text'){
    if(Object.keys(x).length!==2||!Object.hasOwn(x,'accepted')||!Array.isArray(x.accepted)||x.accepted.length<1||x.accepted.length>10||!hasDenseEntries(x.accepted)||x.accepted.some(v=>typeof v!=='string'||!v.trim()||v.length>10000))throw fail();
    const accepted=x.accepted.map(v=>v.trim());
    if(new Set(accepted).size!==accepted.length)throw fail();
    return {kind:'exact-text',accepted};
  }
  if(x.kind==='number'){
    if(Object.keys(x).some(k=>!['kind','expected','absoluteTolerance'].includes(k)))throw fail();
    if(!Object.hasOwn(x,'expected')||typeof x.expected!=='number'||!Number.isFinite(x.expected)||Math.abs(x.expected)>1e100)throw fail();
    const tolerance=(x.absoluteTolerance===undefined?0:x.absoluteTolerance);
    if(typeof tolerance!=='number'||!Number.isFinite(tolerance)||tolerance<0||tolerance>1e100)throw fail();
    return {kind:'number',expected:x.expected,absoluteTolerance:tolerance};
  }
  if(['json','javascript-script-syntax'].includes(x.kind)&&Object.keys(x).length===1)return {kind:x.kind};
  // RC87: bounded JSON Schema subset (no $ref, no regular expressions).
  if(x.kind==='json-schema'&&Object.keys(x).length===2&&Object.hasOwn(x,'schema'))return {kind:'json-schema',schema:validateSchema(x.schema)};
  throw fail();
}
// Compare bounded decimal literals without binary floating-point rounding or underflow.
// Reference numbers already parsed from JSON are interpreted by their canonical decimal string.
function decimal(value){
  if(value.length>512)return null;
  const m=/^([+-]?)(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:[eE]([+-]?\d+))?$/.exec(value);
  if(!m)return null;
  const frac=m[3]??m[4]??'',digits=(m[2]??'')+frac,exponent=Number(m[5]??0);
  if(digits.length>256||!Number.isSafeInteger(exponent)||Math.abs(exponent)>400)return null;
  return {n:BigInt(digits)*(m[1]==='-'?-1n:1n),scale:exponent-frac.length};
}
function decimalWithin(value,expected,tolerance){
  const values=[decimal(value),decimal(String(expected)),decimal(String(tolerance))];
  if(values.some(v=>v===null))return false;
  const scale=Math.min(...values.map(v=>v.scale));
  const [a,b,t]=values.map(v=>v.n*10n**BigInt(v.scale-scale));
  const diff=a-b;return (diff<0n?-diff:diff)<=t;
}
export function verify(text,check){
  if(!check)return {kind:'none',passed:null};
  let passed=false,reason,violation=null;
  const value=text.trim();
  if(value.length>100000)return {kind:check.kind,passed:false,reason:'check_size_limit'};
  try{
    if(check.kind==='number'){
      // Entire response must be one finite numeric literal; no expression execution.
      if(/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(value)){
        passed=decimalWithin(value,check.expected,check.absoluteTolerance);
      }
    }else if(check.kind==='exact-text'){passed=check.accepted.includes(value);}
    else if(check.kind==='json'){parseStrictJson(value);passed=true;}
    else if(check.kind==='json-schema'){violation=checkSchema(parseStrictJson(value),check.schema);passed=violation===null;if(violation)reason='schema_violation';}
    else if(check.kind==='javascript-script-syntax'){
      // Compile only. Never run the script, import modules, or execute commands.
      new Script(value);passed=true;
    }
  }catch(e){passed=false;if(['json','json-schema'].includes(check.kind)&&e instanceof SyntaxError&&e.message==='duplicate_json_key')reason='duplicate_json_key';}
  return {kind:check.kind,passed,...(reason?{reason}:{}),...(violation?{violation:{path:violation.path.slice(0,200),keyword:violation.keyword}}:{}),scope:check.kind==='json-schema'?'Supplied JSON Schema subset (types, properties, required, items, bounds, enum, const); not factual correctness':check.kind==='number'?'matches supplied numeric reference within tolerance':check.kind==='exact-text'?'matches caller-supplied text reference, case sensitive after trimming; not general factual verification':check.kind==='json'?'JSON syntax only with unique object keys; not schema validation':'JavaScript script syntax only; not execution or functional correctness'};
}
function tokens(s){return new Set((s.slice(0,24000).normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu)||[]).slice(0,4000));}
// Compute each bounded token set once per comparison, then each unordered pair once.
export function similarityMatrix(candidates){
  const sets=candidates.map(r=>tokens(r.text));
  const rows=sets.map(()=>[]);
  for(let i=0;i<sets.length;i++)for(let j=i+1;j<sets.length;j++){
    const a=sets[i],b=sets[j],small=a.size<=b.size?a:b,big=small===a?b:a;
    let shared=0;for(const token of small)if(big.has(token))shared++;
    const union=a.size+b.size-shared,tokenJaccard=union?Math.round(shared/union*1000)/1000:null;
    rows[i].push({candidateId:`C${j+1}`,tokenJaccard});
    rows[j].push({candidateId:`C${i+1}`,tokenJaccard});
  }
  return rows;
}
// Compatibility helper; race uses the matrix rather than repeating it.
export function similarities(r,candidates,i){
  return similarityMatrix(candidates.map((other,j)=>i===j?r:other))[i];
}
// Same Unicode code-point count as [...text].length without allocating the array.
export function characterCount(text){let count=0;for(const _ of text)count++;return count;}

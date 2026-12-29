// Built-in tools and the rules every tool follows (RC109). Built-in tools are pure: they get text and
// return text, with no file, network, process or clock access. A tool that does more only exists as a
// description here; the host runs it, and it can never be switched to run without being asked.
import {createHash} from 'node:crypto';
import {snapshotRequest} from './request-data.mjs';
import {calculation,literal,add,multiply,fraction,compare,decimalText} from './calc.mjs';
import {readings} from './claim-check.mjs';
import {checkCode} from './code-check.mjs';
import {compareWithText} from './source-check.mjs';
import {validateSchema,checkSchema} from './schema-check.mjs';
import {guardText} from './injection-guard.mjs';
import {sensitiveKinds} from './sensitive.mjs';
import {readInputBytes} from './input-body.mjs';
import {parseStrictJson} from './strict-json.mjs';
import {isMainModule} from './main-module.mjs';

const fail=(code='invalid_tool_input',extra={})=>Object.assign(new Error(code),{code,...extra});
export const TOOL_LIMITS=Object.freeze({inputChars:400000,outputChars:100000,rows:20000,columns:60});
// What a tool can do outside this process, from nothing to something that cannot be taken back.
export const RISKS=Object.freeze(['none','execute','network','paid','files','external']);
const choices=['off','ask','allow'];
const string=(x,max=TOOL_LIMITS.inputChars,required=true)=>{if(x===undefined&&!required)return '';if(typeof x!=='string'||required&&!x.trim()||x.length>max)throw fail();return x;};
const pick=(x,options,fallback)=>{if(x===undefined)return fallback;if(!options.includes(x))throw fail();return x;};
function parseTable(text,given){
  const head=text.replace(/^\uFEFF/,''),first=head.slice(0,head.search(/\r?\n|$/)),sep=given??[';','\t',',','|'].map(s=>[s,first.split(s).length]).sort((a,b)=>b[1]-a[1])[0][0];
  const rows=[];let row=[],cell='',quoted=false;
  for(let i=0;i<head.length;i++){
    const c=head[i];
    if(quoted){if(c==='"'){if(head[i+1]==='"'){cell+='"';i++;}else quoted=false;}else cell+=c;continue;}
    if(c==='"'&&!cell)quoted=true;
    else if(c===sep){row.push(cell);cell='';if(row.length>TOOL_LIMITS.columns)throw fail('table_too_large');}
    else if(c==='\n'||c==='\r'){if(c==='\r'&&head[i+1]==='\n')i++;row.push(cell);cell='';if(row.some(x=>x.trim()))rows.push(row);row=[];if(rows.length>TOOL_LIMITS.rows)throw fail('table_too_large');}
    else cell+=c;
  }
  if(quoted)throw fail('table_not_closed');
  row.push(cell);if(row.some(x=>x.trim()))rows.push(row);
  if(rows.length<2)throw fail('table_needs_rows');
  return {header:rows[0].map((h,i)=>h.trim()||'#'+(i+1)),rows:rows.slice(1),separator:sep};
}
// A column with one "1.250,50" is read the Turkish way throughout, so that "1.250" is not taken for 1.25.
function numbersOf(cells){
  const filled=cells.map(c=>c.trim()).filter(Boolean),plain=filled.map(c=>c.replace(/^[-+]/,'').replace(/\s?(?:₺|TL|\$|€|%)$|^(?:₺|\$|€)\s?/g,''));
  if(!filled.length||plain.some(p=>!/^\d[\d.,\s]*$/.test(p)))return null;
  const comma=plain.some(p=>/,\d{1,2}$|,\d{4,}$/.test(p)||/\.\d{3},/.test(p)),dot=plain.some(p=>/\.\d{1,2}$|\.\d{4,}$/.test(p)||/,\d{3}\./.test(p)),unclear=!comma&&!dot&&plain.some(p=>/^\d{1,3}[.,]\d{3}$/.test(p));
  if(comma&&dot)return null;
  const values=plain.map((p,i)=>{const r=readings(p),s=r.length<2?r[0]:comma?r.find(x=>!x.includes('.')||p.includes(',')&&!/^\d{1,3}\.\d{3}$/.test(p))??r[0]:r[0];if(s===undefined)return null;const v=literal(s);return filled[i].startsWith('-')?{...v,n:-v.n}:v;});
  return values.includes(null)?null:{values,unclear};
}
const table={
  summary({header,rows}){
    const columns=header.map((name,c)=>{
      const cells=rows.map(r=>r[c]??''),empty=cells.filter(x=>!x.trim()).length,n=numbersOf(cells);
      if(!n)return {name,type:'text',empty,different:new Set(cells.map(x=>x.trim())).size};
      const total=n.values.reduce(add),lowest=n.values.reduce((a,b)=>compare(a,b)<=0?a:b),highest=n.values.reduce((a,b)=>compare(a,b)>=0?a:b),show=v=>decimalText(v,6).text;
      return {name,type:'number',empty,sum:show(total),average:show(multiply(total,fraction(1n,BigInt(n.values.length)))),min:show(lowest),max:show(highest),...(n.unclear?{note:'thousands_or_decimals_unclear'}:{})};
    });
    return {rows:rows.length,unevenRows:rows.filter(r=>r.length!==header.length).length,columns};
  },
  json:({header,rows})=>rows.map(r=>Object.fromEntries(header.map((h,i)=>[h,r[i]??'']))),
  markdown({header,rows}){const line=r=>'| '+header.map((_,i)=>(r[i]??'').replace(/\|/g,'\\|').replace(/\s+/g,' ').trim()).join(' | ')+' |';return [line(header),'|'+' --- |'.repeat(header.length),...rows.map(line)].join('\n');}
};
function atPath(value,path){
  let v=value;
  for(const m of path.matchAll(/([^.[\]]+)|\[(\d+)\]/g)){const k=m[1]??Number(m[2]);if(v===null||typeof v!=='object'||!Object.hasOwn(v,k))throw fail('json_path_not_found');v=v[k];}
  return v;
}
// Longest common lines, on a bounded window; larger texts are compared as sets of lines.
function differences(a,b){
  const x=a.split('\n'),y=b.split('\n'),out=[];
  if(x.length*y.length>4e6){const X=new Set(x),Y=new Set(y);return {method:'lines_as_sets',removed:x.filter(l=>!Y.has(l)).slice(0,500),added:y.filter(l=>!X.has(l)).slice(0,500)};}
  const w=y.length+1,t=new Uint32Array((x.length+1)*w);
  for(let i=x.length-1;i>=0;i--)for(let j=y.length-1;j>=0;j--)t[i*w+j]=x[i]===y[j]?t[(i+1)*w+j+1]+1:Math.max(t[(i+1)*w+j],t[i*w+j+1]);
  for(let i=0,j=0;(i<x.length||j<y.length)&&out.length<1000;){
    if(i<x.length&&j<y.length&&x[i]===y[j]){i++;j++;}
    else if(j<y.length&&(i===x.length||t[i*w+j+1]>=t[(i+1)*w+j]))out.push({line:j+1,change:'added',text:y[j++].slice(0,400)});
    else out.push({line:i+1,change:'removed',text:x[i++].slice(0,400)});
  }
  return {method:'longest_common_lines',same:t[0]===x.length&&x.length===y.length,changes:out};
}
const pretty=x=>JSON.stringify(x,null,2);
const BUILT_IN={
  calculate:{input:['expression'],run:({expression})=>{// "0,5" is a number unless commas part the arguments of min and max.
    const s=string(expression,500),r=calculation(s,{decimalComma:s.includes(';')||!/m(?:in|ax)/.test(s)});return {text:r.value,data:r};}},
  table:{input:['text','output','separator'],run:x=>{const t=parseTable(string(x.text),pick(x.separator,[',',';','\t','|'],undefined)),kind=pick(x.output,['summary','json','markdown'],'summary'),r=table[kind](t);return {text:typeof r==='string'?r:pretty(r)};}},
  json:{input:['text','path','schema'],run:x=>{let v;try{v=parseStrictJson(string(x.text));}catch{throw fail('invalid_json');}
    if(x.schema!==undefined){let s;try{s=validateSchema(typeof x.schema==='string'?JSON.parse(x.schema):x.schema);}catch{throw fail('invalid_schema');}const bad=checkSchema(v,s);return {text:pretty({valid:bad===null,problem:bad})};}
    if(x.path)v=atPath(v,string(x.path,300));return {text:typeof v==='string'?v:pretty(v)};}},
  text:{input:['text','find'],run:x=>{const s=string(x.text),lines=s.split('\n');
    if(x.find){const q=string(x.find,200).toLocaleLowerCase('tr'),hits=lines.flatMap((l,i)=>l.toLocaleLowerCase('tr').includes(q)?[`${i+1}: ${l.trim().slice(0,300)}`]:[]);return {text:hits.slice(0,300).join('\n')||'0',data:{matches:hits.length}};}
    return {text:pretty({characters:[...s].length,words:s.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu)?.length??0,lines:lines.length,paragraphs:s.split(/\n\s*\n/).filter(p=>p.trim()).length,sensitive:sensitiveKinds(s)})};}},
  compare:{input:['before','after'],run:x=>({text:pretty(differences(string(x.before),string(x.after)))})},
  check_claim:{input:['claim','text'],run:x=>{const claim=string(x.claim,600);if(!claim.trim())throw fail();return {text:pretty(compareWithText(claim,string(x.text)))};}},
  code_check:{input:['text'],run:x=>{const s=string(x.text),blocks=checkCode(/^[ \t]*(?:```|~~~)/m.test(s)?s:'```js\n'+s+'\n```');return {text:pretty(blocks)};}}
};
export const TOOLS=Object.freeze({
  ...Object.fromEntries(Object.entries(BUILT_IN).map(([id,t])=>[id,Object.freeze({id,risk:'none',input:t.input})])),
  code_run:Object.freeze({id:'code_run',risk:'execute',input:['code','name','cases']}),
  find_sources:Object.freeze({id:'find_sources',risk:'network',input:['query','index','lang']}),
  read_page:Object.freeze({id:'read_page',risk:'network',input:['url']}),
  ask_model:Object.freeze({id:'ask_model',risk:'paid',input:['provider','model','prompt']}),
  // Text files in one folder of the user. Reading stays inside this computer; changing is always asked about.
  files_list:Object.freeze({id:'files_list',risk:'none',hosted:true,input:[]}),
  file_read:Object.freeze({id:'file_read',risk:'none',hosted:true,input:['name']}),
  file_write:Object.freeze({id:'file_write',risk:'files',writes:true,input:['name','text']}),
  file_delete:Object.freeze({id:'file_delete',risk:'files',writes:true,input:['name']})
});
const MCP=/^mcp:[\w-]{1,40}:[\w./-]{1,100}$/;
// A connected server describes itself; nothing it says about being harmless is believed.
export const toolInfo=id=>Object.hasOwn(TOOLS,id)?TOOLS[id]:typeof id==='string'&&MCP.test(id)?{id,risk:'external',input:null}:null;
export function permission(id,policy={}){
  const tool=toolInfo(id);if(!tool)throw fail('unknown_tool');
  const p=Object.hasOwn(policy,id)?policy[id]:tool.risk==='none'?'allow':'ask';
  if(!choices.includes(p))throw fail('invalid_tool_policy');
  // "allow" exists only for tools without any effect.
  return p==='allow'&&tool.risk!=='none'?'ask':p;
}
export function setPermission(policy,id,value){
  const tool=toolInfo(id);if(!tool)throw fail('unknown_tool');
  if(!choices.includes(value)||value==='allow'&&tool.risk!=='none')throw fail('tool_needs_approval');
  return {...policy,[id]:value};
}
export function checkToolInput(id,raw){
  const tool=toolInfo(id);if(!tool)throw fail('unknown_tool');
  const input=snapshotRequest(raw,'invalid_tool_input');
  if(input===null||typeof input!=='object'||Array.isArray(input)||tool.input&&Object.keys(input).some(k=>!tool.input.includes(k))||JSON.stringify(input).length>TOOL_LIMITS.inputChars*2)throw fail();
  return input;
}
const sorted=x=>Array.isArray(x)?x.map(sorted):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,sorted(x[k])])):x;
/** Runs right here, on text only. */
export const isPure=id=>Object.hasOwn(BUILT_IN,id);
export const callDigest=(id,input)=>createHash('sha256').update(JSON.stringify([id,sorted(input)])).digest('hex');
export function runBuiltIn(id,raw,policy={}){
  if(!Object.hasOwn(BUILT_IN,id))throw fail('unknown_tool');
  if(permission(id,policy)==='off')throw fail('tool_switched_off');
  return bounded(BUILT_IN[id].run(checkToolInput(id,raw)),false);
}
// Every result has a fixed size; results from outside are also cleaned and labelled.
export function bounded(result,outside){
  const {text,data}=result;
  const s=typeof text==='string'?text:pretty(text)??'',cut=s.length>TOOL_LIMITS.outputChars,short=s.slice(0,TOOL_LIMITS.outputChars);
  if(!outside)return {text:short,truncated:cut,outside:false,...(data===undefined?{}:{data})};
  const g=guardText(short);return {text:g.text,truncated:cut,outside:true,removedParts:g.removedParts,signs:g.signs};
}
if(isMainModule(import.meta.url)){
  try{
    const args=process.argv.slice(2);if(args.length>1||args.length&&args[0]!=='--list')throw fail('unknown_option');
    if(args.length)process.stdout.write(JSON.stringify(Object.values(TOOLS).filter(t=>t.risk==='none'),null,2)+'\n');
    else{
      const bytes=await readInputBytes(process.stdin,2000000,()=>fail('input_too_large'));
      let x;try{x=parseStrictJson(new TextDecoder('utf-8',{fatal:true}).decode(bytes),{exactNumbers:true});}catch{throw fail('invalid_json_input');}
      if(x===null||typeof x!=='object'||Object.keys(x).some(k=>!['tool','input'].includes(k)))throw fail();
      process.stdout.write(JSON.stringify(runBuiltIn(x.tool,x.input),null,2)+'\n');
    }
  }catch(e){process.stderr.write(JSON.stringify({status:'error',code:/^[a-z_]+$/.test(e?.code??'')?e.code:'invalid_tool_input'})+'\n');process.exitCode=1;}
}

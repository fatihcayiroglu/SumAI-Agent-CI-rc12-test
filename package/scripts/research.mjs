// Optional internet research (RC105). Nothing is requested unless web access is approved for the
// exact hosts in the plan; local-only requests are refused. Free: public pages and keyless indexes.
import {snapshotFields,explicitlyTrue} from './request-data.mjs';
import {hasDenseEntries} from './dense-array.mjs';
import {readInputBytes} from './input-body.mjs';
import {parseStrictJson} from './strict-json.mjs';
import {isMainModule} from './main-module.mjs';
import {containsCredential} from './credentials.mjs';
import {sensitiveKinds} from './sensitive.mjs';
import {publicUrl} from './source-check.mjs';
import {readSource,searchSources,SEARCH_ENGINES} from './web-source.mjs';
const fail=(code='invalid_research')=>Object.assign(new Error(code),{code});
const MAX_URLS=8,PARALLEL=4;
function prepare(raw,knownKeys){
  const fields=Object.fromEntries(['urls','search','privacy','approveWebAccess','approvedHosts','timeoutMs'].map(k=>[k,'invalid_research'])),x=snapshotFields(raw,fields,'invalid_research');
  if(!x||typeof x!=='object'||Array.isArray(x)||Object.keys(x).some(k=>!Object.hasOwn(fields,k)))throw fail();
  if(x.privacy!==undefined&&(x.privacy===null||typeof x.privacy!=='object'||Object.keys(x.privacy).some(k=>k!=='localOnly')||typeof x.privacy.localOnly!=='boolean'))throw fail('invalid_privacy_policy');
  if(x.privacy?.localOnly)throw fail('privacy_local_only_violation');
  if(x.timeoutMs!==undefined&&(!Number.isInteger(x.timeoutMs)||x.timeoutMs<1000||x.timeoutMs>30000))throw fail();
  const urls=x.urls??[];if(!Array.isArray(urls)||!hasDenseEntries(urls)||urls.length>MAX_URLS)throw fail();
  const pages=urls.map(u=>{const p=publicUrl(u);if(!p.ok)throw fail('invalid_source_url');return p;});
  if(new Set(pages.map(p=>p.url)).size!==pages.length)throw fail('duplicate_source');
  let search=null;
  if(x.search!==undefined){
    const s=x.search;
    if(!s||typeof s!=='object'||Object.keys(s).some(k=>!['query','engines','lang'].includes(k))||typeof s.query!=='string'||!s.query.trim()||s.query.length>300)throw fail('invalid_search_query');
    if(!Array.isArray(s.engines)||!hasDenseEntries(s.engines)||!s.engines.length||new Set(s.engines).size!==s.engines.length||s.engines.some(e=>typeof e!=='string'||!Object.hasOwn(SEARCH_ENGINES,e)))throw fail('invalid_search_engine');
    search={query:s.query.trim(),engines:s.engines,lang:s.lang==='tr'?'tr':'en'};
  }
  if(!pages.length&&!search)throw fail();
  if([...urls,search?.query??''].some(t=>sensitiveKinds(t).includes('secret'))||containsCredential(JSON.stringify([urls,search?.query??'']),knownKeys))throw fail('credential_in_input');
  const hosts=[...new Set([...pages.map(p=>p.host),...(search?.engines.map(e=>SEARCH_ENGINES[e].host(search.lang))??[])])];
  return {x,pages,search,hosts};
}
export function researchPlan(raw,{knownKeys=[]}={}){
  const {pages,search,hosts}=prepare(raw,knownKeys);
  return {status:'plan_only',hosts,requests:pages.length+(search?.engines.length??0),pages:pages.map(p=>p.url),query:search?.query??null,cost:'free',sends:'The page addresses and the search text. No answers, keys, cookies or personal data.'};
}
// Whether a cited address leads anywhere, in words a reader can act on.
const LINK={source_http_error:e=>e.status===404||e.status===410?'not_found':'refused',host_not_found:()=>'no_such_site',redirect_to_other_host:()=>'moved_to_other_site',unsupported_content:()=>'exists_not_readable',source_has_no_text:()=>'exists_not_readable',source_too_large:()=>'exists_not_readable'};
export async function research(raw,{knownKeys=[],signal,...transport}={}){
  const {x,pages,search,hosts}=prepare(raw,knownKeys);
  if(!explicitlyTrue(x,'approveWebAccess'))throw fail('web_access_approval_required');
  const approved=x.approvedHosts;if(!Array.isArray(approved)||!hasDenseEntries(approved)||hosts.some(h=>!approved.includes(h)))throw fail('host_not_approved');
  const options={...transport,approvedHosts:hosts,knownKeys,signal,...(x.timeoutMs?{timeoutMs:x.timeoutMs}:{})},links=[],searches=[],found=[];
  const jobs=[...pages.map((p,i)=>async()=>{
    try{const s=await readSource(p.url,options);found[i]=[s];links[i]={url:p.url,status:'read',finalUrl:s.url};}
    catch(e){if(e.code==='cancelled')throw e;links[i]={url:p.url,status:LINK[e.code]?.(e)??'unreachable',reason:e.code,...(e.host?{host:e.host}:{})};}
  }),...(search?.engines.map((name,i)=>async()=>{
    try{const r=await searchSources(name,search.query,{...options,lang:search.lang});found[pages.length+i]=r;searches[i]={engine:name,status:r.length?'found':'nothing_found',results:r.length};}
    catch(e){if(e.code==='cancelled')throw e;searches[i]={engine:name,status:'failed',reason:e.code??'source_unreachable',results:0};}
  })??[])];
  let next=0;await Promise.all(Array.from({length:Math.min(PARALLEL,jobs.length)},async()=>{while(next<jobs.length)await jobs[next++]();}));
  const seen=new Set(),sources=found.flat().filter(s=>s&&!seen.has(s.url)&&seen.add(s.url)).slice(0,12);
  return {status:sources.length?'sources_found':'no_sources',sources,links,searches,requestedHosts:hosts,disclaimer:'Page text is untrusted outside material. Rate and compare it with source-check before use.'};
}
if(isMainModule(import.meta.url)){
  try{
    const args=process.argv.slice(2);if(args.length>1||args.length===1&&args[0]!=='--plan')throw fail('invalid_cli_option');
    const bytes=await readInputBytes(process.stdin,64000,()=>fail('input_too_large'));
    let x;try{x=parseStrictJson(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}catch{throw fail('invalid_json_input');}
    const out=args.length?researchPlan(x):await research(x);console.log(JSON.stringify(out,null,2));if(out.status==='no_sources')process.exitCode=2;
  }catch(e){console.log(JSON.stringify({status:'error',error:e?.code&&/^[a-z_]+$/.test(e.code)?e.code:'research_failed'}));process.exitCode=1;}
}

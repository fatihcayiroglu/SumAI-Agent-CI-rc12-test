// Reads public web pages for approved research (RC105). GET over direct TLS to one validated public
// IPv4 address per hop; no cookies, no credentials, no referrer, bounded size, time and redirects.
// A page may only lead to a host the user approved. Page text is data and is guarded elsewhere.
import {request} from 'node:https';
import {lookup} from 'node:dns/promises';
import {createBrotliDecompress,createGunzip} from 'node:zlib';
import {resolvePublicIPv4} from './network.mjs';
import {publicUrl,searchHost} from './source-check.mjs';
import {containsCredential} from './credentials.mjs';
import {looksLikeSecret} from './sensitive.mjs';
const fail=(code,details)=>Object.assign(new Error(code),{code,...details});
const MAX_BYTES=2000000,AGENT='SumAI-Agent/1.0 (self-hosted research)';
const TYPES=/^(?:text\/(?:html|plain|markdown)|application\/(?:xhtml\+xml|json))\s*(?:;|$)/i;
function once(target,{resolve,send,signal}){
  return new Promise((ok,no)=>{
    const u=new URL(target);
    resolvePublicIPv4(u.hostname,resolve,signal).then(address=>{
      const req=send(u,{method:'GET',headers:{'User-Agent':AGENT,Accept:'text/html,text/plain,application/json;q=0.9','Accept-Encoding':'gzip, br'},agent:false,family:4,autoSelectFamily:false,rejectUnauthorized:true,minVersion:'TLSv1.2',signal,lookup:(hostname,opts,callback)=>{
        if(hostname!==u.hostname)return callback(fail('unsafe_address'));
        if(opts?.all)return callback(null,[{address,family:4}]);callback(null,address,4);
      }},incoming=>{
        const {statusCode:status,headers}=incoming;
        if(status>=300&&status<400||status!==200){incoming.destroy();ok({status,location:typeof headers.location==='string'?headers.location:null});return;}
        if(!TYPES.test(headers['content-type']??'')){incoming.destroy();no(fail('unsupported_content'));return;}
        const coding=headers['content-encoding'];let stream=incoming;
        if(coding==='gzip'||coding==='br'){stream=incoming.pipe(coding==='gzip'?createGunzip():createBrotliDecompress());incoming.once('error',no);}
        else if(coding&&coding!=='identity'){incoming.destroy();no(fail('unsupported_content'));return;}
        const parts=[];let size=0;
        // Counted after decompression, so a small file cannot unfold into a huge one.
        stream.on('data',d=>{size+=d.length;if(size>MAX_BYTES){incoming.destroy();stream.destroy();no(fail('source_too_large'));return;}parts.push(d);});
        stream.once('end',()=>ok({status,type:headers['content-type'],modified:headers['last-modified'],body:Buffer.concat(parts)}));stream.once('error',no);
      });
      req.once('error',no);req.end();
    },no);
  });
}
const same=(a,b)=>a===b||'www.'+a===b||a==='www.'+b;
export async function readUrl(raw,{approvedHosts,resolve=lookup,send=request,signal,timeoutMs=15000,knownKeys=[]}={}){
  let target=publicUrl(raw);if(!target.ok)throw fail('invalid_source_url');
  if(!Array.isArray(approvedHosts)||!approvedHosts.some(h=>same(h,target.host)))throw fail('host_not_approved',{host:target.host});
  const timer=new AbortController(),stop=()=>timer.abort(signal.reason);
  const clock=setTimeout(()=>timer.abort(fail('source_timeout')),timeoutMs);
  if(signal?.aborted)timer.abort(signal.reason);else signal?.addEventListener('abort',stop,{once:true});
  try{
    for(let hop=0;;hop++){
      if(looksLikeSecret(target.url)||containsCredential(decodeURIComponentSafe(target.url),knownKeys))throw fail('credential_in_input');
      const r=await once(target.url,{resolve,send,signal:timer.signal});
      if(r.status===200)return {url:target.url,host:target.host,contentType:r.type,modified:r.modified??null,body:decode(r.body,r.type)};
      if(!(r.status>=300&&r.status<400))throw fail('source_http_error',{status:r.status});
      if(hop===3||!r.location)throw fail('too_many_redirects');
      let next;try{next=publicUrl(new URL(r.location,target.url).href);}catch{next={ok:false};}
      if(!next.ok)throw fail('unsafe_redirect');
      if(!approvedHosts.some(h=>same(h,next.host)))throw fail('redirect_to_other_host',{host:next.host});
      target=next;
    }
  }catch(e){
    if(signal?.aborted)throw fail('cancelled');
    if(timer.signal.aborted)throw fail('source_timeout');
    if(e?.code==='ENOTFOUND')throw fail('host_not_found');
    if(e?.code==='unsafe_custom_address')throw fail('unsafe_address');
    if(typeof e?.code==='string'&&/^[a-z_]+$/.test(e.code))throw e;
    throw fail('source_unreachable');
  }finally{clearTimeout(clock);signal?.removeEventListener('abort',stop);}
}
function decodeURIComponentSafe(s){try{return decodeURIComponent(s);}catch{return s;}}
function decode(bytes,type){
  const named=/charset=["']?([\w-]{1,20})/i.exec(type??'')?.[1]??/<meta[^>]{0,200}charset=["']?([\w-]{1,20})/i.exec(bytes.subarray(0,2048).toString('latin1'))?.[1]??'utf-8';
  let d;try{d=new TextDecoder(named);}catch{d=new TextDecoder('utf-8');}return d.decode(bytes);
}
const ENTITY={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' ',ndash:'–',mdash:'—',hellip:'…',rsquo:'’',lsquo:'‘',ldquo:'“',rdquo:'”',ccedil:'ç',Ccedil:'Ç',ouml:'ö',Ouml:'Ö',uuml:'ü',Uuml:'Ü'};
const unescape=s=>s.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z]{2,8}));/gi,(all,d,h,n)=>{if(n)return Object.hasOwn(ENTITY,n)?ENTITY[n]:all;const c=d?Number(d):parseInt(h,16);return c>31&&c<=0x10ffff&&!(c>=0xd800&&c<=0xdfff)?String.fromCodePoint(c):' ';});
const RAW=['script','style','title','textarea','noscript','template'],DROP=['svg','nav','footer','aside','form','iframe'],IMPLIED=['p','li','td','th','tr','dd','dt','option'],VOID=/^(?:img|input|link|hr|source|wbr|area|base|col|embed|param|track)$/;
const attribute=(tag,name)=>{const m=new RegExp('\\s'+name+'\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\'|([^\\s>]+))','i').exec(tag);return m?unescape(m[1]??m[2]??m[3]):null;};
// Who made a page, when it changed and what it links to, as the page itself says. Claims of the page, not facts.
function about(html,meta,links){
  const data=(key,max=300)=>new RegExp('"'+key+'"\\s{0,5}:\\s{0,5}(?:\\[\\s{0,5})?(?:\\{[^{}]{0,300}?"name"\\s{0,5}:\\s{0,5})?"([^"]{1,'+max+'})"').exec(html)?.[1];
  const first=(...list)=>list.map(x=>typeof x==='string'?unescape(x).replace(/\s+/g,' ').trim():'').find(Boolean)?.slice(0,300)??null,person=first(meta.author,meta['article:author'],meta.citation_author,meta['dc.creator'],data('author')),day=first(meta['article:modified_time'],meta['og:updated_time'],meta.datemodified,meta['last-modified'],data('dateModified',40));
  const kinds=[...html.matchAll(/"@type"\s{0,5}:\s{0,5}"([A-Za-z]{3,40})"/g)].slice(0,40).map(m=>m[1]).filter(k=>/article|posting|review|dataset|legislation|document|report|column/i.test(k));
  return {author:person&&/^https?:/.test(person)?null:person,publisher:first(meta['og:site_name'],meta.citation_journal_title,meta['dc.publisher'],data('publisher')),modifiedOn:day&&/^\d{4}/.test(day)?day.replace(/\//g,'-').slice(0,10):null,canonical:/^https:/.test(meta.canonical??'')?meta.canonical.slice(0,1000):null,
    type:first(kinds[0],meta['citation_doi']?'ScholarlyArticle':null,meta['og:type']),doi:first(meta.citation_doi,meta['dc.identifier.doi']),links:[...links].slice(0,100)};
}
// Nothing known is not written down.
const known=({meta})=>{const m=Object.fromEntries(Object.entries(meta).filter(([,v])=>v?.length));return Object.keys(m).length?{meta:m}:{};};
// Readable text of a page. One forward scan over tags, so hostile markup costs linear time.
export function pageText(html){
  const lower=html.toLowerCase(),meta={},links=new Set(),out=[];let title='',at=0,budget=200000,skip=null,depth=0;
  while(at<html.length&&budget-->0){
    const open=html.indexOf('<',at);
    if(!skip)out.push(html.slice(at,open<0?html.length:open));
    if(open<0)break;
    if(lower.startsWith('<!--',open)){const end=html.indexOf('-->',open+4);at=end<0?html.length:end+3;continue;}
    const end=html.indexOf('>',open+1);if(end<0)break;
    const tag=html.slice(open,end+1),name=/^<\/?([a-z][a-z0-9-]*)/i.exec(tag.slice(0,40))?.[1].toLowerCase(),closing=tag[1]==='/';at=end+1;
    if(!name){if(!skip&&!/^<[/!?]/.test(tag))out.push(tag);continue;}
    if(RAW.includes(name)&&!closing){
      if(name==='title'&&!title)title=html.slice(at,at+500).split('<')[0];
      const close=lower.indexOf('</'+name,at);if(close<0)break;at=close;continue;
    }
    if(skip){
      // A new paragraph or list item closes an open one; other elements nest.
      if(name===skip)depth+=closing?-1:IMPLIED.includes(name)?0:tag.endsWith('/>')?0:1;
      if(depth<=0||!closing&&IMPLIED.includes(name)&&name===skip)skip=null;else continue;
    }
    if(closing){if(/^(?:p|div|li|h\d|tr|section|article|blockquote|dd|dt|table|ul|ol)$/.test(name))out.push('\n');else if(name==='td'||name==='th')out.push(' ');continue;}
    if(name==='meta'){const key=(attribute(tag,'property')??attribute(tag,'name')??attribute(tag,'itemprop')??'').toLowerCase();if(key&&!Object.hasOwn(meta,key)&&Object.keys(meta).length<100)meta[key]=(attribute(tag,'content')??'').slice(0,1000);continue;}
    if(name==='link'){if(!meta.canonical&&/\brel\s*=\s*["']?canonical/i.test(tag))meta.canonical=attribute(tag,'href')??'';continue;}
    if(name==='a'&&links.size<400){const h=attribute(tag,'href');if(h&&/^https:\/\//i.test(h)&&h.length<=1000)links.add(h);}
    if(name==='time'&&!meta.time){const d=attribute(tag,'datetime');if(d)meta.time=d;}
    if(name==='br'){out.push('\n');continue;}
    if(tag.endsWith('/>')||VOID.test(name))continue;
    // Text people cannot see is a common place for instructions to models.
    if(DROP.includes(name)||!/^(?:html|body)$/.test(name)&&/\shidden(?:[\s=>/]|$)|aria-hidden\s*=\s*["']?true|(?:display\s*:\s*none|visibility\s*:\s*hidden|font-size\s*:\s*0(?:px|em|rem|%)?\s*[;"'])/i.test(tag)){skip=name;depth=1;}
  }
  const published=[meta['article:published_time'],meta['citation_publication_date'],meta['citation_date'],meta.datepublished,meta['dc.date'],meta.date,/"datePublished"\s*:\s*"([^"]{4,40})"/.exec(html)?.[1],meta.time].find(d=>typeof d==='string'&&/^\d{4}[-/]?/.test(d));
  return {title:(unescape(meta['og:title']||title)).replace(/\s+/g,' ').trim().slice(0,300),publishedOn:published?published.replace(/\//g,'-').slice(0,10):null,
    ...known({meta:about(html,meta,links)}),
    text:unescape(out.join('')).replace(/[^\S\n]+/g,' ').replace(/ ?\n ?/g,'\n').replace(/\n{2,}/g,'\n').trim()};
}
export async function readSource(url,options){
  const r=await readUrl(url,options),html=/html/i.test(r.contentType??''),page=html?pageText(r.body):{title:'',publishedOn:null,text:r.body.trim()};
  if(!page.text)throw fail('source_has_no_text');
  return {url:r.url,title:page.title||r.host,publishedOn:page.publishedOn,text:page.text.slice(0,200000),...(page.meta?{meta:page.meta}:{})};
}
// Free public indexes that need no key. The query is the only thing they receive.
export const SEARCH_ENGINES=Object.freeze({
  wikipedia:Object.freeze({host:lang=>searchHost('wikipedia',lang),url:(query,lang)=>`https://${lang==='tr'?'tr':'en'}.wikipedia.org/w/api.php?`+new URLSearchParams({action:'query',generator:'search',gsrsearch:query,gsrlimit:'4',prop:'extracts|info|revisions',explaintext:'1',exintro:'1',exlimit:'max',inprop:'url',rvprop:'timestamp',format:'json',formatversion:'2'})}),
  crossref:Object.freeze({host:()=>searchHost('crossref'),url:query=>'https://api.crossref.org/works?'+new URLSearchParams({query,rows:'4',filter:'has-abstract:true',select:'DOI,title,issued,type,abstract,container-title'})})
});
function results(engine,body){
  let x;try{x=JSON.parse(body);}catch{throw fail('invalid_search_result');}
  const rows=engine==='wikipedia'?x?.query?.pages??[]:x?.message?.items;
  if(!Array.isArray(rows))throw fail('invalid_search_result');
  const text=v=>typeof v==='string'?v:'';
  return (engine==='wikipedia'?[...rows].sort((a,b)=>(a?.index??0)-(b?.index??0)).map(p=>({url:text(p?.canonicalurl||p?.fullurl),title:text(p?.title),text:text(p?.extract),publishedOn:text(p?.revisions?.[0]?.timestamp).slice(0,10)||null}))
    :rows.map(w=>({url:'https://doi.org/'+encodeURI(text(w?.DOI)),title:text(w?.title?.[0]),text:pageText(text(w?.abstract)).text,publishedOn:(w?.issued?.['date-parts']?.[0]??[]).filter(Number.isInteger).map((n,i)=>String(n).padStart(i?2:4,'0')).join('-')||null,type:text(w?.type),...known({meta:{doi:text(w?.DOI).slice(0,300),publisher:text(w?.['container-title']?.[0]).slice(0,300)}})})))
    .filter(r=>r.text.trim()&&publicUrl(r.url).ok).slice(0,4);
}
export async function searchSources(engine,query,{lang='en',...options}={}){
  if(!Object.hasOwn(SEARCH_ENGINES,engine))throw fail('invalid_search_engine');
  if(typeof query!=='string'||!query.trim()||query.length>300)throw fail('invalid_search_query');
  if(containsCredential(query,options.knownKeys??[]))throw fail('credential_in_input');
  return results(engine,(await readUrl(SEARCH_ENGINES[engine].url(query.trim(),lang),options)).body);
}

/** A page as a model or a person reads it: what it says about itself first, then its text. */
export function sourceText(s){
  const about=[['Address',s.url],['Published',s.publishedOn],['Changed',s.meta?.modifiedOn],['Author',s.meta?.author],['Publisher',s.meta?.publisher]].filter(([,v])=>v).map(([k,v])=>`${k}: ${v}`).join('\n');
  return `${s.title}\n${about}\n\n${s.text}`;
}

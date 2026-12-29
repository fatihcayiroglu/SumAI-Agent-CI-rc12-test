// Client for tool servers that speak the Model Context Protocol (RC109, complete since RC112): the
// current HTTP form, the older one with a separate event stream, and programs on this computer in
// an isolation (mcp-stdio.mjs). Servers are not trusted: one validated public address over direct
// TLS (or, when the operator allows it, this machine), no redirects, fixed size and time, and no
// model, file list or question to the person on a server's request.
import {createHash} from 'node:crypto';
import {basename} from 'node:path';
import {request as secureRequest} from 'node:https';
import {request as localRequest} from 'node:http';
import {lookup} from 'node:dns/promises';
import {resolvePublicIPv4} from './network.mjs';
import {StringDecoder} from 'node:string_decoder';
import {Readable} from 'node:stream';
import {startProgram} from './mcp-stdio.mjs';
import {publicUrl} from './source-check.mjs';
import {bounded} from './tools.mjs';
import {toolSchema} from './tool-protocol.mjs';
import {injectionSigns} from './injection-guard.mjs';
import {containsCredential} from './credentials.mjs';
import {sensitiveKinds,looksLikeSecret} from './sensitive.mjs';

const fail=(code,extra={})=>Object.assign(new Error(code),{code,...extra});
export const MCP_VERSIONS=Object.freeze(['2025-11-25','2025-06-18','2025-03-26','2024-11-05']);
const MAX_BYTES=2000000,MAX_TOOLS=64,MAX_ITEMS=100,TOOL=/^[\w./-]{1,100}$/;
const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
export function mcpEndpoint(raw,{allowLocal=false}={}){
  if(typeof raw!=='string'||raw.length>500)throw fail('invalid_mcp_url');
  const local=/^http:\/\/(?:127\.0\.0\.1|localhost)(?::(\d{1,5}))?(\/[\w./-]*)?$/.exec(raw);
  if(local){
    if(!allowLocal)throw fail('local_mcp_not_allowed');
    const port=Number(local[1]??80);if(port<1||port>65535)throw fail('invalid_mcp_url');
    return {url:`http://127.0.0.1:${port}${local[2]??'/'}`,host:'127.0.0.1:'+port,local:true};
  }
  const p=publicUrl(raw);if(!p.ok||new URL(p.url).search||looksLikeSecret(p.url))throw fail('invalid_mcp_url');
  return {url:p.url,host:p.host,local:false};
}
const JSONRPC='2.0',plainEvents=x=>/^text\/event-stream/i.test(x??''),isAnswer=(m,id)=>object(m)&&m.id===id&&('result' in m||'error' in m);
/** One HTTP exchange with the checked address. Resolves as soon as the headers are there. */
async function open(endpoint,{method='POST',url=endpoint.url,headers={},body,signal,resolve,sendPublic,sendLocal}){
  const u=new URL(url),address=endpoint.local?'127.0.0.1':await resolvePublicIPv4(u.hostname,resolve,signal);
  return new Promise((ok,no)=>{
    const options={method,headers:{...(body===undefined?{}:{'Content-Type':'application/json'}),Accept:method==='GET'?'text/event-stream':'application/json, text/event-stream','Accept-Encoding':'identity',...headers},agent:false,family:4,autoSelectFamily:false,signal,
      ...(endpoint.local?{}:{rejectUnauthorized:true,minVersion:'TLSv1.2'}),
      lookup:(hostname,opts,callback)=>{if(hostname!==u.hostname)return callback(fail('unsafe_address'));if(opts?.all)return callback(null,[{address,family:4}]);callback(null,address,4);}};
    const req=(endpoint.local?sendLocal:sendPublic)(u,options,incoming=>{
      incoming.on('error',()=>{});
      if((incoming.headers['content-encoding']??'identity')!=='identity'){incoming.destroy();return no(fail('mcp_bad_response'));}
      ok({status:incoming.statusCode,headers:incoming.headers,incoming,events:plainEvents(incoming.headers['content-type'])});
    });
    req.once('error',no);req.end(body);
  });
}
async function whole(r){
  const parts=[];let size=0;
  try{for await(const d of r.incoming){size+=d.length;if(size>MAX_BYTES)throw fail('mcp_response_too_large');parts.push(d);}}finally{r.incoming.destroy();}
  return parse(Buffer.concat(parts).toString('utf8'));
}
/** Server-sent events, one by one; only complete events count. */
async function* events(incoming){
  const decoder=new StringDecoder('utf8');let rest='',size=0,data=[],type='',id,retry;
  for await(const d of incoming){
    size+=d.length;if(size>MAX_BYTES)throw fail('mcp_response_too_large');
    rest+=decoder.write(d);const lines=rest.split(/\r\n|\n|\r(?!$)/);rest=lines.pop();
    for(const line of lines){
      if(line===''){if(data.length||id!==undefined||retry!==undefined)yield {type:type||'message',data:data.join('\n'),id,retry};data=[];type='';id=undefined;retry=undefined;continue;}
      const at=line.indexOf(':'),name=at<0?line:line.slice(0,at),value=at<0?'':line.slice(at+1).replace(/^ /,'');
      if(name==='data')data.push(value);else if(name==='event')type=value;else if(name==='id'&&value.length<=500&&!/[^\x20-\x7e]/.test(value))id=value;else if(name==='retry'&&/^\d{1,6}$/.test(value))retry=Number(value);
    }
  }
}
const parse=text=>{try{return JSON.parse(text);}catch{return null;}};
const messagesIn=data=>{const m=parse(data);return Array.isArray(m)?m:m===null?[]:[m];};
const pause=(ms,signal)=>new Promise((ok,no)=>{const t=setTimeout(ok,ms);signal.addEventListener('abort',()=>{clearTimeout(t);no(fail('cancelled'));},{once:true});});
/** Streamable HTTP: one request per message; a broken event stream is taken up again where it ended. */
function streamable(endpoint,io,token){
  let session=null,version=null;
  const head=()=>({...(token?{Authorization:'Bearer '+token}:{}),...(session?{'Mcp-Session-Id':session}:{}),...(version?{'MCP-Protocol-Version':version}:{})});
  const refuse=status=>{if(status===401||status===403)throw fail('mcp_needs_access');if(status===404&&session)throw fail('mcp_session_lost');throw fail('mcp_http_error',{status});};
  return {kind:'http',
    async request(message,other){
      let r=await open(endpoint,{...io,body:JSON.stringify(message),headers:head()}),last,wait=500;
      if(r.status!==200){r.incoming.destroy();refuse(r.status);}
      const given=r.headers['mcp-session-id'];if(message.method==='initialize'&&typeof given==='string'&&/^[\x21-\x7e]{1,200}$/.test(given))session=given;
      if(!r.events){const m=await whole(r),mine=(Array.isArray(m)?m:[m]).find(x=>isAnswer(x,message.id));if(!mine)throw fail('mcp_bad_response');return mine;}
      for(let tries=0;;tries++){
        try{for await(const e of events(r.incoming)){
          if(e.id!==undefined)last=e.id;if(e.retry!==undefined)wait=Math.min(e.retry,5000);
          for(const m of messagesIn(e.data))if(isAnswer(m,message.id))return m;else await other(m);
        }}catch(e){if(io.signal.aborted||e?.code==='mcp_response_too_large')throw e;}finally{r.incoming.destroy();}
        // Without an event number nobody can tell what was missed. The request itself is never sent twice.
        if(last===undefined||tries===5)throw fail('mcp_connection_lost');
        await pause(wait,io.signal);
        try{r=await open(endpoint,{...io,method:'GET',headers:{...head(),'Last-Event-ID':last}});}catch(e){if(io.signal.aborted)throw e;r={incoming:Readable.from([]),status:200,events:true};continue;}
        if(r.status!==200||!r.events){r.incoming.destroy();if(r.status===405)throw fail('mcp_connection_lost');refuse(r.status);}
      }
    },
    async notify(message,signal=io.signal){const r=await open(endpoint,{...io,signal,body:JSON.stringify(message),headers:head()});r.incoming.destroy();if(r.status>=400)refuse(r.status);},
    agreed(v){version=v;},
    async close(){if(session)await open(endpoint,{...io,signal:AbortSignal.timeout(2000),method:'DELETE',headers:head()}).then(r=>r.incoming.destroy(),()=>{});}
  };
}
/** HTTP with server-sent events, as servers spoke it before 2025: answers come on one long stream. */
async function legacy(endpoint,io,token){
  const auth=token?{Authorization:'Bearer '+token}:{},r=await open(endpoint,{...io,method:'GET',headers:auth});
  if(r.status!==200||!r.events){r.incoming.destroy();if(r.status===401||r.status===403)throw fail('mcp_needs_access');throw fail('mcp_http_error',{status:r.status});}
  const waiting=new Map();let where,known,lost;const place=new Promise((ok,no)=>{known=ok;lost=no;});place.catch(()=>{});let onOther=async()=>{};
  const over=e=>{lost(e);for(const w of waiting.values())w.no(e);waiting.clear();};
  (async()=>{
    for await(const e of events(r.incoming)){
      if(e.type==='endpoint'&&!where){let u;try{u=new URL(e.data,endpoint.url);}catch{throw fail('mcp_bad_response');}if(u.origin!==new URL(endpoint.url).origin||u.username||u.password||u.href.length>1000)throw fail('unsafe_address');known(where=u.href);continue;}
      if(e.type!=='message')continue;
      for(const m of messagesIn(e.data)){const w=object(m)&&('result' in m||'error' in m)?waiting.get(m.id):null;if(w){waiting.delete(m.id);w.ok(m);}else await onOther(m);}
    }
    throw fail('mcp_connection_lost');
  })().catch(e=>over(e?.code&&/^[a-z_]+$/.test(e.code)?e:fail('mcp_connection_lost')));
  await place;
  const post=async(message,signal=io.signal)=>{const a=await open(endpoint,{...io,signal,url:where,body:JSON.stringify(message),headers:auth});a.incoming.destroy();if(a.status===401||a.status===403)throw fail('mcp_needs_access');if(a.status>=300)throw fail('mcp_http_error',{status:a.status});};
  return {kind:'sse',
    async request(message,other){onOther=other;const answer=new Promise((ok,no)=>waiting.set(message.id,{ok,no}));answer.catch(()=>{});await post(message);return answer;},
    notify:post,agreed(){},async close(){r.incoming.destroy();}};
}
/** A program on this computer, started for this one conversation and ended after it. */
async function local(spec,options,signal){
  const waiting=new Map();let ended=null,onOther=async()=>{};
  const over=code=>{ended??=code;for(const w of waiting.values())w.no(fail(ended));waiting.clear();};
  const p=await startProgram(spec,{...options,onEnd:over,onMessage(m){const w=object(m)&&('result' in m||'error' in m)?waiting.get(m.id):null;if(w){waiting.delete(m.id);w.ok(m);}else onOther(m).catch(()=>{});}});
  const stop=()=>over('cancelled');if(signal.aborted)stop();else signal.addEventListener('abort',stop,{once:true});
  return {kind:'stdio',isolation:p.kind,level:p.level,said:p.said,
    async request(message,other){onOther=other;if(ended)throw fail(ended);const answer=new Promise((ok,no)=>waiting.set(message.id,{ok,no}));p.send(message);return answer;},
    async notify(message){p.send(message);},agreed(){},async close(){signal.removeEventListener('abort',stop);await p.close();}};
}
/** One short session: handshake, the given work, end. `server` is an address or {program,args,folders}. */
async function session(server,work,{token=null,allowLocal=false,allowPrograms=false,program={},transport='auto',signal,timeoutMs=60000,resolve=lookup,sendPublic=secureRequest,sendLocal=localRequest}={}){
  const runs=object(server);if(runs&&!allowPrograms)throw fail('programs_not_allowed');
  const endpoint=runs?null:mcpEndpoint(server,{allowLocal}),timer=new AbortController(),stop=()=>timer.abort(),clock=setTimeout(stop,timeoutMs),io={signal:timer.signal,resolve,sendPublic,sendLocal};
  if(token!==null&&(typeof token!=='string'||!/^[\x21-\x7e]{1,4000}$/.test(token)))throw fail('invalid_mcp_token');
  if(signal?.aborted)stop();else signal?.addEventListener('abort',stop,{once:true});
  let id=0,line=null,open=null;
  // A server may ask things back. Only a sign of life is given: no files, no model, no questions to the person.
  const other=async m=>{if(object(m)&&typeof m.method==='string'&&m.id!==undefined&&m.id!==null)await line.notify({jsonrpc:JSONRPC,id:m.id,...(m.method==='ping'?{result:{}}:{error:{code:-32601,message:'Not supported'}})}).catch(()=>{});};
  const send=async(method,params)=>{
    const message={jsonrpc:JSONRPC,id:open=++id,method,...(params?{params}:{})},m=await line.request(message,other);open=null;
    if(m.jsonrpc!==JSONRPC)throw fail('mcp_bad_response');
    if(m.error)throw fail('mcp_error',{detail:String(m.error?.code??'')});
    if(!object(m.result))throw fail('mcp_bad_response');
    return m.result;
  };
  const greet=()=>send('initialize',{protocolVersion:MCP_VERSIONS[0],capabilities:{},clientInfo:{name:'sumai-agent',version:'1'}});
  try{
    let hello;
    if(runs){line=await local(server,program,timer.signal);hello=await greet();}
    else if(transport==='sse'){line=await legacy(endpoint,io,token);hello=await greet();}
    else{
      line=streamable(endpoint,io,token);
      try{hello=await greet();}catch(e){
        // The documented sign of an older server: the first message is refused and a stream is offered instead.
        if(transport==='http'||e?.code!=='mcp_http_error'||![400,404,405].includes(e.status))throw e;
        line=await legacy(endpoint,io,token).catch(()=>{throw e;});hello=await greet();
      }
    }
    if(!MCP_VERSIONS.includes(hello.protocolVersion))throw fail('mcp_version_unsupported');
    line.agreed(hello.protocolVersion);await line.notify({jsonrpc:JSONRPC,method:'notifications/initialized'});
    return await work(send,hello,line);
  }catch(e){
    if(open!==null&&line&&timer.signal.aborted&&id>1)await line.notify({jsonrpc:JSONRPC,method:'notifications/cancelled',params:{requestId:open}},AbortSignal.timeout(1000)).catch(()=>{});
    if(signal?.aborted)throw fail('cancelled');
    if(timer.signal.aborted)throw fail('mcp_timeout');
    if(e?.code==='unsafe_custom_address')throw fail('unsafe_address');
    if(e?.code==='ENOTFOUND')throw fail('host_not_found');
    if(typeof e?.code==='string'&&/^[a-z_]+$/.test(e.code)){if(line?.said&&e.code==='program_ended')e.detail=plain(line.said(),300);throw e;}
    throw fail('mcp_unreachable');
  }finally{clearTimeout(clock);signal?.removeEventListener('abort',stop);await line?.close().catch(()=>{});}
}
const plain=(x,max)=>typeof x==='string'?bounded({text:x.slice(0,max*2)},true).text.slice(0,max):'';
const digestOf=t=>createHash('sha256').update(JSON.stringify([t.name,t.description??null,t.inputSchema??null,t.annotations??null])).digest('hex');
async function pages(send,method,key,max){
  const out=[];let cursor;
  for(let page=0;page<10&&out.length<max;page++){
    const r=await send(method,cursor?{cursor}:undefined);
    if(!Array.isArray(r[key]))throw fail('mcp_bad_response');
    out.push(...r[key].filter(object).slice(0,max-out.length));
    cursor=typeof r.nextCursor==='string'&&r.nextCursor.length<500?r.nextCursor:null;if(!cursor)break;
  }
  return out;
}
const where=x=>typeof x==='string'&&x.length>0&&x.length<=1000&&!/[\0-\x20\x7f]/.test(x);
/** All a server offers: tools, resources and prompts. A tool's `digest` pins what the person saw; a later change needs a new look. */
export function listMcpTools(server,options){
  return session(server,async(send,hello,line)=>{
    const has=object(hello.capabilities)?hello.capabilities:{},tools=[],old=!Object.keys(has).length;
    // Servers that name nothing are asked for tools; what they do name is asked for as well.
    const get=async(name,method,key,max)=>{if(!has[name]&&!(old&&name==='tools'))return [];try{return await pages(send,method,key,max);}catch(e){if(e?.code==='mcp_error'&&name!=='tools')return [];throw e;}};
    for(const t of await get('tools','tools/list','tools',MAX_TOOLS)){
      if(typeof t.name!=='string'||!TOOL.test(t.name)||tools.some(x=>x.name===t.name)||JSON.stringify(t).length>50000)continue;
      const fields=object(t.inputSchema?.properties)?Object.entries(t.inputSchema.properties).slice(0,30).map(([name,s])=>({name:name.slice(0,60),type:typeof s?.type==='string'?s.type.slice(0,20):'any',required:Array.isArray(t.inputSchema.required)&&t.inputSchema.required.includes(name),description:plain(s?.description,200)})):[];
      // What a server says about its own harmlessness is shown as its claim and decides nothing.
      tools.push({name:t.name,schema:toolSchema(t.inputSchema??{type:'object'})?.model??null,description:plain(t.description,600),fields,digest:digestOf(t),suspicious:injectionSigns(JSON.stringify(t).slice(0,50000)),claims:{readOnly:t.annotations?.readOnlyHint===true,destructive:t.annotations?.destructiveHint!==false&&t.annotations?.readOnlyHint!==true}});
    }
    const about=x=>({name:plain(x.title??x.name,100)||plain(x.name,100),description:plain(x.description,300),mimeType:typeof x.mimeType==='string'&&/^[\w.+-]+\/[\w.+-]+$/.test(x.mimeType)?x.mimeType.slice(0,80):null});
    const resources=(await get('resources','resources/list','resources',MAX_ITEMS)).filter(x=>where(x.uri)).map(x=>({uri:x.uri,...about(x)}));
    const templates=(await get('resources','resources/templates/list','resourceTemplates',MAX_ITEMS)).filter(x=>where(x.uriTemplate)).map(x=>({uri:x.uriTemplate,...about(x)}));
    const prompts=(await get('prompts','prompts/list','prompts',MAX_ITEMS)).filter(x=>typeof x.name==='string'&&TOOL.test(x.name)).map(x=>({...about(x),name:x.name,args:(Array.isArray(x.arguments)?x.arguments:[]).filter(a=>object(a)&&typeof a.name==='string'&&TOOL.test(a.name)).slice(0,20).map(a=>({name:a.name,required:a.required===true,description:plain(a.description,200)}))}));
    return {name:plain(hello.serverInfo?.title??hello.serverInfo?.name,80)||(object(server)?basename(server.program):mcpEndpoint(server,{allowLocal:true}).host),version:plain(hello.serverInfo?.version,40),protocolVersion:hello.protocolVersion,transport:line.kind,isolation:line.isolation??null,level:line.level??null,tools,resources,templates,prompts};
  },options);
}
const textOf=parts=>{const list=Array.isArray(parts)?parts.filter(object):[],own=p=>p.type==='text'&&typeof p.text==='string'?p.text:p.type==='resource'&&typeof p.resource?.text==='string'?p.resource.text:null;return {text:list.map(own).filter(x=>x!==null).join('\n'),leftOut:list.filter(p=>own(p)===null).length};};
const clear=(value,knownKeys)=>{const sent=JSON.stringify(value);if(containsCredential(sent,knownKeys)||looksLikeSecret(sent))throw fail('credential_in_input');};
/** One resource as text. Pictures and other binary parts are counted, not shown. */
export function readMcpResource(server,uri,{knownKeys=[],...options}={}){
  if(!where(uri))throw fail('invalid_tool_input');
  clear(uri,knownKeys);
  return session(server,async send=>{
    const r=await send('resources/read',{uri}),parts=Array.isArray(r.contents)?r.contents.filter(object):[];
    return {...bounded({text:parts.filter(p=>typeof p.text==='string').map(p=>p.text).join('\n')},true),leftOut:parts.filter(p=>typeof p.text!=='string').length};
  },options);
}
/** A prompt text of a server, for the person to read and change before anything is sent to a model. */
export function getMcpPrompt(server,name,args={},{knownKeys=[],...options}={}){
  if(typeof name!=='string'||!TOOL.test(name)||!object(args)||Object.keys(args).length>20||Object.values(args).some(v=>typeof v!=='string'||v.length>20000))throw fail('invalid_tool_input');
  clear(args,knownKeys);
  return session(server,async send=>{
    const r=await send('prompts/get',{name,arguments:args}),got=(Array.isArray(r.messages)?r.messages.filter(object):[]).map(m=>textOf(Array.isArray(m.content)?m.content:[m.content]));
    return {...bounded({text:got.map(g=>g.text).filter(Boolean).join('\n\n')},true),leftOut:got.reduce((n,g)=>n+g.leftOut,0)};
  },options);
}
/** One approved call of one pinned tool. Never repeated by itself. */
export async function callMcpTool(server,{name,args,digest},{approved=false,knownKeys=[],...options}={}){
  if(approved!==true)throw fail('tool_needs_approval');
  if(typeof name!=='string'||!TOOL.test(name)||!object(args)||JSON.stringify(args).length>200000)throw fail('invalid_tool_input');
  clear(args,knownKeys);
  return session(server,async send=>{
    const tool=(await pages(send,'tools/list','tools',MAX_TOOLS*4)).find(t=>t.name===name);
    if(!tool)throw fail('mcp_tool_missing');
    if(digestOf(tool)!==digest)throw fail('mcp_tool_changed');
    const r=await send('tools/call',{name,arguments:args});
    const got=textOf(r.content),text=got.text||(object(r.structuredContent)?JSON.stringify(r.structuredContent,null,2):'');
    if(r.isError===true)throw fail('mcp_tool_failed',{detail:plain(text,300)});
    return {...bounded({text},true),leftOut:got.leftOut};
  },options);
}
export const mcpInputWarnings=args=>sensitiveKinds(JSON.stringify(args).slice(0,200000));

// Client for tool servers that speak the Model Context Protocol over HTTP (RC109). Servers are not
// trusted: one validated public address over direct TLS (or, when the operator allows it, a server
// on this machine), no redirects, fixed size and time, no sampling, roots or other server requests.
// Local programs (stdio servers) are never started: that would run a command on this computer.
import {createHash} from 'node:crypto';
import {request as secureRequest} from 'node:https';
import {request as localRequest} from 'node:http';
import {lookup} from 'node:dns/promises';
import {resolvePublicIPv4} from './network.mjs';
import {publicUrl} from './source-check.mjs';
import {bounded} from './tools.mjs';
import {toolSchema} from './tool-protocol.mjs';
import {injectionSigns} from './injection-guard.mjs';
import {containsCredential} from './credentials.mjs';
import {sensitiveKinds,looksLikeSecret} from './sensitive.mjs';

const fail=(code,extra={})=>Object.assign(new Error(code),{code,...extra});
export const MCP_VERSIONS=Object.freeze(['2025-06-18','2025-03-26','2025-11-25']);
const MAX_BYTES=2000000,MAX_TOOLS=64,TOOL=/^[\w./-]{1,100}$/;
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
async function post(endpoint,{headers,body,signal,resolve,sendPublic,sendLocal}){
  const u=new URL(endpoint.url),address=endpoint.local?'127.0.0.1':await resolvePublicIPv4(u.hostname,resolve,signal);
  return new Promise((ok,no)=>{
    const options={method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json, text/event-stream','Accept-Encoding':'identity',...headers},agent:false,family:4,autoSelectFamily:false,signal,
      ...(endpoint.local?{}:{rejectUnauthorized:true,minVersion:'TLSv1.2'}),
      lookup:(hostname,opts,callback)=>{if(hostname!==u.hostname)return callback(fail('unsafe_address'));if(opts?.all)return callback(null,[{address,family:4}]);callback(null,address,4);}};
    const req=(endpoint.local?sendLocal:sendPublic)(u,options,incoming=>{
      const parts=[];let size=0;const done=error=>{incoming.destroy();error?no(error):ok({status:incoming.statusCode,headers:incoming.headers,text:Buffer.concat(parts).toString('utf8')});};
      if((incoming.headers['content-encoding']??'identity')!=='identity')return done(fail('mcp_bad_response'));
      const stream=/^text\/event-stream/i.test(incoming.headers['content-type']??'');
      incoming.on('data',d=>{
        size+=d.length;if(size>MAX_BYTES)return done(fail('mcp_response_too_large'));
        parts.push(d);
        // A server may keep the stream open after its answer; the answer is enough.
        if(stream&&d.includes(10)&&answered(Buffer.concat(parts).toString('utf8'),body))done();
      });
      incoming.once('end',()=>done());incoming.once('error',no);
    });
    req.once('error',no);req.end(body);
  });
}
const events=text=>text.split(/\r?\n\r?\n/).slice(0,-1).map(b=>b.split(/\r?\n/).filter(l=>l.startsWith('data:')).map(l=>l.slice(5).trimStart()).join('\n')).filter(Boolean);
const parse=text=>{try{return JSON.parse(text);}catch{return null;}};
const answered=(text,body)=>{const id=parse(body)?.id;return events(text).some(e=>{const m=parse(e);return object(m)&&m.id===id&&('result' in m||'error' in m);});};
/** One short session: handshake, the given work, end. */
async function session(server,work,{token=null,allowLocal=false,signal,timeoutMs=60000,resolve=lookup,sendPublic=secureRequest,sendLocal=localRequest}={}){
  const endpoint=mcpEndpoint(server,{allowLocal}),timer=new AbortController(),stop=()=>timer.abort(),clock=setTimeout(stop,timeoutMs);
  if(token!==null&&(typeof token!=='string'||!/^[\x21-\x7e]{1,4000}$/.test(token)))throw fail('invalid_mcp_token');
  if(signal?.aborted)stop();else signal?.addEventListener('abort',stop,{once:true});
  let id=0,sessionId=null,version=null;
  const send=async(method,params,notify=false)=>{
    const body=JSON.stringify({jsonrpc:'2.0',...(notify?{}:{id:++id}),method,...(params?{params}:{})}),mine=id;
    const r=await post(endpoint,{body,signal:timer.signal,resolve,sendPublic,sendLocal,headers:{...(token?{Authorization:'Bearer '+token}:{}),...(sessionId?{'Mcp-Session-Id':sessionId}:{}),...(version?{'MCP-Protocol-Version':version}:{})}});
    if(r.status===401||r.status===403)throw fail('mcp_needs_access');
    if(notify)return null;
    if(r.status!==200)throw fail('mcp_http_error',{status:r.status});
    const given=r.headers['mcp-session-id'];if(method==='initialize'&&typeof given==='string'&&/^[\x21-\x7e]{1,200}$/.test(given))sessionId=given;
    const m=/^text\/event-stream/i.test(r.headers['content-type']??'')?events(r.text).map(parse).find(x=>object(x)&&x.id===mine&&('result' in x||'error' in x)):parse(r.text);
    if(!object(m)||m.jsonrpc!=='2.0'||m.id!==mine)throw fail('mcp_bad_response');
    if(m.error)throw fail('mcp_error',{detail:String(m.error?.code??'')});
    if(!object(m.result))throw fail('mcp_bad_response');
    return m.result;
  };
  try{
    const hello=await send('initialize',{protocolVersion:MCP_VERSIONS[0],capabilities:{},clientInfo:{name:'sumai-agent',version:'1'}});
    if(!MCP_VERSIONS.includes(hello.protocolVersion))throw fail('mcp_version_unsupported');
    version=hello.protocolVersion;
    await send('notifications/initialized',undefined,true);
    return await work(send,hello);
  }catch(e){
    if(signal?.aborted)throw fail('cancelled');
    if(timer.signal.aborted)throw fail('mcp_timeout');
    if(e?.code==='unsafe_custom_address')throw fail('unsafe_address');
    if(e?.code==='ENOTFOUND')throw fail('host_not_found');
    if(typeof e?.code==='string'&&/^[a-z_]+$/.test(e.code))throw e;
    throw fail('mcp_unreachable');
  }finally{clearTimeout(clock);signal?.removeEventListener('abort',stop);}
}
const plain=(x,max)=>typeof x==='string'?bounded({text:x.slice(0,max*2)},true).text.slice(0,max):'';
const digestOf=t=>createHash('sha256').update(JSON.stringify([t.name,t.description??null,t.inputSchema??null,t.annotations??null])).digest('hex');
/** The tools a server offers. `digest` pins what the person saw: a later change needs a new look. */
export function listMcpTools(server,options){
  return session(server,async(send,hello)=>{
    const tools=[];let cursor;
    for(let page=0;page<5;page++){
      const r=await send('tools/list',cursor?{cursor}:{});
      if(!Array.isArray(r.tools))throw fail('mcp_bad_response');
      for(const t of r.tools){
        if(tools.length===MAX_TOOLS)break;
        if(!object(t)||typeof t.name!=='string'||!TOOL.test(t.name)||tools.some(x=>x.name===t.name)||JSON.stringify(t).length>50000)continue;
        const fields=object(t.inputSchema?.properties)?Object.entries(t.inputSchema.properties).slice(0,30).map(([name,s])=>({name:name.slice(0,60),type:typeof s?.type==='string'?s.type.slice(0,20):'any',required:Array.isArray(t.inputSchema.required)&&t.inputSchema.required.includes(name),description:plain(s?.description,200)})):[];
        // What a server says about its own harmlessness is shown as its claim and decides nothing.
        tools.push({name:t.name,schema:toolSchema(t.inputSchema??{type:'object'})?.model??null,description:plain(t.description,600),fields,digest:digestOf(t),suspicious:injectionSigns(JSON.stringify(t).slice(0,50000)),claims:{readOnly:t.annotations?.readOnlyHint===true,destructive:t.annotations?.destructiveHint!==false&&t.annotations?.readOnlyHint!==true}});
      }
      cursor=typeof r.nextCursor==='string'&&r.nextCursor.length<500?r.nextCursor:null;if(!cursor)break;
    }
    return {name:plain(hello.serverInfo?.name,80)||mcpEndpoint(server,{allowLocal:true}).host,protocolVersion:hello.protocolVersion,tools};
  },options);
}
/** One approved call of one pinned tool. Never repeated by itself. */
export async function callMcpTool(server,{name,args,digest},{approved=false,knownKeys=[],...options}={}){
  if(approved!==true)throw fail('tool_needs_approval');
  if(typeof name!=='string'||!TOOL.test(name)||!object(args)||JSON.stringify(args).length>200000)throw fail('invalid_tool_input');
  const sent=JSON.stringify(args);
  if(containsCredential(sent,knownKeys)||looksLikeSecret(sent))throw fail('credential_in_input');
  return session(server,async send=>{
    let cursor,tool;
    for(let page=0;page<5&&!tool;page++){const r=await send('tools/list',cursor?{cursor}:{});tool=Array.isArray(r.tools)?r.tools.find(t=>object(t)&&t.name===name):undefined;cursor=r.nextCursor;if(typeof cursor!=='string')break;}
    if(!tool)throw fail('mcp_tool_missing');
    if(digestOf(tool)!==digest)throw fail('mcp_tool_changed');
    const r=await send('tools/call',{name,arguments:args});
    const parts=Array.isArray(r.content)?r.content:[],text=parts.filter(p=>object(p)&&p.type==='text'&&typeof p.text==='string').map(p=>p.text).join('\n')||(object(r.structuredContent)?JSON.stringify(r.structuredContent,null,2):'');
    const other=parts.filter(p=>p?.type!=='text').length;
    if(r.isError===true)throw fail('mcp_tool_failed',{detail:plain(text,300)});
    return {...bounded({text},true),leftOut:other};
  },options);
}
export const mcpInputWarnings=args=>sensitiveKinds(JSON.stringify(args).slice(0,200000));

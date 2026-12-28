// Pre-submission checker for an Agensi skill ZIP.
//
//   node agensi/check-submission.mjs <path-to-zip>
//
// Reads the ZIP with its own parser (independent of build.mjs) and checks it against the rules
// published at https://www.agensi.io/docs/packaging, plus SumAI's own release policy. Every check
// says which of the two it comes from. Passing here does not mean Agensi will accept the skill:
// its upload checks, security scan and human review are run by Agensi only.
//
// Prints one JSON report. Exit code 0 when no check fails (warnings allowed), 1 otherwise,
// 2 when the file cannot be read.
import {constants,openSync,closeSync,fstatSync,readSync,realpathSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {crc32,inflateRawSync} from 'node:zlib';
import {fileURLToPath} from 'node:url';
import {isBuiltin} from 'node:module';
import {parseStrictJson} from '../package/scripts/strict-json.mjs';

const AGENSI='agensi_docs',SUMAI='sumai_policy';
// Limits and lists as published on the Agensi packaging page (checked 2026-12-17, unchanged on 2026-12-28).
export const AGENSI_RULES=Object.freeze({
  webUploadBytes:50*1024*1024,webUploadFiles:1000,
  agentUploadBytes:5*1024*1024,agentUploadFiles:100,
  buyerOtherFiles:200,buyerChars:6_000_000,
  scriptLogicBytesGuideline:20*1024,
  blockedExtensions:Object.freeze(['exe','dll','so','dylib','bin','app','dmg','msi','deb','rpm','wasm','class','jar','war']),
  removedOnUpload:/(^|\/)(\.git\/|__pycache__\/|\.DS_Store$|__MACOSX\/|\._[^/]*$)/,
  bundledDependencies:/(^|\/)(node_modules|site-packages|\.?venv)\//
});
const CREDENTIAL_PATTERNS=Object.freeze([/sk-[A-Za-z0-9_-]{20,}/,/sk-ant-[A-Za-z0-9_-]{10,}/,/AKIA[0-9A-Z]{16}/,/-----BEGIN [A-Z ]*PRIVATE KEY-----/,/gh[pousr]_[A-Za-z0-9]{30,}/,/xox[baprs]-[A-Za-z0-9-]{10,}/,/AIza[0-9A-Za-z_-]{35}/]);
const LOCAL_PATH=/(^|[\s'"(])(\/home\/[a-z]|\/Users\/[A-Za-z]|[A-Za-z]:\\\\?Users\\\\?)/;

// Local safety ceilings apply before inflation, independently of archive size.
export const ZIP_SAFETY=Object.freeze({maxExpandedBytes:24*1024*1024,maxEntryBytes:8*1024*1024,maxBuildInfoBytes:512*1024});
class ZipError extends Error{}
const bad=m=>{throw new ZipError(m);};
const sha=data=>createHash('sha256').update(data).digest('hex');
const decoder=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true});
function nameOf(bytes,flags){
  if(bytes.length===0||bytes.length>241||(!(flags&0x800)&&bytes.some(b=>b>=128)))bad('invalid or ambiguous entry name encoding');
  try{return decoder.decode(bytes);}catch{bad('invalid entry name encoding');}
}
const normalComponent=x=>/^[A-Za-z0-9_.-]+$/.test(x)&&x!=='.'&&x!=='..'&&!x.endsWith('.')&&!/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(x);
function portablePaths(entries){
  const explicit=new Set(),prefixes=new Map();
  for(const e of entries){
    const directory=e.name.endsWith('/'),name=directory?e.name.slice(0,-1):e.name,parts=name.split('/');
    if(name.length>240||parts.length>12||parts.some(x=>!normalComponent(x))||explicit.has(name))bad('unsafe or duplicate entry path');
    explicit.add(name);
    for(let i=1;i<=parts.length;i++){
      const path=parts.slice(0,i).join('/'),fold=path.toLowerCase(),dir=i<parts.length||directory,old=prefixes.get(fold);
      if(old&&(old.path!==path||old.dir!==dir))bad('case-folded path collision or file/directory conflict');
      prefixes.set(fold,{path,dir});
    }
    const type=(e.attributes>>>16)&0xf000;
    if((type!==0&&type!==(directory?0x4000:0x8000))||
      (e.attributes&0x08)||(!directory&&(e.attributes&0x10)))bad('symlink, special file or conflicting directory attributes');
    if(directory&&e.size!==0)bad('directory has data');
  }
}
// Allow only well-framed timestamp/UID metadata. Reject alternate filename,
// ZIP64, link and unknown extraction semantics rather than guessing.
function extraFields(buf,start,length){
  let p=start;const end=start+length,seen=new Set();
  while(p<end){
    if(p+4>end)bad('truncated ZIP extra field');
    const id=buf.readUInt16LE(p),n=buf.readUInt16LE(p+2);p+=4;
    if(p+n>end||seen.has(id)||![0x000a,0x5455,0x7875,0x5855].includes(id))bad('unsupported or ambiguous ZIP extra field');
    seen.add(id);p+=n;
  }
}
function supportedFlags(flags,method){
  // UTF-8, data descriptor, and DEFLATE compression-level hint only.
  if((flags&~(0x0800|0x0008|(method===8?0x0006:0)))!==0)bad('unsupported ZIP flags');
}

// Strict independent reader: validate all metadata, limits and layout before
// inflating any entry. It never extracts paths or accepts partial data.
export function readZip(buf){
  if(!Buffer.isBuffer(buf)||buf.length<22)bad('not a ZIP file');
  if(buf.length>AGENSI_RULES.webUploadBytes)bad('archive byte limit exceeded');
  let eocd=-1;
  for(let i=buf.length-22;i>=Math.max(0,buf.length-22-65535);i--){
    if(buf.readUInt32LE(i)!==0x06054b50||i+22+buf.readUInt16LE(i+20)!==buf.length)continue;
    if(eocd!==-1)bad('ambiguous end records');eocd=i;
  }
  if(eocd<0)bad('end of central directory not found');
  const disk=buf.readUInt16LE(eocd+4),cdDisk=buf.readUInt16LE(eocd+6),countDisk=buf.readUInt16LE(eocd+8),count=buf.readUInt16LE(eocd+10);
  const cdSize=buf.readUInt32LE(eocd+12),cdOffset=buf.readUInt32LE(eocd+16),commentLength=buf.readUInt16LE(eocd+20);
  if(disk!==0||cdDisk!==0||countDisk!==count)bad('multi-disk ZIP');
  if(count===0xffff||cdSize===0xffffffff||cdOffset===0xffffffff)bad('ZIP64 is not supported');
  if(count<1||count>AGENSI_RULES.webUploadFiles)bad('ZIP entry count limit exceeded');
  if(cdOffset+cdSize!==eocd)bad('central directory does not end at the end record');
  const entries=[];let p=cdOffset,totalExpanded=0;
  for(let n=0;n<count;n++){
    if(p+46>eocd||buf.readUInt32LE(p)!==0x02014b50)bad('central directory entry missing');
    const version=buf.readUInt16LE(p+6),flags=buf.readUInt16LE(p+8),method=buf.readUInt16LE(p+10),time=buf.readUInt16LE(p+12),date=buf.readUInt16LE(p+14);
    const crc=buf.readUInt32LE(p+16),compressed=buf.readUInt32LE(p+20),size=buf.readUInt32LE(p+24);
    const nameLen=buf.readUInt16LE(p+28),extraLen=buf.readUInt16LE(p+30),commentLen=buf.readUInt16LE(p+32),offset=buf.readUInt32LE(p+42),attributes=buf.readUInt32LE(p+38);
    const next=p+46+nameLen+extraLen+commentLen;
    if(next>eocd||buf.readUInt16LE(p+34)!==0)bad('invalid central directory metadata');
    if(method!==0&&method!==8)bad('unsupported compression method');
    if(version<10||version>20||(method===8&&version<20))bad('unsupported ZIP entry version');
    supportedFlags(flags,method);
    if(size>ZIP_SAFETY.maxEntryBytes||(totalExpanded+=size)>ZIP_SAFETY.maxExpandedBytes)bad('expanded ZIP size limit exceeded');
    if(compressed===0xffffffff||offset===0xffffffff||(method===0&&compressed!==size)||(method===8&&compressed===0))bad('invalid compressed entry size');
    const name=nameOf(buf.subarray(p+46,p+46+nameLen),flags);
    extraFields(buf,p+46+nameLen,extraLen);
    entries.push({name,version,flags,method,time,date,crc,compressed,size,offset,extraLen,commentLen,attributes});
    p=next;
  }
  if(p!==eocd)bad('central directory size mismatch');
  portablePaths(entries);
  // Check the full local layout and exact descriptors before any allocation
  // proportional to expanded size.
  let expected=0;
  for(let i=0;i<entries.length;i++){
    const e=entries[i],l=e.offset,next=entries[i+1]?.offset??cdOffset;
    if(l!==expected||next<=l||next>cdOffset||l+30>next||buf.readUInt32LE(l)!==0x04034b50)bad('invalid local ZIP layout');
    const lFlags=buf.readUInt16LE(l+6),lMethod=buf.readUInt16LE(l+8),lNameLen=buf.readUInt16LE(l+26),lExtra=buf.readUInt16LE(l+28);
    const start=l+30+lNameLen+lExtra,end=start+e.compressed;
    if(start>next||end>next)bad('entry data crosses local boundary');
    const lName=nameOf(buf.subarray(l+30,l+30+lNameLen),lFlags);
    if(lName!==e.name||buf.readUInt16LE(l+4)!==e.version||lMethod!==e.method||lFlags!==e.flags||buf.readUInt16LE(l+10)!==e.time||buf.readUInt16LE(l+12)!==e.date)bad('local header disagrees with central directory');
    extraFields(buf,l+30+lNameLen,lExtra);
    const localValues=[buf.readUInt32LE(l+14),buf.readUInt32LE(l+18),buf.readUInt32LE(l+22)],centralValues=[e.crc,e.compressed,e.size];
    const same=localValues.every((v,j)=>v===centralValues[j]),hasDescriptor=(e.flags&8)!==0;
    if(!hasDescriptor){
      if(!same||end!==next)bad('local sizes, CRC or entry boundary disagree');
    }else{
      if(!same&&!localValues.every(v=>v===0))bad('invalid local descriptor placeholders');
      const length=next-end;
      if(length!==12&&length!==16)bad('invalid data descriptor length');
      if(length===16&&buf.readUInt32LE(end)!==0x08074b50)bad('invalid data descriptor signature');
      const d=end+(length===16?4:0);
      if(centralValues.some((v,j)=>buf.readUInt32LE(d+4*j)!==v))bad('data descriptor sizes or CRC disagree');
    }
    e.start=start;e.localExtra=lExtra;expected=next;
  }
  if(expected!==cdOffset)bad('unexpected data before central directory');
  const files=new Map();
  for(const e of entries){
    const raw=buf.subarray(e.start,e.start+e.compressed);
    let data;
    if(e.method===0)data=Buffer.from(raw);
    else{
      let result;
      try{result=inflateRawSync(raw,{maxOutputLength:Math.max(1,e.size),info:true});}
      catch{bad('damaged compressed data or expanded size exceeded');}
      if(result.engine.bytesWritten!==raw.length)bad('trailing compressed data');
      data=result.buffer;
    }
    if(data.length!==e.size||crc32(data)!==e.crc)bad('entry size or CRC mismatch');
    files.set(e.name,data);
  }
  return {entries,files,commentLength,totalExpanded};
}

// Read only a bounded regular file. Detect growth/truncation between stat
// and read rather than allocating according to an unbounded stream.
function readRegularFile(path,min,max){
  const fd=openSync(path,constants.O_RDONLY|(constants.O_NONBLOCK??0));
  try{
    const st=fstatSync(fd);
    if(!st.isFile()||st.size<min||st.size>max)bad('archive file size or type invalid');
    const buf=Buffer.alloc(st.size);let offset=0;
    while(offset<buf.length){const n=readSync(fd,buf,offset,buf.length-offset,null);if(n===0)bad('archive file changed during read');offset+=n;}
    if(readSync(fd,Buffer.alloc(1),0,1,null)!==0)bad('archive file changed during read');
    return buf;
  }finally{closeSync(fd);}
}

export function readArchiveFile(path){return readRegularFile(path,22,AGENSI_RULES.webUploadBytes);}
export function readChecksumFile(path){return readRegularFile(path,1,128).toString('utf8');}

const frontmatter=text=>{
  const m=/^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(text);if(!m)return null;
  // The generated skill uses a deliberately simple YAML subset. Reject
  // quoted/merged/aliased keys and unexpected nested structures; never guess
  // how another YAML parser would interpret an ambiguous document.
  const fields=Object.create(null),allowed=new Set(['name','description','summary','version','tags','keywords','use_cases']);
  let current=null;
  for(const line of m[1].split(/\r?\n/)){
    const f=/^([a-z_]+):[ \t]*(.*)$/.exec(line);
    if(f){
      if(!allowed.has(f[1])||Object.hasOwn(fields,f[1])||/^[&*!|>{]/.test(f[2]))return null;
      current=f[1];fields[current]=f[2];
    }else if(!line.trim())continue;
    else if(current==='use_cases'&&/^  - [^&*!|>{].*$/.test(line))continue;
    else return null;
  }
  return fields;
};
const isText=data=>{const t=data.toString('utf8');return Buffer.from(t,'utf8').equals(data)&&!t.includes('\0');};

const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const exact=(x,keys)=>object(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const digest=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const scriptPath=x=>typeof x==='string'&&/^scripts\/[a-z0-9-]+\.mjs$/.test(x);
const referencePath=x=>typeof x==='string'&&/^references\/[a-z0-9-]+\.(md|json)$/.test(x);
const forbidden=['isolated-test','workflow-journal','task-orchestrator','commercial-gate','usage-accounting','license','payments','integrity','preflight','test-all','memory-gate','support-report','transport-profile','http-soak','evidence-collect','evidence-matrix','evidence-pair','evidence-run','memory-profile','host-install','host-layout','host-lifecycle','host-remove','host-restore','host-smoke','host-upgrade','host-upgrade-status'];
const secretLike=x=>CREDENTIAL_PATTERNS.some(p=>p.test(x))||LOCAL_PATH.test(x);
const safeName=x=>secretLike(x)?'[redacted entry name]':x;
function buildInfoMatches(files,wrapper,infoPath,fm){
  // Check the complete inventory and internal provenance, not publisher
  // authenticity. The independent exact source rebuild is a separate gate.
  const raw=files.get(infoPath);
  if(!raw||raw.length>ZIP_SAFETY.maxBuildInfoBytes)return false;
  const info=parseStrictJson(decoder.decode(raw),{exactNumbers:true});
  if(!exact(info,['schemaVersion','product','version','distribution','builder','reproducible','runtime','scripts','sourceModules','skillTemplateSha256','skill','references','excludedScripts'])||
    info.schemaVersion!==1||info.product!=='SumAI Agent'||!/^1\.0-rc[1-9][0-9]*$/.test(info.version)||info.version!==fm?.version||
    info.distribution!=='agensi'||info.builder!=='agensi/build.mjs'||info.runtime!=='Node.js 22 or newer; built-in modules only'||
    !['sorted stored ZIP entries, fixed 1980-01-01 timestamps, no build time, host or git state','sorted deterministic fixed-code DEFLATE or stored ZIP entries, fixed 1980-01-01 timestamps, no build time, host or git state'].includes(info.reproducible)||
    !digest(info.skillTemplateSha256)||!Array.isArray(info.scripts)||info.scripts.length<1||!Array.isArray(info.references)||
    !Array.isArray(info.sourceModules)||!object(info.excludedScripts))return false;
  const excluded=new Set(Object.keys(info.excludedScripts).map(k=>'scripts/'+k+'.mjs'));
  if(forbidden.some(k=>!excluded.has('scripts/'+k+'.mjs'))||
    Object.entries(info.excludedScripts).some(([k,v])=>!/^[a-z0-9-]+$/.test(k)||typeof v!=='string'||!v.trim()||files.has(wrapper+'scripts/'+k+'.mjs')))return false;
  const sources=new Map();
  for(const m of info.sourceModules){
    if(!exact(m,['file','sha256'])||!scriptPath(m.file)||!digest(m.sha256)||sources.has(m.file)||excluded.has(m.file))return false;
    sources.set(m.file,m.sha256);
  }
  const used=new Set(),listed=new Set([infoPath]);
  const checkFile=(m,valid)=>{
    if(!valid(m.path)||!digest(m.sha256)||listed.has(wrapper+m.path))return false;
    const f=files.get(wrapper+m.path);
    if(!f||sha(f)!==m.sha256)return false;
    listed.add(wrapper+m.path);return true;
  };
  if(!exact(info.skill,['path','sha256'])||!checkFile(info.skill,p=>p==='SKILL.md'))return false;
  for(const m of info.references)if(!exact(m,['path','sha256'])||!checkFile(m,referencePath))return false;
  for(const s of info.scripts){
    if(!exact(s,['path','bytes','sha256','sourceModules'])||!checkFile(s,scriptPath)||!Number.isSafeInteger(s.bytes)||
      s.bytes!==files.get(wrapper+s.path).length||!Array.isArray(s.sourceModules)||s.sourceModules.length<1||s.sourceModules.at(-1)?.file!==s.path)return false;
    const local=new Set();
    for(const m of s.sourceModules){
      if(!exact(m,['file','sha256'])||sources.get(m.file)!==m.sha256||!digest(m.sha256)||local.has(m.file))return false;
      local.add(m.file);used.add(m.file);
    }
    const code=files.get(wrapper+s.path).toString('utf8'),header=code.split('\n\n',1)[0];
    if(!header.startsWith('// SumAI Agent '+info.version+': standalone "'+s.path+'" for Agensi.\n'))return false;
    const trace=[...header.matchAll(/^\/\/   (scripts\/[a-z0-9-]+\.mjs) ([a-f0-9]{64})$/gm)].map(m=>[m[1],m[2]]);
    if(trace.length!==s.sourceModules.length||trace.some(([p,h],i)=>p!==s.sourceModules[i].file||h!==s.sourceModules[i].sha256))return false;
    const moduleMarkers=[...code.matchAll(/^\/\/ ===== (scripts\/[a-z0-9-]+\.mjs) =====$/gm)].map(m=>m[1]);
    if(moduleMarkers.length!==trace.length||moduleMarkers.some((p,i)=>p!==trace[i][0]))return false;
  }
  return used.size===sources.size&&[...files.keys()].every(n=>n.endsWith('/')?[...listed].some(p=>p.startsWith(n)):listed.has(n));
}

export function checkSubmission(buf){
  const checks=[];
  const add=(id,source,ok,detail,level='fail')=>checks.push({id,source,result:ok?'pass':level,...(detail?{detail}:{})});
  const report=()=>{const failed=checks.some(c=>c.result==='fail');return {status:failed?'submission_checks_failed':'submission_checks_pass',zip:{bytes:Buffer.isBuffer(buf)?buf.length:null,sha256:Buffer.isBuffer(buf)?sha(buf):null,files:zipInfo?.files.size??null,expandedBytes:zipInfo?.totalExpanded??null},checks,disclaimer:'Local checks against the published Agensi packaging rules and SumAI policy. Agensi runs its own upload checks, security scan and review; passing here is not marketplace approval.'};};
  let zipInfo=null;
  try{zipInfo=readZip(buf);add('zip_structure',AGENSI,true);}
  catch(error){if(!(error instanceof ZipError))throw error;add('zip_structure',AGENSI,false,error.message);return report();}
  const names=[...zipInfo.files.keys()];
  const unsafe=names.filter(n=>!n||n.startsWith('/')||n.includes('\\')||n.split('/').includes('..')||/^[A-Za-z]:/.test(n));
  add('safe_paths',SUMAI,unsafe.length===0,unsafe.length?unsafe.slice(0,5).map(safeName).join(', '):undefined);
  const removed=names.filter(n=>AGENSI_RULES.removedOnUpload.test(n));
  add('no_files_agensi_removes',SUMAI,removed.length===0,removed.length?`Agensi would remove or ignore: ${removed.slice(0,5).map(safeName).join(', ')}`:undefined);
  const deps=names.filter(n=>AGENSI_RULES.bundledDependencies.test(n));
  add('no_bundled_dependencies',AGENSI,deps.length===0,deps.length?deps.slice(0,5).map(safeName).join(', '):undefined);
  const blocked=names.filter(n=>AGENSI_RULES.blockedExtensions.includes(n.split('.').pop().toLowerCase())&&n.includes('.'));
  add('no_blocked_file_types',AGENSI,blocked.length===0,blocked.length?blocked.map(safeName).join(', '):undefined);
  const binary=names.filter(n=>!n.endsWith('/')&&!isText(zipInfo.files.get(n)));
  add('text_only',AGENSI,binary.length===0,binary.length?`not UTF-8 text: ${binary.slice(0,5).map(safeName).join(', ')}`:undefined);

  // One skill: exactly one SKILL.md, at the root or inside one wrapping folder.
  const skills=names.filter(n=>/(^|\/)SKILL\.md$/i.test(n));
  const top=new Set(names.map(n=>n.split('/')[0]));
  const wrapper=top.size===1&&names.every(n=>n.includes('/'))?[...top][0]+'/':'';
  const skillPath=`${wrapper}SKILL.md`;
  add('single_skill',AGENSI,skills.length===1&&skills[0]===skillPath,skills.length===1?(skills[0]===skillPath?undefined:`SKILL.md is not at the skill root: ${safeName(skills[0])}`):`${skills.length} SKILL.md files; two or more make a pack`);
  const skillText=zipInfo.files.has(skillPath)?zipInfo.files.get(skillPath).toString('utf8'):'';
  const fm=frontmatter(skillText);
  add('skill_frontmatter',AGENSI,!!fm&&!!fm.name&&!!fm.description,!fm?'SKILL.md must begin with frontmatter':(!fm.name||!fm.description)?'name and description are required':undefined);
  const listingFields=['summary','version','tags','keywords','use_cases'].filter(k=>!fm||!(k in fm));
  add('listing_fields',SUMAI,listingFields.length===0,listingFields.length?`missing: ${listingFields.join(', ')} (the upload form reads them)`:undefined);
  add('no_template_placeholders',SUMAI,!/\{\{[A-Z_]+\}\}/.test(skillText));

  const total=buf.length,count=names.filter(n=>!n.endsWith('/')).length;
  add('web_upload_limits',AGENSI,total<=AGENSI_RULES.webUploadBytes&&count<=AGENSI_RULES.webUploadFiles,`${count} files, ${total} bytes`);
  add('agent_upload_limits',AGENSI,total<=AGENSI_RULES.agentUploadBytes&&count<=AGENSI_RULES.agentUploadFiles,`${count} files, ${total} bytes`,'warn');
  const other=names.filter(n=>!n.endsWith('/')&&!/(^|\/)SKILL\.md$/.test(n));
  const chars=names.reduce((s,n)=>s+zipInfo.files.get(n).toString('utf8').length,0);
  add('buyer_delivery_limits',AGENSI,other.length<=AGENSI_RULES.buyerOtherFiles&&chars<=AGENSI_RULES.buyerChars,`${other.length} files besides SKILL.md, ${chars} characters`);

  // Scripts run alone from a temporary file: they may load nothing but built-in modules.
  const scripts=names.filter(n=>/\.(mjs|cjs|js)$/.test(n));
  const dependent=[],large=[];
  for(const n of scripts){
    const code=zipInfo.files.get(n).toString('utf8');
    const imports=[...code.matchAll(/^\s*import\s[^;]*?from\s*['"]([^'"]+)['"]/gm),...code.matchAll(/^\s*import\s*['"]([^'"]+)['"]/gm),...code.matchAll(/^\s*export\s[^;]*?from\s*['"]([^'"]+)['"]/gm)].map(m=>m[1]);
    if(imports.some(s=>!s.startsWith('node:')||!isBuiltin(s))||/\bimport\s*\(/.test(code)||/\brequire\s*\(/.test(code)||/readFileSync\(\s*new URL\(/.test(code))dependent.push(n);
    if(Buffer.byteLength(code)>AGENSI_RULES.scriptLogicBytesGuideline)large.push(`${safeName(n.split('/').pop())} ${Buffer.byteLength(code)}`);
  }
  add('scripts_self_contained',AGENSI,dependent.length===0,dependent.length?dependent.map(safeName).join(', '):`${scripts.length} scripts`);
  add('script_size_guideline',AGENSI,large.length===0,large.length?`over the 20 KB guideline: ${large.join(', ')}`:undefined,'warn');

  const leaks=[];
  for(const n of names){const t=zipInfo.files.get(n).toString('utf8');if(secretLike(n)||secretLike(t))leaks.push('credential-like text or local path');}
  add('no_credentials_or_local_paths',SUMAI,leaks.length===0,leaks.length?leaks.slice(0,5).join('; '):undefined);

  const det=zipInfo.entries.every(e=>(e.method===0||e.method===8&&e.compressed<e.size)&&e.time===0&&e.date===((0<<9)|(1<<5)|1)&&e.flags===0x800&&e.extraLen===0&&e.localExtra===0&&e.commentLen===0)&&zipInfo.commentLength===0&&names.every((n,i)=>i===0||names[i-1]<n);
  add('deterministic_archive',SUMAI,det,det?undefined:'expected sorted stored or smaller deflated entries with fixed 1980-01-01 time and no extra fields','warn');

  const infoPath=`${wrapper}BUILD-INFO.json`;
  let infoOk=false;
  try{infoOk=buildInfoMatches(zipInfo.files,wrapper,infoPath,fm);}catch{/* fixed diagnostic; no untrusted manifest text */}
  add('build_info_matches',SUMAI,infoOk,infoOk?undefined:'invalid or inconsistent build inventory/provenance');
  return report();
}

const invokedDirectly=(()=>{try{return realpathSync(process.argv[1]??'')===realpathSync(fileURLToPath(import.meta.url));}catch{return false;}})();
if(invokedDirectly){
  const args=process.argv.slice(2);
  if(args.length!==1){console.log(JSON.stringify({status:'error',error:'usage: node agensi/check-submission.mjs <zip>'}));process.exitCode=2;}
  else{
    let buf;
    try{buf=readArchiveFile(args[0]);}catch(e){console.log(JSON.stringify({status:'error',error:e instanceof ZipError?'zip_file_invalid':'zip_unreadable'}));process.exitCode=e instanceof ZipError?1:2;}
    if(buf){const r=checkSubmission(buf);console.log(JSON.stringify(r,null,2));process.exitCode=r.status==='submission_checks_pass'?0:1;}
  }
}

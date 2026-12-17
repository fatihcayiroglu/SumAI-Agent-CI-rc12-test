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
import {readFileSync,realpathSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {crc32,inflateRawSync} from 'node:zlib';
import {fileURLToPath} from 'node:url';

const AGENSI='agensi_docs',SUMAI='sumai_policy';
// Limits and lists as published on the Agensi packaging page (checked 2026-12-17).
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

class ZipError extends Error{}
const bad=m=>{throw new ZipError(m);};

// Strict reader: local headers, central directory and end record must agree exactly.
export function readZip(buf){
  if(!Buffer.isBuffer(buf)||buf.length<22)bad('not a ZIP file');
  let eocd=-1;
  for(let i=buf.length-22;i>=Math.max(0,buf.length-22-65535);i--)if(buf.readUInt32LE(i)===0x06054b50){eocd=i;break;}
  if(eocd<0)bad('end of central directory not found');
  const disk=buf.readUInt16LE(eocd+4),cdDisk=buf.readUInt16LE(eocd+6),countDisk=buf.readUInt16LE(eocd+8),count=buf.readUInt16LE(eocd+10);
  const cdSize=buf.readUInt32LE(eocd+12),cdOffset=buf.readUInt32LE(eocd+16),commentLength=buf.readUInt16LE(eocd+20);
  if(disk!==0||cdDisk!==0||countDisk!==count)bad('multi-disk ZIP');
  if(count===0xFFFF||cdSize===0xFFFFFFFF||cdOffset===0xFFFFFFFF)bad('ZIP64 is not supported');
  if(eocd+22+commentLength!==buf.length)bad('trailing data after the end record');
  if(cdOffset+cdSize!==eocd)bad('central directory does not end at the end record');
  const entries=[];let p=cdOffset;
  for(let n=0;n<count;n++){
    if(p+46>eocd||buf.readUInt32LE(p)!==0x02014b50)bad('central directory entry missing');
    const flags=buf.readUInt16LE(p+8),method=buf.readUInt16LE(p+10),time=buf.readUInt16LE(p+12),date=buf.readUInt16LE(p+14);
    const crc=buf.readUInt32LE(p+16),compressed=buf.readUInt32LE(p+20),size=buf.readUInt32LE(p+24);
    const nameLen=buf.readUInt16LE(p+28),extraLen=buf.readUInt16LE(p+30),commentLen=buf.readUInt16LE(p+32),offset=buf.readUInt32LE(p+42);
    const name=buf.subarray(p+46,p+46+nameLen).toString('utf8');
    entries.push({name,flags,method,time,date,crc,compressed,size,offset,extraLen,commentLen});
    p+=46+nameLen+extraLen+commentLen;
  }
  if(p!==eocd)bad('central directory size mismatch');
  const files=new Map();let expected=0;
  for(const e of entries){
    if(e.flags&1)bad(`${e.name}: encrypted entry`);
    if(e.offset!==expected)bad(`${e.name}: entries overlap or leave gaps`);
    const l=e.offset;
    if(l+30>cdOffset||buf.readUInt32LE(l)!==0x04034b50)bad(`${e.name}: local header missing`);
    const lFlags=buf.readUInt16LE(l+6),lMethod=buf.readUInt16LE(l+8),lNameLen=buf.readUInt16LE(l+26),lExtra=buf.readUInt16LE(l+28);
    const lName=buf.subarray(l+30,l+30+lNameLen).toString('utf8');
    if(lName!==e.name||lMethod!==e.method||lFlags!==e.flags)bad(`${e.name}: local header disagrees with the central directory`);
    const hasDescriptor=(e.flags&8)!==0;
    if(!hasDescriptor&&(buf.readUInt32LE(l+14)!==e.crc||buf.readUInt32LE(l+18)!==e.compressed||buf.readUInt32LE(l+22)!==e.size))bad(`${e.name}: local sizes or CRC disagree`);
    const start=l+30+lNameLen+lExtra,end=start+e.compressed;
    if(end>cdOffset)bad(`${e.name}: data runs past the central directory`);
    const raw=buf.subarray(start,end);
    let data;
    if(e.method===0)data=Buffer.from(raw);
    else if(e.method===8){try{data=inflateRawSync(raw,{maxOutputLength:AGENSI_RULES.webUploadBytes*4});}catch{bad(`${e.name}: damaged compressed data`);}}
    else bad(`${e.name}: unsupported compression method ${e.method}`);
    if(data.length!==e.size)bad(`${e.name}: size mismatch`);
    if(crc32(data)!==e.crc)bad(`${e.name}: CRC mismatch`);
    if(files.has(e.name))bad(`${e.name}: duplicate entry`);
    files.set(e.name,data);
    expected=end+(hasDescriptor?(buf.readUInt32LE(end)===0x08074b50?16:12):0);
  }
  if(expected!==cdOffset)bad('unexpected data between entries and central directory');
  return {entries,files,commentLength};
}

const frontmatter=text=>{
  const m=/^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(text);if(!m)return null;
  const fields={};for(const line of m[1].split(/\r?\n/)){const f=/^([a-z_]+):\s*(.*)$/.exec(line);if(f)fields[f[1]]=f[2];}
  return fields;
};
const isText=data=>{const t=data.toString('utf8');return Buffer.from(t,'utf8').equals(data)&&!t.includes('\0');};

export function checkSubmission(buf){
  const checks=[];
  const add=(id,source,ok,detail,level='fail')=>checks.push({id,source,result:ok?'pass':level,...(detail?{detail}:{})});
  const report=()=>{const failed=checks.some(c=>c.result==='fail');return {status:failed?'submission_checks_failed':'submission_checks_pass',zip:{bytes:buf.length,sha256:createHash('sha256').update(buf).digest('hex'),files:zipInfo?.files.size??null},checks,disclaimer:'Local checks against the published Agensi packaging rules and SumAI policy. Agensi runs its own upload checks, security scan and review; passing here is not marketplace approval.'};};
  let zipInfo=null;
  try{zipInfo=readZip(buf);add('zip_structure',AGENSI,true);}
  catch(error){if(!(error instanceof ZipError))throw error;add('zip_structure',AGENSI,false,error.message);return report();}
  const names=[...zipInfo.files.keys()];
  const unsafe=names.filter(n=>!n||n.startsWith('/')||n.includes('\\')||n.split('/').includes('..')||/^[A-Za-z]:/.test(n));
  add('safe_paths',SUMAI,unsafe.length===0,unsafe.length?unsafe.slice(0,5).join(', '):undefined);
  const removed=names.filter(n=>AGENSI_RULES.removedOnUpload.test(n));
  add('no_files_agensi_removes',SUMAI,removed.length===0,removed.length?`Agensi would remove or ignore: ${removed.slice(0,5).join(', ')}`:undefined);
  const deps=names.filter(n=>AGENSI_RULES.bundledDependencies.test(n));
  add('no_bundled_dependencies',AGENSI,deps.length===0,deps.length?deps.slice(0,5).join(', '):undefined);
  const blocked=names.filter(n=>AGENSI_RULES.blockedExtensions.includes(n.split('.').pop().toLowerCase())&&n.includes('.'));
  add('no_blocked_file_types',AGENSI,blocked.length===0,blocked.length?blocked.join(', '):undefined);
  const binary=names.filter(n=>!n.endsWith('/')&&!isText(zipInfo.files.get(n)));
  add('text_only',AGENSI,binary.length===0,binary.length?`not UTF-8 text: ${binary.slice(0,5).join(', ')}`:undefined);

  // One skill: exactly one SKILL.md, at the root or inside one wrapping folder.
  const skills=names.filter(n=>/(^|\/)SKILL\.md$/.test(n));
  const top=new Set(names.map(n=>n.split('/')[0]));
  const wrapper=top.size===1&&names.every(n=>n.includes('/'))?[...top][0]+'/':'';
  const skillPath=`${wrapper}SKILL.md`;
  add('single_skill',AGENSI,skills.length===1&&skills[0]===skillPath,skills.length===1?(skills[0]===skillPath?undefined:`SKILL.md is not at the skill root: ${skills[0]}`):`${skills.length} SKILL.md files; two or more make a pack`);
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
    const imports=[...code.matchAll(/^\s*import\s[^;]*?from\s*['"]([^'"]+)['"]/gm),...code.matchAll(/^\s*import\s*['"]([^'"]+)['"]/gm)].map(m=>m[1]);
    if(imports.some(s=>!s.startsWith('node:'))||/\bimport\s*\(/.test(code)||/\brequire\s*\(/.test(code)||/readFileSync\(\s*new URL\(/.test(code))dependent.push(n);
    if(Buffer.byteLength(code)>AGENSI_RULES.scriptLogicBytesGuideline)large.push(`${n.split('/').pop()} ${Buffer.byteLength(code)}`);
  }
  add('scripts_self_contained',AGENSI,dependent.length===0,dependent.length?dependent.join(', '):`${scripts.length} scripts`);
  add('script_size_guideline',AGENSI,large.length===0,large.length?`over the 20 KB guideline: ${large.join(', ')}`:undefined,'warn');

  const leaks=[];
  for(const n of names){const t=zipInfo.files.get(n).toString('utf8');if(CREDENTIAL_PATTERNS.some(p=>p.test(t)))leaks.push(`${n}: credential-like text`);else if(LOCAL_PATH.test(t))leaks.push(`${n}: local path`);}
  add('no_credentials_or_local_paths',SUMAI,leaks.length===0,leaks.length?leaks.slice(0,5).join('; '):undefined);

  const det=zipInfo.entries.every(e=>e.method===0&&e.time===0&&e.date===((0<<9)|(1<<5)|1)&&(e.flags&8)===0&&e.extraLen===0&&e.commentLen===0)&&zipInfo.commentLength===0&&names.every((n,i)=>i===0||names[i-1]<n);
  add('deterministic_archive',SUMAI,det,det?undefined:'expected stored, sorted entries with a fixed 1980-01-01 time and no extra fields','warn');

  const infoPath=`${wrapper}BUILD-INFO.json`;
  if(zipInfo.files.has(infoPath)){
    let mismatch=[];
    try{
      const info=JSON.parse(zipInfo.files.get(infoPath).toString('utf8'));
      const recorded=[...(Array.isArray(info.scripts)?info.scripts:[]),...(Array.isArray(info.references)?info.references:[]),...(info.skill?[info.skill]:[])];
      for(const f of recorded){const d=zipInfo.files.get(wrapper+f.path);if(!d||createHash('sha256').update(d).digest('hex')!==f.sha256)mismatch.push(f.path);}
      const listed=new Set(recorded.map(f=>wrapper+f.path));
      for(const n of names)if(n!==infoPath&&!listed.has(n))mismatch.push(`${n} (not listed)`);
      if(fm?.version&&info.version!==fm.version)mismatch.push('version differs from SKILL.md');
    }catch{mismatch=['BUILD-INFO.json is not valid JSON'];}
    add('build_info_matches',SUMAI,mismatch.length===0,mismatch.length?mismatch.slice(0,5).join(', '):undefined);
  }else add('build_info_matches',SUMAI,false,'BUILD-INFO.json missing');
  return report();
}

const invokedDirectly=(()=>{try{return realpathSync(process.argv[1]??'')===realpathSync(fileURLToPath(import.meta.url));}catch{return false;}})();
if(invokedDirectly){
  const args=process.argv.slice(2);
  if(args.length!==1){console.log(JSON.stringify({status:'error',error:'usage: node agensi/check-submission.mjs <zip>'}));process.exitCode=2;}
  else{
    let buf;
    try{buf=readFileSync(args[0]);}catch{console.log(JSON.stringify({status:'error',error:'zip_unreadable'}));process.exitCode=2;}
    if(buf){const r=checkSubmission(buf);console.log(JSON.stringify(r,null,2));process.exitCode=r.status==='submission_checks_pass'?0:1;}
  }
}

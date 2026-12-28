// Deterministic Agensi distribution builder for SumAI Agent.
//
// Agensi runs each skill script by writing it, unchanged, to a temporary file and executing it;
// a script cannot read sibling files of the package. This builder therefore turns every
// buyer-facing CLI in package/scripts into ONE self-contained ES module that depends only on
// Node.js built-in modules. It is a plain source concatenation: no minification, no renaming,
// no transpilation and no third-party bundler. Every source module is wrapped in its own
// function scope, in dependency order, and the generated file lists each module's SHA-256 so
// a reviewer can trace every byte back to the single maintained source tree.
//
// Usage (from the repository root):
//   node agensi/build.mjs                 build agensi/dist/SumAI-Agent-Agensi/ and the ZIP
//   node agensi/build.mjs --out <dir>     write the tree and ZIP under <dir> (must not exist)
//
// The ZIP is byte-for-byte reproducible: entries are sorted, deterministically compressed when smaller and
// carry a fixed 1980-01-01 timestamp, and no generated file contains a time, host or git state.
import {readFileSync,writeFileSync,mkdirSync,existsSync,rmSync,realpathSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {dirname,join,resolve,relative} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {inflateRawSync} from 'node:zlib';
import {deflateFixed} from './deflate-fixed.mjs';

const HERE=dirname(fileURLToPath(import.meta.url));
const ROOT=resolve(HERE,'..');
const PACKAGE=join(ROOT,'package');
const SCRIPTS=join(PACKAGE,'scripts');

// Buyer-facing commands shipped as standalone scripts. Each keeps its source CLI contract.
export const ENTRIES=Object.freeze(['race','judge','combined','doctor','quickstart','benchmark','history','evaluate','accuracy-profile','quality-audit','judge-calibration','debate','acceptance','acceptance-batch','trace-export','resource-check','workflow-plan','workflow-session','recovery-advice','performance-monitor','claim-check','claim-review','source-check','research','agent-run','preference-profile','memory','tools','automation']);
// Package files deliberately NOT shipped, with the reason recorded in the build report.
export const EXCLUDED_SCRIPTS=Object.freeze({
  'isolated-test':'runs candidate-supplied code in a child process; candidate-code execution stays disabled for marketplace buyers',
  'workflow-journal':'requires a private durable local directory and an independently retained authentication key; isolated marketplace scripts cannot provide that trust boundary',
  'task-orchestrator':'commercial task accounting needs a signed SumAI entitlement and a local usage ledger; Agensi exposes no entitlement or quota API to bind them to a purchase (owner decision)',
  'commercial-gate':'see task-orchestrator',
  'usage-accounting':'see task-orchestrator',
  'license':'see task-orchestrator',
  'payments':'payment abstraction for a SumAI-operated backend; Agensi is merchant of record for marketplace sales',
  'host-install':'installs into local agent host folders; Agensi delivers skills through its own get_skill flow',
  'host-layout':'see host-install','host-lifecycle':'see host-install','host-remove':'see host-install','host-restore':'see host-install','host-smoke':'see host-install','host-upgrade':'see host-install','host-upgrade-status':'see host-install',
  'integrity':'verifies an extracted package tree on disk; Agensi scripts cannot read sibling files',
  'preflight':'release tooling that reads package files','test-all':'release tooling that reads package files','memory-gate':'release tooling that reads package files',
  'support-report':'reads package files','transport-profile':'reads package files','http-soak':'developer soak tool',
  'evidence-collect':'CI evidence tooling','evidence-matrix':'CI evidence tooling','evidence-pair':'CI evidence tooling','evidence-run':'CI evidence tooling',
  'memory-profile':'developer profiling tool'
});
export const REFERENCES=Object.freeze(['setup.md','providers.md','evaluation.md','evaluation-fixture.json','data-and-support.md','assistant-features.md']);

// Line endings are normalized to LF before hashing and bundling, so a checkout that converts line
// endings (for example Git on Windows) produces the same bytes. Source hashes refer to that text.
const lf=text=>text.replace(/\r\n/g,'\n');
const fail=(message)=>{const e=new Error(message);e.code='agensi_build_failed';throw e;};
const sha256=data=>createHash('sha256').update(data).digest('hex');
const ident=name=>'__sumai_'+name.replace(/-/g,'_');
const nodeIdent=spec=>'__node_'+spec.slice(5).replace(/[^a-z0-9]/gi,'_');

const IMPORT_NAMED=/^import \{([^}]*)\} from '([^']+)';$/;
const IMPORT_NS=/^import \* as ([A-Za-z_$][\w$]*) from '(node:[a-z_/]+)';$/;
const EXPORT_DECL=/^export (async function\*?|function\*?|const) ([A-Za-z_$][\w$]*)/;

function bindings(list,file){
  return list.split(',').map(s=>s.trim()).filter(Boolean).map(part=>{
    const m=/^([A-Za-z_$][\w$]*)(?: as ([A-Za-z_$][\w$]*))?$/.exec(part);
    if(!m)fail(`unsupported import binding "${part}" in ${file}`);
    return {imported:m[1],local:m[2]??m[1]};
  });
}

// Parse one source module with deliberately strict rules: anything the transformation does not
// fully understand stops the build instead of being rewritten approximately.
export function parseModule(name,source){
  const file=`scripts/${name}.mjs`;
  const text=source.replace(/^\uFEFF/,'');
  if(/__sumai_|__node_/.test(text))fail(`${file} uses a reserved bundle identifier prefix`);
  if(/\brequire\s*\(/.test(text))fail(`${file} uses require()`);
  const imports=[],nodeImports=[],exports=[],body=[];
  for(const line of text.split('\n')){
    if(/^\s*import[\s{*]/.test(line)){
      let m=IMPORT_NAMED.exec(line);
      if(m){const b=bindings(m[1],file);if(m[2].startsWith('./')){const dep=/^\.\/([a-z0-9-]+)\.mjs$/.exec(m[2]);if(!dep)fail(`unsupported relative import ${m[2]} in ${file}`);imports.push({dep:dep[1],bindings:b});}else if(m[2].startsWith('node:'))nodeImports.push({spec:m[2],bindings:b});else fail(`non-built-in dependency ${m[2]} in ${file}`);continue;}
      m=IMPORT_NS.exec(line);
      if(m){nodeImports.push({spec:m[2],namespace:m[1]});continue;}
      fail(`unsupported import statement in ${file}: ${line.slice(0,80)}`);
    }
    // A declaration may follow the closing brace of the previous one on the same line ("}export").
    const lead=/^(\s*\}?)export\b/.exec(line);
    if(lead){
      const rest=line.slice(lead[1].length);
      const m=EXPORT_DECL.exec(rest);
      if(!m)fail(`unsupported export statement in ${file}: ${line.slice(0,80)}`);
      exports.push(m[2]);body.push(lead[1]+rest.slice('export '.length));continue;
    }
    body.push(line);
  }
  const joined=body.join('\n');
  if(/(^|[;}\s])export\s+(async|function|const|let|var|class|default|\{|\*)/m.test(joined.replace(/\/\/[^\n]*/g,'')))fail(`${file} has an export the builder cannot transform`);
  if(/\bimport\s*\(/.test(joined))fail(`${file} uses a dynamic import`);
  const metaUses=joined.match(/import\.meta[^\n]{0,24}/g)??[];
  if(metaUses.some(u=>!u.startsWith('import.meta.url)')))fail(`${file} uses import.meta for something other than its main-module check`);
  if(metaUses.length&&!/isMainModule\(import\.meta\.url\)/.test(joined))fail(`${file} reads import.meta.url outside isMainModule()`);
  if((joined.match(/import\.meta\.url/g)??[]).length!==(joined.match(/isMainModule\(import\.meta\.url\)/g)??[]).length)fail(`${file} reads import.meta.url outside isMainModule()`);
  return {name,file,sha256:sha256(source),imports,nodeImports,exports,body:joined};
}

function load(name,cache){
  if(cache.has(name))return cache.get(name);
  const path=join(SCRIPTS,name+'.mjs');
  if(!existsSync(path))fail(`missing source module scripts/${name}.mjs`);
  const parsed=parseModule(name,lf(readFileSync(path,'utf8')));
  cache.set(name,parsed);
  return parsed;
}

// Depth-first post-order gives each module after all of its dependencies; cycles stop the build.
function order(entry,cache){
  const out=[],state=new Map();
  const visit=(name,trail)=>{
    if(state.get(name)==='done')return;
    if(state.get(name)==='active')fail(`import cycle: ${[...trail,name].join(' -> ')}`);
    state.set(name,'active');
    const m=load(name,cache);
    for(const i of m.imports){const dep=load(i.dep,cache);for(const b of i.bindings)if(!dep.exports.includes(b.imported))fail(`${m.file} imports missing export ${b.imported} from scripts/${i.dep}.mjs`);visit(i.dep,[...trail,name]);}
    state.set(name,'done');out.push(m);
  };
  visit(entry,[]);
  return out;
}

const destructure=list=>'{'+list.map(b=>b.imported===b.local?b.local:`${b.imported}:${b.local}`).join(',')+'}';

export function bundle(entry,{version,cache=new Map()}={}){
  if(EXCLUDED_SCRIPTS[entry])fail(`scripts/${entry}.mjs is excluded from the Agensi distribution`);
  const modules=order(entry,cache);
  const banned=modules.filter(m=>EXCLUDED_SCRIPTS[m.name]&&!['main-module'].includes(m.name));
  if(banned.length)fail(`scripts/${entry}.mjs depends on excluded module(s): ${banned.map(m=>m.name).join(', ')}`);
  const specs=[...new Set(modules.flatMap(m=>m.nodeImports.map(n=>n.spec)))].sort();
  const lines=[];
  lines.push(`// SumAI Agent ${version}: standalone "scripts/${entry}.mjs" for Agensi.`);
  lines.push('// GENERATED by agensi/build.mjs from the SumAI Agent source tree. Do not edit this file; edit the');
  lines.push('// listed source modules and rebuild. Self-contained: it imports only Node.js built-in modules and');
  lines.push('// reads no other file of the skill package. Requires Node.js 22 or newer. Not minified.');
  lines.push('// Source modules in load order (path, SHA-256 of the LF-normalized source file):');
  for(const m of modules)lines.push(`//   ${m.file} ${m.sha256}`);
  lines.push('');
  for(const spec of specs)lines.push(`import * as ${nodeIdent(spec)} from '${spec}';`);
  for(const m of modules){
    const isEntry=m.name===entry;
    lines.push('');
    lines.push(`// ===== ${m.file} =====`);
    lines.push(`const ${ident(m.name)}=await (async()=>{`);
    for(const n of m.nodeImports)lines.push(n.namespace?`const ${n.namespace}=${nodeIdent(n.spec)};`:`const ${destructure(n.bindings)}=${nodeIdent(n.spec)};`);
    for(const i of m.imports)lines.push(`const ${destructure(i.bindings)}=${ident(i.dep)};`);
    // Only the entry module may run its command-line main block.
    lines.push(isEntry?m.body:m.body.replace(/isMainModule\(import\.meta\.url\)/g,'false'));
    lines.push(`return Object.freeze({${m.exports.join(',')}});`);
    lines.push('})();');
  }
  const entryModule=modules[modules.length-1];
  if(entryModule.exports.length){lines.push('');lines.push(`export const {${entryModule.exports.join(',')}}=${ident(entry)};`);}
  const code=lines.join('\n')+'\n';
  if(/from '\.\//.test(code))fail(`bundle for ${entry} still has a relative import`);
  return {entry,code,modules:modules.map(m=>({file:m.file,sha256:m.sha256}))};
}

function releaseVersion(){
  const m=/version:'([^']+)'/.exec(readFileSync(join(SCRIPTS,'release-info.mjs'),'utf8'));
  if(!m)fail('cannot read release version');
  return m[1];
}

// ---- deterministic ZIP (fixed-code DEFLATE or stored, fixed timestamps) ----
const CRC_TABLE=(()=>{const t=new Uint32Array(256);for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=c&1?0xEDB88320^(c>>>1):c>>>1;t[n]=c>>>0;}return t;})();
export function crc32(buf){let c=0xFFFFFFFF;for(const b of buf)c=CRC_TABLE[(c^b)&0xFF]^(c>>>8);return (c^0xFFFFFFFF)>>>0;}
export function zip(files,{compression="stored"}={}){
  if(!["stored","fixed"].includes(compression))fail("invalid ZIP compression mode");
  const names=Object.keys(files).sort();
  const DOS_TIME=0,DOS_DATE=(0<<9)|(1<<5)|1; // 1980-01-01 00:00:00
  const locals=[],centrals=[];let offset=0;
  for(const name of names){
    if(!/^[A-Za-z0-9._\-/]+$/.test(name)||name.startsWith('/')||name.includes('..'))fail(`unsafe ZIP entry name ${name}`);
    const data=Buffer.from(files[name]);const nameBuf=Buffer.from(name,'utf8');const crc=crc32(data);
    const coded=compression==='fixed'?deflateFixed(data):data;
    const method=coded.length<data.length?8:0,body=method===8?coded:data;
    const local=Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50,0);local.writeUInt16LE(20,4);local.writeUInt16LE(0x0800,6);local.writeUInt16LE(method,8);
    local.writeUInt16LE(DOS_TIME,10);local.writeUInt16LE(DOS_DATE,12);local.writeUInt32LE(crc,14);
    local.writeUInt32LE(body.length,18);local.writeUInt32LE(data.length,22);local.writeUInt16LE(nameBuf.length,26);local.writeUInt16LE(0,28);
    const central=Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50,0);central.writeUInt16LE(20,4);central.writeUInt16LE(20,6);central.writeUInt16LE(0x0800,8);central.writeUInt16LE(method,10);
    central.writeUInt16LE(DOS_TIME,12);central.writeUInt16LE(DOS_DATE,14);central.writeUInt32LE(crc,16);
    central.writeUInt32LE(body.length,20);central.writeUInt32LE(data.length,24);central.writeUInt16LE(nameBuf.length,28);
    central.writeUInt16LE(0,30);central.writeUInt16LE(0,32);central.writeUInt16LE(0,34);central.writeUInt16LE(0,36);central.writeUInt32LE(0,38);central.writeUInt32LE(offset,42);
    locals.push(local,nameBuf,body);centrals.push(central,nameBuf);
    offset+=local.length+nameBuf.length+body.length;
  }
  const centralSize=centrals.reduce((n,b)=>n+b.length,0);
  const end=Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(names.length,8);end.writeUInt16LE(names.length,10);end.writeUInt32LE(centralSize,12);end.writeUInt32LE(offset,16);
  return Buffer.concat([...locals,...centrals,end]);
}
// Minimal reader for builder-produced archives; independent checker is stricter.
export function unzip(buf){
  const out=Object.create(null);let p=0;
  while(buf.readUInt32LE(p)===0x04034b50){
    const method=buf.readUInt16LE(p+8),size=buf.readUInt32LE(p+18),nameLen=buf.readUInt16LE(p+26),extra=buf.readUInt16LE(p+28);
    if(method!==0&&method!==8)fail('unexpected compression method');
    const name=buf.subarray(p+30,p+30+nameLen).toString('utf8');const start=p+30+nameLen+extra;
    const raw=buf.subarray(start,start+size),expanded=buf.readUInt32LE(p+22);
    const data=method===8?inflateRawSync(raw,{maxOutputLength:Math.max(1,expanded)}):raw;
    if(data.length!==expanded||crc32(data)!==buf.readUInt32LE(p+14))fail(`CRC or size mismatch for ${name}`);
    out[name]=Buffer.from(data);p=start+size;
  }
  return out;
}

export function buildDistribution(){
  const version=releaseVersion();
  const cache=new Map();
  const files={};
  const scripts=[];
  for(const entry of ENTRIES){
    const b=bundle(entry,{version,cache});
    files[`scripts/${entry}.mjs`]=b.code;
    scripts.push({path:`scripts/${entry}.mjs`,bytes:Buffer.byteLength(b.code),sha256:sha256(b.code),sourceModules:b.modules});
  }
  const template=lf(readFileSync(join(HERE,'SKILL.md'),'utf8'));
  if(!template.includes('{{VERSION}}'))fail('agensi/SKILL.md template lacks {{VERSION}}');
  files['SKILL.md']=template.replaceAll('{{VERSION}}',version);
  for(const ref of REFERENCES)files[`references/${ref}`]=lf(readFileSync(join(PACKAGE,'references',ref),'utf8'));
  const sourceFiles=[...cache.values()].map(m=>({file:m.file,sha256:m.sha256})).sort((a,b)=>a.file.localeCompare(b.file));
  const info={schemaVersion:1,product:'SumAI Agent',version,distribution:'agensi',builder:'agensi/build.mjs',reproducible:'sorted deterministic fixed-code DEFLATE or stored ZIP entries, fixed 1980-01-01 timestamps, no build time, host or git state',runtime:'Node.js 22 or newer; built-in modules only',scripts,sourceModules:sourceFiles,skillTemplateSha256:sha256(template),skill:{path:'SKILL.md',sha256:sha256(files['SKILL.md'])},references:REFERENCES.map(r=>({path:`references/${r}`,sha256:sha256(files[`references/${r}`])})),excludedScripts:EXCLUDED_SCRIPTS};
  files['BUILD-INFO.json']=JSON.stringify(info,null,2)+'\n';
  for(const [name,content] of Object.entries(files))if(content.includes('\r'))fail(`${name} contains carriage returns`);
  const archive=zip(files,{compression:"fixed"});
  return {version,files,archive,sha256:sha256(archive),info};
}

function writeOut(dist,outDir){
  const tree=join(outDir,'SumAI-Agent-Agensi');
  for(const [name,content] of Object.entries(dist.files)){const p=join(tree,name);mkdirSync(dirname(p),{recursive:true});writeFileSync(p,content);}
  writeFileSync(join(outDir,'SumAI-Agent-Agensi.zip'),dist.archive);
  writeFileSync(join(outDir,'SumAI-Agent-Agensi.zip.sha256'),`${dist.sha256}  SumAI-Agent-Agensi.zip\n`);
}

function syntaxCheck(dist){
  for(const name of Object.keys(dist.files).filter(n=>n.endsWith('.mjs'))){
    const r=spawnSync(process.execPath,['--check','--input-type=module'],{input:dist.files[name],encoding:'utf8'});
    if(r.status!==0)fail(`${name} failed node --check: ${r.stderr.slice(0,300)}`);
  }
}

const invokedDirectly=()=>{try{return Boolean(process.argv[1])&&realpathSync(resolve(process.argv[1]))===realpathSync(fileURLToPath(import.meta.url));}catch{return false;}};
if(invokedDirectly()){
  try{
    const args=process.argv.slice(2);
    let outDir=join(HERE,'dist');
    if(args.length===2&&args[0]==='--out'){outDir=resolve(args[1]);if(existsSync(outDir))fail('output directory already exists');}
    else if(args.length!==0)fail('usage: node agensi/build.mjs [--out <new-dir>]');
    else if(existsSync(outDir))rmSync(outDir,{recursive:true,force:true});
    const dist=buildDistribution();
    syntaxCheck(dist);
    writeOut(dist,outDir);
    const largest=Math.max(...dist.info.scripts.map(s=>s.bytes));
    console.log(JSON.stringify({status:'built',version:dist.version,zip:relative(process.cwd(),join(outDir,'SumAI-Agent-Agensi.zip')),sha256:dist.sha256,bytes:dist.archive.length,files:Object.keys(dist.files).length,scripts:dist.info.scripts.length,largestScriptBytes:largest},null,2));
  }catch(e){console.error(e.message);process.exitCode=1;}
}

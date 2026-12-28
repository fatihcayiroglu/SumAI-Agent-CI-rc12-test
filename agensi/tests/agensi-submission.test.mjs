// The pre-submission checker reads ZIPs with its own parser and applies the published Agensi
// packaging rules. These tests run it on the release ZIP and on broken archives.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync,writeFileSync,mkdtempSync,truncateSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {join,dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {deflateRawSync,inflateRawSync,crc32} from 'node:zlib';
import {buildDistribution,zip} from '../build.mjs';
import {checkSubmission,readZip,readArchiveFile,readChecksumFile,AGENSI_RULES,ZIP_SAFETY} from '../check-submission.mjs';
import {deflateFixed} from '../deflate-fixed.mjs';
import {auditArtifact,auditRelease} from '../release-audit.mjs';

const ROOT=resolve(dirname(fileURLToPath(import.meta.url)),'..','..');
const dist=buildDistribution();
const result=(report,id)=>report.checks.find(c=>c.id===id)?.result;
const withFiles=(edit)=>{const files={...dist.files};edit(files);return zip(files);};

test('the committed release ZIP passes every check; only the script-size guideline warns',()=>{
  const r=checkSubmission(readFileSync(join(ROOT,'agensi','release','SumAI-Agent-Agensi.zip')));
  assert.equal(r.status,'submission_checks_pass');
  assert.deepEqual(r.checks.filter(c=>c.result!=='pass').map(c=>c.id),['script_size_guideline']);
  assert.ok(r.checks.every(c=>['agensi_docs','sumai_policy'].includes(c.source)));
  assert.match(r.disclaimer,/not marketplace approval/);
});

test('the independent reader agrees with the build file by file',()=>{
  const {files}=readZip(dist.archive);
  assert.deepEqual([...files.keys()].sort(),Object.keys(dist.files).sort());
  for(const [n,d] of files)assert.ok(Buffer.from(dist.files[n]).equals(d),n);
});

test('damaged or malformed archives are refused',()=>{
  const flipped=Buffer.from(dist.archive);flipped[200]^=1;
  assert.equal(result(checkSubmission(flipped),'zip_structure'),'fail');
  assert.equal(result(checkSubmission(dist.archive.subarray(0,dist.archive.length-5)),'zip_structure'),'fail');
  assert.equal(result(checkSubmission(Buffer.concat([dist.archive,Buffer.from('x')])),'zip_structure'),'fail');
  assert.equal(result(checkSubmission(Buffer.from('not a zip at all, just text....')),'zip_structure'),'fail');
});

test('a deflated archive from another tool is read, and only reported as non-deterministic',()=>{
  // Hand-made single-entry deflate ZIP, as a re-zipped upload would be.
  const files={...dist.files};
  const names=Object.keys(files).sort();const locals=[],centrals=[];let offset=0;
  for(const name of names){
    const data=Buffer.from(files[name]),comp=deflateRawSync(data),nb=Buffer.from(name);
    const l=Buffer.alloc(30);l.writeUInt32LE(0x04034b50,0);l.writeUInt16LE(20,4);l.writeUInt16LE(0x0800,6);l.writeUInt16LE(8,8);l.writeUInt16LE(0x6000,10);l.writeUInt16LE(0x5a91,12);l.writeUInt32LE(crc32(data),14);l.writeUInt32LE(comp.length,18);l.writeUInt32LE(data.length,22);l.writeUInt16LE(nb.length,26);
    const c=Buffer.alloc(46);c.writeUInt32LE(0x02014b50,0);c.writeUInt16LE(20,4);c.writeUInt16LE(20,6);c.writeUInt16LE(0x0800,8);c.writeUInt16LE(8,10);c.writeUInt16LE(0x6000,12);c.writeUInt16LE(0x5a91,14);c.writeUInt32LE(crc32(data),16);c.writeUInt32LE(comp.length,20);c.writeUInt32LE(data.length,24);c.writeUInt16LE(nb.length,28);c.writeUInt32LE(offset,42);
    locals.push(l,nb,comp);centrals.push(c,nb);offset+=30+nb.length+comp.length;
  }
  const cd=Buffer.concat(centrals),end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(names.length,8);end.writeUInt16LE(names.length,10);end.writeUInt32LE(cd.length,12);end.writeUInt32LE(offset,16);
  const r=checkSubmission(Buffer.concat([...locals,cd,end]));
  assert.equal(r.status,'submission_checks_pass');
  assert.equal(result(r,'deterministic_archive'),'warn');
});

test('packaging rule violations fail with the rule that was broken',()=>{
  const cases=[
    ['single_skill',f=>{f['extra/SKILL.md']='---\nname: x\ndescription: y\n---\n';}],
    ['skill_frontmatter',f=>{f['SKILL.md']=f['SKILL.md'].replace(/^name: .*$/m,'title: sumai');}],
    ['no_blocked_file_types',f=>{f['scripts/helper.wasm']='text';}],
    ['no_bundled_dependencies',f=>{f['node_modules/a/index.js']='export {};';}],
    ['no_files_agensi_removes',f=>{f['references/.DS_Store']='x';}],
    ['text_only',f=>{f['references/blob.json']=Buffer.from([0xff,0xfe,0x00,0x01]);}],
    ['scripts_self_contained',f=>{f['scripts/race.mjs']="import {x} from './shared.mjs';\n"+f['scripts/race.mjs'];}],
    ['scripts_self_contained',f=>{f['scripts/race.mjs']+="\nconst m=await import('node:fs');\n";}],
    ['no_credentials_or_local_paths',f=>{f['references/setup.md']+='\nkey sk-ant-api03-AAAAAAAAAAAAAAAA\n';}],
    ['no_credentials_or_local_paths',f=>{f['references/setup.md']+='\nbuilt in /home/builder/sumai\n';}],
    ['no_template_placeholders',f=>{f['SKILL.md']+='\n{{VERSION}}\n';}],
    ['build_info_matches',f=>{f['references/setup.md']+='\nedited after the build\n';}],
    ['build_info_matches',f=>{f['references/new.md']='# not recorded\n';}]
  ];
  for(const [id,edit] of cases){
    const r=checkSubmission(withFiles(edit));
    assert.equal(r.status,'submission_checks_failed',id);
    assert.equal(result(r,id),'fail',`${id} should fail`);
  }
});

test('size and count limits follow the published numbers',()=>{
  assert.equal(AGENSI_RULES.agentUploadFiles,100);assert.equal(AGENSI_RULES.webUploadFiles,1000);
  assert.equal(AGENSI_RULES.buyerOtherFiles,200);assert.equal(AGENSI_RULES.buyerChars,6_000_000);
  const many=n=>withFiles(f=>{for(let i=0;i<n;i++)f[`references/r${String(i).padStart(4,'0')}.md`]='x\n';});
  const r101=checkSubmission(many(90));
  assert.equal(result(r101,'agent_upload_limits'),'warn');assert.equal(result(r101,'buyer_delivery_limits'),'pass');
  const r201=checkSubmission(many(190));
  assert.equal(result(r201,'buyer_delivery_limits'),'fail');assert.equal(result(r201,'web_upload_limits'),'pass');
  const big=checkSubmission(withFiles(f=>{f['references/big.md']='a'.repeat(6_000_001);}));
  assert.equal(result(big,'buyer_delivery_limits'),'fail');assert.equal(result(big,'agent_upload_limits'),'warn');
});

test('the CLI prints the report and sets its exit code',()=>{
  const ok=spawnSync(process.execPath,[join(ROOT,'agensi','check-submission.mjs'),join(ROOT,'agensi','release','SumAI-Agent-Agensi.zip')],{encoding:'utf8',windowsHide:true});
  assert.equal(ok.status,0,ok.stdout);assert.equal(JSON.parse(ok.stdout).status,'submission_checks_pass');
  const missing=spawnSync(process.execPath,[join(ROOT,'agensi','check-submission.mjs'),join(ROOT,'agensi','no-such.zip')],{encoding:'utf8',windowsHide:true});
  assert.equal(missing.status,2);assert.equal(JSON.parse(missing.stdout).error,'zip_unreadable');
  const usage=spawnSync(process.execPath,[join(ROOT,'agensi','check-submission.mjs')],{encoding:'utf8',windowsHide:true});
  assert.equal(usage.status,2);
});

// Independent fixture writer for adverse layouts and descriptor variants.
// Does not reuse the production writer for fields under test.
function fixtureZip(entries){
  const locals=[],centrals=[];let offset=0;
  for(const e of entries){
    const data=Buffer.from(e.data??'x'),method=e.method??0;
    const raw=e.raw??(method===8?deflateRawSync(data):data),name=Buffer.from(e.name??'sample.txt');
    const localName=Buffer.from(e.localName??name),extra=Buffer.from(e.extra??[]),localExtra=Buffer.from(e.localExtra??[]);
    const hasDescriptor=e.descriptor!==undefined,flags=e.flags??(0x800|(hasDescriptor?8:0));
    const size=e.size??data.length,crc=e.crc??crc32(data),compressed=e.compressed??raw.length;
    const l=Buffer.alloc(30);l.writeUInt32LE(0x04034b50,0);l.writeUInt16LE(e.localVersion??e.version??20,4);
    l.writeUInt16LE(e.localFlags??flags,6);l.writeUInt16LE(e.localMethod??method,8);l.writeUInt16LE(e.localTime??0,10);l.writeUInt16LE(33,12);
    const local=e.localValues??(hasDescriptor?[0,0,0]:[crc,compressed,size]);
    local.forEach((v,i)=>l.writeUInt32LE(v,14+i*4));l.writeUInt16LE(localName.length,26);l.writeUInt16LE(localExtra.length,28);
    let descriptor=Buffer.alloc(0);
    if(hasDescriptor){
      const signed=e.descriptor!=='unsigned';descriptor=Buffer.alloc(signed?16:12);
      if(signed)descriptor.writeUInt32LE(e.descriptorSignature??0x08074b50,0);
      (e.descriptorValues??[crc,compressed,size]).forEach((v,i)=>descriptor.writeUInt32LE(v,(signed?4:0)+i*4));
      if(e.shortDescriptor)descriptor=descriptor.subarray(0,-1);
    }
    const c=Buffer.alloc(46);c.writeUInt32LE(0x02014b50,0);c.writeUInt16LE(20,4);c.writeUInt16LE(e.version??20,6);
    c.writeUInt16LE(flags,8);c.writeUInt16LE(method,10);c.writeUInt16LE(0,12);c.writeUInt16LE(33,14);
    c.writeUInt32LE(crc,16);c.writeUInt32LE(compressed,20);c.writeUInt32LE(size,24);c.writeUInt16LE(name.length,28);
    c.writeUInt16LE(extra.length,30);c.writeUInt16LE(e.disk??0,34);c.writeUInt32LE(e.attributes??0,38);c.writeUInt32LE(offset,42);
    locals.push(l,localName,localExtra,raw,descriptor);centrals.push(c,name,extra);
    offset+=l.length+localName.length+localExtra.length+raw.length+descriptor.length;
  }
  const cd=Buffer.concat(centrals),end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50,0);
  end.writeUInt16LE(entries.length,8);end.writeUInt16LE(entries.length,10);end.writeUInt32LE(cd.length,12);end.writeUInt32LE(offset,16);
  return Buffer.concat([...locals,cd,end]);
}
const rejected=entries=>assert.throws(()=>readZip(fixtureZip(entries)));
function pseudoRandom(n){
  let seed=0x12345678;return Buffer.from(Array.from({length:n},()=>{seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;return seed&255;}));
}
const sha=b=>createHash('sha256').update(b).digest('hex');
const checksum=b=>sha(b)+'  SumAI-Agent-Agensi.zip\n';

test('fixed encoder round-trips empty, every byte, random and long repeated inputs',()=>{
  const values=[Buffer.alloc(0),Buffer.from(Array.from({length:256},(_,i)=>i)),pseudoRandom(100000),Buffer.alloc(100000,88),Buffer.from('Türkçe\n日本語\nمرحبا\n'.repeat(1000))];
  for(const data of values){
    const encoded=deflateFixed(data);
    assert.deepEqual(inflateRawSync(encoded),data);
    assert.deepEqual(deflateFixed(data),encoded);
    assert.equal(encoded[0]&7,3,'one deterministic final fixed block');
  }
  assert.equal(deflateFixed(Buffer.alloc(0)).toString('hex'),'0300');
});
test('fixed compressor handles overlapping matches and the 32 KiB window boundary',()=>{
  const prefix=pseudoRandom(32768),data=Buffer.concat([prefix,prefix,Buffer.from('abc'.repeat(70000)),prefix]);
  const encoded=deflateFixed(data);
  assert.deepEqual(inflateRawSync(encoded),data);assert.ok(encoded.length<data.length*.55);
});
test('fixed compressor validates input without hidden compression choices',()=>{
  assert.throws(()=>deflateFixed('text'),/invalid_deflate_input/);
  assert.throws(()=>zip({'x.txt':'x'},{compression:'unexpected'}),/invalid ZIP compression mode/);
  const z=readZip(zip({'empty.txt':'','tiny.txt':'x','repeated.txt':'abcd'.repeat(1000),'random.txt':pseudoRandom(4096)},{compression:'fixed'}));
  assert.deepEqual(z.entries.map(e=>[e.name,e.method]),[['empty.txt',0],['random.txt',0],['repeated.txt',8],['tiny.txt',0]]);
});
test('release compression saves at least half of the exact stored equivalent without changing file bytes',()=>{
  const stored=zip(dist.files);
  assert.ok(dist.archive.length<stored.length/2);
  const z=readZip(dist.archive);
  assert.ok(z.entries.some(e=>e.method===8));
  assert.equal(z.totalExpanded,Object.values(dist.files).reduce((n,v)=>n+Buffer.byteLength(v),0));
  for(const [name,data] of z.files)assert.deepEqual(data,Buffer.from(dist.files[name]));
});
test('signed and unsigned standard descriptors are verified independently',()=>{
  for(const descriptor of ['signed','unsigned']){
    const z=readZip(fixtureZip([{name:'data.txt',data:'fixture'.repeat(100),method:8,descriptor}]));
    assert.equal(z.files.get('data.txt').toString(),'fixture'.repeat(100));
  }
});
test('bad descriptor signatures, CRCs, sizes and length are refused',()=>{
  for(const change of [{descriptorSignature:0},{descriptorValues:[0,4,1]},{descriptorValues:[crc32(Buffer.from('x')),2,1]},{shortDescriptor:true}])
    rejected([{descriptor:'signed',...change}]);
});
test('false descriptor placeholders and gaps without descriptor are refused',()=>{
  rejected([{descriptor:'unsigned',localValues:[123,0,0]}]);
  rejected([{data:'x',raw:Buffer.from('xy'),compressed:1}]);
});
test('local/central timestamp, version, method, flags and filename disagreements fail',()=>{
  for(const change of [{localTime:1},{localVersion:10},{localMethod:8},{localFlags:0},{localName:'other.txt'},{localValues:[0,1,1]}])
    rejected([change]);
});
test('unsupported compression, ZIP versions, spanning, encryption and reserved flags fail',()=>{
  for(const change of [{method:12},{version:45},{version:9},{method:8,version:10},{disk:1},{flags:0x801},{flags:0x840},{flags:0x802}])
    rejected([change]);
});
test('invalid UTF-8 and unmarked international filename bytes fail without replacement aliases',()=>{
  rejected([{name:Buffer.from([0xff,0x61]),flags:0x800}]);
  rejected([{name:Buffer.from([0xc3,0xa9,0x2e,0x6d,0x64]),flags:0}]);
  rejected([{name:'a\0b'}]);
});
test('portable archive paths reject traversal, empty components and Windows special names',()=>{
  for(const name of ['../x','/root','x/../y','x//y','./x','a\\b','C:/x','x.','COM1.txt','nul','a/CON','a b','a/','x/a.']){
    if(name==='a/')continue; // valid explicit empty directory is tested separately
    rejected([{name}]);
  }
});
test('case-folded prefix aliases, duplicate names and file/directory conflicts are refused',()=>{
  for(const paths of [['a.txt','a.txt'],['A.txt','a.txt'],['A/x','a/y'],['a','a/x'],['a/x','a'],['a/','a']])
    rejected(paths.map(name=>({name,data:name.endsWith('/')?'':'x'})));
});
test('special file modes and conflicting directory attributes refuse before extraction',()=>{
  for(const e of [{attributes:0xa1ff0000},{attributes:0x21ff0000},{attributes:0x41ff0000},{attributes:0x10},{attributes:0x08},{name:'dir/',data:'not-empty'},{name:'dir/',data:'',attributes:0x81ff0000}])
    rejected([e]);
  const z=readZip(fixtureZip([{name:'dir/',data:'',attributes:0x41ff0010},{name:'dir/x',attributes:0x81a40000}]));
  assert.equal(z.files.get('dir/x').toString(),'x');
});
test('extra fields are framed and alternate path/ZIP64 semantics are refused',()=>{
  const safe=Buffer.from([0x55,0x54,1,0,0]); // extended timestamp with zero flags
  assert.equal(readZip(fixtureZip([{extra:safe,localExtra:safe}])).files.size,1);
  for(const extra of [Buffer.from([0x55,0x54]),Buffer.from([0x55,0x54,2,0,0]),Buffer.from([0x75,0x70,0,0]),Buffer.from([1,0,0,0]),Buffer.concat([safe,safe])]){
    rejected([{extra}]);rejected([{localExtra:extra}]);
  }
});
test('decompression refuses trailing streams, false expanded lengths and stored size mismatches',()=>{
  const data=Buffer.from('x'.repeat(1000)),compressed=deflateRawSync(data);
  rejected([{data,method:8,raw:Buffer.concat([compressed,Buffer.from([0])])}]);
  rejected([{data,method:8,raw:Buffer.concat([compressed,compressed])}]);
  rejected([{data,method:8,size:10}]);
  rejected([{data,method:8,size:2000}]);
  rejected([{data,method:0,size:10}]);
});
test('expanded size and aggregate size limits apply before inflating entries',()=>{
  rejected([{method:8,size:ZIP_SAFETY.maxEntryBytes+1}]);
  const claimed=ZIP_SAFETY.maxEntryBytes;
  const entries=Array.from({length:4},(_,i)=>({name:'x'+i,method:8,size:claimed}));
  assert.throws(()=>readZip(fixtureZip(entries)),/expanded ZIP size limit exceeded/);
});
test('bounded file reader refuses oversized sparse files and non-archive input',()=>{
  const dir=mkdtempSync(join(tmpdir(),'sumai-zip-'));
  try{
    const path=join(dir,'large.zip');writeFileSync(path,'x');truncateSync(path,AGENSI_RULES.webUploadBytes+1);
    assert.throws(()=>readArchiveFile(path),/archive file size or type invalid/);
    writeFileSync(path,dist.archive);assert.deepEqual(readArchiveFile(path),dist.archive);
    assert.throws(()=>readArchiveFile(dir));
    assert.throws(()=>readChecksumFile(path),/archive file size or type invalid/);
    writeFileSync(path,checksum(dist.archive));assert.equal(readChecksumFile(path),checksum(dist.archive));
  }finally{rmSync(dir,{recursive:true,force:true});}
});
test('central entry count and central variable-length bounds are checked',()=>{
  const many=zip(Object.fromEntries(Array.from({length:1001},(_,i)=>['x'+i,''])));
  assert.throws(()=>readZip(many),/entry count limit/);
  const z=fixtureZip([{}]),end=z.length-22,cd=z.readUInt32LE(end+16);
  z.writeUInt16LE(65535,cd+28);assert.throws(()=>readZip(z),/central directory metadata/);
});
test('duplicate or malformed frontmatter and nested case-variant skill fail checks',()=>{
  const cases=[
    ['skill_frontmatter',f=>{f['SKILL.md']=f['SKILL.md'].replace('name: sumai-agent','name: sumai-agent\nname: other');}],
    ['skill_frontmatter',f=>{f['SKILL.md']=f['SKILL.md'].replace('name: sumai-agent','name: sumai-agent\n"name": other');}],
    ['skill_frontmatter',f=>{f['SKILL.md']=f['SKILL.md'].replace('name: sumai-agent','name: sumai-agent\n<<: *other');}],
    ['single_skill',f=>{f['extra/skill.md']='---\nname: x\ndescription: y\n---\n';}]
  ];
  for(const [id,edit] of cases)assert.equal(result(checkSubmission(withFiles(edit)),id),'fail');
});
const withInfo=edit=>withFiles(f=>{const info=JSON.parse(f['BUILD-INFO.json']);edit(info,f);f['BUILD-INFO.json']=JSON.stringify(info);});
test('build inventory refuses duplicate JSON keys and unknown schema fields',()=>{
  assert.equal(result(checkSubmission(withFiles(f=>{f['BUILD-INFO.json']=f['BUILD-INFO.json'].replace('"schemaVersion": 1','"schemaVersion": 1, "schemaVersion": 1');})),'build_info_matches'),'fail');
  assert.equal(result(checkSubmission(withInfo(i=>{i.extra=true;})),'build_info_matches'),'fail');
});
test('build inventory refuses duplicate file records, wrong bytes and missing entries',()=>{
  for(const change of [i=>i.scripts.push(i.scripts[0]),i=>i.references.push(i.references[0]),i=>i.scripts[0].bytes++,i=>i.scripts.pop(),i=>{i.skill.path='references/setup.md';}])
    assert.equal(result(checkSubmission(withInfo(change)),'build_info_matches'),'fail');
});
test('build provenance rejects wrong hashes, duplicate modules, unclaimed modules and excluded code',()=>{
  for(const change of [
    i=>{i.sourceModules[0].sha256='0'.repeat(64);},
    i=>i.sourceModules.push(i.sourceModules[0]),
    i=>i.sourceModules.push({file:'scripts/unclaimed.mjs',sha256:'0'.repeat(64)}),
    i=>i.scripts[0].sourceModules.push(i.scripts[0].sourceModules[0]),
    i=>{i.scripts[0].sourceModules.reverse();},
    i=>{delete i.excludedScripts['isolated-test'];}
  ])assert.equal(result(checkSubmission(withInfo(change)),'build_info_matches'),'fail');
});
test('rehashed script with misleading provenance header still fails internal consistency',()=>{
  const z=withInfo((i,f)=>{
    const s=i.scripts[0],path=s.path;
    f[path]=f[path].replace(/^\/\/   scripts\/[a-z-]+\.mjs [a-f0-9]{64}$/m,'// removed source trace');
    s.bytes=Buffer.byteLength(f[path]);s.sha256=sha(f[path]);
  });
  assert.equal(result(checkSubmission(z),'build_info_matches'),'fail');
});
test('script checker catches nonbuiltin imports and relative reexports',()=>{
  for(const code of ["import * as nope from 'node:no-such-builtin';\n","export { x } from './missing.mjs';\n"])
    assert.equal(result(checkSubmission(withFiles(f=>{f['scripts/race.mjs']=code+f['scripts/race.mjs'];})),'scripts_self_contained'),'fail');
});
test('credential-like path names are detected without printing the suspicious string',()=>{
  const secret='sk-ant-api03-AAAAAAAAAAAAAAAAAAAA';
  const r=checkSubmission(withFiles(f=>{f['references/'+secret+'.wasm']='x';}));
  assert.equal(result(r,'no_credentials_or_local_paths'),'fail');
  assert.ok(!JSON.stringify(r).includes(secret));
});
test('non-buffer input fails closed with a bounded structural report',()=>{
  const report=checkSubmission(null);
  assert.equal(report.status,'submission_checks_failed');
  assert.equal(report.zip.sha256,null);
});
test('standard wrapped archive with explicit directories retains exact inventory',()=>{
  const files={'bundle/':'','bundle/scripts/':'','bundle/references/':''};
  for(const [p,v] of Object.entries(dist.files))files['bundle/'+p]=v;
  assert.equal(checkSubmission(zip(files)).status,'submission_checks_pass');
});
test('release artifact gate checks exact build, checksum and compression, not simply a valid ZIP',()=>{
  const r=auditArtifact(dist.archive,checksum(dist.archive),dist);
  assert.ok(r.savedBytes>1000000);assert.equal(r.exactSourceRebuild,'pass');
  assert.throws(()=>auditArtifact(dist.archive,'0'.repeat(64)+'  SumAI-Agent-Agensi.zip\n',dist),{code:'release_checksum_mismatch'});
  const stored=zip(dist.files);
  assert.equal(checkSubmission(stored).status,'submission_checks_pass');
  assert.throws(()=>auditArtifact(stored,checksum(stored),dist),{code:'release_archive_differs_from_source'});
});
test('combined release audit reports genuine artifact evidence and leaves live checks unverified',async()=>{
  const r=await auditRelease();
  assert.equal(r.status,'offline_release_artifacts_pass');assert.equal(r.fullRegression,'separate_gate');
  assert.equal(r.marketplace,'not_verified');assert.equal(r.liveProviders,'not_verified');
  assert.equal(r.artifact.zipBytes,dist.archive.length);
});

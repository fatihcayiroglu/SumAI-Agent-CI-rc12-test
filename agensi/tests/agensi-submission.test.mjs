// The pre-submission checker reads ZIPs with its own parser and applies the published Agensi
// packaging rules. These tests run it on the release ZIP and on broken archives.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {join,dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {deflateRawSync,crc32} from 'node:zlib';
import {buildDistribution,zip} from '../build.mjs';
import {checkSubmission,readZip,AGENSI_RULES} from '../check-submission.mjs';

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

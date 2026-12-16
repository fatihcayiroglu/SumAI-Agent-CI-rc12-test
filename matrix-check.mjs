import {readFileSync, mkdirSync, writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
const root=fileURLToPath(new URL('./',import.meta.url));
const out=join(root,'matrix-results'); mkdirSync(out,{recursive:true});
const [mode,version,expectedPlatform]=process.argv.slice(2);
const result={node:process.versions.node,platform:process.platform,arch:process.arch,expectedVersion:version,expectedPlatform,mode,status:'fail'};
try {
 if(!['archive','test'].includes(mode)||process.versions.node!==version) throw Error('runtime_mismatch');
 if(!['linux','win32','darwin'].includes(expectedPlatform)||process.platform!==expectedPlatform) throw Error('platform_mismatch');
 const digest=createHash('sha256').update(readFileSync(join(root,'payload','SumAI-Agent-v1.0-rc14.zip'))).digest('hex');
 if(digest!=='2a5fc65a792e2fc79d740e67254d216686e148e376fceea1bfd49037953bcbbc') throw Error('archive_digest_mismatch');
 result.sha256=digest;
 if(mode==='test'){
  const cwd=join(root,'RC14 test package');
  const child=spawnSync(process.execPath,[join(cwd,'scripts','preflight.mjs')],{cwd,encoding:'utf8',timeout:180000,maxBuffer:8_000_000,shell:false});
  writeFileSync(join(out,'preflight-stdout.txt'),child.stdout??'');
  writeFileSync(join(out,'preflight-stderr.txt'),child.stderr??'');
  if(child.error||child.status!==0)throw Error('preflight_process_failed');
  const r=JSON.parse(child.stdout); result.preflight=r;
  if(r.status!=='offline_preflight_pass'||r.version!=='1.0-rc14'||r.environment.node!==version||r.environment.platform!==process.platform||r.environment.arch!==process.arch||r.integrity.status!=='integrity_ok'||r.regression.tests!==383||r.regression.pass!==383||['fail','cancelled','skipped','todo'].some(k=>r.regression[k]!==0))throw Error('preflight_gate_failed');
 }
 result.status='pass';
}catch(e){result.error=String(e.message);process.exitCode=1;}
writeFileSync(join(out,mode==='archive'?'archive.json':'result.json'),JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify(result,null,2));

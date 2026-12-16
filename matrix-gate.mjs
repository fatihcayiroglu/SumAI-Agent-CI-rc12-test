// Validates the nine expected matrix reports. Never treats missing reports as passing.
import {readFileSync, lstatSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
export const versions=Object.freeze(['22.24.0','24.24.0','26.15.0']);
export const platforms=Object.freeze({ 'ubuntu-latest':'linux','windows-latest':'win32','macos-latest':'darwin' });
const sha='2a5fc65a792e2fc79d740e67254d216686e148e376fceea1bfd49037953bcbbc';
const count=383;
function readReport(dir,name){
 const p=join(dir,name); const s=lstatSync(p); if(!s.isFile()||s.isSymbolicLink()||s.size>1_000_000)throw Error('invalid_report_file');
 return JSON.parse(readFileSync(p,'utf8'));
}
export function validatePair(a,r,version,platform){
 for(const [report,mode] of [[a,'archive'],[r,'test']]){
  if(report?.status!=='pass'||report.mode!==mode||report.node!==version||report.platform!==platform||report.expectedVersion!==version||report.expectedPlatform!==platform||report.sha256!==sha||!['x64','arm64'].includes(report.arch))throw Error('matrix_report_mismatch');
 }
 if(a.arch!==r.arch)throw Error('architecture_mismatch');
 const p=r.preflight, e=p?.environment, s=p?.regression;
 if(p?.status!=='offline_preflight_pass'||p.version!=='1.0-rc14'||e?.node!==version||e?.platform!==platform||e?.arch!==r.arch||p.integrity?.status!=='integrity_ok'||s?.tests!==count||s?.pass!==count||['fail','cancelled','skipped','todo'].some(k=>s[k]!==0)||p.liveProviders!=='not_run'||p.agentHosts!=='not_run'||p.marketplace!=='not_verified')throw Error('preflight_evidence_mismatch');
 return count;
}
// Recompute retention from the eleven actual sample records, rather than trusting a PASS label.
export function validateMemory(m,version,platform,arch){
 const limits={heapUsed:8388608,arrayBuffers:8388608,external:16777216};
 if(m?.status!=='retention_gate_pass'||m.version!=='1.0-rc14'||m.runtime!=='v'+version||m.platform!==platform||m.arch!==arch||m.rounds!==1000||m.calls!==6000||m.peakConcurrent!==2||m.responseCharacters!==85000)throw Error('memory_evidence_mismatch');
 const p=m.policy;
 if(p?.rounds!==1000||p.interval!==100||p.warmup!==200||p.heapGrowthBytes!==limits.heapUsed||p.arrayBufferGrowthBytes!==limits.arrayBuffers||p.externalGrowthBytes!==limits.external)throw Error('memory_policy_mismatch');
 if(!Array.isArray(m.samples)||m.samples.length!==11)throw Error('memory_samples_mismatch');
 const fields=[...Object.keys(limits),'rss'];
 for(let i=0;i<11;i++)if(m.samples[i]?.round!==i*100||fields.some(k=>!Number.isSafeInteger(m.samples[i][k])||m.samples[i][k]<0))throw Error('memory_samples_mismatch');
 const median=(a,k)=>a.map(x=>x[k]).sort((a,b)=>a-b)[1];
 for(const [k,limit] of Object.entries(limits)){
  const baseline=median(m.samples.slice(2,5),k),final=median(m.samples.slice(8,11),k),growth=final-baseline,r=m.metrics?.[k];
  if(growth>limit||r?.pass!==true||r.baseline!==baseline||r.final!==final||r.growth!==growth||r.limit!==limit)throw Error('memory_retention_mismatch');
 }
 return m.calls;
}
export function matrixGate(root){
 const jobs=[];for(const [os,platform] of Object.entries(platforms))for(const version of versions){
  const name=`rc14-${os}-node-${version}`, dir=join(root,name); const job={os,platform,node:version,status:'fail',tests:0,calls:0};
  try{const stat=lstatSync(dir);if(!stat.isDirectory()||stat.isSymbolicLink())throw Error('invalid_artifact_directory');const a=readReport(dir,'archive.json'),r=readReport(dir,'result.json');const tests=validatePair(a,r,version,platform);const calls=validateMemory(readReport(dir,'memory.json'),version,platform,a.arch);job.tests=tests;job.calls=calls;job.status='pass';}catch(e){job.status=e.code==='ENOENT'?'missing':'fail';job.error=e.code==='ENOENT'?'missing_evidence':e.message;}
  jobs.push(job);
 }
 const passed=jobs.filter(j=>j.status==='pass').length;
 return {status:passed===9?'matrix_reports_pass':'matrix_not_accepted',passed,expected:9,tests:jobs.reduce((n,j)=>n+j.tests,0),expectedTests:9*count,calls:jobs.reduce((n,j)=>n+j.calls,0),expectedCalls:54000,jobs,disclaimer:'Unsigned offline report validation. Does not independently authenticate artifact provenance, live API, agent or commercial approval.'};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){if(process.argv.length!==3){console.error('Usage: node matrix-gate.mjs ARTIFACT_DIRECTORY');process.exitCode=2;}else{const r=matrixGate(process.argv[2]);console.log(JSON.stringify(r,null,2));if(r.status!=='matrix_reports_pass')process.exitCode=1;}}

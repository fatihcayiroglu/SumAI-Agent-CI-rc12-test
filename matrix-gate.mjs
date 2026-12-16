// Validates the nine expected matrix reports. Never treats missing reports as passing.
import {readFileSync, lstatSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
export const versions=Object.freeze(['22.24.0','24.24.0','26.15.0']);
export const platforms=Object.freeze({ 'ubuntu-latest':'linux','windows-latest':'win32','macos-latest':'darwin' });
const sha='6231066dbfa4073f679d5a11128caf1b28161297a5b283191b01748c52005efe';
const count=343;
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
 if(p?.status!=='offline_preflight_pass'||p.version!=='1.0-rc12'||e?.node!==version||e?.platform!==platform||e?.arch!==r.arch||p.integrity?.status!=='integrity_ok'||s?.tests!==count||s?.pass!==count||['fail','cancelled','skipped','todo'].some(k=>s[k]!==0)||p.liveProviders!=='not_run'||p.agentHosts!=='not_run'||p.marketplace!=='not_verified')throw Error('preflight_evidence_mismatch');
 return count;
}
export function matrixGate(root){
 const jobs=[];for(const [os,platform] of Object.entries(platforms))for(const version of versions){
  const name=`rc12-${os}-node-${version}`, dir=join(root,name); const job={os,platform,node:version,status:'fail',tests:0};
  try{const stat=lstatSync(dir);if(!stat.isDirectory()||stat.isSymbolicLink())throw Error('invalid_artifact_directory');job.tests=validatePair(readReport(dir,'archive.json'),readReport(dir,'result.json'),version,platform);job.status='pass';}catch(e){job.status=e.code==='ENOENT'?'missing':'fail';job.error=e.code==='ENOENT'?'missing_evidence':e.message;}
  jobs.push(job);
 }
 const passed=jobs.filter(j=>j.status==='pass').length;
 return {status:passed===9?'matrix_reports_pass':'matrix_not_accepted',passed,expected:9,tests:jobs.reduce((n,j)=>n+j.tests,0),expectedTests:9*count,jobs,disclaimer:'Unsigned offline report validation. Does not independently authenticate artifact provenance, live API, agent or commercial approval.'};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){if(process.argv.length!==3){console.error('Usage: node matrix-gate.mjs ARTIFACT_DIRECTORY');process.exitCode=2;}else{const r=matrixGate(process.argv[2]);console.log(JSON.stringify(r,null,2));if(r.status!=='matrix_reports_pass')process.exitCode=1;}}

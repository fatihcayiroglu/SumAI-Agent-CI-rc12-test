// Combined offline artifact gate; does not run models, upload, sign, or
// certify marketplace readiness. Full regression/matrix evidence is separate.
import {realpathSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {dirname,resolve,join} from 'node:path';
import {createHash} from 'node:crypto';
import {buildDistribution,zip} from './build.mjs';
import {checkSubmission,readZip,readArchiveFile,readChecksumFile} from './check-submission.mjs';
import {verifyPackage} from '../package/scripts/integrity.mjs';
import {release} from '../package/scripts/release-info.mjs';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const fail=code=>Object.assign(new Error(code),{code});
const digest=b=>createHash('sha256').update(b).digest('hex');

export function auditArtifact(archive,checksum,dist=buildDistribution()){
  // dist is the trusted local build, not manifest data from the archive.
  if(!Buffer.isBuffer(archive)||typeof checksum!=='string')throw fail('invalid_release_artifact');
  const result=checkSubmission(archive);
  if(result.status!=='submission_checks_pass')throw fail('submission_checks_failed');
  const sha=digest(archive);
  if(checksum.replace(/\r\n/g,'\n')!==sha+'  SumAI-Agent-Agensi.zip\n')throw fail('release_checksum_mismatch');
  if(dist.version!==release.version||dist.sha256!==sha||!archive.equals(dist.archive))throw fail('release_archive_differs_from_source');
  const parsed=readZip(archive),storedBytes=zip(dist.files).length;
  if(archive.length>=storedBytes)throw fail('release_compression_not_effective');
  return {zipSha256:sha,zipBytes:archive.length,storedEquivalentBytes:storedBytes,
    savedBytes:storedBytes-archive.length,expandedBytes:parsed.totalExpanded,files:parsed.files.size,
    scripts:dist.info.scripts.length,compressedEntries:parsed.entries.filter(e=>e.method===8).length,
    largestScriptBytes:Math.max(...dist.info.scripts.map(s=>s.bytes)),
    warnings:result.checks.filter(c=>c.result==='warn').map(c=>({id:c.id,source:c.source})),
    exactSourceRebuild:'pass',independentSubmissionChecks:'pass'};
}
export async function auditRelease(){
  const integrity=await verifyPackage(join(root,'package'));
  const path=join(root,'agensi','release','SumAI-Agent-Agensi.zip');
  const artifact=auditArtifact(readArchiveFile(path),readChecksumFile(path+'.sha256'));
  return {status:'offline_release_artifacts_pass',version:release.version,packageIntegrity:integrity,
    artifact,expectedRegressionCount:release.testCount,fullRegression:'separate_gate',
    crossPlatformCI:'separate_gate',liveProviders:'not_verified',marketplace:'not_verified',
    publisherAuthenticity:'not_verified',
    disclaimer:'Artifact integrity, deterministic source rebuild and bounded ZIP checks only. No model execution, marketplace upload, security certification, signature or commercial approval.'};
}
const direct=()=>{try{return realpathSync(process.argv[1]??'')===realpathSync(fileURLToPath(import.meta.url));}catch{return false;}};
if(direct()){
  try{if(process.argv.length!==2)throw fail('invalid_option');console.log(JSON.stringify(await auditRelease(),null,2));}
  catch(e){
    const allowed=['invalid_release_artifact','submission_checks_failed','release_checksum_mismatch','release_archive_differs_from_source','release_compression_not_effective','invalid_option'];
    console.log(JSON.stringify({status:'offline_release_artifacts_failed',reason:allowed.includes(e?.code)?e.code:'artifact_verification_failed'}));process.exitCode=1;
  }
}

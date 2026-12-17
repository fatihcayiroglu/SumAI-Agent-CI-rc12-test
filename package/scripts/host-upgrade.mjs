// Explicit project-scoped upgrade. Stable trusted directories, stopped hosts, no network.
import {lstat,realpath,mkdtemp,rename,rm} from 'node:fs/promises';
import {join,isAbsolute,relative,sep,basename} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {hostPlan,checkInstalledRelease} from './host-layout.mjs';
import {installHost} from './host-install.mjs';
import {verifyPackage} from './integrity.mjs';
import {isMainModule} from './main-module.mjs';
const sourceRoot=fileURLToPath(new URL('../',import.meta.url));
const bad=()=>new Error('host_upgrade_failed');
const within=(a,b)=>{const r=relative(a,b);return r===''||(!isAbsolute(r)&&r!=='..'&&!r.startsWith('..'+sep));};
const overlaps=(a,b)=>within(a,b)||within(b,a);
async function directory(p){const s=await lstat(p);if(!s.isDirectory()||s.isSymbolicLink())throw bad();return realpath(p);}
// Never replace even an empty destination directory. This is an explicit
// vacancy check, not an atomic no-replace rename; stopped writers are required.
async function moveToVacant(from,to){
  try{await lstat(to);}catch(e){if(e.code==='ENOENT'){await rename(from,to);return;}throw e;}
  throw bad();
}
// Internal filesystem transaction; exported for fault-path regression tests.
// No recursive deletion of either version in this step. A failed rollback retains the backup.
export async function swapDirectories(dest,staged,backup,verifyNew){
  let movedOld=false,movedNew=false;
  try{
    await moveToVacant(dest,backup);movedOld=true;
    await moveToVacant(staged,dest);movedNew=true;
    await verifyNew();
    return 'upgraded_layout_verified';
  }catch{
    if(!movedOld)return 'upgrade_not_swapped';
    try{
      if(movedNew)await moveToVacant(dest,staged);
      await moveToVacant(backup,dest);
      return 'upgrade_rolled_back';
    }catch{return 'upgrade_recovery_required';}
  }
}
export async function upgradeHost(host,project,previous,{source=sourceRoot,execute=false}={}){
  const plan=hostPlan(host);
  if([project,previous,source].some(p=>typeof p!=='string'||!isAbsolute(p))||typeof execute!=='boolean')throw bad();
  if(!execute)return {...plan,status:'planned_not_upgraded',backupPolicy:'retain_previous_release'};
  const base=await directory(project),old=await directory(previous),next=await directory(source);
  const dest=join(base,...plan.relativeDirectory.split('/'));
  // Reject even equal source releases or nesting that might move a verification source.
  if(overlaps(dest,old)||overlaps(dest,next)||overlaps(old,next))throw bad();
  const prior=await checkInstalledRelease(host,base,old),expected=await verifyPackage(next);
  if(prior.integrity.manifestSha256===expected.manifestSha256)throw bad();
  const stage=await mkdtemp(join(base,'.sumai-upgrade-'));
  const staged=join(stage,...plan.relativeDirectory.split('/')),backup=join(stage,'previous-release');
  try{
    await installHost(host,stage,{source:next,execute:true});
    await checkInstalledRelease(host,stage,next);
    await checkInstalledRelease(host,base,old);
  }catch(e){await rm(stage,{recursive:true,force:true});throw e;}
  const status=await swapDirectories(dest,staged,backup,()=>checkInstalledRelease(host,base,next));
  // Keep staging and any backup after the swap attempt, even on failure: no uncertain deletion.
  return {...plan,status,workspace:basename(stage),backupRelativeDirectory:basename(stage)+'/previous-release',
    previousManifestSha256:prior.integrity.manifestSha256,nextManifestSha256:expected.manifestSha256,
    backupRetained:status==='upgraded_layout_verified'?true:status==='upgrade_recovery_required'?null:false,
    disclaimer:'Stop hosts and other writers. Not crash-atomic; retained workspace may require manual recovery. No host execution or live inference.'};
}
if(isMainModule(import.meta.url)){
  try{
    const [host,project,previous,flag,...rest]=process.argv.slice(2);
    if(rest.length||!previous||(flag!==undefined&&flag!=='--execute'))throw bad();
    const r=await upgradeHost(host,project,previous,{execute:flag==='--execute'});
    console.log(JSON.stringify(r,null,2));
    if(!['planned_not_upgraded','upgraded_layout_verified'].includes(r.status))process.exitCode=1;
  }catch{console.log(JSON.stringify({status:'error',error:'host_upgrade_failed'}));process.exitCode=1;}
}

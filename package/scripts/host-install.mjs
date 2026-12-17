// Explicit project-scoped install. No host launch, network or credential access.
import {lstat,mkdir,readFile,copyFile,rm,realpath} from 'node:fs/promises';
import {constants} from 'node:fs';
import {join,dirname,isAbsolute,relative,sep} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {hostPlan,checkLayout} from './host-layout.mjs';
import {verifyPackage} from './integrity.mjs';
import {isMainModule} from './main-module.mjs';
const packageRoot=fileURLToPath(new URL('../',import.meta.url));
const bad=()=>new Error('host_install_failed');
const within=(a,b)=>{const r=relative(a,b);return r===''||(!isAbsolute(r)&&r!=='..'&&!r.startsWith('..'+sep));};
async function checkedDir(p){const st=await lstat(p);if(!st.isDirectory()||st.isSymbolicLink())throw bad();}
export async function installHost(host,project,{source=packageRoot,execute=false}={}){
  const plan=hostPlan(host);
  if(typeof project!=='string'||!isAbsolute(project)||typeof source!=='string'||!isAbsolute(source)||typeof execute!=='boolean')throw bad();
  if(!execute)return {...plan,network:'not_used'};
  // A trusted, quiescent project and source tree (including their ancestors) are required.
  await checkedDir(project);await checkedDir(source);
  const base=await realpath(project),src=await realpath(source);
  const dest=join(base,...plan.relativeDirectory.split('/'));
  if(within(src,dest)||within(dest,src))throw bad();
  const expected=await verifyPackage(src);
  const raw=await readFile(join(src,'MANIFEST.sha256'),'utf8');
  const paths=raw.trimEnd().split('\n').map(x=>x.slice(66));
  let parent=base;
  for(const component of plan.relativeDirectory.split('/').slice(0,-1)){
    parent=join(parent,component);
    try{await mkdir(parent);}catch(e){if(e.code!=='EEXIST')throw e;}
    await checkedDir(parent);
  }
  // Exclusive root creation: an existing skill, including a symlink, is never overwritten.
  await mkdir(dest);
  try{
    for(const name of [...paths.filter(p=>p!=='SKILL.md'),'MANIFEST.sha256','SKILL.md']){
      const out=join(dest,name);await mkdir(dirname(out),{recursive:true});
      await copyFile(join(src,name),out,constants.COPYFILE_EXCL);
    }
    const r=await checkLayout(host,base);
    if(r.integrity.manifestSha256!==expected.manifestSha256||r.integrity.files!==expected.files)throw bad();
    return {...r,status:'installed_layout_verified',hostExecution:'not_run'};
  }catch(e){await rm(dest,{recursive:true,force:true});throw e;}
}
if(isMainModule(import.meta.url)){
  try{const [host,project,flag,...rest]=process.argv.slice(2);if(rest.length||!project||(flag!==undefined&&flag!=='--execute'))throw bad();
    console.log(JSON.stringify(await installHost(host,project,{execute:flag==='--execute'}),null,2));
  }catch{console.log(JSON.stringify({status:'error',error:'host_install_failed'}));process.exitCode=1;}
}

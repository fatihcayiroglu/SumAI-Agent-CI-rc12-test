// Produce one exact offline acceptance pair, outside the verified package.
import {spawnSync} from 'node:child_process';
import {mkdir,realpath,writeFile,rm,lstat} from 'node:fs/promises';
import {resolve,dirname,basename,relative,isAbsolute,join,sep} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {verifyPackage} from './integrity.mjs';
import {parseStrictJson} from './strict-json.mjs';
import {validateEvidencePair} from './evidence-pair.mjs';
import {matrixPlatforms,matrixRuntimes} from './evidence-matrix.mjs';
import {reportByteLimit} from './evidence-collect.mjs';
import {isMainModule} from './main-module.mjs';
const bad=()=>new Error('evidence_run_failed');
const root=fileURLToPath(new URL('../',import.meta.url));
const allow=['PATH','Path','SystemRoot','WINDIR','TEMP','TMP','TMPDIR','HOME','USERPROFILE','COMSPEC'];
export function checkEnvironment(e){
  if(!matrixPlatforms.includes(e?.platform)||!matrixRuntimes.includes(e?.node)||!['x64','arm64'].includes(e?.arch))throw bad();
  return `${e.platform}-${e.node}`;
}
export function readChildReport(result){
  if(result?.status!==0||result.error||typeof result.stdout!=='string'||Buffer.byteLength(result.stdout)>reportByteLimit)throw bad();
  return parseStrictJson(result.stdout,{exactNumbers:true});
}
function inside(base,path){const rel=relative(base,path);return rel===''||(!isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+sep));}
export async function outputDirectory(packageRoot,requested,environment){
  const expected=checkEnvironment(environment);
  if(typeof requested!=='string'||!requested.trim())throw bad();
  const output=resolve(requested);
  if(basename(output)!==expected)throw bad();
  const source=await realpath(packageRoot),parent=await realpath(dirname(output));
  const target=join(parent,expected);
  if(inside(source,target))throw bad();
  try{await lstat(target);throw bad();}catch(error){if(error?.code!=='ENOENT')throw error;}
  return target;
}
export async function writePair(directory,preflight,memory,integrity,environment){
  // Serialize once, then verify the exact bytes that will be persisted. A direct
  // caller's toJSON/getter must not change evidence after acceptance.
  const values=[JSON.stringify(preflight,null,2)+'\n',JSON.stringify(memory,null,2)+'\n'];
  if(values.some(v=>Buffer.byteLength(v)>reportByteLimit))throw bad();
  const [storedPreflight,storedMemory]=values.map(v=>parseStrictJson(v,{exactNumbers:true}));
  const pair=validateEvidencePair(storedPreflight,storedMemory,integrity);
  if(pair.environment.platform!==environment.platform||pair.environment.node!==environment.node||pair.environment.arch!==environment.arch)throw bad();
  // Exclusive new folder; no overwrite. Stable trusted parent required.
  await mkdir(directory);
  try{
    await writeFile(join(directory,'preflight.json'),values[0],{flag:'wx'});
    await writeFile(join(directory,'memory.json'),values[1],{flag:'wx'});
  }catch(error){await rm(directory,{recursive:true,force:true});throw error;}
  return pair;
}
function run(args,timeout){
  const env=Object.fromEntries(allow.filter(k=>typeof process.env[k]==='string').map(k=>[k,process.env[k]]));
  return readChildReport(spawnSync(process.execPath,args,{cwd:root,env,encoding:'utf8',timeout,maxBuffer:reportByteLimit,shell:false,windowsHide:true}));
}
export async function runEvidence(requested){
  const environment={platform:process.platform,node:process.versions.node,arch:process.arch};
  const directory=await outputDirectory(root,requested,environment);
  const integrity=await verifyPackage(root);
  const preflight=run([join(root,'scripts','preflight.mjs')],150000);
  const memory=run(['--expose-gc',join(root,'scripts','memory-gate.mjs')],240000);
  return writePair(directory,preflight,memory,integrity,environment);
}
if(isMainModule(import.meta.url)){
  try{if(process.argv.length!==3)throw bad();console.log(JSON.stringify(await runEvidence(process.argv[2]),null,2));}
  catch{console.log(JSON.stringify({status:'error',error:'evidence_run_failed'}));process.exitCode=1;}
}

// Regenerates package/MANIFEST.sha256 in the exact existing format: "<sha256>  <path>\n" for every
// regular payload file (manifest excluded), sorted by byte order of the path. Refuses links and
// non-regular entries. Usage: node tools/regenerate-manifest.mjs <packageDir> [--check]
// --check only compares and exits 1 on any difference. This is an unsigned checksum list: it proves
// byte integrity against itself, never publisher authenticity.
import {opendir,readFile,writeFile,lstat} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {createHash} from 'node:crypto';
const [root,flag]=process.argv.slice(2);
if(!root||(flag!==undefined&&flag!=='--check')){console.error('usage: regenerate-manifest.mjs <packageDir> [--check]');process.exit(2);}
const base=resolve(root),files=[];
async function walk(rel){
  for await(const e of await opendir(join(base,rel))){
    const p=rel?rel+'/'+e.name:e.name;
    if(e.isSymbolicLink())throw new Error('link_not_allowed: '+p);
    if(e.isDirectory())await walk(p);else if(e.isFile()){if(p!=='MANIFEST.sha256')files.push(p);}else throw new Error('unsupported_entry: '+p);
  }
}
await walk('');
files.sort((a,b)=>Buffer.compare(Buffer.from(a),Buffer.from(b)));
let out='';
for(const p of files){const st=await lstat(join(base,p));if(!st.isFile()||st.nlink!==1)throw new Error('not_independent_file: '+p);out+=createHash('sha256').update(await readFile(join(base,p))).digest('hex')+'  '+p+'\n';}
const target=join(base,'MANIFEST.sha256');
let current=null;try{current=await readFile(target,'utf8');}catch{}
if(flag==='--check'){console.log(JSON.stringify({status:current===out?'manifest_matches':'manifest_differs',files:files.length}));process.exitCode=current===out?0:1;}
else{await writeFile(target,out);console.log(JSON.stringify({status:'manifest_written',files:files.length,manifestSha256:createHash('sha256').update(out,'utf8').digest('hex')}));}

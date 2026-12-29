// Tool servers that are programs on this computer (RC112). A program is started only inside an
// isolation that keeps it off the network and limits it to its own files, one private work folder
// and the folders the person named. Where no such isolation exists, it is not started at all.
//
// - "os": bubblewrap on Linux, the built-in sandbox on macOS. The operating system enforces it.
// - "node": the permission model of Node.js 25 and newer, for JavaScript programs only. It works on
//   Windows too, but Node.js itself says that it is no protection against deliberately hostile code.
// Nothing goes through a shell except one fixed line that sets limits; no argument is ever parsed.
import {spawn,execFile} from 'node:child_process';
import {realpath,stat,readFile,mkdir,readdir} from 'node:fs/promises';
import {homedir,tmpdir} from 'node:os';
import {dirname,join,isAbsolute,extname,relative,sep,basename} from 'node:path';
import {snapshotRequest} from './request-data.mjs';
import {hasDenseEntries} from './dense-array.mjs';

const fail=(code,extra={})=>Object.assign(new Error(code),{code,...extra});
export const PROGRAM_LIMITS=Object.freeze({args:32,argChars:2000,folders:5,env:20,envChars:8000,memoryMb:512,cpuSeconds:120,fileMb:100,workBytes:200_000_000,lineBytes:2_000_000});
const SCRIPT=new Set(['.js','.mjs','.cjs']),object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const text=(x,max)=>typeof x==='string'&&x.length>0&&x.length<=max&&!/[\0\r\n]/.test(x);
// Names that change how programs are loaded or run are never passed on.
const UNSAFE_ENV=/^(?:NODE_|LD_|DYLD_|PATH$|HOME$|TMP|TEMP|BASH_|ENV$|SHELL|IFS$|PYTHON|PERL|RUBY|GIT_|npm_|SystemRoot$|ComSpec$)/i;
/** What the person entered, checked for form only. */
export function checkProgram(raw){
  const x=snapshotRequest(raw,'invalid_program');
  if(!object(x)||Object.keys(x).some(k=>!['program','args','folders'].includes(k))||!text(x.program,1000)||!isAbsolute(x.program))throw fail('invalid_program');
  const args=x.args??[],folders=x.folders??[];
  if(!Array.isArray(args)||!hasDenseEntries(args)||args.length>PROGRAM_LIMITS.args||args.some(a=>typeof a!=='string'||a.length>PROGRAM_LIMITS.argChars||/[\0\r\n]/.test(a)))throw fail('invalid_program');
  if(!Array.isArray(folders)||!hasDenseEntries(folders)||folders.length>PROGRAM_LIMITS.folders||folders.some(f=>!object(f)||Object.keys(f).some(k=>!['path','write'].includes(k))||!text(f.path,1000)||!isAbsolute(f.path)||typeof f.write!=='boolean'))throw fail('invalid_program');
  return {program:x.program,args,folders:folders.map(f=>({path:f.path,write:f.write}))};
}
export function checkProgramEnv(raw){
  const x=snapshotRequest(raw??{},'invalid_program_env');
  if(!object(x)||Object.keys(x).length>PROGRAM_LIMITS.env||Object.entries(x).some(([k,v])=>!/^[A-Za-z_][A-Za-z0-9_]{0,60}$/.test(k)||UNSAFE_ENV.test(k)||typeof v!=='string'||v.length>PROGRAM_LIMITS.envChars||/[\0\r\n]/.test(v)))throw fail('invalid_program_env');
  return {...x};
}
const inside=(child,parent)=>{const r=relative(parent,child);return r===''||!r.startsWith('..'+sep)&&r!=='..'&&!isAbsolute(r);};
/** Real location of the program and the smallest folder it needs to read. */
async function locate(path){
  let file=await realpath(path).catch(()=>{throw fail('program_not_found');});
  if((await stat(file)).isDirectory()){
    // An installed npm package: its own "bin" says what to start.
    let bin;try{const p=JSON.parse(await readFile(join(file,'package.json'),'utf8'));bin=typeof p.bin==='string'?p.bin:Object.values(p.bin??{}).find(b=>typeof b==='string');}catch{throw fail('program_not_found');}
    if(!bin)throw fail('program_not_found');
    file=await realpath(join(file,bin)).catch(()=>{throw fail('program_not_found');});
  }
  if(!(await stat(file)).isFile())throw fail('program_not_found');
  const script=SCRIPT.has(extname(file).toLowerCase());
  if(/^\.(?:bat|cmd|ps1|sh)$/i.test(extname(file)))throw fail('program_not_supported');
  let root=dirname(file);
  if(script){
    const parts=file.split(sep),at=parts.indexOf('node_modules');
    if(at>0)root=parts.slice(0,at+1).join(sep);
    else for(let d=root,n=0;n<6&&d!==dirname(d);d=dirname(d),n++)if(await stat(join(d,'package.json')).then(s=>s.isFile(),()=>false)){root=d;break;}
  }
  return {file,root,script};
}
/** Folders that would open the person's keys, settings or this program's own data. */
function allowed(path,secret){
  const home=homedir();
  if(dirname(path)===path||inside(home,path)||secret.some(s=>inside(s,path)||inside(path,s)))return false;
  return !(inside(path,home)&&relative(home,path).split(sep).some(p=>p.startsWith('.')||/^(?:AppData|Library)$/i.test(p)));
}
const works=(file,args)=>new Promise(done=>{execFile(file,args,{timeout:4000,windowsHide:true,env:{}},e=>done(!e));});
let probed;
/** What this computer can enforce. The answer is measured by starting something harmless, once. */
export function programIsolation({platform=process.platform,flags=process.allowedNodeEnvironmentFlags,fresh=false}={}){
  if(fresh)probed=undefined;
  return probed??=(async()=>{
    let os=null;
    if(platform==='linux')for(const b of ['/usr/bin/bwrap','/bin/bwrap','/usr/local/bin/bwrap'])if(await works(b,['--unshare-all','--die-with-parent','--ro-bind','/','/','/bin/true'])){os={kind:'bubblewrap',file:b};break;}
    if(platform==='darwin'&&await works('/usr/bin/sandbox-exec',['-p','(version 1)(allow default)(deny network*)','/usr/bin/true']))os={kind:'seatbelt',file:'/usr/bin/sandbox-exec'};
    return {os,node:flags.has('--permission')&&flags.has('--allow-net')};
  })();
}
const SYSTEM=['/usr','/bin','/sbin','/lib','/lib32','/lib64','/etc/ld.so.cache','/etc/ld.so.conf','/etc/ld.so.conf.d','/etc/alternatives','/etc/localtime','/etc/mime.types'];
const SEATBELT=folders=>`(version 1)(deny default)(import "system.sb")
(allow process-fork)(allow process-exec)(allow signal (target same-sandbox))(allow sysctl-read)(allow file-read-metadata)
(allow file-read* (literal "/") (subpath "/usr") (subpath "/bin") (subpath "/sbin") (subpath "/System") (subpath "/Library/Frameworks") (subpath "/Library/Developer/CommandLineTools") (subpath "/opt/homebrew") (subpath "/private/etc/ssl") (literal "/private/etc/localtime") (literal "/dev/null") (literal "/dev/urandom") (literal "/dev/random") (subpath (param "EXEC")) (subpath (param "ROOT")))
(allow file-read* file-write* (subpath (param "WORK")) (literal "/dev/null"))
${folders.map((f,i)=>`(allow file-read*${f.write?' file-write*':''} (subpath (param "F${i}")))`).join('\n')}
(deny network*)`;
/** The exact command for one start, or a refusal. */
export async function programCommand(spec,{workDir,secretDirs=[],env={},requireOs=false,execPath=process.execPath,platform=process.platform,isolation}={}){
  const {program,args,folders}=checkProgram(spec),values=checkProgramEnv(env),{file,root,script}=await locate(program),level=isolation??await programIsolation();
  const work=await realpath(workDir),secret=await Promise.all(secretDirs.map(d=>realpath(d).catch(()=>d))),exec=await realpath(execPath);
  if(!allowed(root,secret)&&!root.split(sep).includes('node_modules')||secret.some(s=>inside(root,s)))throw fail('program_folder_not_allowed');
  const open=[];
  for(const f of folders){const path=await realpath(f.path).catch(()=>{throw fail('program_folder_missing');});if(!(await stat(path)).isDirectory())throw fail('program_folder_missing');if(!allowed(path,secret))throw fail('program_folder_not_allowed');open.push({path,write:f.write});}
  const heap='--max-old-space-size='+PROGRAM_LIMITS.memoryMb,put=v=>v.replaceAll('{work}',work),shown=args.map(put);
  // "{work}" stands for the program's own work folder, which the person cannot know beforehand.
  const clean={...Object.fromEntries(Object.entries(values).map(([k,v])=>[k,put(v)])),HOME:work,TMPDIR:work,LANG:'C.UTF-8',PATH:[dirname(exec),'/usr/bin','/bin'].join(':')};
  if(level.os){
    const command=script?[exec,heap,file,...shown]:[file,...shown],limits=`ulimit -t ${PROGRAM_LIMITS.cpuSeconds}; ulimit -f ${PROGRAM_LIMITS.fileMb*2048}; ${script||platform!=='linux'?'':`ulimit -v ${PROGRAM_LIMITS.memoryMb*4096}; `}exec "$@"`;
    const execRoot=script&&!inside(exec,'/usr')?/^bin$/.test(basename(dirname(exec)))?dirname(dirname(exec)):dirname(exec):null;
    const box=level.os.kind==='bubblewrap'
      ?['--unshare-all','--die-with-parent','--new-session','--proc','/proc','--dev','/dev','--tmpfs','/tmp',...SYSTEM.flatMap(p=>['--ro-bind-try',p,p]),...(execRoot?['--ro-bind',execRoot,execRoot]:[]),'--ro-bind',root,root,...open.flatMap(f=>[f.write?'--bind':'--ro-bind',f.path,f.path]),'--bind',work,work,'--remount-ro','/','--chdir',work,'--']
      :['-D','EXEC='+(execRoot??'/usr/bin'),'-D','ROOT='+root,'-D','WORK='+work,...open.flatMap((f,i)=>['-D',`F${i}=${f.path}`]),'-p',SEATBELT(open)];
    return {file:'/bin/sh',args:['-c',limits,'sh',level.os.file,...box,...command],cwd:work,env:clean,level:'os',kind:level.os.kind};
  }
  if(!level.node)throw fail('isolation_unavailable');
  // The person allowed calls without a question for the strong isolation only.
  if(requireOs)throw fail('isolation_changed');
  if(!script)throw fail('isolation_needs_os');
  const reads=[root,work,...open.map(f=>f.path)],writes=[work,...open.filter(f=>f.write).map(f=>f.path)];
  if([...reads,...writes].some(p=>p.includes('*')))throw fail('program_folder_not_allowed');
  const windows=platform==='win32'?{SystemRoot:process.env.SystemRoot??'C:\\Windows',USERPROFILE:work,TEMP:work,TMP:work}:{};
  return {file:exec,args:['--permission',...reads.map(p=>'--allow-fs-read='+p),...writes.map(p=>'--allow-fs-write='+p),heap,file,...shown],cwd:work,env:{...clean,...windows},level:'node',kind:'node_permissions'};
}
async function size(dir,limit){
  let total=0;const todo=[dir];
  for(let n=0;todo.length&&n<5000;n++){const d=todo.pop();for(const e of await readdir(d,{withFileTypes:true}).catch(()=>[])){const p=join(d,e.name);if(e.isDirectory())todo.push(p);else total+=(await stat(p).catch(()=>({size:0}))).size;if(total>limit)return total;}}
  return todo.length?Infinity:total;
}
/** Starts one program and speaks lines of JSON with it. `onMessage` gets every parsed line. */
export async function startProgram(spec,{workDir,onMessage,onEnd,...options}){
  if(typeof workDir!=='string'||!isAbsolute(workDir)||inside(tmpdir(),workDir))throw fail('invalid_program');
  await mkdir(workDir,{recursive:true,mode:0o700});
  if(await size(workDir,PROGRAM_LIMITS.workBytes)>PROGRAM_LIMITS.workBytes)throw fail('program_folder_full');
  const c=await programCommand(spec,{workDir,...options}),group=process.platform!=='win32';
  const child=spawn(c.file,c.args,{cwd:c.cwd,env:c.env,stdio:['pipe','pipe','pipe'],shell:false,windowsHide:true,detached:group});
  let rest=[],held=0,errors='',ended=false;
  const kill=signal=>{try{if(group&&child.pid)process.kill(-child.pid,signal);else child.kill(signal);}catch{/* already gone */}};
  const gone=new Promise(done=>{const end=code=>{if(ended)return;ended=true;kill('SIGKILL');onEnd(code);done();};child.once('error',e=>end(e?.code==='ENOENT'?'program_not_found':'program_failed'));child.once('close',()=>end('program_ended'));});
  child.stdin.on('error',()=>{});
  child.stderr.setEncoding('utf8').on('data',d=>{errors=(errors+d).slice(-2000);});
  child.stdout.on('data',d=>{
    let from=0;
    for(let at;(at=d.indexOf(10,from))!==-1;from=at+1){
      const line=Buffer.concat([...rest,d.subarray(from,at)]).toString('utf8').trim();rest=[];held=0;
      // Programs sometimes print a greeting; only JSON objects are messages.
      if(line.startsWith('{')||line.startsWith('['))try{onMessage(JSON.parse(line));}catch{/* not a message */}
    }
    if(from<d.length){rest.push(d.subarray(from));held+=d.length-from;}
    if(held>PROGRAM_LIMITS.lineBytes){onEnd('mcp_response_too_large');kill('SIGKILL');}
  });
  const wait=ms=>Promise.race([gone.then(()=>true),new Promise(done=>{setTimeout(done,ms,false).unref();})]);
  return {level:c.level,kind:c.kind,said:()=>errors,send:message=>{if(!ended)child.stdin.write(JSON.stringify(message)+'\n');},
    async close(){if(ended)return;child.stdin.end();if(await wait(1000))return;kill('SIGTERM');if(await wait(1000))return;kill('SIGKILL');await wait(2000);}};
}

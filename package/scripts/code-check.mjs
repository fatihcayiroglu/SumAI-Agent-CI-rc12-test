// Static checks of code blocks inside an answer (RC104). Nothing is ever executed here: JSON is
// parsed and JavaScript is compiled only. Other languages are reported as not checked.
import {Script} from 'node:vm';
import {parseStrictJson} from './strict-json.mjs';
const MAX_BLOCKS=12,MAX_CODE=60000;
const JS=new Set(['js','javascript','mjs','cjs','node']);
// Turns a simple ES module into a script so that it can be compiled.
function scriptSource(code){
  if(/^\s*import[\s{*'"]/m.test(code)||/^\s*export\s*(?:\{|\*)/m.test(code))return null;
  return code.replace(/(^|[;}])(\s*)export\s+(?:default\s+(?=(?:async\s+)?function\s*[\w$*]|class\s+[\w$])|(?=(?:async\s+)?function|const|let|var|class))/gm,'$1$2');
}
export function codeBlocks(text){
  const out=[];
  for(const m of text.matchAll(/^[ \t]*(```+|~~~+)[ \t]*([\w+#.-]*)[^\n]*\n([\s\S]*?)(?:^[ \t]*\1[`~]*[ \t]*$|(?![\s\S]))/gm)){
    if(out.length===MAX_BLOCKS)break;
    out.push({language:m[2].toLowerCase().slice(0,20),code:m[3],closed:/(?:```|~~~)\s*$/.test(m[0])});
  }
  return out;
}
export function checkCode(text){
  return codeBlocks(text).map(({language,code,closed},i)=>{
    const base={block:i+1,language:language||'unknown',lines:code.split('\n').length-1};
    if(!closed)return {...base,status:'failed',reason:'block_not_closed'};
    if(code.length>MAX_CODE)return {...base,status:'not_checked',reason:'too_large'};
    if(language==='json'){try{parseStrictJson(code);return {...base,status:'passed',method:'json_parse'};}catch{return {...base,status:'failed',method:'json_parse',reason:'syntax_error'};}}
    if(JS.has(language)){
      const source=scriptSource(code);
      if(source===null)return {...base,status:'not_checked',reason:'module_imports'};
      // Top-level await is valid in a module, so it gets an async wrapper before it is called wrong.
      for(const s of [source,`(async()=>{${source}\n})`]){try{new Script(s);return {...base,status:'passed',method:'javascript_syntax'};}catch{/* try the next form */}}
      return {...base,status:'failed',method:'javascript_syntax',reason:'syntax_error'};
    }
    return {...base,status:'not_checked',reason:'language_not_supported'};
  });
}

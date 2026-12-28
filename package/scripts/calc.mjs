// Exact arithmetic on rational numbers (RC104). A small parser over BigInt fractions: no eval, no
// floating point, bounded input, depth and size. Only irrational roots are approximate, and the
// result says so. Shared by claim checking and by the calculator tool.
const fail=code=>Object.assign(new Error(code),{code});
const MAX_CHARS=500,MAX_DEPTH=40,MAX_BITS=8192;
const abs=n=>n<0n?-n:n;
function gcd(a,b){a=abs(a);b=abs(b);while(b)[a,b]=[b,a%b];return a;}
const bits=n=>abs(n).toString(16).length*4;
export function fraction(n,d=1n,approximate=false){
  if(d===0n)throw fail('division_by_zero');
  if(d<0n){n=-n;d=-d;}
  const g=gcd(n,d)||1n;n/=g;d/=g;
  if(bits(n)>MAX_BITS||bits(d)>MAX_BITS)throw fail('number_too_large');
  return {n,d,approximate};
}
const mix=(a,b)=>a.approximate||b.approximate;
export const add=(a,b)=>fraction(a.n*b.d+b.n*a.d,a.d*b.d,mix(a,b));
export const subtract=(a,b)=>fraction(a.n*b.d-b.n*a.d,a.d*b.d,mix(a,b));
export const multiply=(a,b)=>fraction(a.n*b.n,a.d*b.d,mix(a,b));
export const divide=(a,b)=>fraction(a.n*b.d,a.d*b.n,mix(a,b));
export const compare=(a,b)=>{const x=a.n*b.d-b.n*a.d;return x<0n?-1:x>0n?1:0;};
export const magnitude=a=>({...a,n:abs(a.n)});
function power(a,b){
  if(b.d!==1n)return b.d===2n&&b.n===1n?root(a):(()=>{throw fail('unsupported_exponent');})();
  if(abs(b.n)>1000n)throw fail('number_too_large');
  if(b.n===0n&&a.n===0n)throw fail('undefined_result');
  const e=abs(b.n);
  if(BigInt(Math.max(bits(a.n),bits(a.d)))*e>BigInt(MAX_BITS)*2n)throw fail('number_too_large');
  return b.n<0n?fraction(a.d**e,a.n**e,a.approximate):fraction(a.n**e,a.d**e,a.approximate);
}
function isqrt(n){if(n<2n)return n;let x=1n<<BigInt(Math.ceil(n.toString(2).length/2));for(;;){const y=(x+n/x)>>1n;if(y>=x)return x;x=y;}}
function root(a){
  if(a.n<0n)throw fail('undefined_result');
  const n=isqrt(a.n),d=isqrt(a.d);
  if(n*n===a.n&&d*d===a.d)return fraction(n,d,a.approximate);
  const scale=10n**30n;return fraction(isqrt(a.n*scale*scale/a.d),scale,true);
}
function factorial(a){
  if(a.d!==1n||a.n<0n||a.n>300n)throw fail('unsupported_factorial');
  let out=1n;for(let i=2n;i<=a.n;i++)out*=i;return fraction(out);
}
const floor=a=>fraction(a.n>=0n?a.n/a.d:-((-a.n+a.d-1n)/a.d));
const FUNCTIONS={
  sqrt:[1,root],abs:[1,magnitude],floor:[1,floor],ceil:[1,a=>{const f=floor({...a,n:-a.n});return {...f,n:-f.n};}],
  round:[1,a=>{const f=floor(add(magnitude(a),fraction(1n,2n)));return a.n<0n?{...f,n:-f.n}:f;}],
  min:[-1,(...xs)=>xs.reduce((a,b)=>compare(a,b)<=0?a:b)],max:[-1,(...xs)=>xs.reduce((a,b)=>compare(a,b)>=0?a:b)],
  sum:[-1,(...xs)=>xs.reduce(add)],avg:[-1,(...xs)=>divide(xs.reduce(add),fraction(BigInt(xs.length)))],
  mod:[2,(a,b)=>subtract(a,multiply(b,floor(divide(a,b))))]
};
export function literal(text){
  const m=/^(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d{1,3}))?$/.exec(text);if(!m)throw fail('invalid_number');
  const frac=m[2]??'',exp=Number(m[3]??0)-frac.length,n=BigInt(m[1]+frac);
  return exp>=0?fraction(n*10n**BigInt(exp)):fraction(n,10n**BigInt(-exp));
}
// "." is the decimal point; "," is one too when decimalComma is set. Arguments are separated by ";"
// (or "," when it is not a decimal sign).
export function calculate(source,{decimalComma=false}={}){
  if(typeof source!=='string'||!source.trim()||source.length>MAX_CHARS)throw fail('invalid_expression');
  const text=source.replace(/[×·∙⋅]/g,'*').replace(/[÷∶]/g,'/').replace(/[−–]/g,'-').replace(/\*\*/g,'^').replace(/²/g,'^2').replace(/³/g,'^3').replace(/√/g,'sqrt ');
  const pattern=decimalComma?/\s*(?:(\d+(?:[.,]\d+)?(?:[eE][+-]?\d{1,3})?)|([a-z]+)|([-+*/^()%!;]))/gy:/\s*(?:(\d+(?:\.\d+)?(?:[eE][+-]?\d{1,3})?)|([a-z]+)|([-+*/^()%!;,]))/gy;
  const tokens=[];let at=0;
  while(at<text.length&&text.slice(at).trim()){
    pattern.lastIndex=at;const m=pattern.exec(text);if(!m)throw fail('invalid_expression');
    tokens.push(m[1]!==undefined?{value:literal(m[1].replace(',','.'))}:m[2]!==undefined?{name:m[2]}:{op:m[3]===','?';':m[3]});
    at=pattern.lastIndex;
  }
  let i=0,depth=0;
  const peek=()=>tokens[i]?.op,take=op=>{if(peek()!==op)throw fail('invalid_expression');i++;};
  const deeper=f=>{if(++depth>MAX_DEPTH)throw fail('expression_too_deep');try{return f();}finally{depth--;}};
  function sum(){return deeper(()=>{let a=product();while(peek()==='+'||peek()==='-'){const op=tokens[i++].op,b=product();a=op==='+'?add(a,b):subtract(a,b);}return a;});}
  function product(){let a=unary();while(peek()==='*'||peek()==='/'){const op=tokens[i++].op,b=unary();a=op==='*'?multiply(a,b):divide(a,b);}return a;}
  function unary(){return deeper(()=>{if(peek()==='-'){i++;const a=unary();return {...a,n:-a.n};}if(peek()==='+'){i++;return unary();}
    const a=postfix();if(peek()!=='^')return a;i++;return power(a,unary());});}
  function postfix(){let a=atom();for(;;){if(peek()==='%'){i++;a=divide(a,fraction(100n));}else if(peek()==='!'){i++;a=factorial(a);}else return a;}}
  function atom(){
    const t=tokens[i++];if(!t)throw fail('invalid_expression');
    if(t.value)return t.value;
    if(t.op==='('){const a=sum();take(')');return a;}
    if(!t.name||!Object.hasOwn(FUNCTIONS,t.name))throw fail('invalid_expression');
    const [arity,run]=FUNCTIONS[t.name];
    if(t.name==='sqrt'&&peek()!=='(')return root(atom());
    take('(');const args=[sum()];while(peek()===';'){i++;args.push(sum());if(args.length>100)throw fail('invalid_expression');}take(')');
    if(arity>0&&args.length!==arity)throw fail('invalid_expression');
    return run(...args);
  }
  const out=sum();if(i!==tokens.length)throw fail('invalid_expression');
  return out;
}
export function decimalText(a,digits=12){
  const sign=a.n<0n?'-':'',n=abs(a.n),scale=10n**BigInt(digits);
  let q=n*scale/a.d;const exact=n*scale%a.d===0n;
  if(!exact&&(n*scale%a.d)*2n>=a.d)q++;
  const whole=q/scale,rest=(q%scale).toString().padStart(digits,'0').replace(/0+$/,'');
  return {text:(q===0n?'':sign)+whole+(rest?'.'+rest:''),exact:exact&&!a.approximate};
}
export function calculation(expression,options){
  const value=calculate(expression,options),{text,exact}=decimalText(value);
  return {expression:expression.trim(),value:text,exact,...(value.d!==1n&&!value.approximate&&value.d<10n**12n?{fraction:`${value.n}/${value.d}`}:{})};
}

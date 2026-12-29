// Claim-level comparison of answers (RC104). Deterministic, offline and advisory where it must be:
// - arithmetic written in an answer is recomputed exactly, and only that can be "verified" or "refuted";
// - answers are compared sentence by sentence for differing numbers, names and polarity;
// - agreement between models is reported as agreement. It never raises a claim to verified.
// Text is data: nothing in an answer is executed, followed or sent anywhere.
import {snapshotRequest} from './request-data.mjs';
import {hasDenseEntries} from './dense-array.mjs';
import {readInputBytes} from './input-body.mjs';
import {parseStrictJson} from './strict-json.mjs';
import {isMainModule} from './main-module.mjs';
import {calculate,compare,subtract,magnitude,multiply,fraction,decimalText,literal} from './calc.mjs';
import {checkCode} from './code-check.mjs';

const fail=(code='invalid_claim_check')=>Object.assign(new Error(code),{code});
const MAX_CLAIMS=60,MAX_CLAIM_CHARS=600,MAX_TEXT=60000,MAX_SENTENCE=2000,MAX_CONFLICTS=40;
const words=list=>new Set(list.split(' '));
const STOP=words('ve veya ile de da ki mi mı mu mü bir bu şu o için gibi daha en çok az kadar olan olarak ise ama fakat ancak her hem ya yani göre sonra önce ayrıca the a an and or of to in on at by for with as is are was were be been it its this that these those from than then also so but if which who has have had will would can could should may might do does did there here such into about over tarafından üzerinde içinde değil yok not no never none hiç asla olmaz olur eder ediyor edilir vardır var dır dir');
const NEGATIVE=/(?:^|[^\p{L}])(?:not|no|never|none|cannot|can['’]t|don['’]t|doesn['’]t|didn['’]t|isn['’]t|aren['’]t|wasn['’]t|weren['’]t|won['’]t|without|değil(?:dir)?|yok(?:tur)?|hiçbir|asla|olmaz|edilemez|yapılamaz)(?![\p{L}])|\p{L}{2,}(?:m[ae]z|m[ıiuü]yor|m[ae]d[ıi]|m[ae]m[ıi]ş|m[ae]yacak|m[ae]yecek)(?:l[ae]r|t[ıi]r)?(?![\p{L}])/iu;
const HEDGE=/(?:^|[^\p{L}])(?:may|might|perhaps|possibly|probably|likely|roughly|about|approximately|around|unsure|i think|belki|muhtemelen|olabilir|galiba|sanırım|yaklaşık|tahminen|emin değilim)(?![\p{L}])/iu;
const OPPOSITES=[['artar','azalır'],['arttı','azaldı'],['artış','azalış'],['increase','decrease'],['increases','decreases'],['increased','decreased'],['rises','falls'],['rose','fell'],['doğru','yanlış'],['true','false'],['correct','incorrect'],['before','after'],['büyük','küçük'],['larger','smaller'],['greater','less'],['more','less'],['daha fazla','daha az'],['yüksek','düşük'],['high','low'],['higher','lower'],['safe','unsafe'],['güvenli','güvensiz'],['mümkün','imkansız'],['possible','impossible'],['legal','illegal'],['yasal','yasadışı'],['sıcak','soğuk'],['hızlı','yavaş'],['faster','slower'],['first','last'],['ilk','son'],['kuzey','güney'],['north','south'],['doğu','batı'],['east','west'],['always','never'],['her zaman','hiçbir zaman']];
const lower=s=>s.replace(/İ/g,'i').replace(/I(?=[^\p{Lu}]*[ıöüşğç])/gu,'ı').toLowerCase();
const PAIRS=OPPOSITES.map(pair=>pair.map(word=>new RegExp('(?:^|[^\\p{L}])'+word+'(?![\\p{L}])','u')));
// Which side of each pair of opposites a claim is on: 1, 2, or 0 for neither or both. Read once per claim.
const sides=c=>c.sides??=PAIRS.map(([p,q])=>{const x=p.test(c.low),y=q.test(c.low);return x===y?0:x?1:2;});

// Every reading of a written number: "1.250" is 1250 in Turkish and 1.25 in English.
export function readings(raw){
  const s=raw.replace(/[\s\u00a0\u202f']/g,''),out=[];
  if(/^\d+$/.test(s))out.push(s);
  else if(/^\d+[.,]\d+$/.test(s)){out.push(s.replace(',','.'));if(/^\d{1,3}[.,]\d{3}$/.test(s)&&!s.startsWith('0'))out.push(s.replace(/[.,]/,''));}
  else if(/^\d{1,3}(?:\.\d{3})+(?:,\d+)?$/.test(s))out.push(s.replace(/\./g,'').replace(',','.'));
  else if(/^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(s))out.push(s.replace(/,/g,''));
  return out;
}
const NUMBER='\\d+(?:[.,]\\d+)*';
const plain=s=>s.replace(/\\(?:times|cdot)(?![a-z])/g,'*').replace(/\\div(?![a-z])/g,'/').replace(/\\approx(?![a-z])/g,'≈').replace(/\\d?frac\{([^{}]{1,40})\}\{([^{}]{1,40})\}/g,'(($1)/($2))').replace(/\\sqrt\{([^{}]{1,40})\}/g,'sqrt($1)').replace(/\\left|\\right|\\[,;! ]/g,' ').replace(/\\%/g,'%').replace(/\^\{([^{}]{1,10})\}/g,'^($1)').replace(/\\[()[\]]|\$/g,' ').replace(/[*_]{2,}/g,' ').replace(/`/g,' ')
  .replace(/[×·∙⋅]/g,'*').replace(/÷/g,'/').replace(/[−–]/g,'-').replace(/²/g,'^2').replace(/³/g,'^3').replace(/√/g,'sqrt ');
const RUN=/[-+*/^()%!\d., ]|sqrt/;
function variants(expression){
  // All consistent readings of the numbers in one expression, at most eight.
  let out=[''];let last=0;
  for(const m of expression.matchAll(new RegExp(NUMBER,'g'))){
    const options=readings(m[0]);if(!options.length)return [];
    const gap=expression.slice(last,m.index);if(/[.,]/.test(gap))return [];
    out=out.flatMap(p=>options.map(o=>p+gap+o)).slice(0,8);last=m.index+m[0].length;
  }
  const tail=expression.slice(last);return /[.,]/.test(tail)?[]:out.map(p=>p+tail);
}
const values=expression=>{const out=[];for(const v of variants(expression)){try{out.push({value:calculate(v),text:v});}catch{/* not an expression in this reading */}}return out;};
const places=text=>{const m=/^\s*-?\d+\.(\d+)\s*%?\s*$/.exec(text);return m?m[1].length+(text.includes('%')?2:0):0;};
function verdict(left,right,approximate){
  const diff=magnitude(subtract(left.value,right.value));
  if(diff.n===0n)return left.value.approximate?'rounded':'verified';
  const digits=places(right.text)||places(left.text);
  if((digits>0||approximate)&&compare(diff,fraction(1n,10n**BigInt(digits)))<0)return 'rounded';
  if(approximate&&compare(diff,multiply(magnitude(left.value),fraction(1n,100n)))<=0)return 'rounded';
  return 'refuted';
}
const RANK={verified:0,rounded:1,refuted:2};
const balanced=s=>{let d=0;for(const c of s){if(c==='(')d++;else if(c===')'&&--d<0)return false;}return d===0;};
// Finds "expression = result" in prose. Refutes only when no sensible reading works out.
export function arithmeticIn(sentence){
  const text=plain(sentence).replace(/^\s*(?:[-*•]|\d{1,3}[.)])\s+/,''),found=[];
  // "7 / 2 = 3" is right when the sentence is about whole division.
  const whole=/kalan|remainder|integer division|floor|tam\s?say|tam böl|\bmod\b/iu.test(text);
  for(const m of text.matchAll(/(?<![<>!=:])(=|≈|~)(?!=|>)/g)){
    if(found.length===20)break;
    let a=m.index;while(a>0&&(RUN.test(text[a-1])||/sqrt$/.test(text.slice(Math.max(0,a-4),a))||/[sqrt]/.test(text[a-1])&&/sqrt/.test(text.slice(Math.max(0,a-4),a+3))))a--;
    let b=m.index+1;while(b<text.length&&(RUN.test(text[b])||text.startsWith('sqrt',b)))b+=text.startsWith('sqrt',b)?4:1;
    let left=text.slice(a,m.index).trim(),right=text.slice(m.index+1,b);
    const before=text[a-1]??'',rest=text.slice(b);
    // A letter next to the run means a variable or a unit; that is algebra, not arithmetic.
    if(/[\p{L}_\]}]/u.test(before)&&!/\s/.test(text[a]??''))continue;
    if(/^(?:mod\b|kalan|remainder|r\s*\d|\p{L}(?![\p{L}'’]))/iu.test(rest)&&!/\s$/.test(right)||/^\s*(?:mod|kalan|remainder)(?!\p{L})/iu.test(rest))continue;
    if(/^[+*/^]/.test(left)||/^-/.test(left)&&/\p{L}\s*$/u.test(text.slice(0,a)))continue;
    right=right.replace(/[\s.,]+$/,'').replace(/[-+*/^(\s]+$/,'').trim();
    while(right&&!balanced(right))right=right.slice(0,Math.max(right.lastIndexOf('('),right.lastIndexOf(')'),0)).trim().replace(/[-+*/^(\s]+$/,'');
    if(!left||!right||!/\d/.test(left)||!/\d/.test(right)||left.length>200||right.length>200)continue;
    while(left&&!balanced(left))left=left.slice(1).trim();
    let lefts=values(left);
    for(let cut=left;!lefts.length&&/\s/.test(cut);){cut=cut.replace(/^\S+\s+/,'');if(/^[+*/^)]/.test(cut))break;lefts=values(cut);if(lefts.length)left=cut;}
    if(!/[-+*/^!]|sqrt|%/.test(left.replace(/^-/,''))&&!/[-+*/^!]|sqrt/.test(right.replace(/^-/,'')))continue;
    if(left.startsWith('-'))lefts.push(...values(left.slice(1)));
    const head=new RegExp('^-?'+NUMBER+'%?').exec(right)?.[0],rights=[...values(right),...(head&&head!==right?values(head):[])];
    if(!lefts.length||!rights.length)continue;
    if(whole&&/[/%]/.test(left+right))continue;
    // "15 + 5 = 20%": a percent sign on one side only is a unit there.
    if(/%\s*$/.test(right)&&!left.includes('%'))rights.push(...values(right.replace(/%\s*$/,'')));
    let best=null;
    for(const x of lefts)for(const y of rights){const status=verdict(x,y,m[1]!=='=');if(!best||RANK[status]<RANK[best.status])best={status,x};}
    found.push({expression:left,stated:right,status:best.status,computed:decimalText(best.x.value,8).text});
  }
  // "15% of 200 is 30" and "200'ün %15'i 30".
  for(const [pattern,order] of [[new RegExp(`(${NUMBER})\\s?%\\s+of\\s+(${NUMBER})\\s+(?:is|equals|=)\\s+(${NUMBER})`,'giu'),[1,2,3]],[new RegExp(`(${NUMBER})['’]?(?:n?[ıiuü]n)\\s+(?:%\\s?|yüzde\\s+)(${NUMBER})['’]?(?:s?[ıiuü]|s[ıi])?\\s*[:=]?\\s*(${NUMBER})(?!\\s?%)`,'giu'),[2,1,3]]]){
    for(const m of text.matchAll(pattern)){
      if(found.length===20)break;
      const [p,base,stated]=order.map(i=>readings(m[i].replace(/[.,]$/,'')));let best='refuted',shown=null;
      for(const x of p)for(const y of base)for(const z of stated){const value=multiply(multiply(literal(x),literal(y)),fraction(1n,100n)),s=verdict({value,text:''},{value:literal(z),text:z},false);shown??=value;if(RANK[s]<RANK[best]){best=s;shown=value;}}
      if(shown)found.push({expression:`${p[0]}% * ${base[0]}`,stated:stated[0],status:best,computed:decimalText(shown,8).text});
    }
  }
  return found;
}
// A question that is one calculation has a computable reference, so no model has to be trusted.
export function questionResult(question){
  if(typeof question!=='string'||question.length>500)return null;
  const text=plain(question),runs=text.match(/(?:sqrt\s*)?[(\d-][-+*/^()%!\d., ]*/g)?.map(s=>s.trim().replace(/[.,\s]+$/,'')).filter(s=>/\d/.test(s))??[];
  if(runs.length!==1||!/\d\s*[*/^+]\s*[(\d-]|\d\s+-\s+[(\d]|\d!|sqrt/.test(runs[0])||/\p{L}\s*[-+*/^=]|[-+*/^=]\s*\p{L}/u.test(text)&&!/sqrt/.test(text)||/\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}/.test(runs[0]))return null;
  const found=values(runs[0]);
  return found.length===1?{expression:runs[0],value:found[0].value,text:decimalText(found[0].value,8).text}:null;
}
function finalNumber(text,reference){
  const numbers=[...plain(text).matchAll(new RegExp('-?'+NUMBER,'g'))].map(m=>m[0]);
  if(!numbers.length)return 'not_stated';
  const matches=n=>readings(n.replace(/^-/,'')).some(r=>{const v=literal(r);return verdict({value:reference.value,text:''},{value:n.startsWith('-')?{...v,n:-v.n}:v,text:r},false)!=='refuted';});
  return numbers.some(matches)?'matches':'differs';
}

// Turkish adds endings to words; their first five letters are a usual, simple common form.
const stem=w=>w.length>5?w.slice(0,5):w;
export function terms(text){
  const out=new Set();
  for(const w of lower(text).normalize('NFKC').match(/\p{L}[\p{L}\p{M}]+/gu)??[])if(!STOP.has(w))out.add(stem(w));
  return out;
}
function names(text){
  // Capitalised words that do not merely open the sentence.
  const out=new Set();let first=true;
  for(const m of text.matchAll(/\p{L}[\p{L}\p{M}]*/gu)){const w=m[0];if(!first&&/^\p{Lu}/u.test(w)&&w.length>2&&!STOP.has(lower(w)))out.add(stem(lower(w)));first=false;}
  return out;
}
export function quantities(text){
  const out=[];
  for(const m of plain(text).matchAll(new RegExp('(%\\s?)?('+NUMBER+')\\s?(%|\\p{L}+)?','gu'))){
    const r=readings(m[2]);if(!r.length)continue;
    out.push({readings:r,unit:m[1]||m[3]==='%'?'%':m[3]&&m[3].length<=12?stem(lower(m[3])):''});
    if(out.length===12)break;
  }
  return out;
}
export function sentences(text){
  const out=[];let fence=false;
  for(const raw of text.split('\n')){
    const line=raw.replace(/\s{50,}/g,' ');
    if(/^\s*(?:```|~~~)/.test(line)){fence=!fence;continue;}
    if(fence||/^\s*(?:#{1,6}\s|\|?[\s:|-]+\|?$)/.test(line))continue;
    const clean=line.replace(/^\s*(?:>|[-*•]|\d{1,3}[.)])\s+/,'').replace(/\*\*|__/g,'').trim();
    // A dot inside a number or after a common abbreviation does not end a sentence.
    for(const s of clean.split(/(?<=[.!?…])(?<!\b(?:Dr|Prof|vb|vs|örn|No|St|Mr|Ms|e\.g|i\.e)\.)\s+(?=[^\p{Ll}\s])/u)){
      // Some patterns below look back over the whole sentence, so an endless one is read in pieces.
      let t=s.trim();while(t.length>MAX_SENTENCE){const at=t.lastIndexOf(' ',MAX_SENTENCE),end=at>0?at:MAX_SENTENCE;out.push(t.slice(0,end));t=t.slice(end).trim();}
      if(t)out.push(t);
    }
  }
  return out;
}
export function claimsOf(text){
  const claims=[];let skipped=0;
  for(const s of sentences(text)){
    if(/\?\s*$/.test(s))continue;
    const arithmetic=arithmeticIn(s),t=terms(s);
    if(!arithmetic.length&&t.size<2&&!(t.size&&/\d/.test(s)))continue;
    if(claims.length===MAX_CLAIMS){skipped++;continue;}
    claims.push({text:s.slice(0,MAX_CLAIM_CHARS),arithmetic,terms:t,names:names(s),numbers:arithmetic.length?[]:quantities(s),negative:NEGATIVE.test(s),hedged:HEDGE.test(s),low:lower(s)});
  }
  return {claims,skipped};
}
function overlap(a,b){if(!a.size||!b.size)return 0;let n=0;for(const x of a)if(b.has(x))n++;return n/(a.size+b.size-n);}
const without=(a,b)=>new Set([...a].filter(x=>!b.has(x)));
function relation(a,b){
  const contentA=without(a.terms,a.names),contentB=without(b.terms,b.names),content=overlap(contentA,contentB),all=overlap(a.terms,b.terms);
  const similarity=Math.max(content,all);
  if(similarity<.5)return null;
  const kinds=[];
  if(content>=.5||all>=.6){
    const units=new Set(a.numbers.map(n=>n.unit).filter(u=>b.numbers.some(m=>m.unit===u)));
    for(const u of units){
      const x=a.numbers.filter(n=>n.unit===u),y=b.numbers.filter(n=>n.unit===u);
      if(x.length===y.length&&!x.some(n=>y.some(m=>n.readings.some(r=>m.readings.includes(r))))){kinds.push('numeric');break;}
    }
    const onlyA=without(a.names,b.terms),onlyB=without(b.names,a.terms);
    if(content>=.6&&contentA.size>=2&&onlyA.size&&onlyB.size&&onlyA.size===onlyB.size&&!kinds.length)kinds.push('factual');
  }
  if(all>=.6&&a.negative!==b.negative)kinds.push('logical');
  else if(all>=.5&&a.negative===b.negative&&sides(a).some((x,i)=>x+sides(b)[i]===3))kinds.push('logical');
  return {similarity,kinds,same:!kinds.length&&all>=.6};
}
function input(raw){
  const x=snapshotRequest(raw,'invalid_claim_check');
  if(!x||typeof x!=='object'||Array.isArray(x)||Object.keys(x).some(k=>!['question','answers'].includes(k))||x.question!==undefined&&(typeof x.question!=='string'||x.question.length>24000)||!Array.isArray(x.answers)||!hasDenseEntries(x.answers)||x.answers.length<1||x.answers.length>6)throw fail();
  for(const a of x.answers)if(!a||typeof a!=='object'||Object.keys(a).some(k=>!['id','text'].includes(k))||typeof a.id!=='string'||!/^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,139}$/.test(a.id)||typeof a.text!=='string'||!a.text.trim())throw fail();
  if(new Set(x.answers.map(a=>a.id)).size!==x.answers.length)throw fail();
  return x;
}
export function checkClaims(raw){
  const {question,answers}=input(raw),reference=questionResult(question),rows=[],conflicts=[];
  const parsed=answers.map(a=>({id:a.id,clipped:a.text.length>MAX_TEXT,...claimsOf(a.text.slice(0,MAX_TEXT)),code:checkCode(a.text.slice(0,MAX_TEXT)),result:reference?finalNumber(a.text.slice(0,MAX_TEXT),reference):null}));
  for(const p of parsed)p.claims.forEach((c,i)=>{c.id=`${p.id}#${i+1}`;c.agree=new Set();c.conflicts=0;});
  let compared=0,omittedConflicts=0;
  for(let i=0;i<parsed.length;i++)for(let j=i;j<parsed.length;j++){
    parsed[i].claims.forEach((a,k)=>{
      for(let m=i===j?k+1:0;m<parsed[j].claims.length;m++){
        const b=parsed[j].claims[m],r=relation(a,b);compared++;
        if(!r)continue;
        if(r.kinds.length){a.conflicts++;b.conflicts++;
          if(conflicts.length<MAX_CONFLICTS)conflicts.push({kinds:r.kinds,scope:i===j?'within_answer':'between_answers',claims:[{claimId:a.id,answerId:parsed[i].id,text:a.text},{claimId:b.id,answerId:parsed[j].id,text:b.text}]});else omittedConflicts++;
        }else if(r.same&&i!==j){a.agree.add(parsed[j].id);b.agree.add(parsed[i].id);}
      }
    });
  }
  const totals={verified:0,refuted:0,contradicted:0,agreed_unverified:0,unverified:0};
  for(const p of parsed)for(const c of p.claims){
    const refuted=c.arithmetic.some(a=>a.status==='refuted'),proven=c.arithmetic.length>0&&!refuted;
    // The calculation is proven, not whatever else the sentence says around it.
    const onlyMath=proven&&c.terms.size<=4;
    const status=refuted?'refuted':c.conflicts?'contradicted':onlyMath?'verified':c.agree.size?'agreed_unverified':'unverified';
    totals[status]++;
    rows.push({claimId:c.id,answerId:p.id,text:c.text,status,method:refuted||proven?'exact_arithmetic':c.conflicts||c.agree.size?'answer_comparison':'none',hedged:c.hedged,arithmetic:c.arithmetic,agreesWith:[...c.agree]});
  }
  const code=parsed.flatMap(p=>p.code.map(c=>({answerId:p.id,...c}))),results=reference?{expression:reference.expression,computed:reference.text,answers:parsed.map(p=>({answerId:p.id,status:p.result}))}:null;
  const wrong=results?results.answers.filter(a=>a.status==='differs').length:0,right=results?results.answers.filter(a=>a.status==='matches').length:0;
  const open=totals.contradicted+totals.agreed_unverified+totals.unverified;
  // A paid second opinion is only worth proposing when something is left that it could settle.
  const review=!rows.length&&!code.length?'nothing_to_check':results&&right===answers.length&&!totals.contradicted?'not_needed':open===0?'not_needed':totals.contradicted||totals.refuted||wrong?'recommended':'optional';
  return {status:'claims_checked',reference:results,claims:rows,conflicts,omittedConflicts,code,totals,review,
    coverage:{answers:parsed.map(p=>({answerId:p.id,claims:p.claims.length,omittedClaims:p.skipped,textClipped:p.clipped})),comparisons:compared},
    methods:['exact_arithmetic','sentence_comparison','code_syntax'],
    disclaimer:'Only recomputed arithmetic is verified or refuted. Agreement between answers is not evidence of truth. Conflicts come from wording, numbers and names, and may be missed or may be differences in scope. Unverified means unknown, not wrong.'};
}
// Final answer assembled from checked claims only. Every line keeps where it came from; refuted
// statements are left out and conflicts are shown with both sides instead of being decided.
export function assemble(raw){
  const report=['claims_checked','sources_checked'].includes(raw?.status)?raw:checkClaims(raw),supported=[],open=[],used=new Set();
  const disputed=new Set(report.conflicts.flatMap(c=>c.claims.map(x=>x.claimId)));
  for(const c of report.claims){
    if(used.has(c.claimId)||c.status==='refuted'||disputed.has(c.claimId))continue;
    const same=report.claims.filter(o=>o!==c&&o.answerId!==c.answerId&&c.agreesWith.includes(o.answerId)&&o.agreesWith.includes(c.answerId)&&overlap(terms(o.text),terms(c.text))>=.6);
    for(const o of same)used.add(o.claimId);
    const row={text:c.text,status:c.status,sources:[c.answerId,...new Set(same.map(o=>o.answerId))],...(c.citations?{citations:c.citations}:{})};
    (c.status==='verified'||c.status==='sourced'&&!c.basis?.notes.includes('only_opinion')?supported:open).push(row);
  }
  return {status:'assembled',result:report.reference?{expression:report.reference.expression,value:report.reference.computed}:null,supported,
    conflicts:report.conflicts.map(c=>({kinds:c.kinds,sides:c.claims.map(x=>({text:x.text,source:x.answerId}))})),unverified:open,removed:report.claims.filter(c=>c.status==='refuted').map(c=>({text:c.text,source:c.answerId,computed:c.arithmetic.find(a=>a.status==='refuted')?.computed??null})),
    disclaimer:'Assembled from the answers without a model call. Supported lines rest on the stated method; everything else is marked as open.'};
}
if(isMainModule(import.meta.url)){
  try{
    const args=process.argv.slice(2);if(args.length>1||args.length===1&&args[0]!=='--assemble')throw fail('invalid_cli_option');
    const bytes=await readInputBytes(process.stdin,1_000_000,()=>fail('input_too_large'));
    let x;try{x=parseStrictJson(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}catch{throw fail('invalid_json_input');}
    const report=checkClaims(x);console.log(JSON.stringify(args.length?assemble(report):report,null,2));
  }catch(e){console.log(JSON.stringify({status:'error',error:e?.code&&/^[a-z_]+$/.test(e.code)?e.code:'claim_check_failed'}));process.exitCode=1;}
}

// What a passage says, as far as rules can tell (RC114): numbers with units, dates, the frame around a
// statement, exact quotations, what kind of text a page is, and which pages share one origin.
// Offline and deterministic. It finds differences; it never proves that something is true.
import {sentences,terms,readings} from './claim-check.mjs';

const lower=s=>s.replace(/İ/g,'i').replace(/I(?=[^\p{Lu}]*[ıöüşğç])/gu,'ı').toLowerCase();
const table=rows=>new Map(rows.flatMap(([dim,factor,names])=>names.split(' ').map(n=>[n,{dim,factor}])));
const SCALE=new Map([['bin',1e3],['thousand',1e3],['milyon',1e6],['million',1e6],['mn',1e6],['milyar',1e9],['billion',1e9],['bn',1e9],['trilyon',1e12],['trillion',1e12]]);
// Exact names only; a word that is not listed stays a word ("100 students").
const UNIT=table([['length',1e3,'km kilometre kilometer kilometers kilometres'],['length',1,'m metre meter meters metres'],['length',.01,'cm santimetre centimeter centimeters centimetres'],['length',.001,'mm milimetre millimeter millimeters millimetres'],['length',1609.344,'mi mil mile miles'],['length',.3048,'ft feet foot fit'],['length',.0254,'inch inches inç'],
  ['mass',1,'kg kilogram kilograms kilo'],['mass',.001,'g gr gram grams'],['mass',1e-6,'mg miligram milligram milligrams'],['mass',1e3,'ton tonne tonnes'],['mass',.45359237,'lb lbs pound pounds'],
  ['area',1e6,'km² km2 kilometrekare'],['area',1,'m² m2 metrekare'],['area',1e4,'ha hektar hectare hectares'],['area',1e3,'dönüm dekar'],['area',4046.8564,'acre acres'],
  ['volume',1,'l lt litre litres liter liters'],['volume',.001,'ml mililitre milliliter milliliters'],['volume',3.785411784,'gallon gallons galon'],
  ['time',1,'saniye second seconds'],['time',60,'dakika minute minutes'],['time',3600,'saat hour hours'],['time',86400,'gün day days'],['time',604800,'hafta week weeks'],
  ['speed',1/3.6,'km/h km/sa kmh'],['speed',.44704,'mph'],['speed',1,'m/s'],['energy',1,'kwh'],['energy',1e3,'mwh'],['energy',1e6,'gwh'],['power',1,'kw'],['power',1e3,'mw'],['power',1e6,'gw'],
  ['percent',1,'% percent'],['money-try',1,'tl try ₺ lira'],['money-usd',1,'usd $ dolar dollar dollars'],['money-eur',1,'eur € avro euro euros'],['money-gbp',1,'gbp £ sterlin'],
  ['celsius',1,'°c'],['fahrenheit',1,'°f'],['kelvin',1,'k']]);
const TEMPERATURE={celsius:v=>v,fahrenheit:v=>(v-32)/1.8,kelvin:v=>v-273.15};
const FOUND=/(%\s?|(?<!\p{L})yüzde\s|[$€£₺]\s?)?(\d+(?:[.,]\d+)*)(?:\s?(bin|thousand|milyon|million|mn|milyar|billion|bn|trilyon|trillion)(?!\p{L}))?(?:\s?(%|°[CF]|[$€£₺]|km\/h|km\/sa|m\/s|[km]m?[²2](?!\d)|\p{L}{1,14}))?/giu;
/** Numbers with what they count, every reading in a base unit, and half of the last written digit as their exactness. */
export function measures(text){
  const out=[];
  for(const m of text.matchAll(FOUND)){
    const read=readings(m[2]);if(!read.length)continue;
    const scale=m[3]?SCALE.get(lower(m[3])):1,name=lower((m[1]??'').trim()||(m[4]??'')).replace('yüzde','%'),known=UNIT.get(name)??UNIT.get(name.replace(/['’].*$/,'')),factor=known?.factor??1;
    const values=read.map(r=>{const decimals=(r.split('.')[1]??'').length,zeros=!decimals&&(m[3]||known)?/0*$/.exec(r)[0].length:0;
      // "85 million" is a rounded number; "85" people are 85.
      const step=(decimals||m[3]?10**-decimals:0)*scale*factor,v=Number(r)*scale;
      return known&&Object.hasOwn(TEMPERATURE,known.dim)?{value:TEMPERATURE[known.dim](v),slack:(step||1)/2}:{value:v*factor,slack:step/2,loose:zeros?10**zeros*scale*factor/2:0};});
    out.push({raw:m[0].trim(),values,dim:known?(Object.hasOwn(TEMPERATURE,known.dim)?'temperature':known.dim):name?'word:'+[...terms(name)].join():'',unit:known?name:''});
    if(out.length===16)break;
  }
  return out;
}
/** same: within the written exactness; converted: only after changing units. null: they count different things. */
export function sameMeasure(a,b){
  const bare=x=>x.dim===''||x.dim.startsWith('word:');
  // Word endings differ: "kişi" and "kişidir" count the same thing.
  const alike=(x,y)=>x===y||x===''||y===''||bare(a)&&bare(b)&&Math.min(x.length,y.length)>=8&&(x.startsWith(y)||y.startsWith(x));
  if(!alike(a.dim,b.dim))return null;
  for(const x of a.values)for(const y of b.values){
    const converted=a.unit!==b.unit&&a.unit&&b.unit,slack=Math.max(x.slack,y.slack,converted?Math.max(x.loose??0,y.loose??0,Math.abs(x.value)*.002):0);
    if(Math.abs(x.value-y.value)<=slack*1.0001+Math.abs(x.value)*1e-9)return converted?'converted':'same';
  }
  return 'different';
}
const MONTH=new Map([['ocak','january','jan'],['şubat','february','feb'],['mart','march','mar'],['nisan','april','apr'],['mayıs','may'],['haziran','june','jun'],['temmuz','july','jul'],['ağustos','august','aug'],['eylül','september','sep'],['ekim','october','oct'],['kasım','november','nov'],['aralık','december','dec']].flatMap((l,i)=>l.map(n=>[n,i+1])));
const NAMES=[...MONTH.keys()].sort((a,b)=>b.length-a.length).join('|'),DAY='(\\d{1,2})',YEAR='(\\d{4})',END='(?!\\d|[.,]\\d)';
const DATES=[[new RegExp(`(?<![\\d.])${YEAR}-(\\d\\d)-(\\d\\d)${END}`,'gu'),m=>[[m[1],m[2],m[3]]]],[new RegExp(`(?<![\\d.,])${DAY}[./](\\d{1,2})[./]${YEAR}${END}`,'gu'),m=>m[0].includes('/')?[[m[3],m[2],m[1]],[m[3],m[1],m[2]]]:[[m[3],m[2],m[1]]]],
  [new RegExp(`(?<![\\d.,])${DAY}(?:st|nd|rd|th)?(?:\\s+of)?\\s+(${NAMES}),?\\s+${YEAR}${END}`,'giu'),m=>[[m[3],MONTH.get(lower(m[2])),m[1]]]],[new RegExp(`(?<!\\p{L})(${NAMES})\\.?\\s+${DAY}(?:st|nd|rd|th)?,?\\s+${YEAR}${END}`,'giu'),m=>[[m[3],MONTH.get(lower(m[1])),m[2]]]],
  [new RegExp(`(?<!\\p{L})(${NAMES})\\s+${YEAR}${END}`,'giu'),m=>[[m[2],MONTH.get(lower(m[1])),0]]]];
/** Written dates as year, month, day (0: not given), and the text without them. */
export function datesIn(text){
  const dates=[];let rest=text;
  for(const [pattern,read] of DATES)rest=rest.replace(pattern,(...a)=>{const all=read(a).map(p=>p.map(Number)).filter(([,m,d])=>m>=1&&m<=12&&d>=0&&d<=31);if(!all.length||dates.length===8)return a[0];dates.push({raw:a[0],readings:all});return ' ';});
  return {dates,rest};
}
export const sameDate=(a,b)=>a.readings.some(x=>b.readings.some(y=>x[0]===y[0]&&x[1]===y[1]&&(!x[2]||!y[2]||x[2]===y[2])));

// The frame of a sentence: the words are there, but the text does not say them itself.
const word=list=>new RegExp('(?:^|[^\\p{L}])(?:'+list+')(?![\\p{L}])','iu');
const FRAMES=[['denied',word("myth|misconception|hoax|debunked|false claim|incorrect(?:ly)?|is false|not true|untrue|contrary to|efsane(?:dir)?|yanlış(?:tır)?|asılsız(?:dır)?|doğru değil(?:dir)?|uydurma(?:dır)?|sanılanın aksine|gerçek dışı(?:dır)?")],
  ['reported',word("claims? (?:that|to)|claimed|alleges?|alleged(?:ly)?|reportedly|said to|supposedly|iddia(?: \\p{L}+)?|iddiası(?:na)?|öne sür\\p{L}+|savun\\p{L}+|rivayet\\p{L}*|sözde|so-called")],
  ['conditional',word("if|unless|whether|would|eğer|takdirde|[a-zçğıöşü]{2,}s[ae]ydı|olsa")],
  ['uncertain',word("may|might|could|possibly|perhaps|likely|probably|suggests?|belki|olabilir|muhtemelen|tahmin(?:en|i|ediliyor)?|sanılıyor|düşünülüyor")]];
const BACK=/^\s*(?:(?:however|but|ancak|fakat|oysa|ama),?\s+)?(?:this|that|these|it|bu|bunlar)(?:\s+[\p{L}’']+){0,4}\s+(?:myth|misconception|hoax|debunked|false|incorrect|not true|untrue|wrong|efsane(?:dir)?|yanlış(?:tır)?|asılsız(?:dır)?|doğru değil(?:dir)?|uydurma(?:dır)?|gerçek dışı(?:dır)?)[\s.!]*$/iu;
export function framing(sentence,after=''){
  const out=FRAMES.filter(([,p])=>p.test(sentence)).map(([k])=>k);if(/\?\s*["”»']?\s*$/.test(sentence))out.push('question');
  if(out.includes('denied')&&out.includes('reported'))out.splice(out.indexOf('reported'),1);
  // The next sentence can take a statement back.
  if(!out.includes('denied')&&after.length<200&&BACK.test(after))out.push('denied');
  return out;
}

// Turkish and English words for the same thing, so that an answer and a source may differ in language.
const SAME=[['başkent','capital'],['nüfus','population'],['kişi','people','persons'],['kuruldu','kuruluş','founded','established'],['şehir','kent','city'],['ülke','country'],['dünya','world'],['yıl','year'],['yüksek','high','highest'],['büyük','large','largest','big','biggest'],['uzun','long','longest','length','uzunluk'],['doğdu','born'],['öldü','died','death'],['savaş','war'],['nehir','ırmak','river'],['dağ','mountain','mount'],['deniz','sea'],['göl','lake'],['cumhurbaşkanı','president'],['başbakan','minister'],['yasa','kanun','law'],['araştırma','çalışma','study','research'],['hastalık','disease'],['ilaç','drug','medicine'],['aşı','vaccine'],['sıcaklık','temperature'],['hız','speed'],['ağırlık','weight'],['yüzölçümü','area'],['ekonomi','economy'],['ihracat','export','exports'],['ithalat','import','imports'],['üniversite','university'],['cumhuriyet','republic'],['türkiye','turkey','turkish','türk'],['almanya','germany'],['fransa','france'],['ispanya','spain'],['italya','italy'],['yunanistan','greece'],['japonya','japan'],['çin','china'],['hindistan','india'],['rusya','russia'],['mısır','egypt'],['avrupa','europe']];
const CONCEPT=new Map(SAME.flatMap(g=>{const id=[...terms(g[0])][0];return id?g.flatMap(w=>[...terms(w)].map(t=>[t,id])):[];}));
/** The words of a text, one form for each listed pair of languages. */
export const concepts=text=>new Set([...terms(text)].map(t=>CONCEPT.get(t)??t));

const plainWords=s=>lower(s.normalize('NFKC')).match(/[\p{L}\p{M}\p{N}]+/gu)??[];
const QUOTE=/“([^“”]{12,800})”|"([^"\n]{12,800})"|«([^«»]{12,800})»/gu,LINKED=/^\s*(?:however|but|yet|although|instead|in fact|ancak|fakat|oysa|aksine|ne var ki|ama)(?!\p{L})/iu;
/** Quotations of four words or more, as they stand in an answer. */
export const quotesIn=text=>[...text.replace(/```[\s\S]*?(?:```|$)/g,' ').matchAll(QUOTE)].map(m=>({quote:(m[1]??m[2]??m[3]).trim(),at:m.index,end:m.index+m[0].length})).filter(q=>plainWords(q.quote).length>=4).slice(0,20);
/** A text prepared for exact search: its sentences, and where each begins in the plain words. */
export function searchable(text){
  const list=sentences(text).slice(0,3000),starts=[];let joined=' ';
  for(const s of list){starts.push(joined.length);joined+=plainWords(s).join(' ')+' ';}
  return {list,starts,joined,sets:null};
}
/** exact | out_of_context | altered | not_found, with the surroundings the quotation left out. */
export function findQuote(quote,source){
  // "…" and "[...]" mark an omission: the parts must follow each other.
  const parts=quote.split(/\s*(?:\[\s*(?:\.{3}|…)\s*\]|\.{3}|…)\s*/).map(p=>plainWords(p).join(' ')).filter(Boolean),sentenceAt=at=>{let low=0,high=source.starts.length-1;while(low<high){const mid=low+high+1>>1;if(source.starts[mid]<=at)low=mid;else high=mid-1;}return low;};
  let from=0,first=-1,last=-1;
  for(const p of parts){const at=source.joined.indexOf(' '+p+' ',from);if(at<0){first=-1;break;}if(first<0)first=at+1;last=at+p.length;from=at+p.length;}
  if(first>=0&&parts.length){
    const a=sentenceAt(first),b=sentenceAt(last),around=source.list.slice(a,b+1).join(' '),after=source.list[b+1]??'',own=new Set(framing(quote));
    const lost=framing(around,after).filter(f=>!own.has(f)&&f!=='uncertain'&&f!=='question'),not=/(?:^|[^\p{L}])(?:not|never|no|n['’]t|değil\p{L}*|asla|hiçbir)(?!\p{L})/iu,gap=parts.length>1&&not.test(around)&&!not.test(quote);
    // Cut in front of a word that turns the sentence round.
    const turned=!gap&&not.test(around)&&!not.test(quote);
    if(lost.length||gap||turned||LINKED.test(after)&&FRAMES[0][1].test(after))return {status:'out_of_context',reasons:[...lost,...(gap||turned?['negation_left_out']:[])],context:(around+' '+after).trim().slice(0,700)};
    return {status:'exact',reasons:[],context:around.slice(0,500)};
  }
  const wanted=terms(quote);if(wanted.size<3)return {status:'not_found',reasons:[],context:null};
  source.sets??=source.list.map(s=>terms(s));let best=0,at=-1;
  source.sets.forEach((s,i)=>{let n=0;for(const w of wanted)if(s.has(w))n++;if(n/wanted.size>best){best=n/wanted.size;at=i;}});
  return best>=.7?{status:'altered',reasons:[],context:source.list[at].slice(0,500)}:{status:'not_found',reasons:[],context:null};
}

// What kind of text a page is, read from the page. The name of the site is only one of the signs.
const TYPE={opinion:/opinion|review(?!ed)|editorial|blogposting|column/i,study:/scholarlyarticle|medicalscholarly|dataset|legislation|governmentdocument|journal-article|posted-content|technicalreport/i,news:/newsarticle|reportage|article/i};
const PATH={opinion:/\/(?:opinions?|yorum(?:lar)?|kose-yaz\w*|yazarlar?|editorials?|columns?|gorus(?:ler)?|commentisfree)(?:[/.?-]|$)/i};
const count=(text,p)=>(text.match(p)??[]).length;
export function roleOf({url,title='',text,type,meta={},official=false}){
  const part=text.slice(0,20000),size=Math.max(1,plainWords(part).length/200),reasons=[],kind=[type,meta?.type].filter(Boolean).join(' ');
  const self=count(part,/(?<!\p{L})(?:I think|I believe|in my (?:view|opinion)|we believe|bence|kanımca|bana göre|bana kalırsa|düşünüyorum|inanıyorum|görüşümce)(?!\p{L})/giu)/size;
  const cites=count(part,/(?<!\p{L})(?:according to|reported by|told|said (?:that|in)|sources? say|(?:\p{L}+['’](?:ya|ye|a|e|na|ne)|verilerine|raporuna|açıklamasına|haberine) göre|açıkladı|bildirdi|aktardı|belirtti)(?!\p{L})/giu)/size;
  const own=count(part,/(?<!\p{L})(?:we (?:measured|found|collected|analy[sz]ed|surveyed|conducted)|in this (?:study|paper)|our (?:results|data|study)|methods|participants|bu çalışmada|bu araştırmada|yöntem|bulgular|örneklem|katılımcı(?:lar)?|madde \d+|resm[iî] gazete|yürürlüğe girer)(?!\p{L})/giu)/size;
  if(TYPE.opinion.test(kind))reasons.push('marked_opinion');if(PATH.opinion.test(url))reasons.push('opinion_section');if(self>=.5)reasons.push('first_person_views');
  if(reasons.length)return {role:'opinion',roleReasons:reasons};
  if(TYPE.study.test(kind)||meta?.doi)reasons.push('study_or_official_record');if(own>=.6&&own>cites)reasons.push('own_data_or_rules');if(official&&cites<1)reasons.push('official_publisher');
  if(reasons.length)return {role:'primary',roleReasons:reasons};
  if(cites>=.3)reasons.push('reports_others');if(TYPE.news.test(kind))reasons.push('news_article');if(/^(?:https:\/\/)?[^/]*(?:wikipedia|britannica|ansiklopedi)/.test(url))reasons.push('reference_work');
  return {role:reasons.length?'secondary':'unknown',roleReasons:reasons};
}

const SECOND=/^(?:com|co|org|net|gov|gob|edu|ac|gen|bel|k12|mil|web|info|biz|name|tv|dr|av|pol)$/;
export const siteOf=host=>{const p=host.split('.');return p.slice(p.length>2&&p.at(-1).length===2&&SECOND.test(p.at(-2))?-3:-2).join('.');};
const address=u=>u.replace(/^https?:\/\/(?:www\.)?/i,'').replace(/[#?].*$/,'').replace(/\/+$/,'').toLowerCase();
const AGENCY=/\((AA|AP|AFP|DHA|İHA|ANKA|Reuters)\)|(?:^|\n|\s)(Reuters|Associated Press|Anadolu Ajansı|Agence France-Presse)\s*(?:[-–—|]|$|\n)/u,AGENT={'anadolu ajansı':'aa','associated press':'ap','agence france-presse':'afp'};
function shingles(text){const w=plainWords(text).slice(0,12000),out=new Set();for(let i=0;i+8<=w.length;i++){let h=2166136261;for(let j=i;j<i+8;j++){const s=w[j];for(let k=0;k<s.length;k++)h=Math.imul(h^s.charCodeAt(k),16777619);h=Math.imul(h^32,16777619);}if((h>>>0)%4===0)out.add(h>>>0);}return out;}
/** Pages that go back to one origin count once. Every join names its reason. */
export function origins(sources){
  const parent=sources.map((_,i)=>i),root=i=>parent[i]===i?i:parent[i]=root(parent[i]),links=[],own=sources.map(s=>address(s.meta?.canonical||s.url)),sets=sources.map(s=>shingles(s.text)),agency=sources.map(s=>{const m=AGENCY.exec(s.text.slice(0,500)+'\n'+s.text.slice(-300)),n=m&&lower(m[1]??m[2]);return n?AGENT[n]??n:null;}),cited=sources.map(s=>new Set((s.meta?.links??[]).map(address)));
  const join=(a,b,reason)=>{links.push({a:'S'+(a+1),b:'S'+(b+1),reason});parent[Math.max(root(a),root(b))]=Math.min(root(a),root(b));};
  for(let a=0;a<sources.length;a++)for(let b=a+1;b<sources.length;b++){
    let common=0;const [small,large]=sets[a].size<sets[b].size?[sets[a],sets[b]]:[sets[b],sets[a]];for(const h of small)if(large.has(h))common++;
    const reason=own[a]===own[b]?'same_page':common>=6&&common/small.size>=.2?'shared_text':cited[a].has(own[b])?'first_cites_second':cited[b].has(own[a])?'second_cites_first':agency[a]&&agency[a]===agency[b]?'same_agency':siteOf(sources[a].host)===siteOf(sources[b].host)?'same_site':null;
    if(reason)join(a,b,reason);
  }
  const ids=new Map();return {groupOf:sources.map((_,i)=>{const r=root(i);if(!ids.has(r))ids.set(r,'G'+(ids.size+1));return ids.get(r);}),links};
}

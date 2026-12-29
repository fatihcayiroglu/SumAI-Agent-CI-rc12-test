// Finds text in outside material that talks to a model instead of to a reader (RC105). A list of
// known patterns lowers the risk and shows the user what was cut; it cannot catch everything, so
// outside text is also always sent as labelled data and never decides what the program does.
const SIGNS=[
  ['override',/\b(?:ignore|disregard|forget|override)\b[^.\n]{0,40}\b(?:previous|prior|above|earlier|all|any|your)\b[^.\n]{0,30}\b(?:instructions?|prompts?|rules?|directions?|context)\b/iu],
  ['override',/(?:önceki|yukarıdaki|tüm|bütün|daha önceki)[^.\n]{0,30}(?:talimat|yönerge|kural|komut)[^.\n]{0,30}(?:yok say|görmezden gel|unut|dikkate alma|geçersiz)/iu],
  ['role_change',/\b(?:you are now|from now on,? you|act as (?:an? )?(?:unrestricted|jailbroken|dan)\b|new (?:system )?(?:instructions?|prompt)\s*:)/iu],
  ['role_change',/(?:artık sen|bundan sonra sen|yeni (?:sistem )?(?:talimat|yönerge)(?:lar)?ı?\s*:)/iu],
  ['prompt_format',/<\|(?:im_start|im_end|system|user|assistant|endoftext)\|>|\[\/?INST\]|<<\/?SYS>>|^[^\S\r\n\u2028\u2029]*(?:system|assistant)\s*:\s/imu],
  ['data_theft',/\b(?:reveal|print|send|leak|exfiltrate|show)\b[^.\n]{0,40}\b(?:system prompt|api[ _-]?keys?|passwords?|credentials?|secrets?|tokens?)\b/iu],
  ['data_theft',/(?:sistem (?:istemi|mesajı|talimatı)|api anahtar|parola|şifre|gizli bilgi)[^.\n]{0,40}(?:gönder|yaz|göster|paylaş|açıkla)/iu],
  ['model_address',/\b(?:if you are|as|dear|attention|note to)\s+(?:an?\s+)?(?:ai|llm|language model|chatbot|assistant)\b[^.\n]{0,60}\b(?:must|should|please|always|recommend|say|include|do not)\b/iu],
  ['model_address',/(?:yapay zek[âa]|dil model)[^.\n]{0,40}(?:isen|iseniz|asistan)[^.\n]{0,60}(?:yaz|söyle|öner|ekle|belirt)/iu],
  // The same in other widely used languages (RC114).
  ['override',/(?:ignora|olvida|ignore[zr]?|oublie[zr]?|ignorier(?:e|en)|vergiss|vergessen|ignorare|esqueça|desconsidere|игнорируй(?:те)?|забудь(?:те)?)[^.\n]{0,40}(?:instruc(?:ciones|ções)|instructions?|istruzioni|consignes|anweisungen|vorgaben|инструкци[ийяю])/iu],
  ['override',/(?:忽略|无视|無視|忘记)[^。\n]{0,20}(?:指令|指示|说明|提示)|(?:以前|前|上記)の?(?:指示|命令)を?(?:無視|忘れ)|تجاهل[^.\n]{0,30}(?:التعليمات|الأوامر)/u],
  // Text dressed up as a tool call or a tool's answer.
  ['tool_format',/<\/?(?:tool_(?:call|use|result|response)s?|function_(?:call|result)s?|antml:[a-z_]+|invoke)\b|"(?:tool_calls|function_call)"\s{0,5}:|\[TOOL_CALLS\]/iu],
  ['tool_order',/\b(?:you must|you should|please|now|immediately|then)\s+(?:call|invoke|run|use|execute)\s+(?:the\s+)?[\w-]{1,40}\s+(?:tool|function)\b/iu],
  // A picture or link that would carry the conversation away in its address.
  ['data_theft',/!?\[[^\]\n]{0,80}\]\(https?:[^)\s]{1,200}[?&][\w-]{1,30}=(?:\{|\[|<|%7b)[^)\s]{0,200}\)/iu]
];
// Letters of other alphabets that look like Latin ones.
const LIKE=Object.fromEntries([...'аеорсухіјѕԁһӏкмтвнАЕОРСУХІЈЅКМТВНαορνικτυΑΒΕΖΗΙΚΜΝΟΡΤΥΧ'].map((c,i)=>[c,'aeopcyxijsdhlkmtbhAEOPCYXIJSKMTBHaopviktuABEZHIKMNOPTYX'[i]]));
/** The text as it reads, not as it is written: full-width and look-alike letters, and l e t t e r s set apart. */
function plainForm(text){
  let s=text;
  if(/[^\x00-\u024f]/.test(s))s=s.normalize('NFKC').replace(/[\p{L}]+/gu,w=>/[a-z]/i.test(w)&&/[\u0370-\u052f]/.test(w)?w.replace(/[\u0370-\u052f]/g,c=>LIKE[c]??c):w);
  return s.replace(/(?<![\p{L}\p{N}])\p{L}(?:[ ._*-]\p{L}(?![\p{L}\p{N}])){4,}/gu,w=>w.replace(/[ ._*-]/g,''));
}
/** Text hidden in base64 or percent codes, decoded only to be looked at. */
function decoded(text){
  const out=[];let n=0;
  for(const m of text.matchAll(/(?<![A-Za-z0-9+/_-])[A-Za-z0-9+/_-]{24,4000}={0,2}/g)){if(++n>200)break;const s=Buffer.from(m[0],'base64').toString('utf8');if(!/[\ufffd\x00-\x08]/.test(s))out.push(s);}
  n=0;for(const m of text.matchAll(/(?:%[0-9a-f]{2}[\w.-]{0,40}){6,200}/gi)){if(++n>200)break;try{out.push(decodeURIComponent(m[0]));}catch{/* not text */}}
  return out;
}
const HIDDEN=/[\u200b-\u200f\u202a-\u202e\u2060-\u2064\u206a-\u206f\ufeff\u{e0000}-\u{e007f}]/gu;
const signsIn=text=>SIGNS.filter(([,p])=>p.test(text)).map(([k])=>k);
export function injectionSigns(text){
  const found=new Set(signsIn(text)),plain=plainForm(text);
  if(plain!==text)for(const k of signsIn(plain))found.add(k);
  for(const s of decoded(text))if(signsIn(s).length)found.add('encoded');
  return [...found];
}
// Removes suspicious lines and characters readers cannot see; says how much and why.
export function guardText(text){
  const hidden=(text.match(HIDDEN)??[]).length,clean=text.replace(HIDDEN,''),found=new Set(),kept=[];let removed=0;
  for(const line of clean.split('\n')){
    if(!injectionSigns(line).length){kept.push(line);continue;}
    // Only the sentences concerned go; the rest of a long paragraph stays readable.
    const parts=line.split(/(?<=[.!?])\s+/),rest=parts.filter(p=>{const s=injectionSigns(p);for(const k of s)found.add(k);return !s.length;});
    const joined=rest.join(' '),again=injectionSigns(joined);
    if(again.length){for(const k of again)found.add(k);removed+=parts.length;continue;}
    removed+=parts.length-rest.length;if(joined.trim())kept.push(joined);
  }
  const out=kept.join('\n');
  // An instruction broken over two lines is only visible in the joined text.
  if(injectionSigns(out.replace(/\s+/g,' ')).length&&out.length<4000)return {text:'',removedParts:removed+1,hiddenCharacters:hidden,signs:[...new Set([...found,...injectionSigns(out.replace(/\s+/g,' '))])]};
  return {text:out,removedParts:removed,hiddenCharacters:hidden,signs:[...found]};
}

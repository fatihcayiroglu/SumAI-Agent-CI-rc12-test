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
  ['model_address',/(?:yapay zek[âa]|dil model)[^.\n]{0,40}(?:isen|iseniz|asistan)[^.\n]{0,60}(?:yaz|söyle|öner|ekle|belirt)/iu]
];
const HIDDEN=/[\u200b-\u200f\u202a-\u202e\u2060-\u2064\u206a-\u206f\ufeff\u{e0000}-\u{e007f}]/gu;
export function injectionSigns(text){return [...new Set(SIGNS.filter(([,p])=>p.test(text)).map(([k])=>k))];}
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

// Recognises data that must not leave the machine or be remembered unasked (RC105, RC108): keys and
// passwords by shape, cards, IBANs and Turkish identity numbers by their check digits.
const SECRET=/\b(?:sk-(?:ant-|proj-|or-)?[\w-]{16,}|AIza[\w-]{30,}|gsk_\w{20,}|xai-\w{20,}|gh[pousr]_\w{20,}|github_pat_\w{20,}|glpat-[\w-]{16,}|xox[abprs]-[\w-]{10,}|AKIA[A-Z0-9]{16}|ya29\.[\w-]{20,}|eyJ[\w-]{8,}\.eyJ[\w-]{8,}\.[\w-]{8,})|-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|https?):\/\/[^\s/:@]{1,64}:[^\s/@]{3,}@/;
const PASSWORD=/(?:^|[^\p{L}])(?:password|passwd|passphrase|pin(?: code)?|api[ _-]?key|secret(?: key)?|access[ _-]?token|parola(?:m|mız|sı)?|şifre(?:m|miz|si)?|pin kodu(?:m)?|api anahtarı(?:m)?)\s*(?:[:=]|is\b|are\b|olarak\b|şu\b)\s*["'“]?(?=[^\s]{4,})[^\s]*[\d\p{P}\p{S}]/iu;
// "şifrem Kedi2024": no sign in between, but a personal password followed by a mixed word.
const MY_PASSWORD=/(?:^|[^\p{L}])(?:parola(?:m|mız)|şifre(?:m|miz)|my (?:password|passphrase|pin)|our (?:password|passphrase))\s+["'“]?(?=\S*\p{L})(?=\S*\d)\S{6,}/iu;
function luhn(d){let sum=0;for(let i=0;i<d.length;i++){let n=Number(d[d.length-1-i]);if(i%2){n*=2;if(n>9)n-=9;}sum+=n;}return sum%10===0;}
function identity(d){const n=[...d].map(Number);return n[0]!==0&&((n[0]+n[2]+n[4]+n[6]+n[8])*7-(n[1]+n[3]+n[5]+n[7])+100)%10===n[9]&&n.slice(0,10).reduce((a,b)=>a+b)%10===n[10];}
function iban(raw){const s=raw.replace(/\s/g,'');if(s.length<15||s.length>34)return false;let r=0;for(const c of s.slice(4)+s.slice(0,4)){const v=parseInt(c,36);r=(r*(v>9?100:10)+v)%97;}return r===1;}
export function looksLikeSecret(text){return SECRET.test(text);}
export function sensitiveKinds(text){
  const out=new Set();
  if(SECRET.test(text)||PASSWORD.test(text)||MY_PASSWORD.test(text))out.add('secret');
  for(const m of text.matchAll(/(?<![\w.])\d(?:[ -]?\d){12,18}(?![\w.]\d)/g)){const d=m[0].replace(/\D/g,'');if(d.length<=19&&luhn(d)&&!/^(\d)\1+$/.test(d))out.add('payment_card');}
  for(const m of text.matchAll(/(?<!\d)\d{11}(?!\d)/g))if(identity(m[0]))out.add('identity_number');
  for(const m of text.matchAll(/\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{2,4}){3,8}\b/g))if(iban(m[0]))out.add('bank_account');
  return [...out];
}

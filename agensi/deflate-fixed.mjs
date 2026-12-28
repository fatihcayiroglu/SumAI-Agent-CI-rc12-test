// Deterministic raw DEFLATE encoder for generated release files only.
// RFC 1951 fixed Huffman codes, greedy bounded LZ77 matching. No platform
// compressor, random seed, clock, native library version or dependency affects
// the bytes. The independent submission reader uses Node's stock inflater.
const WINDOW=32768,MAX_MATCH=258,CHAIN_LIMIT=48;
const LENGTH_BASE=[3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,35,43,51,59,67,83,99,115,131,163,195,227,258];
const LENGTH_EXTRA=[0,0,0,0,0,0,0,0,1,1,1,1,2,2,2,2,3,3,3,3,4,4,4,4,5,5,5,5,0];
const DIST_BASE=[1,2,3,4,5,7,9,13,17,25,33,49,65,97,129,193,257,385,513,769,1025,1537,2049,3073,4097,6145,8193,12289,16385,24577];
const DIST_EXTRA=[0,0,0,0,1,1,2,2,3,3,4,4,5,5,6,6,7,7,8,8,9,9,10,10,11,11,12,12,13,13];
const reverse=(code,bits)=>{let r=0;for(let i=0;i<bits;i++){r=(r<<1)|(code&1);code>>>=1;}return r;};
const fixedCodes=Array.from({length:288},(_,symbol)=>{
  const [code,bits]=symbol<=143?[48+symbol,8]:symbol<=255?[400+symbol-144,9]:symbol<=279?[symbol-256,7]:[192+symbol-280,8];
  return [reverse(code,bits),bits];
});
const distanceCodes=Array.from({length:30},(_,i)=>reverse(i,5));
function table(base,extra,max){
  const out=new Uint16Array(max+1);
  for(let i=0;i<base.length;i++){
    const end=i===base.length-1?max:base[i+1]-1;
    for(let n=base[i];n<=end;n++)out[n]=i;
  }
  return out;
}
const lengthSlot=table(LENGTH_BASE,LENGTH_EXTRA,MAX_MATCH);
const distSlot=table(DIST_BASE,DIST_EXTRA,WINDOW);

export function deflateFixed(data){
  if(!Buffer.isBuffer(data)||data.length>24*1024*1024)throw new Error('invalid_deflate_input');
  // A fixed literal costs at most nine bits. A length-three match costs no
  // more than three such literals. The deliberately larger allocation covers
  // worst-case expansion, the block header and end code without resizing.
  const out=Buffer.allocUnsafe(data.length*2+64);
  let used=0,buffer=0,pending=0;
  const bits=(v,n)=>{
    buffer|=v<<pending;pending+=n;
    while(pending>=8){out[used++]=buffer&255;buffer>>>=8;pending-=8;}
  };
  const literal=s=>bits(fixedCodes[s][0],fixedCodes[s][1]);
  const match=(length,distance)=>{
    const l=lengthSlot[length],d=distSlot[distance];
    literal(257+l);bits(length-LENGTH_BASE[l],LENGTH_EXTRA[l]);
    bits(distanceCodes[d],5);bits(distance-DIST_BASE[d],DIST_EXTRA[d]);
  };
  // One final fixed-code block.
  bits(1,1);bits(1,2);
  const head=new Int32Array(65536),previous=new Int32Array(WINDOW);
  head.fill(-1);previous.fill(-1);
  const hash=p=>((data[p]*251+data[p+1])*251+data[p+2])&65535;
  const insert=p=>{
    if(p+2>=data.length)return;
    const h=hash(p);previous[p&(WINDOW-1)]=head[h];head[h]=p;
  };
  for(let pos=0;pos<data.length;){
    let best=2,distance=0;
    const max=Math.min(MAX_MATCH,data.length-pos),oldest=Math.max(0,pos-WINDOW);
    if(max>=3){
      for(let candidate=head[hash(pos)],searched=0;candidate>=oldest&&candidate<pos&&searched<CHAIN_LIMIT;searched++){
        if(data[candidate]===data[pos]&&data[candidate+1]===data[pos+1]&&data[candidate+2]===data[pos+2]&&
          (best>=max||data[candidate+best]===data[pos+best])){
          let n=3;while(n<max&&data[candidate+n]===data[pos+n])n++;
          if(n>best){best=n;distance=pos-candidate;if(n===max)break;}
        }
        const next=previous[candidate&(WINDOW-1)];
        if(next>=candidate)break; // defensive stop if a ring slot was replaced
        candidate=next;
      }
    }
    const count=distance?best:1;
    if(distance)match(best,distance);else literal(data[pos]);
    for(let i=0;i<count;i++)insert(pos+i);
    pos+=count;
  }
  literal(256);
  if(pending)out[used++]=buffer&255;
  return out.subarray(0,used);
}

// Web archives keep the original EXE archive and the browser's current state as independent, hashed parts.
const encoder=new TextEncoder(),decoder=new TextDecoder('utf-8',{fatal:true});
export const limit=256*1024*1024;
const prefix=encoder.encode('MCHRIVE-WEB/1\n');
const names=['state','capture','desktop'];
export function exactJson(text){
  return JSON.parse(text,(_key,v,context)=>typeof v==='number' && !Number.isSafeInteger(v) &&
    /^-?\d+$/.test(context.source)?context.source:v);
}
async function digest(blob){
  const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer()));
  return Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
}
export async function webArchive(state,prefs,capture,desktop){
  const parts=[['state',new Blob([JSON.stringify({state,prefs})])],['capture',new Blob([JSON.stringify(capture)])]];
  if(desktop)parts.push(['desktop',desktop]);
  const info=[];
  for(const [name,blob] of parts)info.push({name,size:blob.size,hash:await digest(blob)});
  const manifest=encoder.encode(JSON.stringify(info)),length=new Uint8Array(4);
  new DataView(length.buffer).setUint32(0,manifest.length,true);
  const archive=new Blob([prefix,length,manifest,...parts.map(p=>p[1])],{type:'application/octet-stream'});
  if(archive.size>limit)throw Error('웹 백업은 256 MiB까지 지원합니다.');
  return archive;
}
export async function readWebArchive(blob){
  const header=new Uint8Array(await blob.slice(0,prefix.length+4).arrayBuffer());
  if(header.length!==prefix.length+4 || !prefix.every((b,i)=>header[i]===b))throw Error('웹 백업 형식 오류');
  const length=new DataView(header.buffer).getUint32(prefix.length,true);
  let offset=header.length+length;
  if(length>4096 || offset>blob.size)throw Error('웹 백업 목록 오류');
  const manifest=JSON.parse(decoder.decode(await blob.slice(header.length,offset).arrayBuffer()));
  if(!Array.isArray(manifest) || ![2,3].includes(manifest.length))throw Error('웹 백업 항목 오류');
  const result={};
  for(const [i,entry] of manifest.entries()){
    if(entry.name!==names[i] || !Number.isSafeInteger(entry.size) || entry.size<0 || offset+entry.size>blob.size)throw Error('웹 백업 항목 오류');
    const part=blob.slice(offset,offset+entry.size);offset+=entry.size;
    if(await digest(part)!==entry.hash)throw Error('웹 백업 해시 불일치');
    result[entry.name]=part;
  }
  if(offset!==blob.size)throw Error('웹 백업 크기 오류');
  return result;
}

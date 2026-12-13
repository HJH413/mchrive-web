// Each payload is hashed in bounded chunks so large recordings stay file-backed.
const header='MCHRIVE-WEB/2\n';
const encoder=new TextEncoder();
const chunkSize=4*1024*1024;
const maxManifest=32*1024*1024;
async function hashes(blob,onChunk){
  const result=[];
  for(let at=0;at<blob.size;at+=chunkSize){
    const hash=await crypto.subtle.digest('SHA-256',await blob.slice(at,at+chunkSize).arrayBuffer());
    result.push(Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join(''));
    onChunk?.(Math.min(chunkSize,blob.size-at));
  }
  return result;
}
export async function fullArchive(profile,desktop,database,fights,extra,onManifest,onProgress){
  const blobs=[new Blob([JSON.stringify(profile)]),desktop??new Blob(),database];
  function pack(entry){
    if(!entry?.clip)return entry;
    if(!(entry.clip instanceof Blob))throw Error('전투 영상 형식 오류');
    const index=blobs.push(entry.clip)-1;
    return {...entry,clip:index};
  }
  const rows=fights.map(f=>({...pack(f),deaths:(f.deaths??[]).map(pack)}));
  blobs.push(new Blob([JSON.stringify({rows,extra})]));
  const parts=[];
  const total=blobs.reduce((n,b)=>n+b.size,0);
  let done=0;
  for(const b of blobs)parts.push({size:b.size,type:b.type,hashes:await hashes(b,size=>{
    done+=size;
    onProgress?.(done,total);
  })});
  const manifest=encoder.encode(JSON.stringify(parts));
  onManifest?.(manifest);
  if(manifest.length>maxManifest)throw Error('백업 파일 목록이 너무 큽니다.');
  const length=new ArrayBuffer(4);
  new DataView(length).setUint32(0,manifest.length,true);
  return new Blob([header,length,manifest,...blobs],{type:'application/octet-stream'});
}
export async function unpackFull(file,onPercent){
  if(await file.slice(0,header.length).text()!==header)return null;
  const offset=header.length+4;
  const length=new DataView(await file.slice(header.length,offset).arrayBuffer()).getUint32(0,true);
  if(length>maxManifest||offset+length>file.size)throw Error('백업 목록 오류');
  let pos=offset+length;
  const parts=JSON.parse(await file.slice(offset,pos).text()),blobs=[];
  if(!Array.isArray(parts)||parts.length<4)throw Error('백업 구성 오류');
  const total=file.size-pos;
  let checked=0,lastPercent=-1;
  function advance(bytes){
    checked+=bytes;
    const percent=Math.floor(100*checked/total);
    if(percent!==lastPercent)onPercent?.(percent);
    lastPercent=percent;
  }
  for(const part of parts){
    if(!Number.isSafeInteger(part.size)||part.size<0||part.size>file.size-pos||typeof part.type!=='string')throw Error('백업 크기 오류');
    const blob=file.slice(pos,pos+part.size,part.type);
    if(JSON.stringify(await hashes(blob,advance))!==JSON.stringify(part.hashes))throw Error('백업 해시 불일치');
    blobs.push(blob);pos+=part.size;
  }
  if(pos!==file.size)throw Error('백업 크기 오류');
  const {rows,extra}=JSON.parse(await blobs.pop().text());
  let next=3;
  function unpack(entry){
    if(!entry||typeof entry!=='object')throw Error('전투 기록 오류');
    if(entry.clip==null)return entry;
    if(entry.clip!==next||next>=blobs.length)throw Error('전투 영상 연결 오류');
    return {...entry,clip:blobs[next++]};
  }
  const seen=new Set();
  const fights=rows.map(f=>{
    if(!Number.isFinite(f.at)||seen.has(f.at)||!Array.isArray(f.rows)||!Array.isArray(f.deaths))throw Error('전투 기록 오류');
    seen.add(f.at);
    return {...unpack(f),deaths:f.deaths.map(unpack)};
  });
  if(next!==blobs.length)throw Error('전투 영상 목록 오류');
  return {profile:JSON.parse(await blobs[0].text()),desktop:blobs[1].size?blobs[1]:null,database:blobs[2],fights,extra};
}

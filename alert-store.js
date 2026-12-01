import {openProfile,readProfile} from './profile-store.js';
import {fileRefs,desktopSettings,validateConfig,numbers} from './alert-settings.js';

const get=q=>new Promise((resolve,reject)=>{q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error);});
const end=tx=>new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error??Error('알림 설정 저장 실패'));});
export function asData(blob){
  return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result.split(',')[1]);reader.onerror=()=>reject(reader.error);reader.readAsDataURL(blob);});
}
export class AlertStore{
  async open(){
    this.db=await openProfile();
    const saved=await readProfile('alert-settings');
    this.resources=await readProfile('restore');
    this.config=saved??await desktopSettings(this.resources);
    return this;
  }
  async update(change,files=new Map()){
    const tx=this.db.transaction('state','readwrite'),done=end(tx),s=tx.objectStore('state');
    try{
      const c=structuredClone((await get(s.get('alert-settings')))??this.config),before=fileRefs(c);
      change(c);validateConfig(c);const after=fileRefs(c);
      s.put(c,'alert-settings');
      for(const [key,blob] of files)s.put(blob,['alert-file',key]);
      for(const key of before)if(key.startsWith('clip:') && !after.includes(key))s.delete(['alert-file',key]);
      await done;this.config=c;
    }catch(e){try{tx.abort();}catch{}await done.catch(()=>{});throw e;}
  }
  async blob(key){
    if(key.startsWith('desktop:'))return this.resources?.sounds.find(s=>s.name===key.slice(8))?.blob;
    return readProfile(['alert-file',key]);
  }
}
export async function notificationBackup(){
  const db=await openProfile();
  try{
    const tx=db.transaction('state'),s=tx.objectStore('state'),c=await get(s.get('alert-settings'));
    if(!c)return undefined;
    const keys=fileRefs(c).filter(k=>k.startsWith('clip:'));
    const blobs=await Promise.all(keys.map(k=>get(s.get(['alert-file',k]))));
    const files=await Promise.all(blobs.map(asData));
    return {config:c,files:Object.fromEntries(keys.map((k,i)=>[k,files[i]]))};
  }finally{db.close();}
}
function pcm(bytes){
  const text=(a,n)=>String.fromCharCode(...bytes.subarray(a,a+n)),v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  if(bytes.length<12 || text(0,4)!=='RIFF' || text(8,4)!=='WAVE')return false;
  const end=Math.min(bytes.length,8+v.getUint32(4,true));let frame=0;
  for(let p=12;p+8<=end;){
    const type=text(p,4),size=v.getUint32(p+4,true);p+=8;if(size>end-p)return false;
    if(type==='fmt '){
      if(size<16)return false;
      const tag=v.getUint16(p,true),channels=v.getUint16(p+2,true),width=Math.ceil(v.getUint16(p+14,true)/8);
      const extension=[1,0,0,0,0,0,16,0,128,0,0,170,0,56,155,113];
      if((tag!==1 && !(tag===65534 && size>=40 && extension.every((b,i)=>bytes[p+24+i]===b))) ||
        channels<1 || channels>2 || !v.getUint32(p+4,true) || width<1 || width>4)return false;
      frame=channels*width;
    }
    if(type==='data')return frame>0 && size>=frame;
    p+=size+(size%2);
  }
  return false;
}
export async function importAudio(store,files,pack){
  const staged=new Map(),clips={},id=crypto.randomUUID();let hash;
  for(const file of files){
    const path=file.webkitRelativePath?.split('/')??[];
    if(pack && path.length>2)continue;
    const num=/^(\d\d)(?!\d).*\.wav$/i.exec(file.name)?.[1];
    if(pack && !Object.values(numbers).includes(num))continue;
    if(!file.size || file.size>20*1024*1024)throw Error('각 음성 파일은 20MB 이하로 선택해주세요.');
    const bytes=new Uint8Array(await file.arrayBuffer());
    if(pack){
      if(clips[num] || !pcm(bytes))throw Error(num+'번 WAV 형식 또는 중복을 확인해주세요.');
    }else{
      const header=String.fromCharCode(...bytes.subarray(0,12));
      if(!/\.(wav|mp3|ogg|flac|m4a)$/i.test(file.name) || !(/^RIFF....WAVE/s.test(header) || /^(ID3|OggS|fLaC)/.test(header) ||
        header.slice(4,8)==='ftyp' || bytes[0]===255 && (bytes[1]&224)===224))throw Error('지원하는 오디오 파일을 선택해주세요.');
    }
    if(!pack)hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
    const key='clip:'+crypto.randomUUID();staged.set(key,file);clips[num??'single']=key;
  }
  if(pack && !['01','02','03','04','05','06','07'].every(n=>clips[n]))throw Error('음성팩에는 01~07번 WAV가 필요합니다.');
  if(!staged.size)throw Error('음성 파일을 선택해주세요.');
  let storedId=id;
  await store.update(c=>{
    if(!pack){
      const existing=c.sounds.find(s=>s.hash===hash);
      if(existing){storedId=existing.id;staged.clear();return;}
    }
    if(pack){c.packs.push({name:files[0].webkitRelativePath?.split('/')[0]||'사용자 음성팩',id,clips});c.pack=id;}
    else c.sounds.push({id,name:files[0].name,hash,file:[...staged.keys()][0]});
  },staged);
  return storedId;
}

import {generation,openProfile,readProfile} from './profile-store.js';
import {receipt,splitRuntime} from './split-calculator.js';
import {encodeBytes,imageKey,splitIndex,stageSplit} from './split-format.js';

let initialized;
async function transaction(mode,fn){
  const db=await openProfile();
  try{return await new Promise((resolve,reject)=>{
    const tx=db.transaction('state',mode),store=tx.objectStore('state'),req=store.get(splitIndex);
    let result,error;
    req.onsuccess=()=>{try{result=fn(store,req.result);}catch(e){error=e;tx.abort();}};
    tx.oncomplete=()=>resolve(result);tx.onabort=()=>reject(error??tx.error);
  });}finally{db.close();}
}
async function initialize(){
  await Consent.require();
  if(await readProfile(splitIndex)!==undefined)return;
  const original=generation&&(await readProfile('restore'))?.original;
  let seed={rows:[],files:{}};
  if(original){
    const worker=new Worker('./backup-worker.js',{type:'module'});
    try{seed=await new Promise((resolve,reject)=>{
      worker.onmessage=({data})=>data.error?reject(Error(data.error)):resolve(data.result);
      worker.onerror=e=>reject(Error(e.message));worker.postMessage({op:'split',file:original});
    });}finally{worker.terminate();}
  }
  await transaction('readwrite',(store,existing)=>{if(existing===undefined)stageSplit(store,seed);});
}
function ready(){return initialized??=initialize().catch(e=>{initialized=null;throw e;});}
export async function saveSplit(id,draft,attachment=null){
  await ready();
  const row=receipt(draft,await splitRuntime());
  if(!/^[a-f0-9]{32}$/.test(id))throw Error('분배 이력 ID 오류');
  if(attachment&&(draft.mode!=='damage'||attachment.size>60000000||
    Array.from(new Uint8Array(await attachment.slice(0,8).arrayBuffer())).join(',')!=='137,80,78,71,13,10,26,10'))throw Error('첨부 이미지를 확인하세요.');
  await transaction('readwrite',(store,rows)=>{
    const existing=rows.find(r=>r.id===id);
    if(existing){
      if(Object.keys(row).some(k=>JSON.stringify(existing[k])!==JSON.stringify(row[k])))throw Error('이미 저장된 이력입니다.');
      return;
    }
    const created_at=new Date(Date.now()+32400000).toISOString().slice(0,19)+'+09:00';
    if(attachment)store.add(attachment,imageKey(id));
    const updated=[{...row,id,created_at,has_image:!!attachment},...rows];
    updated.sort((a,b)=>b.created_at.localeCompare(a.created_at));store.put(updated,splitIndex);
  });
}
export async function listSplit(query='',page=1){
  await ready();const needle=query.trim().toLowerCase(),rows=(await readProfile(splitIndex)).filter(r=>JSON.stringify(r).toLowerCase().includes(needle));
  const pages=Math.max(1,Math.ceil(rows.length/10));page=Math.max(1,Math.min(page,pages));
  return {total:rows.length,page,pages,rows:rows.slice((page-1)*10,page*10)};
}
export async function removeSplit(id){
  await ready();await transaction('readwrite',(store,rows)=>{store.delete(imageKey(id));store.put(rows.filter(r=>r.id!==id),splitIndex);});
}
export async function splitImage(id){await ready();const blob=await readProfile(imageKey(id));if(!blob)throw Error('저장된 이미지가 없습니다.');return blob;}
export async function splitBackup(){
  await ready();const {rows,requests}=await transaction('readonly',(store,rows)=>({rows,requests:rows.filter(r=>r.has_image).map(r=>[r.id,store.get(imageKey(r.id))])}));
  const files={};for(const [id,request] of requests)files[id]=encodeBytes(new Uint8Array(await request.result.arrayBuffer()));
  return {rows,files};
}

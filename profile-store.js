// An empty generation is the original 3.0 browser profile.
import {stageSplit} from './split-format.js';
import {recordCall} from './record-client.js';
export const pointer='mchrive-profile-id';
export const generation=localStorage.getItem(pointer) || '';
export function profileName(base,id=generation){return id?base+'-'+id:base;}
export function openProfile(id=generation){
  return new Promise((resolve,reject)=>{
    const r=indexedDB.open(profileName('mchrive-accounts',id),2);
    r.onupgradeneeded=({oldVersion})=>{
      if(oldVersion<1)r.result.createObjectStore('state');
      const journal=r.result.createObjectStore('hunts',{keyPath:'id',autoIncrement:true});
      journal.createIndex('key','key',{unique:true});
      journal.createIndex('end','end');
    };
    let blocked=false;
    r.onblocked=()=>{blocked=true;reject(Error('기존 Mchrive 탭을 닫고 새로고침해주세요.'));};
    r.onsuccess=()=>{const db=r.result;db.onversionchange=()=>db.close();if(blocked)db.close();else resolve(db);};
    r.onerror=()=>reject(r.error);
  });
}
export async function readProfile(key){
  if(key===1){
    const account=await recordCall(generation,'account');
    if(account)return account;
    const legacy=await readIndexedProfile(1);
    return recordCall(generation,'seedAccount',legacy??{rows:[],catalogs:{},ledgers:[],focus:null});
  }
  return readIndexedProfile(key);
}
async function readIndexedProfile(key){
  const db=await openProfile();
  try{return await new Promise((resolve,reject)=>{
    const q=db.transaction('state').objectStore('state').get(key);
    q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error);
  });}finally{db.close();}
}
export async function stageProfile(id,state,resources,extra){
  const db=await openProfile(id);
  try{await new Promise((resolve,reject)=>{
    const tx=db.transaction('state','readwrite'),store=tx.objectStore('state');
    const {journal,notifications,split}=state;
    if(split)stageSplit(store,split);
    if(notifications){
      store.put(notifications.config,'alert-settings');
      for(const [key,base64] of Object.entries(notifications.files)){
        const raw=atob(base64);
        store.put(new Blob([Uint8Array.from(raw,c=>c.charCodeAt(0))]),['alert-file',key]);
      }
    }
    store.put(journal?.settings??{enabled:false,targets:null},'hunt-settings');
    for(const [key,rows] of extra?.diagnostics??[]){
      if(!/^diagnostics\/\d{4}-\d{2}-\d{2}$/.test(key)||!Array.isArray(rows))throw Error('진단 기록 오류');
      store.put(rows,key);
    }
    store.put(resources,'restore');
    tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);
  });}finally{db.close();}
}
addEventListener('storage',event=>{if(event.key===pointer && (event.newValue||'')!==generation)location.reload();});

const sharedKeys=['mchrive:journal-tab','mchrive:boss-scheduler-only:v1','maple-watch:boss-targets:v1','maple-watch:boss-plans-ui:v1'];
export const sharedSettings=()=>Object.fromEntries(sharedKeys.map(key=>[key,localStorage.getItem(key)]));
export function applySharedSettings(values){
  if(!values)return;
  for(const key of sharedKeys){
    if(values[key]===null)localStorage.removeItem(key);
    else if(typeof values[key]==='string')localStorage.setItem(key,values[key]);
  }
}
export function portraitSettings(id){
  const rows=[];
  for(const key of Object.keys(localStorage)){
    if(!key.startsWith('["mchrive-portrait",'))continue;
    let parts;try{parts=JSON.parse(key);}catch{continue;}
    if(parts.length===3&&parts[1]===(id||null))rows.push([parts[2],localStorage.getItem(key)]);
  }
  return rows;
}
export async function profileExtras(){
  const db=await openProfile();
  try{
    const diagnostics=await new Promise((resolve,reject)=>{
      const rows=[],request=db.transaction('state').objectStore('state').openCursor(IDBKeyRange.bound('diagnostics/','diagnostics/\uffff'));
      request.onsuccess=()=>{const cursor=request.result;if(!cursor)return resolve(rows);rows.push([cursor.key,cursor.value]);cursor.continue();};
      request.onerror=()=>reject(request.error);
    });
    return {diagnostics,shared:sharedSettings(),portraits:portraitSettings(generation),draft:localStorage.getItem(profileName('operations-draft'))};
  }finally{db.close();}
}

import {openProfile,readProfile,generation} from './profile-store.js';
import {recordCall} from './record-client.js';

const defaults=()=>({enabled:false,targets:null});
const request=q=>new Promise((resolve,reject)=>{q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error);});
const finished=tx=>new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error??Error('사냥 일지 저장 실패'));});
const sql=(op,args)=>recordCall(generation,op,args);
let ready;
async function initialize(){
  return navigator.locks.request('mchrive-journal-upgrade/'+generation,async()=>{
    const db=await openProfile();
    try{
      const settings=await readProfile('hunt-settings'),migrated=await sql('hasHunts');
      let imported;
      const original=settings===undefined&&generation&&(await readProfile('restore'))?.original;
      if(original){
        const worker=new Worker('./backup-worker.js',{type:'module'});
        try{imported=await new Promise((resolve,reject)=>{
          worker.onmessage=({data})=>data.error?reject(Error(data.error)):resolve(data.result);
          worker.onerror=()=>reject(Error('기존 백업의 사냥 일지 읽기 실패'));
          worker.postMessage({op:'journal',file:original});
        });}finally{worker.terminate();}
      }
      if(!migrated){
        const existing=await request(db.transaction('hunts').objectStore('hunts').getAll());
        await sql('seedHunts',existing.length?existing:imported?.rows??[]);
      }
      if(settings===undefined){
        const tx=db.transaction('state','readwrite'),done=finished(tx);
        tx.objectStore('state').put(imported?.settings??defaults(),'hunt-settings');await done;
      }
      return db;
    }catch(e){db.close();throw e;}
  });
}
export const journalEvents=new BroadcastChannel('mchrive-hunting-changes/'+generation);
function notify(){journalEvents.postMessage(null);journalEvents.dispatchEvent(new Event('message'));}
export const journalDatabase=()=>ready??=initialize().catch(e=>{ready=null;throw e;});
export async function journalBackup(){
  await journalDatabase();
  const [rows,settings]=await Promise.all([sql('readHunts'),readProfile('hunt-settings')]);
  return {rows,settings};
}
export async function journalRows(first,stop){await journalDatabase();return sql('readHunts',[first,stop]);}
export async function saveSettings(settings){
  const db=await journalDatabase(),tx=db.transaction('state','readwrite'),done=finished(tx);
  tx.objectStore('state').put(settings,'hunt-settings');await done;notify();
}
export async function applyChanges(operations){
  if(!operations.length)return;
  await journalDatabase();await sql('changeHunts',operations);notify();
}
export async function manualHunt(character,start,end,remove,gaps){
  if(!character?.id)throw Error('캐릭터 정보를 확인해주세요.');
  await journalDatabase();
  await sql('manualHunt',{cid:character.id,name:character.name,start,end,remove,gaps});
  notify();
}
export async function assignCharacter(records,character){
  if(!character?.id||!records.length)throw Error('보정할 구간과 캐릭터를 선택해주세요.');
  await journalDatabase();await sql('assign',{records,character});notify();
}

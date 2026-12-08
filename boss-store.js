import {accessBossProfile,events,readTarget} from './account-store.js';
import {orderedBossCharacters,mergeCharacterOrder,finishedBossPeriod,bossPeriods,bossResources,bossView,initialBoss,kstDay,moveClearDates,tablesForBossEdit} from './boss-ledger.js';
import {readProfile,generation} from './profile-store.js';

let preparation;
async function prepare(){
  const resources=await bossResources();
  if((await readProfile(1))?.bosses)return resources;
  const original=generation&&(await readProfile('restore'))?.original;
  let seed=initialBoss(resources.catalog);
  if(original){
    const worker=new Worker('./backup-worker.js',{type:'module'});
    try{seed=await new Promise((resolve,reject)=>{
      worker.onerror=e=>reject(Error(e.message));worker.onmessage=({data})=>data.error?reject(Error(data.error)):resolve(data.result);
      worker.postMessage({op:'bosses',file:original});
    });}finally{worker.terminate();}
  }
  await accessBossProfile(doc=>{doc.bosses??=seed;},true);return resources;
}
function ready(){return preparation??=prepare().catch(e=>{preparation=null;throw e;});}
export {events};
export async function viewBoss(filters={}){
  const resources=await ready();
  return accessBossProfile((doc,targets)=>({...bossView(doc.bosses,filters,resources),targets}));
}
export async function writeBoss(command){
  const {catalog}=await ready();
  return accessBossProfile((doc,_,domain)=>{
    if(command.operation==='saveCharacterOrder')command={...command,ids:mergeCharacterOrder(doc.bosses,command.ids)};
    if(command.operation==='moveClearDates'){
      const today=kstDay(),stamp=new Date().toISOString();
      doc.bosses=moveClearDates(doc.bosses,command,(tables,cmd)=>domain('boss_command',{tables,catalog,command:cmd,today,stamp}).tables);
      return true;
    }
    const result=domain('boss_command',{tables:tablesForBossEdit(doc.bosses,command),catalog,command,today:kstDay(),stamp:new Date().toISOString()});
    doc.bosses=result.tables;
    if(command.operation==='saveCharacterOrder')doc.bosses.characters=orderedBossCharacters(doc.bosses);
    return result.result;
  },true);
}
function identity(doc,targets,targetId){
  const target=targets.find(t=>t.id===targetId);
  if(!target)throw Error('계정 관리에서 조회 대상을 선택하세요.');
  const ledger=doc.ledgers.find(l=>l.id===target.ledger),connection=doc.rows.find(c=>c.id===target.connection);
  const world=doc.catalogs[ledger.connection].accounts.find(a=>a.id===ledger.account).worlds.find(w=>w.name===ledger.world);
  const source=world.characters.find(c=>c.present&&c.id===target.id);
  return {ocid:source.providerId,name:source.name,world:world.name,account_key:ledger.connection+':'+ledger.account,account:connection.alias};
}
async function resolveBossTarget(targetId){
  await ready();
  const selected=await accessBossProfile((doc,targets)=>identity(doc,targets,targetId)),bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(selected.ocid));
  const id=Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
  const {ocid,...character}=selected;
  await accessBossProfile((doc,targets)=>{
    if(identity(doc,targets,targetId).ocid!==ocid)throw Error('조회 대상이 바뀌었습니다.');
    const old=doc.bosses.characters.find(c=>c.id===id);
    if(old)Object.assign(old,character);else doc.bosses.characters.push({id,...character});
  },true);
  return {id,ocid,character};
}

export async function bindBossTarget(targetId){return (await resolveBossTarget(targetId)).id;}
const ongoing=new Map();
export function refreshBoss(targetId,force=false,skipCompleted=false){
  const key=generation+'/'+targetId+(force===true?'/manual':'/auto')+(skipCompleted?'/skip-completed':'');
  if(ongoing.has(key))return ongoing.get(key);
  const task=syncBoss(targetId,force,skipCompleted).finally(()=>ongoing.delete(key));
  ongoing.set(key,task);
  return task;
}
async function syncBoss(targetId,force,skipCompleted){
  const resources=await ready();
  return navigator.locks.request('mchrive-boss-sync/'+generation+'/'+targetId,async()=>{
    const {id,ocid,character}=await resolveBossTarget(targetId),observed=kstDay(),cacheKey='scheduler/'+id;
    const {cached,finished}=await accessBossProfile(doc=>({
      cached:doc.bosses.meta.find(m=>m.id===cacheKey),
      finished:(skipCompleted||force!==true)&&finishedBossPeriod(doc.bosses.runs,id,observed)
    }));
    if(finished)return id;
    if(!force&&cached?.observed===observed&&Date.now()-cached.at<300000&&Date.now()>=cached.at)return id;
    const payload=await readTarget(targetId,'scheduler/character-state');
    return accessBossProfile((doc,targets,domain)=>{
      const current=identity(doc,targets,targetId);
      if(current.ocid!==ocid||current.account_key!==character.account_key||observed!==kstDay())throw Error('조회 대상 또는 날짜가 바뀌었습니다. 다시 조회하세요.');
      if(payload.character_name!==current.name||payload.world_name!==current.world)throw Error('스케줄러 응답의 캐릭터 또는 월드가 다릅니다. 계정 목록을 갱신하세요.');
      const bosses=domain('boss_scheduler',payload),t=doc.bosses;
      const result=domain('boss_command',{tables:t,catalog:resources.catalog,today:observed,stamp:new Date().toISOString(),
        command:{operation:'apiSync',character_id:id,bosses,observed}});
      doc.bosses=result.tables;
      doc.bosses.meta=doc.bosses.meta.filter(m=>m.id!==cacheKey);
      doc.bosses.meta.push({id:cacheKey,at:Date.now(),observed});return id;
    },true);
  });
}

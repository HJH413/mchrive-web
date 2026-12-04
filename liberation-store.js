import {accessAccountProfile as access} from './account-store.js';
import {identity,samePerson} from './growth-store.js';
import {bossPeriods,kstDay} from './boss-ledger.js';
import {refreshBoss,viewBoss} from './boss-store.js';
import {validLiberation} from './growth-format.js';
async function character(target){
  const person=await access(doc=>identity(doc,target));
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(person.ocid));
  const id=Array.from(new Uint8Array(bytes),byte=>byte.toString(16).padStart(2,'0')).join('');
  return {id,person};
}
export async function readLiberation(target){
  const {id,person}=await character(target);
  const today=kstDay();
  const [bosses,plan]=await Promise.all([
    viewBoss({character:id,today}),
    access(doc=>{samePerson(doc,target,person);return doc.growth?.liberation?.[target]??null;})
  ]);
  return {today,plan,schedulerDate:bosses.characters.find(row=>row.id===id)?.schedulerDate,runs:bosses.runs.map(
    ({boss,difficulty,party,id,cycle,period,planned_date,cleared,clear_date,planned_enabled,scheduler_registered,created_at})=>
      ({boss,difficulty,party,id,cycle,period,planned_date,cleared,clear_date,planned_enabled,scheduler_registered,created_at})
  )};
}
export async function saveLiberation(target,input){
  const {id,person}=await character(target);
  return access(doc=>{
    samePerson(doc,target,person);
    const plans=(doc.growth??={}).liberation??={};
    const day=kstDay(),{week,month}=bossPeriods(day);
    const included=(doc.bosses?.runs??[]).filter(row=>row.character_id===id&&
      row.period===(row.cycle==='monthly'?month:week)&&(row.api_clear??row.clear_override)===true)
      .map(row=>row.period+'/'+row.boss.replace(/\s/g,''));
    const plan={stage:input.stage,traces:input.traces,passUntil:input.passUntil,day,included,difficulties:plans[target]?.difficulties??{}};
    if(!validLiberation(plan))throw Error('퀘스트 단계와 어둠의 흔적 수량을 확인해 주세요.');
    plans[target]=plan;
    return plan;
  },true);
}
export function syncLiberation(target,force){
  return refreshBoss(target.split(':').at(-1),force||'active');
}
export async function saveLiberationDifficulty(target,boss,value){
  return access(doc=>{
    identity(doc,target);
    const plan=doc.growth?.liberation?.[target];
    if(!plan)throw Error('먼저 진행도를 저장해 주세요.');
    const choices=boss===null?{}:{...plan.difficulties};
    if(boss!==null){
      if(value)choices[boss]=value;
      else delete choices[boss];
    }
    if(!validLiberation({...plan,difficulties:choices}))throw Error('예상 난이도를 확인해 주세요.');
    plan.difficulties=choices;
    return plan;
  },true);
}

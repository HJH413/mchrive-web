import {accessAccountProfile,readTarget} from './account-store.js';

import {culvertGroups,culvertScore,culvertWeek,shiftWeekDay} from './culvert-format.js';
export function readCulvert(week){
  return accessAccountProfile((doc,targets)=>({groups:culvertGroups(doc.culvert?.[week]??[]),count:targets.length,
    history:Array.from({length:8},(_,index)=>shiftWeekDay(week,(index-7)*7)).map(day=>({day,groups:culvertGroups(doc.culvert?.[day]??[])})),
    legacy:Object.entries(doc.culvert??{}).filter(([day])=>new Date(day).getUTCDay()===1)
      .sort(([a],[b])=>b.localeCompare(a)),
    first:Object.keys(doc.culvert??{}).filter(key=>new Date(key).getUTCDay()===4&&doc.culvert[key].some(row=>row.score!=null)).sort()[0]??culvertWeek(),current:culvertWeek(),week,end:shiftWeekDay(week,6)}));
}
let ongoing;
export function refreshCulvert(){
  return ongoing??=updateScores(false).finally(()=>{ongoing=null;});
}
const koreanDay=()=>new Date(Date.now()+9*3600000).toISOString().slice(0,10);
function updateScores(automatic){
  return navigator.locks.request('mchrive-culvert-history',async()=>{
    const today=koreanDay();
    const failed=await sync(automatic,today);
    return [...failed,...await importHistory(today)];
  });
}
async function sync(automatic,today){
  const week=culvertWeek();
  const targets=await accessAccountProfile((doc,targets)=>targets.filter(t=>!automatic ||
    !doc.culvert?.[week]?.some(row=>row.id===t.id && row.world===t.world && row.checkedOn===today)));
  const failed=[];
  for(const target of targets){
    try{
      const basic=await readTarget(target.id,'character/basic');
      const scheduler=await readTarget(target.id,'scheduler/character-state');
      if(scheduler.character_name!==target.name||scheduler.world_name!==target.world)throw Error();
      if(!Object.hasOwn(basic,'character_guild_name'))throw Error();
      await accessAccountProfile((doc,current)=>{
        if(today!==koreanDay()||week!==culvertWeek()||!current.some(row=>row.id===target.id&&row.ledger===target.ledger))throw Error();
        const ledger=doc.ledgers.find(row=>row.id===target.ledger);
        const row={id:target.id,name:target.name,world:target.world,connection:ledger.connection,account:ledger.account,
          label:doc.rows.find(r=>r.id===ledger.connection).alias+' · '+target.account,guild:basic.character_guild_name||'',score:culvertScore(scheduler),checkedOn:today};
        doc.culvert??={};
        const rows=doc.culvert[week]??=[];
        const old=rows.findIndex(r=>r.id===row.id&&r.guild===row.guild&&r.world===row.world);
        if(old<0)rows.push(row);
        else{
          const prior=rows[old].score;
          if(prior!=null && (row.score==null || prior>row.score))row.score=prior;
          rows[old]=row;
        }
      },true);
    }catch{failed.push(target.name);}
  }
  return failed;
}

export const historyEvents=new EventTarget();
let importing;
export function importCulvertHistory(){
  return importing??=updateScores(true).finally(()=>{importing=null;});
}
async function importHistory(today){
  const earliest=shiftWeekDay(today,-14);
  const pending=await accessAccountProfile((doc,targets)=>targets.filter(t=>!doc.culvertThursdayImport?.[t.id]?.daysComplete));
  const failed=[];
  for(const target of pending){
    const state=await accessAccountProfile(doc=>doc.culvertThursdayImport?.[target.id]);
    const end=state?.rangeEnd??today;
    const checked=new Set(state?.checked??[]);
    for(let day=shiftWeekDay(end,-14);day<=end;day=shiftWeekDay(day,1)){
      if(day<earliest||checked.has(day))continue;
      if(day===today){
        const synced=await accessAccountProfile(doc=>doc.culvert?.[culvertWeek()]?.some(r=>r.id===target.id&&r.checkedOn===today));
        if(synced)checked.add(day);
        continue;
      }
      try{
      const date=day===today?undefined:day;
      let scheduler;
      try{scheduler=await readTarget(target.id,'scheduler/character-state',undefined,date);}
      catch(error){if(error.code!=='OPENAPI00003'||!date)throw error;}
      const score=scheduler?culvertScore(scheduler):null;
      let basic;
      if(score!==null){
        basic=await readTarget(target.id,'character/basic',undefined,date);
        if(basic.world_name!==scheduler.world_name||basic.character_name!==scheduler.character_name||!Object.hasOwn(basic,'character_guild_name'))throw Error('수로 기록의 길드를 확인하세요.');
      }
      await accessAccountProfile((doc,targets)=>{
        if(!targets.some(t=>t.id===target.id&&t.ledger===target.ledger))throw Error('조회 대상이 변경되었습니다.');
        if(basic){
          const ledger=doc.ledgers.find(l=>l.id===target.ledger);
          const week=culvertWeek(Date.parse(day+'T00:00:00Z'));
          doc.culvert??={};
          const rows=doc.culvert[week]??=[];
          const guild=basic.character_guild_name||'';
          const old=rows.find(r=>r.id===target.id&&r.world===basic.world_name&&r.guild===guild);
          if(old)old.score=Math.max(old.score??0,score);
          else rows.push({id:target.id,name:basic.character_name,world:basic.world_name,connection:ledger.connection,account:ledger.account,
            label:doc.rows.find(r=>r.id===ledger.connection).alias+' · '+target.account,guild,score});
        }
        doc.culvertThursdayImport??={};
        doc.culvertThursdayImport[target.id]={rangeEnd:end,checked:[...checked,day]};
      },true);
      if(basic)historyEvents.dispatchEvent(new Event('change'));
      checked.add(day);
      }catch(error){
        failed.push(target.name+' '+day);
        if(error.status===429||error.status===403||error.code==='OPENAPI00007')return failed;
      }
    }
    const start=earliest>shiftWeekDay(end,-14)?earliest:shiftWeekDay(end,-14);
    let complete=true;
    for(let day=start;day<=end;day=shiftWeekDay(day,1))if(!checked.has(day))complete=false;
    if(complete)await accessAccountProfile(doc=>{
      doc.culvertThursdayImport??={};
      doc.culvertThursdayImport[target.id]={rangeEnd:end,daysComplete:true};
    },true);
  }
  return failed;
}

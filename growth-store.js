import {accessAccountProfile as access, growthDomain as domain} from './account-store.js';
import {kstDay} from './boss-ledger.js';
import {journalKernels,midnight,readJournal} from './hunting-journal.js';
import {journalRows} from './journal-store.js';
export const shift=(day,n)=>new Date(Date.parse(day)+86400000*n).toISOString().slice(0,10);
export const historyEnd=(now=Date.now())=>kstDay(now-26*3600000);
export function identity(doc,target){
  const [cid,aid,id]=target.split(':');
  const connection=doc.rows.find(c=>c.id===cid);
  const account=doc.catalogs[cid]?.accounts.find(a=>a.id===aid&&a.present);
  for(const w of account?.worlds??[]){
    const ledger=doc.ledgers.find(l=>l.active&&l.connection===cid&&l.account===aid&&l.world===w.name);
    const c=w.characters.find(c=>c.id===id&&c.present);
    if(ledger&&w.present&&connection&&c)return {key:connection.key,ocid:c.providerId,name:c.name,level:c.level,world:w.name,scope:[cid,aid,w.name].join(':')};
  }
  throw Error('등록된 월드의 조회 대상을 확인해주세요.');
}
export const who=target=>access(doc=>identity(doc,target));
const growthReads=new Map();
const growthCacheMs=5*60*1000;
export async function api(person,endpoint,params={},refresh=false){
  const query=new URLSearchParams(endpoint==='id'?params:{ocid:person.ocid,...params});
  const path=endpoint+'?'+query,now=Date.now();
  // Current-day observations must be fetched again after the Korean date changes.
  const key=JSON.stringify([person.key,kstDay(now),path]);
  for(const [id,entry] of growthReads)if(!entry.pending&&entry.until<=now)growthReads.delete(id);
  let entry=growthReads.get(key);
  if(!entry||(!entry.pending&&refresh)){
    entry={pending:true,until:0};
    growthReads.set(key,entry);
    entry.value=nexonRead(path,person.key,undefined,'growth/'+endpoint,true).then(data=>{
      entry.pending=false;
      entry.until=Date.now()+growthCacheMs;
      return data;
    }).catch(error=>{growthReads.delete(key);throw error;});
  }else{
    await Consent.require();
    RuntimePolicy.requireApi();
  }
  return entry.value;
}
export function samePerson(doc,target,person){
  const current=identity(doc,target);
  if(current.key!==person.key||current.ocid!==person.ocid||current.scope!==person.scope)throw Error('조회 대상이 변경되었습니다.');
}
export function observation(day,p){
  const level=p.character_level, exp=p.character_exp, raw=p.character_exp_rate, percent=Number(raw);
  if(!Number.isInteger(level)||level<1||level>300||typeof exp!=='string'||!/^\d{1,80}$/.test(exp)||
     typeof raw!=='string'||!raw.trim()||!Number.isFinite(percent)||percent<0||percent>100||p.date!=null&&p.date.slice?.(0,10)!==day)return null;
  return {day,level,exp,percent};
}
export async function history(target){
  const end=historyEnd(),first=shift(end,-30);
  return access(doc=>({target,end,rows:Object.values(doc.growth?.history?.[target]??{}).filter(r=>r.day>=first&&r.day<=end).sort((a,b)=>a.day.localeCompare(b.day))}));
}
export async function fetchHistory(target,days,name){
  const owner=await who(target);let person=owner,key=target;
  if(name){
    const {ocid}=await api(owner,'id',{character_name:name});
    if(typeof ocid!=='string'||!ocid||ocid===owner.ocid)throw Error('기준 캐릭터 또는 닉네임을 확인해주세요.');
    const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(ocid));
    key='public:'+Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('')+':daily';
    person={...owner,ocid};
  }
  const {rows,end}=await history(key),known=new Set(rows.map(r=>r.day)),added={};let warning='',created;
  for(let i=0;i<=days;i++){
    const day=shift(end,-i);
    if(created&&day<created)break;
    if(known.has(day))continue;
    try{
      const p=await api(person,'character/basic',{date:day});
      if(/^\d{4}-\d\d-\d\d/.test(p.character_date_create))created=p.character_date_create.slice(0,10);
      const row=observation(day,p);if(row)added[day]=row;
    }catch(e){warning=e.message;break;}
  }
  if(Object.keys(added).length)await access(doc=>{
    samePerson(doc,target,owner);
    const g=doc.growth??={},h=g.history??={};Object.assign(h[key]??={},added);
  },true);
  return {identity:key,warning};
}
let kernels;
export async function hunting(day){
  const start=midnight(day);
  const [k,rows,characters]=await Promise.all([kernels??=journalKernels(),journalRows(start-60,start+86460),access(doc=>doc.ledgers.filter(l=>l.active).flatMap(l=>
    (doc.catalogs[l.connection]?.accounts.find(a=>a.id===l.account)?.worlds.find(w=>w.name===l.world)?.characters??[]).flatMap(c=>{
      const key=[l.connection,l.account,c.id].join(':');
      const local=(l.characters??[]).find(r=>r.api_character_id===c.id||!r.api_character_id&&r.nickname===c.name);
      return [{id:'api:'+c.id,targetKey:key},...(local?[{id:local.id,targetKey:key}]:[])];
    })))]);
  return {...readJournal(k.reader,rows,day),characters};
}
const attempted=new Map();
let lastSweep=0;
export async function dueGrowth(){
  const now=Date.now(),age=now-lastSweep;
  if(lastSweep&&age>=0&&age<300000&&kstDay(lastSweep)===kstDay(now))return;
  lastSweep=now;
  await dailyExperience();
}
export async function dailyExperience(){
  if(!['normal','screen_stop'].includes(RuntimePolicy.mode()))return;
  return navigator.locks.request('mchrive-growth-exp',async()=>{
    const day=kstDay(),now=Date.now();
    for(const [key,at] of attempted)if(now-at>=300000||!key.startsWith(day))attempted.delete(key);
    const jobs=await access((doc,_,run)=>doc.rows.flatMap(c=>run('assigned_jobs',{cid:c.id,accounts:doc.catalogs[c.id]?.accounts??[],day,attempts:[...attempted.keys()].map(k=>k.slice(10))})));
    const results=[];
    for(const [target,ocid,world] of jobs){
      attempted.set(day+target,now);
      try{
        const person=await who(target),r=observation(day,await api(person,'character/basic'));
        if(r&&person.ocid===ocid&&person.world===world)results.push([target,ocid,world,{day,level:r.level,exp:r.exp}]);
      }catch{/* Keep the previous observation and retry after the desktop cooldown. */}
    }
    if(results.length&&kstDay()===day)await access((doc,_,run)=>{
      const updated=run('assigned_results',{document:{version:1,connections:doc.catalogs},results});
      if(updated)doc.catalogs=updated.connections;
    },true);
  });
}
export async function assignments([cid,aid,world],ids){
  const get=doc=>doc.catalogs[cid]?.accounts.find(a=>a.id===aid&&a.present)?.worlds.find(w=>w.name===world&&w.present)?.characters??[];
  const desired=c=>c.present&&ids.includes(c.id)?world:null;
  if(await access(doc=>get(doc).some(c=>(c.growthWorld??null)!==desired(c))))await access(doc=>{
    for(const c of get(doc)){if(desired(c))c.growthWorld=world;else delete c.growthWorld;}
  },true);
  await dailyExperience();
}
export async function unionQuery(target,previous,artifact){
  const person=await who(target),result={};let failed=false;
  if(artifact){
    for(const [op,endpoint] of [['artifact_summary','user/union'],['artifact','user/union-artifact']]){
      try{Object.assign(result,await domain(op,await api(person,endpoint)));}catch{failed=true;}
    }
  }else{
    try{const p=await api(person,'user/union');if(!Number.isInteger(p.union_level)||p.union_level<0||p.union_level>30000)throw Error();
      Object.assign(result,{level:p.union_level,grade:p.union_grade??'',error:''});}catch{result.error='공식 유니온 레벨 조회 실패';}
    try{Object.assign(result,await domain('champions',await api(person,'user/union-champion')),{championError:''});}catch{result.championError='유니온 챔피언 조회 실패';}
    try{const p=(await api(person,'user/union-raider')).union_max_point;result.maxPoints=Number.isSafeInteger(p)&&p>=0?p:null;result.pointsRefreshFailed=false;}catch{result.pointsRefreshFailed=true;}
    const day=kstDay(), time=new Date(Date.now()+32400000).toISOString().slice(11,16);
    for(const date of [...(time>='09:30'?[day]:[]),shift(day,-1)]){
      try{
        const {ranking}=await api(person,'ranking/union',{date});
        const r=ranking.find(r=>r.world_name===person.world&&r.character_name===person.name&&Number.isSafeInteger(r.union_power)&&r.union_power>=0);
        result.powerError=r?'':'전투력 정보 없음';
        if(r){result.power=r.union_power;result.powerDate=/^\d{4}-\d\d-\d\d$/.test(r.date)?r.date:null;break;}
      }catch{result.powerError='유니온 전투력 조회 실패';}
    }
  }
  await access(doc=>samePerson(doc,target,person));
  return domain('union_result',{previous,result,same:true,artifact,failed});
}

async function datedCharacter(person,endpoint,date,refresh=false){
  const live=date===kstDay();
  const row=await api(person,'character/'+endpoint,live?{}:{date},refresh);
  if((!live || row.date!=null) && row.date?.slice(0,10)!==date)throw Object.assign(Error('해당 날짜의 기록이 없습니다.'),{code:'NO_DATED_RECORD'});
  return row;
}
const skillEndpoints={five:['vmatrix','v_core'],six:['hexamatrix','hexa_core']};
function validatePeriod(before,after){
  const valid=day=>/^\d{4}-\d{2}-\d{2}$/.test(day) && day>='2023-12-21' && day<=kstDay() && shift(day,0)===day;
  if(!valid(before)||!valid(after)||before>=after)throw Error('비교할 두 날짜를 확인해 주세요.');
}
async function skillSnapshots(target,person,dates){
  const saved=await access(doc=>doc.growth?.skillDays?.[target]??{});
  const result={},updates={};
  for(const date of dates){
    result[date]={};
    await Promise.all(Object.entries(skillEndpoints).map(async([key,[endpoint,prefix]])=>{
      const field='character_'+prefix+'_equipment';
      const historical=date<kstDay();
      let cores=historical?saved[date]?.[key]:null;
      if(!cores){
        try{
          const row=await datedCharacter(person,endpoint,date);
          if(!Array.isArray(row[field])){
            if(historical && row[field]===null)result[date][key+'Missing']=true;
            return;
          }
          cores=row[field].map(core=>[core[prefix+'_name'],core[prefix+'_type'],core[prefix+'_level']]);
          if(!cores.every(([name,type,level])=>typeof name==='string' && typeof type==='string' && Number.isInteger(level) && level>=0 && level<=60))return;
          if(historical)(updates[date]??={})[key]=cores;
        }catch(error){
          if(historical && (error.code==='NO_DATED_RECORD'||error.status===404||error.code==='OPENAPI00004'))result[date][key+'Missing']=true;
          else result[date][key+'Error']=error;
          return;
        }
      }
      result[date][key]={date,[field]:cores.map(([name,type,level])=>({
        [prefix+'_name']:name,[prefix+'_type']:type,[prefix+'_level']:level
      }))};
    }));
  }
  if(Object.keys(updates).length)await access(doc=>{
    samePerson(doc,target,person);
    const growth=doc.growth??={},byTarget=(growth.skillDays??={})[target]??={};
    for(const [day,parts] of Object.entries(updates))Object.assign(byTarget[day]??={},parts);
  },true);
  return result;
}
export async function journalSkillDays(target,before,after){
  validatePeriod(before,after);
  const start=before>shift(after,-7)?before:shift(after,-7),dates=[];
  for(let date=start;date<=after;date=shift(date,1))dates.push(date);
  const snapshots=await skillSnapshots(target,await who(target),dates);
  // A daily cost needs both snapshots. Drop only the leading unavailable history.
  let first=0;
  while(first<dates.length && snapshots[dates[first]].sixMissing)first++;
  const days=dates.slice(first+1).map((date,i)=>{
    const previous=snapshots[dates[first+i]],current=snapshots[date];
    return {date,five:[previous.five,current.five],six:[previous.six,current.six]};
  });
  const failure=dates.map(date=>snapshots[date].sixError).find(Boolean);
  if(failure)throw failure;
  return {start,days:days.reverse(),historyEnded:first>0};

}
export async function journalComparison(target,before,after){
  validatePeriod(before,after);
  const person=await who(target);
  const live=after===kstDay();
  const saved=live?{}:await access(doc=>doc.growth?.comparisonDays?.[target]?.[after]??{});
  const updates={};
  async function cached(field,read){
    if(Object.hasOwn(saved,field)&&(!field.startsWith('icons')||Object.keys(saved[field]??{}).length))return saved[field];
    const value=await read();
    if(!live && value!=null)updates[field]=value;
    return value;
  }
  const skillIcons=grade=>cached('icons'+grade,async()=>{
    const row=await api(person,'character/skill',{character_skill_grade:grade,...(live?{}:{date:after})},live);
    if(!Array.isArray(row.character_skill))return null;
    const icons=Object.fromEntries(row.character_skill.filter(s=>s.skill_icon?.startsWith('https://open.api.nexon.com/')).map(s=>[s.skill_name,s.skill_icon]));
    return Object.keys(icons).length?icons:null;
  }).catch(()=>null);
  const [basic,skills,icons,vIcons,specialPresets]=await Promise.all([
    cached('basic',()=>datedCharacter(person,'basic',after,live).then(row=>row.character_class_level==null?null:{character_class_level:row.character_class_level}))
      .then(row=>({pair:[null,row]})).catch(error=>({error:error.message})),
    skillSnapshots(target,person,[before,after]),
    skillIcons('6'),skillIcons('5'),
    cached('specialPresets',async()=>{
      const row=await datedCharacter(person,'vmatrix',after,live);
      if(!Array.isArray(row.character_v_core_equipment))return null;
      const entries=[];
      for(let preset=1;preset<=5;preset++){
        for(const core of row['character_v_core_equipment_preset_'+preset]??[]){
          if(core.v_core_type?.replaceAll(' ','')==='특수코어' && core.v_core_name)
            entries.push({name:core.v_core_name,level:core.v_core_level,preset});
        }
      }
      return entries;
    }).catch(()=>null)
  ]);
  if(Object.keys(updates).length)await access(doc=>{
    samePerson(doc,target,person);
    const growth=doc.growth??={},byTarget=(growth.comparisonDays??={})[target]??={};
    Object.assign(byTarget[after]??={},updates);
  },true);
  return {basic,icons:icons??{},vIcons:vIcons??{},specialPresets,five:{pair:[skills[before].five,skills[after].five]},six:{pair:[skills[before].six,skills[after].six]}};
}

import {identity} from './growth-store.js';
import {lookupCharacterBasicByName} from './character-lookup.js';
import {trackAppointment} from './calendar-sync.js';
import {appointmentAccountNames,appointmentGuestConflict,appointmentNameKey,appointmentPartyProfiles,changeAppointment,fillAppointmentPartyProfiles,hasMissingAppointmentPartyProfile} from './appointments.js';
import {accessAccountProfile as access,events,portraitUrl,recoverPortrait,refreshBossPortrait} from './account-store.js';
import {bindBossTarget,viewBoss,writeBoss} from './boss-store.js';
import {kstDay,bossPeriods} from './boss-ledger.js';
import {dateAt,journalKernels,midnight,readJournal,daySeconds} from './hunting-journal.js';
import {journalEvents,journalRows} from './journal-store.js';
import {generation,readProfile} from './profile-store.js';
import {equipmentCalendar} from './equipment-history.js';
import {checkedMemo,dailyActivity} from './home-data.js';

async function restoreMemos(){
  if(!generation||await access(doc=>doc.homeMemos!==undefined))return;
  const original=(await readProfile('restore'))?.original;
  if(!original)return;
  const worker=new Worker('./backup-worker.js',{type:'module'});
  try{
    const memos=await new Promise((resolve,reject)=>{
      worker.onmessage=({data})=>data.error?reject(Error(data.error)):resolve(data.result);
      worker.onerror=e=>reject(Error(e.message));worker.postMessage({op:'homeMemos',file:original});
    });
    await access(doc=>{doc.homeMemos??=memos;},true);
  }finally{worker.terminate();}
}

let portraitCache;
async function restoredPortraits(){
  if(!generation)return {};
  const restored=await readProfile('restore');
  const rows=restored?.settings?.['boss-details.json']?.rows??{};
  return Object.fromEntries(Object.entries(rows).filter(([,row])=>
    typeof row?.image==='string' && row.image.startsWith('data:image/png;base64,')));
}

async function snapshot(){
  const [bosses,portraits]=await Promise.all([viewBoss(),portraitCache??=restoredPortraits().catch(error=>{portraitCache=null;throw error;})]);
  const data=await access((doc,targets)=>{
    const roster=targets.map(t=>{
      const ledger=doc.ledgers.find(l=>l.id===t.ledger),account=doc.catalogs[t.connection].accounts.find(a=>a.id===ledger.account);
      const provider=account.worlds.find(w=>w.name===t.world).characters.find(c=>c.id===t.id);
      const local=(ledger.characters??[]).filter(c=>c.active!==false&&c.nickname===t.name);
      return {...t,connectionId:t.connection,mapleAccountId:ledger.account,mapleAccountName:account.alias,account:doc.rows.find(r=>r.id===t.connection)?.alias??t.account,canSync:!!doc.rows.find(r=>r.id===t.connection)?.lastTestOk,key:[t.connection,ledger.account,t.id].join(':'),provider:provider.providerId,
        image:portraitUrl(ledger.basic?.[t.id]?.image),previousImage:portraitUrl(ledger.basic?.[t.id]?.previousImage),localId:(local.find(c=>c.api_character_id===t.id)??local.find(c=>!c.api_character_id))?.id??'api:'+t.id};
    });
    return {...dailyActivity(doc.ledgers,targets),equipmentChanges:equipmentCalendar(doc.equipmentHistory,roster),roster,meta:doc.bosses.meta,appointments:doc.appointments??[],memos:doc.homeMemos??{},
      accounts:doc.ledgers.filter(l=>l.active!==false).map(l=>{
        const account=doc.catalogs[l.connection]?.accounts.find(a=>a.id===l.account&&a.present);
        const linked=account?.worlds.some(w=>w.present&&w.name===l.world);
        const alias=linked&&doc.rows.find(row=>row.id===l.connection)?.alias;
        return {id:l.id,name:alias?[alias,l.world].join(' · '):l.name,world:l.world};
      })};
  });
  const known=new Map(bosses.characters.map(c=>[c.id,c.name]));
  const today=kstDay(),week=bossPeriods(today).week,targetMap={},levels=new Map(),rows={};
  const roster=await Promise.all(data.roster.map(async({provider,...c})=>{
    const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(provider));
    const id=Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('');
    if(known.has(id)){
      targetMap[c.key]=id;levels.set(id,c.level);
    }
    const stamp=data.meta.find(m=>m.id==='scheduler/'+id)?.observed;
    const cached=portraits[c.key];
    rows[c.key]={target:c.key,currentWeek:!!stamp&&bossPeriods(stamp).week===week,image:c.image,
      fallbackImage:cached?.image,previousImage:c.previousImage};
    return c;
  }));
  const runs=bosses.runs.map(r=>({...r,character_name:r.character_name??known.get(r.character_id)}));
  return {...data,roster,today,ledger:{items:Object.entries(bosses.catalog.rewards.items).map(([id,item])=>({id,...item})),today,targetMap,runs,prices:bosses.prices,events:bosses.events??[]},bossLevels:levels,bossDetails:{rows}};
}

export function homeControls(byId,openPlan,openDay){
  const panel=byId('home-panel'),frame=byId('home-frame'),note=byId('home-status');
  const listeners=new Set();
  let data,selected='',revision=0,seq=0,kernels,preparation;
  const current=()=>data?.roster.find(c=>c.key===selected);
  const showError=e=>{note.textContent=e.message;};
  function view(){
    const c=current(),{roster,accounts,accountActivity,ledger}=data;
    const ids=new Set((c?[c]:roster).map(t=>ledger.targetMap[t.key]).filter(Boolean));
    const activity=c?Object.fromEntries(Object.entries(accountActivity).filter(([,v])=>v[c.ledger]).map(([day,v])=>[day,v[c.ledger]])):data.activity;
    const {today,memos,bossLevels,bossDetails}=data;
    return {current:c,roster,props:{today,equipmentChanges:data.equipmentChanges,appointments:data.appointments,memos,bossLevels,bossDetails,accountActivity,activity,accounts:c?accounts.filter(a=>a.id===c.ledger):accounts,
      ledger:{...ledger,events:ledger.events.filter(e=>ids.has(e.character_id)),targetMap:ledger.targetMap,prices:ledger.prices,runs:ledger.runs.filter(r=>ids.has(r.character_id))},huntingRevision:revision}};
  }
  function emit(){if(data&&listeners.size){const value=view();for(const fn of listeners)fn(value);}}
  const partyProfiles=new Map();
  const bridge={view,async lookupPartyMember(target,input){
    const name=input.trim();
    if(!/^[\p{L}\p{N}]{1,14}$/u.test(name))throw Error('캐릭터 닉네임을 확인해 주세요.');
    const key=appointmentNameKey(name);
    return navigator.locks.request('mchrive-party-member/'+generation+'/'+key,async()=>{
      const {person,saved,missing}=await access(doc=>{
        const host=identity(doc,target);
        const conflict=appointmentGuestConflict(name,[host.name],appointmentAccountNames(doc,target));
        if(conflict)throw Error(conflict);
        const events=doc.appointments??[];
        return {person:host,saved:appointmentPartyProfiles(events).get(key),missing:hasMissingAppointmentPartyProfile(events,key)};
      });
      if(saved)return saved;
      const now=Date.now();
      for(const [key,entry] of partyProfiles)if(entry.until<=now)partyProfiles.delete(key);
      let profile=partyProfiles.get(key)?.profile;
      if(!profile){
        const row=await lookupCharacterBasicByName(name,person.key);
        profile={name:row.character_name,world:row.world_name??'',job:row.character_class??'',level:row.character_level??null,image:portraitUrl(row.character_image)};
        partyProfiles.set(key,{profile,until:Date.now()+5*60*1000});
      }
      if(missing)await access(doc=>fillAppointmentPartyProfiles(doc.appointments??[],key,profile),true);
      return profile;
    });
  },subscribe(fn){listeners.add(fn);if(data)fn(view());return ()=>listeners.delete(fn);},
    choose(key){selected=key;emit();},openManagement:()=>byId('accounts').scrollIntoView(),
    openPlan:id=>openPlan(id).catch(showError),
    openJournal:day=>openDay?openDay(day,current()?.localId).catch(showError):showError(Error('사냥 일지를 열 수 없습니다.')),
    async readHuntingDay(day,monthOnly){
      const cid=current()?.localId,first=midnight(day),days=monthOnly?new Date(Date.UTC(+day.slice(0,4),+day.slice(5,7),0)).getUTCDate():1;
      try{
        const [k,rows]=await Promise.all([kernels??=journalKernels(),journalRows(first,first+days*daySeconds)]);
        const dates=monthOnly?Array.from({length:days},(_,i)=>dateAt(first+i*daySeconds)):null;
        return readJournal(k.reader,rows,day,cid,dates);
      }catch(e){showError(e);return null;}
    },
    async send(cmd){
      if(cmd.action==='appointment'){
        const committed=await access(doc=>trackAppointment(doc,cmd,window.mchriveDevChangeAppointment??changeAppointment),true);
        committed?.();
        await refresh();return true;
      }
      try{
        if(cmd.action==='nexonApi' && cmd.operation==='recoverPortrait'){
          const target=data?.roster.find(c=>c.key===cmd.target);
          if(!target)return false;
          await recoverPortrait(target.id);return true;
        }
        if(cmd.action==='nexonApi'&&cmd.operation==='bossLedger'){await writeBoss(cmd.payload);await refresh();return true;}
        if(cmd.action==='homeMemo'){
          const memo=checkedMemo(cmd.day,cmd.memo);
          await access(doc=>{const notes=doc.homeMemos??={};if(memo===null)delete notes[cmd.day];else notes[cmd.day]=memo;},true);
          await refresh();return true;
        }
        return false;
      }catch(e){showError(e);return false;}
    }};
  async function refresh(){
    if(!panel.open)return;
    const ticket=++seq;
    await (preparation??=restoreMemos().catch(e=>{preparation=null;throw e;}));
    const next=await snapshot();
    if(ticket!==seq||!panel.open)return;
    data=next;note.textContent='';
    if(!frame.home){frame.home=bridge;if(window.frameElement?.id!=='browser-services')frame.src='./growth/home.html';}emit();
  }
  const attempts=new Map();
  const portraitChecks=new Map();
  async function syncSummaries(){
    if(!data||!panel.open)return;
    for(const c of data.roster){
      const nowPortrait=Date.now(),firstPortrait=!portraitChecks.has(c.key);
      if(window.frameElement?.id!=='browser-services'&&nowPortrait-(portraitChecks.get(c.key)??0)>=300000){
        portraitChecks.set(c.key,nowPortrait);
        try{await refreshBossPortrait(c.id,firstPortrait);}catch{/* Keep the last known portrait while offline. */}
      }
      const bound=data.ledger.targetMap[c.key];
      if(bound)continue;
      const key=c.key+'/'+c.canSync,now=Date.now(),last=attempts.get(key);
      if(last!==undefined&&now>=last&&now-last<300000&&kstDay(last)===kstDay(now))continue;
      attempts.set(key,now);
      try{
        if(!bound)await bindBossTarget(c.id);
      }catch{/* Saved plans remain available while the scheduler is unavailable. */}
    }
  }
  const update=()=>{if(panel.open)refresh().then(syncSummaries).catch(showError);};
  events.addEventListener('change',update);
  journalEvents.addEventListener('message',()=>{revision++;if(panel.open)emit();});
  panel.addEventListener('toggle',update);
  setInterval(()=>{if(panel.open&&!document.hidden){if(data?.today!==kstDay())update();else syncSummaries().catch(showError);}},30000);
  update();
  return bridge;
}

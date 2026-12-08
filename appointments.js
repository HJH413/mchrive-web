export function monthlyBoss(boss){
  return typeof boss==='string' && boss.replace(/\s/g,'').includes('검은마법사');
}
function scheduledDay(event,day){
  const gap=(Date.parse(day)-Date.parse(event.day))/86400000;
  return gap===0 || event.weekly && gap>0 && (monthlyBoss(event.boss)?day.slice(8)===event.day.slice(8):gap%7===0) && (!event.until||day<=event.until);
}
export function occurs(event,day){return scheduledDay(event,day)&&!event.overrides?.[day]?.skipped;}
const validDay=s=>typeof s==='string' && /^\d{4}-\d\d-\d\d$/.test(s) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0,10)===s;
export const appointmentColors = Object.freeze({
  '#16808a':'청록', '#34784d':'초록', '#73852c':'연두', '#b38216':'황금',
  '#c46623':'주황', '#c44c53':'빨강', '#bb5084':'분홍', '#8356ac':'보라',
  '#4767ac':'파랑', '#607487':'회청',
  '#75d6c7':'민트', '#8bc98c':'연초록', '#c4d95a':'라임', '#ffdc39':'노랑',
  '#ffac78':'살구', '#fa877d':'산호', '#f3a7d1':'연분홍', '#c4a9e9':'라벤더',
  '#83c9f2':'하늘', '#996d51':'갈색'
});
export const defaultAppointmentColor='#16808a';
export const appointmentReminderLeads=Object.freeze([-1,0,5,10,30]);
const validTime=s=>typeof s==='string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
const label=(s,max)=>typeof s==='string' && s.trim().length>0 && s.length<=max;
function validMembers(e){
  if(e.openSlots!==undefined&&(!Array.isArray(e.openSlots)||new Set(e.openSlots).size!==e.openSlots.length||
    !e.openSlots.every(i=>Number.isInteger(i)&&i>=0&&i<e.size-1&&e.members?.[i]===null)))return false;
  if(e.members===undefined)return true;
  if(!Array.isArray(e.members)||e.members.length!==e.size-1)return false;
  return e.members.every(m=>m===null || m && label(m.name,200) &&
    [m.world,m.job].every(v=>v===undefined || typeof v==='string' && v.length<=80) &&
    (m.level==null || Number.isInteger(m.level) && m.level>0) &&
    (!m.image || typeof m.image==='string' && m.image.length<=4096 && m.image.startsWith('https://open.api.nexon.com/static/maplestory/character/look/')));
}
const threePersonBosses=new Set(['유피테르','발드릭스','림보','벨로나','찬란한흉성','흉성','최초의대적자','대적자']);
const difficulty=/^(?:이지|노말|노멀|하드|카오스|익스트림)|(?:이지|노말|노멀|하드|카오스|익스트림)$/g;

/** @param {string} label */
export function appointmentPartyLimit(label){
  let limit=6;
  for(const entry of label.split(/[,，]/)){
    const name=entry.replace(/\s/g,'').replace(difficulty,'');
    if(name==='스우')return 2;
    if(threePersonBosses.has(name))limit=3;
  }
  return limit;
}
/** @param {string} name */
export const appointmentNameKey=name=>name.trim().normalize('NFC').toLocaleLowerCase('ko');

/** @param {string} name @param {Iterable<string>} occupied @param {Iterable<string>} accountNames */
export function appointmentGuestConflict(name,occupied,accountNames){
  const key=appointmentNameKey(name);
  if(Array.from(occupied,appointmentNameKey).includes(key))return '이미 파티에 있는 캐릭터예요.';
  if(Array.from(accountNames,appointmentNameKey).includes(key))return '내 캐릭터와 같은 메이플ID라 함께 등록할 수 없어요.';
  return '';
}

export function appointmentPartyMembers(event){
  if(!event)return [];
  return event.members??event.party.split(/[,，]/)
    .map(name=>name.trim()).filter(name=>name&&!['솔로','미정'].includes(name)).map(name=>({name}));
}

export function appointmentPartyProfiles(events){
  const profiles=new Map();
  for(const event of events){
    for(const member of appointmentPartyMembers(event)){
      if(!member||member.world===undefined)continue;
      const key=appointmentNameKey(member.name);
      profiles.set(key,{...member,image:member.image||profiles.get(key)?.image});
    }
  }
  return profiles;
}

function missingPartyProfile(event,key){
  const members=appointmentPartyMembers(event), count=event.size??members.length+1;
  if(count>6||members.length>count-1)return;
  if(members.some(m=>m&&m.world===undefined&&appointmentNameKey(m.name)===key))return {members,count};
}

export function fillAppointmentPartyProfiles(events,key,profile){
  for(const event of events){
    const missing=missingPartyProfile(event,key);
    if(!missing)continue;
    const {members,count}=missing;
    event.size=count;
    event.members=Array.from({length:count-1},(_,i)=>{
      const member=members[i];
      return member&&member.world===undefined&&appointmentNameKey(member.name)===key?{...profile,name:member.name}:member??null;
    });
  }
}

export function hasMissingAppointmentPartyProfile(events,key){
  return events.some(event=>missingPartyProfile(event,key));
}

export function appointmentAccountNames(doc,target){
  const [connectionId,accountId]=target.split(':');
  const account=doc.catalogs?.[connectionId]?.accounts.find(a=>a.id===accountId&&a.present);
  return account?.worlds.filter(w=>w.present).flatMap(w=>w.characters.filter(c=>c.present).map(c=>c.name))??[];
}

function storedOccurrence(e,day){
  return scheduledDay(e,day)||(monthlyBoss(e.boss)&&scheduledDay({...e,boss:''},day));
}
function validOverrides(e){
  if(e.until!==undefined&&(!e.weekly||!validDay(e.until)||e.until<e.day))return false;
  if(e.overrides===undefined)return true;
  return !!e.overrides&&typeof e.overrides==='object'&&!Array.isArray(e.overrides)&&Object.entries(e.overrides).every(([day,edit])=>
    e.weekly&&validDay(day)&&storedOccurrence(e,day)&&edit&&typeof edit==='object'&&!Array.isArray(edit)&&
    Object.keys(edit).every(field=>field==='skipped'?edit.skipped===true:field==='boss'?label(edit.boss,160):(field==='lead'&&appointmentReminderLeads.includes(edit.lead))||(field==='color'&&Object.hasOwn(appointmentColors,edit.color))));
}
export function validAppointment(e){
  return e && (e.clearLinks===undefined || (e.clearLinks && typeof e.clearLinks==='object' && !Array.isArray(e.clearLinks) && Object.entries(e.clearLinks).every(([day,id])=>validDay(day)&&label(id,256)))) && (e.color===undefined || Object.hasOwn(appointmentColors,e.color)) && /^[a-f0-9-]{36}$/.test(e.id) && validDay(e.day) && validTime(e.time) && label(e.character,512) && label(e.name,80) && label(e.boss,160) && label(e.party,200) && validMembers(e) && validOverrides(e) && (e.size===undefined || Number.isInteger(e.size) && e.size>=1 && e.size<=6) && typeof e.weekly==='boolean' && appointmentReminderLeads.includes(e.lead) && e.times && typeof e.times==='object' && !Array.isArray(e.times) && Object.entries(e.times).every(([d,t])=>e.weekly && validDay(d) && storedOccurrence(e,d) && !e.overrides?.[d]?.skipped && validTime(t));
}
function overlapDay(first,second){
  const timesMatch=day=>(first.times[day]??first.time)===(second.times[day]??second.time);
  if(!first.weekly)return occurs(second,first.day)&&timesMatch(first.day)?first.day:'';
  if(!second.weekly)return occurs(first,second.day)&&timesMatch(second.day)?second.day:'';
  const start=first.day>second.day?first.day:second.day;
  const monthly=[first,second].filter(event=>monthlyBoss(event.boss));
  if(monthly.length===2 && first.day.slice(8)!==second.day.slice(8))return '';
  if(!monthly.length&&!scheduledDay(first,start))return '';
  const end=[first.until,second.until].filter(Boolean).sort()[0];
  const overrides=new Set([...Object.keys(first.times),...Object.keys(second.times)]);
  const matches=day=>occurs(first,day)&&occurs(second,day)&&timesMatch(day);
  if(first.time!==second.time)return [...overrides].sort().find(day=>day>=start&&matches(day))??'';
  const cursor=new Date(start);
  if(monthly.length)cursor.setUTCDate(1);
  while(cursor.getUTCFullYear()<=9999){
    const iso=cursor.toISOString().slice(0,10);
    const day=monthly.length?iso.slice(0,8)+monthly[0].day.slice(8):iso;
    if(end&&day>end)break;
    if(day>=start&&validDay(day)&&matches(day))return day;
    if(monthly.length)cursor.setUTCMonth(cursor.getUTCMonth()+1);
    else cursor.setUTCDate(cursor.getUTCDate()+7);
  }
  return '';
}

function checkOverlap(list,c,candidate){
  if(c.confirmOverlap===true)return;
  let earliest;
  for(const existing of list){
    if(existing.id===candidate.id||existing.character!==candidate.character)continue;
    const day=overlapDay(candidate,existing);
    if(day&&(!earliest||day<earliest.day))earliest={day,existing};
  }
  if(!earliest)return;
  const {day,existing}=earliest;
  throw Object.assign(Error(candidate.name+' · '+day+' '+(existing.times[day]??existing.time)+'에 '+existing.boss+' 일정이 있어요.'),{code:'APPOINTMENT_OVERLAP'});
}

function scopeOverrides(values,keep){
  return Object.fromEntries(Object.entries(values??{}).filter(([day])=>keep(day)));
}

function editAppointment(list,index,c,field,value){
  const event=list[index];
  const scope=event.weekly?(c.scope??(field==='time'?'one':'all')):'all';
  if(!['one','following','all'].includes(scope))throw Error('변경할 반복 일정을 선택하세요.');
  if(scope==='one'){
    if(field==='time'){
      if(value===(event.times[c.day]??event.time))return;
      checkOverlap(list,c,{...event,day:c.day,time:value,weekly:false,times:{}});
      event.times[c.day]=value;
    }else{
      const edit={...event.overrides?.[c.day],[field]:value};
      (event.overrides??={})[c.day]=edit;
    }
    return;
  }

  const split=scope==='following'&&c.day!==event.day;
  const next={...event,day:split?c.day:event.day,[field]:value};
  if(split){
    next.times=scopeOverrides(event.times,day=>day>=c.day);
    next.overrides=scopeOverrides(event.overrides,day=>day>=c.day);
  }
  if(field==='time'){
    next.times={};
    checkOverlap(list,c,next);
  }else if(next.overrides){
    next.overrides=Object.fromEntries(Object.entries(next.overrides).flatMap(([day,edit])=>{
      const {[field]:_,...remaining}=edit;
      return Object.keys(remaining).length?[[day,remaining]]:[];
    }));
  }

  if(field==='boss'&&monthlyBoss(event.boss)!==monthlyBoss(next.boss)){
    next.times=scopeOverrides(next.times,day=>scheduledDay(next,day));
    if(next.overrides)next.overrides=scopeOverrides(next.overrides,day=>scheduledDay(next,day));
    checkOverlap(list,c,next);
  }
  if(split){
    event.until=new Date(Date.parse(c.day)-86400000).toISOString().slice(0,10);
    event.times=scopeOverrides(event.times,day=>day<c.day);
    if(event.overrides)event.overrides=scopeOverrides(event.overrides,day=>day<c.day);
    event.id=crypto.randomUUID();
    list.splice(index+1,0,next);
  }else Object.assign(event,next);
}

function removeOccurrences(list,index,day,scope){
  const event=list[index];
  if(scope==='all'||(scope==='following'&&day===event.day)){
    list.splice(index,1);
  }else if(scope==='following'){
    event.until=new Date(Date.parse(day)-86400000).toISOString().slice(0,10);
    event.times=scopeOverrides(event.times,d=>d<day);
    if(event.overrides)event.overrides=scopeOverrides(event.overrides,d=>d<day);
  }else if(scope==='one'){
    delete event.times[day];
    (event.overrides??={})[day]={skipped:true};
  }else throw Error('변경할 반복 일정을 선택하세요.');
}

export function changeAppointment(doc,c){
  const list=doc.appointments??=[];
  if(c.operation==='add'){
    if(!validAppointment(c.event))throw Error('일정 입력을 확인하세요.');
    const limit=appointmentPartyLimit(c.event.boss);
    const size=c.event.size??(1+c.event.party.split(/[,，]/).filter(name=>name.trim()&&!['솔로','미정'].includes(name.trim())).length);
    if(size>limit)throw Error('이 보스는 최대 '+limit+'인까지 등록할 수 있어요.');
    const occupied=[c.event.name], accountNames=appointmentAccountNames(doc,c.event.character);
    const names=appointmentPartyMembers(c.event).flatMap(m=>m?[m.name]:[]);
    for(const name of names){
      const conflict=appointmentGuestConflict(name,occupied,accountNames);
      if(conflict)throw Error(conflict);
      occupied.push(name);
    }
    if(list.some(e=>e.id===c.event.id))return;
    checkOverlap(list,c,c.event);
    list.push(c.event);
    return;
  }
  const i=list.findIndex(e=>e.id===c.id);
  if(i<0)throw Error('이미 삭제된 일정입니다.');
  const e=list[i];
  if(c.operation==='delete'&&(!e.weekly||!c.scope)){list.splice(i,1);return;}
  if(!validDay(c.day)||!occurs(e,c.day))throw Error('변경할 일정 날짜를 확인하세요.');
  if(c.operation==='linkClear'){
    if(!label(c.runId,256))throw Error('연결할 기록을 선택하세요.');
    if(list.some(other=>other.id!==e.id&&occurs(other,c.day)&&other.clearLinks?.[c.day]===c.runId))throw Error('이미 다른 일정에 연결된 기록입니다.');
    (e.clearLinks??={})[c.day]=c.runId;
    return;
  }
  if(c.operation==='delete'){removeOccurrences(list,i,c.day,c.scope);return;}
  if(c.operation==='color'){
    if(!Object.hasOwn(appointmentColors,c.color))throw Error('일정 색상을 선택하세요.');
    editAppointment(list,i,c,'color',c.color);
    return;
  }
  if(c.operation==='boss'){
    if(!label(c.boss,160))throw Error('보스와 난이도를 확인하세요.');
    const limit=appointmentPartyLimit(c.boss);
    if((e.size??1+appointmentPartyMembers(e).length)>limit)throw Error('이 보스는 최대 '+limit+'인까지 등록할 수 있어요.');
    editAppointment(list,i,c,'boss',c.boss);
    return;
  }
  if(c.operation==='reminder'){
    if(!appointmentReminderLeads.includes(c.lead))throw Error('시작 알림 시간을 확인하세요.');
    editAppointment(list,i,c,'lead',c.lead);
    return;
  }
  if(c.operation==='repeat'){
    if(typeof c.weekly!=='boolean')throw Error('반복 설정을 확인하세요.');
    if(c.weekly===e.weekly)return;
    if(c.weekly)checkOverlap(list,c,{...e,weekly:true});
    if(!c.weekly){
      const edit=e.overrides?.[c.day];
      const single={...e,...edit,time:e.times[c.day]??e.time,day:c.day,times:{},weekly:false};
      delete single.overrides;delete single.until;
      removeOccurrences(list,i,c.day,c.scope??'all');
      if(list.includes(e))e.id=crypto.randomUUID();
      list.push(single);
      return;
    }
    e.weekly=c.weekly;
    return;
  }
  if(c.operation!=='time')throw Error('지원하지 않는 일정 변경입니다.');
  if(!validTime(c.time))throw Error('변경할 시간을 확인하세요.');
  editAppointment(list,i,c,'time',c.time);
}

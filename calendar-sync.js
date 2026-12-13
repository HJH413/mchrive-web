import {confirmAction} from './confirm-action.js';
import {googleCalendarEnabled} from './calendar-feature.js';
import {occurs} from './appointments.js';
import {generation,pointer,profileName} from './profile-key.js';
import {connected,connectCalendar,disconnectCalendar,registerCalendar,syncOccurrence} from './google-workspace.js';

const key=profileName('mchrive-calendar');
function links(){
  try{
    const rows=JSON.parse(localStorage.getItem(key));
    if(Array.isArray(rows))return rows.filter(row=>/^[a-f0-9]{64}$/.test(row?.remote)&&row.marker);
  }catch{}
  return [];
}
const changed=new EventTarget();
function save(rows){
  if(rows.length)localStorage.setItem(key,JSON.stringify(rows));
  else localStorage.removeItem(key);
  changed.dispatchEvent(new Event('change'));
}
export async function linkOccurrence(event){
  const match=row=>row.id===event.id&&row.day===event.day;
  const link=await registerCalendar(event,links().find(match));
  save([...links().filter(row=>!match(row)),link]);
}

// A following edit may move earlier occurrences onto a different local series.
// Keep the original Google ID and marker even when the local ID changes.
export function trackAppointment(doc,cmd,change){
  if(!googleCalendarEnabled){change(doc,cmd);return;}
  const original=doc.appointments?.find(e=>e.id===cmd.id);
  change(doc,cmd);
  if(!original)return;
  const series=doc.appointments.filter(e=>e===original||e.id===cmd.id);
  return ()=>{
    let dirty=false;
    const rows=links().map(link=>{
      if(link.id!==cmd.id||link.deleted)return link;
      const event=series.find(e=>occurs(e,link.day));
      if(event){
        const time=event.times?.[link.day]??event.time,boss=event.overrides?.[link.day]?.boss??event.boss;
        if(link.id===event.id&&link.time===time&&link.boss===boss)return link;
        dirty=true;
        if(link.time===time&&link.boss===boss)return {...link,id:event.id};
        return {...link,id:event.id,time,boss,pending:crypto.randomUUID()};
      }
      dirty=true;
      return {...link,deleted:true,pending:crypto.randomUUID()};
    });
    if(dirty){save(rows);void flushCalendar().catch(()=>{});}
  };
}

export async function flushCalendar(){
  if(!googleCalendarEnabled||!connected('calendar'))return;
  await navigator.locks.request(key,async()=>{
    for(const entry of links().filter(row=>row.pending)){
      if((localStorage.getItem(pointer)||'')!==generation||!connected('calendar'))break;
      if(!links().some(row=>row.pending===entry.pending))continue;
      try{await syncOccurrence(entry);}catch{continue;}
      // A newer edit may have arrived during the request.
      save(links().flatMap(row=>row.pending!==entry.pending?[row]:row.deleted?[]:[{...row,pending:null}]));
    }
  });
}
export function calendarControls(byId){
  if(!googleCalendarEnabled)return;
  const panel=byId('calendar-sync'),note=byId('calendar-status'),retry=byId('calendar-retry');
  let notice;
  function render(){
    const rows=links(),count=rows.filter(row=>row.pending).length;
    panel.hidden=!rows.length;retry.hidden=!count;
    clearTimeout(notice);
    notice=setTimeout(()=>window.parent.dispatchEvent(new CustomEvent('mchrive-cloud',{detail:{kind:'calendar',waiting:!!count}})),count?1500:0);
    note.textContent=count?'변경 '+count+'건이 대기 중입니다. 일정을 등록한 계정으로 다시 시도하세요.':
      '연결된 일정 '+rows.length+'건 · 메카이브에서 시간이나 보스를 수정하거나 일정을 삭제하면 캘린더에도 반영됩니다.';
  }
  retry.onclick=async()=>{
    retry.disabled=true;
    try{
      await connectCalendar();await flushCalendar();render();
      if(links().some(row=>row.pending)){
        disconnectCalendar();
        note.textContent='일부 변경이 남았습니다. 네트워크와 등록한 Google 계정을 확인하고 다시 시도하세요.';
      }
    }
    catch(e){note.textContent=e.message;}
    finally{retry.disabled=false;}
  };
  byId('calendar-disconnect').onclick=async()=>{
    if(await confirmAction('대기 중인 변경은 취소되며 Google 캘린더에 이미 등록된 일정은 유지됩니다.',{title:'모든 회차의 동기화를 중지할까요?',confirmLabel:'동기화 중지'})){
      disconnectCalendar();save([]);
    }
  };
  changed.addEventListener('change',render);
  window.addEventListener('storage',e=>{if(e.key===key)render();});
  render();
}

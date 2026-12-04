import {openProfile} from './profile-store.js';
import {downloadBlob} from './download-blob.js';
export {downloadBlob};
const codes={
  app:{app_started:'info',app_normal_exit:'info',unhandled_exception:'error'},
  capture:{monitoring_started:'info',monitoring_stop_requested:'info',analysis_failed:'error'},
  api:{request_started:'info',request_completed:'info',request_failed:'error'},
  backup:{export_started:'info',export_completed:'info',restore_validation_started:'info',restore_queued:'info',backup_failed:'error'},
  ui:{javascript_error:'error',popup_requested:'info',test_log:'info'}
};
const version=document.querySelector('#web-version')?.textContent??'3.0.0';
const allowed=(f,e)=>typeof f==='string'&&typeof e==='string'&&Object.hasOwn(codes,f)&&Object.hasOwn(codes[f],e);
const iso=ms=>new Date(ms+32400000).toISOString().slice(0,19);
let connection;
const database=()=>connection??=openProfile().catch(e=>{connection=null;throw e;});
const key='diagnostics/';
const changed=new EventTarget();
export async function logEvent(feature,event){
  if(!allowed(feature,event))return;
  const now=Date.now(),day=iso(now).slice(0,10),oldest=iso(now-6*86400000).slice(0,10);
  try{
    const db=await database();
    await new Promise((resolve,reject)=>{
      const tx=db.transaction('state','readwrite'),store=tx.objectStore('state'),q=store.get(key+day);
      store.delete(IDBKeyRange.bound(key,key+oldest,false,true));
      q.onsuccess=()=>{
        const rows=q.result??[],previous=rows.findLast(r=>r.feature===feature&&r.event===event&&(r.version??'3.0.0')===version);
        if(previous&&now>=previous.at&&now-previous.at<30000)previous.repeat++;
        else if(rows.length<20000)rows.push({at:now,feature,event,version,repeat:0});
        store.put(rows,key+day);
      };
      tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);
    });changed.dispatchEvent(new Event('change'));
  }catch{/* A local logging failure must not stop capture. */}
}
export async function logRows(){
  const db=await database(),today=Date.now();
  return new Promise((resolve,reject)=>{
    const q=db.transaction('state').objectStore('state').getAll(IDBKeyRange.bound(key+iso(today-6*86400000).slice(0,10),key+iso(today).slice(0,10)));
    q.onsuccess=()=>resolve(q.result.flat().filter(r=>allowed(r.feature,r.event)&&Number.isFinite(r.at)).sort((a,b)=>a.at-b.at));
    q.onerror=()=>reject(q.error);
  });
}
function line(r){
  const repeat=Number.isSafeInteger(r.repeat)&&r.repeat>0?' · 반복 '+r.repeat+'회':'';
  return iso(r.at).replace('T',' ')+'  ['+codes[r.feature][r.event]+'] app v'+(typeof r.version==='string'&&/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(r.version)?r.version:'3.0.0')+' · '+r.feature+' · '+r.event+repeat;
}
export function report(rows,day){
  const selected=rows.filter(r=>allowed(r.feature,r.event)&&Number.isFinite(r.at)&&iso(r.at).slice(0,10)===day).sort((a,b)=>a.at-b.at);
  return {count:selected.length,text:'Mchrive '+version+' · 사용자 제보용 진단 로그\n조회 날짜 '+day+' (한국 시간) · '+selected.length+'건\n\n'+(selected.map(line).join('\n')||'해당 날짜에 기록된 로그가 없습니다.')};
}
export async function dailyReport(day){
  return report(await logRows(),day);
}
export function diagnosticControls(el){
  const date=el('report-date'),view=el('report-preview'),save=el('report-save');
  const status=el('report-status'),read=el('report-read');
  const now=Date.now();
  for(let offset=0;offset<7;offset++){
    const day=iso(now-offset*86400000).slice(0,10);
    date.add(new Option(day,day));
  }
  date.onchange=()=>{
    view.textContent='';view.hidden=true;save.disabled=true;status.textContent='';
  };
  el('report-form').onsubmit=async event=>{
    event.preventDefault();
    const day=date.value;
    date.onchange();date.disabled=read.disabled=true;
    try{
      const result=await dailyReport(day);
      view.textContent=result.text;view.hidden=!result.count;save.disabled=!result.count;
      status.textContent=result.count?'로그 '+result.count+'건을 찾았습니다.':'해당 날짜에 기록된 로그가 없습니다.';
    }catch{status.textContent='로그를 읽지 못했습니다.';}
    finally{date.disabled=read.disabled=false;}
  };
  save.onclick=()=>downloadBlob(new Blob([view.textContent],{type:'text/plain;charset=utf-8'}),'Mchrive-report-'+date.value+'.txt');
  const logs=el('diagnostic-logs'),filter=el('log-feature'),paused=el('log-pause');
  for(const feature of Object.keys(codes))filter.add(new Option(feature,feature));
  let cleared=0;
  async function draw(){
    if(!logs.open||paused.checked)return;
    try{const rows=await logRows();if(logs.open&&!paused.checked)el('log-list').textContent=rows.filter(r=>r.at>cleared&&(!filter.value||r.feature===filter.value)).slice(-500).map(line).join('\n');}
    catch{el('log-list').textContent='로그를 읽지 못했습니다.';}
  }
  logs.ontoggle=paused.onchange=filter.onchange=draw;changed.addEventListener('change',draw);
  el('log-test').onclick=()=>logEvent('ui','test_log');
  el('log-clear').onclick=()=>{cleared=Date.now();el('log-list').textContent='';};
  addEventListener('mchrive-log',e=>{if(Array.isArray(e.detail))void logEvent(e.detail[0],e.detail[1]);});
  addEventListener('error',()=>logEvent('ui','javascript_error'));addEventListener('unhandledrejection',()=>logEvent('app','unhandled_exception'));
  void logEvent('app','app_started');
}

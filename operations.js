import {growthDomain as domain} from './account-store.js';
import {profileName} from './profile-store.js';
import {downloadBlob} from './diagnostics.js';

// Work on the deployment document locally. A draft never changes the running calendar.
export function operationsEditor(el){
  const panel=el('ops-panel'),area=el('ops-json'),section=el('ops-section'),status=el('ops-status'),key=profileName('operations-draft');
  let bundle,selected='notices',loading;
  function show(){area.value=JSON.stringify(bundle.datasets[selected],null,2);}
  async function validate(data){
    data.datasets.notices??=[];await domain('notices',data.datasets.notices);
    await domain('symbol_events',data.datasets.events);
  }
  async function apply(){
    const value=JSON.parse(area.value);
    await domain(selected==='events'?'symbol_events':'notices',value);
    bundle.datasets[selected]=value;
  }
  async function init(){
    const stored=localStorage.getItem(key);
    const data=stored?JSON.parse(stored):await fetch('./operations-data.json').then(r=>r.json());
    await validate(data);bundle=data;show();
  }
  function action(fn){return async()=>{try{await (loading??=init().catch(e=>{loading=null;throw e;}));await fn();}catch(e){status.textContent=e.message;}};}
  panel.ontoggle=action(async()=>{});
  section.onchange=action(async()=>{try{await apply();}catch(e){section.value=selected;throw e;}selected=section.value;show();});
  el('ops-file').onchange=action(async()=>{
    const file=el('ops-file').files[0];if(!file)return;
    if(file.size>1048576)throw Error('1 MiB 이하의 운영 JSON을 선택하세요.');
    const next=JSON.parse(await file.text());await validate(next);bundle=next;show();status.textContent='운영 문서를 불러왔습니다.';
  });
  el('ops-save').onclick=action(async()=>{await apply();localStorage.setItem(key,JSON.stringify(bundle));status.textContent='이 브라우저에 초안을 저장했습니다.';});
  el('ops-export').onclick=action(async()=>{
    await apply();await validate(bundle);
    const at=new Date(Date.now()+32400000).toISOString().slice(0,19),version=at.replaceAll('-','.').replace('T','-').replaceAll(':','');
    const next=structuredClone(bundle);Object.assign(next,{updated_at:at+'+09:00',dataset_version:version});
    Object.assign(next.datasets.events,{updated_at:next.updated_at,dataset_version:version});
    downloadBlob(new Blob([JSON.stringify(next,null,2)],{type:'application/json'}),'mchrive-data.json');status.textContent='배포용 운영 문서를 내보냈습니다.';
  });
}

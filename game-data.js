import {accessAccountProfile as access,growthDomain as domain} from './account-store.js';
import {kstDay} from './boss-ledger.js';

export function gameDataControls(el){
  const read=el('operations-refresh'),ack=el('notice-ack'),status=el('operations-status'),panel=el('app-notices');
  let busy,day='',unread=[];
  async function display(){
    const {rows,seen}=await access(doc=>({rows:doc.operationData?.notices??[],seen:doc.noticeReads??[]}));
    const today=kstDay(),visible=rows.filter(r=>r.start<=today).sort((a,b)=>b.start.localeCompare(a.start));
    unread=visible.filter(r=>r.end>=today&&!seen.includes(r.id)).map(r=>r.id);
    el('notice-list').replaceChildren(...visible.map(r=>{
      const entry=document.createElement('details'),title=document.createElement('summary'),body=document.createElement('p');
      entry.open=unread.includes(r.id);title.textContent=r.title+' · '+r.start+' ~ '+r.end;body.textContent=r.body;entry.append(title,body);return entry;
    }));
    if(!visible.length)el('notice-list').textContent='표시할 공지가 없습니다.';
    ack.hidden=!unread.length;if(unread.length)panel.open=true;
  }
  function refresh(){
    if(busy)return busy;
    read.disabled=true;day=kstDay();
    busy=(async()=>{
      try{
        const res=await fetch('./operations-data.json',{cache:'no-store'});if(!res.ok)throw Error();
        const data=await res.json(),notices=data.datasets.notices??[],events=data.datasets.events;
        await domain('notices',notices);await domain('symbol_events',events);
        const prior=await access(doc=>doc.operationData?.version);
        if(prior!==data.dataset_version)await access(doc=>{
          doc.operationData={version:data.dataset_version,notices,events};
        },true);
        status.textContent='운영 자료 '+data.dataset_version+' · 확인 '+new Date().toLocaleTimeString('ko-KR');
      }catch{status.textContent='운영 자료를 읽을 수 없어 마지막 기록을 표시합니다.';}
      await display();
    })().catch(()=>{status.textContent='운영 자료를 열 수 없습니다.';}).finally(()=>{busy=null;read.disabled=false;});
    return busy;
  }
  ack.onclick=async()=>{try{await access(doc=>{doc.noticeReads=[...new Set([...(doc.noticeReads??[]),...unread])];},true);await display();}catch{status.textContent='읽음 상태 저장 실패';}};
  read.onclick=refresh;refresh();
  setInterval(()=>{if(day!==kstDay())refresh();},30000);
}

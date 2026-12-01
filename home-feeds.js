import {accessAccountProfile as access,growthDomain as domain} from './account-store.js';
import {kstDay} from './boss-ledger.js';
import {generation} from './profile-store.js';

export const archive=[[1406,1,true],[1407,8,false],[1409,15,false],[1418,22,true]].map(([id,d,special])=>{
  const day='2026-11-'+String(d).padStart(2,'0');
  return {id,title:(special?'스페셜 ':'')+'썬데이 메이플',start:day,end:day,url:'https://maplestory.nexon.com/News/Event/Closed/'+id};
});
export function official(row,feed){
  if(typeof row?.url!=='string'||/[\x00-\x1f\x7f\\]/.test(row.url))return false;
  const prefix=feed==='notice'?'/news/notice/':'/news/event/';
  try{
    const url=new URL(row.url);
    return url.origin==='https://maplestory.nexon.com'&&!url.username&&!url.password&&url.pathname.toLowerCase().startsWith(prefix);
  }catch{return false;}
}
export async function parseNotices(payload,detail){
  if(!Array.isArray(payload?.notice))throw Error('공지 목록 형식을 확인하지 못했습니다.');
  const notices=new Map();
  for(const row of payload.notice){
    if(!official(row,'notice')||!Number.isSafeInteger(row.notice_id)||typeof row.title!=='string')continue;
    const query={title:row.title,posted:await domain('event_day',row.date)};
    let data=await domain('maintenance',query);
    if(data?.needsDetail){
      const body=(await detail(row.notice_id)).contents??'';
      const decoder=document.createElement('textarea');
      decoder.innerHTML=body.replace(/<[^>]+>/g,' ').replaceAll('<','&lt;');
      data=await domain('maintenance',{...query,body:decoder.value});
    }
    if(data)notices.set(row.notice_id,{id:row.notice_id,title:row.title,url:row.url,...data});
  }
  return [...notices.values()];
}
const attempted=new Map();
let busy;
export function refreshCalendar(){
  if(busy)return busy;
  busy=navigator.locks.request('mchrive-calendar/'+generation,async()=>{
    const now=new Date(Date.now()+32400000);
    const cycle=await domain('daily_cycle',{date:kstDay(),minute:now.getUTCHours()*60+now.getUTCMinutes()});
    const {key,cache}=await access(doc=>({key:doc.rows.find(r=>r.lastTestOk)?.key,cache:doc.homeFeeds??{}}));
    if(!key)return;
    RuntimePolicy.requireApi();
    await Promise.all(['notice-event','notice'].map(async feed=>{
      if(cache[feed]?.cycle===cycle||attempted.get(feed)===cycle)return;
      attempted.set(feed,cycle);
      try{
        const payload=await nexonRead(feed,key);
        const rows=feed==='notice-event'?await domain('calendar_merge',{old:cache[feed]?.rows??archive,new:await domain('event_notices',payload),cycle}):
          await parseNotices(payload,id=>nexonRead('notice/detail?notice_id='+id,key));
        await access(doc=>{
          if(doc.rows.find(r=>r.lastTestOk)?.key!==key)return;
          (doc.homeFeeds??={})[feed]={cycle,rows};
        },true);
      }catch{/* Keep the most recent successful feed until the next cycle. */}
    }));
  }).finally(()=>{busy=null;});
  return busy;
}

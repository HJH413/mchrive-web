import {menus,codes} from './features.js';
import {allowedCollector} from './visit.js';

const key='mchrive-feature-stats',choice='mchrive-feature-choice';
const today=()=>new Date(Date.now()+32400000).toISOString().slice(0,10);
const enabled=()=>localStorage.getItem(choice)==='yes';
let page='',last=Date.now(),activeUntil=last+60000,session='',config,timer;
const controllers=new Set();
function reset(){
  last=Date.now();activeUntil=last+60000;
  for(const ctrl of controllers)ctrl.abort();
  recent.clear();focus();
  if(!enabled())localStorage.removeItem(key);
  else if(page)add('v_'+page);
}
function add(code,n=1){
  if(!codes.has(code)||!enabled()||!navigator.locks)return;
  const day=today();
  void navigator.locks.request(key,()=>{
    if(!enabled())return;
    let state;
    try{state=JSON.parse(localStorage.getItem(key));}catch{}
    if(!state||day>=state.expires){
      state={device:crypto.randomUUID(),expires:new Date(Date.parse(day)+90*86400000).toISOString().slice(0,10),days:{}};
    }
    // Keep yesterday only if its totals still need to be delivered.
    if(!state.dirty&&!state.days[day])state.days={};
    const metrics=state.days[day]??={};
    metrics[code]=Math.min(86400,(metrics[code]||0)+n);
    state.dirty=true;
    for(const d of Object.keys(state.days))if(Date.parse(day)-Date.parse(d)>86400000)delete state.days[d];
    localStorage.setItem(key,JSON.stringify(state));
    timer??=setTimeout(flush,3000);
  }).catch(()=>{});
}
async function flush(){
  clearTimeout(timer);timer=null;
  if(!enabled())return;
  try{
    await navigator.locks.request(key+'-post',{ifAvailable:true},async lock=>{
      if(!lock||!enabled())return;
      const original=localStorage.getItem(key),state=JSON.parse(original);
      if(!state?.dirty||today()>=state.expires)return;
      config??=await (await fetch('./access-config.json',{signal:AbortSignal.timeout(5000)})).json();
      if(!allowedCollector(config.url))return;
      for(const [usage_day,metrics] of Object.entries(state.days)){
        if(!enabled()||JSON.parse(localStorage.getItem(key))?.device!==state.device)return;
        const controller=new AbortController();controllers.add(controller);
        try{
          const res=await fetch(config.url+'/rest/v1/rpc/record_feature_usage',{
            method:'POST',headers:{apikey:config.key,'Content-Type':'application/json'},keepalive:true,
            signal:AbortSignal.any([controller.signal,AbortSignal.timeout(8000)]),
            body:JSON.stringify({device:state.device,usage_day,metrics})
          });
          if(!res.ok)return;
        }finally{controllers.delete(controller);}
      }
      await navigator.locks.request(key,()=>{
        if(localStorage.getItem(key)!==original)return;
        for(const d of Object.keys(state.days))if(d!==today())delete state.days[d];
        localStorage.setItem(key,JSON.stringify({...state,dirty:false}));
      });
    });
  }catch{} // A later update resends the same daily totals.
}
function tick(){
  const now=Date.now();
  const seconds=Math.floor((Math.min(activeUntil,now)-last)/1000);
  if(page&&session&&seconds>0)add('s_'+page,Math.min(60,seconds));
  last=now;
}
function focus(){
  tick();
  session=document.visibilityState==='visible'&&document.hasFocus()?'active':'';
  if(session)activeUntil=Date.now()+60000;
  else void flush();
}
window.addEventListener('mchrive-page',e=>{
  if(!Object.hasOwn(menus,e.detail)||page===e.detail)return;
  const closingSettings=page==='settings';
  tick();page=e.detail;
  if(!closingSettings)add('v_'+page);
});
const recent=new Map();
window.addEventListener('mchrive-feature',e=>{
  const code=e.detail;
  if(!codes.has(code)||code.includes('_')||!enabled())return;
  const gap=code==='asset'?60000:['split','mvp','growthTool'].includes(code)?10000:0;
  if(Date.now()-(recent.get(code)??0)<gap)return;
  recent.set(code,Date.now());add(code);
});
window.addEventListener('mchrive-choice',reset);
window.addEventListener('storage',e=>{if(e.key===choice){last=Date.now();if(!enabled())reset();}});
for(const name of ['focus','blur'])window.addEventListener(name,focus);
document.addEventListener('visibilitychange',focus);
window.addEventListener('pagehide',()=>{tick();void flush();});
for(const name of ['pointerdown','keydown','scroll'])window.addEventListener(name,()=>{
  if(!page||!session||!enabled())return;
  if(Date.now()>activeUntil)tick();
  activeUntil=Date.now()+60000;
},{passive:true,capture:true});
focus();
setInterval(()=>{tick();void flush();},30000);

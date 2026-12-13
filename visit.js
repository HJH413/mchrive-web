const stages=['intro','start','key','verified','registered','restore','restored','home'];
const key='mchrive-daily-visit';
const today=()=>new Date(Date.now()+9*3600000).toISOString().slice(0,10);
let busy=false,rerun=false,config;
const pending=stage=>key+'/'+stage;

// Keep pending flags separate so a second tab or a restore reload cannot lose a step.
export function recordStep(stage){
  if(!stages.includes(stage))return;
  const day=today();
  if(localStorage.getItem(pending(stage))===day+'/sent')return;
  localStorage.setItem(pending(stage),day);
  return recordPublicVisit();
}
export async function recordPublicVisit(){
  if(busy){rerun=true;return;}
  busy=true;
  try{
    do{
      rerun=false;
      await navigator.locks.request(key,async()=>{
        const day=today();
        let visit;
        try{visit=JSON.parse(localStorage.getItem(key));}catch{}
        if(visit?.day!==day){
          visit={day,id:crypto.randomUUID()};
          localStorage.setItem(key,JSON.stringify(visit));
        }
        const steps=stages.filter(s=>localStorage.getItem(pending(s))===day);
        if(visit.sent&&!steps.length)return;
        config??=await (await fetch('./access-config.json',{signal:AbortSignal.timeout(5000)})).json();
        if(!allowedCollector(config.url))return;
        const post=async(rpc,body)=>(await fetch(config.url+'/rest/v1/rpc/'+rpc,{
          method:'POST',headers:{apikey:config.key,'Content-Type':'application/json'},
          body:JSON.stringify(body),keepalive:true,signal:AbortSignal.timeout(5000)
        })).ok;
        if(!visit.sent&&await post('record_public_visit',{visitor:visit.id})){
          localStorage.setItem(key,JSON.stringify({...visit,sent:true}));
        }
        if(steps.length&&day===today()&&await post('record_public_steps',{visitor:visit.id,steps})){
          for(const stage of steps)if(localStorage.getItem(pending(stage))===day)localStorage.setItem(pending(stage),day+'/sent');
        }
      });
    }while(rerun);
  }finally{busy=false;}
}

export function allowedCollector(url){
  if(!url)return false;
  const published=location.origin==='https://mchrive.com'||location.origin==='https://www.mchrive.com'||
    (location.origin==='https://hjh413.github.io'&&location.pathname.startsWith('/mchrive-web/'));
  return published||new URL(url,location.href).origin===location.origin;
}

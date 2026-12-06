let completedDay='',busy=false;
export async function recordPublicVisit(){
  const day=new Date(Date.now()+9*3600000).toISOString().slice(0,10);
  if(completedDay===day||busy)return;
  busy=true;
  try{
    await navigator.locks.request('mchrive-daily-visit',async()=>{
      const key='mchrive-daily-visit',saved=JSON.parse(localStorage.getItem(key)||'null');
      const visit=saved?.day===day?saved:{day,id:crypto.randomUUID()};
      if(visit.sent){completedDay=day;return;}
      localStorage.setItem(key,JSON.stringify(visit));
      const config=await (await fetch('./access-config.json')).json();
      if(!config.url)return;
      const response=await fetch(config.url+'/rest/v1/rpc/record_public_visit',{
        method:'POST',headers:{apikey:config.key,'Content-Type':'application/json'},
        body:JSON.stringify({visitor:visit.id})
      });
      if(response.ok){completedDay=day;localStorage.setItem(key,JSON.stringify({...visit,sent:true}));}
    });
  }finally{busy=false;}
}

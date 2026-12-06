import {session,active,api} from './session.js';

let recorded='',pending=false;
async function check(){
  if(pending||document.visibilityState!=='visible')return;
  pending=true;
  try{
    const day=new Date(Date.now()+9*3600000).toISOString().slice(0,10);
    if(recorded===day||!(await globalThis.Consent.snapshot()).accepted)return;
    const login=await session();
    if(active(login)&&(await api('/rest/v1/rpc/record_friend_day',{body:{},token:login.token})).ok)recorded=day;
  }finally{pending=false;}
}
const update=()=>check().catch(()=>{});
document.addEventListener('visibilitychange',update);
window.addEventListener('mchrive-services',update);
setInterval(update,60000);
update();

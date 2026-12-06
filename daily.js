import {recordPublicVisit} from './visit.js';
async function count(){
  if(document.visibilityState==='visible'&&(await globalThis.Consent.snapshot()).accepted)await recordPublicVisit();
}
const check=()=>count().catch(()=>{});
check();
document.addEventListener('visibilitychange',check);
window.addEventListener('mchrive-services',check);
setInterval(check,60000);

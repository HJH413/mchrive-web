import './feature-usage.js';
import {recordPublicVisit,recordStep} from './visit.js';
async function count(){
  if(document.visibilityState==='visible')await recordPublicVisit();
}
const check=()=>count().catch(()=>{});
window.addEventListener('mchrive-step',async e=>{
  try{await recordStep(e.detail);}catch{} // Retry on visibility change or the next minute.
});
check();
document.addEventListener('visibilitychange',check);
window.addEventListener('mchrive-services',check);
setInterval(check,60000);

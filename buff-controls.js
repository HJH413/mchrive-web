export function buffControls(el){
  el('buff-enable').checked=false;
  el('pendant-enable').checked=false;
  return {
    currentPendant:()=>null,refreshState:()=>({available:false,pending:false,remaining:0,error:''}),
    options:()=>({enabled:false,pendantEnabled:false}),setRunning(){},setTarget(){},show(){},refreshEquipment(){}
  };
}

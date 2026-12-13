export const pauseKey='mchrive:alerts-paused-until';
export function pauseUntil(){
  return Number(localStorage.getItem(pauseKey))||0;
}
export function alertsPaused(){
  return pauseUntil()>Date.now();
}
export function setPause(minutes){
  const until=minutes===-1?Infinity:minutes?Date.now()+minutes*60000:0;
  localStorage.setItem(pauseKey,String(until));
  window.dispatchEvent(new Event(pauseKey));
}
export function watchPause(update){
  const refresh=event=>{
    if(event.type===pauseKey||!event.key||event.key===pauseKey)update();
  };
  window.addEventListener('storage',refresh);
  window.addEventListener(pauseKey,refresh);
  return ()=>{
    window.removeEventListener('storage',refresh);
    window.removeEventListener(pauseKey,refresh);
  };
}
export function mountPauseControl(host){
  const doc=host.ownerDocument;
  const select=doc.createElement('select');
  select.setAttribute('aria-label','사냥 알림 일시정지');
  for(const [value,label] of [['','사냥 알림 켜짐'],['10','10분간 중지'],['30','30분간 중지'],['60','1시간 중지'],['-1','직접 재개할 때까지 중지']]){
    const option=doc.createElement('option');
    option.value=value;
    option.textContent=label;
    option.hidden=!value;
    option.style.cssText='background:#fff;color:#203545';
    select.append(option);
  }
  select.value='';
  select.onchange=()=>setPause(Number(select.value));
  const resume=doc.createElement('button');
  resume.type='button';
  resume.onclick=()=>setPause(0);
  for(const control of [select,resume]){
    control.style.cssText='background:#30404a;color:white;border:1px solid #91a4ae;border-radius:5px;font:inherit;font-size:12px;padding:3px 6px;cursor:pointer;width:132px;min-height:26px';
  }
  const paused=doc.createElement('span');
  paused.style.cssText='display:inline-flex;align-items:center;gap:6px;white-space:nowrap;color:#ffda85;font-size:12px';
  const status=doc.createElement('span');
  status.setAttribute('role','status');
  resume.textContent='재개';
  resume.setAttribute('aria-label','사냥 알림 재개');
  resume.style.width='auto';
  paused.append(status,resume);
  function refresh(){
    const minutes=Math.ceil((pauseUntil()-Date.now())/60000);
    const active=minutes>0;
    const control=active?paused:select;
    if(active){
      const text=Number.isFinite(minutes)?'사냥 알림 중지 · '+minutes+'분 남음':'사냥 알림 중지 중';
      if(status.textContent!==text)status.textContent=text;
    }
    if(host.firstChild!==control){
      select.value='';
      host.replaceChildren(control);
    }
  }
  refresh();
  const unsubscribe=watchPause(refresh);
  const timer=setInterval(()=>{
    if(host.firstChild===paused && !alertsPaused())window.dispatchEvent(new Event(pauseKey));
    else refresh();
  },1000);
  return ()=>{unsubscribe();clearInterval(timer);host.replaceChildren();};
}

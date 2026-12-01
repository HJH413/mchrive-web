import {profileName} from './profile-store.js';
import {buffCatalog} from './buff-tracker.js';
export const defaultAnalysisFps=15;
const key=profileName('browser-controls');
export function readBrowserSettings(){
  let opts;
  try{opts=JSON.parse(localStorage.getItem(key));}catch{}
  return {notifications:opts?.notifications===true,resources:opts?.resources!==false,
    fps:Number.isInteger(opts?.fps)&&opts.fps>=5&&opts.fps<=60?opts.fps:null};
}
export function storeBrowserSettings(id,opts){localStorage.setItem(profileName('browser-controls',id),JSON.stringify(opts));}
function change(patch){localStorage.setItem(key,JSON.stringify({...readBrowserSettings(),...patch}));}
const noticeOwner=()=>window.frameElement?.id==='browser-services'?parent:window;
export function desktopNoticeState(){
  const permission=noticeOwner().Notification?.permission??'unsupported';
  return {permission,enabled:permission==='granted' && readBrowserSettings().notifications};
}
const noticeIcons={fountain:'skill-fountain.png',janus:'skill-janus.png',booster:'booster.webp',rune:'rune-blessing.webp',meso:'asset-meso.png',
  buff_main_exp:'buffs/exp_coupon_3.png',buff_extra_exp:'buffs/mvp_extra_exp_70.png',buff_meso_item:'buffs/union_wealth_3.png',
  buff_meso_potion:'buffs/meso_potion_small.png',buff_exp_potion:'buffs/exp_potion_small.png',missing_pendant:'buffs/spirit_pendant.png',
  ...Object.fromEntries(buffCatalog.filter(item=>!['mvp_exp_coupon','exp_potion'].includes(item.id)).map(({id})=>[id,'buffs/'+id+'.png']))};
export function alertIcon(key){
  return new URL(noticeIcons[key]?'./alert-icons/'+noticeIcons[key]:'./mchrive.png',location.href).href;
}
export function backgroundNotice(label,tag,icon,preview=false){
  const owner=noticeOwner();
  if(!desktopNoticeState().enabled)return;
  try{
    const n=new owner.Notification('Mchrive',{body:label,tag,icon,silent:true,requireInteraction:true});n.onclick=()=>{owner.focus();n.close();};
    window.addEventListener('pagehide',()=>n.close(),{once:true,signal:AbortSignal.timeout(60000)});
    if(preview)setTimeout(()=>n.close(),30000);
    return n;
  }catch(error){if(preview)throw error;}
}
export function browserControls(el,toggle){
  const permission=el('system-alert'),note=el('system-status'),resources=el('perf-enabled'),fps=el('analysis-fps');
  let appliedFps;
  function settings(){
    const saved=readBrowserSettings();permission.checked=desktopNoticeState().enabled;
    appliedFps=saved.fps;resources.checked=saved.resources;el('perf-values').hidden=!saved.resources;fps.value=String(saved.fps??'');
  }
  async function setNotifications(enable){
    permission.disabled=true;
    try{
      const api=noticeOwner().Notification;
      const state=enable && api?.permission==='default'?await api.requestPermission():api?.permission;
      change({notifications:enable&&state==='granted'});
      note.textContent=!enable?'페이지 안에서 알립니다.':state==='granted'?'데스크톱 알림이 켜졌습니다.':'페이지 안에서 알립니다. 시스템 알림 권한을 브라우저에서 확인하세요.';
    }catch{note.textContent='페이지 안에서 알립니다.';}
    finally{permission.disabled=false;settings();window.dispatchEvent(new Event('desktop-notice-change'));}
  }
  permission.onchange=()=>setNotifications(permission.checked);
  fps.onchange=()=>{if(fps.value!==''&&!fps.checkValidity()){fps.reportValidity();return;}appliedFps=fps.value===''?null:fps.valueAsNumber;change({fps:appliedFps});};
  resources.onchange=()=>{change({resources:resources.checked});settings();reset();};
  const shortcut=e=>{
    if(!e.isTrusted||e.repeat||e.isComposing||e.defaultPrevented||!e.altKey||!e.shiftKey||e.ctrlKey||e.metaKey||e.code!=='KeyS'||
      !e.view?.document.hasFocus()||e.target?.closest?.('input,textarea,select,[contenteditable=true]')||toggle.disabled)return;
    e.preventDefault();toggle.click();
  };
  addEventListener('keydown',shortcut);
  for(const frame of document.querySelectorAll('iframe')){
    const bind=()=>{try{frame.contentWindow?.addEventListener('keydown',shortcut);}catch{}};
    bind();frame.addEventListener('load',bind);
  }
  let first=0,count=0,elapsed=0,sample=null;
  function reset(){sample=null;first=0;count=0;elapsed=0;el('perf-values').textContent='공유 대기';}
  settings();reset();
  return {reset,setNotifications,get sample(){return sample;},delay:()=>1000/(appliedFps??defaultAnalysisFps),
    frame(data,sent){
      if(!resources.checked)return;
      const now=performance.now();if(!first)first=sent;
      count++;elapsed+=now-sent;
      if(now-first<2000)return;
      const fps=(count*1000/(now-first)).toFixed(1),ms=Math.round(elapsed/count);
      sample={width:data.width,height:data.height,fps,ms};
      el('perf-values').textContent=data.width+' × '+data.height+' · 분석 '+fps+' FPS · 프레임 처리 '+ms+' ms';
      first=now;count=0;elapsed=0;
    }};
}

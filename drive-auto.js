import {reportFeature} from './feature-event.js';
import {driveSession,uploadDrive} from './google-workspace.js';
import {generation,pointer,profileName} from './profile-key.js';

export function automaticDrive(byId,snapshot,refresh){
  const enabled=byId('drive-auto'),note=byId('drive-auto-status'),retry=byId('drive-retry');
  const stamp=profileName('drive-last-auto');
  let timer,running=false,previous,session,version=0;
  function waiting(value){
    retry.hidden=!value;
    window.parent.dispatchEvent(new CustomEvent('mchrive-cloud',{detail:{kind:'drive',waiting:value}}));
  }
  function status(message){
    const last=localStorage.getItem(stamp);
    note.textContent=[message,last&&'최근 자동 백업 '+new Date(+last).toLocaleString('ko-KR')].filter(Boolean).join(' · ');
  }
  function stop(){
    version++;enabled.checked=false;waiting(false);previous=null;session=null;
    clearInterval(timer);status('');
  }
  async function check(interactive){
    if(!enabled.checked||running||document.body.classList.contains('setup-restore'))return;
    running=true;
    const current=version;
    try{
      if(!driveSession()||session!==driveSession()){
        if(!interactive)throw Error('연결 만료 · 다시 연결하면 자동 백업을 계속합니다.');
        if(!driveSession())await refresh();
        if(current!==version)return;
        session=driveSession();
        previous=null;
      }
      waiting(false);
      status('변경 확인 중');
      await navigator.locks.request(profileName('drive-auto'),{ifAvailable:true},async lock=>{
        if(!lock)throw Error('다른 탭에서 백업 중입니다.');
        const {blob,count,manifest}=await snapshot();
        const hash=await crypto.subtle.digest('SHA-256',manifest);
        const digest=Array.from(new Uint8Array(hash)).join('.');
        if(current!==version||(localStorage.getItem(pointer)||'')!==generation)return;
        if(!session||session!==driveSession())throw Error('Google 계정을 다시 확인하세요.');
        if(previous===digest){status('변경 없음');return;}
        status('저장 중');
        await uploadDrive(blob,count,true);
        if(current!==version)return;
        reportFeature('automatic');
        previous=digest;
        localStorage.setItem(stamp,String(Date.now()));
        status('자동 백업 완료');
        await refresh(false).catch(()=>status('저장 완료 · 목록을 다시 불러오세요.'));
      });
    }catch(e){
      if(current===version){waiting(true);status(e.message);}
    }finally{running=false;}
  }
  enabled.onchange=()=>{
    if(!enabled.checked){stop();return;}
    timer=setInterval(()=>check(false),30*60000);
    return check(true);
  };
  retry.onclick=()=>check(true);
  status('');
  return {stop};
}

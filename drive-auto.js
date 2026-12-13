import {reportFeature} from './feature-event.js';
import {driveSession,uploadDrive,retainDriveBackups} from './google-workspace.js';
import {generation,pointer,profileName} from './profile-key.js';

export function automaticDrive(byId,snapshot,refresh,transfer){
  const enabled=byId('drive-auto'),note=byId('drive-auto-status'),retry=byId('drive-retry');
  const stamp=profileName('drive-last-auto');
  let timer,running=false,previous,session,version=0;
  function waiting(value){
    retry.hidden=!value;
    window.parent.dispatchEvent(new CustomEvent('mchrive-cloud',{detail:{kind:'drive',waiting:value}}));
  }
  function status(message,error=false){
    note.toggleAttribute('data-error',error);
    const last=localStorage.getItem(stamp);
    const time=last&&new Date(+last).toLocaleString('ko-KR');
    note.textContent=message==='자동 백업 완료'?message+' · '+time:
      [message,time&&'최근 자동 백업 '+time].filter(Boolean).join(' · ');
  }
  function stop(){
    version++;enabled.checked=false;waiting(false);previous=null;session=null;
    clearInterval(timer);status('');
  }
  async function check(interactive){
    if(!enabled.checked||running||document.body.classList.contains('setup-restore'))return;
    if(!transfer.begin()){
      status('다른 작업이 끝난 뒤 다음 주기에 백업합니다.');return;
    }
    running=true;
    const current=version;
    try{
      if(!driveSession()||session!==driveSession()){
        if(!interactive)throw Error('연결 만료 · 다시 연결하면 자동 백업을 계속합니다.');
        if(!driveSession()){status('Google Drive 연결 중');await refresh();}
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
        const savedId=await uploadDrive(blob,count,true,transfer.upload);
        if(current!==version)return;
        reportFeature('automatic');
        previous=digest;
        localStorage.setItem(stamp,String(Date.now()));
        transfer.showProgress('자동 백업 목록 정리 중');
        try{
          const listing=await retainDriveBackups(savedId,session);
          await refresh(false,listing);
          status('자동 백업 완료');
        }catch{
          status('자동 백업 완료 · 이전 파일 정리는 다음 자동 백업 때 다시 시도합니다.',true);
          await refresh(false).catch(()=>{});
        }
      });
    }catch(e){
      if(current===version){waiting(true);status(e.message,true);}
    }finally{running=false;transfer.end();}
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

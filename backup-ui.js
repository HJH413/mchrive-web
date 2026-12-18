import {reportFeature} from './feature-event.js';
import {automaticDrive} from './drive-auto.js';
import {listDrive,uploadDrive,downloadDrive,disconnectDrive} from './google-workspace.js';
import {calendarControls} from './calendar-sync.js';
import {confirmAction} from './confirm-action.js';
import {logEvent} from './diagnostics.js';
import {readBrowserSettings,storeBrowserSettings} from './browser-settings.js';
import {savedMenu,stageMenu} from './menu-ui.js';
import {savedPreferences,stagePreferences} from './growth-preferences.js';
import {generation,pointer,profileName,readProfile,stageProfile} from './profile-store.js';
import {notificationBackup} from './alert-store.js';
import {splitBackup} from './split-store.js';
import {journalBackup} from './journal-store.js';
import {backupFights,stageFights,replayDatabase} from './boss-replays.js';
import {fullArchive} from './full-backup.js';
import {driveRows,matchingKey} from './backup-keys.js';
import {profileExtras,sharedSettings,applySharedSettings} from './profile-store.js';


function run(message,onProgress){
  const worker=new Worker('./backup-worker.js',{type:'module'});
  return new Promise((resolve,reject)=>{
    worker.onmessage=({data})=>{
      if(data.progress){onProgress?.(data.progress);return;}
      worker.terminate();if(data.error)reject(Error(data.error));else resolve(data.result);};
    worker.onerror=()=>{worker.terminate();reject(Error('백업 작업자를 실행하지 못했습니다.'));};
    worker.postMessage(message);
  });
}
export function backupControls(byId,withBackup){
  const file=byId('backup-file'),restore=byId('backup-restore'),save=byId('backup-export'),note=byId('backup-status');
  const ledger=byId('backup-ledgers'),voices=byId('backup-voices'),player=byId('backup-audio');
  const prefs=['buff-detection','pendant-detection'];
  calendarControls(byId);
  const includeKeys=byId('drive-include-keys');
  const keyPreference=profileName('drive-include-keys');
  includeKeys.checked=localStorage.getItem(keyPreference)==='yes';
  includeKeys.onchange=()=>localStorage.setItem(keyPreference,includeKeys.checked?'yes':'no');
  window.addEventListener('storage',event=>{
    if(event.key===keyPreference||event.key===null)includeKeys.checked=localStorage.getItem(keyPreference)==='yes';
  });
  let busy=false,mediaUrl;
  async function operation(fn,exportOnly=false,status=note){
    if(busy||(transferring&&status===note))return false;
    busy=true;lockControls();
    try{
      await withBackup(exportOnly,async capture=>{
        if((localStorage.getItem(pointer)||'')!==generation)throw Error('프로필이 변경되었습니다. 새로고침해주세요.');
        await fn(capture);
      });
      return true;
    }catch(e){
      void logEvent('backup','backup_failed');
      if(!status)throw e;
      status.textContent='백업 처리 실패 · '+e.message;
      if(status!==note)status.setAttribute('data-error','');
      return false;
    }
    finally{busy=false;lockControls();}
  }
  file.onchange=()=>{
    byId('backup-filename').title=byId('backup-filename').textContent=file.files[0]?.name??'선택한 파일 없음';
    restore.disabled=!file.files.length;
    note.textContent='';
  };
  const restoreFile=(source,status=note,drive=false)=>operation(async()=>{
    void logEvent('backup','restore_validation_started');
    status.textContent='백업 형식 확인 중';
    const data=await run({op:'parse',file:source},message=>{status.textContent=message;});
    status.textContent='검증 완료 · 복원 확인 대기 중';
    if(!await confirmAction('새 프로필로 복원합니다. 기존 기록은 그대로 남습니다.',{
      title:'이 백업을 복원할까요?',label:'백업 파일',value:source.name,confirmLabel:'복원하기',
      stats:[['계정 연결',data.state.rows.length+'개'],['원장',data.state.ledgers.length+'개'],['보스 전투',(data.fights?.length??0)+'건']]
    })){
      status.textContent='복원을 취소했습니다.';return;
    }
    status.textContent='검증한 기록을 새 프로필에 저장하는 중';
    if(drive&&data.state.rows.some(row=>row.needsKey)){
      const local=await readProfile(1);
      for(const row of data.state.rows){
        const key=await matchingKey(data.state,row,local);
        if(key){row.key=key;row.lastSuccessAt=data.state.catalogs[row.id].syncedAt;delete row.needsKey;}
      }
    }
    const next=crypto.randomUUID();data.resources.previous=generation;
    data.resources.previousShared=sharedSettings();
    const portraitKeys=[];
    let updatingShared=false;
    // Publish only after all independent stores are durable. Existing tabs retain their original namespace until reload.
    try{
      const {journal,notifications,split,...account}=data.state;
      await run({op:'stageCapture',profile:next,capture:data.capture,sourceDb:data.sourceDb,
        records:{account,rows:journal?.rows??[],keepNative:!!data.keepNative}});
      await stageProfile(next,data.state,data.resources,data.extra);
      if(data.fights?.length)await stageFights(next,data.fights);
      if(typeof data.extra?.draft==='string')localStorage.setItem(profileName('operations-draft',next),data.extra.draft);
      if(data.state.browser)storeBrowserSettings(next,{...data.state.browser,notifications:false});
      stageMenu(next,data.state.menu);
      stagePreferences(next,data.state.growthUi);
      for(const k of prefs)if(data.prefs[k]!=null)localStorage.setItem(profileName(k,next),data.prefs[k]);
      for(const [id,value] of data.extra?.portraits??[]){
        if(typeof id!=='string'||typeof value!=='string')throw Error('캐릭터 이미지 형식 오류');
        const key=JSON.stringify(['mchrive-portrait',next,id]);
        localStorage.setItem(key,value);portraitKeys.push(key);
      }
      updatingShared=!!data.extra?.shared;
      applySharedSettings(data.extra?.shared);
      localStorage.setItem(pointer,next);
    }catch(e){
      // Only the unpublished UUID created by this restore can be discarded here.
      indexedDB.deleteDatabase(replayDatabase(next));
      localStorage.removeItem(profileName('operations-draft',next));
      indexedDB.deleteDatabase(profileName('mchrive-accounts',next));
      for(const k of prefs)localStorage.removeItem(profileName(k,next));
      for(const key of portraitKeys)localStorage.removeItem(key);
      for(const key of Object.keys(localStorage))if(key.startsWith(profileName('growth-ui',next)+'/'))localStorage.removeItem(key);
      for(const key of ['browser-controls','mchrive:top-tab-order','mchrive:screen-zoom'])localStorage.removeItem(profileName(key,next));
      if(updatingShared)applySharedSettings(data.resources.previousShared);
      const root=await navigator.storage.getDirectory();
      await root.removeEntry(profileName('.mchrive-browser',next),{recursive:true}).catch(()=>{});
      throw e;
    }
    if(document.body.classList.contains('setup-restore'))window.parent.dispatchEvent(new CustomEvent('mchrive-step',{detail:'restored'}));
    await logEvent('backup','restore_queued');location.reload();
  },false,status);
  restore.onclick=()=>restoreFile(file.files[0]);
  const snapshot=async(liveCapture,cloud,automatic=false)=>{
    if(!automatic){
      void logEvent('backup','export_started');
    }
    const capture=liveCapture??await run({op:'readCapture',profile:generation});
    const state=await readProfile(1)??{rows:[],catalogs:{},ledgers:[],focus:null},settings={};
    state.browser=readBrowserSettings();state.menu=savedMenu();
    state.journal=await journalBackup();
    state.split=await splitBackup();
    const growthUi=savedPreferences();
    if(state.growth||Object.keys(growthUi).length)state.growthUi=growthUi;
    state.notifications=await notificationBackup();
    for(const k of prefs){const value=localStorage.getItem(profileName(k));if(value!==null)settings[k]=value;}
    if(cloud){
      if(automatic&&!state.rows.length&&!state.ledgers.length)throw Error('백업할 계정이 없어요.');
      const count=state.ledgers.filter(l=>l.active).reduce((n,l)=>n+(l.selected?.length??0),0);
      state.rows=driveRows(state.rows,includeKeys.checked&&localStorage.getItem(keyPreference)==='yes');
      const fights=await backupFights(),extra=await profileExtras();
      if(automatic){
        // Keep combat results but omit large video blobs and volatile diagnostic rows.
        for(const fight of fights){
          delete fight.clip;
          for(const death of fight.deaths??[])delete death.clip;
        }
        extra.diagnostics=[];
      }
      let manifest;
      const blob=await fullArchive({state,prefs:settings,capture},null,new Blob(),fights,extra,m=>manifest=m,(done,total)=>showProgress('백업 파일 준비 중',done,total));
      return {blob,count,manifest};
    }
    const resources=await readProfile('restore');
    const connections=state.rows.map(r=>r.id);
    let desktop=resources?.original;
    if(desktop&&!resources.originalConnections?.every(id=>connections.includes(id)))
      desktop=await run({op:'exportDesktop',file:desktop,connections});
    const profile={state,prefs:settings,capture};
    const database=await run({op:'snapshot',profile:generation});
    const blob=await fullArchive(profile,desktop,database,await backupFights(),await profileExtras());
    const url=URL.createObjectURL(blob),link=document.createElement('a');
    link.href=url;link.download='Mchrive-web-'+new Date().toISOString().replaceAll(':','-')+'.mchrive-web';
    link.click();reportFeature('backup');void logEvent('backup','export_completed');setTimeout(()=>URL.revokeObjectURL(url),60000);
  };
  const exportBackup=()=>operation(capture=>snapshot(capture,false),true,null);
  async function cloudSnapshot(automatic){
    let result;
    showProgress('플레이 기록 모으는 중');
    if(!await operation(async live=>{result=await snapshot(live,true,automatic);},true,null))
      throw Error('다른 백업 작업을 처리하고 있습니다.');
    return result;
  }
  // The settings tab owns its download feedback. Only standalone tools display it here.
  save.onclick=async()=>{
    note.textContent='백업 작성 중';
    try{
      await exportBackup();
      note.textContent='웹 백업을 내보냈습니다.';
    }catch(e){note.textContent='백업 처리 실패 · '+e.message;}
  };
  const connect=byId('drive-connect'),controls=byId('drive-actions'),files=byId('drive-files'),load=byId('drive-restore');
  let backups=[];
  async function refreshDrive(interactive=true,listing){
    backups=listing??await listDrive(interactive);
    const format=new Intl.DateTimeFormat('ko-KR',{dateStyle:'short',timeStyle:'medium',hour12:false});
    files.replaceChildren(...backups.map((entry,i)=>{
      const mode=entry.appProperties?.mode==='auto'?'자동':entry.appProperties?.mode==='manual'?'수동':'기존 백업';
      const count=entry.appProperties?.characters;
      return new Option([format.format(new Date(entry.createdTime)),mode,count!=null&&'캐릭터 '+count+'명'].filter(Boolean).join(' · '),i);
    }));
    files.hidden=!backups.length;controls.hidden=disconnect.hidden=false;connect.hidden=true;
  }
  const driveNote=byId('drive-status'),progress=byId('drive-progress'),meter=byId('drive-meter');
  const stage=byId('drive-stage'),amount=byId('drive-amount'),disconnect=byId('drive-disconnect');
  const driveInputs=byId('drive-panel').querySelectorAll('button,input,select');
  let transferring=false;
  function lockControls(){
    const locked=busy||transferring;
    for(const el of driveInputs)el.disabled=locked;
    load.disabled=locked||!backups.length;
    save.disabled=file.disabled=byId('backup-previous').disabled=locked;
    restore.disabled=locked||!file.files.length;
  }
  function showProgress(label,done,total){
    progress.hidden=false;
    if(stage.textContent!==label)stage.textContent=label;
    if(!total){
      meter.removeAttribute('value');amount.textContent='';return;
    }
    const percent=Math.min(100,Math.floor(100*done/total));
    const unit=total>=1048576?1048576:1024;
    meter.value=percent;
    amount.textContent=percent+'% · '+(done/unit).toFixed(1)+' / '+(total/unit).toFixed(1)+(unit===1024?' KB':' MB');
  }
  function begin(){
    if(busy||transferring)return false;
    transferring=true;lockControls();
    driveNote.removeAttribute('data-error');driveNote.textContent='';
    return true;
  }
  function end(){
    transferring=false;progress.hidden=true;lockControls();
  }
  function upload(done,total){
    showProgress(done===total?'Google Drive 저장 확인 중':'Google Drive 업로드 중',done,total);
  }
  const auto=automaticDrive(byId,()=>cloudSnapshot(true),refreshDrive,{begin,end,upload,showProgress});
  async function driveAction(fn){
    if(!begin())return;
    try{await fn();}catch(e){
      driveNote.setAttribute('data-error','');driveNote.textContent=e.message;
    }finally{end();}
  }
  connect.onclick=()=>driveAction(async()=>{
    showProgress('Google Drive 연결 중');
    await refreshDrive();
    if(!backups.length)driveNote.textContent='이 Google 계정에 저장된 백업이 없습니다.';
  });
  byId('drive-save').onclick=()=>!document.body.classList.contains('setup-restore')&&driveAction(async()=>{
    const {blob,count}=await cloudSnapshot(false);
    showProgress('업로드 준비 중');
    await uploadDrive(blob,count,false,upload);
    reportFeature('backup');
    progress.hidden=true;
    driveNote.textContent='Google Drive 백업 완료 · '+new Date().toLocaleTimeString('ko-KR');
    await refreshDrive(false).catch(()=>{driveNote.textContent='백업 완료 · 목록을 갱신하려면 다시 연결하세요.';});
  });
  load.onclick=()=>driveAction(async()=>{
    const selected=backups[Number(files.value)];
    if(!selected)return;
    showProgress('Google Drive에서 백업을 내려받는 중');
    const source=await downloadDrive(selected);
    progress.hidden=true;
    await restoreFile(source,driveNote,true);
  });
  disconnect.onclick=()=>{
    auto.stop();disconnectDrive();backups=[];files.replaceChildren();controls.hidden=disconnect.hidden=true;
    connect.hidden=false;driveNote.removeAttribute('data-error');driveNote.textContent='이 탭에서 Google Drive 연결을 해제했습니다.';
  };
  async function show(){
    if(!generation)return;
    const resources=await readProfile('restore'),state=await readProfile(1);
    if(!resources || !state)return;
    byId('backup-history').hidden=false;
    byId('backup-summary').textContent='연결 '+state.rows.length+'개 · 원장 '+state.ledgers.length+'개 · 설정 파일 '+
      Object.keys(resources.settings).length+'개 · 음성 파일 '+resources.sounds.length+'개';
    byId('backup-previous').hidden=typeof resources.previous!=='string';
    byId('backup-previous').onclick=()=>operation(async()=>{
      if(!await confirmAction('복원 직전에 사용하던 프로필로 앱을 다시 엽니다.',{title:'이전 프로필로 돌아갈까요?',confirmLabel:'돌아가기'}))return;
      applySharedSettings(resources.previousShared);
      if(resources.previous)localStorage.setItem(pointer,resources.previous);else localStorage.removeItem(pointer);
      location.reload();
    });
    const f=v=>v==null?'미확인':BigInt(v).toLocaleString('ko-KR');
    ledger.replaceChildren(...state.ledgers.map(l=>{
      const item=document.createElement('li');
      const details=document.createElement('details'),summary=document.createElement('summary');
      summary.textContent=(l.name??l.world)+(l.active?'':' (보관)')+' · 메소 '+f(l.sharedMeso)+' · 창고 조각 '+f(l.storageShards)+
        ' · 기록 '+l.records.length+'건 · 보정 '+(l.corrections?.length??0)+'건';
      details.append(summary);item.append(details);
      details.ontoggle=()=>{
        if(!details.open || details.children.length>1)return;
        const list=document.createElement('ul');
        for(const r of [...l.records,...(l.corrections??[])]){
          const line=document.createElement('li');
          const label=r.after?'보정 후 '+f(r.after.account_meso)+' 메소':r.account_meso!=null?
            f(r.account_meso)+' 메소 · 변화 '+f(r.meso_delta):'소지 '+f(r.values?.wallet)+' · 창고 '+f(r.values?.bank);
          line.textContent=[r.at,r.nickname,label].filter(Boolean).join(' · ');list.append(line);
        }
        details.append(list);
      };
      return item;
    }));
    voices.replaceChildren(new Option('음성 선택',''),...resources.sounds.map((s,i)=>new Option(s.name,i)));
    byId('backup-voice-list').hidden=!resources.sounds.length;
    voices.onchange=()=>{
      if(mediaUrl)URL.revokeObjectURL(mediaUrl);player.removeAttribute('src');player.hidden=!voices.value;
      if(voices.value){mediaUrl=URL.createObjectURL(resources.sounds[Number(voices.value)].blob);player.src=mediaUrl;}
    };
  }
  show().catch(()=>{note.textContent='복원 내역을 읽지 못했습니다.';});
  return async()=>{
    if(busy||transferring)throw Error('다른 백업 작업을 처리하고 있습니다.');
    await exportBackup();
  };
}

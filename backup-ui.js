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
import {profileExtras,sharedSettings,applySharedSettings} from './profile-store.js';


function run(message){
  const worker=new Worker('./backup-worker.js',{type:'module'});
  return new Promise((resolve,reject)=>{
    worker.onmessage=({data})=>{worker.terminate();if(data.error)reject(Error(data.error));else resolve(data.result);};
    worker.onerror=()=>{worker.terminate();reject(Error('백업 작업자를 실행하지 못했습니다.'));};
    worker.postMessage(message);
  });
}
export function backupControls(byId,withBackup){
  const file=byId('backup-file'),restore=byId('backup-restore'),save=byId('backup-export'),note=byId('backup-status');
  const ledger=byId('backup-ledgers'),voices=byId('backup-voices'),player=byId('backup-audio');
  const prefs=['buff-detection','pendant-detection'];
  let busy=false,mediaUrl;
  async function operation(fn,exportOnly=false){
    if(busy)return false;
    busy=true;save.disabled=restore.disabled=file.disabled=true;
    try{
      await Consent.require();
      await withBackup(exportOnly,async capture=>{
        if((localStorage.getItem(pointer)||'')!==generation)throw Error('프로필이 변경되었습니다. 새로고침해주세요.');
        await fn(capture);
      });
      return true;
    }catch(e){void logEvent('backup','backup_failed');note.textContent='백업 처리 실패 · '+e.message;return false;}
    finally{busy=false;save.disabled=file.disabled=false;restore.disabled=!file.files.length;}
  }
  file.onchange=()=>{
    byId('backup-filename').textContent=file.files[0]?.name??'선택한 파일 없음';
    restore.disabled=!file.files.length;
    note.textContent=file.files.length&&byId('feed').srcObject?'파일을 선택했습니다. 웹 모니터링을 중지한 뒤 파일 검증 및 복원을 누르세요.':'';
  };
  restore.onclick=()=>operation(async()=>{
    void logEvent('backup','restore_validation_started');
    const source=file.files[0];note.textContent='파일과 원장 검증 중';
    const data=await run({op:'parse',file:source});
    if(!await confirmAction(source.name+'의 연결 '+data.state.rows.length+'개와 원장 '+data.state.ledgers.length+'개, 보스 전투 '+(data.fights?.length??0)+'건을 복원하고 다시 열까요?')){
      note.textContent='복원을 취소했습니다.';return;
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
    await logEvent('backup','restore_queued');location.reload();
  });
  const exportBackup=()=>operation(async liveCapture=>{
    note.textContent='백업 작성 중';
    void logEvent('backup','export_started');
    const capture=liveCapture??await run({op:'readCapture',profile:generation});
    const state=await readProfile(1)??{rows:[],catalogs:{},ledgers:[],focus:null},settings={};
    state.browser=readBrowserSettings();state.menu=savedMenu();
    state.journal=await journalBackup();
    state.split=await splitBackup();
    const growthUi=savedPreferences();
    if(state.growth||Object.keys(growthUi).length)state.growthUi=growthUi;
    state.notifications=await notificationBackup();
    for(const k of prefs){const value=localStorage.getItem(profileName(k));if(value!==null)settings[k]=value;}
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
    link.click();void logEvent('backup','export_completed');setTimeout(()=>URL.revokeObjectURL(url),60000);note.textContent='웹 백업을 내보냈습니다.';
  },true);
  save.onclick=exportBackup;
  async function show(){
    if(!generation)return;
    const resources=await readProfile('restore'),state=await readProfile(1);
    if(!resources || !state)return;
    byId('backup-history').hidden=false;
    byId('backup-summary').textContent='연결 '+state.rows.length+'개 · 원장 '+state.ledgers.length+'개 · 설정 파일 '+
      Object.keys(resources.settings).length+'개 · 음성 파일 '+resources.sounds.length+'개';
    byId('backup-previous').hidden=typeof resources.previous!=='string';
    byId('backup-previous').onclick=()=>operation(async()=>{
      if(!await confirmAction('복원 직전 프로필로 돌아갈까요?'))return;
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
    if(busy)throw Error('다른 백업 작업을 처리하고 있습니다.');
    if(!await exportBackup())throw Error(note.textContent);
  };
}

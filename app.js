import {reportFeature} from './feature-event.js';
import {captureModeEvidence} from './capture-mode.js';
import {rollingClip} from './boss-clip.js';
import {saveFight,confirmFightExit,attachEndClip,replayDatabase} from './boss-replays.js';
import {gameDataControls} from './game-data.js';
import {diagnosticControls,logEvent} from './diagnostics.js';
import {readBrowserSettings} from './browser-preferences.js';
import {browserControls} from './browser-settings.js';
import {developerControls} from './developer-tools.js';
import {alertControls} from './alerts-ui.js';
import {journalControls} from './journal-ui.js';
import {generation} from './profile-store.js';
import {backupControls} from './backup-ui.js';
import {accountControls} from './accounts-ui.js';
import {menuControls} from './menu-ui.js';
import {homeControls} from './home-ui.js';
import {growthControls} from './growth-ui.js';
import {mvpControls} from './mvp-ui.js';
import {splitControls} from './split-ui.js';
import {bossControls} from './boss-ui.js';
import {assetControls} from './asset-ledger-ui.js';
import {observe,confirmAssetReading} from './account-store.js';
import {buffControls} from './buff-controls.js';
const byId=id=>document.getElementById(id);
diagnosticControls(byId);
function startupStage(step){
  if(window.frameElement?.id==='browser-services')window.frameElement.dispatchEvent(new CustomEvent('startup-stage',{detail:step}));
}
startupStage(2);
const returnHome=await menuControls(byId);
const alerts=await alertControls(byId).catch(e=>{
  byId('alerts-status').textContent='알림 설정을 열 수 없습니다. '+e.message;
  return {options:()=>({}),frame(){},missing(){},stop(){},async settled(){}};
});
splitControls(byId);
mvpControls(byId);
const growth=growthControls(byId);
const openPlan=bossControls(byId);
assetControls(byId);
const buffs=buffControls(byId);
const accounts=accountControls(byId,buffs);
startupStage(3);
const journal=await journalControls(byId).catch(e=>{
  byId('hunt-enable').disabled=true;
  byId('hunt-status').textContent='사냥 일지를 열 수 없습니다. '+e.message;
  return {workerReady(){},options(){return null;},frame(){},missing(){},async stop(){},async settled(){throw e;}};
});
const home=homeControls(byId,openPlan,journal.openDay);gameDataControls(byId);
let priorReading='',priorShards='',nextShardCheck=0;
const button=byId('toggle'),status=byId('status');
const browserSettings=browserControls(byId,button),developer=developerControls(byId,alerts);
const preview=byId('preview'), frame=byId('frame');
function outline(ctx,[x,y,w,h],color,dash){
  ctx.save();ctx.strokeStyle=color;ctx.lineWidth=3;ctx.setLineDash(dash);
  ctx.strokeRect(x+1.5,y+1.5,w-3,h-3);ctx.restore();
}
const video=byId('feed'),overlay=frame.getContext('2d');
video.addEventListener('resize',()=>{frame.width=video.videoWidth;frame.height=video.videoHeight;});
const bossHost=window.frameElement?.id==='browser-services'?parent:window;
const bossClip=rollingClip();
let clipChoices=readBrowserSettings().recording;
let encounterRows=[],deathHighlights=[],awaitingExit=null;
const pendingReplayWrites=new Set();
const notifyReplay=()=>bossHost.dispatchEvent(new Event('mchrive-replay-change'));
const replayError=()=>bossHost.dispatchEvent(new Event('mchrive-replay-error'));
function archiveEncounter(exitConfirmed=false,watchExit=false){
  const rows=encounterRows,row=rows.at(-1);
  if(!row)return;
  encounterRows=[];
  const database=replayDatabase(),video=clipChoices.end?bossClip.highlight(watchExit?5000:0):null;
  const fight={at:row.at,boss:row.boss,character:row.character,account:row.account,practice:row.practice,rows,pinned:false,exitConfirmed};
  const saved=Promise.all(deathHighlights).then(deaths=>saveFight({...fight,deaths},database));
  deathHighlights=[];
  awaitingExit=watchExit?{at:fight.at,database,saved,phase:row.phase}:null;
  const write=saved.then(async()=>{
    reportFeature('fight');
    notifyReplay();
    const clip=await video;
    if(clip){await attachEndClip(fight.at,clip,database);notifyReplay();}
  }).catch(replayError);
  pendingReplayWrites.add(write);
  write.finally(()=>pendingReplayWrites.delete(write));
}
function finishTownExit(){
  if(encounterRows.length){archiveEncounter(true);return;}
  const pending=awaitingExit;
  awaitingExit=null;
  if(pending)pending.saved.then(()=>confirmFightExit(pending.at,pending.database)).then(notifyReplay).catch(replayError);
}
let lastPhase=null,damienThresholdAt=null,reviving=false;
let lastBossName='',lastBossStatus='',pendingBoss='',pendingCount=0;
let pendingOwner=null;
let practiceBoss=false,stoppedTime=null;
let measuringBoss=false,endedBoss='',endedClock=null,bossOwner=null;
function encounterCharacter(){
  return lastBossName && (!pendingBoss || pendingBoss===lastBossName)?bossOwner?.character:null;
}
function setMonitorBoss(name,status=null){
  if((bossHost.mchriveMonitorBoss??null)===name && (bossHost.mchriveMonitorStatus??null)===status)return;
  bossHost.mchriveMonitorStatus=status;
  bossHost.mchriveMonitorBoss=name;
  bossHost.dispatchEvent(new Event('mchrive-boss-monitor'));
}
function recordBossReading(reading,character,account){
  const measurement=reading.stats?.state??null;
  // A stale analyzer can briefly look like it is running again after the stop.
  if(endedBoss && reading.name===endedBoss &&
    (measurement!=='running' || !reading.stats.time || reading.stats.time===endedClock))return;
  if(awaitingExit && (measurement==='running' || (reading.name &&
      (reading.name!==endedBoss || (reading.phase && reading.phase!==awaitingExit.phase)))))awaitingExit=null;
  if(reading.name){
    if(pendingBoss!==reading.name){pendingBoss=reading.name;pendingCount=0;}
    if(++pendingCount<2){
      pendingOwner=character?{character,account}:null;
      setMonitorBoss(null);return;
    }
  }else{pendingBoss='';pendingCount=0;pendingOwner=null;}
  if(reading.name && reading.name!==lastBossName){
    archiveEncounter();
    bossClip.clear();encounterRows=[];deathHighlights=[];
    lastPhase=null;damienThresholdAt=null;reviving=false;
    clipChoices=readBrowserSettings().recording;
    lastBossName=reading.name;
    practiceBoss=false;stoppedTime=null;measuringBoss=false;endedBoss='';endedClock=null;
    bossOwner=null;
  }
  if(!lastBossName)return;
  if((clipChoices.end||clipChoices.death)&&(measuringBoss || measurement==='running'))bossClip.sample(stream);
  const now=Date.now();
  if(reading.name){
    let phase=reading.phase;
    if(reading.name==='데미안' && reading.hp!=null && reading.hp<=30){
      damienThresholdAt??=now;
      if(now-damienThresholdAt>=3000)phase=2;
    }
    if(phase)lastPhase=Math.max(lastPhase??0,phase);
  }
  if(reading.death && !reviving){
    const phase=lastPhase;
    const video=clipChoices.death?bossClip.highlight(2000):Promise.resolve(null);
    deathHighlights.push(video.then(clip=>({at:now,phase,clip})));
  }
  reviving=!!reading.death;
  if(reading.name || measurement==='running')bossOwner??=pendingOwner??(character?{character,account}:null);
  pendingOwner=null;
  practiceBoss ||= !!reading.practice;
  // Recover an end when capture missed the running button. Require two matching,
  // nonzero final clocks with the confirmed boss portrait gone.
  const finalTime=!reading.name && measurement==='stopped' && reading.stats.time!=='00:00:00'?reading.stats.time:null;
  const ended=measurement==='stopped' && (measuringBoss || (finalTime && finalTime===stoppedTime));
  stoppedTime=finalTime;
  if(measurement==='running')measuringBoss=true;
  const transition=!reading.name && measuringBoss && measurement==='running';
  const status=ended?'전투 종료':reading.death?'부활 대기':reading.name?'전투 관측':reading.black?'암전':'보스 HUD 미감지';
  setMonitorBoss(!ended && (reading.name||transition)?lastBossName:null,ended||!reading.name?status:practiceBoss?'연습 모드':null);
  const includeStats=measurement==='running'||ended;
  const row={at:now,phase:lastPhase,boss:lastBossName,character:bossOwner?.character??null,account:bossOwner?.account??null,practice:practiceBoss,status,measurement,
    hp:reading.hp??null,time:includeStats?reading.stats?.time??null:null,damage:includeStats?reading.stats?.damage??null:null};
  if(ended){endedBoss=lastBossName;endedClock=reading.stats.time||encounterRows.findLast(row=>row.time)?.time||null;lastBossName='';measuringBoss=false;pendingBoss='';pendingCount=0;}
  if(!reading.name&&!transition&&!ended&&lastBossStatus===status)return;
  lastBossStatus=status;
  const history=bossHost.mchriveBossObservations??=[];
  history.push(row);
  encounterRows.push(row);
  bossHost.mchriveMeterRows=encounterRows;
  if(ended)archiveEncounter(false,true);
  if(history.length>4500)history.shift();
  bossHost.dispatchEvent(new CustomEvent('mchrive-boss-observation'));
}
function endBossObservation(){
  archiveEncounter();
  awaitingExit=null;
  bossClip.clear();encounterRows=[];deathHighlights=[];
  lastPhase=null;damienThresholdAt=null;reviving=false;
  bossHost.mchriveMeterRows=null;bossHost.mchriveMeterFrame=null;
  setMonitorBoss(null);
  if(lastBossName){
    const history=bossHost.mchriveBossObservations;
    history?.push({at:Date.now(),boss:lastBossName,practice:practiceBoss,status:'관측 중지',hp:null,time:null,damage:null});
    bossHost.dispatchEvent(new CustomEvent('mchrive-boss-observation'));
  }
  lastBossName=lastBossStatus=pendingBoss=endedBoss='';pendingCount=0;measuringBoss=false;endedClock=null;bossOwner=pendingOwner=null;
}
let frameInFlight=false;
let releaseCapture,frameSettled,assetWrite=Promise.resolve(),shardWrite=Promise.resolve(),exporting=false;
let worker,stream,pausedStream,timer,epoch=0,active=false,opened=false;
let captureStopped=Promise.resolve();
const backupStop=byId('backup-stop');
function syncBackupCapture(){
  const sharing=!!(active||pausedStream);
  backupStop.hidden=byId('backup-sharing').hidden=!sharing;
}

const modeEvidence=captureModeEvidence();
let hunting=false,huntRevision=0,pausedHunting=false,bossMode=false;
let characterRequest=null;
function finishCharacterChoice(applied){
  if(!characterRequest)return;
  clearTimeout(characterRequest.timeout);
  const {resolve,reject}=characterRequest;characterRequest=null;
  if(applied)resolve();else reject(Error('현재 닉네임을 다시 확인한 뒤 선택해 주세요.'));
}
function selectDetectedCharacter(key,id){
  if(!active || !worker || characterRequest)throw Error('현재 화면의 캐릭터를 선택할 수 없습니다.');
  return new Promise((resolve,reject)=>{
    const timeout=setTimeout(()=>finishCharacterChoice(false),8000);
    characterRequest={key,id,resolve,reject,timeout};
  });
}
function showLast(seen,coords){
  byId('last').textContent=new Date(seen).toLocaleString('ko-KR')+' · ('+coords[0]+', '+coords[1]+') · '+coords[2]+' × '+coords[3];
}
function showDetection(location='미확인',rune='미확인',rail='미확인',idle='미확인',icons=null){
  byId('location').textContent=location;byId('rune').textContent=rune;
  byId('rail').textContent=rail;byId('idle').textContent=idle;
  for(const [index,id] of ['booster','fountain','janus'].entries()){
    const state=icons?.[index];
    let label=icons&&state===null?'꺼짐':state?.seconds==null?'미확인':state.seconds.toFixed(index===0?2:0)+'초';
    if(state?.warning)label+=' · 종료 임박';
    if(index===0 && state)label+=' · '+state.count+'회';
    byId(id).textContent=label;
  }
}
function stop(message='공유 중지',reason='모니터링 중지',keepBanner=true){
  finishCharacterChoice(false);
  if(active){alerts.stop(keepBanner);void logEvent('capture','monitoring_stop_requested');}
  developer?.reset();browserSettings.reset();
  priorReading='';priorShards='';showAssets(null);showPending([]);byId('asset-message').textContent='';
  endBossObservation();
  buffs.setRunning(false);buffs.show(null);preview.hidden=true;frame.width=frame.height=1;
  const release=releaseCapture;releaseCapture=null;
  if(active)captureStopped=journal.stop(reason).finally(()=>release?.());else release?.();
  frameInFlight=false;frameSettled?.();frameSettled=null;
  modeEvidence.reset();
  ++epoch; active=false;hunting=false;bossMode=false;clearTimeout(timer);
  for(const source of [stream,pausedStream])source?.getTracks().forEach(track=>track.stop());
  stream=pausedStream=null;syncBackupCapture();

  video.srcObject=null;
  window.browserServices?.frame(null);
  worker?.terminate();worker=null;
  showDetection();
  byId('size').textContent='—';button.textContent='화면 공유 시작';button.disabled=!opened || RuntimePolicy.mode()!=='normal';status.textContent=message;
}
function receiveStorageShards(reading){
  const key=JSON.stringify([reading.visitId,reading.confirmed,reading.walletShards]);
  const now=performance.now();
  if(key===priorShards && now<nextShardCheck)return;
  priorShards=key;
  nextShardCheck=now+2000;
  window.browserServices?.storageShards(reading);
  shardWrite=shardWrite.then(()=>observe(reading)).catch(()=>{
    if(priorShards===key)priorShards='';
    byId('asset-message').textContent='조각 수량 저장 실패';
  });
}
function openWorker(onReady,onFrame){
  const instance=new Worker('./worker.js'); worker=instance;
  instance.onerror=()=>{if(instance===worker)stop('분석 작업자를 실행하지 못했습니다.');};
  instance.onmessage=({data})=>{
    if(instance!==worker)return;
    if(data.kind==='error'){void logEvent('capture','analysis_failed');stop('분석 오류 · '+data.message,'화면 분석 오류');return;}
    if(data.kind==='ready'){
      journal.workerReady(data.characters);const r=data.last;if(r)showLast(r.seen,[r.x,r.y,r.w,r.h]);onReady();return;
    }
    if(data.kind==='assetConfirmation'){
      if(data.characters)journal.workerReady(data.characters);
      byId('asset-message').textContent=data.label;
      if(data.reading)confirmAssetReading(data.reading,data.confirmed).catch(e=>{byId('asset-message').textContent=e.message;});
      if(data.pending)showPending(data.pending);return;
    }
    try{
      if(data.kind==='storageShards'){if(active)receiveStorageShards(data.reading);return;}
      onFrame(data);
    }
    catch(error){
      void logEvent('capture','analysis_failed');
      stop('분석 결과 표시 오류 · '+error.message,'화면 분석 오류');
    }
  };
  instance.postMessage({kind:'open',profile:generation});
}
function pickScreen(){
  const owner=window.frameElement?.id==='browser-services'?parent:window;
  return owner.navigator.mediaDevices.getDisplayMedia({video:{displaySurface:'window',frameRate:{ideal:30,max:30}},audio:false});
}
async function selectScreen(){
  if(!opened || button.disabled || exporting)return;
  RuntimePolicy.requireScreen();
  if(!active)return start();
  if(!stream)return;
  const id=epoch;
  let selected;
  try{selected=await pickScreen();}
  catch(error){if(error.name==='NotAllowedError'||error.name==='AbortError')return;throw error;}
  if(id!==epoch || exporting || RuntimePolicy.mode()!=='normal' || selected.getVideoTracks()[0]?.readyState!=='live'){
    selected.getTracks().forEach(track=>track.stop());return;
  }
  const resumeHunting=hunting,resumeBoss=bossMode;
  stop('메이플 화면 변경 중','공유 화면 변경',true);
  await start(selected,resumeHunting);
  if(resumeBoss)setBossMode(true);
}
function switchHunting(){
  modeEvidence.reset();
  if(!bossMode)return toggleHunting();
  if(!active||!stream||exporting||RuntimePolicy.mode()!=='normal')return;
  endBossObservation();
  bossMode=false;
  buffs.show(null);
  setHunting(true);
}
function toggleHunting(){
  if(!active||!stream||exporting||RuntimePolicy.mode()!=='normal')return;
  if(bossMode)return;
  modeEvidence.reset();
  setHunting(!hunting);
}
function setHunting(enabled){
  hunting=enabled;huntRevision++;buffs.setRunning(hunting);
  if(!hunting) {alerts.stop(true,true);void journal.stop('사냥 모니터링 중지');}

  window.browserServices?.frame(null);
}
function setBossMode(enabled){
  if(!active||!stream||exporting||RuntimePolicy.mode()!=='normal'||bossMode===enabled)return;

  modeEvidence.reset();
  if(!enabled)endBossObservation();
  bossMode=enabled;
  huntRevision++;
  buffs.show(null);
  if(bossMode){
    hunting=false;buffs.setRunning(false);
    alerts.frame({location:3});
    void journal.stop('보스 중');
  }

  window.browserServices?.frame(null);
}
async function start(resume,withHunting=true){
  const id=++epoch;active=true;button.textContent='공유 중지';status.textContent='공유할 창 선택 중';
  if(resume){stream=resume;pausedStream=null;}
  syncBackupCapture();
  try{
    if(id!==epoch)return;
    await new Promise((resolve,reject)=>{
      navigator.locks.request('mchrive-profile-use',{mode:'shared',ifAvailable:true},lock=>{
        if(!lock){reject(Error('백업 작업이 끝난 뒤 공유해주세요.'));return;}
        if(id!==epoch){resolve();return;}
        return navigator.locks.request('mchrive-screen-capture',{ifAvailable:true},captureLock=>{
          if(id!==epoch){resolve();return;}
          if(!captureLock){reject(Error('다른 메카이브 탭에서 화면을 공유 중입니다.'));return;}
          return new Promise(release=>{releaseCapture=release;resolve();});
        });
      }).catch(reject);
    });
    if(id!==epoch)return;
    RuntimePolicy.requireScreen();
    const owner=window.frameElement?.id==='browser-services'?parent:window;
    const share=resume || pickScreen();
    const source=await share;
    if(id!==epoch){source.getTracks().forEach(t=>t.stop());return;}
    hunting=withHunting;
    if(!resume)void alerts.openBanner?.().catch(()=>{
      if(active&&epoch===id)window.browserServices?.report('화면 공유를 시작했습니다. 상단의 알림창 버튼을 눌러 알림창을 열어 주세요.');
    });
    void logEvent('capture','monitoring_started');
    stream=source;pausedStream=null;const track=source.getVideoTracks()[0];track.enabled=true;
    track.onended=()=>{if(source===stream || source===pausedStream)stop();};
    video.srcObject=source;await video.play();
    if(id!==epoch)return;
    if(!resume)reportFeature('share');
    preview.hidden=false;buffs.setRunning(hunting);
    const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d',{willReadFrequently:true});
    let sent=0,sentHuntRevision=0,sampledFrame=-1,lastSample=-Infinity,missing=false,lastIconFrame=null;
    function sample(){
      if(id!==epoch)return;
      if(RuntimePolicy.mode()!=='normal'){applyPolicy();return;}
      if(exporting){timer=setTimeout(sample,50);return;}
      try{
        const w=video.videoWidth,h=video.videoHeight;
        const sampleTime=performance.now()/1000;
        const frameNumber=video.getVideoPlaybackQuality().totalVideoFrames;
        const discontinuity=sampleTime-lastSample>1.5;
        if(!w||!h||frameNumber===sampledFrame){
          if(discontinuity){
            if(hunting&&!bossMode){alerts.missing();journal.missing(sampleTime);}showAssets(null);buffs.show(null);
            const held=hunting&&!bossMode&&lastIconFrame?.icons?.map((icon,i)=>{
              const seconds=icon?.seconds-(sampleTime-lastIconFrame.sampleTime);
              return i>0 && seconds>0?{...icon,seconds,mode:'held',sampledSeconds:null,region:null,warning:false}:null;
            });
            showDetection(undefined,undefined,undefined,undefined,held);
            if(!missing || lastIconFrame){
              if(bossMode){bossHost.mchriveMeterFrame={nickname:encounterCharacter()};bossHost.dispatchEvent(new Event('mchrive-meter-frame'));setMonitorBoss(null);pendingBoss='';pendingCount=0;}
              finishCharacterChoice(false);
              window.browserServices?.frame(null,held);overlay.clearRect(0,0,frame.width,frame.height);
              if(!held || !held.some(Boolean))lastIconFrame=null;
              missing=true;
            }
            status.textContent='새 프레임 대기';
          }
          timer=setTimeout(sample,missing?250:Math.min(100,browserSettings.delay()));return;
        }
        // A slow analysis can skip several delivered video frames without interrupting the visit.
        const captureInterrupted=missing || (discontinuity && frameNumber<=sampledFrame+1);
        lastSample=sampleTime;sampledFrame=frameNumber;missing=false;
        if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;}
        sent=performance.now();ctx.drawImage(video,0,0);
        const buffer=ctx.getImageData(0,0,w,h).data.buffer;
        if(captureInterrupted)finishCharacterChoice(false);
        let characterChoice;
        if(characterRequest){
          characterChoice={key:characterRequest.key,id:characterRequest.id};
          clearTimeout(characterRequest.timeout);
        }
        sentHuntRevision=huntRevision;
        const observeHunting=hunting&&!bossMode;
        frameInFlight=true;worker.postMessage({kind:'scan',minimapDetection:alerts.config?.().minimapDetection!==false,bossMode,autoDetect:true,bossDevModule:bossHost.mchriveDevBossModule,trackingBoss:!!lastBossName,hunting:observeHunting,huntRevision,streamShards:true,width:w,height:h,buffer,sampleTime,wallTime:Date.now()/1000,characterChoice,roster:journal.takeRoster?.(),journal:observeHunting?journal.options():null,discontinuity,captureInterrupted,assets:byId('asset-enable').checked,buffs:observeHunting?{...buffs.options(),...alerts.options()}:{}},[buffer]);
      }catch(e){stop('프레임 읽기 실패 · '+e.message,'화면 분석 오류');}
    }
    status.textContent='미니맵 확인 중';
    openWorker(sample,data=>{
      frameInFlight=false;frameSettled?.();frameSettled=null;
      if(sentHuntRevision!==huntRevision){timer=setTimeout(sample,0);return;}
      lastIconFrame=data.icons?{icons:data.icons,sampleTime:data.sampleTime}:null;
      if(data.discontinuity){modeEvidence.reset();awaitingExit=null;}
      if(!bossMode && hunting && modeEvidence.enter(data.bossReading))setBossMode(true);
      if(bossMode && data.bossReading){
        recordBossReading(data.bossReading,data.detectedCharacter,data.detectedHud?.account);
        bossHost.mchriveMeterFrame={nickname:encounterCharacter()??data.detectedCharacter,boss:data.bossReading.name,stats:data.bossReading.stats};
        bossHost.dispatchEvent(new Event('mchrive-meter-frame'));
      }
      browserSettings.frame(data,sent);
      if(bossMode && modeEvidence.leave(data,!!endedBoss)){
        if(data.location===3)finishTownExit();
        setBossMode(false);
        setHunting(true);
      }
      if(hunting&&!bossMode){buffs.show(data);alerts.frame(data);journal.frame(data);}
      window.browserServices?.frame(data);showAssets(data.asset);showPending(data.pending??[]);
      if(data.choiceApplied!==undefined)finishCharacterChoice(data.choiceApplied);
      const r=data.asset,signature=JSON.stringify([r?.visitId,r?.capturedAt,r?.identity?.key,r?.identity?.name,r?.status,r?.source,r?.wallet,r?.walletShards,r?.bank,r?.bankShards,r?.points]);
      const reading=signature!==priorReading?r:null;
      priorReading=signature;
      if(reading && !reading.error && reading.status!=='판독 중'){
        assetWrite=assetWrite.then(()=>observe(reading)).catch(()=>{
          priorReading='';byId('asset-message').textContent='자산 기록 저장 실패';
        });
      }
      const visiblePreview=owner===window||window.frameElement.closest('dialog')?.open&&preview.checkVisibility();
      if(visiblePreview)overlay.clearRect(0,0,frame.width,frame.height);
      if(visiblePreview && data.width===video.videoWidth && data.height===video.videoHeight){
        outline(overlay,data.search,'#00ded3',[10,6]);
        if(data.region)outline(overlay,data.region,'#ffda38',[]);
      }
      byId('size').textContent=data.width+' × '+data.height;
      status.textContent=!hunting?'상시 감지 중':data.region?'미니맵 감지됨':'미니맵 미감지';
      showDetection(['미확인','미니맵 없음','사냥터','마을'][data.location],
        data.rune<0?'미확인':data.runeConfirmed?'있음':data.rune?'확인 중':'없음',
        data.rail?(data.idle?'판독됨':'숫자 미확인'):'미확인',
        ['미확인','변화 확인 중','관측 중',`사냥 멈춤 · ${data.seconds}초`][data.idle],data.icons);
      developer?.frame(canvas,data);
      if(data.region)showLast(new Date(),data.region);
      timer=setTimeout(sample,Math.max(0,browserSettings.delay()-(performance.now()-sent)));
    });
  }catch(e){if(id===epoch)stop(e.name==='NotAllowedError'?'화면 공유가 취소되었거나 허용되지 않았습니다.':'공유 시작 실패 · '+e.message);}
}
let pendingRows=[];
function showAssets(r){
  const value=v=>v==null?'미확인':BigInt(v).toLocaleString('ko-KR');
  const label=byId('asset-reading');
  if(!r){label.textContent=byId('asset-enable').checked?'창고·인벤토리 대기':'꺼짐';return;}
  const fields=r.source==='storage'?['창고 메소 '+value(r.bank),'창고 조각 '+value(r.bankShards)+(r.partialBankShards?'개 이상':'')]:[];
  fields.push('소지 메소 '+value(r.wallet),'소지 조각 '+value(r.walletShards));
  if(r.source==='inventory')fields.push('메이플포인트 '+value(r.points));
  label.textContent=fields.join(' / ')+' · '+r.status;
}
function selectPending(){
  const row=pendingRows.find(p=>p.id===byId('asset-pending').value);
  byId('asset-name').value=row?.name??'';
  const img=byId('asset-nickname-image');img.hidden=!row?.image;
  if(row?.image)img.src='data:image/png;base64,'+row.image;else img.removeAttribute('src');
}
function showPending(rows){
  const select=byId('asset-pending');
  if(JSON.stringify(rows)===JSON.stringify(pendingRows))return;
  const old=select.value;pendingRows=rows;select.replaceChildren(...rows.map(p=>new Option(p.name || '현재 닉네임 확인',p.id)));
  if(rows.some(p=>p.id===old))select.value=old;
  byId('asset-review').hidden=!rows.length;
  selectPending();
}
byId('asset-pending').onchange=selectPending;
byId('asset-enable').onchange=()=>{showAssets(null);if(!byId('asset-enable').checked)showPending([]);};
byId('asset-confirm').onclick=()=>worker?.postMessage({kind:'confirmAsset',id:byId('asset-pending').value,
  account:byId('asset-account').value,name:byId('asset-name').value});
let lastPolicy;
function applyPolicy(){
  const mode=RuntimePolicy.mode(),normal=mode==='normal';
  if(lastPolicy!==mode){lastPolicy=mode;accounts.tick();}
  const labels={normal:'운영 정책 정상',unconfirmed:'운영 정책 미확인 · 화면 감지와 API 대기',
    screen_stop:'운영 정책 · 화면 감지 중단',all_stop:'운영 정책 · 화면 감지와 API 중단'};
  byId('policy-status').textContent=[labels[mode],RuntimePolicy.notice()].filter(Boolean).join(' · ');
  if(!normal && active){
    pausedHunting=hunting;const source=stream;stream=null;
    if(source)source.getTracks().forEach(track=>{track.enabled=false;});
    stop('운영 정책으로 감지 중단','모니터링 중지',false);pausedStream=source;syncBackupCapture();
    if(source)button.textContent='공유 중지';
  }else if(normal && pausedStream && !active){
    const source=pausedStream;
    if(source.getVideoTracks()[0]?.readyState==='live')start(source,pausedHunting);
    else stop();
  }
  button.disabled=!opened || (!normal && !pausedStream);
}
button.onclick=()=>active || pausedStream?stop():start();
backupStop.onclick=()=>{
  if(!active&&!pausedStream)return;
  if(exporting){
    byId('backup-status').textContent='백업 내보내기가 끝난 뒤 다시 눌러주세요.';
    return;
  }
  stop();
  byId('backup-status').textContent='사냥 감지와 화면 공유를 중지했습니다.';
  const restore=byId('backup-restore');
  (restore.disabled?byId('backup-file'):restore).focus();
};
async function withBackup(exportOnly,work){
  const live=!!(exportOnly&&active&&stream&&worker);
  if(!live&&(active||pausedStream))throw Error(exportOnly?'화면 공유 준비가 끝나면 다시 내보내세요.':'사냥 모니터링을 중지한 뒤 선택한 파일로 다시 복원하세요.');
  const owner=worker;
  exporting=live;
  try{
    if(live&&frameInFlight)await new Promise(resolve=>{frameSettled=resolve;});
    await Promise.all([captureStopped,...pendingReplayWrites,journal.settled(),alerts.settled(),assetWrite,shardWrite]);
    await navigator.locks.request('mchrive-profile-use',{mode:live?'shared':'exclusive',ifAvailable:true},async lock=>{
      if(!lock)throw Error('다른 탭의 공유나 백업이 끝난 뒤 다시 시도해주세요.');
      let capture;
      if(live){
        if(worker!==owner)throw Error('공유 상태가 바뀌었습니다. 백업을 다시 시도해주세요.');
        const channel=new MessageChannel();
        try{
          capture=await new Promise((resolve,reject)=>{
            const guard=setTimeout(()=>reject(Error('감지 기록 응답 지연. 백업을 다시 시도해주세요.')),5000);
            channel.port1.onmessage=({data})=>{clearTimeout(guard);data.error?reject(Error(data.error)):resolve(data.capture);};
            owner.postMessage({kind:'backupSnapshot',port:channel.port2},[channel.port2]);
          });
        }finally{channel.port1.close();}
      }
      await work(capture);
    });
  }finally{exporting=false;}
}
const exportBackup=backupControls(byId,withBackup);
window.addEventListener('pagehide',()=>stop('공유 중지','앱 종료',false));
await RuntimePolicy.activate(applyPolicy);
function prepareCapture(){openWorker(()=>{opened=true;stop('공유 대기');applyPolicy();},()=>{});}
window.addEventListener('pageshow',event=>{
  if(!event.persisted)return;
  returnHome();
  if(opened){stop('공유 대기');applyPolicy();}else prepareCapture();
});
prepareCapture();

function captureGameFrame(){
  const track=stream?.getVideoTracks()[0];
  if(!active || !track?.enabled || track.readyState!=='live' || track.muted || video.readyState<2 || !video.videoWidth)
    throw Error('메이플 창 공유가 시작된 뒤 캡처할 수 있습니다.');
  const image=document.createElement('canvas');
  image.width=video.videoWidth;image.height=video.videoHeight;
  image.getContext('2d').drawImage(video,0,0);
  return image;
}

if(window.frameElement?.id==='browser-services'){
  startupStage(4);
  const {browserServices}=await import('./browser-services.js');
  window.browserServices=browserServices({exportBackup,home,growth,alerts,journal,buffs,browserSettings,captureGameFrame,selectScreen,toggleHunting,switchHunting,isBossRecording:()=>!!lastBossName,isHunting:()=>hunting,setBossMode,isBossMode:()=>bossMode,encounterCharacter,developer,selectDetectedCharacter,dismissAsset(id){
    if(!worker)throw Error('자산 감지가 종료되었습니다.');
    const channel=new MessageChannel();
    return new Promise((resolve,reject)=>{
      const timeout=setTimeout(()=>{channel.port1.close();reject(Error('제외 처리 응답 시간이 지났습니다.'));},8000);
      channel.port1.onmessage=({data})=>{
        clearTimeout(timeout);channel.port1.close();
        if(data.error)reject(Error(data.error));else {showPending(data.pending);resolve(data.pending);}
      };
      worker.postMessage({kind:'dismissAsset',id,port:channel.port2},[channel.port2]);
    });
  }});
  parent.dispatchEvent(new CustomEvent('mchrive-services',{detail:window}));
}

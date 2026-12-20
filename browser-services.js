import {equipmentSync} from './equipment-sync.js';
import {importCulvertHistory,historyEvents,readCulvert,refreshCulvert} from './culvert.js';
import * as account from './account-store.js';
import {liveShardOwner,loadLedger,report} from './asset-ledger.js';
import {viewBoss} from './boss-store.js';
import {kstDay,bossPeriods} from './boss-ledger.js';
import {dailyActivity} from './home-data.js';
import {readBrowserSettings,defaultAnalysisFps,desktopNoticeState} from './browser-settings.js';
import {readProfile,profileName} from './profile-store.js';
import {preferences} from './growth-preferences.js';
import {savedMenu} from './menu-ui.js';
import {orderKey} from './menu-format.js';
import {events as sounds,numbers,female,male,slots,slotLabels} from './alert-settings.js';
import {buffCatalog} from './buff-tracker.js';
import {journalEvents,journalRows} from './journal-store.js';
import {journalKernels,midnight,daySeconds,dateAt,readJournal,resolveRecordingTargets} from './hunting-journal.js';
import {listSplit} from './split-store.js';
import {dailyReport} from './diagnostics.js';
import {browserCommands} from './browser-commands.js';
const el=id=>document.getElementById(id);
const quantity=v=>v==null?null:String(v);
const sum=values=>values.some(v=>v!=null)?String(values.reduce((a,v)=>a+BigInt(v??0),0n)):null;
const region=v=>v?{x:v[0],y:v[1],width:v[2],height:v[3]}:null;
const voiceEvents=Object.entries(sounds).map(([event,label])=>({event,label,number:numbers[event],available:true}));
const builtInSounds=voiceEvents.map(v=>({id:'voice:'+v.number,name:v.label,builtin:true,missing:false}));
const panels={'general-settings':'웹 환경 설정','backup-heading':'백업 및 복원','setup-restore':'기존 기록 불러오기','perf-values':'성능 상세',
 'release-notes':'웹 버전·패치노트','dev-panel':'개발자 테스트','diagnostic-screen':'감지 테스트 화면','diagnostic-logs':'오류 로그','ops-panel':'공지·이벤트 편집',
 'hunting-screen':'공유 화면 및 감지','ledger-panel':'자산 기록','journal-heading':'사냥 일지','accounts':'계정 관리','boss-panel':'보스 기록','split-panel':'분배금','app-notices':'앱 공지사항','alert-rule':'알림 설정'};
export function browserServices({exportBackup,home,growth,alerts,journal,buffs,browserSettings,captureGameFrame,selectScreen,toggleHunting,switchHunting,isBossRecording,isHunting,setBossMode,isBossMode,encounterCharacter,developer,dismissAsset,selectDetectedCharacter}){
 let change,notify,open,fail,base,targets=[],frame=null,lastPaint=0,seq=0,dayRevision=0,summary={},capture={},cardId=0;
 const gear=new Map();let equipmentRevision=0;
 const history=equipmentSync({
   saved:target=>account.accessAccountProfile(doc=>doc.equipmentHistory?.[target]??null),
   lock:(target,fn)=>navigator.locks.request(profileName('mchrive-gear')+'/'+target,fn),
   async update(target){
     const result=await account.readEquipment(target.split(':').at(-1),undefined,true);
     if(!result.recorded)throw Error('장비 정보를 확인하거나 저장할 수 없습니다.');
     await account.refreshEquipmentExtras(target,Date.parse(result.checkedAt)).catch(()=>{});
   }
 });
 const dated=new Map();
 function readDay(key,load){
   if(dated.has(key))return dated.get(key);
   if(dated.size>=32)dated.delete(dated.keys().next().value);
   const task=load().then(value=>{
     if(!value)dated.delete(key);
     return value;
   },error=>{dated.delete(key);throw error;});
   dated.set(key,task);
   return task;
 }
 let query='',page=1,preview=null,detail=null;
 let candidate=null,accepted=null,heldIcons=null;
 let shardProfile,liveReading,liveBalances;
 let manualName=false,displayedName=null,displayedEquipment=null,nameTimeout,equipmentTimeout;
 let displayedAccount=null,displayedHud=null,pendingCharacter=null;
 function clearCharacterDisplay(){
   manualName=false;displayedName=null;displayedAccount=null;displayedHud=null;displayedEquipment=null;pendingCharacter=null;
 }
 function updateCharacterDisplay(value){
   const name=value?.detectedCharacter;
   if(value?.mapChanged)clearCharacterDisplay();
   if(!el('feed').srcObject){
     clearTimeout(nameTimeout);clearTimeout(equipmentTimeout);
     clearCharacterDisplay();return;
   }
   const hud=value?.detectedHud;
   const changed=name!==displayedName || (hud?.account && hud.account!==displayedAccount);
   const key=name?JSON.stringify([name,hud?.account]):null;
   if(name && (!displayedName || !changed || value.choiceApplied || key===pendingCharacter)){
     if(changed){displayedEquipment=null;displayedHud=null;}
     manualName=!!hud?.manual;displayedName=name;displayedAccount=hud?.account??null;
     if(hud?.image)displayedHud=hud;
     pendingCharacter=null;
     clearTimeout(nameTimeout);
     nameTimeout=setTimeout(()=>{clearCharacterDisplay();emit();},5000);
   }else pendingCharacter=key;
   const equipment=value?.pendant;
   if(!displayedName || value?.location===3 || !el('pendant-enable').checked)displayedEquipment=null;
   else if(equipment?.character?.name===displayedName && equipment.locations){
     displayedEquipment={pendantGear:equipment.locations,pendantItems:equipment.items,pendantStatus:equipment.status,pendantCharacter:displayedName};
     clearTimeout(equipmentTimeout);
     equipmentTimeout=setTimeout(()=>{displayedEquipment=null;emit();},5000);
   }
 }
 const times={lastRune:null,lastStop:null,lastExpChange:null};
 const formatClock=new Intl.DateTimeFormat('ko-KR',{hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
 function observe(value){
   if(!value||value.discontinuity||value.mapChanged){candidate=null;accepted=null;}
   if(!value)return;
   const clock=()=>formatClock.format(value.wallTime*1000);
   if(value.runeConfirmed&&(value.discontinuity||!frame?.runeConfirmed))times.lastRune=clock();
   if(value.huntStarted&&value.idle===3&&(value.discontinuity||!frame?.huntStarted||frame.idle!==3))times.lastStop=clock();
   const next=value.signature??null;
   if(next!==null&&candidate===next){
     if(accepted!==null&&accepted!==next)times.lastExpChange=clock();
     accepted=next;
   }
   candidate=next;
 }
 const cards=new Map();
 const services={dailyReport,openDiagnostic:()=>developer?.openPopup(),async dismissAsset(id){
   const pending=await dismissAsset(id);
   if(frame)frame={...frame,pending};
   emit();
 },preferences,captureGameFrame,selectScreen,toggleHunting,switchHunting,setBossMode,report:e=>fail(e?.message??String(e)),title:id=>panels[id]??'메카이브',
   captureTimerStatus(){
     const config=alerts.config(),meso=config.timers.find(t=>t.id===config.meso);
     const mode={running:'진행 중',paused:'일시정지',ready:'대기',finished:'종료'};
     const read=frame?.fountainRead;
     const elapsed=read?Math.max(0,performance.now()/1000-read.at).toFixed(1):null;
     const value=read?.seconds==null?'숫자 없음':read.seconds+'초';
     const fountain=read?`${value} (${elapsed}초 전${read.discarded?', '+read.discarded+'로 제외':''})`:'판독 결과 대기';
     // The saved game image can be newer than the last worker observation.
     const exp=!frame?'판독 대기':!isHunting()?'감지 중지':frame.bossHud?'보스 화면':frame.cashShop?'캐시샵':
       frame.location===3?'마을':frame.location!==2?'사냥터 미확인':
       !el('hunt-enable').checked&&config.rules.hunting_stop?.enabled===false?'감지 꺼짐':
       !frame.rail?'바 미감지':frame.signature==null?'숫자 미확인':'숫자 감지';
     const age=frame?.sampleTime==null?'':` (${Math.max(0,performance.now()/1000-frame.sampleTime).toFixed(1)}초 전)`;
     return '파운틴 최근 판독 · '+fountain+'     메소 회수 · '+(!config.enabled?'미사용':mode[alerts.clock(meso).status])
       +'     경험치 · '+exp+age;
   },
   selectPanel(id){
     const restoreOnly=id==='setup-restore';
     document.body.classList.toggle('setup-restore',restoreOnly);
     const node=el(restoreOnly?'backup-heading':id);if(!node)throw Error('해당 화면을 열 수 없습니다.');
     document.body.classList.add('tool-window');document.querySelectorAll('.tool-visible,.tool-path').forEach(n=>n.classList.remove('tool-visible','tool-path'));
     const box=node.matches('section,details')?node:node.closest('details')??node.closest('section')??node;
     for(let e=box;e&&e!==document.body;e=e.parentElement){e.classList.add('tool-visible');if(e!==box)e.classList.add('tool-path');if(e.tagName==='DETAILS')e.open=true;}
     requestAnimationFrame(()=>node.scrollIntoView({block:'start'}));
   },
   connect:async(fn,onAlerts,onOpen,onError)=>{
     change=fn;notify=onAlerts;open=onOpen;fail=onError;
     let refreshing=false,requested=false;
     async function update(){
       requested=true;
       if(refreshing)return;
       refreshing=true;
       try{
         while(requested){
           requested=false;
           try{await refresh();}catch(e){fail(e.message);}
         }
       }finally{refreshing=false;}
     }
     account.events.addEventListener('change',update);
     alerts.settingsEvents.addEventListener('change',emit);
     window.addEventListener('desktop-notice-change',emit);
     parent.addEventListener('focus',emit);
     journalEvents.addEventListener('message',()=>{dayRevision++;emit();});
     new MutationObserver(emit).observe(el('toggle'),{attributes:true,attributeFilter:['disabled'],childList:true});
     document.addEventListener('change',()=>queueMicrotask(emit));
     new MutationObserver(emit).observe(el('policy-status'),{childList:true});
     const stack=el('alert-stack');
     new MutationObserver(()=>{
       const shown=[...stack.children].map(card=>{
         if(!cards.has(card))cards.set(card,++cardId);
         return {id:cards.get(card),label:card.dataset.label,accent:card.style.getPropertyValue('--alert-accent'),surface:card.style.getPropertyValue('--alert-surface'),icon:card.querySelector('img').src};
       });for(const card of cards.keys())if(!card.isConnected)cards.delete(card);notify(shown);
     }).observe(stack,{childList:true});
     home.subscribe(v=>{summary=v.props;emit();});
     function scheduleMidnight(){
       const next=(midnight(kstDay())+daySeconds)*1000;
       setTimeout(()=>{update();scheduleMidnight();},Math.max(1,next-Date.now()));
     }
     scheduleMidnight();
     const syncPortraits=async()=>{
       const ids=await account.accessAccountProfile((_,targets)=>targets.map(t=>t.id));
       for(const id of ids)await account.refreshBossPortrait(id,false).catch(()=>{});
     };

     setInterval(()=>void syncPortraits().catch(()=>{}),60*60*1000);
     setInterval(()=>{if(alerts.config().timers.some(t=>alerts.clock(t).status==='running'))emit();},500);
     await refresh();
     void syncPortraits().catch(()=>{});
   },
   dismiss:id=>{for(const [card,k] of cards)if(k===id)card.querySelector('button')?.click();},
   storageShards(reading){liveReading=reading;liveBalances=previewShards();emit();},
   frame(value,held=null){observe(value);updateCharacterDisplay(value);frame=value;heldIcons=held;
     if(el('feed').srcObject && el('asset-enable').checked)alerts.assetReading(value?.asset,value?.detectedCharacter,value?.detectedHud?.account);
     const reading=value?.shardReading;
     if(reading || !value || value.asset?.source!=='storage' || value.discontinuity){
       liveReading=reading;liveBalances=previewShards();
     }
     if(!frame){lastPaint=0;emit();}else if(reading || performance.now()-lastPaint>=250){lastPaint=performance.now();emit();}},
   order(o){localStorage.setItem(profileName(orderKey),JSON.stringify(o));emit();},
   closeGrowth:()=>{el('growth-panel').open=false;},growth:async()=>{el('growth-panel').open=true;const bridge=await growth();return {...bridge,openManagement:()=>parent.document.querySelector('[role="tab"][aria-label="계정"]')?.click()};},
   prepareFirstSetup:account.prepareFirstSetup,
   changeTargets:async(keys,enabled)=>{
     const a=await account.snapshot();
     for(const l of a.ledgers){
       const catalog=a.rows.find(row=>row.id===l.connection)?.catalog;
       const world=catalog?.accounts.find(row=>row.id===l.account)?.worlds.find(row=>row.name===l.world);
       const ids=world?.characters.filter(c=>c.present&&keys.includes([l.connection,l.account,c.id].join(':'))).map(c=>c.id);
       if(!ids?.length)continue;
       const next=new Set(l.selected);for(const id of ids)enabled?next.add(id):next.delete(id);
       if(ids.some(id=>l.selected.includes(id)!==enabled))await account.selectCharacters(l.id,[...next]);
     }
   },
   async day(date,month,cid){
     const start=midnight(date),count=month?new Date(Date.UTC(+date.slice(0,4),+date.slice(5,7),0)).getUTCDate():1;
     const [k,rows,settings,roster]=await Promise.all([journalKernels(),journalRows(start,start+count*daySeconds),readProfile('hunt-settings'),account.huntingRoster()]);
     const r=readJournal(k.reader,rows,date,cid,month?Array.from({length:count},(_,i)=>dateAt(start+i*daySeconds)):null);
     return {...r,recordingCharacters:resolveRecordingTargets(settings?.targets,roster),characters:roster.map(c=>({id:c.id,name:c.name,targetKey:c.targetKey}))};
   },
   subscribeEquipment:history.subscribe,
   async equipmentPortrait(target,date){
     if(!targets.includes(target)||!/^\d{4}-\d{2}-\d{2}$/.test(date)||date>=kstDay()||date<'2024-01-18')return;
     return readDay('portrait/'+target+'/'+date,async()=>{
       const row=await account.readTarget(target.split(':').at(-1),'character/basic',AbortSignal.timeout(5000),date);
       return account.portraitUrl(row?.character_image)||undefined;
     });
   },
   async equipmentHistory(target,refresh=false,date){
     if(!targets.includes(target))throw Error('조회 캐릭터를 다시 선택해 주세요.');
     if(date){
       if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||date>=kstDay()||date<'2024-01-18')throw Error('프리셋 조회 날짜를 확인해 주세요.');
       return {book:await readDay('gear/'+target+'/'+date,()=>account.equipmentOnDay(target,date))};
     }
     return history.read(target,refresh);
   },
   async queryEquipment(key){
     try{gear.set(key,await account.readEquipment(key.split(':').at(-1)));}
     catch(e){gear.set(key,{error:e.message});}
     equipmentRevision++;emit();
   },
   growthSkillDays:async(...args)=>(await import('./growth-store.js')).journalSkillDays(...args),
   growthJournal:async(...args)=>(await import('./growth-store.js')).journalComparison(...args),
   importCulvertHistory,culvertEvents:historyEvents,readCulvert,refreshCulvert,lookupPartyMember:home.lookupPartyMember,
   equipment:async key=>gear.get(key)??null,
   command:cmd=>command(cmd)
 };
 async function refresh(){
   const ticket=++seq,today=kstDay();
   const [a,b,split,doc]=await Promise.all([account.snapshot(),viewBoss(),listSplit(query,page),loadLedger().then(()=>account.accessAccountProfile((d,tracked)=>({
     report:report(d),
     ledgers:d.ledgers.filter(l=>l.active),catalogs:d.catalogs,options:d.assetOptions??{},mvp:d.growth?.mvp??{},appointments:d.appointments??[],memos:d.homeMemos??{},operations:d.operationData,reads:d.noticeReads??[],
     ...dailyActivity(d.ledgers,tracked,today)})))]);
   const r=doc.report;
   if(ticket!==seq)return;
   const accounts=r.accounts.map(row=>{
     const l=doc.ledgers.find(l=>l.id===row.id);
     const changes=doc.todayByAccount[l.id],meso=changes?.account_meso,shards=changes?.storage_shards;
     return {...l,name:row.name,apiLink:l.connection?{connectionId:l.connection,accountId:l.account,world:l.world}:null,apiAvailable:!!a.rows.find(c=>c.id===l.connection)?.catalog,
       todayMesoDelta:meso?.delta??null,todayMesoBasis:meso?.basis??'unmeasured',todayReferenceDay:meso?.referenceDay??null,
       todayGapDays:meso?(midnight(today)-midnight(meso.referenceDay))/daySeconds:null,
       todayShardDelta:shards?.delta??null,todayShardBasis:shards?.basis??'unmeasured',todayShardReferenceDay:shards?.referenceDay??null,
       todayInventoryShardDelta:sum(Object.values(changes?.characters??{}).map(c=>c.value.delta)),
       totalMeso:row.meso,totalShards:row.shards,maplePoints:row.points,storageMeso:quantity(l.storageMeso),storageShards:quantity(l.storageShards),walletMeso:quantity(l.observedWallet),inventoryShards:row.shards==null?null:String(BigInt(row.shards)-BigInt(l.storageShards??0)),
       unknownCharacters:0,characters:(l.characters??[]).filter(c=>c.active!==false).map(c=>({...c,apiManaged:!!c.api_character_id,nicknameImages:c.nickname_images??[],walletMeso:quantity(c.wallet_meso),walletShards:quantity(c.wallet_shards),lastSeen:c.last_seen??null,
         todayInventoryShardDelta:changes?.characters[c.id]?.value.delta??null,inventoryShardBasis:changes?.characters[c.id]?.value.basis??null}))};
   });
   const options=doc.options,items=Object.entries(b.catalog.rewards.items).map(([id,item])=>({id,...item}));
   const week=bossPeriods(today).week;
   const selectedTargets=a.targets.map(t=>[t.connection,doc.ledgers.find(l=>l.id===t.ledger)?.account,t.id].join(':'));
   if(selectedTargets.join()!==targets.join()){
     targets=selectedTargets;
     history.setTargets(targets);
     dated.clear();
   }
   base={statusVisible:doc.options.status_visible??{},accountMvp:doc.mvp,appointments:doc.appointments,homeMemos:doc.memos,splitHistory:{...split,query,items,preview},partyCapture:capture,
     appNotices:(doc.operations?.notices??[]).filter(n=>n.start<=today).map(n=>({...n,read:doc.reads.includes(n.id)})),
     nexonApi:{connections:a.rows,warning:'',locked:false,testing:false,ledger:{...b,targetMap:summary.ledger?.targetMap??{},items,today,week,dataFile:'',schemaVersion:1}},
     assets:{accounts,totalMeso:sum(accounts.map(l=>l.totalMeso)),totalShards:sum(accounts.map(l=>l.totalShards)),totalStorageShards:sum(accounts.map(l=>l.storageShards)),totalInventoryShards:sum(accounts.map(l=>l.inventoryShards)),recordDetail:detail,
       todayMesoDelta:sum(accounts.map(l=>l.todayMesoDelta)),todayMeasuredAccounts:accounts.filter(l=>l.todayMesoDelta!=null).length,
       todayShardDelta:sum(accounts.map(l=>l.todayShardDelta)),todayShardMeasuredAccounts:accounts.filter(l=>l.todayShardDelta!=null).length,
       todayInventoryShardDelta:sum(accounts.map(l=>l.todayInventoryShardDelta)),
       records:doc.ledgers.flatMap(l=>l.records??[]),recordCount:r.measurements.length,measurements:r.measurements,excludedMeasurements:r.excluded.map(v=>({...v,account_meso:quantity(v.account_meso),storage_shards:quantity(v.storage_shards)})),
       daily:r.daily,shardDaily:r.shardDaily,dailyActivity:doc.activity,dailyActivityByAccount:doc.accountActivity,graphColors:options.graph_colors??{},pending:[],shardScan:{seen:0,total:null,visible:null,complete:false},
       simpleMode:!!options.simple_mode,simpleAccountId:options.simple_account_id,valuation:{unitPrice:quantity(options.shard_unit_price),feePercent:options.auction_fee_percent??3},status:'waiting',message:'창고를 열면 자동으로 기록합니다.'}};
   shardProfile={ledgers:doc.ledgers,catalogs:doc.catalogs,assetOptions:options};
   liveBalances=previewShards();
   emit();
 }
 function previewShards(){
   if(!base || !shardProfile || !liveReading)return null;
   const found=liveShardOwner(shardProfile,liveReading);
   if(!found)return null;
   const {l,c,api}=found,assets=base.assets;
   const value=String(liveReading.walletShards);
   const wasCounted=c.shards_at && (!l.connection || l.selected.includes(c.api_character_id));
   if(wasCounted && String(c.wallet_shards)===value)return null;
   const owner=assets.accounts.find(a=>a.id===l.id);
   const delta=BigInt(value)-BigInt(wasCounted?c.wallet_shards??0:0);
   const totalShards=String(BigInt(owner.totalShards??0)+delta);
   const inventoryShards=String(BigInt(totalShards)-BigInt(owner.storageShards??0));
   const existing=owner.characters.find(row=>row.id===c.id);
   const updated={...existing,id:c.id,nickname:c.nickname,apiManaged:!!api,walletShards:value};
   const characters=existing?owner.characters.map(row=>row===existing?updated:row):[...owner.characters,updated];
   const accounts=assets.accounts.map(a=>a===owner?{...a,characters,totalShards,inventoryShards}:a);
   return {accounts,totalShards:sum(accounts.map(a=>a.totalShards)),totalInventoryShards:sum(accounts.map(a=>a.inventoryShards))};
 }
 function assetState(){
   const r=frame?.asset;
   const owner=displayedAccount&&base.assets.accounts.find(a=>a.id===displayedAccount||a.name===displayedAccount);
   const hud=displayedName?displayedHud:frame?.unknownHud;
   const live=r && liveReading?.visitId===r.visitId && liveReading?.capturedAt>=r.capturedAt?liveReading:null;
   const bag=live?.walletShards??r?.walletShards;
   const shardIssue=r?.settled && !base.assets.simpleMode && (
     bag==null?'소지 조각 수량을 읽지 못해 마지막 확인값을 표시합니다.':
     !(live?.confirmed || r.confirmed)?'캐릭터를 확인해야 소지 조각이 합계에 반영됩니다.':null);
   const status=!el('asset-enable').checked?'disabled':!r?'waiting':r.error||shardIssue?'error':
     ['판독 중','두 번째 판독 대기','오래된 판독'].includes(r.status)?'settling':'ready';
   const format=v=>v==null?'미확인':BigInt(v).toLocaleString('ko-KR');
   const values=r?.source==='storage'?['창고 메소 '+format(r.bank),'소지 메소 '+format(r.wallet)]:r?['소지 메소 '+format(r.wallet)]:[];
   if(r?.source==='storage')values.unshift('창고 조각 '+format(r.bankShards)+(r.partialBankShards?'개 이상':''));
   if(r)values.unshift('소지 조각 '+format(bag));
   return {...base.assets,...liveBalances,status,message:shardIssue??(r?.error?'가려진 잔액을 확인할 수 없어 이전 기록을 유지합니다.':r?.status??base.assets.message),
     reading:values.length?values.join(' · '):null,
     ocrNickname:'',ocrKey:hud?.key??'',ocrImage:hud?.image??'',ocrAt:r?.capturedAt??null,
     matchedAccountId:owner?.id??null,matchedNickname:displayedName,
     pending:(frame?.pending??[]).filter(p=>p.bank!=null&&p.wallet!=null).map(p=>({id:p.id,nickname:p.name,nickname_image:p.image?'data:image/png;base64,'+p.image:'',
       captured_at:p.at??'',wallet_meso:quantity(p.wallet),storage_meso:quantity(p.bank),wallet_shards:quantity(p.walletShards),storage_shards:quantity(p.bankShards)}))};
 }
 function emit(){
   const pendant=buffs.currentPendant(frame?.pendant);
   if(!base||!change)return;
   const c=alerts.config(),rule=c.rules,opts=readBrowserSettings(),stream=el('feed').srcObject,live=!!stream;
   const bossMode=isBossMode(),recording=live&&!bossMode&&isHunting()&&journal.isRecording?.();
   const journalStatus=!live?'화면 공유 대기':bossMode&&isBossRecording()?'현재 보스일지 기록 중':
     recording?'현재 사냥일지 기록 중':'일지 기록 대기';
   const flags={minimap_detection:c.minimapDetection!==false,location_detection:c.minimapDetection!==false,experience_detection:true,minimap_missing_notification:c.minimapMissing===true,
     hunting_journal:el('hunt-enable').checked,buff_detection:el('buff-enable').checked,...Object.fromEntries(['rune','booster','fountain','janus','hunting_stop'].map(k=>[k+'_detection',rule[k]?.enabled!==false]))};
   const missing=(frame?.buffs?.missing??[]).filter(label=>rule.buffs.required.includes(slots[slotLabels.indexOf(label)]));
   const timer=t=>({...t,...alerts.clock(t)}),mode=RuntimePolicy.mode(),menu=savedMenu();
   const activeIcon=(i,key)=>{
     const icon=frame?.icons?.[i]??heldIcons?.[i];
     return {active:icon?.seconds!=null&&icon.seconds>0,remaining:icon?.seconds??null,options:rule[key],
       mode:icon?.mode??(rule[key].enabled?'waiting':'disabled'),region:icon?.region??null,copies:icon?.copies??0,
       sampledSeconds:icon?.sampledSeconds??null,warningVerified:!!icon?.warning,repeatsRemaining:0};
   };
   const booster=frame?.icons?.[0],link=rule.booster.rune_link&&flags.booster_detection&&flags.rune_detection;
   const runeActive=frame?.rune>=0?!!frame.runeConfirmed:null;
   const boosterState={detected:booster?.seconds!=null,seconds:booster?.seconds??null,low:booster?.seconds>0&&booster.seconds<5,
     scan_mode:booster?.seconds!=null?'tracking':booster?'searching':'waiting_for_key',options:rule.booster,count:booster?.count??0,target:rule.booster.target,repeatsRemaining:0,
     rune_link_active:link,rune_session:link&&!!booster?.runeSession,rune_used_at:booster?.runeUsedAt??null,goal_reached:link&&!!booster?.runeSession&&booster.count>=rule.booster.target};
   const mesoTimer=timer(c.timers.find(t=>t.id===c.meso)),janus=activeIcon(2,'janus'),fountain=activeIcon(1,'fountain');
   const field=frame?.location===2&&!frame.cashShop&&!frame.bossHud;
   alerts.setJournalStatus?.(journalStatus,live,bossMode,recording ? {
     session:alerts.isBannerOpen()?journal.recordingSummary(dayRevision):null,
     rune:flags.rune_detection?{active:runeActive,pending:frame?.rune===1&&!runeActive}:null,
     booster:flags.booster_detection?boosterState:null,
     timers:{meso:c.enabled?mesoTimer:null,janus:flags.janus_detection?janus:null,fountain:flags.fountain_detection?fountain:null},
     required:flags.buff_detection?rule.buffs.required:[],missing,field,
     buffs:field&&flags.buff_detection?frame.buffs:null
   }:null);
   change({targets,order:menu.webOrder,analysisSample:browserSettings.sample,autoFps:opts.fps===null,state:{...base,
     assets:assetState(),
     nexonApi:{...base.nexonApi,gameNotices:summary.gameNotices,sundayEvents:summary.sundayEvents,bossDetails:summary.bossDetails,ledger:{...base.nexonApi.ledger,targetMap:summary.ledger?.targetMap??{}}},
     equipmentChanges:summary.equipmentChanges,equipmentRevision,flags,running:live,huntingRunning:live&&isHunting(),busy:el('toggle').disabled&&mode==='normal',connection:live?'connected':'waiting',resolution:el('size').textContent,detectionPreview:null,
     huntingRevision:dayRevision,detectedCharacter:encounterCharacter()??displayedName,
     manualDetection:manualName&&!encounterCharacter(),
     observationEquipment:displayedEquipment,
     unknownHud:frame?.unknownHud?{...frame.unknownHud,choices:journal.characterChoices()}:null,
     journalStatus,bossMode:isBossMode(),location:isBossMode()?'boss':['unknown','no_minimap_or_other','hunting','town'][frame?.location??0],minimap:region(frame?.region),expBar:region(frame?.rail),
     ...times,runeActive,ocrError:frame?.location===2&&frame.signature==null,idle:{stopped:!!frame?.huntStarted&&frame.idle===3,seconds:frame?.seconds??0,reason:frame?.huntStarted===false?'awaiting_gain':''},
     runtimePolicy:{mode},performance:{analysis_fps:opts.fps??defaultAnalysisFps,show_resources:opts.resources,booster_hotkey:''},
     devTools:!el('dev-panel').hidden,masterVolume:c.master,muted:c.muted,toastEnabled:c.popups,desktopNotifications:{...desktopNoticeState(),windowOpen:alerts.isBannerOpen()},audio:c.bindings,
     sounds:[...builtInSounds,...c.sounds.map(s=>({...s,builtin:false,missing:false}))],
     voicePack:{selected:c.pack,packs:[{id:female,name:'기본음성(여성)',bundled:true},{id:male,name:'기본음성(남성)',bundled:true},...c.packs],events:voiceEvents,warning:'',timerBindings:{fountain:[],janus:[],meso:[]}},
     runeAlert:rule.rune,stopAlertCount:rule.hunting_stop?.repeat_count??0,stopAlertInterval:rule.hunting_stop?.repeat_interval??5,
     fountain,janus,booster:boosterState,
     buffs:{options:rule.buffs,active:frame?.buffs?.items??[],catalog:buffCatalog,slotCount:frame?.buffs?.slots??0,uncertain:frame?.buffs?.uncertain,
       missing,
       pendantStatus:pendant?.status,pendantItems:pendant?.items??[],pendantCharacter:pendant?.character?.name,
       pendantGear:pendant?.locations,scanError:''},
     pendantRefresh:buffs.refreshState(),pendantDetection:el('pendant-enable').checked,mesoEnabled:c.enabled,mesoAutoStart:c.auto,mesoTimer,timers:c.timers.filter(t=>t.id!==c.meso).map(timer)}});
 }
 const command=browserCommands({exportBackup,el,alerts,journal,home,buffs,services,refresh,emit,browserSettings,selectDetectedCharacter:(key,id)=>{
   if(!key || frame?.unknownHud?.key!==key)throw Error('게임 화면의 닉네임이 변경되었습니다.');
   return selectDetectedCharacter(key,id);
 },open:id=>open(id),setSplit:(q,p,image)=>{query=q;page=p;preview=image;},setCapture:c=>{capture=c;},detail:v=>{detail=v;}});
 return services;
}

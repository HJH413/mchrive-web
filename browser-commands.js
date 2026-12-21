import {linkOccurrence} from './calendar-sync.js';
import * as account from './account-store.js';
import {refreshBoss,writeBoss} from './boss-store.js';
import {removeSplit,saveSplit,splitImage} from './split-store.js';
import {assignCharacter,manualHunt} from './journal-store.js';
import {newTimer,numbers,stopDefaults} from './alert-settings.js';
import {downloadBlob} from './diagnostics.js';
const dataUrl=blob=>new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=reject;reader.readAsDataURL(blob);});
const external={openMvpGuide:'https://maplestory.nexon.com/Guide/N23GameInformation/Articles/425',openPartyAnalysis:'https://maplescouter.com/ko/multi-result',openNexonApiKeyGuide:'https://openapi.nexon.com/ko/guide/prepare-in-advance/',openNexonApiNotice:'https://openapi.nexon.com/ko/support/notice/',openDistribution:'https://github.com/HJH413/Mchrive-Releases'};
const panelActions={openDiagnostics:'diagnostic-screen',openErrorLogs:'diagnostic-logs',openOperationsEditor:'ops-panel',openDataFolder:'backup-heading',restoreProfile:'backup-heading',openMvpGuide:'general-settings'};
export function browserCommands({exportBackup,el,alerts,journal,home,buffs,services,refresh,emit,browserSettings,selectDetectedCharacter,open,setSplit,setCapture,detail}){
 const check=(id,v)=>{const n=el(id);if(n.checked!==v){n.checked=v;n.dispatchEvent(new Event('change'));}};
 let attachment,captureToken,historyQuery='',historyPage=1;
 async function api(c){
   const id=c.target?.split(':').at(-1);
   switch(c.operation){
     case 'save':return account.save(c.id||null,c.alias,c.key);
     case 'sync':case 'test':return account.refresh(c.id);
     case 'delete':return account.remove(c.id);
     case 'mainWorld':return account.register(c.id,c.accountId,c.world,undefined,true);
     case 'unlinkWorld':return account.unlink(c.targetId);
     case 'selectAccount':return account.accessAccountProfile(d=>{const a=d.catalogs[c.id];if(!a?.accounts.some(v=>v.id===c.accountId))throw Error('계정을 찾을 수 없습니다.');a.selectedAccountId=c.accountId;},true);
     case 'resetMatches':return account.resetMatches(c.id);
     case 'bossLedgerBootstrap':return;
     case 'recoverPortrait':return account.recoverPortrait(id);
     case 'bossDetails':return Promise.all((c.targets??[]).map(async key=>{
       const target=key.split(':').at(-1),force=c.force===true;
       const [scheduler,portrait]=await Promise.allSettled([refreshBoss(target,force|| (c.schedulerRefresh===true?'active':false),true),c.includePortrait===false?undefined:account.refreshBossPortrait(target,force)]);
       if(scheduler.status==='rejected')throw scheduler.reason;
       if(force && portrait.status==='rejected')throw portrait.reason;
     }));
     case 'bossLedger':return writeBoss(c.payload);
     case 'equipmentTest':return services.queryEquipment(c.target);
     case 'select':return account.focus(id);
     default:return (await services.growth()).send(c);
   }
 }
 async function asset(c){
   const r=await account.assetReport({}),o=r.options;
   switch(c.operation){
     case 'simpleMode':case 'valuation':return account.assetSettings({price:c.price??o.shard_unit_price??'',fee:c.mvp==null?(o.auction_fee_percent??3):c.mvp?3:5,group:c.operation==='simpleMode'?(c.enabled?c.accountId:null):o.simple_mode?o.simple_account_id:null});
     case 'registerNicknameImage':return account.registerNicknameImage(c.accountId,c.nickname,c.image,c.hudKey,c.previousAccount,c.previousName);
     case 'assign':{
       const select=el('asset-pending'),id=c.id??[...select.options].find(o=>o.value.startsWith('current/'))?.value;
       if(!id||!c.nickname||!c.accountId)throw Error('보정할 닉네임과 계정을 선택해 주세요.');
       select.value=id;select.dispatchEvent(new Event('change'));el('asset-account').value=c.accountId;el('asset-name').value=c.nickname;el('asset-confirm').click();return;
     }
     case 'dismiss':return services.dismissAsset(c.id);
     case 'backup':return exportBackup();
     case 'restoreBackup':open('backup-heading');return;
     case 'graphColor':await account.accessAccountProfile(d=>{const opts=d.assetOptions??={};(opts.graph_colors??={})[c.key]=c.color;},true);return;
     case 'exportCsv':return downloadBlob(new Blob([await account.assetCsv({group:c.accountId,start:c.start,end:c.end})],{type:'text/csv;charset=utf-8'}),'메카이브-자산.csv');
     case 'closeMeasurement':return detail(null);
     case 'showMeasurement':{
       const row=[...r.measurements,...r.excluded].find(row=>row.id===c.id);
       if(!row)throw Error('측정 이력을 찾지 못했습니다.');
       const page=c.page===undefined?1:c.page;
       if(!Number.isSafeInteger(page)||page<1)throw Error('페이지를 확인해주세요.');
       const history=r.changes.filter(x=>x.measurement_id===c.id).reverse();
       const changePages=Math.max(1,Math.ceil(history.length/10)),changePage=Math.min(page,changePages);
       const amounts=values=>Object.fromEntries(Object.entries(values).map(([k,v])=>[k,Number.isInteger(v)?String(v):v]));
       const changes=history.slice((changePage-1)*10,changePage*10).map(c=>({...c,before:amounts(c.before),after:amounts(c.after)}));
       return detail({...row,walletMeso:row.wallet_meso==null?null:String(row.wallet_meso),
         storageMeso:row.storage_meso==null?null:String(row.storage_meso),shards:row.storage_shards==null?null:String(row.storage_shards),
         excluded:!!row.deleted_at,changes,changePage,changePages});
     }
     case 'deleteMeasurement':case 'restoreMeasurement':case 'restoreMeasurementChange':case 'correctMeasurement':return account.assetEdit(({deleteMeasurement:'exclude',restoreMeasurement:'include',restoreMeasurementChange:'restore',correctMeasurement:'correct'})[c.operation],c.id,c.operation==='correctMeasurement'?{wallet:c.wallet,bank:c.bank,shards:c.shards??null}:{});
     default:open('ledger-panel');return;
   }
 }
 async function split(c){
   if(c.operation==='save')await saveSplit(c.id,{gross:c.gross,fee:c.fee,mode:c.damage_shares?'damage':c.ratios?'ratio':'equal',damages:c.damage_shares??[],ratios:c.ratios,names:c.names,date:c.date,item:c.item_name,note:c.note},c.capture_token&&c.capture_token===captureToken?attachment:null);
   if(c.operation==='delete')await removeSplit(c.id);
   historyQuery=c.query??historyQuery;historyPage=c.page??historyPage;
   const preview=c.operation==='image'?{id:c.id,image:await dataUrl(await splitImage(c.id))}:null;
   setSplit(historyQuery,historyPage,preview);
 }
 async function paste(){
   const items=await parent.navigator.clipboard.read();let blob;
   for(const i of items){const type=i.types.find(t=>t.startsWith('image/'));if(type){blob=await i.getType(type);break;}}
   if(!blob)throw Error('붙여넣을 이미지가 없습니다.');
   const worker=new Worker('./party-reader.js');
   try{const result=await new Promise((resolve,reject)=>{worker.onmessage=({data})=>data.error?reject(Error(data.error)):resolve(data);worker.onerror=e=>reject(Error(e.message));worker.postMessage(blob);});
     attachment=result.png;captureToken=crypto.randomUUID();setCapture({token:captureToken,rows:result.rows,image:await dataUrl(attachment),busy:false,message:''});
   }finally{worker.terminate();}
 }
 async function sound(c){
   const rule={runeAlertOptions:'rune',boosterOptions:'booster',fountainOptions:'fountain',janusOptions:'janus',buffOptions:'buffs'}[c.action];
   if(rule)return alerts.update(s=>Object.assign(s.rules[rule],c.options));
   if(c.action==='toggleFeature'){
     const flag=c.name.replace(/_detection$/,'');
     if(['rune','booster','fountain','janus'].includes(flag))return alerts.update(s=>{s.rules[flag].enabled=c.value;});
     if(c.name==='minimap_missing_notification')return alerts.update(s=>{s.minimapMissing=c.value;});
     if(c.name==='minimap_detection'){
       if(!c.value&&el('hunt-enable').checked)throw Error('사냥 일지 기록을 먼저 꺼주세요.');
       if(!c.value&&alerts.config().enabled&&alerts.config().auto)throw Error('메소 회수의 사냥터 자동 시작을 먼저 꺼주세요.');
       return alerts.update(s=>{s.minimapDetection=c.value;});
     }
     if(c.name==='hunting_journal'){
       if(c.value&&alerts.config().minimapDetection===false)await alerts.update(s=>{s.minimapDetection=true;});
       return journal.setEnabled(c.value);
     }
     if(flag==='buff')return check('buff-enable',c.value);
     throw Error('지원하지 않는 감지 설정입니다.');
   }
   const t=alerts.config().timers.find(t=>t.id===c.id);
   if(c.action==='timer'&&['start','restart','pause','reset'].includes(c.operation))return alerts.timer(t,c.operation);
   return alerts.update(s=>{
     switch(c.action){
       case 'masterVolume':s.master=c.value;break;
       case 'mute':s.muted=c.value;break;
       case 'setToastEnabled':s.popups=c.value;break;
       case 'volume':s.bindings[c.feature].volume=c.value;break;
       case 'chooseSound':Object.assign(s.bindings[c.feature],{sound:c.id??c.sound,voice_pack_context:s.pack});break;
       case 'mesoEnabled':s.enabled=c.value;break;
       case 'mesoAutoStart':s.auto=c.value;break;
       case 'selectVoicePack':s.pack=c.id;break;
       case 'followVoicePack':for(const [id,b] of Object.entries(s.bindings)){b.sound='voice:'+numbers[id];delete b.voice_pack_context;}break;
       case 'deleteVoicePack':s.packs=s.packs.filter(p=>p.id!==c.id);if(s.pack===c.id)s.pack=null;break;
       case 'renameSound':s.sounds.find(p=>p.id===c.id).name=c.name;break;
       case 'deleteSound':s.sounds=s.sounds.filter(p=>p.id!==c.id);for(const [id,b] of Object.entries(s.bindings))if(b.sound===c.id)b.sound='voice:'+numbers[id];for(const t of s.timers)if(t.options.sound===c.id)t.options.sound='voice:06';break;
       case 'toggleHuntingStop':case 'stopAlertCount':case 'stopAlertInterval':s.rules.hunting_stop??={...stopDefaults};s.rules.hunting_stop[({toggleHuntingStop:'enabled',stopAlertCount:'repeat_count',stopAlertInterval:'repeat_interval'})[c.action]]=c.value??c.count??c.seconds;break;
       case 'buffRequired':{const groups=new Set(s.rules.buffs.required);c.enabled?groups.add(c.group):groups.delete(c.group);s.rules.buffs.required=[...groups];}break;
       case 'timerOptions':Object.assign(s.timers.find(t=>t.id===c.id).options,c.options);break;
       case 'reorderTimers':s.timers.sort((a,b)=>c.order.indexOf(a.id)-c.order.indexOf(b.id));break;
       case 'timer':if(c.operation==='add')s.timers.push(newTimer(c.name,c.duration));else if(c.operation==='delete'||c.operation==='remove')s.timers=s.timers.filter(t=>t.id!==c.id);else if(c.operation==='update')Object.assign(s.timers.find(t=>t.id===c.id),{name:c.name,duration:c.duration});break;
       default:throw Error('이 작업은 웹에서 사용할 수 없습니다.');
     }
   });
 }
 return async function command(c){
   // Web shard attribution already reads the registered character selection on each observation.
   if(c.action==='asset'&&c.operation==='syncShardTargets')return;
   if(c.action==='symbolPlanner'&&c.operation==='events'){el('operations-refresh').click();return;}
   if(external[c.action]){parent.open(external[c.action],'_blank','noopener');return;}
   if(c.action==='openDiagnostics')return services.openDiagnostic();
   if(panelActions[c.action]){open(panelActions[c.action]);return;}
   switch(c.action){
     case 'nexonApi':await api(c);break;
     case 'asset':await asset(c);break;
     case 'googleCalendar':return linkOccurrence(c.event);
     case 'accountMvp':await account.accessAccountProfile(d=>{const g=d.growth??={};(g.mvp??={})[c.connection]={tier:c.tier,target:c.target??g.mvp[c.connection]?.target??''};},true);break;
     case 'openSundayNotice':case 'openGameNotice':case 'appointment':case 'homeMemo':if(!await home.send(c))throw Error(el('home-status').textContent||'요청을 처리하지 못했습니다.');break;
     case 'symbolPlanner':if(c.operation==='refreshEvents'){el('operations-refresh').click();}else await (await services.growth()).send(c);break;
     case 'pastePartyCapture':await paste();break;
     case 'splitHistory':await split(c);break;
     case 'mute':case 'masterVolume':return sound(c);
     case 'toggleHuntingMonitoring':return services.toggleHunting();
     case 'setBossMode':return services.setBossMode(c.value===true);
     case 'desktopNotifications':return browserSettings.setNotifications(c.enabled);
     case 'positionAlertWindow':return alerts.positionBanner();
     case 'selectDetectedCharacter':return selectDetectedCharacter(c.key,c.characterId);
     case 'testToast':alerts.preview(c.event==='timer'?'timer:'+c.id:c.event);return;
     case 'simulateRuntimePolicy':RuntimePolicy.simulate(c.mode);emit();return;
     case 'exportProfile':return exportBackup();
     case 'acknowledgeNotices':await account.accessAccountProfile(d=>{d.noticeReads=[...new Set([...(d.noticeReads??[]),...c.ids])];},true);break;
     case 'manualHunt':
       await manualHunt((await account.huntingRoster()).find(r=>r.id===c.characterId),c.start,c.end,c.remove,c.gaps);
       break;
     case 'assignHuntingCharacter':await assignCharacter(c.records,(await account.huntingRoster()).find(r=>r.id===c.characterId));break;
     case 'setHuntingCharacters':await journal.targets(c.characterIds);break;
     case 'statusVisibility':await account.accessAccountProfile(d=>{(d.assetOptions??={}).status_visible=c.values;},true);break;
     case 'preview':case 'previewTimer':case 'previewVoice':alerts.play(c.feature??Object.keys(numbers).find(k=>numbers[k]===c.number)??'custom',{sound:c.sound,volume:c.value});return;
     case 'stopPreview':alerts.silence();return;
     case 'importSound':case 'importVoicePack':el(c.action==='importSound'?'sound-add':'pack-add').click();return;
     case 'pendantDetection':check('pendant-enable',c.enabled);emit();return;
     case 'refreshPendantEquipment':await buffs.refreshEquipment();break;
     case 'acceptHuntingGear':buffs.acceptHuntingGear(c.id,c.accept===true);emit();return;
     case 'performanceOptions':{const o=c.options;if(o.analysis_fps>=5){el('analysis-fps').value=o.analysis_fps;el('analysis-fps').dispatchEvent(new Event('change'));}if(typeof o.show_resources==='boolean')check('perf-enabled',o.show_resources);break;}
     case 'copyPerformanceSummary':await parent.navigator.clipboard.writeText(el('perf-values').textContent);return;
     default:await sound(c);break;
   }
   await refresh();
 };
}

importScripts('runtime-policy.js','vision.js','hunting-frame.js','map-visit.js','monitoring-worker.js','asset-reader.js','asset-identity.js','asset-monitor.js','character-hud.js');
const visit=new MapVisit();
let timedIcons,huntingFrame,assetFrame;
let bossObserver,bossModuleUrl,nextBossSample=0,bossHudUntil=-Infinity,clockUntil=-Infinity;
let runeCandidate=null;
let huntStartReader,presetReady;
let connection,profile='',module,clientFrame,resultPtr,observations,experienceTracker;
// The detector retains its repository between samples; the SQLite handle belongs to one operation.
const db=Object.fromEntries(['exec','selectObject','selectValue','selectValues','transaction'].map(op=>[op,(...args)=>connection[op](...args)]));
function database(){
  db.exec('CREATE TABLE IF NOT EXISTS last_minimap(id INTEGER PRIMARY KEY CHECK(id=1),seen TEXT,x INTEGER,y INTEGER,w INTEGER,h INTEGER)');
  return db.selectObject('SELECT * FROM last_minimap WHERE id=1')??null;
}
async function detector(){
  timedIcons=await createMonitoring();
  module=await loadVision();
  clientFrame=new ClientFrame(module);
  assetFrame=new ClientFrame(module);
  huntingFrame=new HuntingFrame(module,await self.cv);
  resultPtr=module.browser_alloc(24);
  observations=module.browser_observations();
  experienceTracker=module.browser_experience_tracker();
}
// Chrome can include the Windows title bar. Look for its flat central band
// and lower edge; never assume that every captured frame has a title bar.
function titleBarHeight(pixels,width,height){
  if(width<320 || height<150)return 0;
  const columns=[0.28,0.4,0.52,0.64,0.76].map(f=>Math.floor(width*f));
  const pixel=(x,y)=>4*(y*width+x);
  const start=pixel(columns[0],5);
  const matches=(x,y)=>{
    const i=pixel(x,y);
    return [0,1,2].every(c=>Math.abs(pixels[i+c]-pixels[start+c])<=6);
  };
  if(!columns.every(x=>matches(x,5)))return 0;
  for(let y=6;y<=72;y++){
    if(columns.filter(x=>matches(x,y)).length<4)return y>=18?y:0;
  }
  return 0;
}
// Chrome's window share may include a one-pixel DWM frame. Chroma can
// bleed into it during capture, so compare luma across all four edges.
function clientBounds(pixels,width,height){
  let top=titleBarHeight(pixels,width,height);
  if(!top)return [0,0,width,height];
  const luma=(x,y)=>{
    const i=(y*width+x)*4;
    return (77*pixels[i]+150*pixels[i+1]+29*pixels[i+2])/256;
  };
  const border=luma(0,Math.floor(height/2));
  const samples=[.12,.23,.37,.48,.63,.77,.88];
  const framed=samples.every(f=>{
    const x=Math.floor(width*f),y=top+Math.floor((height-top)*f);
    return [luma(0,y),luma(width-1,y),luma(x,0),luma(x,height-1)].every(v=>Math.abs(v-border)<=5);
  });
  if(!framed)return [0,top,width,height-top];
  // Chroma can bleed into multiple title-bar rows. Locate the actual luma edge.
  const titleRow=y=>samples.filter(f=>{
    const x=Math.floor(width*f);
    return Math.abs(luma(x,y)-luma(x,5))<=6;
  }).length>=samples.length-1;
  const edgeLimit=Math.min(height-1,top+4);
  while(top<edgeLimit && titleRow(top))top++;
  return [1,top,width-2,height-top-1];
}
function findMinimap(framePtr,bounds){
  const [left,top,w,h]=bounds;
  let found=module.browser_find_minimap(framePtr,w,h,resultPtr);
  if(found===0&&huntingFrame.scale!==1)
    found=module.browser_find_minimap(huntingFrame.minimapFrame(),w,h,resultPtr);
  if(found<0)throw Error('미니맵 판독 실패');
  if(!found)return null;
  const region=Array.from(new Int32Array(module.memory.buffer,resultPtr,4));
  region[0]+=left;region[1]+=top;
  return region;
}
// A static menu needs only the desktop one-second retry. A changed scene can
// request an earlier search so the first frame back in the field is usable.
function missingSceneStamp(pixels,width,height){
  let stamp=0;
  for(let y=12;y<height;y+=24){
    for(let x=12;x<width;x+=24){
      const i=(y*width+x)*4;
      stamp=(Math.imul(stamp,31)+((pixels[i]+2*pixels[i+1]+pixels[i+2])>>4))|0;
    }
  }
  return stamp;
}
let expLayout,lastHuntRevision,vision,previous,geometry,missingScene,nextSearch=0,earlySearch=0,assets,characterHud;
async function assetMonitor(){
  const reader=await new AssetReader(module).init();
  return new AssetMonitor(reader,characterHud.identities);
}
let lastSaveKey,assetChoices,queue=Promise.resolve();
async function withCaptureDb(fn){
  const {withDatabase}=await import('./web-database.js');
  return withDatabase(profile,async current=>{
    connection=current;
    try{return await fn();}finally{connection=null;}
  });
}
self.onmessage=({data})=>{
  queue=queue.then(async()=>{
    if(data.kind==='open'){profile=data.profile??'';lastSaveKey=null;}
    else if(data.kind!=='backupSnapshot'){
      await RuntimePolicy.ready();RuntimePolicy.requireScreen();vision??=detector();await vision;
    }
    if(data.kind==='scan')await processFrame(data);
    else await withCaptureDb(()=>processFrame(data));
  }).catch(e=>self.postMessage({kind:'error',message:String(e?.message??e)}));
};
async function processFrame(data){
    if(data.kind==='open'){
      const last=database();
      const has=db.selectValue("SELECT 1 FROM sqlite_master WHERE type='table' AND name='capture_identity'");
      const chars=has?JSON.parse(db.selectValue('SELECT document FROM capture_identity WHERE id=1')||'{}').characters??[]:[];
      self.postMessage({kind:'ready',last,characters:chars.map(({account,name,visuals})=>({account,name,visuals}))});return;
    }
    if(data.kind==='backupSnapshot'){
      try{const {captureSnapshot}=await import('./capture-snapshot.js');data.port.postMessage({capture:captureSnapshot(db)});}
      catch{data.port.postMessage({error:'감지 기록을 읽을 수 없습니다.'});}
      finally{data.port.close();}
      return;
    }
    if(data.kind==='dismissAsset'){
      try{
        if(!assets)throw Error('자산 감지 기록을 열 수 없습니다.');
        assets.identities.dismiss(data.id,assets.current);
        assetChoices=assets.choices();
        data.port.postMessage({pending:assetChoices});
      }catch(error){data.port.postMessage({error:error.message});}
      finally{data.port.close();}
      return;
    }
    if(data.kind==='confirmAsset'){
      try{
        const monitor=await assets;
        if(!monitor)throw Error('자산 감지를 먼저 시작하세요.');
        const live=monitor.confirmable(),pending=monitor.identities.load().pending;
        const reading=data.id==='current/'+live?.identity?.key?live:pending.find(p=>p.id===data.id)?.reading;
        const label=monitor.identities.confirm(data.id,data.account,data.name,monitor.confirmable());
        characterHud.invalidate();
        assetChoices=monitor.choices();
        self.postMessage({kind:'assetConfirmation',label,reading,confirmed:{account:data.account.trim(),name:data.name.trim()},pending:monitor.identities.pending(),
          characters:monitor.identities.load().characters.map(({account,name,visuals})=>({account,name,visuals}))});
      }catch(error){self.postMessage({kind:'assetConfirmation',label:error.message});}
      return;
    }
    if(data.buffer.byteLength!==data.width*data.height*4)throw Error('프레임 크기 오류');
    const original=new Uint8Array(data.buffer);
    const now=data.sampleTime??performance.now()/1000;
    const interrupted=data.captureInterrupted??data.discontinuity;
    let sourceBounds=clientBounds(original,data.width,data.height);
    let bossReading;
    if(data.discontinuity || interrupted)bossHudUntil=clockUntil=-Infinity;
    if((data.bossMode || data.autoDetect) && (now>=nextBossSample || interrupted)){
      const moduleUrl=data.bossDevModule??'./boss-observer.js';
      if(moduleUrl!==bossModuleUrl){
        const url=new URL(moduleUrl,self.location.href);
        if(url.origin!==self.location.origin || !url.pathname.endsWith('/boss-observer.js'))throw Error('보스 판독 모듈 경로 오류');
        bossObserver=(await import(url.href)).observeBoss;
        bossModuleUrl=moduleUrl;
      }
      bossReading=bossObserver(original,data.width,data.height,sourceBounds,data.trackingBoss);
      if(bossReading.name||bossReading.practice||bossReading.death)bossHudUntil=now+2;
      if(bossReading.clock)clockUntil=now+2;
      nextBossSample=now+.4;
    }
    let {pixels,width,height,bounds}=huntingFrame.prepare(original,data.width,data.height,sourceBounds,now,interrupted);
    let framePtr=clientFrame.prepare(pixels,width,bounds);
    let [offset,top,w,h]=bounds;
    const shapeKey=()=>sourceBounds.join('/')+'/'+huntingFrame.scale;
    const hunting=data.hunting!==false;
    const locate=data.minimapDetection!==false && (hunting || (data.autoDetect && data.bossMode));
    const huntChanged=data.huntRevision!==lastHuntRevision;
    lastHuntRevision=data.huntRevision;
    if(huntChanged){
      nextSearch=0;
      if(timedIcons){timedIcons.clear();timedIcons.buffs.reset();timedIcons.timers=[0,1,2].map(createIconTimer);}
    }
    const sameGeometry=geometry===shapeKey()&&!interrupted;
    let region=null;
    if(locate&&sameGeometry&&previous){
      const [x,y,rw,rh]=previous;
      if(module.browser_validate(framePtr,w,h,x-offset,y-top,rw,rh)===1)region=previous;
    }
    // Keep a search hint even when covered. Only a validated region can
    // feed location, rune, journal or alarm decisions.
    const retryMissing=locate&&!region&&sameGeometry&&now<nextSearch;
    const stamp=retryMissing&&now>=earlySearch?missingSceneStamp(pixels,width,height):null;
    if(locate&&!region&&(!retryMissing || (stamp!==null && stamp!==missingScene))){
      const found=findMinimap(framePtr,bounds);
      if(found)region=found;
      else if(top&&!offset){
        // An unframed flat band can also be part of the game itself.
        const full=[0,0,width,height];framePtr=clientFrame.prepare(pixels,width,full);
        region=findMinimap(framePtr,full);
        if(region){bounds=full;sourceBounds=full;[offset,top,w,h]=bounds;}
        else framePtr=clientFrame.prepare(pixels,width,bounds);
      }
      if(!region){
        missingScene=stamp??missingSceneStamp(pixels,width,height);
        earlySearch=retryMissing?now+.25:now;
        nextSearch=now+1;
      }
    }
    if(region){previous=region;nextSearch=0;missingScene=null;}
    else if(!sameGeometry)previous=null;
    const shape=shapeKey();
    const geometryChanged=geometry!==shape;
    // Resizing changes screen coordinates, not the normalized map landmarks.
    const resetVisit=interrupted||!locate;
    let mapChanged=resetVisit && !!visit.current;
    if(resetVisit)visit.reset();
    if(geometryChanged||interrupted||huntChanged){
      const layout=sourceBounds.slice(2).join('/')+'/'+huntingFrame.scale;
      module.browser_reset_tracking(observations,experienceTracker,layout!==expLayout);
      expLayout=layout;
      runeCandidate=null;
    }
    geometry=shape;
    const checkStop=hunting&&data.buffs?.stopEnabled===true;
    // Field boosters share the boss countdown artwork. A clock alone can
    // suppress missing-map warnings, but must not mask a valid hunting HUD.
    const bossHud=now<bossHudUntil || (now<clockUntil && (!region || !!data.bossMode || !!data.trackingBoss));
    const watchPreset=hunting && data.buffs?.checkPreset===true;
    const checkShop=checkStop || (locate&&hunting&&data.buffs?.warnMissingMap&&!region&&!bossHud) ||
      watchPreset || (hunting && (data.buffs?.autoMeso===true || data.journal));
    if(checkShop)huntStartReader??=await import("./hunt-start.js");
    const cashShop=!!checkShop&&huntStartReader.cashShopFooter(original,data.width,data.height);
    let location=0,rune=-1,runeConfirmed=false,idle=0,seconds=0,signature=null,left,row,railWidth,railHeight;
    if(locate){
      let detectedRune,strongRune,runeX,runeY,observedIdle;
      const [x,y,rw,rh]=region??[0,0,0,0];
      const crop=rw>8&&rh>8?framePtr+3*((y-top+4)*w+x-offset+4):0;
      if(module.browser_markers(observations,crop,w*3,Math.max(0,rw-8),Math.max(0,rh-8),resultPtr)<0)
        throw Error('룬·장소 판독 실패');
      [location,detectedRune,strongRune,runeX,runeY]=new Int32Array(module.memory.buffer,resultPtr,5);
      const priorLocation=visit.location;
      if(visit.observe(region,location,pixels,width,bounds)){
        mapChanged=true;
        runeCandidate=null;
        // A confirmed town/field switch already has three fresh votes and
        // town mode clears EXP activity. Don't make it vote twice.
        if(!priorLocation || location<2 || priorLocation===location)
          module.browser_reset_tracking(observations,experienceTracker,false);
      }
      if(visit.pending)location=0;
      rune=data.buffs?.runeEnabled===false?-1:detectedRune;
      if(location!==2 || !strongRune || data.buffs?.runeEnabled===false){
        runeCandidate=null;
      }else{
        // Compare in frame coordinates so a moving minimap crop does not merge different glyphs.
        const x=runeX+region[0],y=runeY+region[1];
        if(!runeCandidate || now<runeCandidate.last || now-runeCandidate.last>.75 ||
          Math.abs(x-runeCandidate.x)>3 || Math.abs(y-runeCandidate.y)>3)
          runeCandidate={x,y,since:now};
        runeCandidate.last=now;
        runeConfirmed=rune===1 && now-runeCandidate.since>=.4;
      }
      const trackExperience=hunting&&!bossHud&&!cashShop&&(data.buffs?.stopEnabled!==false||!!data.journal);
      const expMode=!trackExperience||location===3?0:location===2?1:2;
      if(module.browser_experience(experienceTracker,framePtr,w,h,expMode,now,resultPtr)<0)
        throw Error('경험치 판독 실패');
      [left,row,railWidth,railHeight,observedIdle,seconds]=new Int32Array(module.memory.buffer,resultPtr,6);
      idle=data.buffs?.stopEnabled===false?0:observedIdle;
      signature=module.browser_journal_signature(experienceTracker,resultPtr)
        ?new BigUint64Array(module.memory.buffer,resultPtr,1)[0].toString():null;
    }
    const checkMissing=locate&&hunting&&data.buffs?.warnMissingMap&&!region&&location!==3&&!bossHud;
    const checkStart=checkStop&&!bossHud&&data.buffs?.needExperience!==false&&location===2;
    const rail=railHeight?[left+offset,row+top,railWidth,railHeight]:null;
    const experience=(checkStart||checkMissing)&&!cashShop?
      huntStartReader.readExperience(pixels,width,height,rail):null;
    if(mapChanged)characterHud?.resetVisit();
    const trackingReset=geometryChanged||interrupted||mapChanged;
    let journal,asset=null,pending,pendantCharacter;
    const roster=data.roster??data.journal?.roster;
    const seen=new Date(data.wallTime==null?Date.now():data.wallTime*1000).toISOString();
    // The UI displays the last sighting to the second. Persist once per displayed
    // second or changed rectangle, without holding an OPFS lock between scans.
    const sourceRect=r=>huntingFrame.sourceRect(r,sourceBounds);
    const sourceRegion=sourceRect(region);
    const saveKey=region?[seen.slice(0,19),...sourceRegion].join('/'):null;
    const saveRegion=region&&saveKey!==lastSaveKey;
    const scanAssets=data.assets&&(!assets||assets.shouldScan(original,data.width,sourceBounds,now,trackingReset));
    const assetCapturedAt=seen.replace('Z','000+00:00');
    let sharedCharacter,storageQuantity=null;
    const inMap=!!visit.current && !!(region||characterHud?.automatic) && !visit.pending && !bossHud && !cashShop;
    const readCharacter=(asset=false)=>sharedCharacter??=characterHud.read(framePtr,w,h,asset,
      mapChanged?null:data.characterChoice,{inMap,scale:huntingFrame.scale});
    if(watchPreset)presetReady??=huntStartReader.presetEntryDelay();
    const stableField=presetReady?.(now,watchPreset && location===2 && !!region && !bossHud && !cashShop,
      huntChanged || trackingReset || data.discontinuity);
    const checkPreset=stableField &&
      (data.buffs.binding || (roster??characterHud?.roster)?.some(c=>c.pendantTarget));
    const needIdentity=bossReading?.name||data.journal||data.buffs?.pendantEnabled||checkPreset||data.assets;
    if(saveRegion||roster||(needIdentity&&!characterHud)||scanAssets){
      await withCaptureDb(async()=>{
        if(roster||needIdentity)characterHud??=new CharacterHud(module,db,await self.cv);
        if(roster)await characterHud.setRoster(roster);
        if(saveRegion){
          db.exec({sql:'INSERT OR REPLACE INTO last_minimap VALUES(1,?,?,?,?,?)',bind:[seen,...sourceRegion]});
          lastSaveKey=saveKey;
        }
        if(scanAssets){
          assets??=await assetMonitor();
          const rawPtr=huntingFrame.scale===1?framePtr:assetFrame.prepare(original,data.width,sourceBounds);
          asset=assets.update(rawPtr,sourceBounds[2],sourceBounds[3],now,trackingReset,readCharacter,count=>{storageQuantity=count;},assetCapturedAt);
          assetChoices=assets.choices();
        }
      });
    }
    if(data.assets){
      if(!scanAssets)asset=assets.current;
      pending=assetChoices;
    }else if(assets&&(assets.next||assets.source)){assets.clear();assetChoices=undefined;}
    if(needIdentity)readCharacter(storageQuantity!=null);
    const live=await sharedCharacter;
    const observation=(inMap && needIdentity ? characterHud.automatic : null)??live;
    const character=observation?.result;
    const owner=character?.identity
      ?characterHud.identities.candidates.find(c=>c.id===character.identity.id):null;
    const shardReading=storageQuantity!=null && owner && live?.result.identity?.id===owner.id && live.evidence.raw!=='모두에게'?{
      source:'storage',walletShards:storageQuantity,confirmed:{account:owner.ledger??owner.account,name:owner.name},
      identity:live.evidence,sharedIdentity:true,visitId:assets.visitId,capturedAt:assetCapturedAt
    }:null;
    if(shardReading && data.streamShards)self.postMessage({kind:'storageShards',reading:shardReading});
    const detectedHud=owner?{manual:!!observation.evidence.manualCharacterId,account:owner.ledger??owner.account,key:character.key,
      image:observation.evidence.image?'data:image/png;base64,'+observation.evidence.image:null}:null;
    const unknownHud=character?.image && observation.evidence.raw!=='모두에게'?{key:character.choiceKey??character.key,image:character.image}:null;
    if(data.journal&&signature!==null)journal={signature,...character};
    const icons=hunting&&timedIcons?timedIcons.update(location,rune<0?-1:Number(runeConfirmed),region,trackingReset,now,width,height,bounds,pixels.buffer,data.buffs):null;
    const buffs=data.buffs?.enabled&&timedIcons?timedIcons.buffs.state(now,location===2):null;
    // Identify the exact name image that the pendant reader sampled. The HUD
    // backdrop can change between video frames even while the name stays put.
    const sampledHud=timedIcons?.lastHud;
    const hud=location===2&&data.buffs?.pendantEnabled&&sampledHud?.key===character?.key?character:null;
    if(hud?.identity)pendantCharacter={hud:hud.key,name:hud.identity.name,target:hud.pendantTarget??null,reason:hud.pendantReason};
    const binding=data.buffs?.binding,tracker=timedIcons?.pendant;
    const presetHud=checkPreset&&character?{key:character.key,target:character.pendantTarget??null}:null;
    const bound=binding && binding.hud===hud?.key && (!binding.automatic||binding.target==='local/'+pendantCharacter?.target);
    const matched=bound&&tracker?.target===binding.target;
    const pendant=data.buffs?.pendantEnabled&&tracker?{hud:sampledHud&&binding?{key:sampledHud.key,region:sampledHud.region}:sampledHud,character:pendantCharacter,
      iconPresent:tracker.iconPresent,scopeVersion:data.buffs.scopeVersion,
      status:matched?tracker.status:pendantCharacter&&!pendantCharacter.target?'캐릭터 확인 · '+(pendantCharacter.reason??'계정 연결 필요'):
        bound||pendantCharacter?.target?'장착 장비 조회 중':'캐릭터 미확인',
      items:matched?tracker.items:[],locations:matched?tracker.locations:null}:null;
    if(buffs?.boxes)buffs.boxes=buffs.boxes.map(sourceRect);
    if(pendant?.hud){
      const hud=pendant.hud;
      pendant.hud={...hud,region:sourceRect(hud.region),previewSize:hud.preview?hud.region.slice(2):null};
    }
    const sourceIcons=icons?.map(state=>state?{...state,region:sourceRect(state.region)}:state)??null;
    self.postMessage({kind:'frame',mapChanged,cashShop,experience,bossReading,bossHud,shardReading,detectedHud,detectedCharacter:character?.identity?.name??null,unknownHud,choiceApplied:data.characterChoice?!!observation?.applied:undefined,journal,signature,discontinuity:data.discontinuity,sampleTime:now,wallTime:data.wallTime,journalRevision:data.journal?.revision,asset,pending,region:sourceRegion,width:data.width,height:data.height,location,rune,runeConfirmed,rail:sourceRect(rail),idle,seconds,icons:sourceIcons,fountainRead:timedIcons?.fountainRead,buffs,pendant,presetHud,search:sourceBounds});
}

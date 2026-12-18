import {captureSnapshot} from './capture-snapshot.js';
import {unpackFull} from './full-backup.js';
import {withDatabase,sqliteRuntime} from './web-database.js';
import {ensureRecords,recordOperation} from './record-tables.js';
import {validAppointment} from './appointments.js';
import {menuPreferences,defaultOrder,screenZoom} from './menu-format.js';
import {checkedMemo} from './home-data.js';
import {validEquipmentBook} from './equipment-history.js';
import {isGrowthPreference,validLiberation} from './growth-format.js';
import {validateBackup as validateNotifications} from './alert-settings.js';
import initSqlite from './sqlite/index.mjs';
import {tables as bossTables,validateBoss} from './boss-ledger.js';
import {validateSplit,encodeBytes} from './split-format.js';
import {exactJson,limit,readWebArchive} from './backup-format.js';

const enc=new TextEncoder(),dec=new TextDecoder('utf-8',{fatal:true});
let runtime,sqlite;
async function native(){
  if(!runtime)runtime=(await WebAssembly.instantiateStreaming(fetch('./accounts.wasm'),{browser:{
    random_bytes(p,n){crypto.getRandomValues(new Uint8Array(runtime.memory.buffer,p,n));}
  }})).instance.exports;
  return runtime;
}
function input(bytes){const p=runtime.input(bytes.length);new Uint8Array(runtime.memory.buffer,p,bytes.length).set(bytes);}
function output(n){
  const data=new Uint8Array(runtime.memory.buffer,runtime.output(),Math.abs(n));
  if(n<0)throw Error(dec.decode(data));return data;
}
function documentValue(name,text){
  input(enc.encode(JSON.stringify({operation:'restore_document',data:{name,text}})));
  const reply=JSON.parse(dec.decode(output(runtime.run())));
  if(reply.error)throw Error(reply.error);
  return exactJson(reply.value);
}
async function databaseDocuments(bytes,standalone=false){
  sqlite??=await initSqlite();
  sqlite.capi.sqlite3_js_posix_create_file('/mchrive_temp.sqlite3',bytes);
  const db=new sqlite.oo1.DB('/mchrive_temp.sqlite3','r'),docs=Object.create(null);
  try{
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON');
    if(db.selectValue('PRAGMA integrity_check')!=='ok' || db.selectArray('PRAGMA foreign_key_check'))throw Error('백업 DB 무결성 검사 실패');
    if(db.selectValue('PRAGMA user_version')>1)throw Error('더 최신 버전의 DB입니다.');
    const tables=db.selectValues("SELECT name FROM sqlite_master WHERE type='table'");
    const bossDb=['runs','characters','prices'].every(t=>tables.includes(t));
    const journalColumns=standalone&&tables.includes('hunting_sessions')?db.selectObjects('PRAGMA table_info(hunting_sessions)').map(info=>info.name):[];
    const journalOnly=['id','character_id','nickname','start','end'].every(col=>journalColumns.includes(col));
    if(!bossDb&&!journalOnly&&!(standalone&&tables.includes('app_documents')&&db.selectValue("SELECT 1 FROM app_documents WHERE name='assets.json'")))throw Error('Mchrive DB가 아닙니다.');
    if(tables.includes('app_documents'))for(const [name,text] of db.selectArrays('SELECT name,document FROM app_documents')){
      docs[name]=documentValue(name,text);
    }
    docs.homeMemos={};
    if(tables.includes('home_memos'))for(const [day,memo] of db.selectArrays('SELECT day,memo FROM home_memos')){
      if(typeof memo!=='string')throw Error('날짜 메모 형식 오류');
      docs.homeMemos[day]=checkedMemo(day,memo);
    }
    docs.growth={history:{},symbols:{},observed:{},scenarios:{}};
    if(tables.includes('symbol_snapshots'))for(const [key,raw] of db.selectArrays('SELECT target,payload FROM symbol_snapshots')){
      const snap=exactJson(raw);delete snap.ocid;
      if(key.includes(':'))docs.growth.symbols[key]=snap;
    }
    if(tables.includes('symbol_scenarios'))for(const [id,target,name,raw,at] of db.selectArrays('SELECT id,target,name,payload,updated_at FROM symbol_scenarios ORDER BY updated_at DESC')){
      const scenario=exactJson(raw);if(scenario.snapshot)delete scenario.snapshot.ocid;
      if(target.includes(':'))(docs.growth.scenarios[target]??=[]).push({...scenario,id,name,at});
    }
    if(tables.includes('symbol_event_observations'))for(const [scope,event,category,first_seen,bonus] of db.selectArrays('SELECT scope,event,category,first_seen,bonus FROM symbol_event_observations')){
      docs.growth.observed[JSON.stringify([scope,event,category])]={first_seen,bonus};
    }
    if(docs.symbol_events?.document)docs.growth.events=docs.symbol_events.document;
    if(tables.includes('character_growth'))for(const row of db.selectArrays('SELECT target,day,level,exp,percent FROM character_growth')){
      documentValue('character_growth_observation',JSON.stringify(row));
      const [target,day,level,exp,percent]=row;
      (docs.growth.history[target]??={})[day]={day,level,exp,percent};
    }
    if(tables.includes('hunting_sessions')){
      const cols=new Set(db.selectObjects('PRAGMA table_info(hunting_sessions)').map(c=>c.name));
      const opt=(key,fallback)=>cols.has(key)?key:fallback;
      const sql='SELECT id,character_id AS cid,nickname AS name,start,end,'+
        [opt('outing','NULL')+' AS outing',opt('blocks_join','0')+' AS blocked',opt('end_reason','NULL')+' AS reason',
          opt('nickname_image','NULL')+' AS image'].join(',')+' FROM hunting_sessions ORDER BY id';
      docs.hunts=db.selectObjects(sql).map(row=>({...row,key:'desktop/'+row.id,blocked:!!row.blocked}));
    }
    const split={rows:[],files:{}};
    if(tables.includes('split_capture'))for(const [id,png] of db.selectArrays('SELECT id,png FROM split_capture')){
      split.files[id]=encodeBytes(png);
    }
    if(tables.includes('split_history'))for(const [id,created_at,raw] of db.selectArrays('SELECT id,at,payload FROM split_history ORDER BY at DESC,rowid DESC')){
      split.rows.push({...exactJson(raw),id,created_at,has_image:Object.hasOwn(split.files,id)});
    }
    validateSplit(split);docs.split=split;
    docs.bosses=Object.fromEntries(bossTables.map(t=>[t,standalone&&!tables.includes(t)?[]:db.selectValues('SELECT doc FROM '+t+' ORDER BY rowid').map(raw=>exactJson(raw))]));
    for(const c of docs.bosses.characters)delete c.ocid;
    validateBoss(docs.bosses);
    return docs;
  }finally{db.close();}
}
function ledgerState(docs,ui){
  const rows=docs['openapi-connections.json']?.connections??[],catalogs=docs['openapi-catalog.json']?.connections??{};
  const assets=docs['assets.json']??{},ledgers=[];
  const targets=JSON.parse(ui['maple-watch:boss-targets:v1']||'[]');
  for(const a of assets.accounts??[]){
    const link=a.api_link,connection=link?.connectionId??null,account=link?.accountId??null,world=link?.world??a.world??'';
    const registry=catalogs[connection]?.accounts.find(g=>g.id===account)?.worlds.find(w=>w.name===world);
    const chars=(assets.characters??[]).filter(c=>c.account_id===a.id);
    const balances=Object.create(null);
    for(const c of chars){
      const id=c.api_character_id??c.id;
      balances[id]={wallet:c.wallet_meso,walletShards:c.shards_at?c.wallet_shards:null};
    }
    ledgers.push({id:a.id,name:a.name,connection,account,world,active:a.active!==false,
      selected:(registry?.characters??[]).filter(c=>Array.isArray(targets) && targets.includes([connection,account,c.id].join(':'))).map(c=>c.id),
      balances,storageMeso:a.storage_meso,lastSeen:a.last_seen,observedWallet:a.observed_wallet,walletAt:a.wallet_at,pointsScope:a.points_scope,sharedMeso:a.shared_meso,storageShards:a.storage_shards,characters:chars,
      records:(assets.records??[]).filter(r=>r.account_id===a.id),measurements:(assets.measurements??[]).filter(r=>r.account_id===a.id),
      corrections:(assets.measurement_changes??[]).filter(r=>r.account_id===a.id),
      shardRecords:(assets.inventory_shard_records??[]).filter(r=>r.account_id===a.id)});
  }
  return {rows,catalogs,ledgers,focus:null,assetOptions:assets.settings??{},assetPoints:assets.points_records??[]};
}
async function desktopArchive(file){
  await native();
  const raw=await file.slice(0,16).text()==='SQLite format 3\0',settings=Object.create(null),sounds=[];
  let names=[],sourceDb;
  if(raw)sourceDb=file;
  else{
    input(new Uint8Array(await file.arrayBuffer()));
    names=JSON.parse(dec.decode(output(runtime.backup_open())));
  }
  for(const [i,name] of names.entries()){
    const bytes=output(runtime.backup_read(i)).slice();
    if(name==='mchrive.sqlite3')sourceDb=new Blob([bytes]);
    else if(name!=='manifest.json' && name.endsWith('.json') && !name.includes('/'))settings[name]=exactJson(dec.decode(bytes));
    else if(name.includes('/'))sounds.push({name,blob:new Blob([bytes])});
  }
  if(!sourceDb)throw Error('백업 DB가 없습니다.');
  const docs=await databaseDocuments(new Uint8Array(await sourceDb.arrayBuffer()),raw);
  const normalize=value=>{
    if(typeof value==='string'){
      const path=value.replaceAll('\\','/');
      return /^\/?__MCHRIVE_PROFILE__\//.test(path)?path.replace(/^\/?__MCHRIVE_PROFILE__\//,''):value;
    }
    if(Array.isArray(value))return value.map(normalize);
    if(plain(value))return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,normalize(v)]));
    return value;
  };
  for(const k of Object.keys(settings))settings[k]=normalize(settings[k]);
  const ui=settings['ui-state.json']??{};
  if(!plain(ui) || Object.entries(ui).some(([k,v])=>!(/^(maple-watch|mchrive):/.test(k)) || typeof v!=='string'))throw Error('UI 설정 오류');
  const config=settings['settings.json'],prefs={};
  if(typeof config?.features?.buff_detection==='boolean')prefs['buff-detection']=String(config.features.buff_detection);
  if(typeof config?.pendant_detection==='boolean')prefs['pendant-detection']=String(config.pendant_detection);
  const groups=docs['openapi-catalog.json']?.connections??{};
  for(const [id,group] of Object.entries(groups)){
    const row=docs['openapi-connections.json']?.connections.find(r=>r.id===id);
    if(!row){delete groups[id];continue;}
    const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(row.key))),b=>b.toString(16).padStart(2,'0')).join('');
    if(group.keyTag!==hash)delete groups[id];
  }
  const state=ledgerState(docs,ui);
  state.menu=menuPreferences(ui);
  state.homeMemos=docs.homeMemos;
  state.growth=docs.growth;
  state.growth.mvp=config?.account_mvp??{};
  state.growthUi=Object.fromEntries(Object.entries(ui).filter(([k])=>isGrowthPreference(k)));
  state.bosses=docs.bosses;state.split=docs.split;
  state.journal={rows:docs.hunts??[],settings:{enabled:config?.features?.hunting_journal===true,
    targets:Array.isArray(config?.hunting_character_ids)?config.hunting_character_ids.filter(v=>typeof v==='string'):null}};
  validateState(state,prefs);
  return {state,prefs,capture:{last:null,identity:null},sourceDb,keepNative:true,
    resources:{original:file,originalConnections:state.rows.map(r=>r.id),settings,sounds}};
}

// Keep other desktop resources intact. Only edit a private, in-memory copy.
async function exportDesktop(file,connections){
  await native();
  const raw=await file.slice(0,16).text()==='SQLite format 3\0';
  let bytes=new Uint8Array(await file.arrayBuffer());
  if(!raw){
    input(bytes);
    const names=JSON.parse(dec.decode(output(runtime.backup_open())));
    const i=names.indexOf('mchrive.sqlite3');
    if(i<0)throw Error('백업 DB가 없습니다.');
    bytes=output(runtime.backup_read(i)).slice();
  }
  sqlite??=await initSqlite();
  sqlite.capi.sqlite3_js_posix_create_file('/export-copy.sqlite3',bytes);
  const db=new sqlite.oo1.DB('/export-copy.sqlite3','w');
  try{
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA secure_delete=ON');
    if(!db.selectValue("SELECT 1 FROM sqlite_master WHERE type='table' AND name='app_documents'"))return file;
    const get=name=>{
      const json=db.selectValue('SELECT document FROM app_documents WHERE name=?',[name]);
      return json&&JSON.parse(json,(k,v,c)=>typeof v==='number'&&!Number.isSafeInteger(v)?JSON.rawJSON(c.source):v);
    };
    const put=(name,obj)=>db.exec({sql:'UPDATE app_documents SET document=? WHERE name=?',bind:[JSON.stringify(obj),name]});
    const keys=get('openapi-connections.json');
    const removed=new Set(keys?.connections.filter(r=>!connections.includes(r.id)).map(r=>r.id));
    if(!removed.size)return file;
    db.transaction(()=>{
      keys.connections=keys.connections.filter(r=>!removed.has(r.id));put('openapi-connections.json',keys);
      const catalog=get('openapi-catalog.json');
      if(catalog){for(const id of removed)delete catalog.connections[id];put('openapi-catalog.json',catalog);}
      const assets=get('assets.json');
      if(assets){
        const gone=new Set(assets.accounts.filter(a=>removed.has(a.api_link?.connectionId)).map(a=>a.id));
        assets.accounts=assets.accounts.filter(a=>!gone.has(a.id));
        for(const field of ['characters','records','measurements','measurement_changes','inventory_shard_records','points_records','pending','points_pending']){
          if(assets[field])assets[field]=assets[field].filter(r=>!gone.has(r.account_id));
        }
        if(gone.has(assets.settings.simple_account_id))Object.assign(assets.settings,{simple_mode:false,simple_account_id:null});
        if(assets.settings.graph_colors)for(const id of gone)delete assets.settings.graph_colors[id];
        put('assets.json',assets);
      }
      // A SQLite import may itself have been created by the web app. The current
      // account document is restored from the web archive's separate state part.
      if(db.selectValue("SELECT 1 FROM sqlite_master WHERE type='table' AND name='web_state'"))
        db.exec("DELETE FROM web_state WHERE name='account'");
    });
    db.exec('VACUUM');
    const clean=sqlite.capi.sqlite3_js_db_export(db.pointer);
    if(raw)return new Blob([clean]);
    input(clean);return new Blob([output(runtime.backup_replace_database()).slice()]);
  }finally{db.close();}
}
const plain=v=>v!==null && typeof v==='object' && !Array.isArray(v);
function validateCapture(c){
  if(!plain(c) || !(c.last===null || (plain(c.last) && typeof c.last.seen==='string' &&
    ['x','y','w','h'].every(k=>Number.isSafeInteger(c.last[k])))))throw Error('화면 기록 형식 오류');
  const doc=c.identity;
  if(doc!==null && (!plain(doc) || !Array.isArray(doc.characters) || !Array.isArray(doc.pending) ||
    !doc.characters.every(r=>plain(r) && typeof r.account==='string' && typeof r.name==='string' &&
      ['aliases','keys','visuals'].every(k=>Array.isArray(r[k]) && r[k].every(s=>typeof s==='string'))) ||
    !doc.pending.every(r=>typeof r?.id==='string' && plain(r.reading?.identity))))throw Error('캐릭터 확인 기록 오류');
}
function validateState(state,prefs){
  if(state?.operationData!==undefined){
    const o=state.operationData;
    if(!plain(o)||typeof o.version!=='string'||!Array.isArray(o.notices))throw Error('운영 자료 형식 오류');
    documentValue('symbol_events',JSON.stringify({document:o.events}));
    if(o.notices.some(n=>!n||['id','title','body','start','end'].some(k=>typeof n[k]!=='string')))throw Error('공지 형식 오류');
  }
  if(state?.noticeReads!==undefined&&(!Array.isArray(state.noticeReads)||state.noticeReads.some(id=>typeof id!=='string')))throw Error('공지 읽음 형식 오류');
  if(state?.browser!==undefined){
    const b=state.browser;
    if(!plain(b)||typeof b.resources!=='boolean'||typeof b.notifications!=='boolean'||!(b.fps===null||Number.isInteger(b.fps)&&b.fps>=5&&b.fps<=60))throw Error('브라우저 설정 형식 오류');
  }
  if(state?.menu!==undefined){
    const {order,zoom}=state.menu??{};
    const expected=defaultOrder.filter(id=>!['journal','bosses'].includes(id)||order?.includes?.(id));
    if(!Array.isArray(order)||order.length!==expected.length||!expected.every(id=>order.includes(id))||zoom!==screenZoom(zoom))
      throw Error('메뉴 순서 또는 화면 배율 오류');
  }
  if(state?.appointments!==undefined && (!Array.isArray(state.appointments)||!state.appointments.every(validAppointment)))throw Error('보스 약속 형식 오류');
  if(state?.homeMemos!==undefined){
    if(!plain(state.homeMemos))throw Error('날짜 메모 형식 오류');
    for(const [day,memo] of Object.entries(state.homeMemos)){
      if(typeof memo!=='string'||checkedMemo(day,memo)!==memo)throw Error('날짜 메모 형식 오류');
    }
  }
  if(state?.homeFeeds!==undefined){
    if(!plain(state.homeFeeds))throw Error('달력 공지 형식 오류');
    for(const [feed,record] of Object.entries(state.homeFeeds)){
      if(!['notice','notice-event'].includes(feed)||!Array.isArray(record?.rows))throw Error('달력 공지 형식 오류');
      checkedMemo(record.cycle,'일');
      for(const row of record.rows){
        if(!Number.isSafeInteger(row?.id)||typeof row.title!=='string'||typeof row.url!=='string')throw Error('달력 공지 형식 오류');
        checkedMemo(row.start,'일');checkedMemo(row.end,'일');
        if(row.end<row.start||feed==='notice'&&(typeof row.maintenance!=='boolean'||row.hours!=null&&typeof row.hours!=='string'))throw Error('달력 공지 기간·시각 오류');
      }
    }
  }
  if(state?.equipmentHistory!==undefined&&(!plain(state.equipmentHistory)||
    Object.entries(state.equipmentHistory).some(([key,book])=>key.split(':').length!==3||!validEquipmentBook(book))))throw Error('장비 이력 오류');
  if(state?.growthUi!==undefined&&(!plain(state.growthUi)||Object.entries(state.growthUi).some(([k,v])=>!isGrowthPreference(k)||typeof v!=='string')))throw Error('육성 설정 오류');
  if(state?.growth!==undefined){
    const g=state.growth;
    if(!plain(g)||['history','symbols','scenarios','observed','mvp','liberation','skillDays'].some(k=>g[k]!==undefined&&!plain(g[k])))throw Error('육성 자료 오류');
    if(Object.entries(g.liberation??{}).some(([target,row])=>!target.includes(':')||!validLiberation(row)))throw Error('해방 계산 기록 오류');
    for(const [target,days] of Object.entries(g.skillDays??{})){
      if(!target.includes(':')||!plain(days))throw Error('캐릭터 스킬 이력 오류');
      for(const [date,parts] of Object.entries(days)){
        checkedMemo(date,'일');
        if(!plain(parts)||Object.entries(parts).some(([key,cores])=>!['five','six'].includes(key)||!Array.isArray(cores)||
          cores.some(c=>!Array.isArray(c)||c.length!==3||typeof c[0]!=='string'||typeof c[1]!=='string'||!Number.isInteger(c[2])||c[2]<0||c[2]>60)))
          throw Error('일별 스킬 기록 오류');
      }
    }
    for(const [target,rows] of Object.entries(g.history??{})){
      if(!target.includes(':')||!plain(rows))throw Error('성장 이력 오류');
      for(const [day,r] of Object.entries(rows)){
        if(day!==r.day)throw Error('성장 기록 날짜 오류');
        documentValue('character_growth_observation',JSON.stringify([target,day,r.level,r.exp,r.percent]));
      }
    }
    for(const [target,s] of Object.entries(g.symbols??{}))if(!target.includes(':')||!plain(s?.symbols)||!Array.isArray(s.skills??[]))throw Error('심볼 스냅샷 오류');
    for(const [key,rows] of Object.entries(g.scenarios??{})){
      if(!key.includes(':')||!Array.isArray(rows)||rows.some(r=>!plain(r.plans)||typeof r.id!=='string'||typeof r.name!=='string'))throw Error('심볼 시나리오 오류');
    }
    if(g.events)documentValue('symbol_events',JSON.stringify({document:g.events}));
  }
  if(state?.split!==undefined)validateSplit(state.split);
  if(state?.bosses!==undefined)validateBoss(state.bosses);
  if(state?.notifications!==undefined)validateNotifications(state.notifications);
  if(state?.journal!==undefined){
    const {rows,settings}=state.journal??{};
    const optional=v=>v===null || typeof v==='string';
    if(!Array.isArray(rows) || typeof settings?.enabled!=='boolean' ||
      !(settings.targets===null || Array.isArray(settings.targets) && settings.targets.every(v=>typeof v==='string')) ||
      rows.some(r=>!plain(r) || !Number.isSafeInteger(r.id) || r.id<1 || typeof r.key!=='string' || !r.key ||
        typeof r.cid!=='string' || typeof r.name!=='string' || ![r.start,r.end].every(Number.isSafeInteger) ||
        typeof r.blocked!=='boolean' || ![r.reason,r.outing,r.image].every(optional)) ||
      new Set(rows.map(r=>r.id)).size!==rows.length || new Set(rows.map(r=>r.key)).size!==rows.length)
      throw Error('사냥 일지 형식 오류');
  }
  const id=v=>typeof v==='string' && !!v && !Object.hasOwn(Object.prototype,v) && v!=='prototype';
  const amount=v=>v==null || ((typeof v==='number' && Number.isSafeInteger(v) || typeof v==='string') && /^\d+$/.test(v));
  const unique=rows=>new Set(rows.map(r=>r.id)).size===rows.length;
  if(!plain(state) || !plain(prefs) || !Array.isArray(state.rows) || !plain(state.catalogs) || !Array.isArray(state.ledgers)
    || !Object.entries(prefs).every(([k,v])=>['buff-detection','pendant-detection'].includes(k) && ['true','false'].includes(v))
    || !state.rows.every(r=>plain(r) && id(r.id)) || !unique(state.ledgers) ||
    !Object.keys(state.catalogs).every(id) ||
    !state.ledgers.every(l=>plain(l) && id(l.id) && (l.connection===null || id(l.connection)) &&
      (l.account===null || id(l.account)) && typeof l.world==='string' && typeof l.active==='boolean' && plain(l.balances) &&
      Object.entries(l.balances).every(([k,v])=>id(k) && plain(v) && Object.values(v).every(amount)) &&
      amount(l.sharedMeso) && amount(l.storageShards) &&
      ['characters','measurements','corrections','shardRecords'].every(k=>l[k]===undefined || Array.isArray(l[k])) &&
      Array.isArray(l.selected) && l.selected.every(x=>typeof x==='string') && Array.isArray(l.records)))throw Error('웹 프로필 형식 오류');
  const options=state.assetOptions;
  if(options!==undefined&&(!plain(options)||(options.simple_mode!==undefined&&typeof options.simple_mode!=='boolean')||
    (options.simple_account_id!=null&&!id(options.simple_account_id))||!amount(options.shard_unit_price)||
    (options.auction_fee_percent!=null&&![3,5].includes(options.auction_fee_percent))))throw Error('자산 설정 오류');
  if(state.assetPoints!==undefined&&(!Array.isArray(state.assetPoints)||state.assetPoints.some(p=>!plain(p)||!id(p.scope)||!id(p.account_id)||!amount(p.value))))throw Error('포인트 이력 오류');
  for(const l of state.ledgers){
    if((l.measurements??[]).some(r=>!plain(r)||!id(r.id)||r.account_id!==l.id||!Number.isFinite(Date.parse(r.at))||
      r.account_meso==null||!amount(r.account_meso)||!amount(r.storage_shards)))throw Error('자산 측정 이력 오류');
  }
  documentValue('openapi-connections.json',JSON.stringify({version:1,connections:state.rows}));
  documentValue('openapi-catalog.json',JSON.stringify({version:1,connections:state.catalogs}));
}
async function parse(file){
  if(!file?.size)throw Error('빈 백업 파일입니다.');
  if(/\.(mchrive|sqlite3)$/i.test(file.name)){
    if(file.size>limit)throw Error('기존 백업은 256 MiB까지 지원합니다.');
    return desktopArchive(file);
  }
  if(!file.name.toLowerCase().endsWith('.mchrive-web'))throw Error('백업 파일 확장자를 확인해주세요.');
  const full=await unpackFull(file,percent=>postMessage({progress:'파일 무결성 검사 '+percent+'%'}));
  let profile=full?.profile,original=full?.desktop;
  if(!full){
    if(file.size>limit)throw Error('기존 백업은 256 MiB까지 지원합니다.');
    const parts=await readWebArchive(file);
    profile={...JSON.parse(await parts.state.text()),capture:JSON.parse(await parts.capture.text())};
    original=parts.desktop;
  }
  postMessage({progress:'계정과 원장 검증 중'});
  const {state,prefs,capture}=profile;
  await native();validateState(state,prefs);validateCapture(capture);
  if(original?.size>limit)throw Error('EXE 백업 크기 오류');
  const desktop=original?await desktopArchive(original):null;
  state.menu??=desktop?.state.menu??menuPreferences();
  if(state.homeMemos===undefined && desktop)state.homeMemos=desktop.state.homeMemos;
  if(state.growth===undefined && desktop)state.growth=desktop.state.growth;
  if(state.growthUi===undefined && desktop)state.growthUi=desktop.state.growthUi;
  if(state.split===undefined && desktop)state.split=desktop.state.split;
  if(state.bosses===undefined && desktop)state.bosses=desktop.state.bosses;
  if(state.journal===undefined && desktop)state.journal=desktop.state.journal;
  const resources=desktop?.resources??{settings:{},sounds:[]};
  return {state,prefs,capture,resources,sourceDb:full?.database?.size?full.database:desktop?.sourceDb,fights:full?.fights,extra:full?.extra,keepNative:false};
}
async function captureData(profile,data,records,sourceDb){
  return withDatabase(profile,db=>{
    if(!data){
      return captureSnapshot(db);
    }
    validateCapture(data);
    if(records)ensureRecords(db);
    db.transaction(()=>{
      if(records)recordOperation(db,'stage',records);
      if(data.last){
        db.exec('CREATE TABLE IF NOT EXISTS last_minimap(id INTEGER PRIMARY KEY CHECK(id=1),seen TEXT,x INTEGER,y INTEGER,w INTEGER,h INTEGER)');
        const {seen,x,y,w,h}=data.last;db.exec({sql:'INSERT OR REPLACE INTO last_minimap VALUES(1,?,?,?,?,?)',bind:[seen,x,y,w,h]});
      }
      if(data.identity){
        db.exec('CREATE TABLE IF NOT EXISTS capture_identity(id INTEGER PRIMARY KEY CHECK(id=1),document TEXT NOT NULL)');
        db.exec({sql:'INSERT OR REPLACE INTO capture_identity VALUES(1,?)',bind:[JSON.stringify(data.identity)]});
      }
    });
    if(db.selectValue('PRAGMA quick_check')!=='ok'||db.selectArray('PRAGMA foreign_key_check'))throw Error('복원한 DB 무결성 검사 실패');
  },sourceDb);
}
self.onmessage=async({data})=>{
  try{
    let result;
    if(data.op==='exportDesktop')result=await exportDesktop(data.file,data.connections);
    else if(data.op==='growth'){const {growth,growthUi}=(await desktopArchive(data.file)).state;result={growth,growthUi};}
    else if(data.op==='homeMemos')result=(await desktopArchive(data.file)).state.homeMemos;
    else if(data.op==='split')result=(await desktopArchive(data.file)).state.split;
    else if(data.op==='bosses')result=(await desktopArchive(data.file)).state.bosses;
    else if(data.op==='journal')result=(await desktopArchive(data.file)).state.journal;
    else if(data.op==='parse')result=await parse(data.file);
    else{
      const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
      if(!(data.profile==='' || uuid.test(data.profile)))throw Error('프로필 이름 오류');
      if(data.op==='snapshot'){
        const sqlite=await sqliteRuntime();
        result=await withDatabase(data.profile,db=>new Blob([sqlite.capi.sqlite3_js_db_export(db.pointer)]));
      }else if(data.op==='readCapture')result=await captureData(data.profile);
      else if(data.op==='stageCapture' && data.profile && data.capture)await captureData(data.profile,data.capture,data.records,data.sourceDb);
      else throw Error('백업 작업 오류');
    }
    postMessage({result});
  }
  catch(e){postMessage({error:e.message||'백업 처리 실패'});}
};

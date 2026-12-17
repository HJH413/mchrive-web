import {exactJson} from './backup-format.js';
import {assetInteger} from './asset-ledger.js';

const huntColumns='h.id,h.character_id AS cid,h.nickname AS name,h.start,h.end,h.outing,h.blocks_join AS blocked,h.end_reason AS reason,h.nickname_image AS image,coalesce(k.record_key,\'desktop/\'||h.id) AS key';
const huntSelect='SELECT '+huntColumns+' FROM hunting_sessions h LEFT JOIN web_hunt_keys k ON k.id=h.id';
const byId=rows=>new Map((rows??[]).map(r=>[r.id,r]));
const historyFields={records:'records',measurements:'measurements',corrections:'measurement_changes',shardRecords:'inventory_shard_records'};
const documentSql='INSERT INTO app_documents(name,document) VALUES(?,?) ON CONFLICT(name) DO UPDATE SET document=excluded.document WHERE document<>excluded.document';
export function ensureRecords(db){
  db.transaction(()=>{
    db.exec(`CREATE TABLE IF NOT EXISTS app_documents(name TEXT PRIMARY KEY,document TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS web_state(name TEXT PRIMARY KEY,document TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS hunting_sessions(id INTEGER PRIMARY KEY,character_id TEXT NOT NULL,nickname TEXT NOT NULL,start INTEGER NOT NULL,end INTEGER NOT NULL CHECK(end>=start));
      CREATE TABLE IF NOT EXISTS web_hunt_keys(id INTEGER PRIMARY KEY REFERENCES hunting_sessions(id) ON DELETE CASCADE,record_key TEXT NOT NULL UNIQUE);
      CREATE INDEX IF NOT EXISTS hunting_end ON hunting_sessions(end)`);
    const cols=new Set(db.selectObjects('PRAGMA table_info(hunting_sessions)').map(r=>r.name));
    for(const [name,type] of [['outing','TEXT'],['blocks_join','INTEGER NOT NULL DEFAULT 0'],['end_reason','TEXT'],['nickname_image','TEXT']]){
      if(!cols.has(name))db.exec('ALTER TABLE hunting_sessions ADD COLUMN '+name+' '+type);
    }
  });
}
const readState=(db,key)=>db.selectValue('SELECT document FROM web_state WHERE name=?',[key]);
function putState(db,key,value){db.exec({sql:'INSERT INTO web_state VALUES(?,?) ON CONFLICT(name) DO UPDATE SET document=excluded.document',bind:[key,JSON.stringify(value)]});}
function readAssets(db){
  const raw=db.selectValue('SELECT document FROM app_documents WHERE name=?',['assets.json']);
  return raw?exactJson(raw):{};
}
function readAccount(db){
  const raw=readState(db,'account');if(!raw)return null;
  const doc=JSON.parse(raw);
  if(!doc.nativeLedgerHistory)return doc;
  delete doc.nativeLedgerHistory;
  const assets=readAssets(db),ledgers=byId(doc.ledgers);
  for(const [key,native] of Object.entries(historyFields)){
    for(const l of doc.ledgers)l[key]=[];
    for(const row of assets[native]??[])ledgers.get(row.account_id)?.[key].push(row);
  }
  for(const l of doc.ledgers){
    for(const [index,row] of l.legacyWebRecords??[])l.records.splice(index,0,row);
    delete l.legacyWebRecords;
  }
  return doc;
}
function assetsFrom(doc,old){
  const ledgers=doc.ledgers,accounts=byId(old.accounts);
  const remaining=new Set(ledgers.map(l=>l.id));
  const keepPending=p=>!accounts.has(p.account_id)||remaining.has(p.account_id);
  return {...old,version:2,pending:(old.pending??[]).filter(keepPending),points_pending:(old.points_pending??[]).filter(keepPending),settings:{simple_mode:false,...doc.assetOptions},
    accounts:ledgers.map(l=>({...accounts.get(l.id),id:l.id,name:l.name??l.world??'',active:l.active,world:l.world??'',
      api_link:l.connection?{connectionId:l.connection,accountId:l.account,world:l.world}:null,
      storage_meso:l.storageMeso??null,storage_shards:l.storageShards??null,shared_meso:l.sharedMeso??null,
      observed_wallet:l.observedWallet??null,last_seen:l.lastSeen??null,wallet_at:l.walletAt??null,points_scope:l.pointsScope??null})),
    characters:ledgers.flatMap(l=>(l.characters??[]).map(c=>({wallet_meso:null,wallet_shards:null,last_seen:null,...c}))),
    records:ledgers.flatMap(l=>(l.records??[]).filter(r=>r.account_meso!=null).map(r=>({kind:'baseline',meso_delta:null,shard_delta:null,...r}))),
    measurements:ledgers.flatMap(l=>l.measurements??[]),measurement_changes:ledgers.flatMap(l=>l.corrections??[]),
    inventory_shard_records:ledgers.flatMap(l=>l.shardRecords??[]),points_records:doc.assetPoints??[]};
}
function writeAccount(db,doc,keepNative=false){
  const assets=readAssets(db);
  // Imported v1 documents have already been upgraded by the EXE restore validator.
  if(!keepNative||assets.version!==2){
    db.exec({sql:documentSql,bind:['assets.json',JSON.stringify(assetsFrom(doc,assets),assetInteger)]});
  }
  if(!keepNative){
    for(const [name,connections] of [['openapi-connections.json',doc.rows],['openapi-catalog.json',doc.catalogs]]){
      db.exec({sql:documentSql,bind:[name,JSON.stringify({version:1,connections})]});
    }
  }
  const ledgers=doc.ledgers.map(l=>{
    const meta={...l};
    for(const key of Object.keys(historyFields))delete meta[key];
    const legacy=(l.records??[]).flatMap((row,i)=>row.account_meso==null?[[i,row]]:[]);
    if(legacy.length)meta.legacyWebRecords=legacy;
    return meta;
  });
  putState(db,'account',{...doc,ledgers,nativeLedgerHistory:true});
}
function insertHunt(db,r){
  db.exec({sql:'INSERT INTO hunting_sessions(id,character_id,nickname,start,end,outing,blocks_join,end_reason,nickname_image) VALUES(?,?,?,?,?,?,?,?,?)',
    bind:[r.id??null,r.cid,r.name,r.start,r.end,r.outing??null,+!!r.blocked,r.reason??null,r.image??null]});
  db.exec({sql:'INSERT INTO web_hunt_keys VALUES(last_insert_rowid(),?)',bind:[r.key]});
}
function seedHunts(db,rows,fromSource){
  if(readState(db,'hunts-ready'))return;
  if(!fromSource){
    db.exec('DELETE FROM web_hunt_keys; DELETE FROM hunting_sessions');
    for(const row of rows)insertHunt(db,row);
  }
  putState(db,'hunts-ready',true);
}
export function recordOperation(db,op,args){
  switch(op){
    case 'account':return readAccount(db);
    case 'seedAccount':return db.transaction(()=>{
      const existing=readAccount(db);
      if(existing)return existing;
      writeAccount(db,args);return args;
    });
    case 'putAccount':return db.transaction(()=>writeAccount(db,args));
    case 'stage':{
      writeAccount(db,args.account,args.keepNative);
      seedHunts(db,args.rows,args.keepNative);
      return;
    }
    case 'hasHunts':return !!readState(db,'hunts-ready');
    case 'seedHunts':return db.transaction(()=>seedHunts(db,args,false));
    case 'readHunts':{
      const [first,stop]=args??[],sql=first==null?' ORDER BY h.id':' WHERE h.end>? AND h.start<? ORDER BY h.end,h.id';
      return db.selectObjects(huntSelect+sql,first==null?[]:[first-60,stop+60]).map(r=>({...r,blocked:!!r.blocked}));
    }
    case 'manualHunt':return db.transaction(()=>{
      const {cid,start,end,remove}=args;
      if(!cid || ![start,end].every(Number.isSafeInteger) || end<=start || end>Date.now()/1000 ||
          Math.floor((start+32400)/86400)!==Math.floor((end-1+32400)/86400))throw Error('사냥 시간을 확인해주세요.');
      if(remove){
        const id=db.selectValue("SELECT id FROM hunting_sessions WHERE character_id=? AND start=? AND end=? AND end_reason='수동 기록'",[cid,start,end]);
        if(!id)throw Error('삭제할 수동 기록을 찾을 수 없습니다.');
        db.exec({sql:'DELETE FROM web_hunt_keys WHERE id=?',bind:[id]});
        db.exec({sql:'DELETE FROM hunting_sessions WHERE id=?',bind:[id]});
        return;
      }
      // Recheck the proposed gaps inside the write transaction in case recording continued.
      const gaps=args.gaps??[[start,end]];
      if(!Array.isArray(gaps)||!gaps.length)throw Error('추가할 빈 시간이 없습니다.');
      let cursor=start;
      for(const [left,right] of gaps){
        if(!Number.isSafeInteger(left)||!Number.isSafeInteger(right)||left<cursor||right<=left||right>end)
          throw Error('사냥 시간을 확인해주세요.');
        if(db.selectValue('SELECT 1 FROM hunting_sessions WHERE character_id=? AND start<? AND end>? AND end>start LIMIT 1',[cid,right,left]))
          throw Error('사냥 기록이 변경되었습니다. 범위를 다시 선택해주세요.');
        insertHunt(db,{cid,start:left,end:right,name:args.name,key:'manual/'+crypto.randomUUID(),blocked:true,reason:'수동 기록'});
        cursor=right;
      }
    });
    case 'changeHunts':return db.transaction(()=>{
      for(const op of args){
        if(op.op==='insert'){insertHunt(db,op.row);continue;}
        const id=db.selectValue('SELECT id FROM web_hunt_keys WHERE record_key=?',[op.key])??(/^desktop\/[1-9]\d*$/.test(op.key)?Number(op.key.slice(8)):null);
        if(op.op==='extend')db.exec({sql:'UPDATE hunting_sessions SET end=? WHERE id=?',bind:[op.end,id]});
        else db.exec({sql:'UPDATE hunting_sessions SET blocks_join=?,end_reason=? WHERE id=?',bind:[+!!op.blocked,op.reason??null,id]});
        if(!db.changes())throw Error('사냥 기록이 변경되었습니다.');
      }
    });
    case 'assign':return db.transaction(()=>{
      for(const {id,start} of args.records){
        db.exec({sql:"UPDATE hunting_sessions SET character_id=?,nickname=?,nickname_image=NULL WHERE id=? AND start=? AND character_id='' AND end>start",
          bind:[args.character.id,args.character.name,id,start]});
        if(!db.changes())throw Error('이미 보정되었거나 사라진 기록입니다. 목록을 다시 확인해주세요.');
      }
    });
    default:throw Error('알 수 없는 SQLite 작업');
  }
}

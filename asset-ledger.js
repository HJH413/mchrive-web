import {exactJson} from './backup-format.js';

const encoder=new TextEncoder(),decoder=new TextDecoder();
const integerKeys=new Set(('value previous delta wallet_meso storage_meso storage_shards wallet_shards account_meso shared_meso observed_wallet previous_shared_meso previous_storage_shards meso_delta shard_delta shard_unit_price').split(' '));
export const assetInteger=(key,v)=>integerKeys.has(key)&&typeof v==='string'&&/^-?(0|[1-9]\d*)$/.test(v)?JSON.rawJSON(v):v;
let transition,view,loading;
export function loadLedger(){
  return loading??=Promise.all(['minimap','asset-view'].map(async name=>{
    const module=await WebAssembly.compileStreaming(fetch('./'+name+'.wasm'));
    const imports={minimap:{}};
    for(const entry of WebAssembly.Module.imports(module))imports.minimap[entry.name]=()=>{throw Error('원장 모듈 호출 오류');};
    const w=(await WebAssembly.instantiate(module,imports)).exports;
    const call=(request,input,run,output,replacer)=>{
      const bytes=encoder.encode(JSON.stringify(request,replacer)),ptr=w[input](bytes.length);
      new Uint8Array(w.memory.buffer,ptr,bytes.length).set(bytes);
      const size=w[run](),result=exactJson(decoder.decode(new Uint8Array(w.memory.buffer,w[output](),size)));
      if(result?.error)throw Error(result.error);
      return result;
    };
    if(name==='asset-view')view=q=>call(q,'input','run','output');
    else transition=q=>call(q,'ledger_input','ledger_run','ledger_output',assetInteger).value;
  })).catch(e=>{loading=null;throw e;});
}
export const timestamp=()=>new Date().toISOString().replace('Z','000+00:00');
export const day=at=>new Date(Date.parse(at)+32400000).toISOString().slice(0,10);
const str=v=>v==null?null:String(v);
const sum=values=>values.some(v=>v!=null)?String(values.reduce((n,v)=>n+BigInt(v??0),0n)):null;
// Older browser builds stored complete observations per character without visit identifiers.
export function upgradeLedger(doc){
  for(const l of doc.ledgers){
    if(l.ledgerVersion===1)continue;
    const legacy=(l.records??[]).filter(r=>r?.values&&!r.account_id);
    let previous=null,known=null;
    for(const [index,r] of legacy.entries()){
      const v=r.values;
      if(r.source!=='storage'||v.wallet==null||v.bank==null||!Number.isFinite(Date.parse(r.at)))continue;
      const value=String(BigInt(v.wallet)+BigInt(v.bank)),shards=v.bankShards??null;
      const char=l.characters?.find(c=>c.id===r.character||c.api_character_id===r.character);
      const world=doc.catalogs[l.connection]?.accounts.find(a=>a.id===l.account)?.worlds.find(w=>w.name===l.world);
      const nickname=char?.nickname??world?.characters.find(c=>c.id===r.character)?.name??'';
      const id='web-history/'+l.id+'/'+index;
      const row={id,at:r.at,visit_id:id,legacy:true,account_id:l.id,account_name:title(l),character_id:char?.id??null,nickname,
        wallet_meso:v.wallet,storage_meso:v.bank,account_meso:value,storage_shards:shards};
      (l.measurements??=[]).push(row);
      Object.assign(r,row,{meso_delta:previous==null?null:String(BigInt(value)-BigInt(previous)),
        shard_delta:known==null||shards==null?null:String(BigInt(shards)-BigInt(known))});
      previous=value;known=shards??known;
    }
    l.ledgerVersion=1;
  }
}
const active=doc=>doc.ledgers.filter(l=>l.active);
const title=l=>l.name||[l.account,l.world].filter(Boolean).join(' · ');
function account(l){
  return {id:l.id,name:title(l),active:l.active,shared_meso:l.sharedMeso??null,storage_shards:l.storageShards??null,
    last_seen:l.lastSeen??null,storage_meso:l.storageMeso??null,observed_wallet:l.observedWallet??null,wallet_at:l.walletAt??null};
}
function update(l,a){
  for(const [native,key] of Object.entries({shared_meso:'sharedMeso',storage_shards:'storageShards',storage_meso:'storageMeso',
    observed_wallet:'observedWallet',last_seen:'lastSeen',wallet_at:'walletAt'}))if(native in a)l[key]=a[native];
}
export function addGroup(doc,name,nickname){
  name=name.trim();nickname=nickname.trim();
  if(!name||name.length>100||nickname.length>100)throw Error('계정과 닉네임을 확인하세요.');
  let l=active(doc).find(l=>!l.connection&&l.name===name);
  if(!l){l={id:crypto.randomUUID(),name,connection:null,account:null,world:'',active:true,selected:[],balances:{},records:[],characters:[]};doc.ledgers.push(l);}
  if(nickname&&!l.characters?.some(c=>c.active!==false&&c.nickname===nickname)){
    (l.characters??=[]).push({id:crypto.randomUUID(),account_id:l.id,nickname,active:true,aliases:[]});
  }
  return l.id;
}
function resolve(doc,r){
  if(r.sharedIdentity && !r.confirmed)return null;
  const found=[];
  for(const l of active(doc)){
    const local=(l.characters??[]).filter(c=>c.active!==false);
    const manual=!!(r.confirmed && r.identity?.manualCharacterId);
    const name=r.confirmed?.name??r.identity?.name,key=manual?null:r.identity?.key;
    if(r.confirmed&&![l.id,title(l)].includes(r.confirmed.account))continue;
    if(!l.connection){
      for(const c of local)if((key&&c.hud_keys?.includes(key))||(name&&(name===c.nickname||(!manual && c.aliases?.includes(name)))))found.push({l,c,track:true});
    }else{
      const a=doc.catalogs[l.connection]?.accounts.find(a=>a.present&&a.id===l.account);
      const world=a?.worlds.find(w=>w.present&&w.name===l.world);
      for(const src of world?.characters??[]){
        if(!src.present)continue;
        const c=local.find(c=>c.nickname===src.name&&(!c.api_character_id||c.api_character_id===src.id));
        if(src.name!==name&&!(key&&c?.hud_keys?.includes(key)))continue;
        found.push({l,c:c??{id:'api:'+src.id,nickname:src.name,account_id:l.id,api_character_id:src.id,active:true},api:src.id,track:l.selected.includes(src.id)});
      }
    }
  }
  return found.length===1?found[0]:null;
}
// Use the same ownership rules for a live quantity and its eventual ledger entry.
export function liveShardOwner(doc,reading){
  if(!reading?.confirmed || reading.walletShards==null || doc.assetOptions?.simple_mode)return null;
  const found=resolve(doc,reading);
  if(!found?.track || Date.parse(found.c.shards_at)>Date.parse(reading.capturedAt))return null;
  return found;
}
let pendingBalance;
export function acceptBalance(id,previous,total,time,visit){
  const diff=total-BigInt(previous??0),limit=BigInt(previous??0)/10n;
  if(previous==null||!id||(diff<0n?-diff:diff)<(limit>100000000n?limit:100000000n)){
    pendingBalance=null;return true;
  }
  const old=pendingBalance;
  if(old&&old.id===id&&old.total===total&&old.visit===visit&&time>old.time&&time-old.time<=20){
    pendingBalance=null;return true;
  }
  pendingBalance={id,total,time,visit};return false;
}
export function recordReading(doc,r){
  const simple=doc.assetOptions?.simple_mode;
  if(!r||r.error||(!simple&&r.identity?.raw==='모두에게')||!['storage','inventory'].includes(r.source)||
    ['오래된 판독','두 번째 판독 대기','판독 미확인','판독 중'].includes(r.status))return false;
  for(const k of ['wallet','bank','bankShards','walletShards','points'])if(r[k]!=null&&!/^\d+$/.test(String(r[k])))throw Error('자산 수량을 확인하세요.');
  const found=simple?null:resolve(doc,r);
  const l=simple?active(doc).find(a=>a.id===doc.assetOptions.simple_account_id):found?.l;
  const at=r.capturedAt??timestamp();
  if(l&&r.source==='storage'&&r.sampledAt!=null&&r.wallet!=null&&r.bank!=null&&
    !acceptBalance(l.id,l.sharedMeso,BigInt(r.wallet)+BigInt(r.bank),r.sampledAt,r.visitId))return false;
  let dirty=false;
  if(found&&found.track&&r.walletShards!=null){
    const {l:owner,c}=found;
    const entry=transition({op:'shard',row:c,value:r.walletShards,at,id:crypto.randomUUID(),same_day:!!c.shards_at&&day(at)===day(c.shards_at)});
    if(entry){
      if(!(owner.characters??=[]).includes(c))owner.characters.push(c);
      if(found.api)c.api_character_id=found.api;
      Object.assign(c,{wallet_shards:entry.value,shards_at:at});
      (owner.shardRecords??=[]).push(entry);(owner.balances[found.api??c.id]??={}).walletShards=entry.value;dirty=true;
    }
  }
  if(!l)return dirty;
  if(r.partialBankShards && (r.walletShards!==0 || !(r.bankShards>0) || BigInt(r.bankShards)<BigInt(l.storageShards??0))){
    r={...r,bankShards:null};
  }
  if(r.source==='inventory'&&r.points!=null){
    const scope=l.connection?'api:'+l.connection+':'+l.account:l.pointsScope??'group:'+l.id;
    const rows=doc.assetPoints??=[];
    const previous=rows.findLast(row=>row.scope===scope)?.value;
    if(String(previous)!==String(r.points)){
      rows.push({id:crypto.randomUUID(),scope,account_id:l.id,account_name:title(l),at,value:r.points,
        delta:previous==null?null:String(BigInt(r.points)-BigInt(previous))});dirty=true;
    }
  }
  const c=simple?null:found?.c;
  if(r.source==='inventory'){
    const patch=r.wallet==null?null:transition({op:'wallet',row:account(l),at,value:r.wallet});
    if(patch){update(l,patch);dirty=true;}
  }else if(r.wallet!=null&&r.bank!=null){
    const obs={captured_at:at,visit_id:r.visitId??crypto.randomUUID(),hud_key:r.identity?.manualCharacterId?null:r.identity?.key,
      resolved_nickname:c?.nickname,wallet_meso:r.wallet,storage_meso:r.bank,storage_shards:r.bankShards??null};
    const rows=l.measurements??=[],related=rows.filter(row=>row.visit_id===obs.visit_id||row.at===at);
    const virtual=c&&!(l.characters??[]).includes(c);
    const plan=transition({op:'record',obs,account:account(l),character:virtual?null:c,at,related,
      heartbeat:Date.parse(at)-Date.parse(l.lastSeen)>=30000,measurement_id:crypto.randomUUID(),record_id:crypto.randomUUID()});
    if(plan){
      update(l,plan.account);if(c&&!virtual)Object.assign(c,plan.character);
      if(plan.measurement){
        const idx=rows.findIndex(row=>row.visit_id===obs.visit_id);
        if(idx<0)rows.push(plan.measurement);else rows[idx]=plan.measurement;
      }
      if(plan.entry)l.records.push(plan.entry);dirty=true;
    }
  }
  if(dirty&&c){
    const balances=l.balances[found.api??c.id]??={};
    for(const k of ['wallet','bank','bankShards','points'])if(r[k]!=null)balances[k]=r[k];
  }
  return dirty;
}
export function editMeasurement(doc,action,key,values={}){
  const l=active(doc).find(l=>(action==='restore'?l.corrections:l.measurements)?.some(r=>r.id===key));
  if(!l)throw Error('측정 이력을 찾지 못했습니다.');
  const at=timestamp(),d=transition({op:'edit_document',action,key,at,audit_at:at,id:crypto.randomUUID(),...values,
    document:{accounts:[account(l)],measurements:l.measurements,records:l.records,measurement_changes:l.corrections??[]}});
  update(l,d.accounts[0]);Object.assign(l,{records:d.records,measurements:d.measurements,corrections:d.measurement_changes});
}
export function settings(doc,{group,price,fee}){
  if(group&&!active(doc).some(l=>l.id===group))throw Error('기록할 계정을 선택하세요.');
  if((price!==''&&(!/^\d+$/.test(price)||BigInt(price)>10n**30n))||![3,5].includes(fee))throw Error('시세와 수수료를 확인하세요.');
  doc.assetOptions={...doc.assetOptions,simple_mode:!!group,simple_account_id:group||null,shard_unit_price:price||null,auction_fee_percent:fee};
}
function series(rows,field,today){
  const closes=new Map();
  for(const r of rows)if(r[field]!=null){
    const d=day(r.at);if(!closes.has(d))closes.set(d,{});closes.get(d)[r.account_id]=String(r[field]);
  }
  if(!closes.size)return [];
  const dates=[...closes.keys()].sort(),end=[dates.at(-1),today].sort().at(-1),balances={},result=[];
  for(let ms=Date.parse(dates[0]);ms<=Date.parse(end);ms+=86400000){
    const d=new Date(ms).toISOString().slice(0,10),measured=closes.get(d)??{};
    Object.assign(balances,measured);result.push({day:d,balances:{...balances},measured:Object.keys(measured),total:sum(Object.values(balances))});
  }
  return result;
}
export function report(doc,{date=day(timestamp()),period='day',today=day(timestamp())}={}){
  const groups=active(doc),options=doc.assetOptions??{},price=str(options.shard_unit_price),fee=options.auction_fee_percent??3;
  const accounts=groups.map(l=>{
    const measured=(l.characters??[]).filter(c=>c.active!==false&&c.shards_at&&(!l.connection||l.selected.includes(c.api_character_id)));
    const shards=sum([l.storageShards,...measured.map(c=>c.wallet_shards)]);
    const points=(doc.assetPoints??[]).findLast(r=>r.scope===(l.connection?'api:'+l.connection+':'+l.account:l.pointsScope??'group:'+l.id));
    const net=view({op:'net',quantity:shards,price,fee});
    return {id:l.id,name:title(l),meso:str(l.sharedMeso),shards,points:str(points?.value),net};
  });
  const rows=groups.flatMap(l=>l.measurements??[]).filter(r=>!r.deleted_at).sort((a,b)=>a.at.localeCompare(b.at));
  const excluded=groups.flatMap(l=>l.measurements??[]).filter(r=>r.deleted_at);
  const previous=new Map(),measurements=rows.map(r=>{
    const p=previous.get(r.account_id)??{},delta=(v,old)=>v==null||old==null?null:String(BigInt(v)-BigInt(old));
    previous.set(r.account_id,{meso:r.account_meso,shards:r.storage_shards??p.shards});
    return {...r,account_meso:str(r.account_meso),storage_shards:str(r.storage_shards),meso_delta:delta(r.account_meso,p.meso),shard_delta:delta(r.storage_shards,p.shards)};
  }).reverse();
  const daily=series(rows,'account_meso',today),shardDaily=series(rows,'storage_shards',today);
  view({op:'init',measurements,excluded});
  const shares=key=>view({op:'shares',values:accounts.map(a=>a[key])});
  const lines=days=>view({op:'lines',days,keys:['total',...accounts.map(a=>a.id)],period});
  const start=daily[0]?.day??today,end=daily.at(-1)?.day??today;
  const valuation=view({op:'valuation',daily,shards:shardDaily,account:null,start,end,period,price,fee});
  const closingValues=accounts.map(a=>{
    const balance=daily.at(-1)?.balances[a.id],quantity=shardDaily.at(-1)?.balances[a.id];
    const net=view({op:'net',quantity:quantity??null,price,fee});
    return balance==null||net==null?null:String(BigInt(balance)+BigInt(net));
  });
  return {accounts,options,valuation,measurements,excluded,changes:groups.flatMap(l=>l.corrections??[]),daily,shardDaily,
    intraday:view({op:'intraday',accounts,day:date}),mesoLines:lines(daily),shardLines:lines(shardDaily),
    mesoShares:shares('meso'),shardShares:shares('shards'),valueShares:view({op:'shares',values:closingValues})};
}
export function exportCsv(rows,{group,start,end}={}){
  if(start&&end&&start>end)throw Error('시작일은 종료일 이전이어야 합니다.');
  const safe=v=>/^\s*[=+@-]/.test(v??'')?"'"+v:v??'';
  const quote=v=>/[",\r\n]/.test(String(v))?'"'+String(v).replaceAll('"','""')+'"':String(v);
  const result=[['측정 일시(한국 시간)','계정','캐릭터','메소 보유량','메소 증감','창고 조각','조각 증감']];
  for(const r of rows){
    const date=day(r.at);if((group&&r.account_id!==group)||(start&&date<start)||(end&&date>end))continue;
    const base=new Date(Date.parse(r.at)+32400000).toISOString().slice(0,19),micro=(r.at.match(/\d\d:\d\d:\d\d\.(\d+)/)?.[1]??'').slice(0,6).padEnd(6,'0');
    result.push([base+(micro==='000000'?'':'.'+micro)+'+09:00',safe(r.account_name),safe(r.nickname),r.account_meso,r.meso_delta??'기준 등록',r.storage_shards??'미감지',r.shard_delta??'미확인']);
  }
  return '\uFEFF'+result.map(row=>row.map(quote).join(',')).join('\r\n')+'\r\n';
}

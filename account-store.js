import {setSnapshot,attachSets} from './equipment-sets.js';
import {recordEquipment,commonEquipment} from './equipment-history.js';
import {reportFeature} from './feature-event.js';
import {lookupCharacterBasicByName} from './character-lookup.js';
import {loadLedger,upgradeLedger,recordReading,report,editMeasurement,addGroup,settings,exportCsv} from './asset-ledger.js';
import {readProfile,generation} from './profile-store.js';
import {recordCall} from './record-client.js';
import {keyTag,matchingKey} from './backup-keys.js';
const enc=new TextEncoder(),dec=new TextDecoder();
let wasm;
async function open(){
  const result=await WebAssembly.instantiateStreaming(fetch('./accounts.wasm'),{browser:{
    random_bytes(ptr,size){crypto.getRandomValues(new Uint8Array(wasm.memory.buffer,ptr,size));}
  }});
  wasm=result.instance.exports;
}
let ready;
function domain(operation,data){
  const bytes=enc.encode(JSON.stringify({operation,data})),ptr=wasm.input(bytes.length);
  new Uint8Array(wasm.memory.buffer,ptr,bytes.length).set(bytes);
  const size=wasm.run(),out=wasm.output();
  const r=JSON.parse(dec.decode(new Uint8Array(wasm.memory.buffer,out,size)));
  if(r.error)throw Error(r.error);
  return r.value;
}
const unchanged=Symbol();
const channel=new BroadcastChannel('mchrive-account-changes');
export const events=new EventTarget();
channel.onmessage=()=>events.dispatchEvent(new Event('change'));
async function access(fn,write=false){
  await (ready??=open().catch(e=>{ready=null;throw e;}));
  return navigator.locks.request('mchrive-account-document/'+generation,{mode:write?'exclusive':'shared'},async()=>{
    const doc=await readProfile(1);
    upgradeLedger(doc);const result=fn(doc);
    if(write && result!==unchanged){
      if(doc.assetOptions?.simple_mode&&!doc.ledgers.some(l=>l.active&&l.id===doc.assetOptions.simple_account_id)){
        doc.assetOptions.simple_mode=false;doc.assetOptions.simple_account_id=null;
      }
      await recordCall(generation,'putAccount',doc);
      channel.postMessage(null);events.dispatchEvent(new Event('change'));
    }
    return result===unchanged?undefined:result;
  });
}
export function accessAccountProfile(fn,write=false){return access(doc=>fn(doc,targets(doc),domain),write);}
export {accessAccountProfile as accessBossProfile};
export async function growthDomain(op,data){
  await (ready??=open().catch(e=>{ready=null;throw e;}));return domain(op,data);
}
function rowOf(doc,id){
  const row=doc.rows.find(r=>r.id===id);
  if(!row)throw Error('API 연결을 찾지 못했습니다.');
  return row;
}
function worldOf(doc,id,aid,name){
  const catalog=doc.catalogs[id],account=catalog?.accounts.find(a=>a.id===aid);
  return {catalog,account,world:account?.worlds.find(w=>w.name===name)};
}
const sortName=(a,b)=>a.localeCompare(b,'ko',{numeric:true});
function targets(doc){
  const result=[];
  for(const l of doc.ledgers.filter(l=>l.active)){
    const {account,world}=worldOf(doc,l.connection,l.account,l.world);
    if(!account?.present || !world?.present)continue;
    const rows=world.characters.filter(c=>c.present && l.selected.includes(c.id))
      .sort((a,b)=>b.level-a.level || sortName(a.name,b.name));
    for(const c of rows)result.push({id:c.id,name:c.name,level:c.level,world:l.world,ledger:l.id,connection:l.connection,
      account:account.alias,label:rowOf(doc,l.connection).alias+' · '+account.alias.replace(/^게임 계정 /,'메이플ID ')+' · '+l.world+' · '+c.name+' (Lv.'+c.level+')'});
  }
  return result;
}
export function huntingRoster(){
  return access(doc=>{
    const choices=[];
    for(const ledger of doc.ledgers.filter(l=>l.active)){
      const local=(ledger.characters??[]).filter(c=>c.active!==false);
      const add=(c,id,name,selectable=true,pendantTarget=null,pendantReason='계정 연결 필요')=>choices.push({id,name,selectable,ledger:ledger.id,pendantTarget,pendantReason,
        targetKey:pendantTarget?[ledger.connection,ledger.account,pendantTarget].join(':'):null,
        world:ledger.world,accountLabel:ledger.connection?rowOf(doc,ledger.connection).alias:ledger.name,
        account:ledger.name,label:[ledger.name,ledger.world,name].filter(Boolean).join(' · '),
        keys:c?.hud_keys??[],images:c?.nickname_images??[],aliases:c?.aliases??[]});
      if(!ledger.connection){for(const c of local)add(c,c.id,c.nickname);continue;}
      const {account,world}=worldOf(doc,ledger.connection,ledger.account,ledger.world);
      if(!account?.present || !world?.present)continue;
      for(const source of world.characters.filter(c=>c.present)){
        const c=local.find(c=>c.nickname===source.name && c.api_character_id===source.id) ??
          local.find(c=>c.nickname===source.name && !c.api_character_id);
        const selected=ledger.selected.includes(source.id);
        add(c,c?.id??'api:'+source.id,source.name,selected,selected?source.id:null,selected?'':'조회 대상 캐릭터 아님');
      }
    }
    return choices;
  });
}
export function snapshot(){
  return access(doc=>{
    const rows=domain('list',doc.rows);
    for(const r of rows){
      r.catalog=doc.catalogs[r.id]?domain('public',doc.catalogs[r.id]):null;
      r.needsKey=!rowOf(doc,r.id).key;
    }
    const choices=targets(doc);
    return {rows,targets:choices,focus:choices.find(c=>c.id===doc.focus)??choices[0]??null,
      ledgers:doc.ledgers.filter(l=>l.active).map(({records,measurements,corrections,shardRecords,characters,...ledger})=>ledger)};
  });
}
function assertAccount(doc,id,accounts){
  const catalog=doc.catalogs[id];
  const expected=catalog?.accounts.filter(a=>a.present||a.id===catalog.selectedAccountId||
    doc.ledgers.some(l=>l.connection===id&&l.account===a.id))??[];
  const incoming=new Set(accounts.map(([providerId])=>providerId));
  if(!expected.length||!expected.every(a=>a.providerId&&incoming.has(a.providerId)))
    throw Error('기존 메이플ID와 일치하지 않아 교체하지 않았어요. 같은 넥슨 계정에서 발급한 키를 입력하세요.');
}
export async function save(id,alias,key){
  const change=doc=>domain('save',{op:'save',rows:doc.rows,id,alias,key});
  if(!id||!key)return access(doc=>{
    if(id&&!rowOf(doc,id).key)throw Error('복원된 연결에 사용할 API 키를 입력하세요.');
    const next=change(doc);doc.rows=next.rows;return next.id;
  },true);
  return navigator.locks.request('mchrive-account-refresh-'+id,async()=>{
    const before=await access(doc=>{
      const old=rowOf(doc,id),next=change(doc).rows.find(r=>r.id===id);
      return {key:old.key,alias:old.alias,next:next.key,verify:old.key!==next.key&&
        !!(doc.catalogs[id]||old.lastSuccessAt||doc.ledgers.some(l=>l.connection===id))};
    });
    // Validate without holding the profile write lock or changing the previous connection.
    let result,tag;
    if(before.verify){
      let payload;
      try{payload=await nexonRead('character/list',before.next,undefined,id);}
      catch(error){
        if(error instanceof TypeError||error.status===-2)
          throw Error('넥슨 계정을 확인할 수 없어 키를 바꾸지 않았어요. 연결을 확인하고 다시 시도하세요.');
        throw error;
      }
      result=domain('response',{include:true,at:new Date().toISOString(),status:200,payload,messages:nexonErrors});
      if(!result.ok)throw Error(result.message);
      tag=await keyTag(before.next);
    }
    return access(doc=>{
      const old=rowOf(doc,id);
      if(old.key!==before.key||old.alias!==before.alias)throw Error('연결이 변경되었습니다. 다시 시도하세요.');
      const next=change(doc);
      if(result){
        assertAccount(doc,id,result._accounts);
        delete result._accounts;
        // Preserve local account, character and ledger IDs on future catalog syncs.
        doc.catalogs[id].keyTag=tag;
        doc.rows=domain('save',{op:'test',rows:next.rows,id,result}).rows;
      }else doc.rows=next.rows;
      return id;
    },true);
  });
}
export function resetMatches(id){
  return access(doc=>{
    rowOf(doc,id);
    const group=doc.catalogs[id],linked=doc.ledgers.filter(l=>l.connection===id);
    if(!linked.length&&!group?.selectedAccountId&&!group?.accounts.some(a=>a.mainWorld))return unchanged;
    (doc.matchingBackups??={})[id]={at:new Date().toISOString(),selectedAccountId:group?.selectedAccountId??null,
      worlds:group?.accounts.map(a=>({id:a.id,mainWorld:a.mainWorld}))??[],
      ledgers:linked.map(l=>({id:l.id,account:l.account,world:l.world,selected:l.selected,
        characters:(l.characters??[]).filter(c=>c.api_character_id).map(c=>({id:c.id,api_character_id:c.api_character_id}))}))};
    if(group){
      group.selectedAccountId=null;
      for(const a of group.accounts)a.mainWorld=null;
    }
    for(const l of linked){
      if(l.selected.includes(doc.focus))doc.focus=null;
      l.pointsScope??='api:'+id+':'+l.account;
      l.connection=null;l.account=null;l.world='';l.selected=[];
      for(const c of l.characters??[]){
        if(c.api_character_id&&c.api_character_id!==c.id&&l.balances[c.api_character_id]){
          l.balances[c.id]={...l.balances[c.api_character_id],...l.balances[c.id]};
          delete l.balances[c.api_character_id];
        }
        delete c.api_character_id;delete c.api_present;delete c.api_job;delete c.api_level;
      }
    }
  },true);
}
export function remove(id){
  return access(doc=>{
    doc.rows=domain('save',{op:'delete',rows:doc.rows,id}).rows;
    const linked=doc.ledgers.filter(l=>l.connection===id),removed=new Set(linked.map(l=>l.id));
    if(linked.some(l=>l.selected.includes(doc.focus)))doc.focus=null;
    delete doc.catalogs[id];doc.ledgers=doc.ledgers.filter(l=>!removed.has(l.id));
    const retained=new Set(doc.ledgers.map(l=>l.id));
    doc.assetPoints=(doc.assetPoints??[]).filter(p=>!removed.has(p.account_id)&&
      (retained.has(p.account_id)||!p.scope?.startsWith('api:'+id+':')));
    if(doc.matchingBackups)delete doc.matchingBackups[id];
    if(doc.assetOptions?.graph_colors)for(const key of removed)delete doc.assetOptions.graph_colors[key];
  },true);
}
export function register(id,aid,name,selection,requireSelected=false){
  return access(doc=>{
    const {catalog,account,world}=worldOf(doc,id,aid,name);
    if(!account?.present || !world?.present)throw Error('최근 목록에 없는 계정 또는 월드입니다.');
    if(requireSelected&&catalog.selectedAccountId!==aid)throw Error('메이플ID를 먼저 선택해주세요.');
    if(Date.now()-Date.parse(catalog.syncedAt)>=30*86400000)throw Error('30일 이상 지난 목록입니다. 목록을 갱신해주세요.');
    const prior=doc.ledgers.find(l=>l.connection===id && l.account===aid && l.world===name && l.active);
    if(prior)return prior.id;
    const present=world.characters.filter(c=>c.present);
    const selected=selection??present.filter(c=>c.level>=260).map(c=>c.id);
    if(selected.some(id=>!present.some(c=>c.id===id)))throw Error('캐릭터 목록을 다시 확인하세요.');
    const ledger={id:crypto.randomUUID(),connection:id,account:aid,world:name,active:true,
      name:[rowOf(doc,id).alias,account.alias,name].join(' · '),selected:[...new Set(selected)],balances:{},records:[]};
    doc.ledgers.push(ledger);account.mainWorld=name;catalog.selectedAccountId=aid;
    return ledger.id;
  },true);
}
export function unlink(ledger){
  return access(doc=>{
    const l=doc.ledgers.find(l=>l.id===ledger && l.active);
    if(!l)throw Error('등록된 월드를 찾지 못했습니다.');
    l.active=false;l.selected=[];
    const {account}=worldOf(doc,l.connection,l.account,l.world);
    if(account?.mainWorld===l.world)account.mainWorld=account.worlds.find(w=>w.present &&
      doc.ledgers.some(o=>o.active && o.account===l.account && o.connection===l.connection && o.world===w.name))?.name??null;
  },true);
}
export function selectCharacters(ledger,ids){
  return access(doc=>{
    const l=doc.ledgers.find(l=>l.id===ledger && l.active);
    if(!l)throw Error('월드 등록을 먼저 완료하세요.');
    const {world}=worldOf(doc,l.connection,l.account,l.world);
    if(ids.some(id=>!world?.characters.some(c=>c.present && c.id===id)))throw Error('최근 목록에서 캐릭터를 확인하세요.');
    l.selected=[...new Set(ids)];
  },true);
}
export function focus(id){
  return access(doc=>{if(!targets(doc).some(c=>c.id===id))throw Error('조회 대상을 확인하세요.');doc.focus=id;},true);
}
export async function readTarget(id,endpoint,signal,date){
  const {key,ocid,target}=await access(doc=>{
    const t=targets(doc).find(c=>c.id===id);
    if(!t)throw Error('등록된 월드의 조회 대상을 선택하세요.');
    const l=doc.ledgers.find(l=>l.id===t.ledger),{world}=worldOf(doc,l.connection,l.account,l.world);
    return {target:t,key:rowOf(doc,l.connection).key,ocid:world.characters.find(c=>c.id===id).providerId};
  });
  let payload;
  const readById=()=>nexonRead(endpoint+'?ocid='+encodeURIComponent(ocid)+(date?'&date='+encodeURIComponent(date):''),key,signal,id+'/'+endpoint);
  try{
    if(endpoint==='character/basic' && !date){
      signal?.throwIfAborted();
      const named=await lookupCharacterBasicByName(target.name,key).catch(()=>null);
      signal?.throwIfAborted();
      payload=named?.character_name===target.name&&named.world_name===target.world?named:await readById();
    }else payload=await readById();
  }
  catch(error){
    if(endpoint==='character/basic' && isMaintenance(error.code))await access(doc=>{
      const ledger=doc.ledgers.find(l=>l.id===target.ledger && l.active);
      if(!ledger)return unchanged;
      ledger.basicMaintenance??={};ledger.basicMaintenance[id]=true;
    },true);
    throw error;
  }
  if(endpoint==='character/basic' && !date){
    if(payload.character_name!==target.name || payload.world_name!==target.world)
      throw Error('캐릭터 이름 또는 월드가 변경되었습니다. 계정 목록을 갱신해주세요.');
    await access(doc=>{
      const ledger=doc.ledgers.find(l=>l.id===target.ledger && l.active && l.selected.includes(id));
      if(!ledger || rowOf(doc,ledger.connection).key!==key)throw Error('조회 대상이 변경되었습니다.');
      if(ledger.basicMaintenance)delete ledger.basicMaintenance[id];
      ledger.basic??={};
      const image=portraitUrl(payload.character_image)||portraitUrl(ledger.basic[id]?.image);
      const old=ledger.basic[id];
      const previousImage=portraitUrl(old?.image)!==image?portraitUrl(old?.image):portraitUrl(old?.previousImage);
      ledger.basic[id]={name:target.name,world:target.world,image,previousImage,level:payload.character_level??null,
        job:payload.character_class??null,date:payload.date??null,at:new Date().toISOString()};
    },true);
  }
  return payload;
}
export function portraitUrl(value){
  return typeof value==='string' && value.startsWith('https://open.api.nexon.com/static/maplestory/character/look/') ? value : '';
}
export async function refreshBossPortrait(id,force){
  return navigator.locks.request('mchrive-boss-portrait/'+generation+'/'+id,async()=>{
    const saved=await access(doc=>{
      const target=targets(doc).find(t=>t.id===id);
      return doc.ledgers.find(l=>l.id===target?.ledger)?.basic?.[id];
    });
    const age=Date.now()-Date.parse(saved?.at);
    if(!force && portraitUrl(saved?.image) && age>=0 && age<3600000)return;
    await readTarget(id,'character/basic');
  });
}
const recoveredPortraits=new Map();
export async function recoverPortrait(id){
  const day=new Date(Date.now()+9*3600000).toISOString().slice(0,10);
  const cacheKey=JSON.stringify([generation,id,day]);
  const state=recoveredPortraits.get(cacheKey)??{next:0,busy:false,retryCurrent:true};
  const ages=[1,2,3,4,5,6,7,14,30];
  if(state.busy || state.next>=ages.length)return;
  state.busy=true;
  recoveredPortraits.set(cacheKey,state);
  try{
  try{
    if(state.retryCurrent){
      await refreshBossPortrait(id,true);
      state.retryCurrent=false;
    }
  }catch{state.retryCurrent=true;}
  const {key,ocid,ledgerId,current,previous}=await access(doc=>{
    const t=targets(doc).find(c=>c.id===id);
    if(!t)throw Error('조회 대상을 확인하세요.');
    const ledger=doc.ledgers.find(l=>l.id===t.ledger);
    const {world}=worldOf(doc,ledger.connection,ledger.account,ledger.world);
    return {key:rowOf(doc,ledger.connection).key,ocid:world.characters.find(c=>c.id===id).providerId,
      ledgerId:ledger.id,current:ledger.basic?.[id]?.image,previous:ledger.basic?.[id]?.previousImage};
  });
  function saveAlternative(image){
    return access(doc=>{
      const ledger=doc.ledgers.find(l=>l.id===ledgerId && l.active && l.selected.includes(id));
      if(!ledger||rowOf(doc,ledger.connection).key!==key)return unchanged;
      const basic=(ledger.basic??={})[id]??={};
      if(basic.previousImage===image)return unchanged;
      basic.previousImage=image;
    },true);
  }
  while(state.next<ages.length){
    const days=ages[state.next];
    const date=new Date(Date.parse(day)-86400000*days).toISOString().slice(0,10);
    let row;
    try{row=await nexonRead('character/basic?'+new URLSearchParams({ocid,date}),key,undefined,id+'/character/basic');}
    catch(error){
      if(error.code==='OPENAPI00009'||error.code==='OPENAPI00004'){state.next++;continue;}
      return;
    }
    state.next++;
    const image=portraitUrl(row.character_image);
    if(!image||image===current||image===previous)continue;
    await saveAlternative(image);
    break;
  }
  }finally{state.busy=false;}
}
function equipmentTarget(doc,id){
  const t=targets(doc).find(c=>c.id===id);
  if(!t)return null;
  const l=doc.ledgers.find(l=>l.id===t.ledger);
  const {world}=worldOf(doc,l.connection,l.account,l.world);
  return {key:[l.connection,l.account,id].join(':'),provider:world.characters.find(c=>c.id===id).providerId};
}
function readSets(id,date){
  return readTarget(id,'character/set-effect',AbortSignal.timeout(5000),date).then(setSnapshot).catch(()=>undefined);
}
export async function refreshEquipmentExtras(target,checkedAt){
  const id=target.split(':').at(-1);
  const [payload,sets]=await Promise.all([
    readTarget(id,'character/android-equipment',AbortSignal.timeout(5000)).catch(()=>null),
    readSets(id)
  ]);
  await access(doc=>{
    const book=doc.equipmentHistory?.[target];
    if(!book||book.checkedAt!==checkedAt||equipmentTarget(doc,id)?.key!==target)return unchanged;
    const saved=attachSets(book,checkedAt,sets);
    if(!payload||!('android_name' in payload))return saved?true:unchanged;
    book.android=commonEquipment('안드로이드',payload.android_name,payload.android_icon);
    book.androidAt=Date.now();
  },true);
}
// Dated lookups must never enter the live gear cache or update the journal.
export async function equipmentOnDay(target,date){
  const id=target.split(':').at(-1);
  const [payload,sets]=await Promise.all([readTarget(id,'character/item-equipment',undefined,date),readSets(id,date)]);
  const active=Number(payload?.preset_no);
  const temp={};
  if(!recordEquipment(temp,target,payload,[1,2,3].includes(active)?active:null,Date.parse(date+'T00:00:00+09:00')))return null;
  const book=temp.equipmentHistory[target];
  attachSets(book,book.checkedAt,sets);
  return book;
}
// Share the same successful observation with hunting, liberation and equipment history.
const equipmentReads=new Map();
export async function readEquipment(id,signal,refresh=false){
  const target=await access(doc=>equipmentTarget(doc,id));
  if(!target)throw Error('등록된 월드의 조회 대상을 선택하세요.');
  signal?.throwIfAborted();
  const scope=JSON.stringify([generation,target.key,target.provider]);
  const now=Date.now();
  for(const [key,e] of equipmentReads)if(!e.pending&&e.until<=now)equipmentReads.delete(key);
  let entry=equipmentReads.get(scope);
  if(!entry||(!entry.pending&&refresh)){
    entry={pending:true,until:0};equipmentReads.set(scope,entry);
    entry.value=readTarget(id,'character/item-equipment').then(async payload=>{
      const analysis=await growthDomain('equipment',payload);
      const checkedAt=new Date();entry.until=checkedAt.getTime()+300000;
      const equipped=payload.item_equipment??(analysis.active===null?null:payload['item_equipment_preset_'+analysis.active]);
      const weapon=Array.isArray(equipped)?equipped.find(item=>item?.item_equipment_slot==='무기')?.item_name:null;
      // History failures must not interrupt the pendant monitor or weapon lookup.
      const recorded=await access(doc=>{
        const current=equipmentTarget(doc,id);
        if(current?.key!==target.key||current.provider!==target.provider)return unchanged;
        return recordEquipment(doc,target.key,payload,analysis.active,checkedAt.getTime())?true:unchanged;
      },true).catch(()=>false);
      if(!recorded)entry.until=0;
      return {...analysis,recorded,checkedAt:checkedAt.toISOString(),weapon:typeof weapon==='string'?weapon.trim()||null:null};
    }).catch(error=>{
      if(equipmentReads.get(scope)===entry)equipmentReads.delete(scope);
      throw error;
    }).finally(()=>{entry.pending=false;});
  }
  const result=await entry.value;
  signal?.throwIfAborted();
  return result;
}
export async function observe(reading){
  if(!reading?.source || reading.error || reading.status==='판독 중')return;
  await loadLedger();
  const changed=await access(doc=>recordReading(doc,reading)?true:unchanged,true);
  if(changed&&typeof window!=='undefined')reportFeature('asset');
  return changed;
}
export async function confirmAssetReading(reading,confirmed){
  await loadLedger();
  return access(doc=>{
    if(!doc.ledgers.some(l=>l.active&&(l.name===confirmed.account||l.id===confirmed.account)))
      addGroup(doc,confirmed.account,confirmed.name);
    else if(doc.ledgers.some(l=>l.active&&!l.connection&&l.name===confirmed.account))
      addGroup(doc,confirmed.account,confirmed.name);
    recordReading(doc,{...reading,confirmed});
  },true);
}
export async function assetReport(filters){await loadLedger();return access(doc=>report(doc,filters));}
export function registerNicknameImage(accountId,nickname,image,key,previousAccount,previousName){
  if(!key || !image?.startsWith('data:image/png;base64,') || image.length>200000)throw Error('보정할 닉네임 이미지를 다시 확인해 주세요.');
  return access(doc=>{
    const ledger=doc.ledgers.find(l=>l.id===accountId && l.active);
    if(!ledger)throw Error('보정할 계정을 선택해 주세요.');
    const characters=ledger.characters??=[];
    let character=characters.find(c=>c.active!==false && c.nickname===nickname);
    if(ledger.connection){
      const {world}=worldOf(doc,ledger.connection,ledger.account,ledger.world);
      const source=world?.characters.find(c=>c.present && c.name===nickname && ledger.selected.includes(c.id));
      if(!source)throw Error('조회 대상 캐릭터를 선택해 주세요.');
      if(!character){character={id:'api:'+source.id,account_id:ledger.id,api_character_id:source.id,nickname,active:true};characters.push(character);}
    }
    if(!character)throw Error('등록된 캐릭터를 선택해 주세요.');
    for(const l of doc.ledgers)for(const c of l.characters??[]){
      if(c===character || l.id!==previousAccount || c.nickname!==previousName)continue;
      if(c.hud_keys?.includes(key))c.hud_keys=c.hud_keys.filter(v=>v!==key);
      if(c.nickname_images?.includes(image))c.nickname_images=c.nickname_images.filter(v=>v!==image);
    }
    if(!(character.hud_keys??=[]).includes(key))character.hud_keys.push(key);
    if(!(character.nickname_images??=[]).includes(image))character.nickname_images.push(image);
  },true);
}
export function assetGroup(name,nickname){return access(doc=>addGroup(doc,name,nickname),true);}
export function assetSettings(options){return access(doc=>settings(doc,options),true);}
export async function assetEdit(action,key,values){await loadLedger();return access(doc=>editMeasurement(doc,action,key,values),true);}
export async function assetCsv(filters){return exportCsv((await assetReport()).measurements,filters);}
const kstDay=ms=>new Date(ms+32400000).toISOString().slice(0,10);
const seenMaintenance=new Set();
export async function refresh(id,automatic=false){
  if(!automatic){
    const missing=await access(doc=>rowOf(doc,id).needsKey===true);
    if(missing){
      const previous=(await readProfile('restore'))?.previous;
      const local=typeof previous==='string'?await recordCall(previous,'account'):null;
      const doc=await readProfile(1),row=rowOf(doc,id);
      const key=await matchingKey(doc,row,local);
      if(!key)throw Error('일치하는 이전 키가 없어요. 연결 관리 → 이름·키 수정에서 같은 계정의 키를 입력하세요.');
      await save(id,row.alias,key);
      return {ok:true};
    }
  }
  return navigator.locks.request('mchrive-account-refresh-'+id,async()=>{
    const {key,lastSuccessAt,lastTestAt,lastTestOk,errorCode}=await access(doc=>rowOf(doc,id));
    if(!key)return;
    const now=Date.now(),last=Date.parse(lastTestAt);
    if(automatic){
      const maintenance=isMaintenance(errorCode);
      if(maintenance && seenMaintenance.has(id) && now-Date.parse(lastTestAt)<60000)return;
      if(!maintenance && (!lastSuccessAt || kstDay(Date.parse(lastSuccessAt))>=kstDay(now) ||
        (lastTestOk===false && Number.isFinite(last) && kstDay(last)===kstDay(now) && now>=last && now-last<1800000)))return;
    }
    RuntimePolicy.requireApi();
    let status,payload;
    try{payload=await nexonRead('character/list',key,undefined,id);status=200;}
    catch(e){status=e.status??-3;payload={error:{name:e.code}};}
    const at=new Date(Date.now()).toISOString(),tag=await keyTag(key);
    return access(doc=>{
      if(!doc.rows.some(r=>r.id===id && r.key===key))return;
      const result=domain('response',{include:true,at,status,payload,messages:nexonErrors});
      if(result.ok){
        const accounts=result._accounts.map(([id,chars])=>({id,characters:chars.map(([provider_id,name,world,job,level])=>({provider_id,name,world,job,level}))}));
        doc.catalogs[id]=domain('sync',{old:doc.catalogs[id]??{},tag,at,accounts});delete result._accounts;
      }
      doc.rows=domain('save',{op:'test',rows:doc.rows,id,result}).rows;
      if(isMaintenance(result.errorCode))seenMaintenance.add(id);
      else seenMaintenance.delete(id);
      return result;
    },true);
  });
}
export async function due(){
  if(!['screen_stop','normal'].includes(RuntimePolicy.mode()))return;
  const ids=await access(doc=>doc.rows.filter(r=>r.lastSuccessAt || isMaintenance(r.errorCode)).map(r=>r.id));
  for(const id of ids)await refresh(id,true);
}
export async function prepareFirstSetup(alias,key){
  key=key.trim();
  const saveInput=rows=>({op:'save',rows,alias,key,id:rows.find(row=>row.key===key&&!row.lastSuccessAt)?.id??null});
  await access(doc=>domain('save',saveInput(doc.rows)));
  const payload=await nexonRead('character/list',key);
  const at=new Date().toISOString();
  const result=domain('response',{include:true,at,status:200,payload,messages:nexonErrors});
  if(!result.ok)throw Error(result.message);
  if(!result.characterCount)throw Error('이 키로 조회할 수 있는 캐릭터가 없습니다.');
  const accounts=result._accounts.map(([id,items])=>({id,characters:items.map(([provider_id,name,world,job,level])=>({provider_id,name,world,job,level}))}));
  delete result._accounts;
  const tag=await keyTag(key);
  const catalog=domain('sync',{old:{},tag,at,accounts});
  return {accounts:domain('public',catalog).accounts,finish(ids,tier,pendant){
    return access(doc=>{
      const changed=domain('save',saveInput(doc.rows)),id=changed.id;
      const chosen=new Set(ids);
      if(!chosen.size||!['none','red','black'].includes(tier))throw Error('캐릭터와 MVP 등급을 선택해주세요.');
      let target='';
      for(const account of catalog.accounts)for(const world of account.worlds){
        const selected=world.characters.filter(c=>chosen.has(c.id)).map(c=>c.id);
        if(!selected.length)continue;
        selected.forEach(c=>chosen.delete(c));
        if(selected.includes(pendant))target=[id,account.id,pendant].join(':');
        catalog.selectedAccountId??=account.id;
        account.mainWorld??=world.name;
        doc.ledgers.push({id:crypto.randomUUID(),connection:id,account:account.id,world:world.name,active:true,name:[alias.trim(),account.alias,world.name].join(' · '),selected,balances:{},records:[]});
      }
      if(chosen.size||(tier==='red'&&!target))throw Error('선택한 캐릭터를 다시 확인해주세요.');
      doc.catalogs[id]=catalog;
      doc.rows=domain('save',{op:'test',rows:changed.rows,id,result}).rows;
      const growth=doc.growth??={};
      (growth.mvp??={})[id]={tier,target:tier==='red'?target:''};
    },true);
  }};
}

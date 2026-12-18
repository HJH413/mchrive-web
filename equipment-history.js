import {kstDay} from './boss-ledger.js';
import {validSets} from './equipment-sets.js';

const text=value=>typeof value==='string'||typeof value==='number'?String(value).trim():'';
const names={
  str:'STR',dex:'DEX',int:'INT',luk:'LUK',max_hp:'HP',max_mp:'MP',attack_power:'공격력',magic_power:'마력',
  armor:'방어력',speed:'이동속도',jump:'점프력',boss_damage:'보스 데미지',ignore_monster_armor:'방어율 무시',
  all_stat:'올스탯',damage:'데미지',equipment_level_decrease:'착용 레벨 감소',max_hp_rate:'HP%',max_mp_rate:'MP%',attack_speed:'공격속도',base_equipment_level:'요구 레벨',critical_damage:'크리티컬 데미지',critical_rate:'크리티컬 확률',equipment_level_increase:'레벨 증가'
};
function options(data){
  return Object.entries(names).flatMap(([k,label])=>{
    const value=text(data?.[k]);
    const percent=['boss_damage','ignore_monster_armor','all_stat','damage','critical_damage','critical_rate'].includes(k);
    return value&&value!=='0'?[label+' '+value+(percent&&!value.endsWith('%')?'%':'')]:[];
  }).join(' · ');
}
function potential(row,prefix){
  const grade=text(row[prefix+'potential_option_grade']);
  const lines=[1,2,3].map(k=>text(row[prefix+'potential_option_'+k])).filter(Boolean);
  return lines.length?[grade||'등급 미확인',...lines].join(' / '):grade;
}
function group(slot){
  const key=slot.replace(/\s/g,'');
  if(/^(특수(스킬)?반지[12]?|반지[56])$/.test(key))return '특수반지';
  if(/^반지[1-4]?$/.test(key))return '반지';
  if(/^(펜던트|팬던트|목걸이)[12]?$/.test(key))return '펜던트';
  return slot;
}
function itemIcon(value){
  if(typeof value!=='string'||value.length>4096)return '';
  try{
    const url=new URL(value);
    if(url.origin==='https://open.api.nexon.com'&&!url.username&&!url.password&&
      url.pathname.startsWith('/static/maplestory/')&&!url.pathname.endsWith('/'))return url.href;
  }catch{ /* Unknown image sources are not persisted. */ }
  return '';
}
function item(row){
  const level=Number(row?.special_ring_level);
  const slot=group(text(row?.item_equipment_slot)),name=text(row?.item_name);
  if(!slot||!name)return null;
  const stats={
    '특수반지 레벨':level>0?String(level):'',
    '스타포스':text(row.starforce),'잠재능력':potential(row,''),'에디셔널 잠재능력':potential(row,'additional_'),
    '기본 옵션':options(row.item_base_option),'익셉셔널 옵션':options(row.item_exceptional_option),'추가옵션':options(row.item_add_option),'주문서 강화':text(row.scroll_upgrade),'주문서 옵션':options(row.item_etc_option),
    '남은 강화':text(row.scroll_upgradeable_count),'복구 가능':text(row.scroll_resilience_count),'황금망치':text(row.golden_hammer_flag),
    '스타포스 옵션':options(row.item_starforce_option),'소울':[row.soul_name,row.soul_option].map(text).filter(Boolean).join(' · '),
    '가위 횟수':text(row.cuttable_count),'합계 옵션':options(row.item_total_option)
  };
  return {slot,name,icon:itemIcon(row.item_icon),shape:itemIcon(row.item_shape_icon),stats:Object.fromEntries(Object.entries(stats).filter(([,v])=>v))};
}

// IDs are local indexes of observed equipment configurations, not physical item IDs.
// Keep repeated IDs: two identical rings must never collapse into a single ring.
const fingerprint=i=>JSON.stringify([i.slot,i.name,Object.entries(i.stats).sort(([a],[b])=>a.localeCompare(b))]);
function validSlots(items){
  const counts=new Map();
  for(const i of items){
    if(!i)return false;
    const count=(counts.get(i.slot)??0)+1;
    if(count>(i.slot==='반지'?4:(i.slot==='펜던트'||i.slot==='특수반지')?2:1))return false;
    counts.set(i.slot,count);
  }
  return true;
}
export function commonEquipment(slot,name,icon){
  return text(name)?{slot,name:text(name),icon:itemIcon(icon),stats:{}}:null;
}
function presetTitle(title,n,active){
  if(!title)return null;
  const selected=Number(title.preset_no)||active;
  const row=title['title_preset_'+n]??(n===selected?title:null);
  if(!row)return null;
  const name=text(row.title_name),shape=text(row.title_shape_name);
  if(!name&&!shape)return null;
  const value=commonEquipment('칭호',name||shape,itemIcon(row.title_icon)||row.title_shape_icon);
  const description=text(name?row.title_description:row.title_shape_description);
  if(description)value.stats['설명']=description;
  if(shape&&shape!==name)value.stats['외형']=shape;
  for(const [label,date] of [['칭호 만료',row.date_expire],['효과 만료',row.date_option_expire]]){
    if(date==='expired')value.stats[label]='만료됨';
    else if(text(date)&&Number.isFinite(Date.parse(date)))value.stats[label]=new Date(Date.parse(date)+9*3600000).toISOString().slice(0,16).replace('T',' ');
  }
  return value;
}
export function recordEquipment(doc,key,payload,active,at){
  if(!payload)return false;
  const batches=[];
  for(const n of [1,2,3]){
    const rows=n===active&&Array.isArray(payload.item_equipment)&&payload.item_equipment.length
      ?payload.item_equipment:payload['item_equipment_preset_'+n];
    if(!Array.isArray(rows)||!rows.length)continue;
    const items=rows.map(item);
    if(validSlots(items))batches.push({n,items,rows});
  }
  if(!batches.length)return false;
  const book=(doc.equipmentHistory??={})[key]??={items:[],presets:{},checkedAt:0,active:null};
  if(book.checkedAt>at)return false;
  const ids=new Map(book.items.map((i,index)=>[fingerprint(i),index]));
  for(const {n,items,rows} of batches){
    const preset=book.presets[n]??={entries:[],checkedAt:0};
    preset.title=presetTitle(payload.title,n,active);
    // Position is for rendering only. Compare the sorted multiset of IDs below.
    const layout={};
    const refs=items.map((i,index)=>{
      const match=fingerprint(i);
      if(!ids.has(match))ids.set(match,book.items.push(i)-1);
      const id=ids.get(match);
      if(i.icon)book.items[id].icon=i.icon;
      if(i.shape)book.items[id].shape=i.shape;
      if(i.slot==='반지'||i.slot==='펜던트'){
        const position=text(rows[index].item_equipment_slot).match(/[1-4]$/)?.[0]??'1';
        layout[i.slot+position]=id;
      }
      return id;
    }).sort((a,b)=>a-b);
    appendObservation(book.items,preset.entries,{at,refs,layout});
    preset.checkedAt=at;
  }
  delete book.title;
  book.active=active??null;
  book.checkedAt=at;
  return true;
}
export function validEquipmentBook(book){
  const time=t=>Number.isSafeInteger(t)&&t>0&&t<8640000000000000;
  function validLayout(e){
    if(e.layout===undefined)return true;
    if(!e.layout||typeof e.layout!=='object'||Array.isArray(e.layout))return false;
    const available=[...e.refs];
    return Object.entries(e.layout).every(([slot,id])=>{
      const index=available.indexOf(id);
      if(index<0||!/^(반지[1-4]|펜던트[12])$/.test(slot)||slot.slice(0,-1)!==book.items[id].slot)return false;
      available.splice(index,1);
      return true;
    });
  }
  function validCommon(value,slot){
    return value==null||(value.slot===slot&&typeof value.name==='string'&&itemIcon(value.icon)===value.icon&&
      value.stats&&typeof value.stats==='object'&&!Object.keys(value.stats).length&&!value.shape);
  }
  function validTitle(value){
    if(value==null)return true;
    return value.slot==='칭호'&&typeof value.name==='string'&&typeof value.icon==='string'&&itemIcon(value.icon)===value.icon&&
      !value.shape&&value.stats&&typeof value.stats==='object'&&!Array.isArray(value.stats)&&
      Object.entries(value.stats).every(([k,v])=>['설명','외형','칭호 만료','효과 만료'].includes(k)&&typeof v==='string');
  }
  return validCommon(book?.title,'칭호')&&validCommon(book?.android,'안드로이드')&&
    (book?.androidAt===undefined||time(book.androidAt))&&time(book?.checkedAt)&&[1,2,3,null].includes(book.active)&&Array.isArray(book.items)&&
    book.items.every(i=>i&&typeof i.name==='string'&&typeof i.slot==='string'&&typeof i.icon==='string'&&
      (!i.icon||itemIcon(i.icon)===i.icon)&&(i.shape===undefined||itemIcon(i.shape)===i.shape)&&i.stats&&typeof i.stats==='object'&&!Array.isArray(i.stats)&&Object.values(i.stats).every(s=>typeof s==='string'))&&
    book.presets&&typeof book.presets==='object'&&!Array.isArray(book.presets)&&Object.keys(book.presets).length>0&&
    Object.entries(book.presets).every(([n,p])=>/^[123]$/.test(n)&&time(p?.checkedAt)&&validTitle(p.title)&&Array.isArray(p.entries)&&p.entries.length&&
      p.entries.every(e=>time(e?.at)&&(e.sets===undefined||validSets(e.sets))&&Array.isArray(e.refs)&&e.refs.length&&e.refs.every(i=>Number.isInteger(i)&&i>=0&&i<book.items.length)&&validSlots(e.refs.map(id=>book.items[id]))&&validLayout(e)));
}

export function changedStats(before,after){
  const a=before?.stats??{},b=after?.stats??{};
  return [...new Set([...Object.keys(a),...Object.keys(b)])].filter(k=>{
    // Older records can lack a ring level. Only compare two observed levels.
    if(k==='특수반지 레벨'&&!(Number(a[k])>0&&Number(b[k])>0))return false;
    return a[k]!==b[k];
  });
}
// Exact matches have already been removed. Minimize replacements, then changed
// attributes across the whole group (at most four rings), independent of slot order.
function closest(left,right){
  if(!left.length)return {cost:0,pairs:right.map(b=>[null,b])};
  const [a,...rest]=left;
  let best;
  for(let i=left.length>right.length?-1:0;i<right.length;i++){
    const b=right[i]??null;
    const tail=closest(rest,right.filter((_,j)=>j!==i));
    const cost=tail.cost+(!b?0:a.name===b.name?changedStats(a,b).length:100);
    if(!best||cost<best.cost)best={cost,pairs:[[a,b],...tail.pairs]};
  }
  return best;
}
export function compareEquipment(items,previous,current){
  const left=[...previous],right=[];
  for(const id of current){
    const index=left.indexOf(id);
    if(index<0)right.push(id);
    else left.splice(index,1);
  }
  const slots=new Set([...left,...right].map(id=>items[id].slot));
  return [...slots].flatMap(slot=>{
    const select=ids=>ids.map(id=>items[id]).filter(i=>i.slot===slot);
    return matchSlot(slot,select(left),select(right)).filter(pair=>pair.type!=='동일');
  });
}

function matchSlot(slot,left,right){
  return closest(left,right).pairs.map(([before,after])=>({
    slot,before,after,type:!before?'장착':!after?'해제':before.name!==after.name?'교체':
      changedStats(before,after).length?'옵션 변경':'동일'
  }));
}

// Preserve the first observation time when a level is filled in. A missing
// response must not erase a known level or hide the next actual upgrade.
function appendObservation(items,entries,next){
  const previous=entries.at(-1);
  if(!previous){entries.push(next);return;}
  if(previous.refs.join()===next.refs.join()){
    entries[entries.length-1]={...previous,...next,at:previous.at};
    return;
  }
  const missing=next.refs.filter(id=>!items[id].stats['특수반지 레벨']&&!previous.refs.includes(id));
  let current=next;
  for(const id of missing){
    const item=items[id];
    const candidates=previous.refs.filter(old=>items[old].stats['특수반지 레벨']&&
      !current.refs.includes(old)&&items[old].slot===item.slot&&items[old].name===item.name&&
      !changedStats(items[old],item).length);
    if(candidates.length!==1||next.refs.indexOf(id)!==next.refs.lastIndexOf(id))continue;
    const replace=ref=>ref===id?candidates[0]:ref;
    current={...current,refs:current.refs.map(replace).sort((a,b)=>a-b)};
    if(current.layout)current.layout=Object.fromEntries(Object.entries(current.layout).map(([key,ref])=>[key,replace(ref)]));
  }
  if(compareEquipment(items,previous.refs,current.refs).length)entries.push(current);
  else entries[entries.length-1]={...previous,...current,at:previous.at};
}

// Read old books without rewriting the user's saved history.
export function equipmentEntries(items,entries){
  const visible=[];
  for(const entry of entries)appendObservation(items,visible,entry);
  return visible;
}

export function isSkillRing(item){
 return item&&(Number(item.stats['특수반지 레벨'])>0||['예비특수반지','SKILLRING','특수반지'].includes(item.slot.replace(/\s/g,''))||/^(리스트레인트|컨티뉴어스)링$/.test(item.name.replace(/\s/g,'')))
}

// The calendar records replacements at the time they were first observed.
// A refresh can report the same change in several presets. Keep the highest
// multiplicity in any one preset so two identical rings still count twice.
export function equipmentCalendar(books,roster){
  const days={};
  for(const {key} of roster){
    const book=books?.[key];
    if(!book)continue;
    const items=book.items.map(item=>isSkillRing(item)?{...item,slot:'특수 반지'}:item);
    const seen=new Map();
    for(const {entries} of Object.values(book.presets)){
      for(let i=1;i<entries.length;i++){
        const {at,refs}=entries[i],counts=new Map();
        for(const {slot,before,after,type} of compareEquipment(items,entries[i-1].refs,refs)){
          if(type!=='교체')continue;
          const id=JSON.stringify([at,slot,before.name,after.name]);
          const count=(counts.get(id)??0)+1;
          counts.set(id,count);
          if(count<=(seen.get(id)??0))continue;
          seen.set(id,count);
          (days[kstDay(at)]??=[]).push({key,at,slot,before:before.name,after:after.name});
        }
      }
    }
  }
  for(const rows of Object.values(days))rows.sort((a,b)=>a.at-b.at);
  return days;
}

// Match individual occurrences, even when two identical rings have the same ID.
// Return both sides so each inventory can retain its original slot order.
export function pairSnapshots(previous,current){
  const left=[...previous],right=[],same=[];
  for(const after of current){
    const key=fingerprint(after);
    const i=left.findIndex(before=>fingerprint(before)===key);
    if(i===-1)right.push(after);
    else same.push({slot:after.slot,before:left.splice(i,1)[0],after,type:'동일'});
  }
  const slots=new Set([...left,...right].map(item=>item.slot));
  const remaining=[...slots].flatMap(slot=>matchSlot(slot,left.filter(i=>i.slot===slot),right.filter(i=>i.slot===slot)));
  return [...remaining.filter(p=>p.type!=='동일'),...remaining.filter(p=>p.type==='동일'),...same];
}

// KST calendar dates, clamping e.g. March 31 to February 28/29.
export function comparisonDates(now){
  const today=new Date(now+9*3600000);
  const day=d=>new Date(d).toISOString().slice(0,10);
  const y=today.getUTCFullYear(),m=today.getUTCMonth();
  const end=new Date(Date.UTC(y,m,0)).getUTCDate();
  return {yesterday:day(+today-86400000),week:day(+today-7*86400000),
    month:day(Date.UTC(y,m-1,Math.min(today.getUTCDate(),end)))};
}

// Compare consecutive observations of one preset, ignoring unrelated slots.
export function slotHistory(items,entries,slot){
  const events=[];
  let previous=[];
  for(const {at,refs} of entries){
    const current=slot?refs.filter(id=>items[id].slot===slot):refs;
    const initial=at===entries[0].at;
    const changes=initial?[]:compareEquipment(items,previous,current);
    if((initial&&current.length)||changes.length)events.push({at,refs:current,changes});
    previous=current;
  }
  return events;
}

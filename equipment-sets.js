// The set-effect endpoint describes the equipped preset only. Never attach it
// to an inactive preset, even when the same item is present in both.
const countOk=n=>Number.isInteger(n)&&n>=0&&n<=100;
const textOk=s=>typeof s==='string'&&s.length>0&&s.length<=2000;
export function validSets(sets){
  return Array.isArray(sets)&&sets.length<=100&&sets.every(s=>
    textOk(s?.name)&&countOk(s.count)&&Array.isArray(s.effects)&&s.effects.length<=100&&
    s.effects.every(e=>countOk(e?.level)&&e.level>0&&e.level<=s.count&&textOk(e.option)));
}

// Pet sets can have arbitrary names and no pet flag. Only show recognized gear families.
const gearFamily=/에테르넬|아케인셰이드|앱솔랩스|루타비스|제네시스|데스티니|보스장신구|칠흑|여명의보스|광휘의보스|여제|펜살리르|네크로|반레온|여제의|블랙세트|카루타|트레져|마이스터|타일런트|베라드|시드링|장신구세트|메이플세트/;
const isGear=name=>gearFamily.test(name.replace(/\s/g,''))&&!/펫|쁘띠|포니/.test(name);

export function setSnapshot(payload){
  if(!Array.isArray(payload?.set_effect))return;
  const sets=[];
  for(const row of payload.set_effect){
    if(!textOk(row?.set_name)||!isGear(row.set_name))continue;
    if(!Array.isArray(row.set_effect_info)||row.total_set_count==null)return;
    sets.push({
      name:row.set_name.trim(),count:Number(row.total_set_count),
      effects:row.set_effect_info.map(e=>({level:Number(e?.set_count),option:e?.set_option?.trim?.()}))
    });
  }
  return validSets(sets)?sets:undefined;
}

export function attachSets(book,checkedAt,sets){
  if(!sets||!book?.active||book.checkedAt!==checkedAt)return false;
  const preset=book.presets[book.active];
  if(!preset||preset.checkedAt!==checkedAt)return false;
  preset.entries.at(-1).sets=sets;
  return true;
}

// One member per set slot, including the alternative books, hearts and emblems.
const pitched='칠흑의 보스 세트';
const members=['루즈컨트롤머신마크','마력이깃든안대','커맨더포스이어링','몽환의벨트',
  '고통의근원','거대한공포','창세의뱃지'];
function pitchedMembers(items){
  const found=new Map();
  for(const {name} of items){
    const key=name.replace(/\s/g,'');
    if(members.includes(key))found.set(key,name);
    else if(key.startsWith('미트라의분노'))found.set('엠블렘',name);
    else if(key.includes('저주받은')&&key.includes('마도서'))found.set('마도서',name);
    else if(['블랙하트','컴플리트언더컨트롤'].includes(key))found.set('심장',name);
  }
  return found;
}
// Per-tier additions, not cumulative stats. Use only for labeled estimates.
function estimate(count){
  const extras=['보스 데미지 +10%','방어력 +250 · 방어율 무시 +10%','크리티컬 데미지 +5%',
    '보스 데미지 +10%','방어율 무시 +10%','크리티컬 데미지 +5%',
    '보스 데미지 +10%','크리티컬 데미지 +5%','보스 데미지 +10%'];
  return {name:pitched,count,effects:extras.slice(0,Math.max(0,count-1)).map((extra,i)=>{
    const n=i<2?10:i===8?20:15;
    return {level:i+2,option:'올스탯 +'+n+' · 최대 HP +'+n*25+' · 공격력/마력 +'+n+' · '+extra};
  })};
}
const dawn='여명의 보스 세트';
const dawnItems=['여명의가디언엔젤링','트와일라이트마크','에스텔라이어링','데이브레이크펜던트'];
const armor=['에테르넬','아케인셰이드','앱솔랩스'];
function family(name){
  const key=name.replace(/\s/g,'');
  if(key.startsWith('칠흑'))return pitched;
  if(key.startsWith('여명의보스'))return dawn;
  return armor.find(a=>key.startsWith(a))??name;
}
function equipmentGroups(items){
  const groups=new Map([[pitched,pitchedMembers(items)],[dawn,new Map()]]);
  for(const name of armor)groups.set(name,new Map());
  const weapon=items.find(i=>i.slot==='무기');
  for(const i of items){
    const key=i.name.replace(/\s/g,'');
    if(dawnItems.includes(key))groups.get(dawn).set(key,i.name);
    const set=armor.find(a=>key.startsWith(a));
    if(set)groups.get(set).set(i.slot,i.name);
  }
  if(weapon&&/^(제네시스|데스티니)/.test(weapon.name)){
    for(const name of armor){
      const group=groups.get(name);
      if(group.size>=3&&!group.has('무기'))group.set('무기',weapon.name);
    }
  }
  return groups;
}

function collect(board){
  const groups=equipmentGroups(board.items);
  const sets=new Map();
  for(const set of board.entry.sets??[]){
    if(isGear(set.name))sets.set(family(set.name),set);
  }
  for(const [name,group] of groups){
    if(!group.size||sets.has(name))continue;
    const count=group.size;
    const info=name===pitched?estimate(count):{name,count,effects:[]};
    sets.set(name,{...info,estimated:true});
  }
  return {sets,groups};
}

const added=(list,other)=>list.filter(a=>!other.some(b=>a.level===b.level&&a.option===b.option));
export function compareSets(before,after){
  const a=collect(before),b=collect(after);
  const result=[];
  for(const key of new Set([...b.sets.keys(),...a.sets.keys()])){
    const old=a.sets.get(key),now=b.sets.get(key);
    const from=old?.count??(before.entry.sets||a.groups.has(key)?0:null);
    const to=now?.count??(after.entry.sets||b.groups.has(key)?0:null);
    if(Math.max(from??0,to??0)<2)continue;
    const estimated=!!(old?.estimated||now?.estimated);
    const left=old?.effects??[],right=now?.effects??[];
    // Different descriptions across API and estimates are not a change.
    const gained=from===null?[]:estimated?right.filter(e=>e.level>from):added(right,left);
    const lost=to===null?[]:estimated?left.filter(e=>e.level>to):added(left,right);
    const previous=a.groups.get(key)??new Map(),current=b.groups.get(key)??new Map();
    const itemDiff=(group,other)=>[...group].filter(([id])=>!other.has(id)).map(([,v])=>v);
    const changed=from!==null&&to!==null&&(from!==to||!!gained.length||!!lost.length);
    result.push({name:armor.includes(key)?key+' 세트':key,from,to,gained,lost,estimated,changed,
      effects:right,addedItems:itemDiff(current,previous),removedItems:itemDiff(previous,current)});
  }
  return result.sort((a,b)=>Number(b.changed)-Number(a.changed));
}

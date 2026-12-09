export const events={fountain:'파운틴 종료 임박',janus:'야누스 종료 임박',booster:'부스터 종료 임박',rune:'룬 등장',
  meso:'메소 회수',hunting_stop:'사냥 멈춤',minimap_missing:'미니맵 감지 불가',buff_main_exp:'경험치 버프 종료 임박',
  buff_extra_exp:'추가 경험치 버프 종료 임박',buff_meso_item:'메소·아이템 버프 종료 임박',buff_exp_potion:'경험 축적 비약 종료 임박',
  buff_meso_potion:'재물 축적 비약 종료 임박',buff_hunting:'사냥 버프 종료 임박',hunting_preset:'사냥 장비 프리셋 확인',
  missing_buff:'사냥 버프 확인',missing_pendant:'정령의 펜던트 확인'};
export const numbers=Object.fromEntries(Object.keys(events).map((k,i)=>[k,String(i+1).padStart(2,'0')]));
export const detectorRules=['rune','booster','fountain','janus','hunting_stop'];
export const stopDefaults={enabled:true,repeat_count:0,repeat_interval:5};
export const slots=['main_exp','sub_exp','vip_exp','monster_park','union_luck','union_wealth','exp_potion','meso_potion'];
export const slotLabels=['메인 경험치','추가 경험치','VIP 쿠폰','익스트림 골드','유니온의 행운','유니온의 부','경험 축적 비약','재물 축적 비약'];
export const slotSounds=['buff_main_exp','buff_extra_exp','buff_extra_exp','buff_hunting','buff_meso_item','buff_meso_item','buff_exp_potion','buff_meso_potion'];
export const timerOptions={sound:'voice:06',volume:100,repeat_count:1,repeat_interval:3,auto_restart:false,voice_event:'custom',alert_before:5};
export const female='c10ba000000000000000000000000001',male='c10ba000000000000000000000000002';
export function newTimer(name,duration,id=crypto.randomUUID(),options={}){
  return {name,duration,id,options:{...timerOptions,...options}};
}
export function defaults(){
  return {rules:{hunting_stop:{...stopDefaults},rune:{enabled:true,repeat_count:3,repeat_interval:3,repeat_until_gone:false},
    booster:{enabled:true,repeat_count:3,repeat_interval:1,rune_link:true,target:2,stop_at_target:true},
    fountain:{enabled:true,alert_before:5,repeat_count:3,repeat_interval:1},janus:{enabled:true,alert_before:5,repeat_count:3,repeat_interval:1},
    buffs:{alert_before:5,merge_window:5,repeat_count:1,repeat_interval:3,required:[...slots]}},
    meso:'meso',enabled:true,auto:false,timers:[newTimer('개인 타이머',30,'personal'),newTimer('메소 회수',90,'meso',{voice_event:'meso',sound:'voice:05'})],
    master:80,muted:false,popups:true,pack:female,packs:[],sounds:[],
    bindings:Object.fromEntries(Object.keys(events).map(k=>[k,{sound:'voice:'+numbers[k],volume:100}]))};
}
const string=v=>typeof v==='string' && !!v;
const bool=v=>typeof v==='boolean';
const integer=(n,a,b)=>Number.isInteger(n) && n>=a && n<=b;
function requireValue(valid,message){if(!valid)throw Error(message);}
export function validateConfig(c){
  requireValue(c && bool(c.enabled) && bool(c.auto) && bool(c.muted) && bool(c.popups) && integer(c.master,0,100),'음량 또는 사용 설정을 확인해주세요.');
  if(c.minimapDetection!==undefined)requireValue(bool(c.minimapDetection),'미니맵 감지 설정을 확인해주세요.');
  if(c.minimapMissing!==undefined)requireValue(bool(c.minimapMissing),'미니맵 알림 설정을 확인해주세요.');
  for(const key of detectorRules){
    const r=c.rules[key];
    if(r?.enabled!==undefined)requireValue(bool(r.enabled),'감지 사용 설정을 확인해주세요.');
    if(key==='hunting_stop'&&r)requireValue(integer(r.repeat_count,0,100)&&integer(r.repeat_interval,1,3600),'사냥 멈춤 알림 횟수와 간격을 확인해주세요.');
  }
  for(const key of ['rune','booster','fountain','janus','buffs']){
    const r=c.rules[key];
    requireValue(r && integer(r.repeat_count,1,key==='buffs'?5:100) && integer(r.repeat_interval,1,3600),'반복 횟수와 간격을 확인해주세요.');
    if(key==='rune')requireValue(bool(r.repeat_until_gone),'룬 반복 방식을 확인해주세요.');
    if(key==='booster')requireValue(bool(r.rune_link) && bool(r.stop_at_target) && integer(r.target,1,4),'부스터 목표는 1~4회입니다.');
    if('alert_before' in defaultsRules[key])requireValue(integer(r.alert_before,1,key==='buffs'?3600:30),'종료 임박 시간을 확인해주세요.');
    if(key==='buffs')requireValue(integer(r.merge_window,0,30) && Array.isArray(r.required) && r.required.every(s=>slots.includes(s)),'버프 묶음과 감지 대상을 확인해주세요.');
  }
  requireValue(Array.isArray(c.timers) && c.timers.length<=51 && c.timers.some(t=>t.id===c.meso) &&
    new Set(c.timers.map(t=>t.id)).size===c.timers.length,'메소 회수와 사용자 타이머 목록을 확인해주세요.');
  for(const t of c.timers){
    const o=t.options,meso=t.id===c.meso;
    requireValue(string(t.id) && string(t.name?.trim()) && [...t.name].length<=60 && integer(t.duration,meso?60:1,meso?120:604800),
      meso?'메소 회수는 60~120초입니다.':'이름은 1~60자, 시간은 1초~7일입니다.');
    requireValue(o && string(o.sound) && integer(o.volume,0,100) && integer(o.repeat_count,1,100) && integer(o.repeat_interval,1,3600) &&
      bool(o.auto_restart) && ['custom','meso','janus','fountain'].includes(o.voice_event) && integer(o.alert_before,0,3600),'타이머 알림 설정을 확인해주세요.');
  }
  const reference=s=>string(s) && (s.startsWith('desktop:') || s.startsWith('clip:'));
  requireValue(Array.isArray(c.sounds) && c.sounds.every(s=>string(s.id) && string(s.name) && reference(s.file)) &&
    Array.isArray(c.packs) && c.packs.every(p=>string(p.id) && string(p.name) && p.clips &&
      Object.entries(p.clips).every(([n,f])=>Object.values(numbers).includes(n) && reference(f))) &&
    (c.pack===null || [female,male,...c.packs.map(p=>p.id)].includes(c.pack)),'음성팩 또는 알림음 목록을 확인해주세요.');
  requireValue(Object.keys(events).every(k=>string(c.bindings[k]?.sound) && integer(c.bindings[k].volume,0,100)),'기능별 알림음을 확인해주세요.');
}
const defaultsRules=defaults().rules;
export async function desktopSettings(resources){
  const c=defaults(),docs=resources?.settings??{},files=resources?.sounds??[];
  for(const [key,value] of Object.entries(c.rules)){
    const saved=docs[key+'.json']?.options;
    if(saved)Object.assign(value,saved);
  }
  const settings=docs['settings.json']??{};
  if(typeof settings.features?.minimap_missing_notification==='boolean')c.minimapMissing=settings.features.minimap_missing_notification;
  for(const key of detectorRules){
    const flag=settings.features?.[key+'_detection'];
    if(typeof flag==='boolean')c.rules[key].enabled=flag;
  }
  if(integer(settings.stop_alert_count,0,100))c.rules.hunting_stop.repeat_count=settings.stop_alert_count;
  if(integer(settings.stop_alert_interval,1,3600))c.rules.hunting_stop.repeat_interval=settings.stop_alert_interval;
  c.rules.buffs.required=[...new Set(c.rules.buffs.required.flatMap(k=>k==='extra_exp'?['sub_exp','vip_exp']:k==='meso_item'?['union_luck','union_wealth']:[k]))];
  const timers=docs['timers.json'];
  if(Array.isArray(timers?.timers)){
    c.timers=timers.timers.map(t=>newTimer(t.name,t.duration,t.id,t.options));
    let meso=c.timers.find(t=>t.id===timers.meso_timer_id)??c.timers.find(t=>t.options.voice_event==='meso')??
      c.timers.find(t=>t.name.includes('회수') && t.options.voice_event==='custom');
    if(!meso){meso=newTimer('메소 회수',90,crypto.randomUUID(),{voice_event:'meso',sound:'voice:05'});c.timers.push(meso);}
    if(!integer(meso.duration,60,120))meso.duration=90;
    c.meso=meso.id;c.enabled=timers.meso_enabled??true;c.auto=timers.meso_auto_start??false;
  }
  const a=docs['audio.json'];
  if(a){
    c.master=a.master_volume??80;c.muted=a.muted??false;c.popups=a.toast_enabled??true;
    for(const [k,b] of Object.entries(c.bindings))Object.assign(b,a.features?.[k]);
    c.sounds=(a.sounds??[]).map(s=>({id:s.id,name:s.name,hash:s.sha256??'',file:'desktop:sounds/'+s.file}));
  }
  for(const b of [...Object.values(c.bindings),...c.timers.map(t=>t.options)]){
    if(b.sound.startsWith('builtin:') && numbers[b.sound.slice(8)])b.sound='voice:'+numbers[b.sound.slice(8)];
  }
  const packs=new Map();
  for(const {name,blob} of files){
    const [,id,file]=/^voice_packs\/([a-f0-9]{32})\/([^/]+)$/.exec(name)??[];
    if(!id)continue;
    if(!packs.has(id))packs.set(id,{id,name:id,clips:{}});
    const pack=packs.get(id);
    if(file==='pack.json'){try{pack.name=JSON.parse(await blob.text()).name||id;}catch{}}
    const n=/^(\d\d)(?!\d).*\.wav$/i.exec(file)?.[1];
    if(n && Object.values(numbers).includes(n))pack.clips[n]='desktop:'+name;
  }
  c.packs=[...packs.values()];
  const selected=docs['settings.json']?.voice_pack;
  if(selected===null || selected===male || packs.has(selected))c.pack=selected;
  validateConfig(c);return c;
}

export const fileRefs=c=>[...new Set([...c.sounds.map(s=>s.file),...c.packs.flatMap(p=>Object.values(p.clips))])];
export function validateBackup(value){
  validateConfig(value.config);
  const needed=fileRefs(value.config).filter(k=>k.startsWith('clip:'));
  if(!value.files || Object.keys(value.files).length!==needed.length || needed.some(k=>!Object.hasOwn(value.files,k) ||
    typeof value.files[k]!=='string' || !value.files[k].length || value.files[k].length>27962028 ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(value.files[k])))throw Error('백업 음성 데이터 오류');
}

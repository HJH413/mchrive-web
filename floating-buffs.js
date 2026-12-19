import {slots,slotLabels} from './alert-settings.js';
import {buffCatalog} from './buff-tracker.js';

const names=new Map(buffCatalog.map(item=>[item.id,item.label]));
const icons=['exp_coupon_3','extra_exp_50','vip_exp','extreme_gold','union_luck_3','union_wealth_3','exp_potion_small','meso_potion_small'];
const two=n=>String(n).padStart(2,'0');
const clock=seconds=>two(Math.floor(seconds/60))+':'+two(seconds%60);
const timerNames={meso:'메소 회수',janus:'솔 야누스',fountain:'에르다 파운틴'};
function timerText(key,timer,field){
  const seconds=Math.max(0,Math.ceil(timer.remaining??0));
  if(key==='meso'){
    if(timer.status==='running')return clock(seconds);
    return timer.status==='finished'?'회수 시간':timer.status==='paused'?'일시정지':'대기';
  }
  if((!field&&timer.mode!=='held')||timer.mode==='waiting'||timer.mode==='disabled')return '대기';
  if(!timer.active||timer.remaining==null)return timer.mode==='awaiting_low_read'?'판독 대기':'미감지';
  return seconds<60?seconds+'초':Math.floor(seconds/60)+':'+two(seconds%60);
}
function text(node,next){
  if(node.textContent!==next)node.textContent=next;
}

// Reuse the capture worker's observations and clock. Keep each slot in the
// same order and update its time in place, without reloading the icons.
export function floatingBuffs(doc,loadIcon){
  const panel=doc.createElement('div');
  panel.className='float-buffs';
  panel.setAttribute('aria-label','사냥 시간과 룬·부스터·타이머·버프 요약');
  panel.innerHTML='<div class="buff-heading"><div class="hunt-character"><strong></strong> / <b title="오늘 누적 사냥 시간"></b></div></div><div class="hunt-clocks"></div><div class="buff-grid"></div>';
  const [heading,clocks,grid]=panel.children;
  const [name,total]=heading.firstElementChild.children;
  function detector(key,label){
    const cell=doc.createElement('div');
    cell.className='hunt-detector';
    cell.dataset.detector=key;
    cell.innerHTML='<img alt=""><b></b>';
    cell.firstElementChild.after(label);
    heading.append(cell);
    let loaded=false;
    return (value,highlight)=>{
      cell.hidden=!value;
      if(!value)return;
      if(!loaded){
        loaded=true;
        loadIcon(cell.firstElementChild,key);
      }
      text(cell.lastElementChild,value);
      cell.classList.toggle('highlight',!!highlight);
    };
  }
  const showRune=detector('rune','룬'),showBooster=detector('booster','부스터');
  const counters=Object.entries(timerNames).map(([key,label])=>{
    const cell=doc.createElement('div');
    cell.innerHTML='<img><span></span><b></b>';
    cell.children[1].textContent=label;
    clocks.append(cell);
    return {key,cell};
  });
  // Same order as the individual switches in 버프 사용 상태.
  const cells=[0,1,2,3,7,6,5,4].map(i=>{
    const cell=doc.createElement('div');
    cell.innerHTML='<span></span><div></div><b></b>';
    const [icon,label,value]=cell.children;
    label.textContent=slotLabels[i];
    grid.append(cell);
    return {i,key:slots[i],cell,icon,value};
  });
  function update(summary){
    panel.hidden=!summary;
    if(!summary)return;
    const {session,rune,booster,timers,field,buffs,required,missing}=summary;
    text(name,session?.name??'캐릭터 확인 중');
    name.title=name.textContent;
    text(total,session?.today??'—');
    const runeLabel=!field?'대기':rune?.active==null||rune.pending?'확인 중':rune.active?'발견':'감시 중';
    showRune(rune&&runeLabel,field&&rune?.active);
    const boosterLabel=booster?.rune_link_active?booster.count+'/'+booster.target:
      !field?'대기':booster?.seconds>0?'사용 중':'감시 중';
    showBooster(booster&&boosterLabel,booster?.goal_reached);
    clocks.hidden=!Object.values(timers).some(Boolean);
    for(const {key,cell} of counters){
      const timer=timers[key];
      cell.hidden=!timer;
      if(!timer)continue;
      if(!cell.dataset.timer){
        cell.dataset.timer=key;
        loadIcon(cell.firstElementChild,key);
      }
      text(cell.lastElementChild,timerText(key,timer,field));
      cell.classList.toggle('ending',timer.status==='finished'||!!timer.warningVerified);
    }
    grid.hidden=!required.length;
    for(const {i,key,cell,icon,value} of cells){
      cell.hidden=!required.includes(key);
      if(cell.hidden)continue;
      const item=buffs?.items.find(b=>b.slot===i);
      const absent=buffs&&missing.includes(slotLabels[i]);
      const confirmed=!absent&&item?.observed&&!buffs.uncertain?.includes(key);
      const remaining=confirmed?item.remaining:null;
      const timed=remaining!=null&&remaining>0;
      const status=absent?'미감지':!confirmed?'확인 중':timed?clock(remaining):'사용 중';
      const tone=absent?'missing':!confirmed?'unknown':timed&&remaining<=60?'soon':'active';
      if(cell.dataset.tone!==tone)cell.dataset.tone=tone;
      value.classList.toggle('is-time',timed);
      text(value,status);
      const id=item?.id;
      const source=!id||id==='mvp_exp_coupon'||id==='exp_potion'?icons[i]:id;
      if(icon.dataset.source!==source){
        icon.dataset.source=source;
        const image=doc.createElement('img');
        icon.replaceChildren(image);
        loadIcon(image,source);
      }
      cell.title=confirmed?names.get(id)??slotLabels[i]:slotLabels[i];
    }
  }
  return {panel,update};
}

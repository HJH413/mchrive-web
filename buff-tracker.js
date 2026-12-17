import {slots,slotLabels} from './alert-settings.js';

// Array index is the native reader's descriptor number. Slots select alert timers,
// while the desktop panel groups VIP with extra EXP and both union items together.
const groups=['main_exp','extra_exp','extra_exp','monster_park','meso_item','meso_item','exp_potion','meso_potion'];
export const buffCatalog=[
  ['union_exp_3',0,'유니온의 경험 3단계'],
  ['exp_coupon_3',0,'경험치 3배 쿠폰'],
  ['mvp_exp_3',0,'MVP 경험치 3배 쿠폰'],
  ['mvp_exp_4',0,'MVP 경험치 4배 쿠폰'],
  ['mvp_exp_5',0,'MVP 경험치 5배 쿠폰'],
  ['extra_exp_50',1,'추가 경험치 50% 쿠폰'],
  ['mvp_extra_exp_50',1,'MVP 추가 경험치 50% 쿠폰'],
  ['mvp_extra_exp_70',1,'MVP 추가 경험치 70% 쿠폰'],
  ['vip_exp',2,'VIP 버프 (경험치)'],
  ['extreme_gold',3,'익스트림 골드'],
  ['union_luck_2',4,'유니온의 행운 2단계'],
  ['union_luck_3',4,'유니온의 행운 3단계'],
  ['union_wealth_2',5,'유니온의 부 2단계'],
  ['union_wealth_3',5,'유니온의 부 3단계'],
  ['exp_potion_small',6,'소형 경험 축적의 비약'],
  ['exp_potion_concentrated',6,'소형 고농축 경험 축적의 비약'],
  ['meso_potion_small',7,'소형 재물 축적의 비약'],
  ['mvp_exp_coupon',0,'MVP 경험치 쿠폰'],
  ['exp_potion',6,'경험 축적 비약']
].map(([id,slot,label])=>({id,slot,label,group:groups[slot],available:true}));

export class BuffTracker{
  constructor(){this.reset();}
  reset(){this.active=new Map();this.observedSlots=0;this.misses=Array(8).fill(0);this.expired=-Infinity;this.last=null;}
  observe(reading,now){
    this.last=reading;
    // Several icons can cover one buff kind. Keep its clock for as long as
    // any variant is present, even if the current frame has no readable time.
    const present=new Map();
    for(const hit of reading.hits){
      const slot=buffCatalog[hit.id].slot,prior=present.get(slot);
      if(!prior || (hit.remaining??-1)>(prior.remaining??-1) ||
        (hit.remaining===prior.remaining && (hit.confidence??0)>(prior.confidence??0)))present.set(slot,hit);
    }
    this.observedSlots=0;
    for(const [slot,{id,remaining,precision,confidence,preview}] of present){
      this.observedSlots|=1<<slot;
      const entry=this.active.get(slot)??{};
      this.active.set(slot,entry);
      entry.confidence=confidence;entry.preview=preview;entry.variant=id;
      if(remaining===null)continue;
      const observed=now+remaining,previous=entry.expiry;
      if(previous!=null && observed<previous-Math.max(10,entry.precision)){
        if(entry.short==null || Math.abs(entry.short-observed)>Math.max(3,precision)){
          entry.short=observed;continue;
        }
      }
      entry.short=null;
      let deadline=observed;
      if(previous!=null){
        if(precision>=60){
          if(observed-(precision-1)>previous+2)deadline=observed;
          else if(entry.precision>=60)deadline=remaining<entry.raw?Math.min(previous,observed):
            remaining>=entry.raw+60?observed:previous;
          else deadline=observed>previous+65?observed:Math.min(previous,observed);
        }else if(observed<=previous+10)deadline=Math.min(previous,observed);
      }
      Object.assign(entry,{expiry:deadline,precision,raw:remaining});
    }
    this.misses=this.misses.map((n,i)=>!reading.slots || present.has(i) || (reading.uncertainSlots & (1<<i))?0:n+1);
    for(const slot of this.active.keys())if(this.misses[slot]>=3)this.active.delete(slot);
  }
  state(now,hunting){
    const items=[];
    for(const [slot,entry] of this.active){
      if(entry.expiry!=null && now>entry.expiry+2){
        this.expired=Math.max(this.expired,entry.expiry);entry.expiry=null;entry.short=null;
      }
      const remaining=entry.expiry==null?null:Math.max(0,Math.round(entry.expiry-now));
      items.push({...buffCatalog[entry.variant],label:slotLabels[slot],confidence:entry.confidence,preview:entry.preview,expiry:entry.expiry??null,remaining,observed:!!(this.observedSlots & (1<<slot)),warning:hunting && remaining>0 && remaining<=5});
    }
    const uncertain=hunting&&this.last?.uncertainSlots?slots.filter((_,i)=>this.last.uncertainSlots & (1<<i)):[];
    return {items,uncertain,missing:hunting?slotLabels.filter((_,i)=>this.misses[i]>=3):[],slots:this.last?.slots??null,boxes:hunting?this.last?.boxes:undefined};
  }
  interval(now){
    if(now-this.expired<60)return 3;
    let earliest=Infinity;
    for(const entry of this.active.values()){
      if(entry.expiry==null)return 5;
      if(entry.expiry<=now)return 3;
      earliest=Math.min(earliest,entry.expiry-now-(entry.precision-1));
    }
    return !Number.isFinite(earliest)||earliest<=60?5:Math.min(60,earliest-60);
  }
}

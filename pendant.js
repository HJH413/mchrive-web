function pendantEquipment(analysis){
  const candidate=analysis.presets.find(p=>p.number===analysis.candidate);
  const equipped=analysis.presets.find(p=>p.number===analysis.active && p.items.length);
  return {items:analysis.currentPendant==null?null:analysis.pendantItems,locations:{
    drop:equipped?.drop??null,meso:equipped?.meso??null,
    current:analysis.currentPendant,active:analysis.active,hunting:candidate?.number??null,
    huntingPendant:candidate?.pendant??null,
    other:analysis.presets.filter(p=>p.pendant&&p.number!==analysis.active&&p.number!==analysis.candidate).map(p=>p.number)
  }};
}

function pendantLocationLabels(locations){
  if(!locations)return [];
  const state=value=>value==null?'미확인':value?'정펜 있음':'정펜 없음';
  const current=locations.active?'현재 장비 ('+locations.active+'번)':'현재 장비';
  const rows=[current+' · '+state(locations.current),locations.hunting?
    '사냥용 프리셋 후보 '+locations.hunting+'번 · '+state(locations.huntingPendant):'사냥용 프리셋 · 후보 미확인'];
  if(locations.other.length)rows.push('정펜이 있는 다른 프리셋 · '+locations.other.join(', ')+'번');
  return rows;
}

class PendantTracker{
  constructor(){this.clear();}
  clear(){this.target=null;this.misses=0;this.status='캐릭터 미확인';this.items=[];this.locations=null;this.iconPresent=false;}
  observe(reading,context,now){
    const target=context?.hud && context.hud===reading.hud?context.target:null;
    if(!target){this.clear();this.iconPresent=reading.pendant===true;return;}
    if(this.target!==target)this.clear();
    this.iconPresent=reading.pendant===true;
    this.target=target;this.items=[];this.locations=null;
    if(!context.equipment || now>=context.equipment.until){
      this.status='장착 장비 조회 중';this.misses=0;return;
    }
    this.locations=context.equipment.locations??null;
    this.items=context.equipment.items??[];
    if(this.items.length){this.status='장착 장비에서 확인';this.misses=0;return;}
    if(reading.pendant===true){this.status='버프창에서 확인';this.misses=0;}
    else if(context.error||context.equipment.items==null){this.status=context.error?'장비 조회 실패':'장착 장비 미확인';this.misses=0;}
    else if(reading.pendant===false && reading.slots){
      this.status=++this.misses>=3?'착용 확인 필요':'착용 확인 중';
    }else this.status='버프창 확인 중';
  }
}

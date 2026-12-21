import {events,slots,slotLabels,slotSounds,stopDefaults} from './alert-settings.js';

const mesoLocationGrace=1.5;
const minimapGrace=10;
const huntingStopGrace=1.5;

export class TimerClock{
  constructor(wasm){this.wasm=wasm;this.ptr=wasm.browser_countdown_slot();this.mapTiming=wasm.browser_alert_timing();this.live=new Map();this.hunting=false;}
  state(t){
    if(!this.live.has(t.id))this.reset(t);
    return this.live.get(t.id);
  }
  reset(t){this.live.set(t.id,{status:'ready',remaining:t.duration,deadline:null,notified:false});}
  command(t,cmd,now){
    const r=this.state(t);
    if(cmd==='reset')return this.reset(t);
    if(cmd==='pause'){if(r.status==='running'){r.remaining=Math.max(0,r.deadline-now);r.status='paused';r.deadline=null;}return;}
    if(cmd==='start' && r.status==='running')return;
    if(cmd==='restart' || r.status==='finished'){r.remaining=t.duration;r.notified=false;}
    r.status='running';r.deadline=now+r.remaining;
  }
  tick(config,now,alert){
    for(const t of config.timers){
      const r=this.state(t),o=t.options;
      if(r.status!=='running' || t.id===config.meso && !config.enabled)continue;
      if(t.id===config.meso && config.auto && !this.hunting)continue;
      const v=new DataView(this.wasm.memory.buffer,this.ptr,32);
      v.setFloat64(0,r.deadline,true);v.setUint32(16,t.duration,true);
      v.setUint32(20,['fountain','janus'].includes(o.voice_event)?o.alert_before:0,true);
      v.setUint8(24,Number(o.auto_restart));v.setUint8(25,Number(r.notified));v.setUint16(26,0,true);
      this.wasm.advance_timers(this.ptr,1,now);r.remaining=v.getFloat64(8,true);r.notified=!!v.getUint8(25);
      if(v.getUint8(26)){r.status='finished';r.deadline=null;}else r.deadline=v.getFloat64(0,true);
      if(v.getUint8(27))alert(t,v.getUint8(27)===1);
    }
  }
}
export class AlertEngine{
  constructor(clock,config,sink){
    this.clock=clock;this.config=config;this.sink=sink;this.jobs=new Map();
    this.seen=new Map();this.buffCycles=new Map();this.buffWarnings=new Set();this.observedBuffSlots=new Map();this.pendantMissing=false;this.serial=0;
    this.resetHuntStart();
    this.runeSeen=-Infinity;this.pendingRune=null;this.field=false;this.presetMismatch=null;
    sink.onStarted=(key,at)=>{
      const job=this.jobs.get(key);
      if(!job)return;
      job.voiceStarted=true;
      if(['rune','booster','fountain','janus'].includes(key))job.next=at+job.options.repeat_interval;
    };
    sink.hasRepeatingVoice=key=>{
      const job=this.jobs.get(key);
      return !!job?.voiceStarted && (job.options.repeat_until_gone || job.options.repeat_count>1) &&
        (job.remaining>0 || sink.current?.key===key);
    };
  }
  cancel(key,stop=false){
    this.jobs.delete(key);this.sink.cancel(key,stop,key==='timer:'+this.config.meso||key==='hunting_preset');
  }
  fire(key,feature,label,options,now,{persistent=false,until=Infinity,members=null,condition=null,icon=feature}={}){
    if(this.sink.paused?.(key))return;
    const life=persistent || options.repeat_until_gone?0:options.repeat_count*options.repeat_interval;
    const meso=key==='timer:'+this.config.meso;
    const waitForVoice=!meso && key!=='booster' && !this.config.muted && options.sound!=='none';
    if(meso)this.onMeso?.('회수 시각',now);
    if(this.config.popups)this.sink.popup(key,label,life,condition,icon,waitForVoice,meso?'meso':feature);
    this.queueSound(key,feature,options,now,until,members);
  }
  queueSound(key,feature,options,now,until=Infinity,members=null){
    this.cancel(key);
    if(!this.config.muted && options.sound!=='none'){
      this.jobs.set(key,{key,feature,options,remaining:options.repeat_until_gone?Infinity:options.repeat_count,
        next:now,until,members,first:true});
    }
  }
  advanceTimers(now){
    // The interval can deliver a due alert between frames, but never on stale capture.
    if(this.clock.hunting && now>=this.mesoValidUntil)this.pauseMeso(this.mesoValidUntil,this.mesoLossReason);
    this.clock.tick(this.config,now,(t,early)=>this.fire('timer:'+t.id,t.options.voice_event,
      t.name+(early?' 종료 임박':' 시간 종료'),t.options,now));
  }
  tick(now){
    this.advanceTimers(now);
    for(const [key,j] of [...this.jobs].sort((a,b)=>a[1].next-b[1].next)){
      if(this.sink.paused?.(key) || this.config.muted || (j.first || ['fountain','janus'].includes(key)) && now>=j.until){this.cancel(key);continue;}
      if(j.remaining===0){if(this.sink.current?.key!==key)this.jobs.delete(key);continue;}
      if(this.config.auto && key==='timer:'+this.config.meso && !this.clock.hunting)continue;
      if(now<j.next || key==='rune' && !this.runeVisible || this.sink.busy())continue;
      if(this.sink.play(key,j.feature,j.options)){
        j.first=false;j.remaining--;j.next=now+j.options.repeat_interval;
      }
    }
    this.sink.expire();
  }
  timerCommand(t,cmd,now){
    // A pause at the deadline wins over a meso alert created by the same command.
    if(t.id!==this.config.meso || (cmd!=='pause' && cmd!=='reset'))this.advanceTimers(now);
    if(t.id===this.config.meso && !this.config.enabled && ['start','restart'].includes(cmd))return;
    this.clock.command(t,cmd,now);this.cancel('timer:'+t.id,true);
  }
  resetLocation(){
    this.clock.hunting=false;
    this.mesoUnknownUntil=null;
    this.mesoValidUntil=-Infinity;
  }
  pauseMeso(at,reason,immediate=false){
    const c=this.config;
    this.resetLocation();
    if(!c.enabled || !c.auto)return;
    const t=c.timers.find(t=>t.id===c.meso),key='timer:'+t.id;
    if(this.clock.state(t).status==='running'){
      this.clock.command(t,'pause',at);
      this.onMeso?.(reason+' · 일시정지',at);
    }
    const job=this.jobs.get(key);
    if(job && this.sink.current?.key===key && this.sink.current.started)job.remaining=0;
    else if(immediate || job)this.cancel(key,true);
  }
  observeLocation(location,at,lostMap=false){
    const c=this.config;
    if(!c.enabled || !c.auto){this.resetLocation();return;}
    if(location===3){this.pauseMeso(at,'마을·보스',true);return;}
    if(this.clock.hunting && at>=this.mesoValidUntil)this.pauseMeso(this.mesoValidUntil,this.mesoLossReason);
    if(location===2){
      const t=c.timers.find(t=>t.id===c.meso);
      if(!this.clock.hunting && this.clock.state(t).status!=='running'){
        this.clock.command(t,'start',at);
        this.onMeso?.('사냥터 · 시작',at);
      }
      this.clock.hunting=true;
      this.mesoUnknownUntil=null;
    }else{
      if(!this.clock.hunting){this.pauseMeso(at,'사냥터 확인 대기');return;}
      // Only a confirmed field can renew the grace period. Alternating misses cannot.
      this.mesoUnknownUntil??=at+(lostMap?minimapGrace:mesoLocationGrace);
    }
    const staleAt=at+mesoLocationGrace;
    this.mesoValidUntil=Math.min(staleAt,this.mesoUnknownUntil??Infinity);
    this.mesoLossReason=this.mesoValidUntil!==this.mesoUnknownUntil?'화면 수신 중단':lostMap?'미니맵 미감지':'위치 미확인';
  }
  missingMapGain(raw,now){
    if(raw==null)return false;
    const value=BigInt(raw),prior=this.mapExp;
    // A single quest reward or a transient OCR spike is not sustained hunting.
    if(!prior || now-prior.since>8 || value<prior.value){
      this.mapExp={value,since:now,rises:0};
      return false;
    }
    if(value>prior.value){
      prior.value=value;
      prior.rises++;
    }
    return prior.rises>=2;
  }
  mapAlert(location,visible,enabled,now,experience){
    if(!enabled||visible||location===3)this.mapExp=null;
    const gaining=enabled&&!visible&&location!==3&&this.missingMapGain(experience,now);
    const action=this.clock.wasm.browser_missing_map(this.clock.mapTiming,location,visible,enabled,!!this.mapMissing,now,gaining);
    // Action::Start, Cancel and Finish are returned by the same router used by the EXE.
    const repeat={repeat_count:1,repeat_interval:5};
    if(action===3){
      this.mapMissing=true;
      this.fire('minimap_missing','minimap_missing',events.minimap_missing,repeat,now,
        {condition:()=>this.mapMissing});
    }else if(action===1||action===2){
      this.mapMissing=false;this.cancel('minimap_missing',action===1);
    }
  }
  resetHuntStart(){
    this.huntStarted=false;this.expBaseline=null;this.expCandidate=null;
    this.resetExpShapes();
  }
  resetExpShapes(){
    this.lastExpShape=null;
    this.expShapes=new Map();
  }
  observeExperience({experience:raw,signature,idle,discontinuity},now){
    if(this.huntStarted)return;
    // With unreadable HUD text, use the journal's digit masks. Require three
    // distinct, twice-seen readings so flicker between two shapes cannot arm it.
    if(discontinuity)this.resetExpShapes();
    if(raw==null){
      if(signature==null || !idle){this.lastExpShape=null;return;}
      if(signature===this.lastExpShape && idle===2){
        for(const [shape,at] of this.expShapes)if(now<at||now-at>10)this.expShapes.delete(shape);
        this.expShapes.set(signature,now);
        if(this.expShapes.size>=3)this.huntStarted=true;
      }
      this.lastExpShape=signature;
      return;
    }
    if(this.lastExpShape!=null || this.expShapes.size)this.resetExpShapes();
    const value=BigInt(raw);
    if(this.expCandidate!=null&&value>=this.expCandidate){
      if(this.expBaseline!=null&&this.expCandidate>this.expBaseline)this.huntStarted=true;
      if(this.expBaseline==null||value<this.expBaseline)this.expBaseline=this.expCandidate;
    }
    this.expCandidate=value;
  }
  observeHuntingStop(location,idle,now){
    const rule=this.config.rules.hunting_stop??stopDefaults;
    const key='hunting_stop',stopped=this.huntStarted&&rule.enabled!==false&&location===2&&idle===3;
    if(this.sink.paused?.(key)){
      if(this.stopped)this.cancel(key,true);
      this.stopped=false;this.stopUnknownSince=null;
      return;
    }
    if(stopped){
      this.stopUnknownSince=null;
      if(!this.stopped){
        this.stopped=true;
        this.fire(key,key,events[key],{...rule,repeat_until_gone:rule.repeat_count===0},now,{condition:()=>this.stopped});
      }
    }else if(this.stopped){
      if(rule.enabled!==false&&location!==3&&(location!==2||idle<2)){
        this.stopUnknownSince??=now;
        if(now-this.stopUnknownSince<huntingStopGrace)return;
      }
      this.stopped=false;
      this.stopUnknownSince=null;
      const job=this.jobs.get(key);
      if(job&&this.sink.current?.key===key&&this.sink.current.started)job.remaining=0;
      else this.cancel(key,true);
    }
  }
  observePreset(f,now){
    if(f.huntingConfirmed || f.huntingGear?.current===true){
      if(this.presetMismatch)this.cancel('hunting_preset',true);
      this.presetMismatch=this.presetCandidate=null;
      return;
    }
    const gear=f.huntingGear;
    const target=f.presetTarget;
    const previous=this.presetMismatch;
    // Require a second character reading before replacing a known mismatch.
    if(previous && target && target!==previous.target && this.presetCandidate!==target){
      this.presetCandidate=target;
      return;
    }
    this.presetCandidate=null;
    if(previous && ((target && target!==previous.target) ||
        (gear?.active && gear.hunting && (gear.active!==previous.active || gear.hunting!==previous.hunting)))){
      this.presetMismatch=null;
      this.cancel('hunting_preset',true);
    }
    if(this.presetMismatch || !gear?.active || !gear.hunting || gear.active===gear.hunting ||
        this.sink.paused?.('hunting_preset'))return;
    this.presetMismatch={target,active:gear.active,hunting:gear.hunting};
    this.fire('hunting_preset','hunting_preset',
      '현재 장비는 '+gear.active+'번이에요. 사냥용 프리셋 후보는 '+gear.hunting+'번이에요.',
      {repeat_count:1,repeat_interval:5},now);
  }
  missingFrame(now){
    this.pauseMeso(now,'화면 수신 중단');
    this.observeHuntingStop(0,0,now);
    this.clearCapture({reset:false,finishVisible:true});
  }
  frame(f,now){
    if(f.mapChanged){
      // Drop the old map's queued repeats, but let the current clip finish.
      this.clearCapture({reset:false,finishPlaying:true});
      this.presetMismatch=null;this.presetCandidate=null;
    }else if(f.discontinuity)this.mapAlert(0,false,false,now);
    const warnMissing=this.config.minimapDetection!==false&&this.config.minimapMissing===true&&!f.cashShop&&!f.bossHud;
    this.mapAlert(f.location,!!f.region,warnMissing,now,f.experience);
    const sampleTime=f.sampleTime??now;
    const lostMap=this.field && f.region==null && (f.location===1 || f.location===0) && !f.cashShop &&
      !f.discontinuity && this.config.minimapDetection!==false;
    if(f.cashShop)this.pauseMeso(sampleTime,'캐시샵',true);
    else if(f.discontinuity && f.location!==2)this.pauseMeso(sampleTime,'화면 전환',true);
    else this.observeLocation(f.location,sampleTime,lostMap);
    if(f.location!==2 && !this.huntStarted && (this.lastExpShape!=null || this.expShapes.size))this.resetExpShapes();
    if(lostMap){
      this.mapLostAt??=now;
      if(now-this.mapLostAt<minimapGrace){
        this.runeVisible=false;
        this.buffFrame(f,now);
        this.tick(now);
        return;
      }
      this.resetHuntStart();
      this.sink.clearCapture(true,false,false);
      this.cancel('hunting_stop',true);
      this.stopped=false;
      this.presetMismatch=null;
    }else this.mapLostAt=null;
    if(f.location===3||f.cashShop||this.config.rules.hunting_stop?.enabled===false)this.resetHuntStart();
    else if(f.location===2)this.observeExperience(f,sampleTime);
    this.observeHuntingStop(f.cashShop?3:f.location,f.idle,now);
    if(f.location===3){this.presetMismatch=null;this.presetCandidate=null;}
    if(f.location!==2){this.clearCapture({reset:f.location===3,preserveMap:true,finishVisible:true});this.tick(now);return;}
    this.field=true;
    this.observePreset(f,now);
    const rules=this.config.rules;
    this.runeVisible=rules.rune.enabled!==false&&(f.runeConfirmed??(f.rune===1));
    if(this.runeVisible){
      this.runeSeen=now;
      if(!this.pendingRune){
        this.pendingRune={};
        const episode=this.pendingRune;
        this.fire('rune','rune',events.rune,rules.rune,now,{condition:()=>this.pendingRune===episode && this.runeVisible});
      }
    }else if(now-this.runeSeen>3){this.cancel('rune');this.pendingRune=null;}
    for(const [index,k] of ['booster','fountain','janus'].entries()){
      const icon=f.icons?.[index],r=rules[k],activation=icon?.activation??icon?.count;
      const state=this.seen.get(k);
      const installation=k==='fountain'||k==='janus';
      if(state && state.activation!==activation){this.cancel(k);this.seen.delete(k);}
      const blocked=k==='booster' && r.rune_link && r.stop_at_target && icon?.count>=r.target;
      const pending=this.jobs.get(k);
      // Once playback begins, finish this booster's configured repeats across zero or unread digits.
      if(k==='booster' && pending && !pending.first && !blocked && r.enabled!==false)continue;
      if(!icon?.warning || blocked || r.enabled===false){this.cancel(k);if(blocked)this.seen.delete(k);continue;}
      if(pending)pending.until=now+icon.seconds;
      if(!this.seen.has(k)){
        this.seen.set(k,{activation});this.fire(k,k,events[k],r,now,{until:now+icon.seconds,
          condition:installation?()=>this.seen.get(k)?.activation===activation:undefined});
      }
    }
    this.buffFrame(f,now);
    this.tick(now);
  }
  invalidateSlot(slot){
    for(const [key,j] of this.jobs)if(j.members?.delete(slot) && !j.members.size)this.cancel(key);
    this.buffCycles.set(slot,(this.buffCycles.get(slot)??0)+1);
  }
  buffFrame(f,now){
    const rule=this.config.rules.buffs,required=new Set(rule.required);
    const checkPendant=f.pendant?.status==='착용 확인 필요';
    if(checkPendant && !this.pendantMissing){
      this.fire('missing:정령의 펜던트','missing_pendant','정령의 펜던트를 확인해 주세요.',{repeat_count:1,repeat_interval:3},now,
        {persistent:true,condition:()=>this.pendantMissing});
    }else if(!checkPendant && this.pendantMissing)this.cancel('missing:정령의 펜던트');
    this.pendantMissing=checkPendant;
    if(!f.buffs)return;
    const missing=new Set(f.buffs.missing??[]);
    const items=f.buffs.items.filter(item=>required.has(slots[item.slot]) && !missing.has(slotLabels[item.slot]));
    for(const slot of this.observedBuffSlots.keys())if(!required.has(slots[slot]))this.observedBuffSlots.delete(slot);
    for(const item of items){
      const observed=this.observedBuffSlots.get(item.slot);
      if(!observed){
        this.invalidateSlot(item.slot);
        this.observedBuffSlots.set(item.slot,{warned:false,expiry:item.expiry??null});
      }else if(item.expiry!=null || (item.observed!==false && observed.expiry!=null && observed.expiry<=now)){
        observed.expiry=item.expiry??null;
      }
    }
    const ended=[];
    for(const label of missing){
      const slot=slotLabels.indexOf(label),observed=this.observedBuffSlots.get(slot);
      // Missing icons alone do not confirm expiry. Retain a known timer
      // through detection gaps so the notice cannot precede its deadline.
      if(!observed)continue;
      if(observed.expiry!=null && observed.expiry>now)continue;
      if(observed.expiry!=null && !observed.warned)ended.push(slot);
      this.observedBuffSlots.delete(slot);
    }
    if(ended.length){
      this.fire('buff-ended:'+ ++this.serial,'missing_buff',ended.map(slot=>slotLabels[slot]).join(' · ')+' 종료',
        {repeat_count:1,repeat_interval:3},now,{members:new Set(ended)});
    }
    const old=this.lastBuffs??new Map(),next=new Map(),pending=[];
    for(const item of items){
      if(item.expiry==null)continue;
      const prev=old.get(item.slot);
      if(prev==null && item.expiry-now>rule.alert_before || prev!=null && item.expiry-prev>10){
        this.invalidateSlot(item.slot);this.buffWarnings.delete(item.slot);this.observedBuffSlots.get(item.slot).warned=false;
      }
      next.set(item.slot,item.expiry);
      if(item.expiry>now && !this.buffWarnings.has(item.slot))pending.push(item);
    }
    for(const slot of old.keys())if(!next.has(slot))this.buffWarnings.delete(slot);
    this.lastBuffs=next;
    const clusters=[];
    for(const item of pending.sort((a,b)=>a.expiry-b.expiry)){
      const last=clusters.at(-1);
      if(last && item.expiry-last.at(-1).expiry<=rule.merge_window)last.push(item);else clusters.push([item]);
    }
    for(const group of clusters){
      if(group[0].expiry-now>rule.alert_before)continue;
      const members=new Set(group.map(i=>i.slot)),sounds=new Set(group.map(i=>slotSounds[i.slot]));
      const feature=sounds.size===1?[...sounds][0]:'buff_hunting',versions=[...members].map(s=>[s,this.buffCycles.get(s)??0]);
      const label=group.length===1 && group[0].slot===3?'익스트림 골드 종료 임박':events[feature];
      this.fire('buff:'+ ++this.serial,feature,label,rule,now,{members,icon:group.length===1?group[0].id:feature,until:group.at(-1).expiry,
        condition:()=>this.field && versions.some(([s,v])=>(this.buffCycles.get(s)??0)===v)});
      for(const item of group){this.buffWarnings.add(item.slot);this.observedBuffSlots.get(item.slot).warned=true;}
    }
  }
  resetBuffs(){
    for(const slot of slots.keys())this.invalidateSlot(slot);
    this.lastBuffs=null;this.buffWarnings.clear();this.observedBuffSlots.clear();
  }
  clearCapture({reset=true,preserveMap=false,finishVisible=false,finishPlaying=false}={}){
    this.mapLostAt=null;
    if(!preserveMap)this.mapAlert(0,false,false,0);
    if(!finishVisible){this.resetHuntStart();this.stopped=false;this.stopUnknownSince=null;}
    this.field=false;this.runeVisible=false;this.pendingRune=null;this.runeSeen=-Infinity;this.pendantMissing=false;
    if(reset)this.seen.clear();
    else this.seen.delete('booster');
    const playing=finishPlaying&&this.sink.current?.started?this.sink.current.key:null;
    for(const key of this.jobs.keys())if(!key.startsWith('timer:')&&!(preserveMap&&key==='minimap_missing')&&!(finishVisible&&key==='hunting_stop'))this.cancel(key,!finishVisible&&key!==playing);
    this.sink.clearCapture(preserveMap,finishVisible,this.stopped,playing);
    if(reset)this.resetBuffs();
    this.sink.expire();
  }
}

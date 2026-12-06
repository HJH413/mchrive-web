import {events,slots,slotLabels,slotSounds,stopDefaults} from './alert-settings.js';

const mesoLocationGrace=1.5;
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
  tick(config,now,alert,mesoFrameTime=null){
    for(const t of config.timers){
      const r=this.state(t),o=t.options;
      if(r.status!=='running' || t.id===config.meso && !config.enabled)continue;
      const autoMeso=t.id===config.meso && config.auto;
      if(autoMeso && mesoFrameTime===null){
        r.remaining=Math.max(0,r.deadline-now);
        continue;
      }
      const v=new DataView(this.wasm.memory.buffer,this.ptr,32);
      v.setFloat64(0,r.deadline,true);v.setUint32(16,t.duration,true);
      v.setUint32(20,['fountain','janus'].includes(o.voice_event)?o.alert_before:0,true);
      v.setUint8(24,Number(o.auto_restart));v.setUint8(25,Number(r.notified));v.setUint16(26,0,true);
      this.wasm.advance_timers(this.ptr,1,autoMeso?mesoFrameTime:now);r.remaining=v.getFloat64(8,true);r.notified=!!v.getUint8(25);
      if(v.getUint8(26)){r.status='finished';r.deadline=null;}else r.deadline=v.getFloat64(0,true);
      if(v.getUint8(27))alert(t,v.getUint8(27)===1);
    }
  }
}
export class AlertEngine{
  constructor(clock,config,sink){
    this.clock=clock;this.config=config;this.sink=sink;this.jobs=new Map();
    this.seen=new Map();this.buffCycles=new Map();this.buffWarnings=new Set();this.observedBuffSlots=new Map();this.pendantMissing=false;this.serial=0;
    this.runeSeen=-Infinity;this.pendingRune=null;this.field=false;this.presetChecked=false;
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
    this.jobs.delete(key);this.sink.cancel(key,stop,key==='timer:'+this.config.meso);
  }
  fire(key,feature,label,options,now,{persistent=false,until=Infinity,members=null,condition=null,icon=feature}={}){
    const life=persistent || options.repeat_until_gone?0:options.repeat_count*options.repeat_interval;
    if(this.config.popups)this.sink.popup(key,label,life,condition,icon,!this.config.muted && options.sound!=='none',key==='timer:'+this.config.meso?'meso':feature);
    this.queueSound(key,feature,options,now,until,members);
  }
  queueSound(key,feature,options,now,until=Infinity,members=null){
    this.cancel(key);
    if(!this.config.muted && options.sound!=='none'){
      this.jobs.set(key,{key,feature,options,remaining:options.repeat_until_gone?Infinity:options.repeat_count,
        next:now,until,members,first:true});
    }
  }
  advanceTimers(now,mesoFrameTime=null){
    this.clock.tick(this.config,now,(t,early)=>this.fire('timer:'+t.id,t.options.voice_event,
      t.name+(early?' 종료 임박':' 시간 종료'),t.options,now),mesoFrameTime);
  }
  tick(now,mesoFrameTime=null){
    this.advanceTimers(now,mesoFrameTime);
    for(const [key,j] of [...this.jobs].sort((a,b)=>a[1].next-b[1].next)){
      if(this.config.muted || (j.first || ['fountain','janus'].includes(key)) && now>=j.until){this.cancel(key);continue;}
      if(j.remaining===0){if(this.sink.current?.key!==key)this.jobs.delete(key);continue;}
      if(this.config.auto && key==='timer:'+this.config.meso && mesoFrameTime===null)continue;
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
  observeLocation(location,now){
    const c=this.config;
    if(!c.enabled || !c.auto){this.clock.hunting=false;this.mesoUnknownSince=null;return;}
    const t=c.timers.find(t=>t.id===c.meso),hunt=location===2,key='timer:'+t.id;
    const state=this.clock.state(t);
    if(!hunt && (this.clock.hunting || state.status==='running')){
      this.clock.command(t,'pause',now);
    }
    if(hunt){
      this.mesoUnknownSince=null;
      if(!this.clock.hunting && state.status!=='running')this.clock.command(t,'start',now);
    }else if(location===3){
      this.mesoUnknownSince=null;
      this.cancel(key,true);
    }else if(this.jobs.has(key)){
      this.mesoUnknownSince??=now;
      if(now-this.mesoUnknownSince>=mesoLocationGrace){
        // Lost frames stop future repeats. Let the current voice finish if it has already begun.
        if(this.sink.current?.key===key && this.sink.current.started)this.jobs.get(key).remaining=0;
        else this.cancel(key,true);
      }
    }else{
      this.mesoUnknownSince=null;
    }
    this.clock.hunting=hunt;
  }
  mapAlert(location,visible,enabled,now){
    const action=this.clock.wasm.browser_missing_map(this.clock.mapTiming,location,visible,enabled,!!this.mapMissing,now);
    // Action::Start, Cancel and Finish are returned by the same router used by the EXE.
    const repeat={repeat_until_gone:true,repeat_interval:5};
    if(action===3){
      this.mapMissing=true;
      this.fire('minimap_missing','minimap_missing',events.minimap_missing,repeat,now,
        {condition:()=>this.mapMissing});
    }else if(action===4&&!this.config.muted&&!this.jobs.has('minimap_missing')){
      this.queueSound('minimap_missing','minimap_missing',repeat,now);
    }else if(action===1||action===2){
      this.mapMissing=false;this.cancel('minimap_missing',action===1);
    }
  }
  observeHuntingStop(location,idle,now){
    const rule=this.config.rules.hunting_stop??stopDefaults;
    const key='hunting_stop',stopped=rule.enabled!==false&&location===2&&idle===3;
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
  missingFrame(now){
    this.observeLocation(0,now);
    this.observeHuntingStop(0,0,now);
    this.clearCapture(false,false,true);
  }
  frame(f,now){
    if(f.discontinuity)this.mapAlert(0,false,false,now);
    this.mapAlert(f.location,!!f.region,this.config.minimapMissing!==false,now);
    const sampleTime=f.sampleTime??now;
    this.observeLocation(f.location,sampleTime);
    this.observeHuntingStop(f.location,f.idle,now);
    if(f.location===3)this.presetChecked=false;
    if(f.location!==2){this.clearCapture(f.location===3,true,true);this.tick(now);return;}
    this.field=true;
    const gear=f.huntingGear;
    if(!this.presetChecked && gear?.active && gear.hunting){
      this.presetChecked=true;
      if(gear.active!==gear.hunting){
        this.fire('hunting_preset','hunting_preset',
          '현재 장비는 '+gear.active+'번이에요. 사냥용 프리셋 후보는 '+gear.hunting+'번이에요.',
          {repeat_count:1,repeat_interval:5},now);
      }
    }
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
    this.tick(now,sampleTime);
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
    // Remember only slots actually seen in this hunt. A null timer still proves the icon was present.
    for(const slot of this.observedBuffSlots.keys())if(!required.has(slots[slot]))this.observedBuffSlots.delete(slot);
    for(const item of items)if(!this.observedBuffSlots.has(item.slot))this.observedBuffSlots.set(item.slot,{warned:false});
    const ended=[];
    for(const label of missing){
      const slot=slotLabels.indexOf(label),observed=this.observedBuffSlots.get(slot);
      if(observed && !observed.warned)ended.push(slot);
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
  clearCapture(reset=true,preserveMap=false,finishVisible=false){
    if(!preserveMap)this.mapAlert(0,false,false,0);
    if(!finishVisible){this.stopped=false;this.stopUnknownSince=null;}
    this.field=false;this.runeVisible=false;this.pendingRune=null;this.runeSeen=-Infinity;this.pendantMissing=false;
    if(reset)this.seen.clear();
    else this.seen.delete('booster');
    for(const key of this.jobs.keys())if(!key.startsWith('timer:')&&!(preserveMap&&key==='minimap_missing')&&!(finishVisible&&key==='hunting_stop'))this.cancel(key,!finishVisible);
    this.sink.clearCapture(preserveMap,finishVisible,this.stopped);
    if(reset)this.resetBuffs();
    this.sink.expire();
  }
}

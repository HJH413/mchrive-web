// EXE BoosterTracker and FountainTracker rules. Times are capture-clock seconds.
class BoosterTimer {
  constructor(){this.deadline=null;this.count=0;this.activation=0;this.armed=false;this.absent=null;this.interrupt();}
  interrupt(){this.region=null;this.pending=null;this.seen=-Infinity;this.lowHits=0;}
  rune(visible,now){
    if(visible===1){
      if(!this.armed){this.count=0;this.runeUsedAt=now;this.session=true;}
      this.armed=true;this.absent=null;
    }else if(visible===0){
      this.absent??=now;
      if(now-this.absent>=2)this.armed=false;
    }else this.absent=null;
  }
  observe(value,now,linked=true){
    if(value===null){this.pending=null;this.lowHits=0;return;}
    const expiry=now+value;
    if(value===0){
      if(this.deadline!==null && this.deadline-now>2)return;
    }else if(this.deadline===null || expiry>this.deadline+8){
      if(!this.pending || Math.abs(expiry-this.pending.expiry)>1.5 || now-this.pending.at>1.2){
        this.pending={expiry,at:now};return;
      }
      if(now<=this.pending.at)return;
      this.deadline=expiry;if(linked){this.count++;this.session=true;}this.activation++;this.pending=null;this.lowHits=0;
    }else if(Math.abs(expiry-this.deadline)>2)return;
    this.seen=now;this.value=value;
    this.lowHits=value>0 && value<5?this.lowHits+1:0;
  }
  state(now){
    const seconds=now-this.seen<=1.2?Math.max(0,this.value-(now-this.seen)):null;
    return {seconds,region:seconds==null?null:this.region,count:this.count,activation:this.activation,runeSession:!!this.session,runeUsedAt:this.runeUsedAt??null,warning:seconds>0 && seconds<5 && this.lowHits>=2};
  }
}

// An installation has one deadline. Losing the icon only loses its location.
class InstallationCountdown {
  constructor(maxSeconds){this.maxSeconds=maxSeconds;this.activation=0;this.reset();}
  reset(){
    this.deadline=null;this.value=null;this.forgetReading();
  }
  forgetReading(){
    this.pending=null;this.verified=null;this.region=null;this.copies=0;this.missedSince=null;
  }
  expire(now){if(this.deadline!==null && now>=this.deadline)this.reset();}
  observe(value,now){
    this.expire(now);
    this.verified=null;
    if(this.pending && now-this.pending.at>2.5)this.pending=null;
    if(!Number.isInteger(value) || value<1 || value>this.maxSeconds){
      if(this.deadline!==null)this.missedSince??=now;
      return;
    }
    this.missedSince=null;
    const expiry=now+value;
    const fresh=this.deadline===null || expiry>this.deadline+5;
    // A low digit first seen in isolation, or a reading that would cut a
    // running installation short, has to agree with a second frame.
    if((value<=10 && fresh) || (this.deadline!==null && expiry<this.deadline-2)){
      if(!this.pending || Math.abs(expiry-this.pending.expiry)>1.25 || now<=this.pending.at){
        this.pending={expiry,at:now};return;
      }
    }
    if(fresh)this.activation++;
    this.pending=null;this.deadline=expiry;this.value=value;this.verified=now;
  }
  state(now,threshold=5){
    this.expire(now);
    const seconds=this.deadline===null?null:this.deadline-now;
    const measuredLow=this.value!==null && this.value<=10;
    let mode='searching';
    if(seconds===null && this.pending)mode='confirming';
    if(seconds!==null)mode=measuredLow?(seconds<=threshold?'rechecking':'counting'):
      'estimated';
    return {seconds,mode,region:this.region,copies:this.copies,activation:this.activation,
      sampledSeconds:this.verified!==null?this.value:null,
      warning:!this.pending && seconds>0 && seconds<=threshold};
  }
}

function createIconTimer(index){
  if(index===0)return new BoosterTimer();
  return new InstallationCountdown(index===1?59:599);
}

// One background reader consumes the same captured frame, with at most one frame in flight.
class TimedIcons {
  constructor(buffs){
    this.timers=[0,1,2].map(createIconTimer);
    this.next=[0,0,0];this.resetSearch=[true,true,true];this.generation=0;this.key=null;
    this.buffs=buffs;this.pendant=new PendantTracker();this.buffNext=0;this.buffReset=true;
    this.options={};this.lastHud=null;
  }
  clear(){
    this.generation++;this.buffs.last=null;this.buffNext=0;this.buffReset=true;this.lastHud=null;this.pendant.clear();
    this.timers[0].interrupt();this.timers[0].absent=null;
    this.timers[1].forgetReading();this.timers[2].forgetReading();
    this.next.fill(0);this.resetSearch.fill(true);
  }
  start(){
    this.worker=new Worker('./icons-worker.js');this.busy=true;
    this.worker.onerror=event=>self.postMessage({kind:'error',message:event.message});
    this.worker.onmessage=({data})=>{
      if(data.done || data.kind==='ready')this.busy=false;
      if(data.kind==='error'){self.postMessage(data);return;}
      if(data.kind==='ready')return;
      const {index,seconds}=data.reading;
      const age=this.latest-data.now;
      // A late high reading still gives the original cast deadline. Low readings
      // must be recent before they can prepare a warning.
      const runningInstallation=(index===1||index===2) && Number.isInteger(seconds) && seconds-age>10;
      const stale=age>(index===0?1.2:index===3?10:2.5) && !runningInstallation;
      const changed=this.submitted!==this.generation;
      if(index===1)this.fountainRead={at:data.now,seconds,discarded:changed?'화면 변경':stale?'응답 지연':null};
      if(changed||stale)return;
      if(index===3){
        if(this.submittedBuffRevision!==this.options.revision)return;
        const reading=data.reading,options=this.options;
        this.buffs.observe(reading,data.now);
        this.lastHud=reading.hud?{key:reading.hud,region:reading.region,preview:reading.preview}:null;
        this.pendant.observe(reading,options.binding,data.now);
        const interval=this.buffs.interval(data.now);
        this.buffNext=data.now+(options.pendantEnabled?Math.min(5,interval):interval);
        return;
      }
      const timer=this.timers[index];
      if(index===0){
        timer.observe(seconds,data.now,this.options.boosterLink!==false && this.options.runeEnabled!==false);
        if(timer.seen===data.now)timer.region=data.reading.region;
        this.next[index]=module.next_read(data.now,2,seconds??-1,0,false,false);
        return;
      }
      timer.observe(seconds,data.now);
      if(timer.verified===data.now){timer.region=data.reading.region;timer.copies=data.reading.copies;}
      const checkedAt=this.latest;
      const remaining=timer.deadline===null?-1:timer.deadline-checkedAt;
      const unread=timer.missedSince!==null && checkedAt-timer.missedSince<5 && timer.deadline-data.now>5;
      this.next[index]=module.next_read(checkedAt,4,remaining,this.options.alertThresholds?.[index]??5,timer.pending!==null,unread);
    };
    this.worker.postMessage({kind:'open'});
  }
  update(location,rune,region,discontinuity,now,width,height,bounds,buffer,options={}){
    this.latest=now;
    if((options.buffPreviews&&!this.options.buffPreviews)||(options.pendantEnabled&&!this.options.pendantEnabled))this.buffNext=0;
    if(options.revision!==this.options.revision || !!options.enabled!==!!this.options.enabled){
      this.buffNext=0;
      if(options.scopeVersion!==this.options.scopeVersion || !options.enabled){
        this.buffReset=true;this.lastHud=null;this.pendant.clear();
      }
      if(!options.enabled)this.buffs.reset();
    }
    for(let i=0;i<3;i++){
      if((options.iconEnabled?.[i]!==false)===(this.options.iconEnabled?.[i]!==false))continue;
      this.generation++;
      this.timers[i]=createIconTimer(i);
      this.next[i]=0;this.resetSearch[i]=true;
    }
    this.options=options;
    if(location===3&&this.location!==3){
      this.buffs.reset();this.timers[1].reset();this.timers[2].reset();
    }
    this.location=location;
    const key=location===2 && region?[width,height,...bounds,...region].join('/'):null;
    if(this.key!==key || discontinuity)this.clear();
    this.key=key;
    const linked=options.boosterLink!==false && options.runeEnabled!==false && options.iconEnabled?.[0]!==false;
    if(!linked)Object.assign(this.timers[0],{armed:false,count:0,session:false,runeUsedAt:null});
    if(!key){
      const held=[null,...[1,2].map(i=>{
        if(options.iconEnabled?.[i]===false)return null;
        const state=this.timers[i].state(now);
        return state.seconds===null?null:{...state,mode:'held',region:null,warning:false};
      })];
      return held.some(Boolean)?held:null;
    }
    if(linked)this.timers[0].rune(rune,now);
    if(!this.worker&&(options.enabled||[0,1,2].some(i=>options.iconEnabled?.[i]!==false)))this.start();
    const states=this.timers.map((timer,i)=>options.iconEnabled?.[i]===false?null:timer.state(now,options.alertThresholds?.[i]??5));
    if(!this.busy){
      const requests=[];
      for(let index=0;index<3;index++){
        if(!states[index]||now<this.next[index])continue;
        const seconds=states[index].seconds;
        const interval=module.next_read(0,6,seconds??-1,0,false,false);
        requests.push({index,interval,reset:this.resetSearch[index]});
        this.resetSearch[index]=false;
      }
      if(options.enabled && now>=this.buffNext){
        const binding=options.binding,gear=binding?.equipment;
        const fallback=gear && !gear.items?.length && now<gear.until?
          {hud:binding.hud,until:gear.until}:null;
        requests.push({index:3,reset:this.buffReset,buffPreviews:options.buffPreviews,pendantEnabled:options.pendantEnabled,target:binding?.target,fallback,
          skipPendantIcon:options.iconConfirmed||!!gear?.items?.length,
          preview:options.pendantEnabled});
        this.buffReset=false;
      }
      if(requests.length){
        this.busy=true;this.submitted=this.generation;this.submittedBuffRevision=options.revision;
        this.worker.postMessage({now,width,height,bounds,buffer,requests},[buffer]);
      }
    }
    return states;
  }
}

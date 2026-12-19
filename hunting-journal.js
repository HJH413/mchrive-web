export const unknown={id:'',name:'캐릭터 미확인'};
export const daySeconds=86400;
export const dateAt=seconds=>new Date((seconds+9*3600)*1000).toISOString().slice(0,10);
export const midnight=day=>Date.parse(day+'T00:00:00+09:00')/1000;
export function resolveRecordingTargets(targets,roster){
  if(targets==null)return null;
  const current=new Set(roster.map(c=>c.id)),aliases=new Map();
  for(const c of roster){
    const keys=['local/'+JSON.stringify([c.account,c.name])];
    if(c.pendantTarget)keys.push('api:'+c.pendantTarget);
    for(const key of keys)aliases.set(key,aliases.has(key)&&aliases.get(key)!==c.id?null:c.id);
  }
  return [...new Set(targets.map(id=>current.has(id)?id:aliases.get(id)??id))];
}
// Share compilation within this page, but keep each consumer's WASM memory separate.
const modules=new Map();
export async function huntingKernel(name){
  if(!modules.has(name)){
    modules.set(name,WebAssembly.compileStreaming(fetch('./hunting-'+name+'.wasm'))
      .catch(error=>{modules.delete(name);throw error;}));
  }
  return (await WebAssembly.instantiate(await modules.get(name))).exports;
}
export async function journalKernels(){
  const [clock,reader]=await Promise.all([huntingKernel('clock'),huntingKernel('journal')]);
  return {clock,reader};
}

// Only changes to the observed EXP signature advance a segment's endpoint.
export class HuntRecorder{
  constructor(clock){
    this.clock=clock;this.timer=clock.browser_town_timer();this.operations=[];this.clear();
  }
  clear(){
    this.identity=this.outing=this.lastKey=this.image=this.lastActivity=this.sample=null;
    this.signature=this.continuous=this.estimate=this.start=this.end=this.key=this.saved=null;
    this.pending=[];this.interrupted=false;this.reason=null;this.excluded=null;
    this.unread=[];
  }
  flush(){
    if(this.end===null || this.saved===this.end)return;
    const duration=this.end-this.start;
    if(!duration && !this.pending.length)return;
    if(!this.outing && duration+this.pending.reduce((sum,[a,b])=>sum+b-a,0)<30)return;
    const ranges=[...this.pending,[this.start,this.end]];
    if(!this.outing){this.outing=crypto.randomUUID();ranges[0]=[this.estimate,ranges[0][1]];}
    for(const [start,end] of ranges){
      if(this.key)this.operations.push({op:'extend',key:this.key,end});
      else{
        const key=crypto.randomUUID();
        this.operations.push({op:'insert',row:{key,outing:this.outing,cid:this.identity.id,name:this.identity.name,
          start,end,image:this.image,blocked:false,reason:null}});
        this.lastKey=key;
      }
    }
    this.key=this.lastKey;this.saved=this.end;this.pending=[];
  }
  reset(reason='모니터링 중지',boundary=true){
    this.flush();
    const blocked=boundary && reason!=='앱 종료',key=this.lastKey || (blocked && this.tail);
    if(key)this.operations.push({op:'close',key,blocked,reason});
    if(boundary)this.tail=null;
    else if(key)this.tail=key;
    this.clear();
  }
  pause(){
    this.flush();
    if(!this.outing && this.end!==null && this.end>this.start)this.pending.push([this.start,this.end]);
    if(!this.outing && !this.pending.length)this.estimate=null;
    this.signature=this.continuous=this.start=this.end=this.key=this.saved=null;
  }
  interrupt(reason,when){
    if(!this.interrupted){this.pause();this.interrupted=true;this.reason=reason;}
    if(this.sample!==null && when-this.sample>60)this.reset(this.reason,false);
  }
  observe(when,signature,identity=unknown,image=null){
    const old=this.identity,known=!!identity.id,previous=!!old?.id,stamp=Math.floor(when);
    const action=this.clock.journal_segment(this.sample===null?NaN:when-this.sample,
      this.lastActivity===null?NaN:stamp-this.lastActivity,60,this.interrupted,
      old?.id===identity.id && old.name===identity.name,previous,known,previous && known && old.id!==identity.id);
    if(action===1){this.interrupt('닉네임 미확인',when);return;}
    if(action===2)this.reset('캐릭터 변경');
    if(action===3)this.reset('닉네임 매칭 변경',false);
    if(action===4)this.reset(this.reason || '유효 관측 중단',false);
    if(action===5 || action===6){
      const baseline=action===5?this.signature:null;
      this.reset(this.reason || '경험치 변화 60초 초과 대기',false);this.signature=baseline;
    }
    if(action===7 && (this.interrupted || this.start===null || when-this.sample>5))this.pause();
    this.interrupted=false;this.reason=null;this.sample=when;this.identity=identity;
    if(!known)this.image??=image;
    if(known)this.continuous??=stamp;
    const before=this.signature;this.signature=signature;
    if(before===null || before===signature)return;
    if(!this.outing)this.estimate??=Math.max(this.continuous??stamp,stamp-15);
    this.start??=stamp;this.end=this.lastActivity=stamp;
    if(this.saved===null || stamp-this.saved>=10)this.flush();
  }
  frame(frame,when,targets=null){
    if(frame.mapChanged){
      this.unread=[];
      this.signature=null;
    }
    const {signature=null,identity=unknown,image=null}=frame.journal??{};
    const route=this.clock.browser_journal_route(this.timer,frame.connected!==false,frame.location??0,
      !!frame.rail,signature!==null,frame.sampleTime);
    if(route===6){this.reset('마을로 감지');return;}
    const reason={5:'마을 판정 확인 중',7:'게임 화면 수신 중단',8:'사냥터 위치 미확인',
      9:'경험치바 미감지',10:'경험치 글자 판독 중단'}[route];
    if(route!==11){this.excluded=null;this.unread=[];}
    // A brief unreadable HUD should not split an established segment.
    // Without a valid EXP signature its saved endpoint stays unchanged.
    if(route>=8 && route<=10 && this.start!==null && when>=this.sample && when-this.sample<=5)return;
    if(reason){this.interrupt(reason,when);return;}
    if(route!==11)return;
    if(targets!==null && identity.id && !targets.includes(identity.id)){
      this.unread=[];
      if(this.excluded?.id!==identity.id)this.excluded={id:identity.id,since:frame.sampleTime};
      this.interrupt('닉네임 재확인',when);
      if(this.excluded && frame.sampleTime-this.excluded.since>=5)this.reset('기록 대상 외 캐릭터');
      return;
    }
    this.excluded=null;
    // Commit brief unreadable samples only after the same character returns.
    if(this.identity?.id && !this.interrupted && when>=this.sample && when-this.sample<=15){
      if(!identity.id){this.unread.push([when,signature]);return;}
      if(identity.id===this.identity.id){
        for(const [at,value] of this.unread)this.observe(at,value,identity);
      }
    }
    this.unread=[];
    if(targets!==null && !identity.id)this.interrupt('닉네임 미확인',when);
    else this.observe(when,signature,identity,image);
  }
  stop(reason){
    this.reset(reason);
    new Float64Array(this.clock.memory.buffer,this.timer,1)[0]=NaN;
  }
}
export function readJournal(reader,records,date,character=null,dates=null){
  const first=midnight(date),stop=first+(dates?.length??1)*daySeconds;
  const sorted=records.filter(r=>r.end>first-60 && r.start<stop+60).sort((a,b)=>a.start-b.start || a.id-b.id);
  const rows=[];
  for(const [i,row] of sorted.entries()){
    const next=sorted[i+1];let end=row.end;
    if(next && row.cid && row.outing && end>row.start && !row.blocked && row.reason==null &&
      next.cid===row.cid && next.outing===row.outing && next.end>next.start && next.start>end && next.start-end<=60)end=next.start;
    // A zero-duration boundary keeps the reader's two-minute merge from absorbing a manual interval.
    if(!dates && row.reason==='수동 기록' && end>first && row.start<stop)
      rows.push([0,'','',row.start,row.start,true,'수동 기록']);
    if(end>first && row.start<stop)rows.push([row.id,row.cid,row.name,row.start,end,row.blocked,row.reason]);
  }
  const bytes=new TextEncoder().encode(JSON.stringify({rows,midnight:first,character,dates})),ptr=reader.input(bytes.length);
  new Uint8Array(reader.memory.buffer,ptr,bytes.length).set(bytes);
  const n=reader.run(),result=JSON.parse(new TextDecoder().decode(new Uint8Array(reader.memory.buffer,reader.output(),n)));
  if(result.error)throw Error(result.error);
  return result;
}

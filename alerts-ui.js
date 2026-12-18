import {alertsPaused,watchPause} from './alert-pause.js';
import {huntingKernel} from './hunting-journal.js';
import {AlertEngine,TimerClock} from './alert-engine.js';
import {AlertStore,importAudio} from './alert-store.js';
import {AlertOutput,selectedSound} from './alert-output.js';
import {events,numbers,slots,slotLabels,female,male,newTimer,detectorRules,stopDefaults} from './alert-settings.js';

const now=()=>performance.now()/1000;
function options(select,pairs){
  const value=select.value;select.replaceChildren(...pairs.map(([id,name])=>new Option(name,id)));
  if(pairs.some(([id])=>id===value))select.value=value;
}
const fields={enabled:['감지 사용'],repeat_count:['재생 횟수',1,100],repeat_interval:['반복 간격(초)',1,3600],
  repeat_until_gone:['룬이 사라질 때까지 반복'],rune_link:['룬과 연동'],stop_at_target:['목표 도달 시 알림 중지'],
  target:['부스터 목표 횟수',1,4],alert_before:['종료 전 알림(초)',1,30],merge_window:['묶음 시간 차이(초)',0,30]};
const ruleNames={rune:'룬',hunting_stop:'사냥 멈춤',booster:'부스터',fountain:'파운틴',janus:'야누스',buffs:'일반 버프'};
export async function alertControls(el){
  const [store,wasm]=await Promise.all([new AlertStore().open(),huntingKernel('clock')]);
  // Older profiles may have disabled the minimap while auto collection was selected.
  function requireMesoMap(config){
    if(config.enabled && config.auto)config.minimapDetection=true;
  }
  requireMesoMap(store.config);
  const message=el('alerts-status'),error=e=>{message.textContent=e.message||String(e);};
  const sink=new AlertOutput(store,el('alert-stack'),s=>{message.textContent=s;});
  const clock=new TimerClock(wasm),engine=new AlertEngine(clock,store.config,sink);
  function isHuntingAlert(key){
    return key==='timer:'+store.config.meso ||
      ['rune','booster','fountain','janus','hunting_stop','hunting_preset','minimap_missing'].includes(key) ||
      /^(buff:|buff-ended:|missing:)/.test(key);
  }
  sink.paused=key=>isHuntingAlert(key)&&alertsPaused();
  watchPause(()=>{
    if(!alertsPaused())return;
    engine.stopped=false;engine.stopUnknownSince=null;
    for(const key of engine.jobs.keys())if(isHuntingAlert(key))engine.jobs.delete(key);
    for(const card of [...sink.cards])if(isHuntingAlert(card.key))sink.remove(card);
    if(sink.current && isHuntingAlert(sink.current.key))sink.stopAudio();
  });
  const rule=el('alert-rule'),editor=el('timer-edit'),sound=el('audio-sound'),feature=el('audio-event'),pack=el('alert-pack');
  let pending=Promise.resolve(),list=new Map();
  el('buff-enable').addEventListener('change',()=>{
    if(!el('buff-enable').checked){
      engine.resetBuffs();
      engine.pendantMissing=false;engine.cancel('missing:정령의 펜던트',true);sink.expire();
    }
  });
  const settingsEvents=new EventTarget();

  sink.onWindowChange=()=>settingsEvents.dispatchEvent(new Event('change'));
  const changes=new BroadcastChannel('mchrive-alert-settings-'+(localStorage.getItem('mchrive-profile-id')||''));
  async function refresh(next){
    requireMesoMap(next);
    const old=engine.config;
    for(const t of next.timers){
      const before=old.timers.find(x=>x.id===t.id);
      if(before && (t.duration!==before.duration || t.name!==before.name || t.id===next.meso && !next.enabled))clock.reset(t);
      if(!before || JSON.stringify(before)!==JSON.stringify(t) || t.id===next.meso && !next.enabled)engine.cancel('timer:'+t.id,true);
    }
    for(const t of old.timers)if(!next.timers.some(x=>x.id===t.id)){engine.cancel('timer:'+t.id,true);clock.live.delete(t.id);}
    if(old.auto!==next.auto || old.enabled!==next.enabled){
      engine.resetLocation();
      if(next.enabled && next.auto){
        const t=next.timers.find(t=>t.id===next.meso);
        clock.command(t,'pause',now());
        engine.cancel('timer:'+t.id,true);
      }
    }
    if(JSON.stringify(old.rules)!==JSON.stringify(next.rules))engine.clearCapture();
    if(old.minimapDetection!==next.minimapDetection||old.minimapMissing!==next.minimapMissing){engine.mapAlert(0,false,false,0);sink.expire();}
    if(next.muted)engine.jobs.clear();
    if(!next.popups)for(const c of [...sink.cards])sink.remove(c);
    store.config=next;engine.config=next;sink.adjust();draw();settingsEvents.dispatchEvent(new Event('change'));
  }
  function perform(fn){
    const job=pending.then(async()=>{message.textContent='';await fn();await refresh(store.config);changes.postMessage(null);});
    pending=job.catch(error);return pending;
  }
  function change(fn){return perform(()=>store.update(c=>{fn(c);requireMesoMap(c);}));}
  changes.onmessage=()=>{pending=pending.then(async()=>{
    const {readProfile}=await import('./profile-store.js'),next=await readProfile('alert-settings');
    if(next)await refresh(next);
  }).catch(error);};
  const audioChoices=()=>[...Object.entries(events).map(([k,v])=>['voice:'+numbers[k],numbers[k]+' · '+v]),...store.config.sounds.map(s=>[s.id,s.name])];
  function drawRule(){
    const base=rule.value==='hunting_stop'?stopDefaults:detectorRules.includes(rule.value)?{enabled:true}:{};
    const c={...base,...store.config.rules[rule.value]},box=el('alert-rule-fields');box.replaceChildren();
    for(const [key,val] of Object.entries(c)){
      if(key==='required'){
        const group=document.createElement('fieldset'),legend=document.createElement('legend');legend.textContent='확인할 버프';group.append(legend);
        slots.forEach((s,i)=>{const label=document.createElement('label'),input=document.createElement('input');
          input.type='checkbox';input.value=s;input.name='required';input.checked=val.includes(s);label.append(input,slotLabels[i]);group.append(label);});
        box.append(group);continue;
      }
      if(!fields[key])continue;
      const [text,min,max]=fields[key],label=document.createElement('label'),input=document.createElement('input');
      input.name=key;input.type=min===undefined?'checkbox':'number';
      if(min===undefined){input.checked=val;label.append(input,text);}
      else{input.min=rule.value==='hunting_stop'&&key==='repeat_count'?0:min;input.max=rule.value==='buffs' && key==='alert_before'?3600:rule.value==='buffs' && key==='repeat_count'?5:max;
        input.value=val;input.required=true;label.append(rule.value==='hunting_stop'&&key==='repeat_count'?'재생 횟수 (0은 경험치가 변할 때까지 반복)':text,input);}
      box.append(label);
    }
  }
  function drawTimer(){
    const t=store.config.timers.find(x=>x.id===editor.value)??newTimer('',30),o=t.options;
    el('timer-name').value=t.name;el('timer-duration').value=t.duration;
    const meso=t.id===store.config.meso;el('timer-duration').min=meso?60:1;el('timer-duration').max=meso?120:604800;
    for(const [id,k] of [['event','voice_event'],['sound','sound'],['volume','volume'],['before','alert_before'],['count','repeat_count'],['interval','repeat_interval']])el('timer-'+id).value=o[k];
    el('timer-restart').checked=o.auto_restart;
  }
  function clocks(){
    for(const [id,label] of list){
      const t=store.config.timers.find(x=>x.id===id);if(!t)continue;
      const r=clock.state(t),text=t.name+' · '+Math.ceil(r.remaining)+'초 · '+({ready:'준비',running:'진행 중',paused:'일시정지',finished:'종료'})[r.status];
      if(label.textContent!==text)label.textContent=text;
    }
  }
  function drawList(){
    const c=store.config,custom=c.timers.filter(t=>t.id!==c.meso),meso=c.timers.find(t=>t.id===c.meso);
    list=new Map();el('timer-list').replaceChildren(...[meso,...custom].map(t=>{
      const li=document.createElement('li'),label=document.createElement('strong');li.dataset.id=t.id;li.append(label);list.set(t.id,label);
      function button(text,fn,disabled=false){const b=document.createElement('button');b.textContent=text;b.disabled=disabled;b.onclick=fn;li.append(b);}
      for(const [cmd,title] of [['start','시작'],['pause','일시정지'],['restart','재시작'],['reset','초기화']])
        button(title,()=>{engine.timerCommand(t,cmd,now());clocks();},t===meso && !c.enabled && ['start','restart'].includes(cmd));
      if(t!==meso){
        for(const [step,title] of [[-1,'위로'],[1,'아래로']])button(title,()=>change(d=>{
          const a=d.timers.filter(x=>x.id!==d.meso),i=a.findIndex(x=>x.id===t.id),j=i+step;
          if(i>=0 && a[j]){[a[i],a[j]]=[a[j],a[i]];d.timers=[...a,d.timers.find(x=>x.id===d.meso)];}
        }),!custom[custom.indexOf(t)+step]);
        button('삭제',()=>change(d=>{d.timers=d.timers.filter(x=>x.id!==t.id);}));
      }
      return li;
    }));clocks();
  }
  function drawAudio(){
    const c=store.config;el('backup-audio').muted=c.muted;el('backup-audio').volume=(c.master/100)**2;options(sound,audioChoices());sound.value=selectedSound(c,feature.value);
    const custom=c.sounds.find(s=>s.id===sound.value);
    el('sound-name').value=custom?.name??'';
    el('sound-rename').disabled=el('sound-name').disabled=el('sound-remove').disabled=!custom;el('audio-volume').value=c.bindings[feature.value].volume;
    el('pack-remove').disabled=!c.packs.some(p=>p.id===pack.value);
  }
  function draw(){
    const c=store.config;drawRule();el('meso-auto').checked=c.auto;el('meso-enabled').checked=c.enabled;
    options(editor,[['','새 사용자 타이머'],...c.timers.map(t=>[t.id,t.name])]);
    options(el('timer-sound'),[['none','소리 없음'],...audioChoices()]);drawTimer();drawList();
    options(pack,[[female,'기본음성(여성)'],[male,'기본음성(남성)'],['','개별 설정'],...c.packs.map(p=>[p.id,p.name])]);
    pack.value=c.pack??'';el('alert-master').value=c.master;el('alert-muted').checked=c.muted;el('alert-popups').checked=c.popups;drawAudio();
  }
  options(rule,Object.entries(ruleNames));options(feature,Object.entries(events));rule.onchange=drawRule;feature.onchange=drawAudio;editor.onchange=drawTimer;
  el('alert-rule-form').onsubmit=e=>{
    e.preventDefault();const key=rule.value,value={};
    for(const input of el('alert-rule-fields').querySelectorAll('input')){
      if(input.name==='required'){value.required??=[];if(input.checked)value.required.push(input.value);}
      else value[input.name]=input.type==='checkbox'?input.checked:input.valueAsNumber;
    }
    change(c=>{c.rules[key]=value;});
  };
  el('timer-form').onsubmit=e=>{
    e.preventDefault();const existing=editor.value,id=existing||crypto.randomUUID(),n=k=>el('timer-'+k).valueAsNumber;
    const t=newTimer(el('timer-name').value.trim(),n('duration'),id,{voice_event:el('timer-event').value,sound:el('timer-sound').value,
      volume:n('volume'),alert_before:n('before'),repeat_count:n('count'),repeat_interval:n('interval'),auto_restart:el('timer-restart').checked});
    change(c=>{
      const i=c.timers.findIndex(x=>x.id===id);
      if(existing && i<0)throw Error('타이머 목록이 변경되었습니다.');
      if(i<0)c.timers.push(t);
      else{
        if(clock.state(t).status==='running' && (c.timers[i].duration!==t.duration || c.timers[i].name!==t.name))throw Error('일시정지 후 이름과 시간을 변경해주세요.');
        c.timers[i]=t;
      }
    });
  };
  for(const [id,key] of [['meso-auto','auto'],['meso-enabled','enabled'],['alert-muted','muted'],['alert-popups','popups']])
    el(id).onchange=e=>{const v=e.target.checked;change(c=>{c[key]=v;});};
  el('alert-master').onchange=e=>{const v=e.target.valueAsNumber;change(c=>{c.master=v;});};
  el('audio-volume').onchange=e=>{const v=e.target.valueAsNumber,k=feature.value;change(c=>{c.bindings[k].volume=v;});};
  sound.onchange=()=>{const k=feature.value,v=sound.value;change(c=>Object.assign(c.bindings[k],{sound:v,voice_pack_context:c.pack}));};
  pack.onchange=()=>{const id=pack.value||null;change(c=>{c.pack=id;});};
  el('audio-follow').onclick=()=>{const k=feature.value;change(c=>{c.bindings[k].sound='voice:'+numbers[k];delete c.bindings[k].voice_pack_context;});};
  el('audio-preview').onclick=()=>{sink.stopAudio();sink.play('preview',feature.value,{});};
  for(const [id,isPack] of [['pack-add',true],['sound-add',false]])el(id).onchange=e=>{
    const files=[...e.target.files];e.target.value='';if(files.length)perform(()=>importAudio(store,files,isPack));
  };
  el('pack-remove').onclick=()=>{const id=pack.value;change(c=>{
    if(!c.packs.some(p=>p.id===id))return;c.packs=c.packs.filter(p=>p.id!==id);if(c.pack===id)c.pack=female;
  });};
  el('sound-rename').onclick=()=>{
    const id=sound.value,name=el('sound-name').value.trim();
    if(!name){error(Error('이름을 입력하세요.'));return;}
    change(c=>{const selected=c.sounds.find(s=>s.id===id);if(selected)selected.name=name;});
  };
  el('sound-remove').onclick=()=>{const id=sound.value;change(c=>{
    if(!c.sounds.some(s=>s.id===id))return;c.sounds=c.sounds.filter(s=>s.id!==id);
    for(const [k,b] of Object.entries(c.bindings))if(b.sound===id)b.sound='voice:'+numbers[k];
    for(const t of c.timers)if(t.options.sound===id)t.options.sound='voice:06';
  });};
  el('alert-floating').onclick=()=>sink.pip?sink.pip.close():sink.openFloating().catch(error);
  draw();const timer=setInterval(()=>{engine.tick(now());clocks();},200);
  window.addEventListener('pagehide',()=>{clearInterval(timer);sink.stopAudio();sink.pip?.close();changes.close();});
  return {watchMeso:fn=>{engine.onMeso=fn;},settingsEvents,assetReading:(reading,name,account)=>sink.showAssetReading(reading,name,account),setJournalStatus:(...state)=>sink.setJournalStatus(...state),openBanner:()=>sink.openFloating(),isBannerOpen:()=>!!sink.pip && !sink.pip.closed,async positionBanner(){
      if(sink.pip && !sink.pip.closed){
        sink.pip.close();
        return;
      }
      await sink.previewBanner();
    },
    config:()=>store.config,update:change,clock:t=>clock.state(t),play:(id,o={})=>{sink.stopAudio();return sink.play('preview',id,o);},silence:()=>sink.stopAudio(),
    timer:(t,cmd)=>engine.timerCommand(t,cmd,now()),timers:()=>store.config.timers.map(({id,name})=>({id,name})),
    preview(id){
      const timer=store.config.timers.find(t=>'timer:'+t.id===id),label=timer?.name??events[id];
      if(!label)return;
      const feature=timer?.options.voice_event??id;
      engine.fire('test:'+id,feature,label,{...timer?.options,repeat_count:1,repeat_interval:3,repeat_until_gone:false},now());
      engine.tick(now());
    },options(){const {fountain,janus,booster}=store.config.rules;
      const enabled=id=>store.config.rules[id]?.enabled!==false;
      return {warnMissingMap:store.config.minimapMissing===true,autoMeso:store.config.enabled&&store.config.auto,checkPreset:true,runeEnabled:enabled('rune'),stopEnabled:enabled('hunting_stop'),needExperience:!engine.huntStarted,iconEnabled:['booster','fountain','janus'].map(enabled),alertThresholds:[5,fountain.alert_before,janus.alert_before],boosterLink:booster.rune_link};},
    frame:f=>{engine.frame(f,now());f.huntStarted=engine.huntStarted;},missing:()=>engine.missingFrame(now()),stop:(keepBanner=false,monitorOnly=false)=>{
      if(!keepBanner)sink.closeFloating();
      engine.clearCapture();engine.presetMismatch=null;engine.resetLocation();
      if(monitorOnly&&!store.config.auto)return;
      engine.onMeso?.(monitorOnly?'사냥 감지 중지':'공유 중지',now());
      const t=store.config.timers.find(t=>t.id===store.config.meso);clock.reset(t);engine.cancel('timer:'+t.id,true);clocks();},settled:()=>pending};
}

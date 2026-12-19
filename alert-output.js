import {asData} from './alert-store.js';
import {mountPauseControl,alertsPaused,watchPause} from './alert-pause.js';
import {floatingMeter} from './floating-meter.js';
import {floatingBuffs} from './floating-buffs.js';
import {alertIcon,backgroundNotice} from './browser-settings.js';
import {female,male,numbers} from './alert-settings.js';

export function selectedSound(c,event){
  const binding=c.bindings[event],number=numbers[event],pack=c.packs.find(p=>p.id===c.pack);
  const hasClip=[female,male].includes(c.pack) || !!pack?.clips[number];
  if(!binding || (hasClip && binding.voice_pack_context!==c.pack) ||
    !(/^voice:(0[1-9]|1[0-6])$/.test(binding.sound) || c.sounds.some(s=>s.id===binding.sound)))return 'voice:'+number;
  return binding.sound;
}
const visibleMs=5000;
const voiceWaitMs=1000;
const assetReadingKey='asset-reading';

// Foreground accents and dark surfaces used by both popup hosts.
const colors={
  meso:['#ffdb71','#4f411d'],rune:['#d9a8ff','#473055'],booster:['#ffad76','#543321'],
  fountain:['#80d5ff','#1d4055'],janus:['#b9c2ff','#363958'],hunting_stop:['#ff9e9a','#562e33'],
  minimap_missing:['#ffbf8b','#513b2e'],hunting_preset:['#98d4f2','#294655'],
  missing_pendant:['#f8aedd','#523449'],missing_buff:['#e9a5c2','#503141'],
  buff_main_exp:['#b8eb95','#344c2b'],buff_extra_exp:['#83dfae','#264c3b'],
  buff_meso_item:['#efd799','#4b412b'],buff_exp_potion:['#a8d9ab','#2a4731'],
  buff_meso_potion:['#d3ce87','#454529'],buff_hunting:['#91dcd8','#244a48'],
  asset:['#70d4c3','#234a42'],custom:['#a8c6da','#344654']
};

// A document PiP window may not share the app's authenticated service worker.
// Load the fixed set of icons in the app and reuse them across window moves.
const iconSources=new Map();
function setAlertImage(image,url){
  image.alt='';
  image.hidden=true;
  image.onload=()=>{image.hidden=false;};
  image.onerror=()=>{iconSources.delete(url);image.remove();};
  if(!iconSources.has(url)){
    iconSources.set(url,fetch(url).then(async response=>{
      const blob=await response.blob();
      if(!response.ok || !blob.type.startsWith('image/'))throw Error('Invalid alert image');
      return 'data:'+blob.type+';base64,'+await asData(blob);
    }));
  }
  iconSources.get(url).then(src=>{image.src=src;},()=>{
    iconSources.delete(url);
    image.remove();
  });
}

export class AlertOutput{
  constructor(store,stack,report){
    this.store=store;this.stack=stack;this.home=stack.parentNode;this.report=report;this.cards=[];this.audio=new Audio();
    this.audio.addEventListener('playing',()=>{
      if(!this.current)return;
      const {key}=this.current;
      this.current.started=true;
      this.onStarted?.(key,performance.now()/1000);
      this.releaseWaitingCard(key);
    });
    this.audio.addEventListener('ended',()=>this.stopAudio());
    this.audio.addEventListener('error',()=>{if(this.current){this.stopAudio();report('알림음을 재생할 수 없습니다. 음성 설정을 확인해주세요.');}});
  }
  busy(){return !!this.current;}
  async source(sound){
    const c=this.store.config;
    let ref=c.sounds.find(s=>s.id===sound)?.file;
    if(!ref){
      const n=/^voice:(0[1-9]|1[0-6])$/.exec(sound)?.[1]??'06';
      ref=c.packs.find(p=>p.id===c.pack)?.clips[n];
      if(!ref)return {url:new URL('./voices/'+(c.pack===male?'male':'female')+'/'+n+'.wav',location.href).href};
    }
    const file=await this.store.blob(ref);
    if(!file)throw Error('선택한 음성 파일을 찾을 수 없습니다.');
    return {url:URL.createObjectURL(file),owned:true};
  }
  adjust(){
    const c=this.store.config;
    if(c.muted){
      this.stopAudio();
      for(const card of this.cards)if(card.voiceTimeout!=null)this.releaseCard(card);
      return;
    }
    if(this.current){
      const {feature,options}=this.current;
      this.audio.volume=((options.volume??100)/100*(c.bindings[feature]?.volume??100)/100*c.master/100)**2;
    }
  }
  play(key,feature,options){
    if(this.paused?.(key) || this.current || this.store.config.muted)return false;
    const sound=feature==='custom'?options.sound:selectedSound(this.store.config,feature);
    if(sound==='none')return false;
    const ticket={key,feature,options};this.current=ticket;this.adjust();
    this.source(sound).then(async source=>{
      if(this.current!==ticket){if(source.owned)URL.revokeObjectURL(source.url);return;}
      this.owned=source.owned?source.url:null;this.audio.src=source.url;await this.audio.play();
    }).catch(e=>{if(this.current===ticket){this.stopAudio();this.report(e.name==='NotAllowedError'?'소리 미리 듣기를 눌러 브라우저 오디오를 활성화해주세요.':e.message);}});
    return true;
  }
  stopAudio(){
    if(!this.current)return;
    const {key}=this.current;
    this.current=null;this.audio.pause();this.audio.removeAttribute('src');this.audio.load();
    if(this.owned){URL.revokeObjectURL(this.owned);this.owned=null;}
    this.releaseWaitingCard(key);
  }
  cancel(key,stop,dismiss=false){
    if(!stop)return;
    for(const card of this.cards)if(card.key===key && (dismiss || card.voiceTimeout!=null))this.remove(card);
    if(this.current?.key===key)this.stopAudio();
  }
  showAssetReading(reading,name,account){
    if(!reading?.visitId){
      this.cancel(assetReadingKey,true,true);
      return;
    }
    if(!this.pip || this.pip.closed || !this.store.config.popups || !reading.settled || reading.error)return;
    if(!name || !account || reading.confirmed?.name!==name || reading.confirmed.account!==account){
      if(this.assetMissingVisit!==reading.visitId){
        this.cancel(assetReadingKey,true,true);
        this.assetMissingVisit=reading.visitId;
        this.assetVisit=null;
        this.popup(assetReadingKey,'닉네임을 확인할 수 없어요',0,null,'meso');
      }
      return;
    }
    if(reading.visitId===this.assetVisit)return;
    const fields=[];
    if(reading.wallet!=null || reading.bank!=null)fields.push('메소');
    if(reading.source==='storage' && reading.bankShards!=null)fields.push('창고 조각');
    if(reading.walletShards!=null)fields.push('소지 조각');
    if(!fields.length)return;
    this.assetMissingVisit=null;
    this.assetVisit=reading.visitId;
    const source=reading.source==='storage'?'창고':'인벤토리';
    this.cancel(assetReadingKey,true,true);
    this.popup(assetReadingKey,source+' · '+fields.join('·')+' 감지 완료',0,null,'meso');
  }
  popup(key,label,_life,condition,iconKey,waitForVoice=false,feature=iconKey){
    if(this.paused?.(key))return;
    const icon=alertIcon(iconKey);
    const existing=this.cards.find(card=>card.label===label && card.icon===icon &&
      (card.key==='preview:banner')===(key==='preview:banner') &&
      (card.key==='timer:'+this.store.config?.meso)===(key==='timer:'+this.store.config?.meso));
    if(existing){
      Object.assign(existing,{key,condition});
      if(existing.node)existing.node.dataset.key=key;
      if(!waitForVoice && existing.voiceTimeout!=null)this.releaseCard(existing);
      return;
    }
    const [accent,surface]=colors[key===assetReadingKey?'asset':feature]??colors.custom;
    const card={key,label,icon,condition,accent,surface,node:null,end:Infinity};
    this.cards.push(card);
    if(waitForVoice)card.voiceTimeout=setTimeout(()=>this.releaseCard(card),voiceWaitMs);
    else this.releaseCard(card);
  }
  releaseWaitingCard(key){
    const card=this.cards.find(c=>c.key===key && c.voiceTimeout!=null);
    if(card)this.releaseCard(card);
  }
  releaseCard(card){
    if(card.voiceTimeout!=null && card.condition && !card.condition()){
      this.remove(card);
      return;
    }
    clearTimeout(card.voiceTimeout);
    card.voiceTimeout=null;
    if(card.key!=='preview:banner' && card.key!==assetReadingKey)card.notice=backgroundNotice(card.label,card.key,card.icon);
    this.display();
  }
  display(){
    const doc=this.stack.ownerDocument,capacity=this.pip?Infinity:Math.max(1,Math.floor((doc.defaultView.innerHeight-24)/78));
    let visible=this.cards.filter(c=>c.node).length;
    for(const c of this.cards){
      if(c.node || c.voiceTimeout!=null || visible>=capacity)continue;
      const node=doc.createElement('div'),close=doc.createElement('button');
      node.className='alert-card';node.dataset.key=c.key;node.setAttribute('role','status');
      close.textContent='×';close.setAttribute('aria-label','알림 닫기');
      close.onclick=()=>{this.remove(c);this.display();};
      const image=doc.createElement('img');setAlertImage(image,c.icon);image.width=image.height=40;
      node.dataset.label=c.label;
      node.style.setProperty('--alert-accent',c.accent);
      node.style.setProperty('--alert-surface',c.surface);
      const caption=doc.createElement('span');caption.textContent=c.label;
      const timer=doc.createElement('span');
      timer.className='alert-countdown';
      timer.textContent=visibleMs/1000+'s';
      timer.setAttribute('aria-hidden','true');
      timer.title='알림이 닫힐 때까지 남은 초';
      c.timer=timer;
      node.append(image,caption,timer,close);this.stack.append(node);c.node=node;
      const shown=performance.now();
      c.end=shown+visibleMs;
      c.timeout=setTimeout(()=>this.expire(),visibleMs);visible++;
      if(this.pip)node.scrollIntoView({block:'nearest'});
    }
  }
  remove(c){clearTimeout(c.voiceTimeout);clearTimeout(c.timeout);c.notice?.close();c.node?.remove();this.cards=this.cards.filter(x=>x!==c);}
  expire(){
    const now=performance.now();
    for(const card of [...this.cards]){
      if(card.node){
        const repeating=this.hasRepeatingVoice?.(card.key);
        if(now>=card.end && !repeating)this.remove(card);
        else if(this.pip){
          const remaining=Math.max(0,card.end-now);
          const timer=card.timer;
          const isRepeating=timer.classList.toggle('is-repeating',!!repeating);
          const label=isRepeating?'↻':Math.ceil(remaining/1000)+'s';
          if(!isRepeating)timer.style.setProperty('--alert-remaining',Math.min(1,remaining/visibleMs)*100+'%');
          if(timer.textContent!==label){
            timer.textContent=label;
            timer.title=isRepeating?'음성 반복 중':'알림이 닫힐 때까지 남은 초';
          }
        }
      }else if(card.condition && !card.condition())this.remove(card);
    }
    this.display();
  }
  clearCapture(preserveMap=false,finishVisible=false,preserveHuntingStop=false,playing=null){
    const keep=key=>key===assetReadingKey||key==='preview:banner'||key.startsWith('timer:')||
      preserveMap&&key==='minimap_missing'||preserveHuntingStop&&key==='hunting_stop';
    for(const c of [...this.cards])if(!keep(c.key)){
      if(!finishVisible || !c.node)this.remove(c);
    }
    if(!finishVisible&&this.current&&this.current.key!==playing&&!keep(this.current.key)&&this.current.key!=='preview')this.stopAudio();
  }
  setJournalStatus(text='화면 공유 대기',shared=false,bossMode=false,summary=null){
    this.journalStatus=text;this.shared=shared;this.bossMode=bossMode;
    this.buffSummary=shared&&!bossMode?summary:null;
    if(!this.pip)return;
    const doc=this.pip.document,idle=doc.querySelector('.alert-idle');
    if(idle.textContent!==text)idle.textContent=text;
    doc.body.dataset.hunting=shared?(bossMode?'boss':'running'):'waiting';
    doc.querySelector('.alert-empty').hidden=!!this.buffSummary;
    this.buffPanel.update(this.buffSummary);
  }
  closeFloating(){
    this.windowRequest=null;
    this.pip?.close();
  }
  async openFloating(){
    if(this.pip && !this.pip.closed)return;
    const owner=window.frameElement?.id==='browser-services'?parent:window;
    if(!owner.documentPictureInPicture)throw Error('이 브라우저에서는 게임 위 알림창을 열 수 없습니다.');
    const request=this.windowRequest={};
    const win=await owner.documentPictureInPicture.requestWindow({width:560,height:198});
    if(request!==this.windowRequest){win.close();return;}
    this.pip=win;win.document.title='Mchrive 알림';
    for(const style of document.querySelectorAll('style'))win.document.head.append(style.cloneNode(true));
    const doc=win.document;
    doc.documentElement.lang='ko';
    doc.body.classList.add('alert-window');
    const header=doc.createElement('header'),logo=doc.createElement('img');
    setAlertImage(logo,alertIcon());
    const brand=doc.createElement('strong'),dot=doc.createElement('span');
    brand.className='alert-brand';brand.textContent='Mchrive';dot.textContent='.';brand.append(dot);
    const area=doc.createElement('section');area.className='alert-content';area.setAttribute('aria-label','버프 및 사냥 알림');
    const idle=doc.createElement('div');idle.className='alert-idle';idle.setAttribute('role','status');
    const empty=doc.createElement('div');empty.className='alert-empty';empty.textContent='다음 알림 대기 중';
    const dots=doc.createElement('span');dots.className='waiting-dots';dots.setAttribute('aria-hidden','true');
    for(let i=0;i<3;i++)dots.append(doc.createElement('i'));
    function updateWaiting(){
      if(alertsPaused())empty.textContent='사냥 알림이 일시정지됐어요';
      else empty.replaceChildren('다음 알림 대기 중',dots);
    }
    updateWaiting();
    const stopWatching=watchPause(updateWaiting);
    area.append(this.stack,empty);
    const meter=floatingMeter(doc,owner);
    this.buffPanel=floatingBuffs(doc,(image,key)=>setAlertImage(image,alertIcon(key)));
    area.append(meter.panel,this.buffPanel.panel);
    const refresh=()=>{if(this.bossMode)meter.update()};
    this.refreshMeter=refresh;owner.addEventListener('mchrive-meter-frame',refresh);
    header.append(logo,brand,idle);
    const controls=doc.createElement('span');
    header.append(controls);
    const unmountPause=mountPauseControl(controls);
    doc.body.append(header,area);
    this.setJournalStatus(this.journalStatus,this.shared,this.bossMode,this.buffSummary);
    refresh();
    win.addEventListener('pagehide',()=>{
      unmountPause();
      stopWatching();
      owner.removeEventListener('mchrive-meter-frame',refresh);
      if(this.pip!==win)return;
      this.refreshMeter=null;this.buffPanel=null;
      this.home.append(this.stack);this.pip=null;this.onWindowChange?.();
    },{once:true});
    this.onWindowChange?.();
    this.display();
  }
  async previewBanner(){
    await this.openFloating();
    if(!this.pip || this.pip.closed)return;
    const prior=this.cards.find(card=>card.key==='preview:banner');
    if(prior)this.remove(prior);
    this.popup('preview:banner','샘플 알림');
  }
}

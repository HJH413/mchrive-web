import {profileName} from './profile-store.js';
import {growthDomain,readEquipment} from './account-store.js';
export function buffControls(byId){
  const enabled=byId('buff-enable'),pendant=byId('pendant-enable'),key=byId('gear-key');
  const character=byId('gear-character'),canvas=byId('gear-hud');
  const message=byId('gear-message');
  enabled.checked=localStorage.getItem(profileName('buff-detection'))==='true';
  pendant.checked=localStorage.getItem(profileName('pendant-detection'))!=='false';
  let lastState=null,lastAt=0;
  let binding=null,lastHud=null,running=false,scopeVersion=0,revision=0,catalogRequest,equipmentRequest;
  let registered=null,maintenanceRetry,lastAutomatic=null;
  let confirmed=null,iconConfirmed=false,inTown=false,freshVisit=false;
  let acceptedTarget=null,review=null,reviewId=0;
  const manualRefreshUntil=new Map();
  function applyTarget(){
    if(!registered || key.value.trim())return;
    character.replaceChildren(new Option(registered.label,'local/'+registered.id));
  }
  function available(){return running && enabled.checked && pendant.checked;}
  function refresh(){
    pendant.disabled=!enabled.checked;
    byId('pendant-setup').hidden=!available();
    byId('gear-bind').disabled=!available() || !lastHud?.preview || !character.value || !!binding;
    if(!enabled.checked)byId('buff-status').textContent='꺼짐';
    if(!enabled.checked || !pendant.checked)byId('pendant-status').textContent='꺼짐';
  }
  function unlink(){
    acceptedTarget=null;review=null;
    confirmed=null;iconConfirmed=false;binding=null;lastHud=null;revision++;scopeVersion++;canvas.width=1;canvas.height=1;
    equipmentRequest?.abort();equipmentRequest=null;message.textContent='';
    byId('pendant-status').textContent='캐릭터 미확인';refresh();
  }
  function reset(){
    lastAutomatic=null;inTown=false;freshVisit=false;
    clearTimeout(maintenanceRetry);clearMaintenance('pendant-list');clearMaintenance('pendant');
    if(registered)clearMaintenance(registered.id+'/character/item-equipment');
    unlink();catalogRequest?.abort();catalogRequest=null;character.replaceChildren();key.value='';applyTarget();
  }
  enabled.onchange=pendant.onchange=()=>{
    localStorage.setItem(profileName('buff-detection'),String(enabled.checked));
    localStorage.setItem(profileName('pendant-detection'),String(pendant.checked));
    reset();lastState=null;byId('buff-status').textContent=enabled.checked?'판독 대기':'꺼짐';
  };
  character.onchange=unlink;
  key.oninput=()=>{clearTimeout(maintenanceRetry);clearMaintenance('pendant-list');catalogRequest?.abort();character.replaceChildren();unlink();applyTarget();};
  byId('gear-unbind').onclick=reset;
  byId('gear-form').onsubmit=async event=>{
    event.preventDefault();
    clearTimeout(maintenanceRetry);
    if(!available() || !key.value.trim())return;
    catalogRequest?.abort();const request=new AbortController();catalogRequest=request;
    character.replaceChildren();unlink();message.textContent='캐릭터 조회 중';
    try{
      const payload=await nexonRead('character/list',key.value.trim(),request.signal,'pendant-list');
      if(request.signal.aborted)return;
      character.add(new Option('선택',''));
      for(const account of payload.account_list)for(const row of account.character_list){
        if(row.ocid && row.character_name)character.add(new Option(row.world_name+' · '+row.character_name,row.ocid));
      }
      message.textContent='공유 화면에서 확인한 캐릭터를 선택하세요.';
    }catch(e){if(!request.signal.aborted){
      message.textContent=e.message;
      if(isMaintenance(e.code))maintenanceRetry=setTimeout(()=>byId('gear-load').click(),60000);
    }}
    refresh();
  };
  byId('gear-bind').onclick=()=>{
    if(!available() || !lastHud?.preview || !character.value)return;
    binding={target:character.value,hud:lastHud.key,equipment:null};
    message.textContent=character.selectedOptions[0].text+' 연결됨';revision++;scopeVersion++;refresh();
  };
  async function equipment(now,force=false){
    if(!binding || equipmentRequest || now<(binding.equipment?.until??0))return;
    const target=binding,request=new AbortController();equipmentRequest=request;
    try{
      const analysis=target.target.startsWith('local/')?
        await readEquipment(target.target.slice(6),request.signal,force):
        await growthDomain('equipment',await nexonRead('character/item-equipment?ocid='+encodeURIComponent(target.target),key.value.trim(),request.signal,'pendant'));
      if(target===binding && !request.signal.aborted){
        const seconds=analysis.checkedAt?(Date.parse(analysis.checkedAt)+300000-Date.now())/1000:300;
        target.error='';target.equipment={...pendantEquipment(analysis),until:performance.now()/1000+Math.max(0,seconds)};
      }
    }catch(e){
      if(target===binding && !request.signal.aborted){target.error='장비 정보를 조회하지 못했습니다.';target.equipment={items:null,until:now+(isMaintenance(e.code)?60:300)};}
    }finally{
      if(equipmentRequest===request){
        if(target===binding&&target.automatic&&target.equipment&&!request.signal.aborted)
          lastAutomatic={target:target.target,equipment:target.equipment,error:target.error};
        equipmentRequest=null;revision++;
      }
    }
  }
  refresh();
  return {
    currentPendant(frameResult){return confirmed??frameResult??(iconConfirmed?{status:'버프창에서 확인'}:null);},
    acceptHuntingGear(id,accept){
      if(!review || review.id!==id || review.target!==binding?.target || inTown)return;
      acceptedTarget=accept?review.target:null;
      review.accepted=accept;
    },
    refreshState(){
      const availableNow=available()&&!!binding&&binding.hud===lastHud?.key;
      return {available:availableNow,pending:!!equipmentRequest,remaining:Math.max(0,Math.ceil((manualRefreshUntil.get(binding?.target)??0)-performance.now()/1000)),error:binding?.error??'',
        review:review&&{id:review.id,accepted:review.accepted},pendantConfirmed:iconConfirmed};
    },
    async refreshEquipment(){
      const state=this.refreshState(),now=performance.now()/1000;
      if(!state.available||state.pending||state.remaining)return;
      manualRefreshUntil.set(binding.target,now+300);confirmed=null;iconConfirmed=false;lastAutomatic=null;binding.equipment=null;scopeVersion++;revision++;await equipment(now,true);
    },
    setTarget(next){
      if(registered?.id===next?.id && registered?.label===next?.label)return;
      registered=next;
      if(!key.value.trim()){if(!binding?.automatic)unlink();character.replaceChildren();applyTarget();}
    },
    setRunning(value){running=value;if(!value)reset();refresh();},
    options(){return {enabled:enabled.checked,pendantEnabled:available()&&!confirmed,iconConfirmed,revision,scopeVersion,binding};},
    show(data){
      const now=performance.now()/1000;
      let state=data?.buffs;
      if(data){lastState=state;lastAt=now;}
      else if(running && lastState){
        const gap=Math.round(now-lastAt);
        state={items:lastState.items.filter(i=>i.remaining!==null && i.remaining+2>=gap)
          .map(i=>({...i,remaining:Math.max(0,i.remaining-gap),warning:false})),missing:[],slots:null};
      }else lastState=null;
      const rows=state?.items.map(i=>i.label+' · 사용 중'+(i.remaining==null?'':' · '+i.remaining+'초')+(i.warning?' · 종료 임박':''))??[];
      if(state?.missing.length)rows.push('미감지 · '+state.missing.join(', '));
      byId('buff-status').textContent=enabled.checked?(rows.join(' / ') || (state?.slots?'감지된 버프 없음':'판독 대기')):'꺼짐';
      let result=data?.pendant;
      if(data?.location===3 && running){
        acceptedTarget=null;review=null;
        if(!inTown){
          confirmed=null;iconConfirmed=false;lastAutomatic=null;freshVisit=true;scopeVersion++;revision++;
          equipmentRequest?.abort();equipmentRequest=null;
          if(binding?.automatic)binding=null;
          if(binding)binding.equipment=null;
        }
        inTown=true;
      }else if(data?.location===2)inTown=false;
      const presetHud=data?.presetHud;
      if(confirmed && (now>=binding?.equipment?.until ||
          (binding?.automatic && presetHud?.target && binding.target!=='local/'+presetHud.target))){
        confirmed=null;iconConfirmed=false;scopeVersion++;revision++;
      }
      if(available() && data?.location===2 && result?.scopeVersion===scopeVersion && result.iconPresent)iconConfirmed=true;
      if(available() && iconConfirmed)result={...result,status:'버프창에서 확인'};
      if(available() && inTown)result={status:'사냥터 재진입 대기'};
      else if(confirmed)result=confirmed;
      else if(data?.location===2 && available() && binding && result?.hud){
        const same=binding.automatic ? 'local/'+result.character?.target===binding.target : result.hud.key===binding.hud;
        const gear=binding.equipment;
        if(same && gear && !binding.error && now<gear.until){
          result={...result,locations:gear.locations,items:gear.items??[]};
          if(gear.items?.length)result.status='장착 장비에서 확인';
          if(gear.items?.length || result.status==='버프창에서 확인')confirmed=result;
        }
      }
      if(data)data.pendant=result;
      byId('pendant-status').textContent=enabled.checked && pendant.checked?
        [result?.status??'캐릭터 미확인',...pendantLocationLabels(result?.locations),...(result?.items??[]).map(i=>i.name+(i.expires?' · 만료 '+i.expires.slice(0,10):''))].join(' / '):'꺼짐';
      const previousPreview=lastHud?.preview;
      lastHud=result?.hud??null;
      const found=result?.character;
      const target=presetHud?presetHud.target:(found?.hud===lastHud?.key?found?.target:null);
      const autoTarget=target?'local/'+target:null;
      if(binding?.automatic && binding.target===autoTarget){
        binding.hud=presetHud?.key??lastHud.key;
      }else if(binding?.automatic){
        equipmentRequest?.abort();equipmentRequest=null;binding=null;revision++;
      }
      if(!binding&&(available()||presetHud)&&autoTarget&&!key.value.trim()){
        const cached=lastAutomatic?.target===autoTarget&&now<lastAutomatic.equipment.until?lastAutomatic:null;
        binding={target:autoTarget,hud:presetHud?.key??lastHud.key,equipment:cached?.equipment??null,error:cached?.error,automatic:true};revision++;
      }
      if(lastHud?.preview && lastHud.preview!==previousPreview){
        const [w,h]=lastHud.previewSize;
        if(canvas.width!==w || canvas.height!==h){canvas.width=w;canvas.height=h;}
        canvas.getContext('2d').putImageData(new ImageData(lastHud.preview,w,h),0,0);
      }else if(!lastHud?.preview && canvas.width!==1)canvas.width=1;
      const presetMatches=presetHud && binding && (binding.automatic?binding.target===autoTarget:binding.hud===presetHud.key);
      if(acceptedTarget && binding && binding.target!==acceptedTarget)acceptedTarget=null;
      if(presetMatches){
        data.presetTarget=binding.target;
        if(!binding.error && now<binding.equipment?.until)data.huntingGear=binding.equipment.locations;
      }
      if(data){
        const gear=data.huntingGear;
        const worn=iconConfirmed || gear?.current===true;
        if(presetMatches && !worn && gear?.active && gear.hunting && gear.active!==gear.hunting){
          if(review?.target!==binding.target)
            review={id:++reviewId,target:binding.target,accepted:acceptedTarget===binding.target};
        }else review=null;
        data.huntingConfirmed=worn || !!review?.accepted;
      }
      if(presetMatches || (available() && !confirmed && !inTown && binding && lastHud?.key===binding.hud)){
        const fresh=freshVisit;freshVisit=false;
        equipment(performance.now()/1000,fresh);
      }
      else if(equipmentRequest){equipmentRequest.abort();equipmentRequest=null;}
      refresh();
    }
  };
}

import {accessAccountProfile as access,events,focus,readEquipment,snapshot} from './account-store.js';
import {kstDay} from './boss-ledger.js';
import {who,samePerson,api,fetchHistory,history,historyEnd,hunting,dailyExperience,assignments,unionQuery} from './growth-store.js';
import {equipment,fetchSymbol,symbolPlans,symbolResult,confirmSkills} from './growth-symbols.js';
import {preferences,stagePreferences,savedPreferences} from './growth-preferences.js';
import {readProfile,generation} from './profile-store.js';
import {readLiberation,saveLiberation,saveLiberationDifficulty,syncLiberation} from './liberation-store.js';

export function growthControls(byId){
  const panel=byId('growth-panel'),frame=byId('growth-frame'),note=byId('growth-status');
  let bridge,loading;
  async function init(){
    const [rules,bundled,legacy]=await Promise.all(['symbol-rules.json','symbol-events.json'].map(n=>fetch('./'+n).then(r=>r.json())).concat(readProfile('restore')));
    if(legacy?.original&&!await access(doc=>!!doc.growth)){
      const worker=new Worker('./backup-worker.js',{type:'module'});
      try{
        const data=await new Promise((resolve,reject)=>{
          worker.onerror=e=>reject(Error(e.message));
          worker.onmessage=({data})=>data.error?reject(Error(data.error)):resolve(data.result);
          worker.postMessage({op:'growth',file:legacy.original});
        });
        stagePreferences(generation,{...data.growthUi,...savedPreferences()});
        await access(doc=>{doc.growth??=data.growth;},true);
      }finally{worker.terminate();}
    }
    const preferredEvents=doc=>{
      const cached=doc.operationData?.events,prior=doc.growth?.events;
      return cached&&(!prior||cached.updated_at>=prior.updated_at)?cached:prior;
    };
    const restored=await access(preferredEvents);
    let eventDoc=restored&&restored.updated_at<bundled.updated_at?{...restored,events:[
      ...restored.events.map(e=>bundled.events.find(b=>b.id===e.id)??e),...bundled.events.filter(b=>!restored.events.some(e=>e.id===b.id))
    ]}:restored??bundled;
    let sym={rules,events:eventDoc,target:'',snapshot:null,plans:{},result:null,warning:'',busy:false,growthSymbols:{},scenarios:[]};
    const apiState={connections:[],unionRows:{},unionPending:[],artifactPending:[],growthRevision:0};
    let assets={accounts:[]},targets=[],current='',mvp={},error='',version=0,symbolVersion=0;
    const listeners=new Set(),guests=new Map(),pending=new Map();
    function view(){return {state:{nexonApi:{...apiState},assets,accountMvp:mvp,symbolPlanner:{...sym},consent:{required:false}},
      targets,current,active:panel.open,error};}
    function emit(){const v=view();for(const fn of listeners)fn(v);}
    async function refresh(){
      const ticket=++version,a=await snapshot(),tiers=await access(doc=>doc.growth?.mvp??legacy?.settings?.['settings.json']?.account_mvp??{});
      if(ticket!==version)return;
      const updated=await access(preferredEvents);
      if(ticket!==version)return;
      if(updated&&updated.updated_at>eventDoc.updated_at){eventDoc=updated;sym={...sym,events:updated};}
      mvp=tiers;apiState.connections=a.rows;assets={accounts:a.ledgers.map(l=>({id:l.id,apiLink:l.connection?{connectionId:l.connection,accountId:l.account,world:l.world}:null}))};
      const key=t=>[t.connection,a.ledgers.find(l=>l.id===t.ledger)?.account,t.id].join(':');
      targets=a.targets.map(key);current=a.focus?key(a.focus):'';
      emit();
    }
    async function setSymbol(target,person,snap,external=null){
      const data=external?{}:await access(doc=>({observed:doc.growth?.observed,scenarios:doc.growth?.scenarios?.[target]??[]}));
      const next={...sym,target,characterLevel:person.level,snapshot:snap,external,result:null,plans:{},warning:snap?.skill_warning??''};
      next.plans=symbolPlans(next,data.observed??{},person.world);
      next.scenarios=(data.scenarios??[]).map(({id,name,at})=>({id,name,at}));
      const applied=new Map();
      for(const [id,plan] of Object.entries(next.plans))for(const e of next.events.events){
        const config=plan.event_settings[e.id];
        if(!config?.auto_bonus||e.effect_end<kstDay())continue;
        const cat=rules.symbols.find(r=>r.id===id).category,category=cat==='GRAND_AUTHENTIC'?'AUTHENTIC':cat;
        if(!applied.has(e.id))applied.set(e.id,{...e,bonuses:[]});
        const bonuses=applied.get(e.id).bonuses;
        if(!bonuses.some(b=>b.category===category))bonuses.push({category,count:config.auto_bonus,first_seen:config.effective_from});
      }
      next.appliedEvents=[...applied.values()];return next;
    }
    async function symbols(cmd){
      if(cmd.operation==='growthSymbols'){
        sym.growthBusy=true;emit();
        try{for(const target of cmd.targets){
          try{const p=await who(target),s=equipment(rules,await api(p,'character/symbol-equipment'));
            sym.growthSymbols={...sym.growthSymbols,[target]:{at:s.at,levels:Object.fromEntries(Object.entries(s.symbols).map(([k,v])=>[k,v.level]))}};
          }catch(e){sym.growthSymbols={...sym.growthSymbols,[target]:{error:e.message}};}
        }}finally{sym.growthBusy=false;emit();}return true;
      }
      if(cmd.operation==='fetch'&&!cmd.refresh&&sym.target===cmd.target&&sym.snapshot&&!sym.snapshot.skill_warning){
        const age=Date.now()-Date.parse(sym.snapshot.at);
        if(age>=0&&age<300000)return true;
      }
      const ticket=++symbolVersion;
      const target=cmd.target??sym.target;
      if(cmd.operation==='clearExternal'){sym={...sym,target:'',external:null,snapshot:null,result:null,plans:{},busy:false};emit();return true;}
      if(['save','load','delete'].includes(cmd.operation)){
        if(!target||target==='external')throw Error('내 캐릭터를 선택해주세요.');
        const person=await who(target);
        if(cmd.operation==='save'){
          const name=cmd.name.trim();
          if(!name||[...name].length>80)throw Error('시나리오 이름을 입력해주세요.');
          const plans=cmd.plans,result=await symbolResult(sym,plans,Object.keys(plans)[0]);
          if(ticket!==symbolVersion)return false;
          const saved={id:crypto.randomUUID().replaceAll('-',''),name,at:new Date().toISOString(),plans,snapshot:sym.snapshot,events_version:eventDoc.dataset_version};
          await access(doc=>{samePerson(doc,target,person);const g=doc.growth??={},groups=g.scenarios??={};(groups[target]??=[]).unshift(saved);},true);
          sym={...sym,plans,result};
        }else{
          const saved=await access(doc=>doc.growth?.scenarios?.[target]?.find(r=>r.id===cmd.id));
          if(!saved)throw Error('저장된 시나리오가 없습니다.');
          if(cmd.operation==='delete')await access(doc=>{samePerson(doc,target,person);doc.growth.scenarios[target]=doc.growth.scenarios[target].filter(r=>r.id!==cmd.id);},true);
          else{
            const observed=await access(doc=>doc.growth?.observed??{});
            const plans=symbolPlans(sym,observed,person.world,saved.plans);
            if(ticket!==symbolVersion)return false;sym={...sym,plans,result:null,loadedBasis:saved.snapshot?.date};
          }
        }
        const list=await access(doc=>(doc.growth?.scenarios?.[target]??[]).map(({id,name,at})=>({id,name,at})));
        if(sym.target===target){sym.scenarios=list;emit();}return true;
      }
      if(cmd.operation==='calculate'){
        const plans=cmd.plans,result=await symbolResult(sym,plans,cmd.symbol);
        if(ticket!==symbolVersion)return false;
        sym={...sym,result,plans};
        emit();return true;
      }
      sym.busy=true;sym.warning='';emit();
      try{
        let p,snap,external=null;
        if(cmd.operation==='lookup'){
          if(!/^[\p{L}\p{N}]{1,14}$/u.test(cmd.name))throw Error('캐릭터 닉네임을 확인해주세요.');
          p=await access(doc=>({key:doc.rows[0]?.key}));
          if(!p.key)throw Error('API 연결을 등록해주세요.');
          const id=await api(p,'id',{character_name:cmd.name});
          if(!id.ocid)throw Error('캐릭터를 찾지 못했습니다.');
          p={...p,ocid:id.ocid};const basic=await api(p,'character/basic');
          if(!Number.isInteger(basic.character_level))throw Error('캐릭터 레벨을 확인해주세요.');
          external={name:basic.character_name??cmd.name,level:basic.character_level,world:basic.world_name??''};Object.assign(p,external);
          snap=await fetchSymbol(p,rules,eventDoc.events);
        }else{
          p=await who(target);
          if(cmd.operation==='select')snap=await access(doc=>doc.growth?.symbols?.[target]??null);
          else{
            snap=await fetchSymbol(p,rules,eventDoc.events,cmd.refresh===true);
            await access(doc=>{samePerson(doc,target,p);const g=doc.growth??={};(g.symbols??={})[target]=snap;confirmSkills(g.observed??={},eventDoc.events,snap,target,p.world);},true);
          }
        }
        const next=await setSymbol(external?'external':target,p,snap,external);
        if(ticket!==symbolVersion)return false;sym=next;return true;
      }catch(e){if(ticket===symbolVersion)sym.warning=cmd.operation==='lookup'?'캐릭터를 조회하지 못했습니다. 닉네임과 API 키 권한을 확인해주세요.':e.message;return false;}
      finally{if(ticket===symbolVersion){sym.busy=false;emit();}}
    }
    async function send(cmd){
      try{
        error='';
        if(cmd.action==='symbolPlanner')return await symbols(cmd);
        const {operation,target}=cmd;
        if(operation==='assignedGrowthTargets'){await assignments(cmd.scope,cmd.characters);return true;}
        if(operation==='characterGrowth'||operation==='characterGrowthComparison'){
          apiState.growthTarget=target;emit();
          try{
            const r=await fetchHistory(target,cmd.days,cmd.name);
            if(cmd.name)guests.set(JSON.stringify([target,cmd.name]),r.identity);
            apiState.growthStatus={target,warning:r.warning};
          }catch(e){apiState.growthStatus={target,warning:e.message};}
          finally{apiState.growthTarget=null;apiState.growthRevision++;emit();}
          return true;
        }
        if(operation==='unionSummary'||operation==='unionArtifact'){
          const {scope}=await who(target),artifact=operation==='unionArtifact',key=operation+'/'+scope;
          if(pending.has(key))return pending.get(key);
          const field=artifact?'artifactPending':'unionPending';
          apiState[field]=[...apiState[field],scope];emit();
          const job=unionQuery(target,apiState.unionRows[scope]??{},artifact).then(row=>{
            // Summary and artifact calls can finish independently for one world.
            if(row){const old=apiState.unionRows[scope]??{};apiState.unionRows={...apiState.unionRows,[scope]:{...old,...Object.fromEntries(Object.entries(row).filter(([k])=>k.startsWith('artifact')===artifact))}};}
          }).finally(()=>{pending.delete(key);apiState[field]=apiState[field].filter(k=>k!==scope);emit();});
          pending.set(key,job);await job;return true;
        }
        throw Error('육성 작업을 확인해주세요.');
      }catch(e){error=e.message;emit();return false;}
    }
    await refresh();
    const onChange=()=>refresh().catch(e=>{error=e.message;emit();});
    events.addEventListener('change',onChange);
    let end=historyEnd(),day=kstDay();
    async function tick(){
      if(kstDay()!==day){day=kstDay();await dailyExperience();}
      if(historyEnd()!==end){end=historyEnd();apiState.growthRevision++;emit();}
    }
    const update=()=>tick().catch(e=>{error=e.message;emit();});
    setInterval(update,30000);document.addEventListener('visibilitychange',update);
    async function readWeapon(target,signal,refresh){
      if(!targets.includes(target))throw Error('조회 캐릭터를 다시 선택해 주세요.');
      return (await readEquipment(target.split(':').at(-1),signal,refresh)).weapon;
    }
    return {readWeapon,liberation:{read:readLiberation,save:saveLiberation,difficulty:saveLiberationDifficulty,sync:syncLiberation,
      subscribe(fn){events.addEventListener('change',fn);return ()=>events.removeEventListener('change',fn);}},
      view,subscribe(fn){listeners.add(fn);fn(view());return ()=>listeners.delete(fn);},emit,preferences,send,history,hunting,
      comparisons:async(target,names)=>Promise.all(names.map(async name=>{
        const identity=guests.get(JSON.stringify([target,name]));return {name,identity,rows:identity?(await history(identity)).rows:[]};
      })),choose:key=>{const selected=key||targets[0];if(selected)focus(selected.split(':')[2]).catch(e=>{error=e.message;emit();});},
      openManagement:()=>byId('accounts').scrollIntoView(),setTier:async(key,tier)=>{
        if(!['none','red','black'].includes(tier))throw Error('등급을 확인해주세요.');
        await access(doc=>{const g=doc.growth??={};(g.mvp??={...mvp})[key]={tier,target:g.mvp?.[key]?.target??''};},true);
      }};
  }
  async function ensure(){
    try{
      if(!bridge){
        loading??=init().catch(e=>{loading=null;throw e;});bridge=await loading;
        if(!frame.growth){frame.growth=bridge;if(window.frameElement?.id!=='browser-services')frame.src='./growth/index.html';}
      }
      bridge?.emit();return bridge;
    }catch(e){note.textContent=e.message;throw e;}
  }
  panel.addEventListener('toggle',()=>{if(panel.open)ensure().catch(()=>{});else bridge?.emit();});
  return ensure;
}

import {confirmAction} from './confirm-action.js';
import {dueGrowth} from './growth-store.js';
import * as accounts from './account-store.js';

export function accountControls(byId,buffs){
  const link=byId('account-link'),game=byId('account-game'),world=byId('account-world'),target=byId('account-target');
  const basic=byId('account-basic-result'),message=byId('account-message'),fields=byId('world-characters');
  let draftScope='',draftSelection;
  let state,connection='',account='',worldName='',sequence=0,basicId='',basicAttempt=0,basicPending=false;
  const basicCache=new Map();let recheckBasic=false;
  const collate=(a,b)=>a.localeCompare(b,'ko',{numeric:true});
  function options(select,rows,current,placeholder){
    const items=rows.map(([id,name])=>new Option(name,id));
    if(placeholder)items.unshift(new Option(placeholder,''));
    select.replaceChildren(...items);if(items.some(o=>o.value===current))select.value=current;
    return select.value;
  }
  function selection(){
    const row=state?.rows.find(r=>r.id===connection),a=row?.catalog?.accounts.find(a=>a.id===account);
    const w=a?.worlds.find(w=>w.name===worldName),ledger=state?.ledgers.find(l=>l.connection===connection && l.account===account && l.world===worldName);
    return {row,w,ledger};
  }
  function drawWorld(){
    const {w,ledger}=selection();
    const scope=JSON.stringify([connection,account,worldName]);
    if(draftScope!==scope || ledger){draftScope=scope;draftSelection=null;}
    byId('world-register').disabled=!w?.present || !!ledger;
    byId('world-unlink').hidden=!ledger;
    fields.hidden=!w;
    const chars=[...(w?.characters??[])].sort((a,b)=>b.level-a.level || collate(a.name,b.name));
    fields.querySelector('div').replaceChildren(...chars.map(c=>{
      const label=document.createElement('label'),input=document.createElement('input');input.type='checkbox';input.value=c.id;
      input.checked=ledger?ledger.selected.includes(c.id):c.present && (draftSelection?draftSelection.includes(c.id):c.level>=260);
      input.disabled=!c.present;
      input.onchange=()=>{if(ledger)perform(()=>accounts.selectCharacters(ledger.id,selected()));else draftSelection=selected();};
      label.append(input,c.name+' (Lv.'+c.level+')'+(c.present?'':' · 최근 목록에 없음'));return label;
    }));
  }
  function selected(){return Array.from(fields.querySelectorAll('input:checked:not(:disabled)'),e=>e.value);}
  function drawAccounts(){
    const row=state.rows.find(r=>r.id===connection);
    byId('account-actions').hidden=!row;
    byId('account-result').textContent=row?[row.message??'목록을 갱신해주세요.',
      row.lastSuccessAt?'최근 성공 '+new Date(row.lastSuccessAt).toLocaleString('ko-KR'):'',
      row.accountCount!=null?'계정 '+row.accountCount+' · 월드 '+row.worldCount+' · 캐릭터 '+row.characterCount:''].filter(Boolean).join(' / '):'';
    const games=(row?.catalog?.accounts??[]).filter(a=>a.present);
    account=options(game,games.map(a=>[a.id,a.alias.replace(/^게임 계정 (\d+)$/,'메이플ID $1')]),account||row?.catalog?.selectedAccountId);
    const a=games.find(a=>a.id===account);
    worldName=options(world,(a?.worlds??[]).filter(w=>w.present).sort((a,b)=>collate(a.name,b.name)).map(w=>[w.name,w.name]),worldName||a?.mainWorld);
    drawWorld();
  }
  async function render(){
    const token=++sequence,next=await accounts.snapshot();if(token!==sequence)return;
    const first=!state;state=next;
    if(first && next.rows.length)connection=next.rows[0].id;
    connection=options(link,next.rows.slice().sort((a,b)=>collate(a.alias,b.alias)).map(r=>[r.id,r.alias]),connection,'새 연결');
    drawAccounts();if(first)syncAlias();
    options(target,next.targets.map(t=>[t.id,t.label]),next.focus?.id);
    byId('account-basic').disabled=!next.focus;
    byId('asset-scope').textContent=next.focus?'조회 대상 · '+next.focus.label:'등록된 조회 대상 없음';
    if(basicId!==next.focus?.id){
      clearMaintenance(basicId+'/character/basic');basicId=next.focus?.id;basicAttempt=0;
      const t=next.focus,ledger=next.ledgers.find(l=>l.id===t?.ledger),saved=ledger?.basic?.[basicId];
      recheckBasic=!!ledger?.basicMaintenance?.[basicId];
      basic.textContent=basicCache.get(basicId)??(saved?[saved.world,saved.name,saved.level!=null?'Lv.'+saved.level:'',saved.job,saved.date].filter(Boolean).join(' · '):'');
      if(basicId && basic.textContent)basicCache.set(basicId,basic.textContent);
    }
    buffs.setTarget(next.focus);
  }
  async function perform(fn){
    try{message.textContent='';await fn();await render();}catch(e){message.textContent=e.message;}
  }
  const syncAlias=()=>{byId('account-alias').value=selection().row?.alias??'';byId('account-key').value='';};
  link.onchange=()=>{connection=link.value;account=worldName='';drawAccounts();syncAlias();message.textContent='';};
  game.onchange=()=>{account=game.value;worldName='';drawAccounts();};
  world.onchange=()=>{worldName=world.value;drawWorld();};
  target.onchange=()=>perform(()=>accounts.focus(target.value));
  byId('account-form').onsubmit=e=>{
    e.preventDefault();perform(async()=>{
      connection=await accounts.save(connection||null,byId('account-alias').value,byId('account-key').value);
      byId('account-key').value='';message.textContent='연결을 저장했습니다.';
    });
  };
  byId('account-sync').onclick=()=>perform(()=>accounts.refresh(connection));
  byId('account-delete').onclick=async()=>{
    const id=connection;
    if(!id || !await confirmAction('저장한 키와 월드별 자산·이력이 삭제됩니다.',{title:'계정 연결을 삭제할까요?',confirmLabel:'연결 삭제',danger:true}))return;
    await perform(async()=>{
      await accounts.remove(id);clearMaintenance(id);
      if(connection===id){connection=account=worldName='';syncAlias();}
    });
  };
  byId('world-register').onclick=()=>perform(()=>accounts.register(connection,account,worldName,selected()));
  byId('world-unlink').onclick=async()=>{const {ledger}=selection();if(ledger && await confirmAction('기록은 그대로 보관합니다.',{title:'이 월드의 연동을 해제할까요?',confirmLabel:'연동 해제'}))
    perform(()=>accounts.unlink(ledger.id));};
  async function readBasic(){
    const id=basicId;if(!id || basicPending)return;
    basicPending=true;basicAttempt=Date.now();recheckBasic=false;
    try{
      const r=await accounts.readTarget(id,'character/basic');
      const label=[r.world_name,r.character_name,r.character_level!=null?'Lv.'+r.character_level:'',r.character_class,r.date].filter(Boolean).join(' · ') || '조회 정보 없음';
      basicCache.set(id,label);if(id===basicId)basic.textContent=label;
    }catch(e){if(id===basicId)basic.textContent=[e.message,basicCache.get(id)].filter(Boolean).join(' / ');}
    finally{basicPending=false;}
  }
  byId('account-basic').onclick=readBasic;
  byId('api-dismiss').onclick=()=>{maintenanceDismissed=true;showMaintenance();};
  accounts.events.addEventListener('change',()=>render().catch(e=>{message.textContent=e.message;}));
  let ticking=false;
  async function tick(){
    if(ticking || !['normal','screen_stop'].includes(RuntimePolicy.mode()))return;
    ticking=true;
    try{await accounts.due();await dueGrowth();
      const interval=maintenanceScopes.has(basicId+'/character/basic')?60000:300000;
      if(basicId && (recheckBasic || (basicAttempt && Date.now()-basicAttempt>=interval)))await readBasic();
    }catch(e){message.textContent=e.message;}finally{ticking=false;}
  }
  function schedule(){
    const untilMidnight=86400000-((Date.now()+32400000)%86400000);
    setTimeout(async()=>{try{await tick();}finally{schedule();}},Math.min(10000,untilMidnight));
  }
  schedule();window.addEventListener('pageshow',tick);window.addEventListener('focus',tick);
  render().then(tick).catch(e=>{message.textContent=e.message;});
  return {tick};
}

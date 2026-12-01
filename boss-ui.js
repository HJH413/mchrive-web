import {viewBoss,writeBoss,refreshBoss,bindBossTarget,events} from './boss-store.js';
import {kstDay,bossPeriods} from './boss-ledger.js';

export function bossControls(byId){
  const el=k=>byId('boss-'+k),val=k=>el(k).value;
  const select=(key,rows)=>{
    const node=el(key),old=node.value;node.replaceChildren(...rows.map(([id,text])=>new Option(text,id)));
    if(rows.some(([id])=>id===old))node.value=old;
  };
  let requestedCharacter;
  const panel=el('panel');let data,seq=0,busy=false;
  const chosenRun=()=>data?.runs.find(r=>r.id===val('run'));
  const chosenDrop=()=>chosenRun()?.drops.find(d=>d.id===val('drop'));
  const chosenSale=()=>chosenDrop()?.sales.find(s=>s.id===val('sale'));
  const today=kstDay();for(const k of ['day','from','sold','received'])el(k).value=today;el('month').value=today.slice(0,7);
  function receipts(){
    const s=chosenSale();
    select('receipt',[['','새 수령 기록'],...(s?.receipts??[]).map(r=>[r.id,r.received_date+' · '+r.amount+' 메소 · '+r.note])]);
    el('distribution').textContent=s?.distribution?'세후 '+s.distribution.net+' · 내 몫 '+s.distribution.amounts[s.distribution.mine]+' · 잔여 '+s.distribution.remainder:'';
  }
  function sales(){
    select('sale',(chosenDrop()?.sales??[]).map(s=>[s.id,s.sold_date+' · '+s.quantity+'개 · 수령 '+s.received+' · '+(s.settled?'완료':'대기')]));
    receipts();
  }
  function run(){
    const r=chosenRun(),items=data.catalog.rewards.items;
    el('clear').value=r?.clear_override==null?'':String(r.clear_override);el('party').value=r?.party??1;
    el('clear-day').value=r?.clear_date??'';
    el('api-status').textContent=r?'API 완료값 · '+(r.api_clear==null?'미확인':r.api_clear?'완료':'미완료'):'';
    el('crystal').value=r?.crystal_received??'';el('note').value=r?.note??'';
    const eligible=(r?.reward_ids??[]).flatMap(id=>id==='special_ring'?['rire4','conti4']:id);
    select('item',eligible.map(id=>[id,items[id]?.name??id]));
    select('drop',(r?.drops??[]).map(d=>[d.id,(items[d.item_id]?.name??d.category)+' · '+d.status+' · 미판매 '+d.unsold_quantity]));
    sales();
  }
  function prices(){
    const rows=data.prices.filter(p=>p.boss===val('name')&&p.difficulty===val('level')).sort((a,b)=>b.from_date.localeCompare(a.from_date));
    el('prices').textContent=rows.map(p=>p.from_date+' ~ '+(p.to_date||'계속')+' · '+p.price+' 메소').join(' / ')||'등록 가격 없음';
  }
  function levels(){select('level',data.catalog.prices.filter(([n])=>n===val('name')).map(([,d])=>[d,d]));prices();}
  async function render(){
    if(!panel.open)return;
    const ticket=++seq,date=val('day')||kstDay(),month=val('month')||date.slice(0,7);
    const next=await viewBoss({date,month,character:requestedCharacter??val('character')});
    if(ticket!==seq)return;
    data=next;
    select('target',[['','조회 대상 선택'],...data.targets.map(t=>[t.id,t.label])]);
    select('character',[['','전체 캐릭터'],...data.characters.map(c=>[c.id,[c.account,c.world,c.name].join(' · ')])]);
    if(requestedCharacter){el('character').value=requestedCharacter;requestedCharacter=undefined;}
    select('name',[...new Set(data.catalog.prices.map(([n])=>n))].map(n=>[n,n]));levels();
    const {income,monthTotal}=data.summary,{unpaid}=data,period=bossPeriods(date);
    el('summary').textContent=data.summary.month+' 예상 '+income.total+' 메소 · 월간 결정석 '+income.monthly+' · 주간 결정석 '+income.weekly+
      ' · 해당 월 실수익 '+monthTotal.actual+' · 선택 기간 미수령 판매 '+unpaid+'건';
    const daily=new Map();
    for(const e of data.events.filter(e=>e.date.startsWith(data.summary.month)))daily.set(e.date,(daily.get(e.date)??0n)+BigInt(e.amount));
    el('events').textContent=[...daily].sort().map(([day,n])=>day+' 실수익 '+n+' 메소').join(' / ');
    select('run',data.runs.filter(r=>r.period===(r.cycle==='monthly'?period.month:period.week)).map(r=>[r.id,
      [r.character_name,r.boss,r.difficulty,r.planned_enabled===false?'계획 해제':'계획',r.cleared?'완료':'미완료',r.share??'가격 미확인'].join(' · ')]));run();
  }
  const handle=fn=>async()=>{try{await fn();}catch(e){el('message').textContent=e.message;}};
  const action=(key,fn)=>{el(key).onclick=handle(async()=>{
    if(busy)return;busy=true;
    try{await fn();await render();el('message').textContent='반영했습니다.';}finally{busy=false;}
  });};
  function required(key,message){const id=val(key);if(!id)throw Error(message);return id;}
  const character=()=>required('character','계획을 등록할 캐릭터를 선택하세요.');
  const runId=()=>required('run','보스 기록을 선택하세요.');
  const dropId=()=>required('drop','정산할 드롭을 선택하세요.');
  let dropToken=crypto.randomUUID(),saleToken=crypto.randomUUID(),receiptToken=crypto.randomUUID();
  let timer;
  const auto=handle(async()=>{
    if(busy||!panel.open||!val('target'))return;
    busy=true;
    try{const cid=await refreshBoss(val('target'));await render();el('character').value=cid;await render();}
    finally{busy=false;}
  });
  panel.ontoggle=handle(async()=>{
    clearInterval(timer);await render();
    if(panel.open){await auto();timer=setInterval(auto,300000);}
  });
  el('target').onchange=auto;
  events.addEventListener('change',handle(()=>{if(!busy&&!panel.contains(document.activeElement))return render();}));
  for(const k of ['character','day','month'])el(k).onchange=handle(render);
  el('run').onchange=run;el('drop').onchange=sales;el('sale').onchange=receipts;el('name').onchange=levels;el('level').onchange=prices;
  el('receipt').onchange=()=>{const r=chosenSale()?.receipts.find(r=>r.id===val('receipt'));if(r){el('received').value=r.received_date;el('amount').value=r.amount;el('memo').value=r.note;el('settled').checked=chosenSale().settled;}};
  action('bind',async()=>{const id=await bindBossTarget(required('target','조회 대상을 선택하세요.'));await render();el('character').value=id;});
  action('sync',async()=>{const cid=await refreshBoss(required('target','계정 관리에서 조회 대상을 등록하세요.'),true);
    await render();el('character').value=cid;});
  for(const k of ['plan','unplan'])action(k,()=>writeBoss({operation:'selectBoss',character_id:character(),boss:val('name'),difficulty:k==='plan'?val('level'):null,date:val('day'),party:Number(val('party'))}));
  action('save',()=>writeBoss({operation:'saveRun',id:runId(),party:Number(val('party')),clear_override:val('clear')===''?null:val('clear')==='true',clear_date:val('clear-day')||null,crystal_received:val('crystal')||null,note:val('note')}));
  action('saveprice',()=>writeBoss({operation:'savePrice',boss:val('name'),difficulty:val('level'),price:val('price'),from_date:val('from'),to_date:val('to')||null,source:'사용자 입력'}));
  action('adddrop',async()=>{const item=required('item','드롭 아이템을 선택하세요.');
    await writeBoss({operation:'saveDrop',run_id:runId(),category:data.catalog.rewards.items[item].category,opened:true,item_id:item,quantity:Number(val('quantity')),acquired_date:val('day'),token:dropToken});dropToken=crypto.randomUUID();});
  action('income',async()=>{
    const mode=val('split'),names=val('members').split(',').map(n=>n.trim()),weights=val('weights').split(',').map(Number);
    if(mode==='ratio'&&weights.length!==names.length)throw Error('파티원 수와 비율 수를 맞춰 주세요.');
    const distribution=mode?{gross:val('gross'),fee:Number(val('fee')),mine:Number(val('mine'))-1,
      members:names.map((name,i)=>({name,weight:mode==='equal'?1:weights[i]}))}:null;
    await writeBoss({operation:'recordIncome',drop_id:dropId(),token:saleToken,quantity:Number(val('soldqty')),sold_date:val('sold'),
      received_date:val('received'),amount:val('amount'),note:val('memo'),settled:el('settled').checked,distribution});saleToken=crypto.randomUUID();
  });
  action('pay',async()=>{await writeBoss({operation:'saveReceipt',id:val('receipt')||undefined,sale_id:required('sale','판매 기록을 선택하세요.'),
    token:receiptToken,amount:val('amount'),received_date:val('received'),note:val('memo'),settled:el('settled').checked});receiptToken=crypto.randomUUID();});
  action('total',()=>writeBoss({operation:'updateLootAmount',drop_id:dropId(),amount:val('amount')}));
  return async id=>{
    requestedCharacter=id;el('target').value='';el('day').value=kstDay();el('month').value=kstDay().slice(0,7);
    panel.open=true;await render();panel.scrollIntoView();el('character').focus({preventScroll:true});
  };
}

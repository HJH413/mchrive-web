export const tables=['characters','runs','drops','sales','receipts','prices','meta'];
export function moveClearDates(tables,command,saveRun){
  const {ids,from,date}=command;
  if(!Array.isArray(ids)||!ids.length||typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date))throw Error('보스와 변경할 날짜를 선택하세요.');
  for(const id of new Set(ids)){
    const row=tables.runs.find(run=>run.id===id);
    if(!row||row.clear_date!==from)throw Error('클리어 기록이 변경되었습니다. 목록을 확인해주세요.');
    tables=saveRun(tables,{operation:'saveRun',id,clear_date:date});
  }
  return tables;
}
export function tablesForBossEdit(t,command){
  if(command.operation!=='saveDrop'||command.kept!==true||!command.id)return t;
  const drop=t.drops.find(row=>row.id===command.id);
  if(!drop)return t;
  const sales=t.sales.filter(row=>row.drop_id===drop.id);
  const sale=sales[0];
  const receipts=sale?t.receipts.filter(row=>row.sale_id===sale.id):[];
  const canceled=sales.length===1&&drop.settlement_pending===true&&sale.id==='sale:'+drop.id&&
    sale.price==null&&!sale.note&&!sale.distribution&&receipts.length===1&&receipts[0].id==='receipt:'+drop.id&&!receipts[0].note;
  if(sale&&!canceled){
    throw Error(sale.sold_date+'에 '+sale.quantity+'개로 기록된 판매가 연결되어 있어요. 보유 상태를 변경하려면 연결된 판매 기록을 먼저 확인해 주세요.');
  }
  const updated={...drop};
  delete updated.settlement_pending;
  delete updated.settlement_draft;
  return {...t,drops:t.drops.map(row=>row===drop?updated:row),
    sales:canceled?t.sales.filter(row=>row!==sale):t.sales,
    receipts:canceled?t.receipts.filter(row=>row!==receipts[0]):t.receipts};
}
export const kstDay=(at=Date.now())=>new Date(at+9*3600000).toISOString().slice(0,10);
export function bossPeriods(date){
  const d=new Date(date+'T00:00:00Z');d.setUTCDate(d.getUTCDate()-(d.getUTCDay()+3)%7);
  return {week:d.toISOString().slice(0,10),month:date.slice(0,7)+'-01'};
}
export function finishedBossPeriod(runs,id,today){
  const {week,month}=bossPeriods(today),weekly=new Set();
  let blackMage=false;
  for(const run of runs){
    if(run.character_id!==id||run.api_clear!==true)continue;
    const boss=run.boss.replace(/\s/g,'');
    if(run.cycle==='weekly'&&run.period===week)weekly.add(boss);
    if(run.cycle==='monthly'&&run.period===month&&boss==='검은마법사')blackMage=true;
  }
  return weekly.size>=12&&blackMage;
}
const normal=s=>s.replace(/\s/g,'');
let loading;
export function bossResources(){
  return loading??=Promise.all([fetch('./boss-catalog.json').then(r=>r.json()),WebAssembly.instantiateStreaming(fetch('./boss-income.wasm'))])
    .then(([catalog,{instance:{exports:w}}])=>({catalog,analyze:q=>{
      const bytes=new TextEncoder().encode(JSON.stringify(q)),p=w.input(bytes.length);
      new Uint8Array(w.memory.buffer,p,bytes.length).set(bytes);
      const size=w.run(),value=JSON.parse(new TextDecoder().decode(new Uint8Array(w.memory.buffer,w.output(),size)));
      if(value.error)throw Error(value.error);
      return value;
    }})).catch(e=>{loading=null;throw e;});
}
export function initialBoss(c){
  return {characters:[],runs:[],drops:[],sales:[],receipts:[],meta:[],prices:c.prices.map(([boss,difficulty,p])=>({
    id:normal(boss)+':'+difficulty+':'+c.effective,boss,difficulty,from_date:c.effective,to_date:null,price:String(p),source:c.source}))};
}
export function validateBoss(t){
  const ids={};
  for(const table of tables){
    if(!Array.isArray(t?.[table]))throw Error('보스 원장 표 오류');
    ids[table]=new Set();
    for(const row of t[table]){
      if(typeof row?.id!=='string'||!row.id||ids[table].has(row.id))throw Error('보스 원장 식별자 오류');
      ids[table].add(row.id);
    }
  }
  for(const [table,column,parent] of [['runs','character_id','characters'],['drops','run_id','runs'],['sales','drop_id','drops'],['receipts','sale_id','sales']])
    if(t[table].some(r=>!ids[parent].has(r[column])))throw Error('보스 원장 연결 오류');
  const date=s=>typeof s==='string'&&/^\d{4}-\d\d-\d\d$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
  const money=s=>typeof s==='string'&&/^\d{1,100}$/.test(s);
  if(t.runs.some(r=>!['weekly','monthly'].includes(r.cycle)||!date(r.period)||!date(r.planned_date)||!Number.isInteger(r.party)||r.party<1||r.party>6||
    typeof r.boss!=='string'||typeof r.difficulty!=='string'||(r.price!=null&&!money(r.price))||(r.crystal_received!=null&&!money(r.crystal_received)))||
    t.drops.some(d=>(d.settlement_draft!=null&&!money(d.settlement_draft))||
      (d.settlement_pending!=null&&typeof d.settlement_pending!=='boolean'))||
    t.receipts.some(r=>!date(r.received_date)||!money(r.amount))||t.prices.some(r=>!money(r.price)||!date(r.from_date)))throw Error('보스 원장 금액·기간 오류');
}
function group(rows,key){
  const map=new Map();for(const r of rows){const id=r[key];if(!map.has(id))map.set(id,[]);map.get(id).push(r);}return map;
}
function priority(r){
  return [Number(r.api_clear===true),Number(!!r.cleared),Number(!!r.manual_lock),r.scheduler_observed??'',
    Number(!!r.scheduler_registered),r.scheduler_updated_at??'',Number(r.planned_enabled!==false),r.created_at??'',r.difficulty];
}
function compare(a,b){for(let i=0;i<a.length;i++){if(a[i]!==b[i])return a[i]>b[i]?1:-1;}return 0;}
function applyWeeklyPlans(weekly){
  const byWeek=new Map();
  for(const variants of weekly.values()){
    const winner=variants.reduce((a,b)=>compare(priority(a),priority(b))>=0?a:b);
    if(variants.length>1){
      winner.planned_enabled=variants.some(r=>r.planned_enabled!==false);
      for(const r of variants)if(r!==winner)Object.assign(r,{planned_enabled:false,cleared:false,api_clear:false,clear_override:false});
    }
    if(winner.api_clear===true && !winner.manual_lock)winner.planned_enabled=true;
    const key=JSON.stringify([winner.character_id,winner.period]);
    if(!byWeek.has(key))byWeek.set(key,[]);
    byWeek.get(key).push(winner);
  }
  for(const runs of byWeek.values()){
    const confirmed=runs.filter(r=>r.api_clear===true && r.planned_enabled!==false).length;
    if(confirmed===0)continue;
    const remaining=runs.filter(r=>r.api_clear!==true && r.planned_enabled!==false);
    remaining.sort((a,b)=>Number(!!b.cleared)-Number(!!a.cleared));
    for(const run of remaining.slice(Math.max(0,12-confirmed)))run.planned_enabled=false;
    if(confirmed>=12){
      for(const run of runs)if(run.api_clear!==true && run.cleared)Object.assign(run,{cleared:false,clear_override:false});
    }
  }
}
export function orderedBossCharacters(t){
  const ids=t.meta.find(row=>row.id==='character-order')?.ids??[];
  const rank=new Map(ids.map((id,index)=>[id,index]));
  return [...t.characters].sort((a,b)=>(rank.get(a.id)??ids.length)-(rank.get(b.id)??ids.length));
}
export function mergeCharacterOrder(t,ids){
  const visible=new Set(ids);
  const ordered=orderedBossCharacters(t);
  if(visible.size!==ids.length||ordered.filter(c=>visible.has(c.id)).length!==ids.length)
    throw Error('캐릭터 목록이 변경되었습니다. 다시 시도해 주세요.');
  let index=0;
  return ordered.map(c=>visible.has(c.id)?ids[index++]:c.id);
}
export function bossView(t,{character,date=kstDay(),month=date.slice(0,7),today=kstDay()}={},resources){
  const {catalog,analyze}=resources;
  const receipts=group(t.receipts,'sale_id');
  const sales=t.sales.map(s=>({...s,receipts:receipts.get(s.id)??[],received:String((receipts.get(s.id)??[]).reduce((n,r)=>n+BigInt(r.amount),0n))}));
  const byDrop=group(sales,'drop_id'),drops=t.drops.map(d=>{
    const sales=byDrop.get(d.id)??[],sold=sales.reduce((n,s)=>n+s.quantity,0);
    return {...d,sales,unsold_quantity:d.kept?0:d.quantity-sold,status:d.kept?'내가 보유':d.settlement_pending===true?'판매 완료·정산 대기':d.settlement_pending===false?'내 분배금 수령 완료':!sold?'미판매':sales.every(s=>s.settled)&&sold===d.quantity?'내 분배금 수령 완료':'판매 완료·정산 대기'};
  });
  const byRun=group(drops,'run_id'),weekly=new Map();
  const runs=t.runs.filter(r=>!character||character===r.character_id).map(r=>{
    const run={...r,cleared:r.api_clear??r.clear_override??null,drops:byRun.get(r.id)??[],
      share:r.crystal_received??(r.price==null?null:String(BigInt(r.price)/BigInt(r.party)))};
    if(r.cycle==='weekly'){
      const key=JSON.stringify([r.character_id,r.period,normal(r.boss)]);
      if(!weekly.has(key))weekly.set(key,[]);weekly.get(key).push(run);
    }
    return run;
  });
  applyWeeklyPlans(weekly);
  const events=[];
  for(const r of runs){
    const base={run_id:r.id,character_id:r.character_id,boss:r.boss};
    if(r.cleared&&r.clear_date&&r.share!=null)events.push({...base,date:r.clear_date,kind:'crystal',amount:r.share});
    if(r.extra_checked&&r.extra_amount!=null)events.push({...base,date:r.extra_date,kind:'extra',amount:r.extra_amount});
    for(const d of r.drops)if(d.settlement_pending!==true)for(const s of d.sales)for(const receipt of s.receipts)
      events.push({...base,kind:'item',date:receipt.received_date,amount:receipt.amount,item_id:d.item_id,drop_id:d.id});
  }
  runs.sort((a,b)=>compare([b.period,b.created_at],[a.period,a.created_at]));
  const summary=analyze({op:'analyze',runs:runs.map(r=>({...r,boss:normal(r.boss)})),prices:t.prices.map(p=>({...p,boss:normal(p.boss)})),events,today,day:date,month});
  const rewards=Object.entries(catalog.rewards.bosses);
  for(const r of runs)r.reward_ids=rewards.find(([name])=>normal(name)===normal(r.boss))?.[1]?.[r.difficulty]??[];
  const unpaid=runs.filter(r=>r.period===(r.cycle==='monthly'?summary.month+'-01':summary.week))
    .flatMap(r=>r.drops).reduce((n,d)=>n+(d.settlement_pending===true?1:d.settlement_pending===false?0:d.sales.filter(s=>!s.settled).length),0);
  const lastSync=new Map(t.meta.filter(m=>m.id.startsWith('scheduler/')).map(m=>[m.id.slice('scheduler/'.length),m.observed]));
  const characters=orderedBossCharacters(t).map(c=>({...c,schedulerDate:lastSync.get(c.id)}));
  return {characters,runs,events,prices:t.prices,summary,catalog,unpaid};
}

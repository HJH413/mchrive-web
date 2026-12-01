import {assetCsv,assetEdit,assetGroup,assetReport,assetSettings,events} from './account-store.js';
import {day,timestamp} from './asset-ledger.js';

export function assetControls(byId){
  const el=key=>byId('ledger-'+key),panel=el('panel');
  el('day').value=day(timestamp());
  let state,seq=0,settingsDirty=false;
  const show=v=>v==null?'미측정':String(v);
  function select(key,items){
    const node=el(key),old=node.value;
    node.replaceChildren(...items.map(([value,text])=>new Option(text,value)));
    if(items.some(([v])=>v===old))node.value=old;
  }
  function table(key,title,columns,rows){
    const caption=document.createElement('caption'),table=document.createElement('table');
    caption.textContent=title;table.append(caption);
    const tr=table.createTHead().insertRow();
    for(const name of columns){const th=document.createElement('th');th.textContent=name;tr.append(th);}
    const body=table.createTBody();
    for(const values of rows){const row=body.insertRow();for(const v of values)row.insertCell().textContent=show(v);}
    el(key).replaceChildren(table);
  }
  const filters=()=>({group:el('filter').value,start:el('start').value,end:el('end').value});
  function editFields(){
    const r=state?.measurements.find(r=>r.id===el('history').value);
    for(const [key,col] of [['wallet','wallet_meso'],['bank','storage_meso'],['shards','storage_shards']])el(key).value=r?.[col]??'';
  }
  function history(){
    const {group,start,end}=filters(),matches=r=>(!group||r.account_id===group)&&(!start||day(r.at)>=start)&&(!end||day(r.at)<=end);
    const options=rows=>rows.filter(matches).map(r=>[r.id,[r.at,r.account_name,r.nickname,r.account_meso].join(' · ')]);
    select('history',options(state.measurements));select('excluded',options(state.excluded));
    select('changes',state.changes.filter(matches).slice().reverse().map(c=>[c.id,[c.at,c.operation,c.measurement_id].join(' · ')]));
    editFields();
  }
  async function refresh(){
    if(!panel.open)return;
    const request=++seq,data=await assetReport({date:el('day').value,period:el('period').value});
    if(request!==seq)return;
    state=data;
    const groups=data.accounts.map(a=>[a.id,a.name]);
    select('mode',[['','일반 · 닉네임 귀속'],...groups.map(([id,name])=>[id,'심플 · '+name])]);
    select('filter',[['','전체 계정'],...groups]);
    if(!settingsDirty){
      el('mode').value=data.options.simple_mode?data.options.simple_account_id:'';
      el('price').value=data.options.shard_unit_price??'';el('fee').value=data.options.auction_fee_percent??3;
    }
    const pct=(shares,i)=>{const row=shares.slices.find(s=>s.index===i);return row?(row.hundredths/100).toFixed(2)+'%':null;};
    table('totals','현재 보유량',['계정','메소','메소 비중','조각','조각 비중','조각 환산 메소','환산 자산 비중','포인트'],data.accounts.map((a,i)=>
      [a.name,a.meso,pct(data.mesoShares,i),a.shards,pct(data.shardShares,i),a.net,pct(data.valueShares,i),a.points]));
    table('intraday','일중 추이',['한국 시각','계정','메소','창고 조각'],data.intraday.flatMap(p=>
      p.accounts.map(a=>[new Date(p.at).toLocaleTimeString('ko-KR',{timeZone:'Asia/Seoul'}),a.name,a.meso,a.shards])));
    const shard=new Map(data.shardLines.points[0].map(p=>[p.label,p.value])),meso=new Map(data.mesoLines.points[0].map(p=>[p.label,p.value]));
    const valued=new Map(data.valuation.map(v=>[v.day,v.net]));
    table('series','기간별 마지막 잔액',['기간','메소','창고 조각','창고 조각 환산 메소'],[...new Set([...meso.keys(),...shard.keys()])].sort().reverse().map(d=>[d,meso.get(d),shard.get(d),valued.get(d)]));
    if(!el('edit').contains(document.activeElement))history();
  }
  const run=fn=>async e=>{e?.preventDefault();try{await fn();}catch(error){el('message').textContent=error.message;}};
  panel.ontoggle=run(refresh);
  events.addEventListener('change',run(refresh));
  for(const key of ['day','period'])el(key).onchange=run(refresh);
  for(const key of ['filter','start','end'])el(key).onchange=run(history);
  el('history').onchange=editFields;
  el('settings').oninput=()=>{settingsDirty=true;};
  el('add').onsubmit=run(async()=>{await assetGroup(el('name').value,el('nick').value);el('add').reset();el('message').textContent='등록했습니다.';});
  el('settings').onsubmit=run(async()=>{await assetSettings({group:el('mode').value,price:el('price').value,fee:Number(el('fee').value)});settingsDirty=false;el('message').textContent='설정을 저장했습니다.';});
  async function change(op,key,values){await assetEdit(op,el(key).value,values);el('message').textContent='원장에 반영했습니다.';await refresh();}
  el('edit').onsubmit=run(()=>change('correct','history',{wallet:el('wallet').value,bank:el('bank').value,shards:el('shards').value||null}));
  for(const [op,key] of [['include','excluded'],['exclude','history'],['restore','changes']])el(op).onclick=run(()=>change(op,key));
  el('copy').onclick=run(async()=>{
    const lines=state.accounts.map(a=>[a.name,'메소 '+show(a.meso),'조각 '+show(a.shards),'조각 환산 메소 '+show(a.net),'포인트 '+show(a.points)].join(' · '));
    await navigator.clipboard.writeText(lines.join('\n'));el('message').textContent='자산 요약을 복사했습니다.';
  });
  el('csv').onclick=run(async()=>{
    const url=URL.createObjectURL(new Blob([await assetCsv(filters())],{type:'text/csv;charset=utf-8'}));
    const link=document.createElement('a');link.href=url;link.download='메카이브-자산-원장.csv';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  });
}

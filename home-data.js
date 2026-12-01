export function checkedMemo(day,text){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||day.startsWith('0000')||!Number.isFinite(Date.parse(day))||new Date(day).toISOString().slice(0,10)!==day)
    throw Error('올바른 날짜를 선택해주세요.');
  if(text===null)return null;
  if(typeof text!=='string'||text.includes('\0')||!text.trim()||[...text.trim()].length>500)throw Error('메모를 1~500자로 입력해주세요.');
  return text.trim();
}

export function dailyActivity(ledgers,targets,today){
  const activity={},byAccount={},todayByAccount={};
  function add(rows,owner,fields){
    const dated=[];
    for(const row of rows){
      if(row.deleted_at||typeof row.at!=='string')continue;
      const at=row.at.replace(' ','T'),zoned=/(Z|[+-]\d\d:?\d\d)$/i.test(at);
      const time=Date.parse(zoned?at:(at.length===10?at+'T00:00:00':at)+'+09:00');
      if(Number.isFinite(time))dated.push({row,time,fraction:at.match(/\.(\d+)/)?.[1]?.padEnd(6,'0')??'000000'});
    }
    const previous=new Map();
    for(const {row,time} of dated.sort((a,b)=>a.time-b.time||a.fraction.localeCompare(b.fraction))){
      const day=new Date(time+32400000).toISOString().slice(0,10);
      for(const [field,metric] of fields){
        if(row[field]==null)continue;
        const key=JSON.stringify([row.account_id,row[owner],field]),value=BigInt(row[field]);
        const prior=previous.get(key),delta=value-(prior?.value??value);
        previous.set(key,{value,day});
        const total=activity[day]??={},accounts=byAccount[day]??={},account=accounts[row.account_id]??={};
        for(const group of [total,account])group[metric]=String(BigInt(group[metric]??0)+delta);
        if(day===today){
          const current=todayByAccount[row.account_id]??={characters:{}};
          const scope=owner==='character_id'?(current.characters[row.character_id]??={}):current;
          const change=scope[field]??={delta:'0',basis:prior?'previous':'first_today',referenceDay:prior?.day??day};
          change.delta=String(BigInt(change.delta)+delta);
        }
      }
    }
  }
  const active=ledgers.filter(l=>l.active!==false);
  add(active.flatMap(l=>l.measurements??[]),'account_id',[['account_meso','meso'],['storage_shards','shards']]);
  const inventory=active.flatMap(l=>{
    const tracked=new Set((l.characters??[]).filter(c=>c.active!==false&&(!l.connection||
      targets.some(t=>t.ledger===l.id&&(c.api_character_id?t.id===c.api_character_id:t.name===c.nickname)))).map(c=>c.id));
    return (l.shardRecords??[]).filter(r=>r.account_id===l.id&&tracked.has(r.character_id));
  });
  add(inventory,'character_id',[['value','shards']]);
  return today?{activity,accountActivity:byAccount,todayByAccount}:{activity,accountActivity:byAccount};
}

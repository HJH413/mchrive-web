// Capture history can contain aliases and internal ledger IDs. Only offer active roster entries.
export function nicknameChoices(roster){
  const rows=[...new Map(roster.filter(c=>c.selectable).map(c=>[c.id,c])).values()];
  const counts=new Map();
  for(const {name} of rows)counts.set(name,(counts.get(name)??0)+1);
  return rows.map(({id,name,accountLabel,world})=>({
    id,label:counts.get(name)>1?[name,world,accountLabel].filter(Boolean).join(' · '):name
  }));
}

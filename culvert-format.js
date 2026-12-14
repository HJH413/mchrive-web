const dayMs=86400000;
export function culvertWeek(at=Date.now()){
  const local=new Date(at+9*3600000);
  local.setUTCDate(local.getUTCDate()-(local.getUTCDay()+3)%7);
  return local.toISOString().slice(0,10);
}
export function shiftWeekDay(day,offset){
  return new Date(Date.parse(day+'T00:00:00Z')+offset*dayMs).toISOString().slice(0,10);
}
export function weekLabel(day){
  return Number(day.slice(5,7))+'월 '+Math.ceil(Number(day.slice(8))/7)+'주차';
}
export function weekRange(day,short=false){
  const end=shiftWeekDay(day,6);
  const cross=day.slice(0,4)!==end.slice(0,4);
  return day.slice(short?5:0).replaceAll('-','.')+' ~ '+end.slice(!short&&cross?0:5).replaceAll('-','.');
}
export function culvertScore(payload){
  const item=payload.weekly_contents?.find(row=>row.content_name?.includes('지하 수로'));
  return Number.isSafeInteger(item?.now_count)&&item.now_count>=0?item.now_count:null;
}
export function culvertGroups(rows){
  const groups=new Map();
  for(const row of rows){
    const key=JSON.stringify([row.connection,row.account,row.world,row.guild,row.guild?null:row.id]);
    if(!groups.has(key))groups.set(key,{key,...row,members:[]});
    groups.get(key).members.push(row);
  }
  for(const group of groups.values())group.members.sort((a,b)=>(b.score??-1)-(a.score??-1)||a.name.localeCompare(b.name,'ko'));
  return [...groups.values()];
}

export const menus=[
  {id:'home',title:'홈',pages:[['home','홈','home-panel']]},
  {id:'hunting',title:'사냥',pages:[['hunting','사냥 모니터링','hunting-screen']]},
  {id:'journal',title:'일지',pages:[['journal','일지','journal-heading']]},
  {id:'assets',title:'재화',pages:[['assets','메소·조각','ledger-panel']]},
  {id:'bosses',title:'보스',pages:[['bosses','보스 수익','boss-panel'],['liberation','무기 해방','growth-panel']]},
  {id:'growth',title:'육성',pages:[['growth','육성','growth-panel']]},
  {id:'calculators',title:'계산기',pages:[['calculators','계산기','split-panel']]},
  {id:'character',title:'계정',pages:[['character','계정','accounts']]}
];
export const orderKey='mchrive:top-tab-order',zoomKey='mchrive:screen-zoom';
export const defaultOrder=menus.map(group=>group.id);
export function menuOrder(raw){
  let saved;
  try{saved=JSON.parse(raw);}catch{}
  const groups=Array.isArray(saved)?saved.flatMap(id=>menus.find(group=>group.pages.some(([page])=>page===(id==='huntingJournal'?'hunting':id)))?.id??[]):[];
  if(groups.includes('assets')&&!groups.includes('bosses'))groups.splice(groups.indexOf('assets')+1,0,'bosses');
  if(groups.includes('hunting')&&!groups.includes('journal'))groups.splice(groups.indexOf('hunting')+1,0,'journal');
  if(!groups.includes('home'))groups.unshift('home');
  return [...new Set([...groups,...defaultOrder])];
}
export function screenZoom(raw){
  const n=Number(raw);
  return Number.isInteger(n)&&n>=70&&n<=150&&n%5===0?n:100;
}
export function menuPreferences(values={}){
  const order=menuOrder(values[orderKey]);
  let saved;
  try { saved=JSON.parse(values[orderKey]); } catch {}
  // Older settings moved the four journal tabs as one group.
  const defaults=order.filter(id=>id!=='bosses').flatMap(id=>id==='journal'
    ? ['huntingJournal','skillJournal','bosses','culvert'] : id==='growth'?['growth','equipment']:[id]);
  if(Array.isArray(saved)&&saved.includes('growth')&&!saved.includes('equipment')){
    saved.splice(saved.indexOf('growth')+1,0,'equipment');
  }
  const movable=Array.isArray(saved)&&saved.includes('skillJournal')
    ? [...new Set([...saved.filter(id=>defaults.includes(id)),...defaults])] : defaults;
  const webOrder=['home',...movable.filter(id=>id!=='home')];
  return {order,webOrder,zoom:screenZoom(values[zoomKey])};
}

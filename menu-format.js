export const menus=[
  {id:'home',title:'홈',pages:[['home','홈','home-panel']]},
  {id:'hunting',title:'사냥',pages:[['hunting','사냥 모니터링','hunting-screen'],['huntingJournal','사냥 일지','journal-heading']]},
  {id:'assets',title:'재화·수익',pages:[['assets','메소·조각','ledger-panel'],['bosses','보스 수익','boss-panel']]},
  {id:'growth',title:'육성',pages:[['growth','육성','growth-panel']]},
  {id:'calculators',title:'계산기',pages:[['calculators','계산기','split-panel']]},
  {id:'character',title:'계정',pages:[['character','계정','accounts']]}
];
export const orderKey='mchrive:top-tab-order',zoomKey='mchrive:screen-zoom';
export const defaultOrder=menus.map(group=>group.id);
export function menuOrder(raw){
  let saved;
  try{saved=JSON.parse(raw);}catch{}
  const groups=Array.isArray(saved)?saved.flatMap(id=>menus.find(group=>group.pages.some(([page])=>page===id))?.id??[]):[];
  if(!groups.includes('home'))groups.unshift('home');
  return [...new Set([...groups,...defaultOrder])];
}
export function screenZoom(raw){
  const n=Number(raw);
  return Number.isInteger(n)&&n>=70&&n<=150&&n%5===0?n:100;
}
export function menuPreferences(values={}){
  return {order:menuOrder(values[orderKey]),zoom:screenZoom(values[zoomKey])};
}

export const isGrowthPreference=key=>/^mchrive:(?:union-goal:|union-strategy:|mvp-growth:v1:|artifact-guide:v1:|symbol-last-owned$|symbol-timeline-hidden-bosses$)/.test(key);
const validDay=value=>typeof value==='string'&&/^\d{4}-\d\d-\d\d$/.test(value)&&
  Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;
export function validLiberation(row){
  return !!row&&Number.isInteger(row.stage)&&row.stage>=0&&row.stage<8&&
    Number.isInteger(row.traces)&&row.traces>=0&&row.traces<=3000&&validDay(row.day)&&
    (row.passUntil===''||validDay(row.passUntil))&&
    (row.difficulties===undefined||row.difficulties!==null&&typeof row.difficulties==='object'&&!Array.isArray(row.difficulties)&&
      Object.entries(row.difficulties).every(([boss,value])=>['스우','데미안','루시드','윌','더스크','듄켈','진힐라','검은마법사'].includes(boss)&&['EASY','NORMAL','HARD','CHAOS','EXTREME'].includes(value)))&&
    Array.isArray(row.included)&&row.included.every(key=>typeof key==='string'&&key.length<=80);
}

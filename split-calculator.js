import {calculatorRuntime} from './calculator-runtime.js';
let loading;
export function splitRuntime(){
  return loading??=Promise.all([calculatorRuntime(),fetch('./boss-catalog.json').then(r=>r.json())])
    .then(([call,catalog])=>({call,items:Object.entries(catalog.rewards.items).map(([id,row])=>({id,name:row.name}))}))
    .catch(e=>{loading=null;throw e;});
}
export function splitValue(d,call){
  const count=d.names.length,ratios=d.mode==='damage'?call({op:'damage',values:d.damages}):d.mode==='ratio'?d.ratios:null;
  if(d.mode==='damage'&&!ratios)return null;
  const v=call({op:'split',price:d.gross,grade:d.fee===3?'silver':'bronze',count,percentages:ratios});
  return v.validPrice&&v.validRatios?{...v,ratios}:null;
}
export function receipt(d,{call,items}){
  if(![3,5].includes(d.fee)||!['equal','ratio','damage'].includes(d.mode)||!Array.isArray(d.names)||!d.names.length||d.names.length>6||
     d.names.some(s=>typeof s!=='string'||[...s].length>14))throw Error('수수료와 파티원을 확인하세요.');
  if(d.mode==='damage'&&d.damages?.length!==d.names.length)throw Error('딜점유율을 확인하세요.');
  const r=splitValue(d,call);
  if(!r)throw Error('판매 금액과 분배 비율을 확인하세요.');
  if(!/^\d{4}-\d\d-\d\d$/.test(d.date)||!Number.isFinite(Date.parse(d.date))||new Date(d.date).toISOString().slice(0,10)!==d.date)throw Error('정산일을 확인하세요.');
  if(typeof d.item!=='string'||[...d.item].length>100||typeof d.note!=='string'||[...d.note].length>1000)throw Error('아이템 이름과 비고 길이를 확인하세요.');
  const normalized=s=>s.replace(/\s/g,'').toLowerCase(),item=items.find(i=>normalized(i.name)===normalized(d.item));
  return {gross:r.gross,fee:d.fee,net:r.net,mode:r.ratios?'ratio':'equal',settlement_fee:d.fee,ratios:r.ratios,
    members:d.names.map((n,i)=>({name:n.trim()||(i?'파티원 '+i:'습득자'),final:r.amounts[i],listing:r.listings[i]})),
    remainder:r.remainder,final_total:r.finalTotal,damage_shares:d.mode==='damage'?d.damages:null,date:d.date,
    item_id:item?.id??null,item_name:item?.name??(d.item.trim()||'기타'),note:d.note.trim()};
}

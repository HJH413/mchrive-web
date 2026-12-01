export const splitIndex='split-history',imageKey=id=>['split-image',id];
export function encodeBytes(bytes){
  const chunks=[];for(let i=0;i<bytes.length;i+=32766)chunks.push(btoa(String.fromCharCode(...bytes.subarray(i,i+32766))));
  return chunks.join('');
}
export function pngBlob(encoded){
  if(typeof encoded!=='string'||encoded.length>80000000||!encoded.startsWith('iVBORw0KGgo'))throw Error('분배 이력 첨부 PNG 오류');
  return new Blob([Uint8Array.from(atob(encoded),c=>c.charCodeAt(0))],{type:'image/png'});
}
export function validateSplit(s){
  if(!Array.isArray(s?.rows)||!s.files||typeof s.files!=='object'||Array.isArray(s.files))throw Error('분배 이력 형식 오류');
  const ids=new Set(),amount=v=>typeof v==='string'&&/^\d{1,100}$/.test(v);
  for(const r of s.rows){
    if(typeof r?.id!=='string'||!/^[a-f0-9]{32}$/.test(r.id)||ids.has(r.id)||!Number.isFinite(Date.parse(r.created_at))||
      typeof r.item_name!=='string'||typeof r.note!=='string'||!/^\d{4}-\d\d-\d\d$/.test(r.date)||!['equal','ratio'].includes(r.mode)||
      !amount(r.remainder)||!amount(r.final_total)||!amount(r.gross)||!amount(r.net)||![3,5].includes(r.fee)||
      !Array.isArray(r.members)||r.members.length<1||r.members.length>6||r.members.some((m,i)=>typeof m.name!=='string'||!amount(m.final)||(i? !amount(m.listing):m.listing!=null))||
      r.has_image!==Object.hasOwn(s.files,r.id))throw Error('분배 이력 또는 첨부 연결 오류');
    ids.add(r.id);
  }
  for(const [id,data] of Object.entries(s.files)){if(!ids.has(id))throw Error('연결되지 않은 분배 이미지');pngBlob(data);}
}
export function stageSplit(store,s){
  for(const [id,encoded] of Object.entries(s.files))store.put(pngBlob(encoded),imageKey(id));
  store.put(s.rows,splitIndex);
}

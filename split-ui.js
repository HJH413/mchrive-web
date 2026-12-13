import {confirmAction} from './confirm-action.js';
import {splitRuntime,splitValue} from './split-calculator.js';
import {listSplit,removeSplit,saveSplit,splitImage} from './split-store.js';
const today=()=>new Date(Date.now()+32400000).toISOString().slice(0,10);
export function splitControls(byId){
  const el=k=>byId('split-'+k),val=k=>el(k).value;
  const info=s=>{el('status').textContent=s;};
  const make=(tag,text)=>{const n=document.createElement(tag);n.textContent=text;return n;};
  const button=(text,fn)=>{const b=make('button',text);b.type='button';b.onclick=guard(fn);return b;};
  const guard=fn=>async e=>{try{await fn(e);}catch(err){info(err.message);}};
  const panel=el('panel'),channel=new BroadcastChannel('mchrive-split-history');
  let rt,names,damages,ratios,attachment,key,signature,preview,page=1,ticket=0,busy=false,savedTimer;
  function reset(){
    el('price').value='';el('item').value='';el('note').value='';el('date').value=today();
    el('count').value='2';el('fee').value='3';el('mode').value='equal';
    names=Array(6).fill('');damages=Array(6).fill('0');ratios=rt.call({op:'equal',count:2});attachment=null;key=null;
    members();
  }
  function draft(){
    const count=Number(val('count'));
    return {gross:val('price'),fee:Number(val('fee')),mode:val('mode'),date:val('date'),item:val('item'),note:val('note'),
      names:names.slice(0,count),damages:damages.slice(0,count),ratios:ratios.slice(0,count)};
  }
  function result(){
    const d=draft(),r=splitValue(d,rt.call),out=el('result');out.replaceChildren();el('save').disabled=!r;
    if(!r){out.textContent=d.gross?'금액과 비율을 확인하세요.':'';return;}
    out.append(make('p','판매 후 '+r.net+' 메소 · 최종 수령 합계 '+r.finalTotal+' 메소 · 습득자 잔여 '+r.remainder+' 메소'));
    const table=document.createElement('table'),head=table.createTHead().insertRow();
    for(const s of ['파티원','분배 비율','경매장 등록액','최종 수령액'])head.append(make('th',s));
    const body=table.createTBody();
    for(const [i,amount] of r.amounts.entries()){
      const row=body.insertRow();
      for(const value of [names[i]||(i?'파티원 '+i:'습득자'),r.ratios?r.ratios[i]+'%':'균등',r.listings[i]??'—',amount])row.insertCell().textContent=value;
    }
    out.append(table);
  }
  function members(){
    const mode=val('mode'),count=Number(val('count')),box=el('members');box.replaceChildren();
    el('capture').hidden=mode!=='damage';
    for(let i=0;i<count;i++){
      const row=document.createElement('div'),label=make('label',(i?'파티원 '+i:'습득자')+' 닉네임 ');
      const name=document.createElement('input');name.value=names[i];name.maxLength=14;name.oninput=()=>{names[i]=name.value;result();};
      label.append(name);row.append(label);
      if(mode!=='equal'){
        const ratio=mode==='ratio',l=make('label',ratio?' 비율(%) ':' 딜점유율(%) '),input=document.createElement('input');
        input.value=ratio?ratios[i]:damages[i];input.inputMode='decimal';input.readOnly=ratio&&i===count-1;
        input.dataset.share=i;input.oninput=()=>{
          if(ratio){ratios=rt.call({op:'fill',values:ratios,index:i,value:input.value});
            for(let j=i+1;j<count;j++)box.querySelector('[data-share="'+j+'"]').value=ratios[j];}
          else damages[i]=input.value;
          result();
        };
        l.append(input);row.append(l);
      }
      if(i&&mode==='damage')row.append(button('습득자로 선택',()=>{
        for(const values of [names,damages])values.unshift(...values.splice(i,1));members();
      }));
      box.append(row);
    }
    result();
  }
  function closeImage(){if(preview)URL.revokeObjectURL(preview);preview=null;el('image').removeAttribute('src');el('preview').hidden=true;}
  async function history(){
    const seq=++ticket,s=await listSplit(val('search'),page);if(seq!==ticket)return;
    page=s.page;el('page').textContent=page+' / '+s.pages+' · '+s.total+'건';
    el('prev').disabled=page<=1;el('next').disabled=page>=s.pages;
    const box=el('history');box.replaceChildren();
    for(const r of s.rows){
      const details=document.createElement('details');details.append(make('summary',r.date+' · '+r.item_name+' · '+r.gross+' 메소'));
      details.append(make('p','수수료 '+r.fee+'% · 판매 후 '+r.net+' 메소 · 잔여 '+r.remainder+' 메소'));
      for(const [i,m] of r.members.entries()){
        const ratio=r.ratios?.[i],damage=r.damage_shares?.[i];
        details.append(make('div',m.name+(ratio?' · 분배 '+ratio+'%':' · 균등')+(damage?' · 딜점유율 '+damage+'%':'')+
          ' · 등록 '+(m.listing??'—')+' · 수령 '+m.final));
      }
      if(r.note)details.append(make('p',r.note));
      if(r.has_image)details.append(button('이미지 열기',async()=>{const blob=await splitImage(r.id);closeImage();preview=URL.createObjectURL(blob);el('image').src=preview;el('preview').hidden=false;}));
      details.append(button('삭제',async()=>{if(!await confirmAction('첨부 이미지도 함께 삭제됩니다.',{title:'이 분배 이력을 삭제할까요?',confirmLabel:'이력 삭제',danger:true}))return;await removeSplit(r.id);closeImage();await history();channel.postMessage(null);}));
      box.append(details);
    }
  }
  async function capture(getBlob){
    if(busy||val('mode')!=='damage')return;
    busy=true;el('input').disabled=true;info('파티 캡처를 읽는 중입니다.');let worker,timer;
    try{
      const blob=await getBlob();
      if(!blob)throw Error('붙여넣을 이미지가 없습니다.');
      worker=new Worker('./party-reader.js');
      const data=await new Promise((resolve,reject)=>{
        timer=setTimeout(()=>reject(Error('인식 시간이 초과됐습니다.')),90000);
        worker.onmessage=({data})=>data.error?reject(Error(data.error)):resolve(data);worker.onerror=e=>reject(Error(e.message));worker.postMessage(blob);
      });
      names=data.rows.map(r=>r.name).concat(Array(6).fill('')).slice(0,6);
      damages=data.rows.map(r=>r.damage).concat(Array(6).fill('0')).slice(0,6);
      el('count').value=String(data.rows.length);ratios=rt.call({op:'equal',count:data.rows.length});attachment=data.png;
      members();info('닉네임과 딜점유율을 확인하고 필요한 값을 수정하세요.');
    }finally{clearTimeout(timer);worker?.terminate();busy=false;el('input').disabled=false;}
  }
  panel.ontoggle=guard(async()=>{if(!panel.open){closeImage();return;}
    if(!rt){rt=await splitRuntime();el('items').replaceChildren(...rt.items.map(i=>new Option(i.name,i.name)));reset();el('input').disabled=false;}
    await history();
  });
  el('mode').onchange=members;el('count').onchange=()=>{ratios=rt.call({op:'equal',count:Number(val('count'))});members();};
  el('price').oninput=el('fee').onchange=result;
  el('capture').onpaste=guard(async e=>{e.preventDefault();const item=[...e.clipboardData.items].find(i=>i.type.startsWith('image/'));await capture(()=>item?.getAsFile());});
  el('paste').onclick=guard(()=>capture(async()=>{for(const item of await navigator.clipboard.read()){const type=item.types.find(t=>t.startsWith('image/'));if(type)return item.getType(type);}}));
  el('save').onclick=guard(async()=>{
    if(busy)return;busy=true;el('input').disabled=true;
    try{
      const d=draft(),current=JSON.stringify(d);
      if(!key||current!==signature){key=crypto.randomUUID().replaceAll('-','');signature=current;}
      await saveSplit(key,d,d.mode==='damage'?attachment:null);reset();el('search').value='';page=1;await history();channel.postMessage(null);
      info('분배 이력을 저장했습니다.');clearTimeout(savedTimer);savedTimer=setTimeout(()=>{if(el('status').textContent==='분배 이력을 저장했습니다.')info('');},5000);
    }finally{el('input').disabled=false;busy=false;}
  });
  el('search').oninput=guard(async()=>{page=1;closeImage();await history();});
  for(const [k,delta] of [['prev',-1],['next',1]])el(k).onclick=guard(async()=>{page+=delta;closeImage();await history();});
  el('close').onclick=closeImage;channel.onmessage=guard(()=>{if(panel.open){closeImage();return history();}});
}

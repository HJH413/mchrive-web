import {events as accountEvents,snapshot,readEquipment} from './account-store.js';
import {events} from './alert-settings.js';
import {operationsEditor} from './operations.js';
import {downloadBlob} from './diagnostics.js';
export function developerControls(el,alerts){
  const panel=el('dev-panel');
  if(!['127.0.0.1','localhost','[::1]'].includes(location.hostname))return;
  panel.hidden=false;operationsEditor(el);
  const status=el('dev-status'),target=el('dev-target'),result=el('preset-result'),select=el('dev-preset');
  let data,request,timer,rosterTicket=0;
  function draw(){
    if(!data){result.textContent='';return;}
    const p=data.presets.find(p=>String(p.number)===select.value);
    if(!p)return;
    const line=document.createElement('p');
    line.textContent='현재 적용 '+(data.active??'미확인')+' · 사냥용 후보 '+(data.candidate??'미확인')+' · 프리셋 '+p.number;
    const stats=document.createElement('p');stats.textContent=p.items.length?'메소 획득량 +'+p.meso+'% · 아이템 드롭률 +'+p.drop+'% · 정령의 펜던트 '+(p.pendant?'있음':'없음'):'조회된 장비 없음';
    const list=document.createElement('ul');
    for(const item of p.items){const li=document.createElement('li');li.textContent=[item.slot,item.name,...item.options].join(' · ');list.append(li);}
    result.replaceChildren(line,stats,list);
  }
  async function query(){
    request?.abort();data=null;draw();select.replaceChildren();
    const id=target.value;if(!id||!panel.open)return;
    const task=new AbortController();request=task;status.textContent='장비 조회 중';
    try{
      const value=await readEquipment(id,task.signal);
      if(task.signal.aborted)return;
      data=value;for(const p of data.presets)select.add(new Option('프리셋 '+p.number,p.number));
      select.value=String(data.active??data.presets[0].number);draw();status.textContent='장비 조회 완료';
    }catch(e){if(!task.signal.aborted)status.textContent=e.message;}
  }
  async function roster(){
    const ticket=++rosterTicket;if(!panel.open)return;
    try{
      const {targets}=await snapshot();if(ticket!==rosterTicket||!panel.open)return;
      const old=target.value;target.replaceChildren(...targets.map(c=>new Option(c.label,c.id)));
      if(targets.some(c=>c.id===old))target.value=old;
      if(old!==target.value||(!request&&target.value))await query();
    }catch(e){status.textContent=e.message;}
  }
  select.onchange=draw;el('preset-read').onclick=target.onchange=query;
  panel.ontoggle=()=>{clearInterval(timer);if(panel.open){roster();timer=setInterval(query,300000);}
    else{request?.abort();request=null;data=null;draw();}};
  accountEvents.addEventListener('change',roster);
  const history=document.createElement('pre');
  el('dev-fire').after(history);
  const recent=[];
  alerts.watchMeso?.((reason,at)=>{
    const config=alerts.config(),timer=config.timers.find(t=>t.id===config.meso);
    const time=new Date(performance.timeOrigin+at*1000).toLocaleTimeString('ko-KR',{hour12:false});
    recent.unshift(time+' · '+reason+' · '+Math.ceil(alerts.clock(timer).remaining)+'초 남음');
    recent.length=Math.min(recent.length,8);
    history.textContent='메소 회수 최근 상태\n'+recent.join('\n');
  });
  const event=el('dev-alert');for(const [id,label] of Object.entries(events))event.add(new Option(label,id));
  function timers(){const selected=event.value;
    for(const o of [...event.options])if(o.value.startsWith('timer:'))o.remove();
    for(const t of alerts.timers?.()??[])event.add(new Option(t.name+' 타이머','timer:'+t.id));
    if([...event.options].some(o=>o.value===selected))event.value=selected;}
  event.onfocus=timers;
  el('dev-fire').onclick=()=>alerts.preview?.(event.value);
  el('dev-mode').onchange=e=>{RuntimePolicy.simulate(e.target.value);el('dev-mode-status').textContent='현재 적용 상태 · '+RuntimePolicy.mode();};
  const live=el('diagnostic-screen'),canvas=el('diagnostic-frame'),save=el('diagnostic-save');
  let original,popup;
  const controls=new Map([...live.querySelectorAll('[id]')].map(node=>[node.id,node]));
  const control=id=>controls.get(id);
  function openPopup(){
    if(popup&&!popup.closed){popup.focus();return;}
    popup=window.open('','mchrive-detection-test','popup,width=1040,height=760,resizable=yes,scrollbars=yes');
    if(!popup)throw Error('감지 테스트 창을 열 수 있도록 팝업을 허용해주세요.');
    const doc=popup.document;
    doc.title='메카이브 · 감지 테스트 화면';
    doc.documentElement.lang='ko';
    doc.body.style.cssText='background:#20282e;color:#edf2f5;font:14px system-ui;margin:12px';
    const body=doc.createElement('main');
    doc.body.replaceChildren(body);
    const children=[...live.children].filter(node=>node.tagName!=='SUMMARY');
    body.append(...children);
    popup.addEventListener('pagehide',()=>{live.append(...children);popup=null;reset();},{once:true});
    popup.focus();
  }
  live.querySelector('summary').onclick=e=>{e.preventDefault();openPopup();};
  window.addEventListener('pagehide',()=>popup?.close());
  control('diagnostic-fit').onchange=e=>{canvas.style.maxWidth=e.target.checked?'100%':'none';};
  control('diagnostic-info').onchange=e=>{control('diagnostic-details').hidden=!e.target.checked;};
  function reset(){original=null;canvas.width=canvas.height=1;save.disabled=true;control('diagnostic-details').textContent='공유 대기';}
  live.ontoggle=()=>{if(!live.open&&!popup)reset();};
  save.onclick=()=>original?.toBlob(blob=>{if(blob)downloadBlob(blob,'Mchrive-frame.png');},'image/png');
  return {reset,openPopup,frame(image,reading){
    if(!popup && (!panel.open||!live.open||window.frameElement?.id==='browser-services'&&!window.frameElement.closest('dialog')?.open)){if(original)reset();return;}
    original??=document.createElement('canvas');
    if(original.width!==image.width||original.height!==image.height){original.width=image.width;original.height=image.height;}
    original.getContext('2d').drawImage(image,0,0);
    if(canvas.width!==image.width||canvas.height!==image.height){canvas.width=image.width;canvas.height=image.height;}
    const ctx=canvas.getContext('2d');ctx.drawImage(original,0,0);
    if(control('diagnostic-outline').checked){
      ctx.lineWidth=2;
      const boxes=[[reading.region,'#ffdb24'],[reading.rail,'#00dede'],[reading.pendant?.hud?.region,'#fb83d3']];
      for(const [i,label,color] of [[0,'부스터','#ffc244'],[1,'파운틴','#65e896'],[2,'야누스','#db94ff']]){
        const icon=reading.icons?.[i];
        if(icon?.seconds>0&&icon.region)boxes.push([icon.region,color,label]);
      }
      for(const box of reading.buffs?.boxes??[])boxes.push([box,'#57d8cf']);
      for(const [bounds,color,label] of boxes){
        if(!bounds)continue;
        ctx.strokeStyle=color;ctx.strokeRect(...bounds);
        if(label){ctx.fillStyle=color;ctx.font='bold 13px sans-serif';ctx.fillText(label,bounds[0],Math.max(14,bounds[1]-3));}
      }
    }
    if(control('diagnostic-info').checked){
      const value=id=>el(id).textContent;
      const coords=box=>box?.join(', ')??'미확인';
      control('diagnostic-details').textContent=[
        '공유 '+image.width+' × '+image.height+' · 게임 영역 '+coords(reading.search)+' (x, y, 너비, 높이)',
        '미니맵 '+coords(reading.region)+' · 경험치바 '+coords(reading.rail),
        '장소 '+value('location')+' · 룬 '+value('rune')+' · 사냥 멈춤 '+value('idle'),
        '부스터 '+value('booster')+' · 파운틴 '+value('fountain')+' · 야누스 '+value('janus'),
        '일반 버프 '+value('buff-status')+' · 정령의 펜던트 '+value('pendant-status'),
        '자산 '+value('asset-reading')
      ].join('\n');
    }
    save.disabled=false;
  }};
}

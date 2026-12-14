import {damageMeter,formatDamage,chartSeries,fightClock} from './damage-meter.js';

export function floatingMeter(doc,owner){
  // The floating document cannot reload protected font URLs from the app.
  for(const face of owner.document.fonts){
    if(face.family.replace(/["']/g,'')!=='MapleStory')continue;
    doc.fonts.add(face);
    doc.body.style.fontFamily='MapleStory, MchriveAlert, system-ui, sans-serif';
  }
  const panel=doc.createElement('div');
  panel.className='float-meter';
  panel.innerHTML='<div class="meter-warning" role="status"></div><div class="meter-wait"></div><div class="meter-battle"><strong></strong><time></time></div><div class="meter-trace"><div><small>최근 DPS</small><b></b></div><svg viewBox="0 0 700 115" preserveAspectRatio="none" role="img" aria-label="초당 데미지 추이"><path fill="#c5e4e2"></path><path fill="none" stroke="#127e85" stroke-width="2" vector-effect="non-scaling-stroke"></path></svg></div><div class="meter-axis"></div><div class="meter-summary"></div>';
  const find=s=>panel.querySelector(s);
  function update(){
    const frame=owner.mchriveMeterFrame,rows=owner.mchriveMeterRows??[],row=rows.at(-1);
    const ended=row?.status==='전투 종료' && !frame?.boss && frame?.stats?.state!=='running';
    const missing=[];
    if(!ended){
      if(!frame?.nickname)missing.push('닉네임');
      if(!frame?.boss)missing.push('보스');
      if(frame?.stats && (!frame.stats.time||!frame.stats.damage))missing.push('전투 수치');
    }
    const warning=find('.meter-warning');
    const needsWindow=!ended && !!frame && !frame.stats;
    const hints=[];
    if(needsWindow)hints.push('전투분석창을 열어주세요.');
    if(missing.length)hints.push('확인 필요 · '+missing.join(' / '));
    warning.hidden=!hints.length;
    warning.textContent=hints.join(' ');
    const available=row && (ended || (frame?.stats?.state==='running' && frame.stats.time && frame.stats.damage && (!frame.boss||row.boss===frame.boss) && row.status!=='전투 종료' && row.measurement==='running'));
    for(const el of panel.children)if(el!==warning)el.hidden=!available;
    const wait=find('.meter-wait');
    wait.hidden=!!available||!warning.hidden;
    wait.textContent=frame?.stats?.state==='stopped'?'전투분석기 측정 대기':'첫 전투 수치 확인 중';
    if(!available)return;
    const {points,total,seconds}=damageMeter(rows);
    find('strong').textContent=[[row.boss,row.character||'캐릭터 미확인'].join(' / '),row.practice?'연습모드':'',ended?'전투 종료':''].filter(Boolean).join(' · ');
    find('time').textContent=row.time??'—';
    find('b').textContent=points.length?formatDamage(points.at(-1).dps)+'/초':'—';
    const {path,ticks,peak}=chartSeries(points,seconds);
    find('.meter-summary').textContent='누적 '+(row.damage??'—')+'　·　평균 '+(seconds?formatDamage(total/seconds)+'/초':'—')+'　·　최대 '+(points.length?formatDamage(peak)+'/초':'—');
    find('path').setAttribute('d',path?path+' V110 H10 Z':'');
    find('path:last-child').setAttribute('d',path);
    const axis=find('.meter-axis');
    axis.replaceChildren();
    if(seconds)for(const t of [0,...ticks,seconds]){
      const label=doc.createElement('span');
      label.style.left=(100*t/seconds)+'%';
      label.textContent=fightClock(t);
      axis.append(label);
    }
  }
  return {panel,update};
}

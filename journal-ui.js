import {nicknameChoices} from './nickname-choices.js';
import {reportFeature} from './feature-event.js';
import {journalKernels,HuntRecorder,readJournal,dateAt,midnight,daySeconds,resolveRecordingTargets} from './hunting-journal.js';
import {journalDatabase,journalRows,applyChanges,assignCharacter,saveSettings} from './journal-store.js';
import {readProfile} from './profile-store.js';
import {events,huntingRoster} from './account-store.js';

const element=(tag,text)=>Object.assign(document.createElement(tag),{textContent:text??''});
const time=s=>[Math.floor(s/3600),Math.floor(s%3600/60),s%60].map(v=>String(v).padStart(2,'0')).join(':');
function duration(seconds){
  const minutes=Math.ceil(seconds/60),hours=Math.floor(minutes/60);
  return hours ? hours+'시간'+(minutes%60?' '+minutes%60+'분':'') : minutes+'분';
}
function options(select,choices,label){
  const current=select.value;
  select.replaceChildren(new Option(label,''),...choices.map(c=>new Option(c.label,c.id)));
  if(choices.some(c=>c.id===current))select.value=current;
}
export async function journalControls(byId){
  const [kernels]=await Promise.all([journalKernels(),journalDatabase()]);
  const recorder=new HuntRecorder(kernels.clock),settings=await readProfile('hunt-settings');
  const day=byId('hunt-day'),filter=byId('hunt-filter'),assignee=byId('hunt-assignee'),note=byId('hunt-status');
  const enabled=byId('hunt-enable'),all=byId('hunt-all');
  let roster=[],local=[],choices=[],unknown=[],minutes=[],serial=0,revision=0,sendRoster=true;
  let writing=null,accountVersion=0,evidenceWorker,recordingTargets=settings.targets;
  let todayTotals;
  function recordingSummary(revision){
    const {identity,start}=recorder;
    if(start===null||recorder.interrupted||!identity?.id)return null;
    const date=dateAt(Date.now()/1000);
    if(todayTotals?.date!==date||todayTotals.revision!==revision){
      const first=midnight(date);
      const cache=todayTotals={date,revision,groups:todayTotals?.date===date?todayTotals.groups:null};
      // Only read on opening the floating window, a journal edit or KST rollover.
      // A late response updates its own snapshot, never a different day's totals.
      journalRows(first,first+daySeconds).then(rows=>{
        cache.groups=readJournal(kernels.reader,rows,date).groups;
      }).catch(showError);
    }
    const groups=todayTotals.groups;
    return {name:identity.name,
      today:groups?duration(groups.find(g=>g.id===identity.id)?.displaySeconds??0):null};
  }
  const guesses=new Map();
  function resetGuesses(){evidenceWorker?.terminate();evidenceWorker=null;guesses.clear();}
  function suggest(images){
    const missing=[...new Set(images)].filter(s=>!guesses.has(s));
    if(!images.length){if(evidenceWorker)resetGuesses();return;}
    if(!missing.length || !choices.some(c=>c.images?.length || c.visuals?.length) && !local.some(c=>c.visuals?.length))return;
    if(!evidenceWorker){
      evidenceWorker=new Worker('./journal-evidence.js');
      evidenceWorker.onmessage=({data})=>{
        for(const [image,id] of data)guesses.set(image,id);
        render().catch(showError);
      };
      evidenceWorker.postMessage({references:choices.map(c=>({id:c.id,images:c.images??[],
        visuals:[...(c.visuals??[]),...local.filter(l=>l.account===c.account && l.name===c.name).flatMap(l=>l.visuals??[])]}))});
    }
    for(const s of missing)guesses.set(s,null);
    evidenceWorker.postMessage({images:missing});
  }
  const showError=e=>{note.textContent=e.message;};
  function rebuildChoices(){
    recordingTargets=resolveRecordingTargets(settings.targets,roster);
    all.checked=recordingTargets===null;
    choices=roster.filter(c=>c.selectable);
    for(const c of local){
      if(roster.some(r=>(r.ledger===c.account || r.account===c.account) && r.name===c.name))continue;
      choices.push({...c,id:'local/'+JSON.stringify([c.account,c.name]),label:c.account+' · '+c.name});
    }
    options(assignee,choices,'캐릭터 선택');
    byId('hunt-targets').replaceChildren(...choices.map(c=>{
      const label=element('label'),box=element('input');box.type='checkbox';box.value=c.id;
      box.checked=recordingTargets?.includes(c.id)??false;box.disabled=all.checked;
      box.onchange=()=>configure({targets:[...byId('hunt-targets').querySelectorAll(':checked')].map(b=>b.value)}).catch(showError);
      label.append(box,c.label);return label;
    }));
  }
  async function refreshRoster(){
    const ticket=++accountVersion,next=await huntingRoster();
    if(ticket!==accountVersion)return;
    if(JSON.stringify(next)!==JSON.stringify(roster)){roster=next;sendRoster=true;resetGuesses();}
    rebuildChoices();await render();
  }
  async function render(){
    const ticket=++serial,date=day.value;if(!date)return;
    const start=midnight(date),days=Array.from({length:7},(_,i)=>dateAt(start+(i-6)*daySeconds));
    const rows=await journalRows(midnight(days[0]),start+daySeconds);
    if(ticket!==serial)return;
    const historical=new Map(choices.map(c=>[c.id,c]));
    for(const r of rows)if(r.cid && !historical.has(r.cid))historical.set(r.cid,{id:r.cid,label:r.name});
    options(filter,[...historical.values()],'전체 캐릭터');
    const cid=filter.value || null,detail=readJournal(kernels.reader,rows,date,cid);
    const week=readJournal(kernels.reader,rows,days[0],cid,days).totals;
    byId('hunt-home').textContent=date+' · '+filter.selectedOptions[0].text+' · '+duration(detail.total);
    byId('hunt-home-characters').replaceChildren(...detail.groups.map(g=>element('li',g.name+' · '+duration(g.displaySeconds))));
    const max=Math.max(1,...Object.values(week));
    byId('hunt-week').replaceChildren(...days.map(d=>{
      const btn=element('button'),bar=element('i');btn.className='hunt-day';
      bar.style.height=(week[d]?Math.max(2,44*week[d]/max):0)+'px';
      btn.setAttribute('aria-pressed',String(date===d));btn.append(week[d]?duration(week[d]):'기록 없음',bar,d.slice(5));
      btn.onclick=()=>{day.value=d;render().catch(showError);};return btn;
    }));
    const axis=element('div');axis.className='hunt-axis';axis.append(...['00','06','12','18','24'].map(t=>element('span',t)));
    const timeline=byId('hunt-timeline');timeline.replaceChildren(axis);
    if(!detail.groups.length)timeline.append(element('p','이 날짜에 사냥 기록이 없습니다.'));
    for(const group of detail.groups){
      timeline.append(element('h4',group.name+' · '+duration(group.displaySeconds)));
      const track=element('div'),list=element('ul');track.className='hunt-track';
      for(const i of group.visible){
        const [a,b,s]=group.intervals[i],label=time(a)+' – '+time(b)+' · 감지 '+duration(s);
        const bar=element('i');bar.style.left=(100*a/daySeconds)+'%';bar.style.width=(100*(b-a)/daySeconds)+'%';bar.title=label;
        track.append(bar);list.append(element('li',[label,group.endReasons[i]].filter(Boolean).join(' · ')));
      }
      timeline.append(track,list);
    }
    const group=detail.groups.find(g=>!g.id);
    const checked=new Set([...byId('hunt-unknown').querySelectorAll(':checked')].map(b=>b.value));
    unknown=group?.unidentified??[];minutes=group?.minutes??[];
    byId('hunt-review').hidden=!unknown.length;
    const evidence=new Map(rows.map(r=>[r.id,r.image]));
    byId('hunt-unknown').replaceChildren(...minutes.map(m=>{
      const label=element('label'),box=element('input');box.type='checkbox';
      box.value=m.rows.map(i=>unknown[i].id).join(',');box.checked=checked.has(box.value);
      label.append(box,time(m.start)+' – '+time(m.end)+' · '+m.seconds+'초');
      const img=m.rows.map(i=>evidence.get(unknown[i].id)).find(s=>s?.startsWith('data:image/png;base64,'));
      if(img){const picture=element('img');picture.src=img;picture.alt='해당 구간의 닉네임';label.append(picture);
        const guess=choices.find(c=>c.id===guesses.get(img));if(guess)label.append(' 예상 '+guess.name);}
      return label;
    }));
    suggest(unknown.map(r=>evidence.get(r.id)).filter(s=>s?.startsWith('data:image/png;base64,')));
  }
  async function save(){
    if(writing)return writing;
    if(!recorder.operations.length)return;
    writing=(async()=>{
      while(recorder.operations.length){
        const batch=recorder.operations.slice();
        await applyChanges(batch);recorder.operations.splice(0,batch.length);
        for(const op of batch)if(op.op==='insert')reportFeature('hunt');
      }
    })();
    try{await writing;void render().catch(showError);}
    finally{writing=null;}
  }
  async function correct(every){
    const character=choices.find(c=>c.id===assignee.value);
    const boxes=[...byId('hunt-unknown').querySelectorAll('input')];
    const selected=every?unknown:minutes.flatMap((m,i)=>boxes[i].checked?m.rows.map(j=>unknown[j]):[]);
    try{
      recorder.flush();await save();await assignCharacter(selected,character);
      note.textContent=selected.length+'개 구간을 '+character.name+' 기록으로 보정했습니다.';
    }catch(e){showError(e);}
    await render();
  }
  function configure(change){
    ++revision;recorder.stop('enabled' in change?'사냥 일지 기록 꺼짐':'기록 대상 변경');
    Object.assign(settings,change);rebuildChoices();
    return Promise.all([save(),saveSettings({...settings})]);
  }
  enabled.checked=settings.enabled;enabled.disabled=false;all.checked=settings.targets===null;
  enabled.onchange=()=>configure({enabled:enabled.checked}).catch(showError);
  all.onchange=()=>configure({targets:all.checked?null:[]}).catch(showError);
  for(const [key,offset] of [['prev',-1],['next',1],['today',0]])byId('hunt-'+key).onclick=()=>{
    day.value=dateAt(offset?midnight(day.value)+offset*daySeconds:Date.now()/1000);render().catch(showError);
  };
  day.value=dateAt(Date.now()/1000);day.onchange=filter.onchange=()=>render().catch(showError);
  byId('hunt-assign').onclick=()=>correct(false).catch(showError);
  byId('hunt-assign-all').onclick=()=>correct(true).catch(showError);
  await refreshRoster();events.addEventListener('change',()=>refreshRoster().catch(showError));
  return {
    characterChoices(){return nicknameChoices(roster);},
    targets(ids){return configure({targets:ids});},
    async openDay(date,id){
      day.value=date;await render();filter.value=id??'';await render();
      byId('journal-heading').scrollIntoView();day.focus({preventScroll:true});
    },
    workerReady(chars){resetGuesses();local=chars??[];sendRoster=true;rebuildChoices();render().catch(showError);},
    takeRoster(){if(sendRoster){sendRoster=false;return roster;}},
    setEnabled(value){enabled.checked=value;return configure({enabled:value});},
    isRecording(){return enabled.checked && recorder.start!==null && !recorder.interrupted;},
    recordingSummary,
    options(){return enabled.checked?{revision}:null;},
    frame(data){if(enabled.checked && data.journalRevision===revision){
      recorder.frame(data,data.wallTime,recordingTargets);save().catch(showError);
    }},
    missing(now){if(enabled.checked){recorder.frame({connected:false,sampleTime:now},Date.now()/1000);save().catch(showError);}},
    settled:save,
    stop(reason){recorder.stop(reason);return save().catch(showError);}
  };
}

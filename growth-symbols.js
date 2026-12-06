import {growthDomain as domain} from './account-store.js';
import {api} from './growth-store.js';
import {kstDay} from './boss-ledger.js';

function integer(value,lo,hi){
  if(!Number.isSafeInteger(value)||value<lo||value>hi)throw Error('수량·레벨 입력 범위를 확인해주세요.');
  return value;
}
export function equipment(rules,payload){
  if(!Array.isArray(payload.symbol))throw Error('심볼 API 응답 형식을 확인하지 못했습니다.');
  const symbols={};
  for(const item of payload.symbol){
    const name=item.symbol_name??'',rule=rules.symbols.find(s=>s.name.replaceAll(' ','')===name.split(':').at(-1).replaceAll(' ',''));
    if(!rule)continue;
    const level=integer(item.symbol_level,1,rule.max_level),growth=integer(item.symbol_growth_count,0,1e12);
    const required=integer(item.symbol_require_growth_count,0,1e12);
    if(level<rule.max_level&&required!==rule.upgrade_steps[level-1].required_symbols)throw Error(rule.name+' API 성장 요구치가 규칙 표와 다릅니다.');
    if(symbols[rule.id])throw Error('심볼 API 중복 응답');
    const force=item.symbol_force;
    const row={name,level,growth,require:required,icon:item.symbol_icon??null,force:force==null?null:integer(typeof force==='string'&&/^\d+$/.test(force)?Number(force):force,0,100000)};
    for(const stat of ['STR','DEX','INT','LUK','HP']){
      const raw=item['symbol_'+stat.toLowerCase()],value=typeof raw==='string'&&/^\d{1,12}$/.test(raw)?Number(raw):raw;
      if(Number.isSafeInteger(value)&&value>0&&value<=1e12)(row.stats??={})[stat]=value;
    }
    symbols[rule.id]=row;
  }
  return {date:payload.date??null,at:new Date(Date.now()+32400000).toISOString().replace('Z','+09:00'),symbols};
}
const prefixes={
  "attack": "^공격력/마력",
  "boss": "^보스 몬스터 공격 시 데미지",
  "ignore": "^몬스터 방어율 무시",
  "all_stat": "^올스탯",
  "hp_mp": "^최대 HP/MP",
  "duration": "^버프 지속시간",
  "critical": "^크리티컬 확률",
  "normal": "^일반 몬스터.*?데미지",
  "arcane_force": "^아케인포스",
  "authentic_force": "^어센틱포스",
  "experience": "^획득 경험치",
  "sol": "^보스 몬스터 처치 시 획득하는 솔 에르다의 기운",
  "collection": "^몬스터 컬렉션.*?확률",
  "park": "^몬스터파크.*?경험치",
  "arcane_exp": "^아케인리버 일일퀘스트.*?획득 경험치",
  "arcane_symbols": "^아케인리버 일일퀘스트.*?획득 심볼",
  "authentic_exp": "^그란디스 일일퀘스트.*?획득 경험치",
  "authentic_symbols": "^그란디스 일일퀘스트.*?획득 심볼",
  "union": "^\\[메이플 유니온\\].*?코인"
};
export function skillEvidence(doc,events){
  if(!Array.isArray(doc.character_skill))throw Error('0차 스킬 응답 형식을 확인하지 못했습니다.');
  const result=[];
  for(const event of events)for(const s of doc.character_skill){
    const name=s.skill_name,text=s.skill_effect;
    if(typeof name!=='string'||typeof text!=='string'||![event.name,...event.skill_names??[]].some(term=>name.includes(term)))continue;
    const levels={},bonuses={},stats=[];
    for(const tier of event.stat_tiers??[]){
      if(!prefixes[tier.id])continue;
      const m=text.match(new RegExp(prefixes[tier.id]+'\\s+\\+?([\\d.]+)','m'));
      if(m){const value=Number(m[1]),level=tier.values.indexOf(value);stats.push({id:tier.id,name:tier.name,unit:tier.unit,value,level:level<0?null:level});}
    }
    for(const [category,term,region,prefix] of [['ARCANE','아케인','아케인리버','arcane'],['AUTHENTIC','어센틱','그란디스','authentic']]){
      const values=event[prefix+'_daily_extra_by_level']??[];
      const counts=new Set([term+'[^\\n]{0,100}?(?:추가|지급)[^\\n]{0,30}?(\\d+)\\s*개',region+'\\s*일일\\s*퀘스트[^\\n]*?획득\\s*심볼\\s*(\\d+)\\s*개\\s*증가',region+'\\s*일일\\s*(?:퀘스트|미션)[^\\n]*?(?:보상|획득\\s*심볼)[^\\n%]*?\\+?\\s*(\\d+)\\s*개'].flatMap(pattern=>[...text.matchAll(new RegExp(pattern,'g'))].map(m=>Number(m[1]))));
      if(counts.size===1){
        const [count]=counts;bonuses[category]=count;
        if(values.includes(count)&&(event.requires_observation||values.filter(v=>v===count).length===1))levels[category]=values.indexOf(count);
      }
      const xp=stats.find(s=>s.id===prefix+'_exp'),qty=stats.find(s=>s.id===prefix+'_symbols');
      if(xp?.level!=null)levels[category]=xp.level;
      if(qty)bonuses[category]=Math.trunc(qty.value);
    }
    result.push({event:event.id,name,effect:text,levels,bonuses,stats});
  }
  return result;
}
export async function fetchSymbol(person,rules,events,refresh=false){
  const snapshot=equipment(rules,await api(person,'character/symbol-equipment',{},refresh));
  try{snapshot.skills=skillEvidence(await api(person,'character/skill',{character_skill_grade:'0'},refresh),events);}
  catch{snapshot.skills=[];snapshot.skill_warning='이벤트 스킬을 확인하지 못했습니다.';}
  return snapshot;
}
const scope=(event,target,world)=>JSON.stringify(event.buff_scope==='world'?[...target.split(':').slice(0,2),world]:event.buff_scope==='account'?target.split(':').slice(0,2):target.split(':'));
export function confirmSkills(observed,events,snapshot,target,world){
  const day=kstDay();
  for(const s of snapshot.skills){
    const e=events.find(e=>e.id===s.event&&e.effect_start<=day&&day<=e.effect_end);
    if(!e)continue;
    for(const [cat,count] of Object.entries(s.bonuses)){
      if(!Number.isInteger(count)||count<0||count>1000)continue;
      const id=JSON.stringify([scope(e,target,world),e.id,cat]),old=observed[id];
      if(count||old)observed[id]={first_seen:old?.first_seen??day,bonus:count};
    }
  }
}
export function symbolPlans({rules,events,snapshot,target,characterLevel},observed,world,saved={}){
  const plans={},today=kstDay();
  for(const r of rules.symbols){
    const s=snapshot?.symbols[r.id],cat=r.category==='GRAND_AUTHENTIC'?'AUTHENTIC':r.category;
    if(!s||characterLevel<260&&cat!=='ARCANE'||characterLevel<290&&r.category==='GRAND_AUTHENTIC')continue;
    const settings={};
    for(const e of events.events){
      const seen=observed[JSON.stringify([scope(e,target,world),e.id,cat])],skill=snapshot.skills?.find(s=>s.event===e.id);
      const values=e[cat.toLowerCase()+'_daily_extra_by_level']??[];
      if(target!=='external'&&seen&&values.length){
        const idx=values.indexOf(seen.bonus);
        settings[e.id]={participation:'yes',level:idx<0?1:idx,changes:[],source:'api',auto_bonus:seen.bonus,effective_from:seen.first_seen};
      }else if(skill?.levels[cat]!=null&&(target==='external'||!e.requires_observation)){
        settings[e.id]={participation:'yes',level:skill.levels[cat],changes:[],source:'api',auto_bonus:skill.bonuses[cat],effective_from:today};
      }
    }
    plans[r.id]={side_story:'unknown',weekly:false,weekly_day:null,reset_day:null,week_done:'unknown',...saved[r.id],symbol:r.id,level:s.level,growth:s.growth,extra:saved[r.id]?.extra??0,target:saved[r.id]?.target??r.max_level,start:today,daily_days:[0,1,2,3,4,5,6],today_done:'no',event_settings:settings,grants:[],virtual:false};
  }
  return plans;
}
export async function symbolResult(state,plans,symbol){
  const events=state.events.events;
  const rule=id=>state.rules.symbols.find(r=>r.id===id);
  const summaries={},res=await domain('symbol_compare',{rule:rule(symbol),plan:plans[symbol],events});
  for(const [id,plan] of Object.entries(plans)){
    const r=rule(id),run=target=>domain('symbol_simulate',{rule:r,plan:{...plan,target},events,with_weekly:null,with_events:true,horizon:3653});
    const summary=await run(plan.target),nextLevel=Math.min(plan.level+1,r.max_level);
    const next=nextLevel===plan.target?summary:await run(nextLevel),max=plan.target===r.max_level?summary:await run(r.max_level);
    delete summary.rows;
    summaries[id]={...summary,next_level:nextLevel,next_days:next.days,next_finish:next.finish,max_days:max.days,max_finish:max.finish,max_cost:max.total_cost};
  }
  return {...res,symbol,summaries};
}

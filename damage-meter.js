export const singlePhaseBosses=new Set(['듄켈','친위대장 듄켈','더스크','진 힐라','진힐라','가디언 엔젤 슬라임','유피테르','벨룸','블러디 퀸','반반','피에르','매그너스'])

export function damageMeter(rows){
  const samples=new Map()
  const phases=[],candidates=[]
  let observedPhase=0,elapsed=0,candidate=false
  for(const row of rows){
    if(Number.isInteger(row.phase) && row.phase>observedPhase)observedPhase=row.phase
    if(!observedPhase && row.boss!=='더스크' && row.status.includes('페이즈 전환'))candidate=true
    if(!/^\d\d:[0-5]\d:[0-5]\d$/.test(row.time))continue
    const sec=row.time.split(':').reduce((n,x)=>n*60+Number(x),0)
    if(sec>=elapsed){
      elapsed=sec
      // Anchor each phase at the first readable battle clock, even when damage OCR is missing.
      if(observedPhase && observedPhase!==phases.at(-1)?.phase)phases.push({phase:observedPhase,at:sec})
      if(!observedPhase && candidate && row.status==='전투 관측'){
        candidates.push(sec)
        candidate=false
      }
    }
    if(!row.damage)continue
    const match=/^(?=\d)(?:(\d+)조)?(?:(\d+)억)?(?:(\d+)만)?(\d+)?$/.exec(row.damage)
    if(!match)continue
    const amount=Number(match[1]||0)*10000+Number(match[2]||0)+Number(match[3]||0)/10000+Number(match[4]||0)/1e8
    samples.set(sec,{amount,row})
  }
  const points=[]
  let previous=0,total=0
  for(const [sec,{amount,row}] of samples){
    if(sec<previous||amount<total)continue
    if(sec>previous)points.push({from:previous,to:sec,row,dps:(amount-total)/(sec-previous)})
    previous=sec;total=amount
  }
  if(elapsed>0 && rows.some(row=>singlePhaseBosses.has(row.boss))){
    return {points,phases:[{phase:1,at:0}],candidates:[],elapsed,total,seconds:previous}
  }
  return {points,phases,candidates,elapsed,total,seconds:previous}
}

export const formatDamage=v=>v>=10000?(v/10000).toLocaleString('ko-KR',{maximumFractionDigits:3})+'조':v.toLocaleString('ko-KR',{maximumFractionDigits:1})+'억'
export const fightClock=s=>Math.floor(s/60)+':'+String(s%60).padStart(2,'0')

// Connect measured interval endpoints. Keep the first interval level up to its first reading.
export function chartSeries(points,seconds){
  const peak=Math.max(0,...points.map(p=>p.dps))
  const x=t=>10+680*t/Math.max(1,seconds)
  const y=v=>110-96*v/(peak||1)
  const path=points.length?'M10 '+y(points[0].dps)+' '+points.map(p=>'L'+x(p.to)+' '+y(p.dps)).join(' '):''
  const step=[1,5,10,15,30,60,120,300,600].find(n=>seconds/n<=5)??1200
  const ticks=[]
  for(let t=step;t<seconds*.87;t+=step)if(t>seconds*.1)ticks.push(t)
  return {path,peak,ticks,x}
}

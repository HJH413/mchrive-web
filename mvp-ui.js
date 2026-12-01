import {calculatorRuntime} from './calculator-runtime.js';

const seoulDate=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul'});
const format=value=>BigInt(value).toLocaleString('ko-KR');
const cash=value=>format(value)+' 캐시';
const won=value=>format(value)+'원';

function mesoAmount(value){
  if(!/^\d{1,25}$/.test(value))return '';
  let remaining=BigInt(value);
  const parts=[];
  for(const [base,unit] of [[10n**16n,'경'],[10n**12n,'조'],[10n**8n,'억'],[10000n,'만'],[1n,'']]){
    const count=remaining/base;
    if(count)parts.push((unit?String(count):format(count))+unit);
    remaining%=base;
  }
  return (parts.join(' ')||'0')+' 메소';
}

export function mvpControls(byId){
  const el=name=>byId('mvp-'+name);
  const panel=el('panel'), form=el('form'), fields=form.elements, output=el('result');
  let calculate;

  function row(list,label,value){
    const term=document.createElement('dt'), description=document.createElement('dd');
    term.textContent=label;description.textContent=value;list.append(term,description);
  }

  function render(){
    const draft=Object.fromEntries(new FormData(form));
    const week=calculate({op:'week',date:seoulDate.format(new Date())});
    const dotted=value=>value.replaceAll('-','.');
    el('period').textContent='산정 기간 '+dotted(week.start)+' ~ '+dotted(week.end)+' · 목요일 갱신';
    el('rate').hidden=draft.recoveryMode!=='rate';
    el('meso').hidden=draft.recoveryMode!=='meso';
    el('carry').hidden=draft.target!=='black';
    el('meso-amount').textContent=mesoAmount(draft.mesos);
    let result;
    try{result=calculate({op:'mvp',...draft});}
    catch(error){
      output.textContent=draft.credited===''?'게임 내 MVP 화면의 현재 구매 인정액을 입력해주세요.':error.message;
      return;
    }
    const summary=document.createElement('dl');
    row(summary,'목표 달성까지 필요한 구매 인정액',cash(result.needed));
    row(summary,'현재 등급 → 구매 후 등급',result.currentGrade+' → '+result.plannedGrade);
    row(summary,'예정 구매금액',cash(result.purchase));
    row(summary,'할인 반영 예상 결제액',won(result.spending));
    row(summary,'예상 회수 가치',won(result.recovered));
    const net=BigInt(result.net);
    row(summary,net<0n?'예상 순이익':'예상 실질 지출',won(net<0n?-net:net));
    if(BigInt(result.shortfall)>0n)row(summary,'목표까지 부족한 구매금액',cash(result.shortfall));
    const heading=document.createElement('h4');
    heading.textContent=dotted(week.next)+' 갱신 기준 유지 계획';
    output.replaceChildren(summary,heading);
    const next=result.maintenance;
    if(!next){
      output.append('다음 주에 제외될 인정액을 입력하면 유지 금액을 계산합니다.');
      return;
    }
    const maintenance=document.createElement('dl');
    row(maintenance,'이번 구매 반영 후 남는 인정액',cash(next.remaining));
    if(BigInt(next.carryUsed)>0n)row(maintenance,'블랙 이월 사용 예상',cash(next.carryUsed));
    row(maintenance,'목표 유지 추가 구매',cash(next.additional));
    output.append(maintenance);
  }
  panel.addEventListener('toggle',async()=>{
    if(!panel.open)return;
    if(!calculate){
      try{
        calculate=await calculatorRuntime();
        const options=calculate({op:'tiers'}).map(t=>new Option(t.name+' · '+cash(t.amount),t.id,t.id==='silver',t.id==='silver'));
        fields.target.replaceChildren(...options);
        el('input').disabled=false;
      }catch(error){calculate=null;output.textContent='계산기를 열 수 없습니다. '+error.message;return;}
    }
    render();
  });
  form.addEventListener('input',event=>{
    if(event.target instanceof HTMLInputElement)event.target.value=event.target.value.replaceAll(',','');
    render();
  });
  form.addEventListener('submit',event=>event.preventDefault());
  el('reset').addEventListener('click',()=>{form.reset();render();});
}

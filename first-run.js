const panel=document.querySelector('#consent'),app=document.querySelector('#monitoring');
const accept=document.querySelector('#consent-accept'),decline=document.querySelector('#consent-decline');
const status=document.querySelector('#consent-status'),text=document.querySelector('#consent-text');
const check=document.querySelector('#consent-check');
check.onchange=()=>{accept.disabled=!check.checked;};
history.scrollRestoration='manual';
let displayed;
async function enter(state){
  document.querySelector('#notice-copy').textContent=state.text;
  document.querySelector('#notice-at').textContent='동의 시각 · '+new Date(state.acceptedAt).toLocaleString('ko-KR');
  await import('./app.js');
  panel.hidden=true;app.hidden=false;window.scrollTo(0,0);
}
async function choose(value){
  if(value && !check.checked)return;
  check.disabled=accept.disabled=decline.disabled=true;
  try{
    const state=await Consent.decide(value,displayed.version,displayed.sha256);
    if(value && state.accepted){await enter(state);return;}
    if(value)throw Error('저장된 동의 기록을 확인할 수 없습니다.');
    document.querySelector('#consent-choice').hidden=true;
    text.hidden=true;accept.hidden=decline.hidden=true;
    status.textContent='동의하지 않아 서비스를 이용할 수 없습니다. 이 탭을 닫거나 다시 열 수 있습니다.';
  }catch(e){status.textContent=e.message;check.disabled=decline.disabled=false;accept.disabled=!check.checked;}
}
accept.onclick=()=>choose(true);decline.onclick=()=>choose(false);
try{
  displayed=await Consent.snapshot();text.textContent=displayed.text;
  if(displayed.accepted)await enter(displayed);
  else{status.textContent='안내를 읽고 선택해 주세요.';check.disabled=decline.disabled=false;}
}catch{status.textContent='동의 기록을 열 수 없습니다. 브라우저의 사이트 저장소를 확인한 뒤 새로고침해 주세요.';}

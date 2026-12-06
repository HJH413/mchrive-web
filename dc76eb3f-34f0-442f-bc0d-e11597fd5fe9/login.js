import {currentSession,saveSession,clearSession,active,api} from './session.js?v=3.1.10';
const form=document.querySelector('form'),account=document.querySelector('#account'),status=document.querySelector('#status');
const button=form.querySelector('button');
function show(s){account.hidden=!active(s);form.hidden=!account.hidden;}
async function register(){
  await navigator.serviceWorker.register('./gate.js?v=3.1.10',{scope:'./',type:'module',updateViaCache:'none'});
  await navigator.serviceWorker.ready;
  if(!navigator.serviceWorker.controller)await new Promise(resolve=>navigator.serviceWorker.addEventListener('controllerchange',resolve,{once:true}));
}
form.onsubmit=async event=>{
  event.preventDefault();button.disabled=true;status.textContent='';
  try{
    const name=form.elements.account.value.trim();
    const email=name.includes('@')?name:name+'@friends.invalid';
    const response=await api('/auth/v1/token?grant_type=password',{body:{email,password:form.elements.password.value}});
    if(!response.ok)throw Error('아이디와 비밀번호를 확인해 주세요.');
    const login=await response.json(),token=login.access_token;
    const allowed=await api('/rest/v1/rpc/can_use_friends',{token,body:{}});
    if(!allowed.ok||await allowed.json()!==true)throw Error('dev 이용 권한이 없는 계정입니다.');
    await register();
    await saveSession(login,form.elements.remember.checked);
    location.replace('./app/');
  }catch(error){status.textContent=error.message;}finally{button.disabled=false;}
};
document.querySelector('#logout').onclick=async()=>{
  const login=await clearSession();show(null);
  if(active(login))await api('/auth/v1/logout?scope=local',{token:login.token}).catch(()=>{});
  status.textContent='로그아웃했습니다.';
};
button.disabled=true;
try{
  const login=await currentSession();
  show(login);
  if(active(login)){
    await register();
    const manage=new URLSearchParams(location.search).has('account')
      || document.referrer.startsWith(new URL('./app/',location.href).href);
    if(login.refresh&&!manage)location.replace('./app/');
  }
}catch(error){status.textContent=error.message;}finally{button.disabled=false;}

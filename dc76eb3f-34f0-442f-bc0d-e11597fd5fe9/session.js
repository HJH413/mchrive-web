const dbName='mchrive-friend-access';
async function storedSession(value){
  const db=await new Promise((resolve,reject)=>{
    const req=indexedDB.open(dbName,1);
    req.onupgradeneeded=()=>req.result.createObjectStore('state');
    req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
  });
  try{
    return await new Promise((resolve,reject)=>{
      const tx=db.transaction('state',value===undefined?'readonly':'readwrite');
      const store=tx.objectStore('state');
      const op=value===undefined?store.get('login'):value===null?store.delete('login'):store.put(value,'login');
      tx.oncomplete=()=>resolve(op.result);tx.onabort=()=>reject(tx.error);
    });
  }finally{db.close();}
}

let configuration;
export async function config(){
  if(!configuration){
    const response=await fetch(new URL('../access-config.json',import.meta.url),{cache:'no-store'});
    if(!response.ok)throw Error('dev 연결 설정을 불러오지 못했습니다.');
    const c=await response.json();
    if(!c.url)throw Error('관리자가 dev 서버를 연결한 뒤 로그인할 수 있습니다.');
    configuration=c;
  }
  return configuration;
}
export async function api(path,{token,body,method='POST'}={}){
  const c=await config(),headers={apikey:c.key};
  if(token)headers.Authorization='Bearer '+token;
  if(body)headers['Content-Type']='application/json';
  return fetch(c.url+path,{method,headers,body:body&&JSON.stringify(body),cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer'});
}
export const active=s=>!!s && s.until>Date.now();
const withSessionLock=fn=>navigator.locks.request(dbName,fn);

function sessionFrom(response,remember){
  const {access_token:token,expires_in:seconds,refresh_token:refresh}=response;
  if(!token || !Number.isFinite(seconds) || seconds<=0 || (remember&&!refresh))
    throw Error('로그인 세션을 확인하지 못했습니다.');
  return {token,until:Date.now()+seconds*1000,...(remember?{refresh}:{})};
}

export async function saveSession(response,remember){
  return withSessionLock(()=>storedSession(sessionFrom(response,remember)));
}

export async function clearSession(expectedToken){
  return withSessionLock(async()=>{
    const current=await storedSession();
    if(expectedToken!==undefined && current?.token!==expectedToken)return null;
    await storedSession(null);
    return current;
  });
}

export async function currentSession(){
  const saved=await storedSession();
  const needsRefresh=s=>s?.refresh && s.until<=Date.now()+30000;
  if(!needsRefresh(saved))return active(saved)?saved:null;
  return withSessionLock(async()=>{
    const current=await storedSession();
    if(!needsRefresh(current))return active(current)?current:null;
    const response=await api('/auth/v1/token?grant_type=refresh_token',{body:{refresh_token:current.refresh}});
    if([400,401,403].includes(response.status)){
      await storedSession(null);
      return null;
    }
    if(!response.ok) {
      if(active(current))return current;
      throw Error('로그인 세션을 갱신하지 못했습니다. 잠시 후 다시 시도해 주세요.');
    }
    const updated=sessionFrom(await response.json(),true);
    await storedSession(updated);
    return updated;
  });
}

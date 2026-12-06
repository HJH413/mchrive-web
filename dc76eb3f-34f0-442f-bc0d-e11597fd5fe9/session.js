const dbName='mchrive-friend-access';
export async function session(value){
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

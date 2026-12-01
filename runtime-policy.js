// The window polls after consent. Capture workers only read verified decisions.
const RuntimePolicy=(()=>{
  const url='https://raw.githubusercontent.com/HJH413/Mchrive-Releases/main/runtime-policy.json';
  const grace=3600000,cacheFile='runtime-policy-cache.json';
  let channel;
  let key,payload,confirmed=0,deadline=0,initial,pending,changed=()=>{},timer,nextPoll=0;
  function canonical(value){
    if(Array.isArray(value))return '['+value.map(canonical).join(',')+']';
    if(value && typeof value==='object')return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}';
    return JSON.stringify(value);
  }
  function bytes(encoded){return Uint8Array.from(atob(encoded),c=>c.charCodeAt(0));}
  async function publicKey(){
    const response=await fetch(new URL('./policy-key.pem',location.href),{redirect:'error'});
    if(!response.ok)throw Error('운영 정책 공개 키 읽기 실패');
    const pem=(await response.text()).replace(/-----[^-]+-----|\s/g,'');
    return crypto.subtle.importKey('spki',bytes(pem),'Ed25519',false,['verify']);
  }
  async function verify(envelope){
    const p=envelope?.payload,sig=envelope?.signature;
    if(p?.type!=='mchrive-runtime-policy-v1' || !['normal','screen_stop','all_stop'].includes(p.mode)
      || !Number.isSafeInteger(p.revision) || p.revision<1 || typeof sig!=='string' || !/^[A-Za-z0-9+/]{86}==$/.test(sig))
      throw Error('운영 정책 형식 오류');
    key??=publicKey().catch(e=>{key=null;throw e;});
    if(!await crypto.subtle.verify('Ed25519',await key,bytes(sig),new TextEncoder().encode(canonical(p))))
      throw Error('운영 정책 서명 오류');
    return p;
  }
  let simulation='normal';
  function signedMode(){
    if(payload?.mode==='all_stop')return 'all_stop';
    const age=Date.now()-confirmed;
    if(!confirmed || age<0 || age>=grace || performance.now()>=deadline)return 'unconfirmed';
    return payload.mode;
  }
  function mode(){
    const actual=signedMode();
    if(actual==='all_stop'||simulation==='all_stop')return 'all_stop';
    if(actual==='normal'&&simulation==='screen_stop')return 'screen_stop';
    return actual;
  }
  function simulate(value){
    if(!['localhost','127.0.0.1','[::1]'].includes(location.hostname)||!['normal','screen_stop','all_stop'].includes(value))return;
    simulation=value;changed();
  }
  function allowedRevision(p){
    return !payload || p.revision>payload.revision || (p.revision===payload.revision && canonical(p)===canonical(payload));
  }
  function remember(p,stamp){
    if(!allowedRevision(p) || (p.revision===payload?.revision && stamp<=confirmed))return;
    payload=p;confirmed=stamp;deadline=performance.now()+Math.max(0,grace-(Date.now()-stamp));
  }
  function restrict(p){
    if(allowedRevision(p) && (p.mode==='all_stop' || (p.mode==='screen_stop' && mode()==='normal')))payload=p;
  }
  async function restore(){
    try{
      const dir=await navigator.storage.getDirectory();
      const file=await (await dir.getFileHandle(cacheFile)).getFile();
      if(file.size>32768)return;
      const {envelope,confirmed:stamp}=JSON.parse(await file.text()),p=await verify(envelope);
      if(Number.isFinite(stamp) && stamp>0 && stamp<=Date.now())remember(p,stamp);
      else restrict(p);
    }catch{/* An absent or unreadable cache grants no permissions. */}
  }
  function ready(){
    if(!channel){channel=new BroadcastChannel('mchrive-runtime-policy');channel.onmessage=receive;}
    return initial??=restore();
  }
  async function receive({data}){
    try{
      await ready();
      if(data?.restriction)restrict(await verify(data.restriction));
      else await restore();
      changed();
    }catch{/* Ignore invalid notifications. */}
  };
  async function fetchEnvelope(){
    const response=await fetch(url,{cache:'no-store',redirect:'error',credentials:'omit',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(10000)});
    if(!response.ok)throw Error('운영 정책 조회 실패');
    const reader=response.body.getReader(),buffer=new Uint8Array(16384);
    let length=0;
    for(;;){
      const {done,value}=await reader.read();if(done)break;
      if(length+value.length>buffer.length){await reader.cancel();throw Error('운영 정책 크기 오류');}
      buffer.set(value,length);length+=value.length;
    }
    return JSON.parse(new TextDecoder().decode(buffer.subarray(0,length)));
  }
  async function poll(){
    await Consent.require();
    await ready();
    const envelope=await fetchEnvelope(),p=await verify(envelope);
    await navigator.locks.request('mchrive-runtime-policy-cache',async()=>{
      await restore();
      if(!allowedRevision(p))return;
      restrict(p);changed();
      const stamp=Date.now();
      try{
        const dir=await navigator.storage.getDirectory();
        const handle=await dir.getFileHandle(cacheFile,{create:true});
        const out=await handle.createWritable();
        await out.write(JSON.stringify({envelope,confirmed:stamp}));await out.close();
      }catch(e){channel.postMessage({restriction:envelope});throw e;}
      remember(p,stamp);channel.postMessage(null);
    });
  }
  function tick(){
    changed();
    if(pending || performance.now()<nextPoll)return pending;
    nextPoll=performance.now()+300000;
    pending=poll().catch(()=>{}).finally(()=>{pending=null;changed();});
    return pending;
  }
  async function activate(listener){
    await Consent.require();await ready();
    changed=listener;
    if(!timer){timer=setInterval(tick,1000);tick();}
  }
  function notice(){
    const current=mode();
    if(!['screen_stop','all_stop'].includes(current))return '';
    return ['reason','stoppedAt','expectedResumeAt'].map(k=>typeof payload?.[k]==='string'?payload[k].slice(0,160):'').filter(Boolean).join(' · ');
  }
  function requireScreen(){if(mode()!=='normal')throw Error('운영 정책에 따라 화면 감지가 중단되었습니다.');}
  function requireApi(){if(!['normal','screen_stop'].includes(mode()))throw Error('운영 정책에 따라 API 조회가 중단되었습니다.');}
  return {activate,ready,mode,notice,simulate,requireScreen,requireApi};
})();

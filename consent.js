// Shared by the document and capture workers. The installation marker lives outside
// the decision database so copying monitoring records cannot transfer consent.
const Consent=(()=>{
  const version='web-2026-12-01.2';
  const notice=`메카이브는 메이플스토리 플레이를 기록하는 비공식 웹 도구입니다. 넥슨의 공식 승인을 받지 않았으며, 이용 중 제재 여부를 보장할 수 없습니다. 사용 전 게임 운영정책을 확인해 주세요.

화면 공유와 분석
Chrome에서 직접 선택한 게임 창을 분석해 사냥 상태, 경험치, 룬, 버프와 자산을 확인합니다. 게임 화면과 입력을 조작하지 않으며, 브라우저에서 언제든 공유를 중지할 수 있습니다.

이 브라우저에 저장되는 정보
사냥 일지와 자산 기록은 메카이브 DB에 저장됩니다. 연결한 계정·월드·캐릭터 정보, 등록한 API 키, 마지막 미니맵 위치와 시각, 감지 설정도 이 Chrome 프로필에 보관합니다. 자산 감지를 켜면 창고·인벤토리 판독값과 캐릭터 식별용 닉네임 이미지 및 이름을 함께 저장합니다.

백업 및 복원
사이트 데이터를 삭제하거나 다른 주소·프로필로 옮기기 전에 웹 백업을 내보내 주세요. 메카이브 DB(.sqlite3)나 웹 백업(.mchrive-web)을 불러오면 기록을 복원할 수 있습니다. 웹 백업에는 저장한 API 키가 포함될 수 있고, 데스크톱 백업(.mchrive)을 가져온 경우에는 그 원본도 포함되므로 본인만 보관해 주세요.

외부 조회
계정 목록을 갱신하거나 캐릭터를 조회할 때는 API 키와 조회에 필요한 식별자를 넥슨 Open API로 보냅니다. 펜던트 조회에 별도로 입력한 키는 현재 공유 세션에서 사용합니다. 운영 정책은 GitHub에서 확인하며, 게임 화면과 자산 기록은 외부에 업로드하지 않습니다.

동의 기록
안내문 버전과 확인용 해시, 동의 여부와 시각을 이 브라우저에 저장합니다. 중요한 내용이 바뀌거나 동의 기록을 확인할 수 없으면 다시 동의를 요청합니다.`;
  const message='이용 안내를 확인하고 동의한 뒤 시작해주세요.';
  const digest=async()=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',
    new TextEncoder().encode(notice))),b=>b.toString(16).padStart(2,'0')).join('');
  let connection,hash;
  function database(){
    if(!connection)connection=new Promise((resolve,reject)=>{
      const req=indexedDB.open('mchrive-consent',1);
      req.onupgradeneeded=()=>req.result.createObjectStore('events',{autoIncrement:true}).createIndex('device','device');
      req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
    }).catch(e=>{connection=null;throw e;});
    return connection;
  }
  async function marker(create){
    const root=await navigator.storage.getDirectory();
    let file;
    try{file=await root.getFileHandle('consent-device');}
    catch(e){if(e.name!=='NotFoundError')throw e;}
    if(file){
      const value=await (await file.getFile()).text();
      if(/^[a-f\d-]{36}$/.test(value))return value;
    }
    if(!create)return null;
    const token=crypto.randomUUID();
    file??=await root.getFileHandle('consent-device',{create:true});
    const writer=await file.createWritable();await writer.write(token);await writer.close();return token;
  }
  async function snapshot(){
    hash??=digest();
    const device=await marker(false),sha256=await hash;
    const base={version,sha256,text:notice,accepted:false,acceptedAt:null};
    if(!device)return base;
    const db=await database();
    const row=await new Promise((resolve,reject)=>{
      const q=db.transaction('events').objectStore('events').index('device').openCursor(device,'prev');
      q.onsuccess=()=>resolve(q.result?.value);q.onerror=()=>reject(q.error);
    });
    if(row?.decision==='accepted' && row.version===version && row.sha256===sha256)
      return {...base,accepted:true,acceptedAt:row.at};
    return base;
  }
  async function decide(accept,shownVersion,shownHash){
    return navigator.locks.request('mchrive-consent-decision',async()=>{
      const state=await snapshot();
      if(typeof accept!=='boolean' || shownVersion!==state.version || shownHash!==state.sha256)
        throw Error('안내문이 변경되었습니다. 다시 확인해주세요.');
      if(state.accepted){if(!accept)throw Error('이미 동의한 안내문입니다.');return state;}
      const device=await marker(true),db=await database(),at=new Date().toISOString();
      await new Promise((resolve,reject)=>{
        const tx=db.transaction('events','readwrite');
        tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error??Error('동의 저장 실패'));
        tx.objectStore('events').add({version,sha256:state.sha256,decision:accept?'accepted':'declined',at,device});
      });
      return snapshot();
    });
  }
  async function requireConsent(){if(!(await snapshot()).accepted)throw Error(message);}
  return {snapshot,decide,require:requireConsent};
})();
// Module workers use the same device-bound consent check as classic capture workers.
globalThis.Consent=Consent;

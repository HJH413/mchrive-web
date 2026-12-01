// Shared by the document and capture workers. The installation marker lives outside
// the decision database so copying monitoring records cannot transfer consent.
const Consent=(()=>{
  const version='web-2026-12-01.1';
  const notice=`메카이브는 메이플스토리 플레이를 기록하는 비공식 도구입니다. 사용 전에 게임 운영정책을 확인해 주세요. 넥슨의 공식 승인이나 이용 중 제재 여부를 보장하지 않습니다.

화면 공유와 분석
동의한 뒤 화면 공유를 시작하면 Chrome에서 공유할 게임 창을 직접 선택합니다. 브라우저의 공유 중지 버튼으로 언제든 분석을 멈출 수 있습니다. 사냥 상태, 경험치, 룬, 버프와 자산 숫자를 이 브라우저에서 분석합니다. 게임 화면과 입력을 조작하는 기능은 제공하지 않습니다.

기기에 저장하는 정보
사냥 일지, 자산 기록, 마지막 미니맵 위치와 감지 설정은 이 사이트를 연 Chrome 프로필에 저장됩니다. 사이트 데이터를 삭제하면 기록을 잃을 수 있습니다. 주소나 프로필을 옮길 때는 기존 사이트에서 웹 백업을 내보내 새 사이트에서 복원해 주세요. 백업에는 API 키가 포함될 수 있으므로 다른 사람과 공유하지 마세요. 자산 감지를 켜면 창고·인벤토리 판독값과 캐릭터를 확인하는 데 쓰는 닉네임 이미지, 확인한 이름과 계정 표시 이름을 이 기기에 저장합니다. 브라우저의 사이트 데이터를 삭제하면 기록이 지워질 수 있습니다.

백업 및 복원
복원한 계정 원장, 설정, 음성과 EXE 백업 원본은 이 브라우저에 보관합니다. 내보내는 웹 백업에는 저장한 API 키와 가져온 EXE 원본도 포함되므로 비공개로 보관해주세요.

외부 조회
계정 관리에 등록한 API 키, 계정·월드·캐릭터 목록과 조회 대상, 월드별 자산 기록은 이 브라우저에 저장합니다. 목록 갱신과 캐릭터 조회 시 넥슨 Open API에 키와 조회에 필요한 식별자를 전달합니다. 펜던트에서 따로 입력한 키는 공유 세션 동안 사용합니다. 운영 정책을 확인할 때에는 공식 GitHub 배포처의 정책 파일을 요청합니다. 화면과 자산 기록은 외부에 업로드하지 않습니다.

동의 기록
이 기기에 안내 버전, 안내문 해시, 선택과 UTC 시각을 기록합니다. 수락 후에도 창 공유는 직접 시작합니다. 중요 안내가 바뀌거나 이 기기의 동의 표식이 사라지면 다시 확인합니다.`;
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

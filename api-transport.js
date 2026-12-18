const nexonErrors={
  "OPENAPI00001": "넥슨 서버 오류입니다. 잠시 후 다시 테스트해주세요.",
  "OPENAPI00002": "이 API를 조회할 권한이 없습니다. 키 종류와 애플리케이션 권한을 확인해주세요.",
  "OPENAPI00003": "요청 식별자를 확인하지 못했습니다.",
  "OPENAPI00004": "API 요청 조건을 확인하지 못했습니다.",
  "OPENAPI00005": "유효하지 않은 API 키입니다. 키를 다시 발급하거나 교체해주세요.",
  "OPENAPI00006": "메이플스토리 API 사용 설정을 확인해주세요.",
  "OPENAPI00007": "호출 한도를 초과했습니다. 잠시 후 다시 테스트해주세요.",
  "OPENAPI00009": "넥슨에서 데이터를 준비 중입니다.",
  "OPENAPI00010": "게임 점검 중입니다.",
  "OPENAPI00011": "API 점검 중입니다."
};
const isMaintenance=code=>code==='OPENAPI00010' || code==='OPENAPI00011';
const maintenanceScopes=new Set();
let maintenanceDismissed=false;
function showMaintenance(){
  const box=document.querySelector('#api-maintenance');
  box.hidden=!maintenanceScopes.size || maintenanceDismissed;
  if(!maintenanceScopes.size)maintenanceDismissed=false;
}
function clearMaintenance(scope){
  maintenanceScopes.delete(scope);showMaintenance();
}
async function nexonRead(path,key,signal,scope=path.split('?')[0],exactExperience=false){
  RuntimePolicy.requireApi();
  dispatchEvent(new CustomEvent('mchrive-log',{detail:['api','request_started']}));
  if(!key)throw Error("계정 탭에서 이전 키를 복구하거나 같은 넥슨 계정의 API 키를 입력하세요.");
  const timeout=AbortSignal.timeout(12000);
  const response=await fetch('https://open.api.nexon.com/maplestory/v1/'+path,{
    headers:{'x-nxopen-api-key':key,Accept:'application/json'},credentials:'omit',cache:'no-store',redirect:'error',
    signal:signal?AbortSignal.any([signal,timeout]):timeout
  }).catch(e=>{if(timeout.aborted)throw Object.assign(Error('요청 시간 초과'),{status:-2});throw e;});
  const limit=response.ok?8*1024*1024:4096,reader=response.body?.getReader(),chunks=[];
  let length=0;
  if(reader)for(;;){
    const {done,value}=await reader.read();if(done)break;
    if(length+value.length>limit){await reader.cancel();throw Object.assign(Error('넥슨 응답 크기 초과'),{status:response.status});}
    length+=value.length;chunks.push(value);
  }
  const bytes=new Uint8Array(length);let offset=0;
  for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
  let payload;
  try{payload=JSON.parse(new TextDecoder().decode(bytes),exactExperience?(k,v,c)=>
    k==='character_exp'?(typeof v==='number'&&/^\d+$/.test(c.source)?c.source:null):v:undefined);}catch{}
  if(!response.ok){
    const code=payload?.error?.name;
    if(isMaintenance(code)){maintenanceScopes.add(scope);showMaintenance();}
    throw Object.assign(Error(Object.hasOwn(nexonErrors,code)?nexonErrors[code]:'넥슨 API 조회에 실패했습니다.'),{
      status:response.status,code:Object.hasOwn(nexonErrors,code)?code:null});
  }
  if(!payload || typeof payload!=='object')throw Object.assign(Error('넥슨 응답 형식을 확인해주세요.'),{status:response.status});
  dispatchEvent(new CustomEvent('mchrive-log',{detail:['api','request_completed']}));
  clearMaintenance(scope);return payload;
}

import {googleCalendarEnabled} from './calendar-feature.js';
const scope={drive:'https://www.googleapis.com/auth/drive.appdata',calendar:'https://www.googleapis.com/auth/calendar.events.owned'};
const sessions=new Map();
let library;
export const driveSession=()=>connected('drive')?sessions.get('drive').id:null;
export function connected(kind){return sessions.get(kind)?.until>Date.now();}
export function disconnectCalendar(){sessions.delete('calendar');}
export async function connectCalendar(){await authorize('calendar');}
async function authorize(kind,interactive=true){
  if(kind==='calendar'&&!googleCalendarEnabled)throw Error('Google 캘린더 연결이 비활성화되어 있습니다.');
  const cached=sessions.get(kind);
  if(cached?.until>Date.now())return cached.token;
  if(!interactive)throw Error('Google 연결이 만료됐어요. 다시 연결하세요.');
  const clientId=document.querySelector('meta[name="google-client-id"]')?.content;
  if(!clientId)throw Error('Google 연결 설정이 아직 준비되지 않았어요.');
  if(!globalThis.google?.accounts?.oauth2){
    library??=new Promise((resolve,reject)=>{
      const script=document.createElement('script');script.src='https://accounts.google.com/gsi/client';
      script.onload=resolve;script.onerror=()=>{library=null;script.remove();reject(Error('Google 로그인을 불러오지 못했어요.'));};
      document.head.append(script);
    });
    await library;
  }
  return new Promise((resolve,reject)=>{
    const fail=()=>reject(Error('Google 연결을 완료하지 못했어요. 계정과 권한을 확인해주세요.'));
    google.accounts.oauth2.initTokenClient({client_id:clientId,scope:scope[kind],include_granted_scopes:false,error_callback:fail,callback:r=>{
      if(!r.access_token||!google.accounts.oauth2.hasGrantedAllScopes(r,scope[kind]))return fail();
      sessions.set(kind,{id:crypto.randomUUID(),token:r.access_token,until:Date.now()+(Number(r.expires_in)-60)*1000});resolve(r.access_token);
    }}).requestAccessToken();
  });
}
async function request(kind,url,options={},interactive=true){
  const token=await authorize(kind,interactive);
  const response=await fetch(url,{...options,credentials:'omit',headers:{...options.headers,Authorization:'Bearer '+token}});
  if(response.status===401&&sessions.get(kind)?.token===token)sessions.delete(kind);
  if(!response.ok)throw Object.assign(Error('Google 요청을 완료하지 못했어요 ('+response.status+'). 다시 시도해주세요.'),{status:response.status});
  return response;
}
export function disconnectDrive(){sessions.delete('drive');}
export async function listDrive(interactive=true){
  const files=[];
  const params=new URLSearchParams({spaces:'appDataFolder',q:"trashed = false and appProperties has { key='format' and value='mchrive-web' }",fields:'nextPageToken,files(id,name,createdTime,appProperties)',orderBy:'createdTime desc',pageSize:'100'});
  do{
    const page=await (await request('drive','https://www.googleapis.com/drive/v3/files?'+params,{},interactive)).json();
    files.push(...page.files);
    if(!page.nextPageToken)break;
    params.set('pageToken',page.nextPageToken);
  }while(true);
  return files;
}
export async function uploadDrive(blob,count,automatic=false){
  const name='Mchrive-'+new Date().toISOString().replaceAll(':','-')+'.mchrive-web';
  const boundary=crypto.randomUUID();
  const metadata={name,parents:['appDataFolder'],appProperties:{format:'mchrive-web',characters:String(count),mode:automatic?'auto':'manual'}};
  const body=new Blob(['--'+boundary+'\r\nContent-Type: application/json\r\n\r\n'+JSON.stringify(metadata)+'\r\n--'+boundary+'\r\nContent-Type: application/octet-stream\r\n\r\n',blob,'\r\n--'+boundary+'--']);
  await request('drive','https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart',{method:'POST',headers:{'Content-Type':'multipart/related; boundary='+boundary},body,signal:AbortSignal.timeout(120000)},!automatic);
}
export async function downloadDrive(file){
  const response=await request('drive','https://www.googleapis.com/drive/v3/files/'+encodeURIComponent(file.id)+'?alt=media');
  return new File([await response.blob()],file.name);
}
const calendar='https://www.googleapis.com/calendar/v3/calendars/primary/events';
function calendarFields({day,time,boss}){
  const start=day+'T'+time+':00+09:00';
  return {summary:boss+' · 메카이브',start:{dateTime:start,timeZone:'Asia/Seoul'},end:{dateTime:new Date(Date.parse(start)+3600000).toISOString(),timeZone:'Asia/Seoul'}};
}
function calendarRequest(suffix,method,data,headers={}){
  return request('calendar',calendar+suffix,{method,headers:{'Content-Type':'application/json',...headers},
    body:JSON.stringify(data),signal:AbortSignal.timeout(15000)},false);
}
export async function registerCalendar(event,existing){
  await connectCalendar();
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode('mchrive/'+event.id+'/'+event.day));
  const remote=existing?.remote??Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
  const marker=existing?.marker??crypto.randomUUID();
  const fields={...calendarFields(event),extendedProperties:{private:{mchrive:marker}}};
  try{await calendarRequest('','POST',{...fields,id:remote});}catch(e){
    if(e.status!==409)throw e;
    await calendarRequest('/'+remote,'PATCH',fields);
  }
  return {...event,remote,marker};
}
export async function syncOccurrence(link){
  const path='/'+link.remote;
  try{
    const event=await (await calendarRequest(path,'GET')).json();
    if(link.deleted&&event.status==='cancelled')return;
    if(!link.marker||event.extendedProperties?.private?.mchrive!==link.marker)throw Error('일정을 등록한 Google 계정을 확인하세요.');
    await calendarRequest(path,link.deleted?'DELETE':'PATCH',link.deleted?undefined:calendarFields(link),{'If-Match':event.etag});
  }catch(e){
    if(!link.deleted||e.status!==410)throw e;
  }
}

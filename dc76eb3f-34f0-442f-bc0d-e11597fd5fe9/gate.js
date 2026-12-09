import {currentSession,clearSession,api} from './session.js?v=3.1.10';
const root=new URL('./app/',self.registration.scope);
const entry=new URL('./',self.registration.scope);
self.addEventListener('install',e=>e.waitUntil(self.skipWaiting()));
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
const types={html:'text/html; charset=utf-8',js:'text/javascript',mjs:'text/javascript',css:'text/css',wasm:'application/wasm',json:'application/json',png:'image/png',svg:'image/svg+xml',webp:'image/webp',wav:'audio/wav',ttf:'font/ttf',woff2:'font/woff2'};
async function privateFile(request,url){
  const login=await currentSession();
  const denied=async()=>{
    if(request.mode!=='navigate')return new Response(null,{status:403});
    if(login)await clearSession(login.token);
    return Response.redirect(entry.href);
  };
  if(!login)return denied();
  const prefix='/storage/v1/object/authenticated/friends/';
  const relative=url.pathname.slice(root.pathname.length);
  const match=/^([a-f0-9]{64})\/(.*)$/.exec(relative);
  const appNavigation=request.mode==='navigate' && match && (!match[2] || match[2]==='index.html');
  if(!relative || appNavigation){
    const current=await api(prefix+'current.json',{method:'GET',token:login.token});
    if(current.status===401||current.status===403)return denied();
    if(!current.ok)return new Response(null,{status:current.status});
    const {release}=await current.json();
    if(!/^[a-f0-9]{64}$/.test(release))return new Response(null,{status:503});
    if(!match || match[1]!==release)return Response.redirect(new URL(release+'/'+(match?.[2]??'')+url.search,root).href);
  }
  if(!match)return new Response(null,{status:404});
  const file=match[2]||'index.html';
  const source=await api(prefix+'releases/'+match[1]+'/'+file,{method:'GET',token:login.token});
  if(!source.ok){
    if(source.status===401||source.status===403)return denied();
    return new Response(null,{status:source.status});
  }
  const type=types[file.split('.').pop()]||'application/octet-stream';
  return new Response(source.body,{headers:{'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
}
self.addEventListener('fetch',event=>{
  const url=new URL(event.request.url);
  if(url.origin===root.origin&&url.pathname.startsWith(root.pathname)&&event.request.method==='GET'){
    event.respondWith(privateFile(event.request,url).catch(()=>new Response('dev 파일을 불러올 수 없습니다.',{status:503})));
  }
});

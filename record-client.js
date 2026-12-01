let worker,sequence=0;
const requests=new Map();
export function recordCall(profile,op,args){
  if(!worker){
    worker=new Worker(new URL('./record-worker.js',import.meta.url),{type:'module'});
    worker.onmessage=({data})=>{
      const request=requests.get(data.id);if(!request)return;
      requests.delete(data.id);data.error?request.reject(Error(data.error)):request.resolve(data.result);
    };
    worker.onerror=()=>{
      worker.terminate();worker=null;
      for(const request of requests.values())request.reject(Error('SQLite 저장 작업자를 실행하지 못했습니다.'));
      requests.clear();
    };
  }
  const id=++sequence;
  return new Promise((resolve,reject)=>{requests.set(id,{resolve,reject});worker.postMessage({id,profile,op,args});});
}

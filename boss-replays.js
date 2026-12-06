export const replayDatabase=()=> 'mchrive-boss-replays:'+(localStorage.getItem('mchrive-profile-id')??'')
export const replayLimits=[10,20,30]
export function replayLimit(){
  const n=Number(localStorage.getItem(replayDatabase()+':limit'))
  return replayLimits.includes(n)?n:n>30?30:10
}
async function transaction(mode,action,database=replayDatabase()){
  const db=await new Promise((resolve,reject)=>{
    const open=indexedDB.open(database,1)
    open.onupgradeneeded=()=>open.result.createObjectStore('fights',{keyPath:'at'})
    open.onsuccess=()=>resolve(open.result)
    open.onerror=()=>reject(open.error)
  })
  try{return await new Promise((resolve,reject)=>{
    const tx=db.transaction('fights',mode)
    const result=action(tx.objectStore('fights'))
    tx.oncomplete=()=>resolve(result?.result)
    tx.onabort=()=>reject(tx.error)
  })}finally{db.close()}
}
function prune(store){
  let count=0
  const cursor=store.openCursor(null,'prev')
  cursor.onsuccess=()=>{
    const c=cursor.result
    if(!c)return
    if(!c.value.pinned && ++count>replayLimit())c.delete()
    c.continue()
  }
}
export function saveFight(fight,database=replayDatabase()){
  return transaction('readwrite',store=>{store.put(fight);prune(store)},database)
}
export function attachEndClip(at,clip,database){
  return transaction('readwrite',store=>{
    const request=store.get(at)
    request.onsuccess=()=>{if(request.result)store.put({...request.result,clip})}
  },database)
}
export function pinFight(at,pinned){
  return transaction('readwrite',store=>{
    const q=store.get(at)
    q.onsuccess=()=>{if(q.result){store.put({...q.result,pinned});prune(store)}}
  })
}
export function changeReplayLimit(n){
  if(!replayLimits.includes(n))throw Error('지원하지 않는 보관 개수')
  localStorage.setItem(replayDatabase()+':limit',String(n))
  return transaction('readwrite',prune)
}
export const listFights=()=>transaction('readonly',store=>store.getAll())

export const deleteFight=at=>transaction('readwrite',store=>store.delete(at))

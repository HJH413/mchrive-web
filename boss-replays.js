export const replayDatabase=(id=localStorage.getItem('mchrive-profile-id')??'')=> 'mchrive-boss-replays:'+id
const changes=new BroadcastChannel('mchrive-boss-replay-changes')
export function subscribeReplayChanges(refresh){
  const onChange=event=>{if(event.data===replayDatabase())refresh()}
  changes.addEventListener('message',onChange)
  return ()=>changes.removeEventListener('message',onChange)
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
    tx.oncomplete=()=>{
      if(mode==='readwrite'&&database===replayDatabase())changes.postMessage(database)
      resolve(result?.result)
    }
    tx.onabort=()=>reject(tx.error)
  })}finally{db.close()}
}
export function saveFight(fight,database=replayDatabase()){
  return transaction('readwrite',store=>store.put(fight),database)
}
export function confirmFightExit(at,database){
  return transaction('readwrite',store=>{
    const request=store.get(at)
    request.onsuccess=()=>{if(request.result)store.put({...request.result,exitConfirmed:true})}
  },database)
}
export function attachEndClip(at,clip,database){
  return transaction('readwrite',store=>{
    const request=store.get(at)
    request.onsuccess=()=>{if(request.result&&!request.result.videosDeleted)store.put({...request.result,clip})}
  },database)
}
export function listFightTimes(){
  return transaction('readonly',store=>store.getAllKeys())
}
export function listFights(start,endExclusive){
  const range=IDBKeyRange.bound(start,endExclusive,false,true)
  return transaction('readonly',store=>store.getAll(range))
}

export function deleteFightVideos(at){
  return transaction('readwrite',store=>{
    const request=store.get(at)
    request.onsuccess=()=>{
      const fight=request.result
      if(!fight)return
      delete fight.clip
      for(const death of fight.deaths??[])delete death.clip
      fight.videosDeleted=true
      store.put(fight)
    }
  })
}

export const deleteFight=at=>transaction('readwrite',store=>store.delete(at))

export async function replayVideoUsage(){
  const totals={bytes:0,clips:0}
  await transaction('readonly',store=>{
    const request=store.openCursor()
    request.onsuccess=()=>{
      const cursor=request.result
      if(!cursor)return
      const fight=cursor.value
      const count=clip=>{
        if(clip instanceof Blob){totals.bytes+=clip.size;totals.clips++}
      }
      count(fight.clip)
      for(const death of fight.deaths??[])count(death.clip)
      cursor.continue()
    }
  })
  return totals
}

export const backupFights=()=>transaction('readonly',store=>store.getAll())
export function stageFights(profile,fights){
  return transaction('readwrite',store=>{
    for(const fight of fights)store.add(fight)
  },replayDatabase(profile))
}

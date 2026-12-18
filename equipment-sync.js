const hour=60*60*1000;

// Automatic reads are queued in roster order. Manual refreshes can skip the queue.
// Recheck the stored timestamp inside the cross-tab lock before making a request.
export function equipmentSync({saved,update,lock}){
  const pending=new Map(),timers=new Map(),warnings=new Map(),listeners=new Map();
  let roster=new Set(),queue=Promise.resolve();
  function schedule(target,at){
    clearTimeout(timers.get(target));
    if(!roster.has(target))return;
    const delay=Math.max(0,Math.min(hour,at+hour-Date.now()));
    timers.set(target,setTimeout(()=>run(target,false),delay));
  }
  async function sync(target,force){
    let book=null;
    try{
      book=await saved(target);
      if(!roster.has(target))return {book:null};
      const age=Date.now()-book?.checkedAt;
      if(force||!(age>=0&&age<hour)){
        await update(target);
        book=await saved(target);
      }
      warnings.delete(target);
      return {book};
    }catch(error){
      const warning=error.message||'장비를 갱신하지 못했습니다.';
      if(roster.has(target))warnings.set(target,warning);
      return {book,warning};
    }
  }
  function run(target,force){
    if(pending.has(target))return pending.get(target);
    clearTimeout(timers.get(target));
    const start=()=>lock(target,()=>sync(target,force));
    const job=(force?start():queue.then(start))
      .catch(()=>({book:null,warning:'장비 조회에 실패했습니다.'}))
      .then(result=>{
        pending.delete(target);
        schedule(target,result.warning?Date.now():result.book?.checkedAt||Date.now());
        for(const fn of listeners.get(target)??[])fn(result);
        return result;
      });
    pending.set(target,job);
    if(!force)queue=job;
    return job;
  }
  return {
    setTargets(targets){
      const previous=roster;
      roster=new Set(targets);
      for(const t of previous)if(!roster.has(t)){
        clearTimeout(timers.get(t));
        timers.delete(t);
        warnings.delete(t);
      }
      for(const t of roster)if(!previous.has(t))run(t,false);
    },
    async read(target,force){
      if(force)return run(target,true);
      if(pending.has(target))return pending.get(target);
      return {book:await saved(target),warning:warnings.get(target)};
    },
    subscribe(target,fn){
      const set=listeners.get(target)??new Set();
      listeners.set(target,set);
      set.add(fn);
      return ()=>{
        set.delete(fn);
        if(!set.size)listeners.delete(target);
      };
    }
  };
}

// Keep each rolling segment independently playable, including its WebM header.
export function rollingClip(){
  let segments=[]
  function finish(segment){
    clearTimeout(segment.timeout)
    if(segment.recorder.state!=='inactive')segment.recorder.stop()
  }
  return {
    sample(stream){
      if(!stream?.active || typeof MediaRecorder==='undefined')return
      const now=performance.now()
      if(segments.length && now-segments.at(-1).at<2500)return
      try{
        const track=stream.getVideoTracks()[0]
        if(!track)return
        const {width=1920,height=1080,frameRate=30}=track.getSettings()
        const bitrate=Math.round(Math.min(24000000,Math.max(6000000,width*height*frameRate*.2)))
        const recorder=new MediaRecorder(new MediaStream([track]),{videoBitsPerSecond:bitrate})
        const chunks=[]
        recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data)}
        const result=new Promise(resolve=>{
          recorder.onstop=()=>resolve(chunks.length?new Blob(chunks,{type:recorder.mimeType}):null)
          recorder.onerror=()=>resolve(null)
        })
        recorder.start()
        const segment={at:now,recorder,result}
        segment.timeout=setTimeout(()=>finish(segment),8500)
        segments.push(segment)
        if(segments.length>3)finish(segments.shift())
      }catch{/* A measurement can still be saved without video support. */}
    },
    highlight(afterMs=0){
      const now=performance.now();
      const usable=segments.filter(s=>s.recorder.state==='recording' && now-s.at<=8500);
      const segment=usable.sort((a,b)=>Math.abs(now-a.at-5000)-Math.abs(now-b.at-5000))[0];
      if(!segment)return Promise.resolve(null);
      segments=segments.filter(s=>s!==segment);
      clearTimeout(segment.timeout);
      if(afterMs)segment.timeout=setTimeout(()=>finish(segment),afterMs);
      else finish(segment);
      return segment.result;
    },
    clear(){
      segments.forEach(finish);
      segments=[];
    }
  }
}

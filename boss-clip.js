import {readBrowserSettings} from './browser-preferences.js'
import {recordingBitrate} from './recording-format.js'
// Pass original frames to the recorder at a lower cadence, independently of detection.
function replayStream(source){
  const input=source.clone()
  let output,abort
  try{
    const frames=new MediaStreamTrackProcessor({track:input}).readable
    output=new MediaStreamTrackGenerator({kind:'video'})
    const settings=readBrowserSettings().recording
    const interval=1000000/settings.fps
    let canvas,ctx
    let next=null
    const limitFrameRate=new TransformStream({
      transform(frame,controller){
        const time=frame.timestamp
        if(next!==null && time<next-1500){frame.close();return}
        next=next===null||time>=next+interval?time+interval:next+interval
        if(!settings.height || frame.displayHeight<=settings.height){controller.enqueue(frame);return}
        try{
          const width=Math.max(2,2*Math.round(frame.displayWidth*settings.height/frame.displayHeight/2))
          if(!canvas || canvas.width!==width){
            canvas=new OffscreenCanvas(width,settings.height)
            ctx=canvas.getContext('2d',{alpha:false})
            ctx.imageSmoothingQuality='high'
          }
          ctx.drawImage(frame,0,0,width,settings.height)
          controller.enqueue(new VideoFrame(canvas,{timestamp:time}))
        }finally{frame.close()}
      }
    })
    abort=new AbortController()
    frames.pipeThrough(limitFrameRate).pipeTo(output.writable,{signal:abort.signal}).catch(()=>{}).finally(()=>input.stop())
    return {bitrate:recordingBitrate(settings),source,stream:new MediaStream([output]),users:0,close(){abort.abort();input.stop();output.stop()}}
  }catch(error){input.stop();output?.stop();throw error}
}

// Keep each rolling segment independently playable, including its WebM header.
export function rollingClip(){
  let segments=[],recording
  function release(branch){
    if(--branch.users===0){
      branch.close()
      if(recording===branch)recording=null
    }
  }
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
        const mimeType=['video/webm;codecs=vp9','video/webm;codecs=vp8','video/webm'].find(type=>MediaRecorder.isTypeSupported(type))
        if(!mimeType)return
        if(recording?.source!==track)recording=replayStream(track)
        const branch=recording
        branch.users++
        let recorder
        try{
          recorder=new MediaRecorder(branch.stream,{mimeType,videoBitsPerSecond:branch.bitrate})
          recorder.start()
        }catch(error){release(branch);throw error}
        const chunks=[]
        recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data)}
        const result=new Promise(resolve=>{
          recorder.onstop=()=>{release(branch);resolve(chunks.length?new Blob(chunks,{type:recorder.mimeType}):null)}
          recorder.onerror=()=>resolve(null)
        })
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
      segments=[];recording=null;
    }
  }
}

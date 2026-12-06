export const defaultRecording={height:0,fps:15,quality:'standard',end:true,death:true}
export function recordingSettings(value){
  return {
    end:value?.end!==false,death:value?.death!==false,
    height:[0,1080,720].includes(value?.height)?value.height:defaultRecording.height,
    fps:[10,15,30].includes(value?.fps)?value.fps:defaultRecording.fps,
    quality:['compact','standard','sharp'].includes(value?.quality)?value.quality:defaultRecording.quality
  }
}
// Explicit encoder targets for each preset, also used by the size estimator.
export function recordingBitrate({height,fps,quality}){
  const base=height===720?650000:height===1080?900000:950000
  const factor=quality==='sharp'?2:quality==='compact'?.7:1
  return Math.round(base*(fps/15)*factor)
}

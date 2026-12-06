// HUD samples arrive less often than video frames.
export function captureModeEvidence(){
  let portrait, hits, since, place;
  function reset(){
    portrait=null; hits=0; since=null; place=null;
  }
  reset();
  return {
    reset,
    enter(reading){
      if(!reading)return false;
      const name=reading.name;
      hits=name && name===portrait?hits+1:name?1:0;
      portrait=name;
      return hits>=2;
    },
    leave({bossReading:r,location,sampleTime},ended){
      if(!r)return false;
      if(r.name||r.black||r.death||r.stats?.state==='running'||!(location===2||location===3)){
        reset();
        return false;
      }
      if(place!==location)reset();
      place=location;
      since??=sampleTime;
      return sampleTime-since>=6 && (location===3||ended);
    }
  };
}

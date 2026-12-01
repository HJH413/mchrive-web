importScripts('consent.js','vision.js','asset-reader.js','asset-identity.js','character-hud.js');

// Compare only stored nickname crops. This worker never opens a capture device or profile.
let initialized;
self.onmessage=async({data})=>{
  if(data.references){
    initialized=(async()=>{
      await Consent.require();
      const wasm=await loadVision(),cv=await self.cv;
      const refs=await Promise.all(data.references.map(async c=>({id:c.id,visuals:[...c.visuals,
        ...(await Promise.all(c.images.map(image=>journalVisual(wasm,image)))).filter(Boolean)]})));
      return {wasm,cv,refs};
    })();
    initialized.catch(()=>{});return;
  }
  const results=[];
  try{
    const {wasm,cv,refs}=await initialized;
    for(const image of data.images){
      const visual=await journalVisual(wasm,image);
      const scores=refs.map(c=>({id:c.id,score:Math.max(0,...c.visuals.map(v=>assetSimilarity(wasm,cv,visual,v)))}));
      scores.sort((a,b)=>b.score-a.score);
      const top=scores[0];
      results.push([image,top?.score>=.93 && top.score-(scores[1]?.score??0)>=.035?top.id:null]);
    }
  }finally{self.postMessage(results);}
};

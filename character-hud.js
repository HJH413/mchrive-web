// Keep antialiased letter strokes from resized UIs while removing the HUD backdrop.
function hudContrast(cv,patch){
  const width=Math.round(patch.w*24/patch.h);
  if(width<8 || width>576 || patch.h<5)return null;
  const src=cv.matFromArray(patch.h,patch.w,cv.CV_8UC3,patch.bytes);
  const gray=new cv.Mat(),background=new cv.Mat(),strokes=new cv.Mat();
  try{
    cv.cvtColor(src,gray,cv.COLOR_BGR2GRAY);
    cv.GaussianBlur(gray,background,new cv.Size(31,31),5);
    cv.subtract(gray,background,strokes);
    cv.resize(strokes,gray,new cv.Size(width,24),0,0,cv.INTER_LINEAR);
    return btoa(String.fromCharCode(...gray.data));
  }finally{src.delete();gray.delete();background.delete();strokes.delete();}
}
async function journalVisuals(wasm,image,cv){
    if(typeof image!=='string' || !image.startsWith('data:image/png;base64,') || image.length>200000)return null;
    let bitmap;
    try{
      const bytes=Uint8Array.from(atob(image.slice(22)),c=>c.charCodeAt(0));
      bitmap=await createImageBitmap(new Blob([bytes],{type:'image/png'}));
      const w=bitmap.width,h=bitmap.height;if(w>500 || h>160)return null;
      const ctx=new OffscreenCanvas(w,h).getContext('2d');ctx.drawImage(bitmap,0,0);
      const rgba=ctx.getImageData(0,0,w,h).data,bgr=new Uint8Array(w*h*3);
      for(let i=0;i<w*h;i++){bgr[3*i]=rgba[4*i+2];bgr[3*i+1]=rgba[4*i+1];bgr[3*i+2]=rgba[4*i];}
      const patch={bytes:bgr,w,h,c:3};
      return {...assetVisuals(wasm,patch),contrast:cv?hudContrast(cv,patch):null};
    }catch{return null;}finally{bitmap?.close();}
  }

async function journalVisual(wasm,image){return (await journalVisuals(wasm,image))?.visual??'';}
// Monitoring, hunting records and asset readings use one registered character list.
class CharacterHud{
  constructor(wasm,db,cv){
    this.reader=new AssetReader(wasm);this.identities=new AssetIdentities(db,wasm,cv);
    this.roster=[];this.invalidate();
  }
  resetVisit(){
    this.automatic=null;this.last=null;this.anchor=null;this.manual=null;
  }
  invalidate(){
    this.resetVisit();
    const local=this.identities.load().characters;
    const rows=this.roster.map(c=>({...c,keys:[...c.keys],visuals:[...c.visuals],aliases:[...c.aliases]}));
    const registeredKeys=new Set(rows.flatMap(c=>c.keys));
    for(const c of local){
      const matches=rows.filter(r=>(r.ledger===c.account || r.account===c.account) && r.name===c.name);
      if(matches.length===1){
        const row=matches[0];
        for(const field of ['keys','visuals','aliases'])row[field].push(...(c[field]??[]).filter(v=>field!=='keys'||!registeredKeys.has(v)));
      }else if(!matches.length){
        rows.push({...c,keys:(c.keys??[]).filter(key=>!registeredKeys.has(key)),id:'local/'+JSON.stringify([c.account,c.name])});
      }
    }
    this.identities.candidates=rows;
  }
  async setRoster(rows){
    this.roster=await Promise.all(rows.map(async c=>{
      const masks=(await Promise.all(c.images.map(s=>journalVisuals(this.reader.wasm,s,this.identities.cv)))).filter(Boolean);
      return {...c,visuals:masks.map(m=>m.visual),inks:masks.map(m=>m.ink),contrasts:masks.map(m=>m.contrast).filter(Boolean)};
    }));
    this.invalidate();
  }
  async read(ptr,w,h,asset=false,choice=null,{inMap=false,scale=1}={}){
    // Keep the original evidence together. Never learn an obscured name or
    // a later frame's mask as an alias of the character we already know.
    // Asset writes require a fresh look at the HUD even on the same map.
    if(inMap && this.automatic && !asset)return this.automatic;
    const observation=await this.recognize(ptr,w,h,asset,choice,scale);
    if(inMap && !this.automatic && observation?.result.identity && this.last.found)
      this.automatic=observation;
    return observation;
  }
  async recognize(ptr,w,h,asset,choice,scale){
    const hud=this.reader.nickname.read(ptr,w,h);
    if(!hud)return null;
    const key=await nicknameKey(hud.mask);
    const retry=asset && this.last?.textRead && !this.last.found && performance.now()>=this.last.retryAt;
    if(key!==this.last?.key || retry){
      const patch=nicknamePatch(this.reader.wasm,ptr,w,hud.region);
      const evidence={key,...assetVisuals(this.reader.wasm,patch)};
      if(this.identities.candidates.some(c=>c.contrasts?.length))evidence.contrast=hudContrast(this.identities.cv,patch);
      const found=this.identities.matchHud(evidence);
      // Older registrations can contain just a HUD key. Use its exact match as
      // a session reference when video compression changes that key mid-visit.
      if(found?.keys.includes(key) && !found.visuals.length){
        found.visuals=[evidence.visual];
        found.inks=[evidence.ink];
        found.contrasts=[hudContrast(this.identities.cv,patch)].filter(Boolean);
      }
      this.last={key,patch,evidence,found};
    }
    const sample=this.last;
    if(!sample.found && !sample.textRead && (asset || this.identities.candidates.length)){
      sample.evidence.raw=await this.reader.ocr(sample.patch,true).catch(()=>'');
      const mem=new AssetMemory(this.reader.wasm);
      try{
        const raw=sample.evidence.raw;
        sample.evidence.name=this.reader.wasm.asset_nickname(mem.text(raw),false)?raw:null;
      }finally{mem.close();}
      sample.found=this.identities.matchHud(sample.evidence);
      const candidates=this.identities.candidates;
      const matches=name=>candidates.filter(c=>c.name===name||c.aliases?.includes(name));
      // Bright effects behind the HUD can join adjacent strokes. Respect ambiguous matches.
      if(!sample.found && sample.evidence.raw!=='모두에게' && candidates.length &&
          !matches(sample.evidence.raw).length && !candidates.some(c=>c.keys.includes(key))){
        const retryName=await this.reader.ocr(sample.patch,true,scale>1?135:165).catch(()=>'');
        const rows=retryName && retryName!=='모두에게' && matches(retryName);
        if(rows && rows.length===1){
          sample.evidence.raw=sample.evidence.name=retryName;
          sample.found=rows[0];
        }
      }
      sample.textRead=true;
      sample.retryAt=performance.now()+2000;
    }
    if(!sample.evidence.image && (asset || !sample.found)){
      const blob=await assetCanvas(sample.patch).convertToBlob();
      sample.evidence.image=btoa(String.fromCharCode(...new Uint8Array(await blob.arrayBuffer())));
    }
    let c=sample.found;
    // Anchor the selection to the original lettering, never to a chain of adjacent frames.
    if(c || sample.evidence.raw==='모두에게')this.anchor=null;
    else if(this.anchor?.key!==key){
      const previous=this.anchor;
      const current=sample.evidence;
      const score=(field)=>this.identities.similar(previous[field],current[field]);
      if(!previous || !(score('visual')>=.985 || (score('ink')>=.98 && score('visual')>=.92))){
        this.anchor={key,visual:current.visual,ink:current.ink};
      }
    }
    let applied=false;
    if(c && this.manual?.id!==c.id)this.manual=null;
    if(!c && sample.evidence.raw!=='모두에게'){
      const selected=this.manual;
      if(selected && selected.anchor===this.anchor)
        c=this.identities.candidates.find(row=>row.id===selected.id);
      if(!c)this.manual=null;
      if(!c && choice?.key===this.anchor.key){
        const matches=this.identities.candidates.filter(row=>row.id===choice.id && row.selectable!==false);
        if(matches.length===1){
          c=matches[0];this.manual={id:c.id,anchor:this.anchor};applied=true;
        }
      }
    }
    const result=c?{key,identity:{id:c.id,name:c.name},pendantTarget:c.pendantTarget??null,pendantReason:c.pendantReason}:
      {key,choiceKey:this.anchor?.key,image:'data:image/png;base64,'+sample.evidence.image};
    const evidence=c && !sample.found?{...sample.evidence,manualCharacterId:c.id}:sample.evidence;
    return {result,evidence,applied};
  }
}

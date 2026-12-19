// Rust calls this before releasing each borrowed crop. Only the small OCR inputs escape the call.
let assetCrops;
function assetPatch(wasm,index,raster){
  const [ptr,stride,w,h,c]=new Int32Array(wasm.memory.buffer,raster,5);
  assetCrops.set(index,copyPatch(wasm,ptr,stride,w,h,c));
}
function copyPatch(wasm,ptr,stride,w,h,c){
  const bytes=new Uint8Array(w*h*c),source=new Uint8Array(wasm.memory.buffer);
  for(let y=0;y<h;y++)bytes.set(source.subarray(ptr+y*stride,ptr+y*stride+w*c),y*w*c);
  return {bytes,w,h,c};
}
function nicknamePatch(wasm,ptr,stride,[x,y,w,h]){
  return copyPatch(wasm,ptr+(y*stride+x)*3,stride*3,w,h,3);
}
class AssetMemory{
  constructor(wasm){this.wasm=wasm;this.blocks=[];}
  alloc(size){const ptr=this.wasm.browser_alloc(size);this.blocks.push([ptr,size]);return ptr;}
  bytes(data){const p=this.alloc(data.length);new Uint8Array(this.wasm.memory.buffer,p,data.length).set(data);return p;}
  ints(data){const p=this.alloc(data.length*4);new Int32Array(this.wasm.memory.buffer,p,data.length).set(data);return p;}
  text(s){const bytes=new TextEncoder().encode(s);return this.ints([this.bytes(bytes),bytes.length]);}
  image(p){return this.ints([this.bytes(p.bytes),p.w,p.h,p.w*p.c,p.c]);}
  close(){for(const [p,n] of this.blocks)this.wasm.browser_free(p,n);}
}
function assetCanvas(p){
  const canvas=new OffscreenCanvas(p.w,p.h),ctx=canvas.getContext('2d'),rgba=ctx.createImageData(p.w,p.h);
  for(let i=0;i<p.w*p.h;i++){
    rgba.data.set([p.bytes[i*p.c+(p.c===3?2:0)],p.bytes[i*p.c+(p.c===3?1:0)],p.bytes[i*p.c],255],4*i);
  }
  ctx.putImageData(rgba,0,0);return canvas;
}
function assetVisuals(wasm,patch){
  const mem=new AssetMemory(wasm),previous=assetCrops;
  assetCrops=new Map();
  try{
    const encode=p=>{
      assetCrops.delete(7);
      wasm.browser_asset_mask(mem.image(p));
      const mask=assetCrops.get(7);
      return mask?btoa(String.fromCharCode(...mask.bytes)):'';
    };
    const binary=new Uint8Array(patch.bytes.length);
    for(let i=0;i<binary.length;i+=3){
      const v=29*patch.bytes[i]+150*patch.bytes[i+1]+77*patch.bytes[i+2]>=160*256?255:0;
      binary[i]=binary[i+1]=binary[i+2]=v;
    }
    return {visual:encode(patch),ink:encode({...patch,bytes:binary})};
  }finally{mem.close();assetCrops=previous;}
}
// Align overlapping eight-column pages within a single storage visit.
class StorageCoverage {
  constructor(){this.slots=new Map();this.amounts=new Map();}
  observe(crops,used,visible,context,amounts){
    if(used===null || used<visible || !context){this.slots.clear();return null;}
    if(used===visible){this.slots.clear();return [...amounts.values()].reduce((sum,n)=>sum===null||n===null?null:sum+n,0);}
    const page=Array.from({length:64},(_,i)=>crops.get(400+i)?.bytes);
    if(this.context!==context || this.used!==used){this.slots.clear();this.used=used;this.context=context;}

    const offsets=new Set();
    for(const pos of this.slots.keys()){
      if(pos%8)continue;
      for(let row=0;row<8;row++){
        const start=pos-row*8;
        offsets.add(start);
      }
    }
    const matches=[];
    for(const start of offsets){
      let score=0,conflict=false;
      const distinct=new Set();
      for(let i=0;i<64&&!conflict;i++){
        if(!this.slots.has(start+i))continue;
        const a=this.slots.get(start+i),b=page[i];
        if(!a&&!b)continue;
        if(!a||!b){conflict=true;continue;}
        let delta=0;
        for(let j=0;j<a.length;j++)delta+=Math.abs(a[j]-b[j]);
        if(delta>6*a.length){conflict=true;continue;}
        score++;distinct.add(a.join(','));
      }
      if(!conflict&&score>=8&&distinct.size>=3)matches.push({start,score});
    }
    matches.sort((a,b)=>b.score-a.score);
    const aligned=matches.length&&matches[0].score!==matches[1]?.score;
    if(!aligned){this.slots.clear();this.amounts.clear();}
    const start=aligned?matches[0].start:0;
    for(let i=0;i<64;i++){
      this.slots.set(start+i,page[i]);
      if(amounts.has(i))this.amounts.set(start+i,amounts.get(i));
      else this.amounts.delete(start+i);
    }
    if([...this.slots.values()].filter(Boolean).length!==used)return null;
    let total=0;
    for(const quantity of this.amounts.values()){
      if(quantity===null)return null;
      total+=quantity;
    }
    return total;
  }
}
class AssetReader{
  constructor(wasm){this.wasm=wasm;this.state=wasm.browser_asset_reader();this.frame=wasm.browser_alloc(20);
    this.nickname=new NicknameHud(wasm);this.lastName=null;}
  async init(){
    const res=await fetch('assets.bin');if(!res.ok)throw Error('자산 참조 파일을 읽지 못했습니다.');
    this.ocrBase=new URL('ocr/',res.url).href;
    const buffer=await res.arrayBuffer(),v=new DataView(buffer),count=v.getUint32(0,true);
    const mem=new AssetMemory(this.wasm);
    try{
      const ptr=mem.bytes(new Uint8Array(buffer)),refs=[];let off=4+count;
      for(let i=0;i<count+12;i++){
        const w=v.getUint32(off,true),h=v.getUint32(off+4,true),c=v.getUint32(off+8,true);
        off+=12;refs.push(ptr+off,w,h,c);off+=w*h*c;
      }
      if(off!==buffer.byteLength || this.wasm.asset_references(mem.ints(refs),refs.length/4,ptr+4,count)!==1)
        throw Error('자산 참조 초기화 실패');
    }finally{mem.close();}
    return this;
  }
  locate(ptr,w,h){
    new Int32Array(this.wasm.memory.buffer,this.frame,5).set([ptr,w,h,w*3,3]);
    const result=this.wasm.browser_asset_locate(this.state,this.frame);
    if(result<0)throw Error('창고·인벤토리 위치 판독 실패');return result;
  }
  async ocr(p,nickname=false,threshold=145){
    if(!this.ocrEngine){
      this.ocrBase??=new URL('ocr/',self.location.href).href;
      importScripts(this.ocrBase+'tesseract.min.js');
      this.ocrEngine=Tesseract.createWorker(['kor','eng'],1,{workerPath:this.ocrBase+'worker.min.js',
        corePath:this.ocrBase+'tesseract-core-lstm.wasm.js',langPath:this.ocrBase,workerBlobURL:false,cacheMethod:'none'}).catch(error=>{this.ocrEngine=null;throw error;});
    }
    const engine=await this.ocrEngine;
    const scale=5,pad=10,canvas=new OffscreenCanvas(p.w*scale+2*pad,p.h*scale+2*pad);
    const ctx=canvas.getContext('2d');ctx.fillStyle=nickname?'black':'white';ctx.fillRect(0,0,canvas.width,canvas.height);
    if(nickname){
      const fg=new OffscreenCanvas(p.w,p.h),fc=fg.getContext('2d'),data=fc.createImageData(p.w,p.h);
      for(let i=0;i<p.w*p.h;i++){
        const rgb=p.bytes.subarray(3*i,3*i+3),max=Math.max(...rgb),min=Math.min(...rgb);
        const level=max>=threshold && (max-min)*255<=95*max?0:255;
        data.data.set([level,level,level,255],4*i);
      }
      fc.putImageData(data,0,0);ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.drawImage(fg,pad,pad,p.w*scale,p.h*scale);
    }else ctx.drawImage(assetCanvas(p),pad,pad,p.w*scale,p.h*scale);
    await engine.setParameters({tessedit_pageseg_mode:'7',tessedit_char_whitelist:nickname?'':'0123456789조억만,'});
    const {data}=await engine.recognize(canvas);
    return data.text.trim();
  }
  storageInventoryQuantity(){
    assetCrops=new Map();
    try{
      const columns=this.wasm.browser_storage_bag_stacks(this.state,this.frame);
      return columns>0?this.total(assetCrops,200,328,true):null;
    }finally{assetCrops=null;}
  }
  capture(source,ptr,w,h,readCharacter){
    const wasm=this.wasm,mem=new AssetMemory(wasm);
    try{
      const out=mem.alloc(20);assetCrops=new Map();
      const complete=wasm.browser_asset_inputs(this.state,this.frame,source,out)===1;
      const [occupied,inventoryShards,columns,sortedFits]=new Int32Array(wasm.memory.buffer,out,4);
      const hud=complete && !readCharacter?this.nickname.read(ptr,w,h):null;
      if(hud)hud.patch=nicknamePatch(wasm,ptr,w,hud.region);
      const walletShards=source===1?(complete && columns>0?this.total(assetCrops,200,328,true):null):inventoryShards;
      return {complete,source,occupied,sortedFits:sortedFits===1,walletShards,columns,hud,crops:assetCrops,character:complete && readCharacter?readCharacter(true):null};
    }finally{assetCrops=null;mem.close();}
  }
  exact(p,money){
    const mem=new AssetMemory(this.wasm);
    try{const v=this.wasm.browser_asset_digits(mem.image(p),money);return v<0n?null:v.toString();}
    finally{mem.close();}
  }
  async storageBalance(p){
    if(!p)return null;
    // Both storage balances sit on a white rail. An opaque tooltip may contain unrelated digits.
    let light=0;
    for(let i=0;i<p.bytes.length;i+=p.c)if(p.bytes[i]>200&&p.bytes[i+1]>200&&p.bytes[i+2]>200)light++;
    if(light<p.w*p.h/2)return null;
    return this.amount(p,true,true);
  }
  async amount(p,money,retry=false){
    if(!p)return null;
    const known=this.exact(p,money);if(known!==null)return known;
    const crops=[p];
    if(retry)crops.push({...p,h:12,bytes:p.bytes.subarray(4*p.w*p.c,16*p.w*p.c)});
    for(const crop of crops){
      const text=await this.ocr(crop);
      if(!money){if(/^\d{1,18}$/.test(text.replace(/[\s,]/g,'')))return BigInt(text.replace(/[\s,]/g,'')).toString();continue;}
      const mem=new AssetMemory(this.wasm);
      try{
        const out=mem.alloc(8);
        if(this.wasm.asset_money(mem.image(p),mem.text(text),out)===1)
          return new BigInt64Array(this.wasm.memory.buffer,out,1)[0].toString();
      }finally{mem.close();}
    }
    return null;
  }
  total(crops,start,end,empty){
    const mem=new AssetMemory(this.wasm);
    try{
      const counts=[],out=mem.alloc(4);
      for(const [i,patch] of crops)if(i>=start && i<end){
        const ok=this.wasm.asset_quantity(mem.image(patch),out);
        counts.push(ok===1?new Int32Array(this.wasm.memory.buffer,out,1)[0]:-1);
      }
      const sum=this.wasm.asset_stack_total(mem.ints(counts),counts.length,empty);
      return sum<0n?null:Number(sum);
    }finally{mem.close();}
  }
  async identity(hud){
    if(!hud)return null;
    const key=await nicknameKey(hud.mask);
    if(key===this.lastName?.key)return this.lastName;
    const raw=await this.ocr(hud.patch,true),mem=new AssetMemory(this.wasm);
    try{
      const name=this.wasm.asset_nickname(mem.text(raw),false)?raw:null;
      const view=assetCanvas(hud.patch),blob=await view.convertToBlob();
      const image=btoa(String.fromCharCode(...new Uint8Array(await blob.arrayBuffer())));
      return this.lastName={key,...assetVisuals(this.wasm,hud.patch),raw,name,image};
    }finally{mem.close();}
  }
  async read(snapshot){
    const {complete,source,crops,hud,occupied,columns}=snapshot;
    const r={source:source===1?'storage':'inventory',bank:null,wallet:null,bankShards:null,walletShards:null,points:null,identity:null,error:true};
    if(!complete)return r;
    r.identity=snapshot.character?(await snapshot.character)?.evidence??null:await this.identity(hud);
    if(snapshot.character)r.sharedIdentity=true;
    if(source===1){
      r.bank=await this.storageBalance(crops.get(0));r.wallet=await this.storageBalance(crops.get(1));
      const used=snapshot.sortedFits?occupied:await this.amount(crops.get(2),false);
      if(occupied>=0){
        const count=used===null?null:Number(used);
        const amounts=new Map();
        for(const index of crops.keys())if(index>=100&&index<200){
          amounts.set(index-100,this.total(crops,index,index+1,false));
        }
        const visible=[...amounts.values()].reduce((sum,n)=>sum===null||n===null?null:sum+n,0);
        const covered=snapshot.coverage?.observe(crops,count,occupied,r.identity?.key,amounts);
        if(covered!=null || count===occupied){
          r.bankShards=covered??visible;
        }else if(snapshot.walletShards===0 && visible>0 && (count===null || count>occupied)){
          // A visible deposit is a lower bound until all storage rows have been read.
          r.bankShards=visible;
          r.partialBankShards=true;
        }
      }
      r.walletShards=snapshot.walletShards;
      r.error=r.bank===null || r.wallet===null;
    }else{
      const votes=new Map();
      for(let i=0;i<5;i++){
        const v=await this.amount(crops.get(i),false);
        if(v!==null)votes.set(v,(votes.get(v)??0)+1);
      }
      const ranked=[...votes].sort((a,b)=>b[1]-a[1]);
      if(ranked[0]?.[1]>=2 && ranked[0][1]!==ranked[1]?.[1])r.points=ranked[0][0];
      r.wallet=await this.amount(crops.get(5),true);
      r.walletShards=snapshot.walletShards<0?null:snapshot.walletShards;
      r.error=[r.wallet,r.walletShards,r.points].every(v=>v===null);
    }
    return r;
  }
}

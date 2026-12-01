// Read the EXE's color artwork and preserve its native descriptor order.
const ocrCrops=new Map();
let ocrBase,ocrWorker;
function captureBuffCrop(id,bytes,ptr,w,h,c,stride){
  const canvas=new OffscreenCanvas(w,h),ctx=canvas.getContext('2d');
  const image=ctx.createImageData(w,h);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const source=ptr+y*stride+x*c,dest=(y*w+x)*4;
    image.data[dest]=bytes[source+(c===3?2:0)];
    image.data[dest+1]=bytes[source+(c===3?1:0)];
    image.data[dest+2]=bytes[source];image.data[dest+3]=255;
  }
  ctx.putImageData(image,0,0);ocrCrops.set(id,canvas);
}

async function openTimerOcr(){
  importScripts(ocrBase+'tesseract.min.js');
  const worker=await Tesseract.createWorker('eng',1,{workerPath:ocrBase+'worker.min.js',
    corePath:ocrBase+'tesseract-core-lstm.wasm.js',langPath:ocrBase,workerBlobURL:false,cacheMethod:'none'});
  await worker.setParameters({tessedit_pageseg_mode:'7',tessedit_char_whitelist:'0123456789:.'});
  return worker;
}
async function timerOcr(wasm,crop,yellow){
  const scale=4,pad=12,canvas=new OffscreenCanvas(crop.width*scale+2*pad,crop.height*scale+2*pad);
  const ctx=canvas.getContext('2d');
  const corner=crop.getContext('2d').getImageData(0,0,1,1).data;
  ctx.fillStyle=corner[0]>128?'white':'black';ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.imageSmoothingEnabled=false;ctx.drawImage(crop,pad,pad,crop.width*scale,crop.height*scale);
  ocrWorker??=openTimerOcr();
  const {data}=await (await ocrWorker).recognize(canvas);
  if(data.confidence<75 || !data.text.trim())return null;
  const encoded=new TextEncoder().encode(data.text.trim()),ptr=wasm.browser_alloc(encoded.length),out=wasm.browser_alloc(4);
  try{
    new Uint8Array(wasm.memory.buffer,ptr,encoded.length).set(encoded);
    const value=wasm.buff_parse(ptr,encoded.length,yellow,out);
    const precision=new Int32Array(wasm.memory.buffer,out,1)[0];
    return value<0?null:{remaining:value+(precision===60?59:0),precision};
  }finally{wasm.browser_free(ptr,encoded.length);wasm.browser_free(out,4);}
}

async function loadBuffBank(wasm){
  const response=await fetch('buffs.bin');
  if(!response.ok)throw Error('버프 참조 이미지를 열 수 없습니다.');
  ocrBase=new URL('ocr/',response.url).href;
  const buffer=await response.arrayBuffer(), bank=new DataView(buffer);
  const ptr=wasm.browser_alloc(buffer.byteLength), descriptors=wasm.browser_alloc(18*16);
  try{
    new Uint8Array(wasm.memory.buffer,ptr,buffer.byteLength).set(new Uint8Array(buffer));
    const refs=[];let offset=0;
    for(let i=0;i<18;i++){
      const w=bank.getUint32(offset,true),h=bank.getUint32(offset+4,true),c=bank.getUint32(offset+8,true);
      offset+=12;
      if(!w || !h || c!==(i===17?4:3) || offset+w*h*c>buffer.byteLength)throw Error('버프 이미지 크기 오류');
      refs.push(ptr+offset,w,h,c);offset+=w*h*c;
    }
    new Int32Array(wasm.memory.buffer,descriptors,refs.length).set(refs);
    if(offset!==buffer.byteLength || wasm.buff_templates(descriptors,18)!==1)throw Error('버프 참조 초기화 실패');
  }finally{wasm.browser_free(descriptors,18*16);wasm.browser_free(ptr,buffer.byteLength);}
}

class BuffReader{
  constructor(wasm){
    this.wasm=wasm;this.state=wasm.buff_create();this.out=wasm.browser_alloc(59*4);
    this.nickname=new NicknameHud(wasm);this.reset();
  }
  reset(){this.pendantScope=null;this.validUntil=0;}
  geometry(slots,hits){
    const size=4*slots+5*hits;if(!size)return [];
    if(!(this.geometryCapacity>=size)){
      if(this.geometryPtr)this.wasm.browser_free(this.geometryPtr,this.geometryCapacity*4);
      this.geometryCapacity=size;this.geometryPtr=this.wasm.browser_alloc(size*4);
    }
    this.wasm.browser_buff_geometry(this.state,this.geometryPtr,size);
    return Array.from(new Int32Array(this.wasm.memory.buffer,this.geometryPtr,size));
  }
  async previews(ptr,w,h,boxes,hits){
    const pixels=new Uint8Array(this.wasm.memory.buffer,ptr,3*w*h);
    function crop(ctx,box,left,top){
      const [x,y,width,height]=box,image=ctx.createImageData(width,height);
      for(let dy=0;dy<height;dy++)for(let dx=0;dx<width;dx++){
        const src=3*((y+dy)*w+x+dx),dst=4*(dy*width+dx);
        image.data[dst]=pixels[src+2];image.data[dst+1]=pixels[src+1];image.data[dst+2]=pixels[src];image.data[dst+3]=255;
      }
      ctx.putImageData(image,left,top);
    }
    const offset=Math.max(0,boxes.length?Math.min(...boxes.map(b=>b[0]))-4:w-480);
    const sheet=new OffscreenCanvas(w-offset,Math.min(h,Math.max(160,Math.min(220,Math.round(h*.18)),...boxes.map(([,y,,height])=>y+height))));
    const ctx=sheet.getContext('2d');ctx.fillRect(0,0,sheet.width,sheet.height);ctx.strokeStyle='#00bebe';
    for(const box of boxes){const [x,y,width,height]=box;crop(ctx,box,x-offset,y);ctx.strokeRect(x-offset+.5,y+.5,width-1,height-1);}
    const png=async canvas=>new FileReaderSync().readAsDataURL(await canvas.convertToBlob());
    // Copy pixels before any subsequent WASM call can grow and detach its memory.
    const icons=hits.map(hit=>{
      const [x,y,width,height]=hit.box,pad=Math.max(2,Math.round(Math.min(width,height)*.1));
      const left=Math.max(0,x-pad),top=Math.max(0,y-pad);
      const canvas=new OffscreenCanvas(Math.min(w,x+width+pad)-left,Math.min(h,y+height+pad)-top);
      crop(canvas.getContext('2d'),[left,top,canvas.width,canvas.height],0,0);return canvas;
    });
    const [region,...images]=await Promise.all([sheet,...icons].map(png));
    hits.forEach((hit,i)=>hit.preview=images[i]);return region;
  }
  async scan(ptr,w,h,now,request){
    const wasm=this.wasm;
    if(request.reset){wasm.buff_drop(this.state);this.state=wasm.buff_create();this.reset();}
    ocrCrops.clear();
    if(wasm.browser_buffs(this.state,ptr,w,h,now,this.out)!==1)throw Error('버프 판독 실패');
    const [slots,count,...rows]=new Int32Array(wasm.memory.buffer,this.out,59);
    const geometry=this.geometry(slots,count);
    const hits=[];
    for(let i=0;i<count;i++){
      const [id,remaining,precision]=rows.slice(i*3,i*3+3);
      let timer=null;
      if(remaining<=-2 && ocrCrops.has(id)){
        try{timer=await timerOcr(wasm,ocrCrops.get(id),remaining===-2);}
        catch{ocrWorker=null;}
      }
      const offset=slots*4+i*5;
      hits.push({id,remaining:timer?.remaining??(remaining<0?null:remaining),precision:timer?.precision??precision,
        box:geometry.slice(offset,offset+4),confidence:geometry[offset+4]/10000});
    }
    const nickname=request.pendantEnabled?this.nickname.read(ptr,w,h):null;
    const region=nickname?.region??null,hud=nickname?await nicknameKey(nickname.mask):'';
    let preview=null,pendant=null;
    if(region && request.preview){
      const [x,y,width,height]=region;
      const bgr=new Uint8Array(wasm.memory.buffer,ptr,w*h*3);
      preview=new Uint8ClampedArray(width*height*4);
      for(let j=0;j<height;j++)for(let i=0;i<width;i++){
        const src=((y+j)*w+x+i)*3,dst=(j*width+i)*4;
        preview[dst]=bgr[src+2];preview[dst+1]=bgr[src+1];preview[dst+2]=bgr[src];preview[dst+3]=255;
      }
    }
    const scope=request.fallback;
    const key=hud && request.target?[request.target,hud,w,h].join('/'):null;
    if(this.pendantScope!==key)this.reset();
    if(!request.skipPendantIcon && scope && key && hud===scope.hud && now<scope.until){
      if(this.pendantScope===key && now<this.validUntil)pendant=true;
      else{
        pendant=this.icon(ptr,w,h);
        this.pendantScope=key;this.validUntil=pendant?now+1800:0;
      }
    }else if(request.pendantEnabled && !request.skipPendantIcon){
      pendant=this.icon(ptr,w,h);
    }
    const boxes=Array.from({length:slots},(_,i)=>geometry.slice(i*4,i*4+4));
    const regionPreview=request.buffPreviews?await this.previews(ptr,w,h,boxes,hits):null;
    const uncertainSlots=wasm.browser_buff_uncertain_slots(this.state);
    return {index:3,slots,boxes,hits,uncertainSlots,pendant,hud,region,preview,regionPreview};
  }
  icon(ptr,w,h){
    const value=this.wasm.browser_pendant(this.state,ptr,w,h);
    if(value===-1)throw Error('펜던트 판독 실패');
    return value===-2?null:value===1;
  }
}

// Each worker owns its WASM memory. Both pack the same game rectangle as BGR.
class ClientFrame {
  constructor(wasm){this.wasm=wasm;this.capacity=0;}
  prepare(source,stride,[x,y,w,h]){
    const size=w*h*4;
    if(size>this.capacity){
      if(this.capacity)this.wasm.browser_free(this.ptr,this.capacity);
      this.ptr=this.wasm.browser_alloc(size);this.capacity=size;
    }
    const target=new Uint8Array(this.wasm.memory.buffer,this.ptr,size);
    if(w===stride){
      target.set(source.subarray(y*stride*4,(y+h)*stride*4));
    }else for(let row=0;row<h;row++){
      const start=((y+row)*stride+x)*4;
      target.set(source.subarray(start,start+w*4),row*w*4);
    }
    this.wasm.browser_pack_frame(this.ptr,w,h);
    return this.ptr;
  }
}

// Match the EXE nickname key: mask bytes followed by "(height, width)" in UTF-8.
// The returned mask owns its pixels even after WASM grows or reads another frame.
class NicknameHud {
  constructor(wasm){
    this.wasm=wasm;this.maskPtr=wasm.browser_alloc(180*54);this.out=wasm.browser_alloc(20);
  }
  read(ptr,w,h){
    const wasm=this.wasm;
    if(wasm.browser_hud(ptr,w,h,this.maskPtr,this.out)!==1)return null;
    const [x,y,width,height,maskWidth]=new Int32Array(wasm.memory.buffer,this.out,5);
    const pixels=new Uint8Array(wasm.memory.buffer,this.maskPtr,maskWidth*height);
    const last=this.last;
    if(!last || last.width!==maskWidth || last.height!==height || !pixels.every((v,i)=>v===last.bytes[i])){
      this.last={width:maskWidth,height,bytes:pixels.slice()};
    }
    return {region:[x,y,width,height],mask:this.last};
  }
}
async function nicknameKey(mask){
  if(mask.key)return mask.key;
  const shape=new TextEncoder().encode('('+mask.height+', '+mask.width+')');
  const bytes=new Uint8Array(mask.bytes.length+shape.length);
  bytes.set(mask.bytes);bytes.set(shape,mask.bytes.length);
  const digest=await crypto.subtle.digest('SHA-256',bytes);
  return mask.key=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
}

async function loadVision(includeIcons=false){
  importScripts('opencv.js','kernels.js');
  const cv=await self.cv;
  let module;
  const imports=imageKernels(cv,()=>module);
  imports.asset_patch=(index,raster)=>assetPatch(module,index,raster);
  imports.buff_crop=(id,ptr,w,h,c,stride)=>captureBuffCrop(id,new Uint8Array(module.memory.buffer),ptr,w,h,c,stride);
  const wasm=await WebAssembly.instantiateStreaming(fetch('minimap.wasm'),{minimap:imports});
  module=wasm.instance.exports;
  const refs=[];
  const mapTemplates=[['zoom.png',1]];
  if(module.browser_icon)mapTemplates.push(['rune.png',3],['rune_small.png',3]);
  for(const [file,channels] of mapTemplates){
    refs.push(await loadTemplate(module,file,channels));
  }
  if(includeIcons){
    for(const [feature,names] of [
      ['booster',['countdown_label']],
      ['fountain',['buff_reference','buff_reference_seconds','buff_reference_single']],
      ['janus',['buff_reference','buff_reference_low','buff_reference_seconds','buff_reference_single']]
    ]){
      for(const name of names)refs.push(await loadTemplate(module,feature+'-'+name+'.png',feature==='booster'?1:3));
      const bank=await (await fetch(feature+'-digits.bin')).arrayBuffer();
      const header=new DataView(bank), w=header.getUint32(0,true), h=header.getUint32(4,true);
      if(bank.byteLength!==8+w*h+h)throw Error('숫자 참조 데이터 오류');
      for(const [start,width,height] of [[8,w,h],[8+w*h,h,1]]){
        const length=width*height, ptr=module.browser_alloc(length);
        new Uint8Array(module.memory.buffer,ptr,length).set(new Uint8Array(bank,start,length));
        refs.push([ptr,width,height,1]);
      }
    }
  }
  refs.push(await loadTemplate(module,"hud-level.png",1));
  const size=refs.length*16, descriptors=module.browser_alloc(size);
  new Int32Array(module.memory.buffer,descriptors,refs.length*4).set(refs.flat());
  module.browser_init(descriptors,refs.length);
  module.browser_free(descriptors,size);
  for(const [ptr,w,h,channels] of refs)module.browser_free(ptr,w*h*channels);
  return module;
}

async function loadTemplate(module,file,channels){
  const bitmap=await createImageBitmap(await (await fetch(file)).blob());
  const ctx=new OffscreenCanvas(bitmap.width,bitmap.height).getContext('2d');
  ctx.drawImage(bitmap,0,0);
  const {width:w,height:h}=bitmap;
  bitmap.close();
  const rgba=ctx.getImageData(0,0,w,h).data;
  const ptr=module.browser_alloc(w*h*channels);
  const pixels=new Uint8Array(module.memory.buffer,ptr,w*h*channels);
  for(let i=0;i<w*h;i++){
    const offset=i*4;
    if(channels===1)pixels[i]=(rgba[offset]*9798+rgba[offset+1]*19235+rgba[offset+2]*3735)>>>15;
    else {
      pixels[3*i]=rgba[offset+2];
      pixels[3*i+1]=rgba[offset+1];
      pixels[3*i+2]=rgba[offset];
    }
  }
  return [ptr,w,h,channels];
}

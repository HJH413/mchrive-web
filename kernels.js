// Synchronous OpenCV kernels called by the same Rust candidate scoring code as the EXE.
function imageKernels(cv, exports) {
  const bytes=()=>new Uint8Array(exports().memory.buffer);
  function image(raster) {
    const [ptr,stride,w,h,channels]=new Int32Array(exports().memory.buffer,raster,5);
    const mat=new cv.Mat(h,w,channels===4?cv.CV_8UC4:channels===3?cv.CV_8UC3:cv.CV_8UC1);
    const data=bytes(),target=mat.data,rowBytes=w*channels;
    if(stride===rowBytes)target.set(data.subarray(ptr,ptr+h*rowBytes));
    else for(let y=0;y<h;y++)target.set(data.subarray(ptr+y*stride,ptr+y*stride+rowBytes),y*rowBytes);
    return mat;
  }
  function transform(src,dst,op,a,b,scale) {
    const input=image(src), output=new cv.Mat();
    let kernel;
    try {
      const [ptr,,w,h]=new Int32Array(exports().memory.buffer,dst,5);
      if(op===0) cv.cvtColor(input,output,cv.COLOR_BGR2GRAY);
      else if(op===1) cv.cvtColor(input,output,cv.COLOR_BGR2HSV);
      else if(op===2) cv.resize(input,output,scale?new cv.Size(0,0):new cv.Size(w,h),scale,scale,a);
      else if(op===3) cv.Canny(input,output,a,b);
      else if(op>=4 && op<=6) {
        kernel=cv.getStructuringElement(cv.MORPH_RECT,new cv.Size(a,b));
        cv.morphologyEx(input,output,[cv.MORPH_OPEN,cv.MORPH_CLOSE,cv.MORPH_DILATE][op-4],kernel);
      } else throw Error('지원하지 않는 영상 변환');
      bytes().set(output.data,ptr);
      return 1;
    } finally {kernel?.delete(); output.delete(); input.delete();}
  }
  function boxes(src,mode,emit,ctx) {
    if(mode===2){
      const input=image(src), labels=new cv.Mat(), stats=new cv.Mat(), centers=new cv.Mat();
      try {
        const count=cv.connectedComponentsWithStats(input,labels,stats,centers,8,cv.CV_32S)-1;
        if(!count)return 1;
        const size=count*20,ptr=exports().browser_alloc(size);
        try{
          // Stats rows are x, y, width, height, area. Row zero is background.
          new Int32Array(exports().memory.buffer,ptr,count*5).set(stats.data32S.subarray(5));
          exports().browser_emit(emit,ctx,ptr,count);
        } finally {exports().browser_free(ptr,size);}
        return 1;
      } finally {centers.delete();stats.delete();labels.delete();input.delete();}
    }
    const input=image(src), contours=new cv.MatVector(), tree=new cv.Mat();
    try {
      cv.findContours(input,contours,tree,mode?cv.RETR_LIST:cv.RETR_EXTERNAL,cv.CHAIN_APPROX_SIMPLE);
      const count=contours.size();
      if(!count)return 1;
      const size=count*20, ptr=exports().browser_alloc(size);
      try {
        const rows=new Int32Array(exports().memory.buffer,ptr,count*5);
        for(let i=0;i<count;i++){
          const contour=contours.get(i);
          try {const r=cv.boundingRect(contour);rows.set([r.x,r.y,r.width,r.height,0],5*i);}
          finally {contour.delete();}
        }
        exports().browser_emit(emit,ctx,ptr,count);
      } finally {exports().browser_free(ptr,size);}
      return 1;
    } finally {tree.delete();contours.delete();input.delete();}
  }
  function writePeak(ptr,score,x,y){
    const view=new DataView(exports().memory.buffer);
    view.setFloat64(ptr,score,true);view.setInt32(ptr+8,x,true);view.setInt32(ptr+12,y,true);
  }
  function matches(input,templ,mask,diff,sanitize,cut,out,n,rx,ry,right,bottom){
    const template=image(templ), stencil=mask?image(mask):null, scores=new cv.Mat();
    try {
      if(input.cols<template.cols || input.rows<template.rows)return 0;
      const method=diff?cv.TM_SQDIFF_NORMED:cv.TM_CCOEFF_NORMED;
      if(stencil)cv.matchTemplate(input,template,scores,method,stencil);
      else cv.matchTemplate(input,template,scores,method);
      const data=scores.data32F, suppressed=diff?1:-1;
      if(sanitize)for(let i=0;i<data.length;i++)if(!Number.isFinite(data[i]))data[i]=suppressed;
      for(let i=0;i<n;i++){
        const extrema=cv.minMaxLoc(scores);
        const score=diff?extrema.minVal:extrema.maxVal;
        if(!Number.isFinite(score)||(diff?score>cut:score<cut))return i;
        const {x,y}=diff?extrema.minLoc:extrema.maxLoc;
        writePeak(out+16*i,score,x,y);
        if(i+1<n){
          const width=scores.cols, left=Math.max(0,x-rx),end=Math.min(width,x+right+1);
          for(let j=Math.max(0,y-ry);j<Math.min(scores.rows,y+bottom+1);j++)
            scores.data32F.fill(suppressed,j*width+left,j*width+end);
        }
      }
      return n;
    } finally {scores.delete();stencil?.delete();template.delete();}
  }
  function peaks(src,...args){
    const input=image(src);
    try{return matches(input,...args);}finally{input.delete();}
  }
  function label(src,searchHeight,templates,count,cut,out){
    const input=image(src);
    try{
      for(let i=0;i<count;i++){
        const ptr=templates+20*i, words=new Int32Array(exports().memory.buffer,ptr,5);
        const h=Math.min(input.rows,Math.max(searchHeight,words[3]));
        const band=input.rowRange(0,h);
        try{
          writePeak(out+16*i,-1,0,0);
          matches(band,ptr,0,false,false,cut,out+16*i,1,0,0,0,0);
        }finally{band.delete();}
      }
      return 1;
    }finally{input.delete();}
  }
  // Rust borrows the downsampled source across variants for a single full search.
  const sources=new Map();let nextHandle=1;
  function begin(src){const handle=nextHandle++;sources.set(handle,image(src));return handle;}
  function coarse(handle,templ,mask,_reuse,cut,out,n){
    const [, ,w,h]=new Int32Array(exports().memory.buffer,templ,5);
    return matches(sources.get(handle),templ,mask,true,true,cut,out,n,w>>1,h>>1,w>>1,h>>1);
  }
  function end(handle){sources.get(handle).delete();sources.delete(handle);}
  function correlate(src,w,h,weights,size,scores,maxima,window){
    const memory=new Float32Array(exports().memory.buffer);
    const input=new cv.Mat(h,w,cv.CV_32F), kernel=new cv.Mat(size,size,cv.CV_32F);
    const result=new cv.Mat(), local=new cv.Mat();
    const rect=cv.getStructuringElement(cv.MORPH_RECT,new cv.Size(window,window));
    try {
      input.data32F.set(memory.subarray(src/4,src/4+w*h));
      kernel.data32F.set(memory.subarray(weights/4,weights/4+size*size));
      cv.matchTemplate(input,kernel,result,cv.TM_CCORR);
      cv.dilate(result,local,rect);
      memory.set(result.data32F,scores/4);memory.set(local.data32F,maxima/4);return 1;
    }finally{rect.delete();local.delete();result.delete();kernel.delete();input.delete();}
  }
  return {transform,boxes,peaks,correlate,label,begin,coarse,end};
}

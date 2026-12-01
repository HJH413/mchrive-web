importScripts('consent.js','runtime-policy.js','vision.js','buff-reader.js');
let buffReader;
let vision, wasm, histories, clientFrame, resultPtr;
// The desktop BuffLocations cache is shared by fountain and Janus.
let locations=[],locationHints,locationWidth=0,locationHeight=0;
function writeLocationHints(w,h){
  const rects=new Int32Array(wasm.memory.buffer,locationHints,4*5);
  for(const [i,[x,y]] of locations.entries()){
    const left=Math.max(0,x-128),top=Math.max(0,y-96);
    rects.set([left,top,Math.min(w,x+160)-left,Math.min(h,y+128)-top,0],5*i);
  }
}
async function open(){
  wasm=await loadVision(true);
  clientFrame=new ClientFrame(wasm);
  histories=Array.from({length:3},()=>wasm.browser_icon_history());
  resultPtr=wasm.browser_alloc(24);
  locationHints=wasm.browser_alloc(4*5*Int32Array.BYTES_PER_ELEMENT);
}
let authorized;
self.onmessage=async ({data})=>{
  try{
    authorized??=Consent.require().catch(e=>{authorized=null;throw e;});await authorized;
    await RuntimePolicy.ready();RuntimePolicy.requireScreen();
    vision??=open();
    await vision;
    if(data.kind==='open'){self.postMessage({kind:'ready'});return;}
    const {width,height,buffer,now,requests}=data;
    const bounds=data.bounds??[0,data.top??0,width,height-(data.top??0)];
    const [left,top,w,h]=bounds,pixels=new Uint8Array(buffer);
    if(pixels.length!==width*height*4)throw Error('아이콘 프레임 크기 오류');
    const framePtr=clientFrame.prepare(pixels,width,bounds);
    if(w!==locationWidth || h!==locationHeight || requests.some(r=>r.reset && (r.index===1 || r.index===2))){
      locations=[];locationWidth=w;locationHeight=h;
    }
    for(const [position,request] of requests.entries()){
      const {index,interval,reset}=request;
      if(index===3){
        if(!buffReader){await loadBuffBank(wasm);buffReader=new BuffReader(wasm);}
        const reading=await buffReader.scan(framePtr,w,h,now,request);
        for(const box of [reading.region,...reading.boxes]){
          if(box){box[0]+=left;box[1]+=top;}
        }
        self.postMessage({kind:'reading',now,reading,done:position===requests.length-1});continue;
      }
      const history=histories[index];
      if(reset)wasm.browser_reset_icon(history);
      const hit=wasm.browser_icon(framePtr,w,h,index,history,now,interval,resultPtr,locationHints,index===0?0:locations.length);
      if(hit<0)throw Error('아이콘 판독 실패');
      const [value,x,y,rw,rh,copies]=new Int32Array(wasm.memory.buffer,resultPtr,6);
      if(hit && index!==0){
        locations=locations.filter(([px,py])=>Math.abs(px-x)>64 || Math.abs(py-y)>64);
        locations.unshift([x,y]);locations.length=Math.min(4,locations.length);
        writeLocationHints(w,h);
      }
      // Deliver the booster immediately; its freshness window is shorter than a full icon search.
      const reading={index,seconds:hit?(index===0?value/100:value):null,
        region:hit?[x+left,y+top,rw,rh]:null,copies:hit?copies:0};
      self.postMessage({kind:'reading',now,reading,done:position===requests.length-1});
    }
  }catch(e){self.postMessage({kind:'error',message:String(e?.message??e)});}
};

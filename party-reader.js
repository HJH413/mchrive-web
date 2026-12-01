// The analysis page draws each complete card with two straight side borders.
// Pair those borders before reading the nickname strip and blue damage percentage.
function cards(p,w,h){
  const lines=new Map(),clipped=[];
  for(let x=1;x<w-1;x++){
    let start=-1;
    for(let y=0;y<=h;y++){
      const i=y*w+x,edge=y<h&&p[i]!==p[i-1]&&p[i]!==p[i+1];
      if(edge&&start<0)start=y;
      if(!edge&&start>=0){
        const height=y-start,color=p[((start+y)>>1)*w+x];
        if(height>=12&&(start===0||y===h))clipped.push({x,color,start,end:y});
        else if(height>=80){
          const key=start+'/'+y+'/'+color;
          if(!lines.has(key))lines.set(key,{start,end:y,color,xs:[]});lines.get(key).xs.push(x);
        }
        start=-1;
      }
    }
  }
  const rows=[];
  for(const {start,end,color,xs} of lines.values()){
    for(let j=1;j<xs.length;j++){
      const left=xs[j-1],width=xs[j]-left,ratio=width/(end-start);
      if(ratio<.75||ratio>.84)continue;
      // Rounded corners continue above and below these straight sides.
      if(start<width*.026||h-end<width*.026)throw Error('카드가 잘렸습니다.');
      rows.push({left,width,start,end,color});
    }
  }
  if(rows.length<1||rows.length>6)throw Error('전체 인원 카드 1~6개가 보이는 캡처를 사용하세요.');
  for(const card of rows)for(const a of clipped){
    if(a.color===card.color&&clipped.some(b=>a.start===b.start&&a.end===b.end&&a.color===b.color&&Math.abs(b.x-a.x-card.width)<3))
      throw Error('일부 인원의 카드가 잘렸습니다.');
  }
  return rows.sort((a,b)=>Math.abs(a.start-b.start)<8?a.left-b.left:a.start-b.start);
}
let ready;
function engine(){
  if(!ready){const root=new URL('./ocr/',location.href).href;
    importScripts(root+'tesseract.min.js');
    ready=Tesseract.createWorker(['kor','eng'],1,{workerPath:root+'worker.min.js',corePath:root+'tesseract-core-lstm.wasm.js',langPath:root,workerBlobURL:false,cacheMethod:'none'});
  }
  return ready;
}
function strip(ctx,card,name,green=false){
  const {left,width,end}=card;
  const x=Math.round(left+width*(name ? .06 : .49)),y=Math.round(end-width*(name ? .708 : .164));
  const w=Math.round(width*(name ? .88 : .36)),h=Math.round(width*(name ? .139 : .084));
  const raw=ctx.getImageData(x,y,w,h),pix=raw.data,dark=pix[1]<128;
  if(!name){
    let blue=0;
    for(let i=0;i<pix.length;i+=4)if(pix[i+2]>pix[i]+70&&pix[i+2]>pix[i+1]+60)blue++;
    if(blue<Math.max(5,width*.04))throw Error('파란색 딜점유율 행을 확인하지 못했습니다.');
  }
  // Suppress the colored world icon to the left of the nickname.
  let iconEnd=-1;
  if(name){
    // A world icon has a filled area of color. Ignore RGB fringes on glyph edges.
    const ink=new Uint8Array(w),color=new Uint8Array(w*h);
    for(let i=0;i<color.length;i++){
      const [r,g,b]=pix.subarray(i*4,i*4+3);
      if(dark?g>95:g<162)ink[i%w]=1;
      color[i]=Math.max(r,g,b)-Math.min(r,g,b)>65?1:0;
    }
    const first=ink.indexOf(1);
    if(first>=0){
      const low=first+Math.floor(width*.051),high=first+Math.ceil(width*.093);
      let gap=low;while(gap<high&&ink[gap])gap++;
      let filled=0;
      for(let cy=0;cy<h-1;cy++)for(let cx=first;cx<gap-1;cx++){
        const i=cy*w+cx;if(color[i]&&color[i+1]&&color[i+w]&&color[i+w+1])filled++;
      }
      if(gap<high&&filled>=5)iconEnd=gap;
    }
  }
  for(let i=0;i<pix.length;i+=4){
    const [r,g,b]=pix.subarray(i,i+3);
    const contrast=name?(dark?g:255-g):(dark?(b-23)*.52+(g-23)*1.34:(255-r)*.66+(255-g)*.68);
    const intensity=green?(dark?(g-23)*3:(255-g)*1.63):contrast;
    const value=name&&i/4%w<=iconEnd?255:255-Math.min(255,Math.max(0,intensity));
    pix[i]=pix[i+1]=pix[i+2]=value;
  }
  const base=new OffscreenCanvas(w,h);base.getContext('2d').putImageData(raw,0,0);
  const out=new OffscreenCanvas(w*5+24,h*5+24),c=out.getContext('2d');
  c.fillStyle='white';c.fillRect(0,0,out.width,out.height);c.imageSmoothingQuality='high';c.drawImage(base,12,12,w*5,h*5);
  return out;
}
function nicknameWord(canvas){
  const {width,height}=canvas;
  const {data}=canvas.getContext('2d').getImageData(0,0,width,height);
  let left=width,top=height,right=-1,bottom=-1;
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    if(data[(y*width+x)*4]>=140)continue;
    left=Math.min(left,x);right=Math.max(right,x);
    top=Math.min(top,y);bottom=Math.max(bottom,y);
  }
  if(right<left)return null;
  const w=right-left+1,h=bottom-top+1,padding=11;
  const word=new OffscreenCanvas(w+2*padding,h+2*padding),ctx=word.getContext('2d');
  ctx.fillStyle='white';ctx.fillRect(0,0,word.width,word.height);
  ctx.drawImage(canvas,left,top,w,h,padding,padding,w,h);
  return word;
}
async function readNickname(ocr,canvas,fallback){
  const valid=/^[가-힣A-Za-z0-9]{1,14}$/;
  await ocr.setParameters({tessedit_char_whitelist:''});
  const first=(await ocr.recognize(canvas)).data;
  let name=first.text.replace(/\s/g,'');
  if(name.startsWith('파티원'))return fallback;
  if(first.confidence<70||!valid.test(name)){
    const word=nicknameWord(canvas);
    if(word){
      await ocr.setParameters({tessedit_pageseg_mode:'8'});
      const retry=(await ocr.recognize(word)).data;
      const candidate=retry.text.replace(/\s/g,'');
      if(retry.confidence>=80 && (!valid.test(name)||retry.confidence>first.confidence) && valid.test(candidate))name=candidate;
    }
  }
  return valid.test(name)&&!name.startsWith('파티원')?name:fallback;
}
async function recognize(blob){
  if(!blob||blob.size>60000000)throw Error('이미지 크기를 확인하세요.');
  const image=await createImageBitmap(blob);let ctx,canvas;
  try{
    if(Math.max(image.width,image.height)>8192||Math.min(image.width,image.height)<30||image.width*image.height>12000000)throw Error('캡처 크기가 너무 큽니다.');
    canvas=new OffscreenCanvas(image.width,image.height);ctx=canvas.getContext('2d',{willReadFrequently:true});ctx.drawImage(image,0,0);
  }finally{image.close();}
  const pixels=ctx.getImageData(0,0,canvas.width,canvas.height);
  const found=cards(new Uint32Array(pixels.data.buffer),canvas.width,canvas.height),ocr=await engine(),rows=[];
  for(const card of found){
    await ocr.setParameters({tessedit_pageseg_mode:'7',tessedit_char_whitelist:'0123456789.%'});
    const reads=[];
    for(const green of [false,true]){
      const {data}=await ocr.recognize(strip(ctx,card,false,green));
      const match=/^(\d{1,3}(?:\.\d{1,2})?)%$/.exec(data.text.replace(/\s/g,''));
      if(match&&Number(match[1])<=100)reads.push({damage:match[1],confidence:data.confidence});
    }
    if(!reads.length)throw Error('딜점유율 숫자를 확인하지 못했습니다.');
    reads.sort((a,b)=>b.confidence-a.confidence);
    const name=await readNickname(ocr,strip(ctx,card,true),'파티원 '+(rows.length+1));
    rows.push({name,damage:reads[0].damage});
  }
  const png=blob.type==='image/png'?blob:await canvas.convertToBlob({type:'image/png'});
  return {rows,png};
}
self.onmessage=async({data})=>{try{postMessage(await recognize(data));}catch(e){postMessage({error:e.message||'캡처를 읽지 못했습니다.'});}};

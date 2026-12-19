// Capture coordinates stay in shared-window pixels. Hunting readers use a
// client image whose HUD has the same pixel size as their reference images.
class HuntingFrame {
  constructor(wasm,cv){
    this.wasm=wasm;this.cv=cv;this.probe=new ClientFrame(wasm);
    this.source=new cv.Mat();this.resized=new cv.Mat();
    this.scale=1;this.nextCheck=0;
  }
  prepare(pixels,width,height,bounds,now,interrupted){
    const [x,y,w,h]=bounds,key=bounds.join('/');
    if(interrupted||this.key!==key||now>=this.nextCheck){
      const pw=Math.min(w,144),ph=Math.min(h,144);
      // A docked panel can move both HUD anchors without changing their scale.
      // Probe the expected 16:9 boundary, but keep the full frame for moved maps.
      const inset=w-Math.round(h*16/9);
      const origins=inset>12 && inset+pw<=w?[0,inset]:[0];
      let measured=0;
      for(const zoom of [false,true]){
        for(const left of origins){
          const ptr=this.probe.prepare(pixels,width,[x+left,zoom?y:y+h-ph,pw,ph]);
          measured=this.wasm.browser_hud_scale(ptr,pw,ph,w-left,h,zoom);
          if(measured)break;
        }
        if(measured)break;
      }
      // A covered level label gives no evidence that the user changed scale.
      this.scale=measured||(this.key===key&&!interrupted?this.scale:1);
      this.key=key;this.nextCheck=now+0.5;
    }
    if(this.scale===1)return {pixels,width,height,bounds};
    const cv=this.cv;
    this.source.create(height,width,cv.CV_8UC4);
    this.source.data.set(pixels);
    // Lv., nickname and EXP are bottom-anchored. Keep the fractional row
    // from a window frame at the top rather than cutting across the text.
    this.insetY=Math.round(h-Math.floor(h/this.scale)*this.scale);
    const client=this.source.roi(new cv.Rect(x,y+this.insetY,w,h-this.insetY));
    try{
      cv.resize(client,this.resized,new cv.Size(0,0),1/this.scale,1/this.scale,cv.INTER_CUBIC);
    }finally{client.delete();}
    const rw=this.resized.cols,rh=this.resized.rows;
    return {pixels:this.resized.data.slice(),width:rw,height:rh,bounds:[0,0,rw,rh]};
  }
  minimapFrame(){
    // Restore edge contrast lost in the game's upscaling filter for the
    // border/toolbar search only. Markers and OCR keep their original colors.
    const cv=this.cv,sharp=new cv.Mat();
    try{
      cv.GaussianBlur(this.resized,sharp,new cv.Size(3,3),0.8);
      cv.addWeighted(this.resized,3,sharp,-2,0,sharp);
      return this.probe.prepare(sharp.data,sharp.cols,[0,0,sharp.cols,sharp.rows]);
    }finally{sharp.delete();}
  }
  sourceRect(rect,[left,top,w,h]){
    if(!rect||this.scale===1)return rect;
    const [x,y,rw,rh]=rect;
    const sx=Math.round(x*this.scale),sy=this.insetY+Math.round(y*this.scale);
    const right=x+rw===this.resized.cols?w:Math.min(w,Math.round((x+rw)*this.scale));
    const bottom=y+rh===this.resized.rows?h:Math.min(h,this.insetY+Math.round((y+rh)*this.scale));
    return [left+sx,top+sy,right-sx,bottom-sy];
  }
}

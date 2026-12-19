// The minimap window can be dragged. Compare landmarks in map coordinates,
// never the screen position, animated backdrop, player dot or rune.
function portalCenters(pixels,stride,[left,top,w,h]){
  const points=[],step=stride*4;
  const pink=i=>pixels[i]>190 && pixels[i+1]<100 && pixels[i+2]>65 &&
    pixels[i+2]<170 && pixels[i]-pixels[i+2]>66;
  const rim=i=>pixels[i]>165 && pixels[i+1]>165 && pixels[i+2]>165;
  for(let y=5;y<h-5;y++){
    let i=(top+y)*step+4*(left+5);
    for(let x=5;x<w-5;x++,i+=4){
      if(!pink(i)||!pink(i-4)||!pink(i+4)||!pink(i-step)||!pink(i+step))continue;
      if(rim(i-16)&&rim(i+16)&&rim(i-4*step)&&rim(i+4*step))points.push([x,y]);
    }
  }
  return points;
}

function differentMap(a,b){
  if(Math.abs(a.w-b.w)>3 || Math.abs(a.h-b.h)>3)return true;
  // A player or tooltip can cover a portal. Require positive evidence on both sides.
  return a.points.length>=2 && b.points.length>=2 &&
    !a.points.some(([x,y])=>b.points.some(([u,v])=>Math.abs(x-u)<=4 && Math.abs(y-v)<=4));
}

function loadingScreen(pixels,stride,[x,y,w,h]){
  // Sample the bottom HUD as well as the scene. A dark map with a visible
  // health bar is not a loading screen.
  for(const row of [.15,.35,.55,.75,.9,.96,.98,.995]){
    for(let col=1;col<24;col++){
      const i=((y+Math.floor(h*row))*stride+x+Math.floor(w*col/24))*4;
      if(Math.max(pixels[i],pixels[i+1],pixels[i+2])>30)return false;
    }
  }
  return true;
}

class MapVisit{
  reset(){
    this.current=null;this.pending=null;this.location=0;
  }
  observe(region,location,pixels,stride,bounds){
    if(!region){
      this.pending=null;
      if(!this.current || !loadingScreen(pixels,stride,bounds))return false;
      this.reset();
      return true;
    }
    const next={w:region[2],h:region[3],points:portalCenters(pixels,stride,region)};
    const known=location===2 || location===3;
    let changed=known && !!this.location && location!==this.location;
    if(!changed && this.current && differentMap(this.current,next)){
      if(!this.pending || differentMap(this.pending,next)){
        this.pending=next;
        return false;
      }
      changed=true;
    }
    if(changed)this.reset();
    if(!this.current || this.current.points.length<2 && next.points.length>=2)this.current=next;
    if(known)this.location=location;
    this.pending=null;
    return changed;
  }
}

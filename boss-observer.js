import {phasePortraits,revivalStone,lucidForest,lucidTower,lucidSeconds,percentGlyphs} from './boss-hud-signatures.js';
import {portraits,glyphs} from './boss-signatures.js';

export const bossModuleUrl=import.meta.url;
const alphabet=new Map(Object.entries(glyphs).map(([letter,columns])=>[columns.join(','),letter]));
function readLine(pixels,width,anchor,y){
  const x=anchor-125,labelEnd=anchor-70;
  let text='',columns=[];
  let lastInk=x-1;
  for(let dx=0;dx<=155;dx++){
    let bits=0;
    for(let dy=0;dy<13;dy++){
      const n=((y+dy)*width+x+dx)*4;
      // Shared video preserves bright strokes but can bleed blue into thin yellow text.
      if(pixels[n]>155 && pixels[n+1]>165 && pixels[n+1]-pixels[n+2]>16)bits|=1<<dy;
    }
    if(bits){
      // The translucent panel can tint the white label yellow. Its gutter is
      // wider than the spaces between digits and Korean units in the value.
      const col=x+dx;
      if(lastInk<=labelEnd && col>labelEnd && col-lastInk>10)text='';
      lastInk=col;
      columns.push(bits);
      continue;
    }
    if(!columns.length)continue;
    const union=columns.reduce((a,b)=>a|b,0);
    const shift=31-Math.clz32(union&-union);
    text+=alphabet.get(columns.map(v=>v>>shift).join(','))??'?';
    columns=[];
  }
  return text;
}

// Sample both ends of the action button, clear of its white label.
function measurementState(p,w,h,x,y){
  if(y+136>=h)return null;
  let red=0,green=0;
  for(const dx of [-132,-120,15,25])for(const dy of [122,129,136]){
    const n=((y+dy)*w+x+dx)*4;
    const [r,g,b]=p.subarray(n,n+3);
    if(r>90 && r>g+55 && r>b+45)red++;
    if(g>80 && g>r && r>b+35)green++;
  }
  if(red>=9)return 'running';
  if(green>=9)return 'stopped';
  return null;
}

// White letter strokes sampled across PRACTICE MODE under the top-center timer.
const practiceColumns=[0, 35, 63, 496, 49, 287, 448, 71, 496, 510, 257, 1, 63, 1, 31, 510, 257, 0, 281, 1, 0, 0, 31, 96, 511, 192, 257, 255, 496, 257, 62, 511, 281];
function practiceMode(p,w,[left,top,width,height]){
  const middle=left+Math.floor(width/2);
  const bright=i=>p[i]>195 && p[i+1]>195 && p[i+2]>195;
  for(let y=top+35;y<top+Math.min(height-9,165);y++){
    for(let x=Math.max(left,middle-145);x<=Math.min(left+width-100,middle+45);x++){
      const start=(y*w+x)*4;
      if(!bright(start+8) || !bright(start+20) || bright(start+32))continue;
      let errors=0;
      for(let j=0;j<practiceColumns.length && errors<=22;j++){
        let bits=0;
        for(let dy=0;dy<9;dy++)if(bright(start+12*j+dy*w*4))bits|=1<<dy;
        for(let diff=bits^practiceColumns[j];diff;diff&=diff-1)errors++;
      }
      if(errors<=22)return true;
    }
  }
  return false;
}

function statistics(p,w,[leftEdge,top,width,height]){
  // Locate the adjacent green plus and orange close controls even after the panel moves.
  for(let y=top+4;y<top+height-136;y++)for(let x=leftEdge+134;x<leftEdge+width-35;x++){
    const n=(y*w+x)*4;
    if(p[n+2]>30||p[n]<140||p[n+1]<p[n]+10)continue;
    const orange=n+23*4;
    if(p[orange]<185||p[orange+1]>205||p[orange+2]>45)continue;
    const center=n+6*4;
    if(Math.min(p[center],p[center+1],p[center+2])<235)continue;
    const above=center-4*w*3;
    if(Math.min(p[above],p[above+1],p[above+2])<225)continue;
    const state=measurementState(p,w,top+height,x,y);
    if(!state)continue;
    let observedTime=null,observedDamage=null;
    for(const dy of [0,1,-1,2,-2]){
      const time=readLine(p,w,x,y+26+dy);
      if(/^\d\d:[0-5]\d:[0-5]\d$/.test(time))observedTime=time;
      const damage=readLine(p,w,x,y+46+dy);
      if(/^(?=\d)(?:\d+조)?(?:\d+억)?(?:\d+만)?\d*$/.test(damage))observedDamage=damage;
      if(observedTime && observedDamage)break;
    }
    return {state,time:observedTime,damage:observedDamage};
  }
  return null;
}

const references=[...phasePortraits,['더스크',1,portraits['더스크']]];
const limboPortraits=phasePortraits.filter(([boss])=>boss==='림보');
function colorCells(p,w,x,y){
  const cells=[];
  for(let j=0;j<24;j+=4)for(let i=0;i<24;i+=4){
    const rgb=[0,0,0];
    for(let dy=0;dy<4;dy++)for(let dx=0;dx<4;dx++){
      const n=((y+j+dy)*w+x+i+dx)*4;
      for(let c=0;c<3;c++)rgb[c]+=p[n+c]/16;
    }
    cells.push(...rgb);
  }
  return cells;
}
const distance=(a,b)=>a.reduce((sum,v,i)=>sum+Math.abs(v-b[i]),0)/a.length;
function matchesLetters(p,w,x,y,width,rows){
  let errors=0;
  for(let j=0;j<rows.length;j++)for(let i=0;i<width;i++){
    const n=((y+j)*w+x+i)*4;
    const bright=Math.min(p[n],p[n+1],p[n+2])>180;
    if(bright!==Boolean(rows[j]&(1<<i)) && ++errors>rows.length)return false;
  }
  return true;
}
const percentages=new Map(Object.entries(percentGlyphs).map(([digit,columns])=>[columns.join(','),digit]));
function readPercent(p,w,x,y){
  let text='',columns=[];
  for(let dx=0;dx<=34;dx++){
    let bits=0;
    for(let dy=0;dy<7;dy++){
      const i=((y+dy)*w+x+dx)*4;
      if(Math.min(p[i],p[i+1],p[i+2])>180)bits|=1<<dy;
    }
    if(bits)columns.push(bits);
    else if(columns.length){
      text+=percentages.get(columns.join(','))??'?';
      columns=[];
    }
  }
  if(!/^\d{1,3}(?:\.\d)?%$/.test(text))return null;
  const value=parseFloat(text);
  return value<=100?value:null;
}
// Clock face and the first letter of 남은시간, paired with the seconds suffix.
// The timer can outlive the portrait during a phase change.
const clockLabel=[4243512,4243582,29409518,29409775,5816719,5226751,4194558,124,8323088,4390912,4390912,8323072];
function bossClock(p,w,cx,top){
  for(let dy=-2;dy<=2;dy++)for(let dx=-1;dx<=1;dx++){
    if(matchesLetters(p,w,cx-99+dx,top+70+dy,25,clockLabel) &&
      [86,73].some(offset=>matchesLetters(p,w,cx+offset+dx,top+87+dy,12,lucidSeconds)))return true;
  }
  return false;
}
function reviveDialog(p,w,cx,cy){
  // Cyan dialog on either side of the stone, anchored to the client center.
  for(const dx of [-200,195]){
    const i=((cy-86)*w+cx+dx)*4;
    if(!(p[i+1]>100 && p[i+2]>120 && p[i]+50<p[i+2]))return false;
  }
  return distance(colorCells(p,w,cx-178,cy-95),revivalStone)<22;
}
export function observeBoss(p,w,h,[left,top,width,height],trackingBoss=true){
  const cx=left+Math.floor(width/2),x=cx-394;
  let name=null,phase=null,best=20;
  if(width>=800 && height>=110){
    const cells=colorCells(p,w,x,top+5);
    function matchPortraits(samples,portraits){
      for(const [boss,stage,ref] of portraits){
        const error=distance(samples,ref);
        if(error<best){best=error;name=boss;phase=stage;}
      }
    }
    matchPortraits(cells,references);
    // Limbo's portrait can sit two pixels higher while the HP bar stays fixed.
    if(!name)matchPortraits(colorCells(p,w,x,top+3),limboPortraits);
  }
  // The light bottom rim of the HP bar excludes flat cutscene backgrounds.
  const rim=(top+18)*w+x+54,inside=(top+17)*w+x+54;
  if(name && p[rim*4]-p[inside*4]<42){name=null;phase=null;}
  const death=(name||trackingBoss) && width>=440 && height>=310 &&
    reviveDialog(p,w,cx,top+Math.floor(height/2));
  const stats=name||trackingBoss?statistics(p,w,[left,top,width,height]):null;
  const practice=practiceMode(p,w,[left,top,width,height]);
  if(!name){
    let dark=0,count=0;
    for(let y=top+height*.2|0;y<top+height*.8;y+=40)for(let col=left+width*.2|0;col<left+width*.8;col+=40){
      const n=(y*w+col)*4;count++;if(Math.max(p[n],p[n+1],p[n+2])<24)dark++;
    }
    const clock=width>=210 && height>=102 && bossClock(p,w,cx,top);
    return {name:null,death,practice,clock,stats,black:count>0&&dark/count>.95};
  }
  let fill=0;
  for(let i=0;i<758;i++){
    const n=((top+9)*w+x+34+i)*4;
    if(Math.max(p[n],p[n+1],p[n+2])-Math.min(p[n],p[n+1],p[n+2])>45)fill++;
  }
  let hp=readPercent(p,w,x-5,top+42);
  // Heungsung layers multiple colors in the bar. Only the printed HP reflects total health.
  if(name==='찬란한 흉성')phase=hp==null?null:hp<=40?3:hp<=80?2:1;
  // Black Mage shields can cover the entire bar even at low HP.
  else if(hp==null && !['검은 마법사','루시드','윌','유피테르'].includes(name))hp=Math.round(fill/758*1000)/10;
  if(name==='카링' && phase===1)hp=null;
  if(name==='감시자 칼로스'){
    // Phase two divides the main bar into quarters.
    const star=((top+76)*w+left+16)*4;
    if(Math.abs(p[star]-105)+Math.abs(p[star+1]-221)+Math.abs(p[star+2]-252)<42)phase=2;
    for(const dx of [223,413,602]){
      const i=((top+9)*w+x+dx)*4;
      if(Math.min(p[i],p[i+1],p[i+2])>215){phase=2;break;}
    }
  }
  if(name==='루시드'){
    phase=null;
    if(matchesLetters(p,w,cx+73,top+87,12,lucidSeconds))phase=3;
    else if(matchesLetters(p,w,left+92,top+7,29,lucidTower))phase=2;
    else if(matchesLetters(p,w,left+92,top+7,29,lucidForest))phase=1;
  }
  return {name,phase,death,practice,hp,stats};
}

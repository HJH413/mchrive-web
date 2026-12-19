import {percentGlyphs} from './boss-hud-signatures.js';

const glyphs=new Map(Object.entries(percentGlyphs).map(([digit,columns])=>[columns.join(','),digit]));
for(const [key,value] of [['64,32',','],['127,65','['],['65,127',']']])glyphs.set(key,value);

// Gate only the preset comparison. Pendant checks have their own schedule.
export function presetEntryDelay(){
  let since=null;
  return (now,field,reset)=>{
    if(reset||!field)since=null;
    if(!field)return false;
    since??=now;
    return now-since>=10;
  };
}

// Read the whole HUD number, including its bracketed percentage, before accepting it.
export function readExperience(pixels,width,height,rail=null){
  const [x,y,w,h]=rail??[0,height-27,width,27];
  const left=Math.max(0,x+Math.floor(w/2)-155),right=Math.min(width,left+310);
  for(let top=Math.min(height,y+h+1)-7;top>=Math.max(0,y-1);top--){
    let text='',columns=[];
    for(let x=left;x<=right;x++){
      let bits=0;
      if(x<right)for(let y=0;y<7;y++){
        const i=((top+y)*width+x)*4,r=pixels[i],g=pixels[i+1],b=pixels[i+2];
        // Window capture can tint the white digits yellow over the filled rail.
        // Keep exact glyph matching, grouping, brackets and percentage checks.
        if((Math.min(r,g,b)>170&&Math.max(r,g,b)-Math.min(r,g,b)<45) ||
            (r>235&&g>235&&b>110))bits|=1<<y;
      }
      if(bits)columns.push(bits);
      else if(columns.length){text+=glyphs.get(columns.join(','))??'?';columns=[];}
    }
    const match=/^([0-9]{1,3}(?:,[0-9]{3})*|[0-9]+)\[([0-9]{1,3}\.\d+)%\]$/.exec(text);
    if(match && Number(match[2])<=100)return match[1].replaceAll(',','');
  }
  return null;
}

export function cashShopFooter(pixels,width,height){
  const rgb=(x,y)=>{
    const i=(y*width+Math.floor(x*width))*4;
    return [pixels[i],pixels[i+1],pixels[i+2]];
  };
  const cyan=([r,g,b])=>r<105&&g>153&&b>180&&g-r>75&&b-g>12&&b-g<56;
  // Locate the cyan navigation strip, its white menu lettering and selected violet tab.
  for(let y=height-2;y>=Math.max(0,height-Math.min(120,Math.ceil(width*.07)));y-=3){
    let strip=0,violet=0,white=0;
    for(let n=0;n<96;n++){
      const color=rgb((n+.5)/96,y),[r,g,b]=color;
      if(cyan(color))strip++;
      else if(r>130&&g<130&&b>175&&b-g>90)violet++;
      else if(Math.min(r,g,b)>211&&Math.max(r,g,b)-Math.min(r,g,b)<42)white++;
    }
    if(strip>=48&&violet>=3&&white>=2)return true;
  }
  return false;
}

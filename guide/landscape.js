
function paint(){
 const c=document.querySelector('.sky canvas'),g=c.getContext('2d'),w=c.width=Math.ceil(c.clientWidth/3),h=c.height=Math.ceil(c.clientHeight/3)
 let seed=42
 const rand=()=> (seed=seed*16807%2147483647)/2147483647
 function box(x,y,a,b,color){g.fillStyle=color;g.fillRect(Math.round(x),Math.round(y),a,b)}
 for(let i=0;i<w*.39;i++){
  const x=rand()*w,y=26+rand()*h*.54
  if(w<235 ? x>5&&x<w-5 : x>w*.14&&x<w*.86)continue
  box(x,y,1,1,'#a3faff99')
  if(i%9===0){box(x-1,y,3,1,'#bffef2');box(x,y-2,1,5,'#bffef2')}
 }
 for(let i=0;i<4;i++){
  const color=['#24617a','#164a62','#0c3347','#091925'][i]
  for(let x=0;x<w;x++){
   const y=Math.floor(h*((w<235 ? .72 : .59)+i*.09+.07*Math.sin(x*.035+i*3)+.03*Math.cos(x*.081+i)+.012*Math.sin(x*.38)))
   box(x,y,1,h-y,color)
   if(i>0&&rand()<.12){
    const size=Math.floor(4+rand()*i*6)
    for(let j=0;j<size;j++){const r=Math.floor(j*.28*(.65+j%5*.11));box(x-r,y-size+j,2*r+1,2,color)}
   }
  }
 }
 box(0,h-6,w,6,'#091925')
}
paint();window.addEventListener('resize',paint)

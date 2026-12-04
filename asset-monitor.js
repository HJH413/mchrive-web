// Both window titles have yellow lettering followed by a dark blue-gray bar.
// This inexpensive hint only requests the regular locator; it never declares a window open.
function hasAssetTitleHint(rgba,stride,[left,top,width,height]){
  const yellow=i=>{
    const r=rgba[i],g=rgba[i+1],b=rgba[i+2];
    return g>95 && r>90 && g-b>50 && r-b>45 && Math.abs(r-g)<80;
  };
  for(let y=top;y<top+height-22;y+=2){
    const end=4*(y*stride+left+width-95);
    for(let i=4*(y*stride+left);i<end;i+=8){
      if(!yellow(i))continue;
      let letters=1;
      for(let dx=2;dx<=16 && letters<3;dx+=2)if(yellow(i+4*dx))letters++;
      if(letters<3)continue;
      let matches=0,low=255,high=0;
      for(let dx=26;dx<=90;dx+=8){
        const k=i+4*dx,r=rgba[k],g=rgba[k+1],b=rgba[k+2];
        low=Math.min(low,r);high=Math.max(high,r);
        if(high-low>20)break;
        if(r>=18 && r<=85 && g-r>=1 && g-r<=30 && b>=g && b-g<=20)matches++;
        if(matches>=8)return true;
      }
    }
  }
  return false;
}

class AssetMonitor{
  constructor(reader,identities){this.reader=reader;this.identities=identities;this.generation=0;this.clear();}
  clear(){this.generation++;this.coverage=new StorageCoverage();this.visitId=crypto.randomUUID();this.source=0;this.previous=null;this.ready=null;this.current=null;this.next=0;this.nextBalance=0;this.fullSearchAt=0;}
  shouldScan(rgba,stride,bounds,now,reset){
    if(reset || this.ready)return true;
    if(now<this.next)return false;
    if(this.source || now>=this.fullSearchAt || hasAssetTitleHint(rgba,stride,bounds))return true;
    this.next=now+0.12;
    return false;
  }
  confirmable(){
    const r=this.current;
    return r && !this.identities.isDismissed(r) && !r.error && r.identity?.image && r.identity.raw!=='모두에게' &&
      ['닉네임 미확인','캐릭터 확인 필요'].includes(r.status)?r:null;
  }
  choices(){
    const rows=this.identities.pending(),r=this.confirmable();
    if(r)rows.push(this.identities.choice('current/'+r.identity.key,r));
    return rows;
  }
  update(ptr,w,h,now,reset,readCharacter,onStorageShards,capturedAt){
    if(reset)this.clear();
    if(now<this.next && !this.ready)return this.current;
    const source=this.reader.locate(ptr,w,h);
    if(source!==this.source){
      this.clear();this.source=source;
    }
    // Clipped or obscured titles still get a periodic unconditional search.
    this.fullSearchAt=now+1.05;
    const scanDue=now>=this.next;
    if(scanDue)this.next=now+(source ? 0.25 : 0.35);
    if(!source)return null;
    if(this.ready){
      const {r,at}=this.ready;this.ready=null;
      if(now-at<=12 && !r.error){
        const owner=source===2 && this.identities.matchHud(r.identity);
        const key=JSON.stringify([r.wallet,r.points,r.walletShards,owner?.id??[r.identity?.key,r.identity?.raw]]);
        r.sampledAt=at;r.visitId=this.visitId;
        const settled=source===1 || this.previous===key;this.previous=key;
        const status=settled?this.identities.observe(r):'두 번째 판독 대기';
        this.current={...r,status,settled};
      }else{
        this.previous=null;
        if(now-at<=12)this.identities.preview(r);
        this.current={...r,status:r.error?'판독 미확인':'오래된 판독'};
      }
    }
    const confirmInventory=source===2 && this.current?.status==='두 번째 판독 대기';
    if(!this.busy && (now>=this.nextBalance || (scanDue && confirmInventory))){
      this.nextBalance=now+0.75;
      const generation=this.generation,snapshot=this.reader.capture(source,ptr,w,h,readCharacter);
      snapshot.coverage=this.coverage;
      if(source===1 && snapshot.walletShards!=null)onStorageShards?.(snapshot.walletShards);
      this.busy=true;
      this.reader.read(snapshot).then(r=>{
        if(generation===this.generation)this.ready={r:{...r,capturedAt},at:now};
      }).catch(()=>{
        if(generation===this.generation)this.ready={r:{source:source===1?'storage':'inventory',error:true},at:now};
      }).finally(()=>{this.busy=false;});
    }else if(scanDue && source===1){
      const quantity=this.reader.storageInventoryQuantity();
      if(quantity!=null)onStorageShards?.(quantity);
    }
    this.current??={source:source===1?'storage':'inventory',status:'판독 중'};
    return this.current;
  }
}

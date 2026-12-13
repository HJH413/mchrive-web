function assetSimilarity(wasm,cv,left,right){
    if(!left || !right)return 0;
    if(left===right)return 1;
    const a=Uint8Array.from(atob(left),c=>c.charCodeAt(0)),b=Uint8Array.from(atob(right),c=>c.charCodeAt(0));
    if(Math.min(a.length,b.length)/Math.max(a.length,b.length)<.94)return 0;
    const mem=new AssetMemory(wasm),owned=[];
    function matrix(data){
      const mat=new cv.Mat(24,data.length/24,cv.CV_32F);owned.push(mat);
      mat.data32F.set(Float32Array.from(data,x=>x/255));return mat;
    }
    try{
      const first=matrix(a),second=matrix(b),scaled=new cv.Mat();owned.push(scaled);
      cv.resize(second,scaled,new cv.Size(first.cols,24),0,0,cv.INTER_AREA);
      for(const m of [first,scaled])cv.GaussianBlur(m,m,new cv.Size(3,3),.65,.65,cv.BORDER_DEFAULT);
      return wasm.asset_identity_score(mem.bytes(new Uint8Array(first.data32F.buffer,first.data32F.byteOffset,first.data32F.byteLength)),
        mem.bytes(new Uint8Array(scaled.data32F.buffer,scaled.data32F.byteOffset,scaled.data32F.byteLength)),first.cols);
    }finally{for(const mat of owned)mat.delete();mem.close();}
  }

class AssetIdentities{
  constructor(db,wasm,cv){
    this.db=db;this.wasm=wasm;this.cv=cv;
    db.exec('CREATE TABLE IF NOT EXISTS capture_identity(id INTEGER PRIMARY KEY CHECK(id=1), document TEXT NOT NULL)');
  }
  load(){
    const row=this.db.selectObject('SELECT document FROM capture_identity WHERE id=1');
    return row?JSON.parse(row.document):{characters:[],pending:[]};
  }
  change(fn){
    let result;
    this.db.transaction(()=>{
      const doc=this.load(),before=JSON.stringify(doc);result=fn(doc);
      const after=JSON.stringify(doc);
      if(after!==before)this.db.exec({sql:'INSERT OR REPLACE INTO capture_identity VALUES(1,?)',bind:[after]});
    });
    return result;
  }
  similar(left,right){return assetSimilarity(this.wasm,this.cv,left,right);}
  resolve(chars,id){
    if(!id || id.raw==='모두에게')return null;
    const scores=chars.map(c=>Math.max(0,...c.visuals.map(v=>this.similar(id.visual,v))));
    const ordered=scores.map((score,i)=>({score,i})).sort((a,b)=>b.score-a.score);
    if(ordered[0]?.score>=.97 && ordered[0].score-(ordered[1]?.score??0)>=.035)return chars[ordered[0].i];
    if(id.ink){
      // Video chroma can alter the original HSV mask. Require agreement across both
      // representations of the same character and a unique high-confidence luminance match.
      const ink=chars.map((c,i)=>({i,score:Math.max(0,...(c.inks??[]).map(v=>this.similar(id.ink,v)))})).sort((a,b)=>b.score-a.score);
      const top=ink[0];
      if(top?.score>=.99 && top.score-(ink[1]?.score??0)>=.035 && scores[top.i]>=.92
          && scores[top.i]-Math.max(0,...scores.filter((_,i)=>i!==top.i))>=.035)return chars[top.i];
    }
    const matches=chars.filter(c=>c.keys.includes(id.key) || (id.name && (c.name===id.name || c.aliases.includes(id.name))));
    return matches.length===1?matches[0]:null;
  }
  same(a,b){return (a.name && a.name===b.name) || (a.key && a.key===b.key) || this.similar(a.visual,b.visual)>=.985;}
  record(c,r){
    const values=c[r.source]??{};
    for(const k of ['bank','wallet','bankShards','walletShards','points']){
      if(k==='bankShards' && r.partialBankShards && values[k]>r[k])continue;
      if(r[k]!=null)values[k]=r[k];
    }
    c[r.source]=values;
  }
  matchHud(evidence){
    if(!evidence || evidence.raw==='모두에게')return null;
    if(evidence.manualCharacterId){
      return this.candidates.find(c=>c.id===evidence.manualCharacterId)??null;
    }
    const exact=this.candidates.filter(c=>c.keys.includes(evidence.key));
    if(exact.length)return exact.length===1?exact[0]:null;
    const found=this.resolve(this.candidates,evidence);
    if(found || !evidence.contrast)return found;
    const scores=this.candidates.map(c=>({c,score:Math.max(0,...(c.contrasts??[])
      .filter(ref=>ref.length===evidence.contrast.length)
      .map(ref=>this.similar(evidence.contrast,ref)))})).sort((a,b)=>b.score-a.score);
    const best=scores[0];
    return best?.score>=.97 && best.score-(scores[1]?.score??0)>=.035?best.c:null;
  }
  matchReading(characters,r){
    const character=this.candidates?this.matchHud(r.identity):this.resolve(characters,r.identity);
    if(character)r.confirmed={name:character.name,account:character.ledger??character.account};
    return character && (characters.find(c=>c.name===character.name && c.account===character.account)??character);
  }
  preview(r){
    if(r.identity && r.identity.raw!=='모두에게')this.matchReading(this.load().characters,r);
  }
  observe(r){
    const id=r.identity;
    if(!id || id.raw==='모두에게' || r.error)return '닉네임 미확인';
    return this.change(doc=>{
      const character=this.matchReading(doc.characters,r);
      if(character){
        if(doc.characters.includes(character))this.record(character,r);
        if(r.source==='storage')doc.pending=doc.pending.filter(p=>!this.same(p.reading.identity,id));
        return character.account+' · '+character.name;
      }
      if(this.isDismissed(r))return '제외됨';
      if(!id.name)return '닉네임 미확인';
      if(r.source==='inventory')return '캐릭터 확인 필요';
      const existing=doc.pending.find(p=>this.same(p.reading.identity,id));
      doc.pending=doc.pending.filter(p=>!this.same(p.reading.identity,id));
      doc.pending.push({id:existing?.id??crypto.randomUUID(),reading:r});
      return '확인 대기';
    });
  }
  confirm(id,account,name,current=null){
    account=account.trim();name=name.trim();
    const mem=new AssetMemory(this.wasm);
    try{if(!account || account.length>50 || !this.wasm.asset_nickname(mem.text(name),false))throw Error('계정 이름과 닉네임을 확인하세요.');}
    finally{mem.close();}
    return this.change(doc=>{
      const live=current && current.identity?.image && current.identity.raw!=='모두에게' && id==='current/'+current.identity.key;
      const pending=live?{reading:current}:doc.pending.find(p=>p.id===id);
      if(!pending)throw Error('이미 처리된 감지 기록입니다.');
      const identity=pending.reading.identity;
      let c=doc.characters.find(c=>c.account===account && c.name===name);
      if(!c){c={account,name,aliases:[],keys:[],visuals:[]};doc.characters.push(c);}
      const related=doc.pending.filter(p=>this.same(p.reading.identity,identity));
      const confirmed=live?[...related,pending]:related;
      for(const {reading} of confirmed){
        const {key,visual,name:alias}=reading.identity;
        if(key && !c.keys.includes(key))c.keys.push(key);
        if(visual && !c.visuals.includes(visual))c.visuals.push(visual);
        if(alias && alias!==name && !c.aliases.includes(alias))c.aliases.push(alias);
        this.record(c,reading);
      }
      doc.pending=doc.pending.filter(p=>!related.includes(p));return account+' · '+name;
    });
  }
  isDismissed(r){return !!r.identity && this.dismissedVisit===r.visitId && this.dismissed?.some(id=>this.same(id,r.identity));}
  dismiss(id,current){
    this.change(doc=>{
      const saved=doc.pending.find(p=>p.id===id);
      const reading=saved?.reading??(id==='current/'+current?.identity?.key?current:null);
      if(!reading)return;
      if(reading.visitId && reading.visitId===current?.visitId){
        if(this.dismissedVisit!==reading.visitId)this.dismissed=[];
        this.dismissedVisit=reading.visitId;
        (this.dismissed??=[]).push(reading.identity);
      }
      doc.pending=doc.pending.filter(p=>p.id!==id);
    });
  }
  choice(id,r){return {id,name:r.identity.name,image:r.identity.image,at:r.capturedAt,wallet:r.wallet,bank:r.bank,walletShards:r.walletShards,bankShards:r.bankShards};}
  pending(){return this.load().pending.map(p=>this.choice(p.id,p.reading));}
}

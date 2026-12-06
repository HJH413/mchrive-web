import {floatingMeter} from './floating-meter.js';
import {defaults} from './alert-settings.js';

// The shared desktop shell reads timer settings even when it displays journals only.
export async function alertControls(){
  const config=defaults();
  config.enabled=false;
  config.popups=false;
  for(const rule of Object.values(config.rules))rule.enabled=false;
  const settingsEvents=new EventTarget();
  const owner=window.frameElement?.id==='browser-services'?parent:window;
  let popup,opening=false;
  async function positionBanner(){
    if(popup&&!popup.closed){popup.close();return;}
    if(opening)return;
    if(!owner.documentPictureInPicture)throw Error('이 브라우저에서는 보스 전투창을 열 수 없습니다.');
    opening=true;
    try{
      const win=await owner.documentPictureInPicture.requestWindow({width:560,height:198});
      popup=win;
      const doc=win.document;
      doc.title='메카이브 보스 전투창';doc.documentElement.lang='ko';
      for(const style of document.querySelectorAll('style'))doc.head.append(style.cloneNode(true));
      doc.body.className='alert-window';
      const header=doc.createElement('header');header.textContent='보스 전투';
      const meter=floatingMeter(doc,owner);
      meter.panel.style.display='block';doc.body.append(header,meter.panel);
      meter.update();owner.addEventListener('mchrive-meter-frame',meter.update);
      win.addEventListener('pagehide',()=>{
        owner.removeEventListener('mchrive-meter-frame',meter.update);
        if(popup===win)popup=null;
        settingsEvents.dispatchEvent(new Event('change'));
      },{once:true});
      settingsEvents.dispatchEvent(new Event('change'));
    }finally{opening=false;}
  }
  return {
    settingsEvents,config:()=>config,
    clock:t=>({status:'ready',remaining:t.duration}),timers:()=>[],
    options:()=>({runeEnabled:false,stopEnabled:false,checkPreset:false}),
    isBannerOpen:()=>!!popup&&!popup.closed,frame(){},missing(){},stop(){},assetReading(){},settled(){},
    update:async()=>{},play(){},silence(){},preview(){},positionBanner,timer(){}
  };
}

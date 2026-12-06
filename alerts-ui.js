import {defaults} from './alert-settings.js';

// The shared desktop shell reads timer settings even when it displays journals only.
export async function alertControls(){
  const config=defaults();
  config.enabled=false;
  config.popups=false;
  for(const rule of Object.values(config.rules))rule.enabled=false;
  return {
    settingsEvents:new EventTarget(),config:()=>config,
    clock:t=>({status:'ready',remaining:t.duration}),timers:()=>[],
    options:()=>({runeEnabled:false,stopEnabled:false,checkPreset:false}),
    isBannerOpen:()=>false,frame(){},missing(){},stop(){},assetReading(){},settled(){},
    update:async()=>{},play(){},silence(){},preview(){},positionBanner(){},timer(){}
  };
}

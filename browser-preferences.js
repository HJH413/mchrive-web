import {profileName} from './profile-key.js';
import {recordingSettings} from './recording-format.js';
const key=profileName('browser-controls');
export function readBrowserSettings(){
  let opts;
  try{opts=JSON.parse(localStorage.getItem(key));}catch{}
  return {recording:recordingSettings(opts?.recording),notifications:opts?.notifications===true,resources:opts?.resources!==false,
    fps:Number.isInteger(opts?.fps)&&opts.fps>=5&&opts.fps<=60?opts.fps:null};
}
export function storeBrowserSettings(id,opts){localStorage.setItem(profileName('browser-controls',id),JSON.stringify(opts));}
export function change(patch){localStorage.setItem(key,JSON.stringify({...readBrowserSettings(),...patch}));}

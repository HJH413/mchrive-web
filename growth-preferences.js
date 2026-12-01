import {generation,profileName} from './profile-store.js';
import {isGrowthPreference as growthPreference} from './growth-format.js';
const prefix=id=>profileName('growth-ui',id)+'/';
export const preferences={
  getItem:key=>localStorage.getItem(prefix(generation)+key),
  setItem:(key,value)=>{if(growthPreference(key))localStorage.setItem(prefix(generation)+key,value);}
};
export function savedPreferences(){
  return Object.fromEntries(Object.keys(localStorage).filter(k=>k.startsWith(prefix(generation))).map(k=>[k.slice(prefix(generation).length),localStorage.getItem(k)]));
}
export function stagePreferences(id,values){
  for(const [key,value] of Object.entries(values??{}))if(growthPreference(key)&&typeof value==='string')localStorage.setItem(prefix(id)+key,value);
}

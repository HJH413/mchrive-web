// Only notify our same-origin host. Standalone tools have no collector.
export function reportFeature(detail){
  if(typeof window!=='undefined'&&window.frameElement?.id==='browser-services'){
    window.parent.dispatchEvent(new CustomEvent('mchrive-feature',{detail}));
  }
}

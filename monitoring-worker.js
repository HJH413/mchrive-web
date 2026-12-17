importScripts('pendant.js','timed-icons.js');
async function createMonitoring(){
  const {BuffTracker}=await import('./buff-tracker.js');
  return new TimedIcons(new BuffTracker());
}

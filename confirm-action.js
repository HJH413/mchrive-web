// Tools embedded in the web shell use its React confirmation host.
export function confirmAction(message){
  return new Promise(resolve=>{
    const owner=window.frameElement?.id==='browser-services'?window.parent:window;
    const request=new CustomEvent('mchrive-confirm-action',{detail:{message,resolve},cancelable:true});
    if(!owner.dispatchEvent(request))return;

    // Direct access to tools.html has no React shell.
    const dialog=document.getElementById('tools-confirm');
    if(dialog.open){resolve(false);return;}
    dialog.querySelector('p').textContent=message;
    dialog.addEventListener('close',()=>resolve(dialog.returnValue==='confirm'),{once:true});
    dialog.returnValue='';
    dialog.showModal();
  });
}

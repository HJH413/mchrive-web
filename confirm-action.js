// Tools embedded in the web shell use its React confirmation host.
export function confirmAction(message,details={}){
  return new Promise(resolve=>{
    const owner=window.frameElement?.id==='browser-services'?window.parent:window;
    const request=new CustomEvent('mchrive-confirm-action',{detail:{message,details,resolve},cancelable:true});
    if(!owner.dispatchEvent(request))return;

    // Direct access to tools.html has no React shell.
    const dialog=document.getElementById('tools-confirm');
    if(dialog.open){resolve(false);return;}
    dialog.dataset.danger=String(!!details.danger);
    dialog.querySelector('h2').textContent=details.title??'작업 확인';
    dialog.querySelector('button[value=confirm]').textContent=details.confirmLabel??'확인';
    const record=dialog.querySelector('.action-confirm-record');
    record.hidden=!details.value;
    record.querySelector('span').textContent=details.label??'';
    record.querySelector('strong').textContent=details.value??'';
    const stats=record.querySelector('dl');
    stats.replaceChildren();
    for(const [label,value] of details.stats??[]){
      const group=document.createElement('div');
      for(const [tag,text] of [['dt',label],['dd',value]]){
        const node=document.createElement(tag);
        node.textContent=text;group.append(node);
      }
      stats.append(group);
    }
    dialog.querySelector('p').textContent=message;
    dialog.addEventListener('close',()=>resolve(dialog.returnValue==='confirm'),{once:true});
    dialog.returnValue='';
    dialog.showModal();
    dialog.scrollTop=0;
  });
}

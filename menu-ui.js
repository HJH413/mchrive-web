import {defaultOrder,menus,menuPreferences,orderKey,zoomKey} from './menu-format.js';
import {generation,profileName,readProfile} from './profile-store.js';

export function savedMenu(){
  return menuPreferences({[orderKey]:localStorage.getItem(profileName(orderKey)),[zoomKey]:localStorage.getItem(profileName(zoomKey))});
}
export function stageMenu(id,value){
  localStorage.setItem(profileName(orderKey,id),JSON.stringify(value.webOrder??value.order));
  localStorage.setItem(profileName(zoomKey,id),String(value.zoom));
}
export async function menuControls(byId){
  // Older restored profiles retain their original EXE UI settings.
  if(generation&&localStorage.getItem(profileName(orderKey))===null&&localStorage.getItem(profileName(zoomKey))===null){
    const original=(await readProfile('restore'))?.settings?.['ui-state.json'];
    if(original)stageMenu(generation,menuPreferences(original));
  }
  let {order}=savedMenu(),selected='home';
  const nav=byId('main-menu'),list=byId('menu-order');
  function visit(id){
    const [page,,target]=menus.flatMap(group=>group.pages).find(([page])=>page===id);
    selected=page;
    for(const link of nav.querySelectorAll('button'))link.setAttribute('aria-current',link.dataset.page===page?'location':'false');
    const section=byId(target);
    if(section instanceof HTMLDetailsElement)section.open=true;
    section.tabIndex=-1;section.scrollIntoView({block:'start'});section.focus({preventScroll:true});
  }
  function saveOrder(next){
    order=next;localStorage.setItem(profileName(orderKey),JSON.stringify(order));renderMenu();
  }
  function renderMenu(){
    nav.replaceChildren();list.replaceChildren();
    order.forEach((id,i)=>{
      const group=menus.find(g=>g.id===id),links=document.createElement('div'),li=document.createElement('li');
      links.setAttribute('role','group');links.setAttribute('aria-label',group.title);
      for(const [page,name] of group.pages){
        const button=document.createElement('button');button.type='button';button.textContent=name;button.dataset.page=page;
        button.setAttribute('aria-current',selected===page?'location':'false');button.onclick=()=>visit(page);links.append(button);
      }
      nav.append(links);
      const label=document.createElement('span');label.textContent=group.title;li.append(label);
      for(const [offset,direction,symbol] of [[-1,'위로','↑'],[1,'아래로','↓']]){
        const move=document.createElement('button'),next=i+offset;
        const name=group.title+' '+direction+' 이동';
        move.type='button';move.textContent=symbol;move.setAttribute('aria-label',name);
        move.disabled=next<0||next>=order.length;
        move.onclick=()=>{
          const updated=order.slice();[updated[i],updated[next]]=[updated[next],updated[i]];
          saveOrder(updated);
          const same=list.querySelector('[aria-label="'+name+'"]');
          (same.disabled?same.parentElement.querySelector('button:enabled'):same).focus();
        };
        li.append(move);
      }
      list.append(li);
    });
  }
  byId('menu-reset').onclick=()=>saveOrder(defaultOrder.slice());
  window.addEventListener('storage',e=>{
    if(e.key===profileName(orderKey)){
      order=savedMenu().order;renderMenu();
    }
  });
  function home(){
    selected='home';byId('home-panel').open=true;
    byId('general-settings').open=false;renderMenu();window.scrollTo(0,0);
  }
  new ResizeObserver(([entry])=>{document.documentElement.style.setProperty('--menu-height',(entry.borderBoxSize[0].blockSize+6)+'px');}).observe(nav);
  home();
  return home;
}

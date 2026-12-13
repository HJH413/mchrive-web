history.scrollRestoration='manual';
document.querySelector('#notice-copy').textContent=globalThis.mchriveUsageNotice;
await import('./app.js');
document.querySelector('#monitoring').hidden=false;
window.scrollTo(0,0);

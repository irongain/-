const CACHE='field-board-static-v3';
const ASSETS=['./','./index.html','./style.css?v=3','./app.js?v=3','./manifest.webmanifest?v=3','./icon-192.png','./icon-512.png'];
self.addEventListener('install',e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(ASSETS)).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('field-board-static-')&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{
 if(e.request.method!=='GET'||new URL(e.request.url).origin!==self.location.origin)return;
 const u=new URL(e.request.url);
 if(!ASSETS.some(a=>new URL(a,self.location.href).pathname===u.pathname))return;
 e.respondWith(fetch(e.request).catch(async()=>{
  const c=await caches.open(CACHE),cached=await c.match(e.request);
  if(cached)return cached;
  if(e.request.mode==='navigate')return (await c.match('./'))||Response.error();
  return Response.error();
 }));
});

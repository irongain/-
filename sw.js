/* Versioned static shell. User records are held in IndexedDB/localStorage,
   which are deliberately not touched by a service-worker upgrade. */
const SW_VERSION=5;
const ROOT=new URL('./',self.location.href);
const CACHE_PREFIX='field-board-static:'+self.registration.scope+':';
const CACHE=CACHE_PREFIX+'v'+SW_VERSION;
const INDEX='index.html?v='+SW_VERSION;
const STATIC_ASSETS=[INDEX,'style.css?v='+SW_VERSION,'app.js?v='+SW_VERSION,'manifest.webmanifest?v='+SW_VERSION,'icon-192.png','icon-512.png'];
const absolute=path=>new URL(path,ROOT).href;
const htmlPaths=new Set([ROOT.pathname,new URL('index.html',ROOT).pathname]);
const assetPaths=new Set(STATIC_ASSETS.map(path=>new URL(path,ROOT).pathname));
const versionPath=new URL('version.json',ROOT).pathname;
self.addEventListener('install',event=>event.waitUntil((async()=>{
 const cache=await caches.open(CACHE);
 await cache.addAll(STATIC_ASSETS.map(path=>new Request(absolute(path),{cache:'reload'})));
 // Do not switch the offline shell until its HTML and JS match this release.
 const index=await cache.match(absolute(INDEX)), script=await cache.match(absolute('app.js?v='+SW_VERSION));
 if(!index||!script)throw Error('Missing application shell');
 const html=await index.clone().text(), js=await script.clone().text();
 if(!html.includes('name="board-version" content="'+SW_VERSION+'"')||!js.includes('const APP_VERSION='+SW_VERSION+';'))throw Error('Release is still being published');
 await cache.put(ROOT.href,index.clone());
 await self.skipWaiting();
})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
 // CacheStorage is origin-wide, so delete only releases belonging to this app's scope.
 const keys=await caches.keys();
 await Promise.all(keys.filter(key=>key.startsWith(CACHE_PREFIX)&&key!==CACHE).map(key=>caches.delete(key)));
 await self.clients.claim();
})()));
self.addEventListener('fetch',event=>{
 const req=event.request,url=new URL(req.url);
 if(req.method!=='GET'||url.origin!==ROOT.origin||!url.pathname.startsWith(ROOT.pathname))return;
 // The update marker and release verification always require a real network
 // response. Never return an offline HTML file for a version check.
 if(url.pathname===versionPath||(htmlPaths.has(url.pathname)&&req.mode!=='navigate')){
  event.respondWith(fetch(req,{cache:'no-store'}));return;
 }
 if(req.mode==='navigate'&&htmlPaths.has(url.pathname)){
  event.respondWith((async()=>{
   try{const response=await fetch(req,{cache:'no-store'});if(response.ok)return response;throw Error('Page unavailable')}
   catch{const cache=await caches.open(CACHE);return (await cache.match(ROOT.href))||Response.error()}
  })());return;
 }
 if(!assetPaths.has(url.pathname))return;
 // Only the exact current-version assets are served from this release's cache.
 // A newer HTML revision requesting a new script number goes to the network.
 event.respondWith((async()=>{
  const cache=await caches.open(CACHE);
  const cached=await cache.match(req);
  if(cached)return cached;
  return fetch(req,{cache:'no-store'});
 })());
});

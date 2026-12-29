// Offline fallback caches the public shell only, never APIs, maps or accounts.
const version='yatrika-offline-v2';
const shell=['/offline.html','/assets/guide.css','/assets/appearance.css','/assets/appearance.js','/assets/offline.js','/assets/yatrika.svg','/fonts/OggText-Medium.woff2','/manifest.webmanifest'];
self.addEventListener('install',e=>e.waitUntil(caches.open(version).then(cache=>cache.addAll(shell))));
self.addEventListener('activate',e=>e.waitUntil((async()=>{
  for(const key of await caches.keys())if(key.startsWith('yatrika-offline-')&&key!==version)await caches.delete(key);
  await self.clients.claim();
})()));
self.addEventListener('fetch',e=>{
  const r=e.request,url=new URL(r.url);
  if(r.method!=='GET'||url.origin!==location.origin||url.pathname.startsWith('/api/'))return;
  if(r.mode==='navigate'){
    e.respondWith(fetch(r).catch(()=>caches.match('/offline.html')));
  }else if(shell.includes(url.pathname)){
    e.respondWith(fetch(r).catch(()=>caches.match(url.pathname)));
  }
});

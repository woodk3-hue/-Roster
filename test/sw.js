// Offline support for Shift Roster.
// The page and the app's own code (.html, .js, .css on this site) are fetched network-first so updates
// show up straight away, with the cached copy used when there is no signal. Icons, the manifest and the libraries loaded from CDNs
// (Firebase, pdf.js, pako) are served from the cache once they have been fetched once.
// The real app and the test copy (/test/) share one website, so each keeps its own cache
const PREFIX=/\/test\//.test(self.location.pathname)?'shift-roster-test-v':'shift-roster-v';
const CACHE=PREFIX+'41';
const CORE=['./','./index.html','./css/app.css','./manifest.json','./icon-192.png','./icon-512.png'];

self.addEventListener('install',function(e){
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then(function(c){ return c.addAll(CORE); }).catch(function(){}));
});

self.addEventListener('activate',function(e){
  e.waitUntil(caches.keys().then(function(keys){
    return Promise.all(keys.filter(function(k){ return k.indexOf(PREFIX)===0&&k!==CACHE; }).map(function(k){ return caches.delete(k); }));
  }).then(function(){ return self.clients.claim(); }));
});

function isLibrary(url){
  return /^https:\/\/(www\.gstatic\.com\/firebasejs|cdnjs\.cloudflare\.com\/ajax\/libs|cdn\.jsdelivr\.net\/npm\/@supabase)\//.test(url);
}

self.addEventListener('fetch',function(e){
  const req=e.request;
  if(req.method!=='GET') return;
  const url=req.url;
  // Pages: network first, cached copy when offline
  if(req.mode==='navigate'){
    e.respondWith(fetch(req).then(function(res){
      const copy=res.clone();
      caches.open(CACHE).then(function(c){ c.put('./index.html',copy); });
      return res;
    }).catch(function(){ return caches.match('./index.html'); }));
    return;
  }
  // The app's own code (.html, .js, .css on this site): network first, checked with the server so a
  // short-lived browser copy is never used; the cached copy only when offline. Keeps the page and its
  // files on the same release.
  if(url.indexOf(self.location.origin)===0&&/\.(html|js|css)$/.test(new URL(url).pathname)){
    e.respondWith(fetch(req,{cache:'no-cache'}).then(function(res){
      if(res&&res.ok){ const copy=res.clone(); caches.open(CACHE).then(function(c){ c.put(req,copy); }); }
      return res;
    }).catch(function(){
      return caches.match(req).then(function(hit){ return hit||caches.match(req,{ignoreSearch:true}); });
    }));
    return;
  }
  // Other same-site files (icons, manifest) and CDN libraries: cache first, then network (and remember it)
  if(url.indexOf(self.location.origin)===0||isLibrary(url)){
    e.respondWith(caches.match(req).then(function(hit){
      return hit||fetch(req).then(function(res){
        if(res&&(res.ok||res.type==='opaque')){ const copy=res.clone(); caches.open(CACHE).then(function(c){ c.put(req,copy); }); }
        return res;
      });
    }));
  }
  // Everything else (Firebase database traffic etc.) goes straight to the network
});

// Phone notifications (only for people who turned them on in Settings → Notifications)
self.addEventListener('push',function(e){
  let d={}; try{ d=e.data?e.data.json():{}; }catch(err){ d={body:e.data?e.data.text():''}; }
  e.waitUntil(self.registration.showNotification(d.title||'Shift Roster',{
    body:d.body||'',icon:'./icon-192.png',badge:'./badge-96.png',tag:d.tag||undefined,renotify:!!d.tag,
    data:{url:d.url||self.registration.scope}
  }));
});
self.addEventListener('notificationclick',function(e){
  e.notification.close();
  const url=(e.notification.data&&e.notification.data.url)||self.registration.scope;
  e.waitUntil(self.clients.matchAll({type:'window',includeUncontrolled:true}).then(function(list){
    for(const c of list){
      if(c.url.indexOf(self.registration.scope)===0&&'focus' in c){ c.postMessage({type:'open-url',url:url}); return c.focus(); }
    }
    return self.clients.openWindow(url);
  }));
});

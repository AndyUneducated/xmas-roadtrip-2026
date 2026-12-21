// 联网时永远取最新；断网时用上次存下的。行程页和天气接口都走这条规则。
const CACHE = 'trip-v4';
const SHELL = ['./', 'index.html', 'style.css', 'data.js', 'app.js'];
// 本站文件存缓存时去掉 ?v= 版本号，断网时才能对得上。
const key = req => { const u = new URL(req.url); if (u.origin === location.origin) { u.search = ''; return u.href; } return req; };
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  e.respondWith(
    fetch(e.request).then(res => {
      if (res.ok || res.type === 'opaque') { const copy = res.clone(); caches.open(CACHE).then(c => c.put(key(e.request), copy)); }
      return res;
    }).catch(() => caches.match(key(e.request)))
  );
});

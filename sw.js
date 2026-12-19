// Offline shell and push notifications. tools/bump-version.sh updates the ?v= tags.
const VERSION = '?v=202612191733';
const CACHE = 'pckt-' + VERSION.slice(3);
const ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/pckt.css?v=202612191733',
  './js/main.js?v=202612191733',
  './js/app.js?v=202612191733',
  './js/config.js?v=202612191733',
  './js/data.js?v=202612191733',
  './js/detail.js?v=202612191733',
  './js/push.js?v=202612191733',
  './js/scope.js?v=202612191733',
  './js/sky.js?v=202612191733',
  './js/store.js?v=202612191733',
  './js/trace.js?v=202612191733',
  './js/ar.js?v=202612191733',
  './js/orient.js?v=202612191733',
  './js/views.js?v=202612191733',
  './vendor/leaflet/leaflet.js',
  './vendor/leaflet/leaflet.css',
  './vendor/fonts/DejaVuSansMono.woff2',
  './vendor/fonts/DejaVuSansMono-Bold.woff2',
  './assets/mark.svg',
  './assets/icon-192.png',
  './assets/apple-touch-icon.png',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith('pckt-') && k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { title: 'Picket', body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(d.title || 'Picket', {
    body: d.body || '',
    tag: d.tag || undefined,
    icon: 'assets/icon-192.png',
    badge: 'assets/icon-192.png',
    data: { url: d.url || './' },
  }));
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil((async () => {
    const url = (e.notification.data && e.notification.data.url) || './';
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of all) {
      if ('focus' in c) { c.postMessage({ type: 'open', url }); return c.focus(); }
    }
    return self.clients.openWindow(url);
  })());
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;     // feeds, tiles and photos go straight to the network

  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req, { cache: 'no-cache' })
        .then(res => { const copy = res.clone(); caches.open(CACHE).then(c => c.put('./index.html', copy)); return res; })
        .catch(() => caches.match('./index.html'))
    );
    return;
  }
  // the aircraft database changes weekly: network first, cached copy offline
  if (url.pathname.endsWith('/data/alertdb.json')) {
    e.respondWith(fetch(req).then(res => { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); return res; }).catch(() => caches.match(req)));
    return;
  }
  e.respondWith(
    caches.match(req).then(hit => hit || fetch(req).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
      return res;
    }))
  );
});

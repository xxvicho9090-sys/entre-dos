// Entre dos · service worker
const VERSION = '__VERSION__';
const CACHE = 'entre-dos-' + VERSION;
const SHELL = ['/', '/styles.css', '/app.js', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/apple-touch-icon.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)));
});

self.addEventListener('message', e => { if (e.data === 'skip') self.skipWaiting(); });

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

// Interfaz: sale de caché al instante y se refresca por detrás (stale-while-revalidate).
// API: siempre red.
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === location.origin && url.pathname.startsWith('/api/')) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const key = req.mode === 'navigate' ? '/' : req;
    const hit = await cache.match(key);
    const net = fetch(req).then(r => {
      if (r.ok && (url.origin === location.origin || url.host.includes('fonts.g'))) cache.put(key, r.clone());
      return r;
    }).catch(() => hit);
    return hit || net;
  })());
});

self.addEventListener('push', e => {
  let d = {};
  try { d = e.data.json(); } catch { d = { title: 'Entre dos', body: e.data?.text() }; }
  e.waitUntil(self.registration.showNotification(d.title || 'Entre dos', {
    body: d.body || '',
    tag: d.tag,
    renotify: !!d.renotify,
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    data: { url: '/' }
  }));
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (all.length) return all[0].focus();
    return self.clients.openWindow('/');
  })());
});

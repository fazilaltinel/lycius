// Lycius offline support: cache the app shell on install, then serve
// same-origin GET requests cache-first and refresh the cache in the
// background, so the solo game works without a connection.
const CACHE = 'lycius-v1';
const SHELL = ['/', '/index.html', '/manifest.webmanifest', '/brand/lycius-favicon.svg', '/brand/lycius-mark.svg', '/brand/lycius-horizontal.svg', '/brand/icon-192.png', '/brand/icon-512.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  // Audio streams in byte ranges: let the browser handle those directly.
  if (req.headers.has('range') || req.url.includes('/audio/')) return;
  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const cached = await cache.match(req);
      const fresh = fetch(req)
        .then((res) => {
          if (res.ok) cache.put(req, res.clone());
          return res;
        })
        .catch(() => cached);
      return cached || fresh;
    }),
  );
});

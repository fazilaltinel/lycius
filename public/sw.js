// Lycius offline support.
// - The page itself is loaded fresh when online (so every update shows on the
//   first visit) and from the cache when offline.
// - Build files under /assets/ have the content hash in their names and never
//   change: served from the cache once stored.
// - Everything else (models, icons) is served from the cache and refreshed in
//   the background.
// Audio is left to the browser (it streams in byte ranges).
const CACHE = 'lycius-v2';
const SHELL = ['/', '/index.html', '/manifest.webmanifest', '/brand/lycius-favicon.svg', '/brand/lycius-mark.svg', '/brand/lycius-horizontal.svg', '/brand/icon-192.png', '/brand/icon-512.png'];
/** How long to wait for the network before falling back to the cached page. */
const PAGE_TIMEOUT_MS = 4000;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

/** Network first, cache as the fallback (and refreshed with every good answer). */
async function networkFirst(req) {
  const cache = await caches.open(CACHE);
  try {
    const res = await Promise.race([
      fetch(req),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), PAGE_TIMEOUT_MS)),
    ]);
    if (res.ok) cache.put(req, res.clone());
    return res;
  } catch {
    return (await cache.match(req)) ?? (await cache.match('/')) ?? Response.error();
  }
}

/** Cache first; fetch and store on a miss. For files that never change. */
async function cacheFirst(req) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) cache.put(req, res.clone());
  return res;
}

/** Cache first, refreshed in the background for next time. */
async function staleWhileRevalidate(req) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(req);
  const fresh = fetch(req)
    .then((res) => {
      if (res.ok) cache.put(req, res.clone());
      return res;
    })
    .catch(() => cached);
  return cached || fresh;
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  if (req.headers.has('range') || url.pathname.startsWith('/audio/')) return;
  if (req.mode === 'navigate' || url.pathname === '/' || url.pathname === '/index.html' || url.pathname === '/manifest.webmanifest') {
    event.respondWith(networkFirst(req));
  } else if (url.pathname.startsWith('/assets/')) {
    event.respondWith(cacheFirst(req));
  } else {
    event.respondWith(staleWhileRevalidate(req));
  }
});

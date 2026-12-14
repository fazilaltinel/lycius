// Vite fills in the revision and the actual production asset names.
const CACHE = 'lycius-v3-__REVISION__';
const BUILD_FILES = /* BUILD_FILES */ [];
const SHELL = ['/index.html', '/manifest.webmanifest', '/brand/lycius-favicon.svg', '/brand/apple-touch-icon.png', '/brand/lycius-app-icon.svg',
  '/brand/lycius-horizontal.svg', '/brand/icon-192.png', '/brand/icon-512.png'];
const PAGE_TIMEOUT_MS = 4000;

// Install the whole release together so an offline match can use a map,
// worker or animal that the first online session never requested.
async function install() {
  const cache = await caches.open(CACHE);
  const requests = [...SHELL, ...BUILD_FILES].map(path =>
    new Request(path, { cache: path.startsWith('/assets/') ? 'default' : 'no-cache' }));
  try {
    await cache.addAll(requests);
  } catch (error) {
    await caches.delete(CACHE);
    throw error;
  }
  await self.skipWaiting();
}

self.addEventListener('install', event => event.waitUntil(install()));

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys => Promise.all(keys
      .filter(k => k !== CACHE && /^lycius-v(1|2|3-[a-f0-9]+)$/.test(k))
      .map(k => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

// Never overwrite the installed page with HTML from a partially downloaded update.
async function page(req) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PAGE_TIMEOUT_MS);
  try {
    const res = await fetch(req, { signal: controller.signal });
    if (res.status < 500) return res;
  } catch {
    // Offline or timed out.
  } finally {
    clearTimeout(timer);
  }
  const cache = await caches.open(CACHE);
  return (await cache.match('/index.html')) ?? Response.error();
}

self.addEventListener('fetch', event => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  if (req.headers.has('range') || url.pathname.startsWith('/audio/')) return;
  if (req.mode === 'navigate') {
    event.respondWith(page(req));
  } else if (BUILD_FILES.includes(url.pathname) || SHELL.includes(url.pathname)) {
    // These static same-origin URLs have one representation. Use the
    // install key even when module fetches send a different Origin header.
    event.respondWith(caches.open(CACHE).then(async cache =>
      (await cache.match(url.pathname, { ignoreVary: true })) ?? fetch(req)));
  }
});

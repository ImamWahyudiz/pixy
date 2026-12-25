// Filled in by postbuild-seo.mjs. File names in /assets/ contain a hash of their content.
const CACHE = 'pixy';
const PRECACHE = ['PRECACHE'];
const ASSETS = new Set(['ASSETS']);
// Some servers send "Vary: Origin", which would make a saved file miss for a different kind of request
const fromCache = (request) => caches.match(request, { ignoreVary: true });

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then(async (cache) => {
      const saved = new Set((await cache.keys()).map((req) => new URL(req.url).pathname));
      const missing = PRECACHE.filter((url) => !url.startsWith('/assets/') || !saved.has(url));
      await cache.addAll(missing.map((url) => new Request(url, { cache: 'no-cache' })));
    })
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.open(CACHE).then(async (cache) => {
      for (const request of await cache.keys()) {
        const { pathname } = new URL(request.url);
        if (pathname.startsWith('/assets/') && !ASSETS.has(pathname)) await cache.delete(request);
      }
      await self.clients.claim();
    })
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    // Every route is the same page, so the saved home page opens any tool offline
    event.respondWith(fetch(request).catch(() => fromCache('/')));
  } else if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      fromCache(request).then(async (saved) => {
        if (saved) return saved;
        const response = await fetch(request);
        if (response.ok) {
          const copy = response.clone();
          event.waitUntil(caches.open(CACHE).then((cache) => cache.put(request, copy)));
        }
        return response;
      })
    );
  } else {
    event.respondWith(fetch(request).catch(async () => (await fromCache(request)) ?? Response.error()));
  }
});

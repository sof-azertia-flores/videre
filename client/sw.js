/* global VERSION, SHELL, self, caches, fetch, URL */
// The build injects a content-addressed list of local fonts, art and bundles.
// Personal data is kept separately. Never cache API responses indiscriminately.
const images = 'videre-private-images';
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(VERSION)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting()),
  );
});
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) {
        if (name.startsWith('videre-shell-') && name !== VERSION) await caches.delete(name);
      }
      await self.clients.claim();
    })(),
  );
});
self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (/^\/api\/books\/[^/]+\/versions\/\d+\/assets\/[\da-f]+$/.test(url.pathname)) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(images);
        const saved = await cache.match(request);
        if (saved && request.mode !== 'navigate') return saved;
        const response = await fetch(request);
        if (response.ok && response.headers.get('Content-Type')?.startsWith('image/')) {
          await cache.put(request, response.clone()).catch(() => {});
        }
        return response;
      })(),
    );
    return;
  }
  const view =
    request.mode === 'navigate' &&
    (/^\/(?:tags|bookmarks)?$/.test(url.pathname) || url.pathname.startsWith('/read/'));
  const asset = view ? '/index.html' : url.pathname;
  if (SHELL.includes(asset)) {
    event.respondWith(
      caches.open(VERSION).then(async (cache) => (await cache.match(asset)) || fetch(request)),
    );
  }
});

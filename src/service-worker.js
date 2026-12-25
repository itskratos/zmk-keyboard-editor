/* Built by vite.config.ts, which fills in the two constants. */
const VERSION = '__VERSION__';
const FILES = __FILES__;

// All sites of a GitHub user share one origin, so only touch caches of this one.
const PREFIX = `zmk-keymap-editor:${self.registration.scope}:`;
const CACHE = PREFIX + VERSION;

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      // Not from the HTTP cache, which may still hold pages of the previous version.
      await cache.addAll(FILES.map((file) => new Request(file, { cache: 'reload' })));
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(names.filter((name) => name.startsWith(PREFIX) && name !== CACHE).map((name) => caches.delete(name)));
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  // GitHub's answers can be private and must be current: never handled, never stored.
  if (request.method !== 'GET' || !request.url.startsWith(self.registration.scope)) return;
  // `Vary` headers, e.g. for `Origin`, make no difference for these files.
  const cached = async () => (await caches.open(CACHE)).match(request, { ignoreSearch: true, ignoreVary: true });
  event.respondWith(
    request.mode === 'navigate'
      ? // Pages: the newest version, or the copy without a connection.
        fetch(request).catch(async () => (await cached()) ?? Response.error())
      : // Everything else has a name that changes with its content.
        cached().then((found) => found ?? fetch(request)),
  );
});

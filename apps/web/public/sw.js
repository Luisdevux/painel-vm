// Service Worker mínimo para PWA instalável — NUNCA faz cache de /api/* nem WebSockets!
const CACHE_NAME = 'vmcontrol-shell-v2';
const MAX_CACHED_ASSETS = 60;

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))),
      )
      .then(() => self.clients.claim()),
  );
});

async function trimCache(cache) {
  const keys = await cache.keys();
  if (keys.length <= MAX_CACHED_ASSETS) return;
  const excess = keys.slice(0, keys.length - MAX_CACHED_ASSETS);
  await Promise.all(excess.map((req) => cache.delete(req)));
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return; // Nunca intercepta/cacheia API

  // Assets imutáveis com hash do Vite (/assets/*): cache-first com limpeza automática de chunks antigos
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(req);
        if (cached) return cached;
        const fresh = await fetch(req);
        if (fresh.ok) {
          await cache.put(req, fresh.clone());
          void trimCache(cache);
        }
        return fresh;
      }),
    );
    return;
  }

  // Ícones estáticos sem hash: stale-while-revalidate
  if (url.pathname === '/favicon.svg' || url.pathname === '/icon-192.png' || url.pathname === '/icon-512.png') {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(req);
        const networkPromise = fetch(req)
          .then((fresh) => {
            if (fresh.ok) cache.put(req, fresh.clone());
            return fresh;
          })
          .catch(() => cached);
        return cached ?? networkPromise;
      }),
    );
  }
});

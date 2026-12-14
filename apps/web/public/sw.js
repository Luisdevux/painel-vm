// Service Worker mínimo para PWA instalável — NUNCA faz cache de /api/*, WebSockets nem páginas HTML!
const CACHE_NAME = 'vmcontrol-shell-v3';
const MAX_CACHED_ASSETS = 120;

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

function isCacheableAssetResponse(res) {
  if (!res || !res.ok || res.type !== 'basic') return false;
  const ct = (res.headers.get('content-type') || '').toLowerCase();
  // Nunca cacheia fallback HTML (index.html ou login proxy) sob URL de asset JS/CSS/imagem
  if (ct.includes('text/html')) return false;
  return true;
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return; // Nunca intercepta/cacheia API

  // Assets imutáveis com hash do Vite (/assets/*): cache-first seguro
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(req);
        if (cached) return cached;
        try {
          const fresh = await fetch(req);
          if (isCacheableAssetResponse(fresh)) {
            await cache.put(req, fresh.clone());
            event.waitUntil(trimCache(cache));
          }
          return fresh;
        } catch {
          return new Response('Offline', { status: 503, statusText: 'Service Unavailable' });
        }
      }),
    );
    return;
  }

  // Ícones estáticos sem hash: stale-while-revalidate com waitUntil
  if (url.pathname === '/favicon.svg' || url.pathname === '/icon-192.png' || url.pathname === '/icon-512.png') {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(req);
        const networkPromise = fetch(req)
          .then((fresh) => {
            if (isCacheableAssetResponse(fresh)) {
              event.waitUntil(cache.put(req, fresh.clone()));
            }
            return fresh;
          })
          .catch(() => cached ?? new Response('', { status: 503 }));
        if (cached) {
          event.waitUntil(networkPromise);
          return cached;
        }
        return networkPromise;
      }),
    );
  }
});

// Service worker: keeps the crawl usable without signal.
//
// - The page and its scripts, styles and pub photos are cached as they are loaded.
// - Map tiles you have looked at are cached too, so the area you've viewed still draws offline.
// - /api is never cached here; the page itself remembers the last scores and queues changes.
const VERSION = 'v1';
const SHELL = `shell-${VERSION}`;
const TILES = `tiles-${VERSION}`;
const MAX_TILES = 1500;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL)
      .then((cache) => cache.addAll(['/', '/manifest.webmanifest', '/icon-192.png']))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((name) => name !== SHELL && name !== TILES).map((name) => caches.delete(name))))
      .then(() => self.clients.claim()),
  );
});

async function trim(cache, max) {
  const keys = await cache.keys();
  // Oldest first: drop the earliest entries once over the limit.
  await Promise.all(keys.slice(0, Math.max(0, keys.length - max)).map((key) => cache.delete(key)));
}

/** Use the cached copy if there is one; otherwise fetch it and keep it. */
async function cacheFirst(request, cacheName, max) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) {
    await cache.put(request, response.clone());
    if (max) trim(cache, max);
  }
  return response;
}

/** Try the network so updates arrive promptly; fall back to the cached copy when offline. */
async function networkFirst(request, cacheName, fallbackUrl) {
  const cache = await caches.open(cacheName);
  try {
    const response = await fetch(request);
    if (response.ok) await cache.put(request, response.clone());
    return response;
  } catch (error) {
    const cached = (await cache.match(request)) ?? (fallbackUrl && (await cache.match(fallbackUrl)));
    if (cached) return cached;
    throw error;
  }
}

// The page sends the URLs it loaded before this worker took control, plus the pub photos,
// so that a first visit is enough to work offline afterwards.
self.addEventListener('message', (event) => {
  if (event.data?.type !== 'keep' || !Array.isArray(event.data.urls)) return;
  event.waitUntil(
    (async () => {
      const shell = await caches.open(SHELL);
      const tiles = await caches.open(TILES);
      for (const href of event.data.urls) {
        try {
          const url = new URL(href);
          const isTile = url.hostname === 'tile.openstreetmap.org';
          if (!isTile && url.origin !== self.location.origin) continue;
          const cache = isTile ? tiles : shell;
          if (await cache.match(href)) continue;
          const response = await fetch(href, isTile ? { mode: 'cors' } : undefined);
          if (response.ok) await cache.put(href, response);
        } catch {
          // Skip anything that can't be fetched right now.
        }
      }
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);

  if (url.hostname === 'tile.openstreetmap.org') {
    event.respondWith(cacheFirst(request, TILES, MAX_TILES));
    return;
  }
  if (url.origin !== self.location.origin) return;

  // Crawl photos never change once uploaded; everything else under /api must be live.
  if (url.pathname.startsWith('/api/')) {
    if (url.pathname.startsWith('/api/photo/')) event.respondWith(cacheFirst(request, SHELL));
    return;
  }

  // Astro's built files have a hash in their name, so a cached copy is always the right one.
  if (url.pathname.startsWith('/_astro/')) {
    event.respondWith(cacheFirst(request, SHELL));
    return;
  }

  event.respondWith(networkFirst(request, SHELL, request.mode === 'navigate' ? '/' : undefined));
});

// sw.js — offline-first service worker for the knowledge-graph PWA.
// Precaches the app shell and the whole dataset (≈20 MB) so everything works offline.

const VERSION = 'kg-pwa-v4-2026-12-30';
const CACHE = VERSION;

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    let files = ['./', './index.html'];
    try {
      const res = await fetch('./data/precache.json', { cache: 'no-store' });
      if (res.ok) {
        const list = await res.json();
        if (Array.isArray(list) && list.length) files = list;
      }
    } catch (e) { /* offline first install: fall back to basic shell */ }
    await Promise.allSettled(
      files.map((u) => cache.add(new Request(u, { cache: 'reload' })).catch(() => {}))
    );
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith('kg-pwa-') && k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) {
      // refresh JSON/code assets quietly when online (stale-while-revalidate)
      const p = url.pathname;
      if (/\.(json|js|css|html|webmanifest)$/.test(p) || p.endsWith('/')) {
        fetch(req).then((res) => { if (res && res.ok) cache.put(req, res.clone()); }).catch(() => {});
      }
      return hit;
    }
    try {
      const res = await fetch(req);
      if (res && res.ok && (res.type === 'basic' || res.type === 'default')) {
        cache.put(req, res.clone()).catch(() => {});
      }
      return res;
    } catch (err) {
      if (req.mode === 'navigate') {
        const fallback = (await cache.match('./index.html')) || (await cache.match('./'));
        if (fallback) return fallback;
      }
      return new Response('离线，且此资源尚未缓存。', {
        status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      });
    }
  })());
});

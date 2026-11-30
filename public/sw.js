'use strict';
const CACHE = 'mbl-public-payment-20261130-v1';
const FILES = ['/index.html', '/event.html', '/format.html', '/requirements.html', '/registration.html', '/gallery.html', '/sponsors.html', '/contact.html', '/privacy.html', '/style.css', '/style-redesign.css', '/design-app.js', '/site.js', '/registration-app.js', '/gallery.js', '/contact.js', '/assets/arena.webp', '/assets/crest.png', '/assets/event-poster.png', '/assets/MBL-Season-1.ics', '/assets/mbl-logo.png', '/assets/mbl-promo-landscape.jpg', '/assets/mbl-season-1-poster.jpg', '/assets/sponsor-secure-visa.webp', '/assets/sponsor-ab-express.webp', '/assets/sponsor-automotix.webp', '/assets/sponsor-jinapay-atbp.webp', ...Array.from({length: 5}, (_, i) => `/assets/gallery/gallery-${i + 1}.jpg`)];
const allowed = new Set(FILES);
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('mbl-public-') && key !== CACHE).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;
  const path = url.pathname === '/' ? '/index.html' : url.pathname;
  // Never cache APIs, dashboard content, uploads or authenticated responses.
  if (!allowed.has(path)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const response = await fetch(event.request);
      if (response.ok && (response.type === 'basic' || response.type === 'default')) {
        try { await cache.put(path, response.clone()); } catch { /* A full cache must not break a successful page response. */ }
      }
      return response;
    } catch {
      const saved = await cache.match(path);
      return saved || new Response('This page is not available offline yet. Open the MBL website while connected, then try again.', {status: 503, headers: {'Content-Type': 'text/plain; charset=utf-8'}});
    }
  })());
});

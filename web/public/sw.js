// Caches the app shell so the UI opens instantly (even while the free server is waking up).
// API calls are never cached or queued: money data always comes live from the server.
const V = 'cashdesk-v8';
const SHELL = ['/', '/app.js', '/sms.js', '/style.css', '/manifest.json', '/icon-192.png', '/icon-maskable-512.png'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(V).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== V).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  // the admin panel is never cached: it changes with every deploy and freshness matters more than offline
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api') || u.pathname === '/healthz' || u.pathname.startsWith('/admin')) return;
  e.respondWith(caches.open(V).then(async (c) => {
    const hit = await c.match(e.request, { ignoreSearch: true });
    const net = fetch(e.request).then((r) => { if (r.ok) c.put(e.request, r.clone()); return r; }).catch(() => hit);
    return hit || net;
  }));
});

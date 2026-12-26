/* Inklein's service worker: keeps the app's own files so it opens with no connection. Pages are network-first (always
   the newest version when online), built files and images are cache-first (their names change when they change).
   Data never goes through here: the last sync is kept separately (src/data/offline.ts). */
const CACHE = 'inklein-shell-v2';
const SHELL = new URL('./', self.location).href;

self.addEventListener('install', e => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then(c => c.add(new Request(SHELL, { cache: 'reload' }))).catch(() => {}));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('inklein-shell-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
/* A notification from Inklein (supabase/functions/_shared/webpush.ts). Tapping it opens its page in the app. */
self.addEventListener('push', e => {
  let d = {};
  try { d = e.data.json(); } catch { /* shown without details */ }
  e.waitUntil(self.registration.showNotification(d.title || 'Inklein', { body: d.body || '', tag: d.tag, icon: SHELL + 'icon-192.png', data: { url: d.url || '/' } }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const to = SHELL + '#' + e.notification.data.url;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async list => {
    const c = list.find(x => x.url.split('#')[0] === SHELL);
    if (!c) return self.clients.openWindow(to);
    await c.focus().catch(() => {});
    return c.navigate(to).catch(() => self.clients.openWindow(to));
  }));
});
self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.method !== 'GET') return;
  const u = new URL(r.url);
  if (u.origin !== self.location.origin || !u.href.startsWith(SHELL)) return;
  if (r.mode === 'navigate') {
    // Revalidate with the server every time, so a new version shows up on the next open, not after the HTTP cache expires.
    e.respondWith(fetch(r.url, { cache: 'no-cache', credentials: 'same-origin' }).then(res => {
      if (res.redirected) return Response.redirect(res.url, 302);   // e.g. /demo to /demo/: let the browser follow it
      // Only the app itself: another page (the GPA calculator, privacy) must not take its place offline.
      if (res.ok && u.origin + u.pathname === SHELL) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(SHELL, copy)); }
      return res;
    }).catch(() => caches.match(SHELL).then(hit => hit || Response.error())));
    return;
  }
  if (!/\/assets\/|\.(woff2?|jpe?g|png|webp|avif|svg|ico|webmanifest)$/.test(u.pathname)) return;
  e.respondWith(caches.match(r).then(hit => hit || fetch(r).then(res => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(r, copy)); }
    return res;
  })));
});

// Verba service worker: keeps the whole app available offline.
// Bump VERSION on every release so phones fetch the new files.
const VERSION = 'verba-2026-12-31.1';
const FILES = ['./', 'index.html', 'app.js', 'words.js', 'upgrades.js', 'community.js', 'manifest.webmanifest',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png',
  'fonts/fraunces-latin-600-normal.woff2', 'fonts/public-sans-latin-400-normal.woff2',
  'fonts/public-sans-latin-600-normal.woff2', 'fonts/public-sans-latin-700-normal.woff2'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION && k !== 'verba-meta').map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  if (req.mode === 'navigate') {
    e.respondWith(caches.match('index.html').then(r => r || fetch(req)));
    return;
  }
  e.respondWith(caches.match(req, { ignoreSearch: true }).then(r => r || fetch(req)));
});

// Daily reminder: Android runs this now and then (periodic background sync); we notify at most once a day,
// only after the chosen hour, and only if today's practice hasn't been done.
const localDay = (t = Date.now()) => Math.floor((t - new Date(t).getTimezoneOffset() * 60000) / 864e5);
async function maybeRemind(){
  const c = await caches.open('verba-meta'), r = await c.match('meta');
  if (!r) return;
  const m = await r.json(), t = localDay();
  m.lastSync = Date.now();
  await c.put('meta', new Response(JSON.stringify(m), { headers: { 'content-type': 'application/json' } }));
  if (!m.remind || m.doneDay >= t || m.notifiedDay >= t || new Date().getHours() < m.hour) return;
  const due = (m.due && m.due[t]) || 0, n = m.nNew || 0;
  if (!due && !n) return;
  const mins = Math.max(1, Math.round((due * 12 + n * 90) / 60));
  await self.registration.showNotification('Time for your words', {
    body: `${due ? due + ' review' + (due === 1 ? '' : 's') : ''}${due && n ? ' and ' : ''}${n ? n + ' new word' + (n === 1 ? '' : 's') : ''} waiting · about ${mins} min`,
    icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', tag: 'verba-daily'
  });
  m.notifiedDay = t;
  await c.put('meta', new Response(JSON.stringify(m), { headers: { 'content-type': 'application/json' } }));
}
self.addEventListener('periodicsync', e => { if (e.tag === 'verba-reminder') e.waitUntil(maybeRemind()); });
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    for (const w of list) if ('focus' in w) return w.focus();
    return self.clients.openWindow('./');
  }));
});

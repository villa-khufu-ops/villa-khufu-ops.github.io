// Villa Khufu service worker: makes the app installable and opens fast.
// Opening the app shows the saved page at once and fetches the newest one in the background;
// the app checks version.json and reloads itself with ?u=… (always from the network) when a new version is out.
const CACHE = 'vk-shell-v12';
const SHELL = ['./', 'index.html', 'config.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png', 'logo.jpg'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).catch(() => {})); self.skipWaiting(); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE && k !== 'vk-lib-v1').map(k => caches.delete(k))))); self.clients.claim(); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  // the Firebase program files never change for one version number: keep them, so the app opens fast and also with no internet
  // the Cairo font (Google Fonts) never changes either: keep it too, so a weak connection doesn't hold the screen
  if (e.request.method === 'GET' && (u.host === 'fonts.gstatic.com' || (u.host === 'fonts.googleapis.com' && u.pathname === '/css2')) || (e.request.method === 'GET' && u.host === 'www.gstatic.com' && /^\/firebasejs\/[0-9.]+\//.test(u.pathname))) {
    e.respondWith(caches.open('vk-lib-v1').then(c => c.match(e.request).then(r => r || fetch(e.request).then(n => { if (n && (n.ok || n.type === 'opaque')) c.put(e.request, n.clone()); return n; }))));
    return;
  }
  if (e.request.method !== 'GET' || u.origin !== location.origin) return; // Firebase data and other sites go straight to the network
  // opening the app (no ?u=): the saved page right away, and the newest one saved for next time
  if (e.request.mode === 'navigate' && !u.searchParams.has('u') && /\/(index\.html)?$/.test(u.pathname)) {
    const net = fetch(e.request, { cache: 'no-cache' }).then(r => { if (r && r.ok) { const c = r.clone(); caches.open(CACHE).then(x => x.put('index.html', c)); } return r; });
    e.respondWith(caches.match('index.html').then(hit => { if (hit) { e.waitUntil(net.catch(() => {})); return hit; } return net.catch(() => Response.error()); }));
    return;
  }
  // always ask GitHub if the page changed (no 10-minute browser cache), so a new version shows up right away
  // always the newest page from GitHub; the saved copy only when there is no internet at all
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(r => { if (r && r.ok) { const c = r.clone(); caches.open(CACHE).then(x => x.put(e.request, c)); } return r; })
    .catch(() => caches.match(e.request).then(r => r || (e.request.mode === 'navigate' ? caches.match('index.html') : Response.error()))));
});

// ----- notifications sent by the hotel's Google Apps Script through Firebase Cloud Messaging -----
self.addEventListener('push', e => {
  let p = {};
  try { p = e.data ? e.data.json() : {}; } catch (x) { p = { data: { body: e.data && e.data.text() } }; }
  const d = p.data || p.notification || p;
  // the reception laptop program also hears it (shows it as a Windows notification while its window is closed)
  const tell = self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => list.forEach(c => { try { c.postMessage({ vkNote: { title: d.title || 'Villa Khufu', body: d.body || '' } }); } catch (x) {} })).catch(() => {});
  e.waitUntil(Promise.all([tell, self.registration.showNotification(d.title || 'Villa Khufu', {
    body: d.body || '', icon: 'icon-192.png', badge: 'icon-192.png', tag: d.tag || undefined,
    requireInteraction: true, vibrate: [300, 150, 300, 150, 300], data: { url: d.url || './', open: d.open || (d.k && d.id ? d.k + ':' + d.id : '') }
  })]));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const nd = e.notification.data || {}, open = nd.open || '';
  // open the order / transfer itself: the open app goes to it, or the app starts on it
  const url = open ? './?open=' + encodeURIComponent(open) : (nd.url || './');
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    for (const c of list) { if ('focus' in c) { if (open) { try { c.postMessage({ vkOpen: open }); } catch (x) {} } return c.focus(); } }
    return self.clients.openWindow(url);
  }));
});

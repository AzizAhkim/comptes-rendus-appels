// Service worker : reçoit les fichiers partagés depuis Android (« Partager > Comptes rendus »).
const SHELL = 'cr-shell-v2';
const FILES = ['./', './index.html', './manifest.webmanifest', './icon-192.png', './icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(SHELL).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith('cr-shell-') && k !== SHELL).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method === 'POST' && url.origin === location.origin && url.pathname.endsWith('/share')) {
    e.respondWith(receiveShare(e.request));
    return;
  }
  if (e.request.method === 'GET' && url.origin === location.origin) {
    // Réseau d'abord (mises à jour), cache si hors ligne.
    e.respondWith(fetch(e.request).catch(() => caches.match(e.request, { ignoreSearch: true })));
  }
});

async function receiveShare(request) {
  const scope = new URL(self.registration.scope);
  try {
    const form = await request.formData();
    const file = form.getAll('audio').find(f => f && typeof f !== 'string');
    if (file) {
      const cache = await caches.open('shared-audio');
      await cache.put('shared-file', new Response(file, { headers: {
        'Content-Type': file.type || 'audio/mp4',
        'X-File-Name': encodeURIComponent(file.name || 'appel.m4a'),
        'X-Last-Modified': String(file.lastModified || Date.now())
      } }));
    }
  } catch (err) { /* on retombe sur l'accueil */ }
  return Response.redirect(new URL('./?shared=1', scope).href, 303);
}

// Toucher une alerte « Nouvel appel » ouvre l'app.
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    const win = list.find(c => c.url.startsWith(self.registration.scope));
    return win ? win.focus() : self.clients.openWindow(self.registration.scope);
  }));
});

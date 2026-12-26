// Offline support: keeps a copy of the app's files so it opens without signal
// (useful in a model shop). Bump CACHE when any file below changes.
const CACHE = 'kitlapse-v0.9.9';
const FILES = [
  './',
  'index.html',
  'css/app.css',
  'js/app.js',
  'js/db.js',
  'js/util.js',
  'js/backup.js',
  'js/sync.js',
  'js/views/kits.js',
  'js/views/paints.js',
  'js/views/costs.js',
  'js/views/tools.js',
  'js/views/buildlog.js',
  'js/views/links.js',
  'manifest.webmanifest',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/apple-touch-icon.png',
  'icons/logo-dark.png',
];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Network first, so updates show up straight away; fall back to the cached copy offline.
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  // Let Safari load video itself: it needs partial (range) requests that a cached copy can't answer.
  if (event.request.url.endsWith('.mp4')) return;
  if (new URL(event.request.url).origin !== self.location.origin) return;
  // cache: 'no-cache' makes the phone check GitHub for a newer file every time,
  // instead of reusing its own 10-minute copy, so updates appear on the next open.
  event.respondWith(
    fetch(event.request.url, { cache: 'no-cache' })
      .then(res => {
        const copy = res.clone();
        caches.open(CACHE).then(c => c.put(event.request, copy));
        return res;
      })
      .catch(() => caches.match(event.request, { ignoreSearch: true }).then(r => r || caches.match('index.html')))
  );
});

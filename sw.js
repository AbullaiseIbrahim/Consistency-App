// Consistency — offline app-shell cache. Bump CACHE when shipping changes.
var CACHE = 'consistency-v24';
var ASSETS = [
  './',
  'styles.css',
  'app.js',
  'firebase-config.js',
  'firebase-sync.js',
  'manifest.webmanifest',
  'fonts/archivo-latin.woff2',
  'fonts/archivo-latin-ext.woff2',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-180.png'
];
// Note: 'index.html' is deliberately left out. Firebase Hosting's
// cleanUrls setting 301s /index.html -> /, and Cache.addAll() throws on a
// redirected response — that redirect was silently failing the whole
// install step. './' is the canonical, non-redirecting URL for the same
// file, so it's covered without hitting that problem.

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE).then(function (cache) { return cache.addAll(ASSETS); }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (event) {
  if (event.request.method !== 'GET') return;
  event.respondWith(
    caches.match(event.request).then(function (cached) {
      var network = fetch(event.request).then(function (res) {
        // Safari refuses to let a service worker respond to a navigation
        // with a Response that came from following an HTTP redirect (see
        // the cleanUrls note above — this is what caused "Response served
        // by service worker has redirections"). If that happens anyway
        // (e.g. someone deep-links straight to /index.html), rebuild a
        // clean, non-redirected Response with the same body so it's safe
        // to hand back either way.
        if (res.redirected) {
          return res.blob().then(function (body) {
            return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
          });
        }
        return res;
      }).then(function (res) {
        if (res && res.status === 200 && res.type !== 'opaque' && res.type !== 'opaqueredirect') {
          var copy = res.clone();
          caches.open(CACHE).then(function (cache) { cache.put(event.request, copy); });
        }
        return res;
      }).catch(function () { return cached; });
      return cached || network;
    })
  );
});

// Service worker de GUERRILLA SPAIN (Fase 3).
// Lección de las Fases 2 y 3: el worker de la Fase 1 era cache-first para
// TODO lo del mismo origen y su nombre de caché nunca cambiaba
// (la v1), así que el móvil se quedaba con el index.html y el
// JS viejos y seguía mostrando la Fase 2 aunque el servidor ya sirviera la
// Fase 3. Por eso ahora:
//  - La caché lleva versión por fase (v3) y al activarse borra las viejas.
//  - HTML, JS y CSS van network-first: siempre se intenta la red y solo si
//    falla se tira de caché. Así cada fase nueva llega al abrir la app.
//  - Solo iconos y manifiesto siguen siendo cache-first.
// Las teselas del mapa NO se cachean: son muchas, pesan mucho y cambian;
// siempre van a red.
const CACHE = 'guerrilla-spain-v3';
const APP_SHELL = ['./', './index.html', './manifest.webmanifest', './icon-192.svg', './icon-512.svg'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(APP_SHELL)).then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  // Solo mismo origen: las teselas y fuentes de OpenFreeMap van directas a red.
  if (url.origin !== self.location.origin) return;
  if (event.request.method !== 'GET') return;

  const isAppCode =
    event.request.mode === 'navigate' ||
    url.pathname.endsWith('.html') ||
    url.pathname.endsWith('.js') ||
    url.pathname.endsWith('.mjs') ||
    url.pathname.endsWith('.css');

  if (isAppCode) {
    // Network-first: la versión nueva manda; la caché solo es el plan B sin conexión.
    event.respondWith(
      fetch(event.request)
        .then((response) => {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put(event.request, copy));
          return response;
        })
        .catch(() => caches.match(event.request)),
    );
    return;
  }

  // Iconos y manifiesto: cache-first, no cambian entre fases.
  event.respondWith(
    caches.match(event.request).then((cached) => cached ?? fetch(event.request)),
  );
});

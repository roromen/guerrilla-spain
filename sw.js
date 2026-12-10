// Service worker de GUERRILLA SPAIN (Fase 1).
// Estrategia: cache-first solo para el app shell (HTML, JS, CSS, iconos).
// Las teselas del mapa NO se cachean: son muchas, pesan mucho y cambian;
// siempre van a red. Sin conexion, la app abre pero el mapa no carga
// teselas nuevas (limitacion conocida de la Fase 1).
const CACHE = 'guerrilla-spain-v1';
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
  event.respondWith(
    caches.match(event.request).then((cached) => cached ?? fetch(event.request)),
  );
});

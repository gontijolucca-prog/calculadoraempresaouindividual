/* Trilho — service worker.
   Estratégia: rede primeiro para os ficheiros da aplicação (para nunca ficar preso
   numa versão antiga) com recurso à cache quando não há rede. Os mapas e as
   elevações e rotas vêm sempre da internet e não são guardados aqui. */
'use strict';

const VERSION = 'trilho-shell-v2';
const SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './assets/styles.css',
  './assets/js/geo.js',
  './assets/js/gpx.js',
  './assets/js/elevation.js',
  './assets/js/routing.js',
  './assets/js/app.js',
  './assets/fonts/BarlowCondensed-700.woff2',
  './assets/fonts/BarlowCondensed-800.woff2',
  './assets/fonts/IBMPlexSans-400.woff2',
  './assets/fonts/IBMPlexMono-500.woff2',
  './assets/fonts/IBMPlexMono-600.woff2',
  './assets/icons/icon-192.png',
  './assets/icons/icon-512.png',
  './vendor/leaflet/leaflet.js',
  './vendor/leaflet/leaflet.css',
  './vendor/leaflet/images/layers.png',
  './vendor/leaflet/images/layers-2x.png',
  './vendor/leaflet/images/marker-icon.png',
  './vendor/leaflet/images/marker-icon-2x.png',
  './vendor/leaflet/images/marker-shadow.png'
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(VERSION).then(function (cache) {
      return Promise.all(SHELL.map(function (url) {
        return cache.add(new Request(url, { cache: 'reload' })).catch(function () { /* opcional */ });
      }));
    }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k !== VERSION; }).map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (event) {
  const req = event.request;
  if (req.method !== 'GET') return;

  let url;
  try { url = new URL(req.url); } catch (e) { return; }
  if (url.origin !== self.location.origin) return; // mosaicos, elevações e rotas: direto à rede

  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).then(function (res) {
        const copy = res.clone();
        caches.open(VERSION).then(function (cache) { cache.put('./index.html', copy); });
        return res;
      }).catch(function () {
        return caches.match('./index.html').then(function (hit) { return hit || caches.match('./'); });
      })
    );
    return;
  }

  event.respondWith(
    fetch(req).then(function (res) {
      if (res && res.ok) {
        const copy = res.clone();
        caches.open(VERSION).then(function (cache) { cache.put(req, copy); });
      }
      return res;
    }).catch(function () {
      return caches.match(req).then(function (hit) {
        return hit || new Response('', { status: 504, statusText: 'Offline' });
      });
    })
  );
});

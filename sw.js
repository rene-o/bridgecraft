const CACHE = 'bridgecraft-v12';
const ASSETS = ['./', './index.html', './manifest.json', './icon.svg', './icon-180.png', './icon-512.png', './src/physics.js', './src/references.js', './src/levels.js', './src/weather.js', './src/effects.js', './src/sound.js', './src/game.js'];
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS.map((a) => new Request(a, { cache: 'reload' })))));
  self.skipWaiting();
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))));
  self.clients.claim();
});
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  e.respondWith(caches.match(e.request).then((hit) => hit || fetch(e.request)));
});

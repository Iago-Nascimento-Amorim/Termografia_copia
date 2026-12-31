// Service Worker - E-Wolf Termografia
// Rede primeiro, cache quando estiver offline. Também recebe o "Compartilhar" do Android.
const CACHE_NAME = 'ewolf-thermal-v10';
const SHARE_CACHE = 'ewolf-shared';
const APP_SHELL = [
  './', './index.html', './manifest.json', './css/style.css', './css/motion.css', './js/motion.js', './js/db.js', './js/app.js', './js/align.js',
  './js/trash.js', './js/mobile.js', './js/vendor/apriltag.js', './js/flir/FlirParser.js',
  './js/flir/thermalParser.js', './js/flir/flirExtractor.js', './js/flir/pngDecoder.js', './js/flir/planck.js',
  './js/flir/flirMetadata.js', './icons/icon-192.png', './icons/icon-512.png', './icons/logo.png'
];
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE_NAME).then((c) => c.addAll(APP_SHELL)));
  self.skipWaiting();
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) =>
    Promise.all(keys.filter((k) => k !== CACHE_NAME && k !== SHARE_CACHE).map((k) => caches.delete(k)))));
  self.clients.claim();
});

async function receiveShare(request) {
  try {
    const file = (await request.formData()).get('image');
    if (file) {
      const cache = await caches.open(SHARE_CACHE);
      await cache.put('shared-image', new Response(file, { headers: { 'X-File-Name': encodeURIComponent(file.name) } }));
    }
  } catch (error) {
    console.error(error);
  }
  return Response.redirect('./index.html?shared=1', 303);
}

self.addEventListener('fetch', (e) => {
  if (e.request.method === 'POST' && new URL(e.request.url).pathname.endsWith('/share-target')) {
    e.respondWith(receiveShare(e.request));
    return;
  }
  if (e.request.method !== 'GET') return;
  e.respondWith(
    fetch(e.request, { cache: 'no-cache' }).then((res) => {
      if (res.ok) {
        const clone = res.clone();
        caches.open(CACHE_NAME).then((c) => c.put(e.request, clone));
      }
      return res;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});

/* Service worker: cache-first + stale-while-revalidate.
   База в OPFS сюда не попадает — она и так хранится браузером. */

const CACHE = 'garage-accounting-v42';
const ASSETS = [
  './index.html',
  './manifest.json',
  './css/styles.css',
  './js/main.js',
  './js/db.js',
  './js/db-worker.js',
  './js/schema.js',
  './js/money.js',
  './js/names.js',
  './js/salary.js',
  './js/stats.js',
  './js/photos.js',
  './js/drive.js',
  './js/pin.js',
  './js/max.js',
  './js/format.js',
  './js/car-models.js',
  './js/ui/orders.js',
  './js/ui/order-form.js',
  './js/ui/stock.js',
  './js/ui/purchases.js',
  './js/ui/money.js',
  './js/ui/dashboard.js',
  './js/ui/prices.js',
  './js/ui/settings.js',
  './vendor/wa-sqlite/dist/wa-sqlite-async.js',
  './vendor/wa-sqlite/dist/wa-sqlite-async.wasm',
  './vendor/wa-sqlite/src/sqlite-api.js',
  './vendor/wa-sqlite/src/sqlite-constants.js',
  './vendor/wa-sqlite/src/VFS.js',
  './vendor/wa-sqlite/src/FacadeVFS.js',
  './vendor/wa-sqlite/src/WebLocksMixin.js',
  './vendor/wa-sqlite/src/OPFSAnyContextVFS.js',
  './icons/icon-192.png',
  './icons/icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith(navigation(event));
  } else {
    event.respondWith(staleWhileRevalidate(event));
  }
});

async function navigation(event) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match('./index.html');
  const network = fetch(event.request)
    .then((response) => {
      if (response && response.ok) cache.put('./index.html', response.clone());
      return response;
    })
    .catch(() => null);

  if (cached) {
    network.catch(() => {});
    return cached;
  }
  const fresh = await network;
  if (fresh) return fresh;
  return offlineResponse();
}

async function staleWhileRevalidate(event) {
  const request = event.request;
  const cache = await caches.open(CACHE);
  const cached = await cache.match(request);
  const network = fetch(request)
    .then((response) => {
      if (response && response.ok) cache.put(request, response.clone());
      return response;
    })
    .catch(() => null);

  if (cached) {
    network.catch(() => {});
    return cached;
  }
  const fresh = await network;
  if (fresh) return fresh;
  return offlineResponse();
}

function offlineResponse() {
  return new Response('Нет сети, а страница ещё не сохранена в кэше. Подключитесь к интернету и обновите.', {
    status: 503,
    headers: { 'Content-Type': 'text/plain; charset=utf-8' }
  });
}

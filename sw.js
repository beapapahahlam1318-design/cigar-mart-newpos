const CACHE = 'cigar-mart-v22';
const FILES = [
  './',
  './index.html',
  './manifest.json',
  './icon-192.png',
  './icon-512.png'
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.map((k) => (k !== CACHE ? caches.delete(k) : null)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  // Biar WA / link luar gak di-cache
  if (e.request.url.includes('wa.me')) return;
  e.respondWith(
    caches.match(e.request).then((res) => {
      return res || fetch(e.request).then((net) => {
        // Simpan hasil fetch biar bisa offline
        if (e.request.method === 'GET' && e.request.url.startsWith(self.location.origin)) {
          const clone = net.clone();
          caches.open(CACHE).then((c) => c.put(e.request, clone));
        }
        return net;
      }).catch(() => caches.match('./index.html'));
    })
  );
});

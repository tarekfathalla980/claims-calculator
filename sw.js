// خدمة العمل دون اتصال + تحديث تلقائي عند أي تغيير.
const CACHE = 'hc-v22';
const ASSETS = [
    './',
    './index.html',
    './style.css',
    './app.js',
    './calc.js',
    './clients.js',
    './withdrawals.js',
    './claims-pdf.js',
    './claims-import.js',
    './claims-csv.js',
    './message.js',
    './vendor/pdf.min.mjs',
    './vendor/pdf.worker.min.mjs',
    './gate.js',
    './manifest.webmanifest',
    './icons/icon-192.png',
    './icons/icon-512.png',
    './icons/icon-maskable-512.png',
    './icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
    event.waitUntil(
        caches
            .open(CACHE)
            .then((cache) => cache.addAll(ASSETS))
            .then(() => self.skipWaiting())
    );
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

    event.respondWith(
        fetch(request)
            .then((response) => {
                const copy = response.clone();
                caches.open(CACHE).then((cache) => cache.put(request, copy));
                return response;
            })
            .catch(() =>
                caches.match(request).then((cached) => {
                    if (cached) return cached;
                    if (request.mode === 'navigate') return caches.match('./index.html');
                    return Response.error();
                })
            )
    );
});

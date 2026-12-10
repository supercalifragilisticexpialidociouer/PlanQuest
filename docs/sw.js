/* 极简离线壳：断网也能撑一会儿（阿刺不管你有没有网） */
const CACHE = 'planquest-site-v8';
const SHELL = [
  './',
  './index.html',
  './community.html',
  './styles.css',
  './app.js',
  './pq-3d-inline.js',
  './pq-social.js',
  './pq-rules.js',
  './pq-rule-templates.js',
  './pq-cloud-rules.js',
  './community-rules.js',
  './community.js',
  './icon.svg',
  './manifest.webmanifest',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return;
  if (url.pathname.includes('giscus') || url.pathname.includes('api.github')) return;
  e.respondWith(
    fetch(e.request).then((res) => {
      if (res && res.ok) {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copy));
      }
      return res;
    }).catch(() => caches.match(e.request).then((hit) => hit || caches.match('./index.html')))
  );
});

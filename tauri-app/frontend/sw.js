/* PlanQuest 网页版 Service Worker —— 离线可用
   策略：导航请求走「网络优先」（保证更新能拿到），静态资源走「缓存优先」。 */
'use strict';

const CACHE = 'planquest-pwa-v66';
const ASSETS = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './ally.js',
  './share.js',
  './credit-priv.js',
  './chat-mod.js',
  './legion-chat.js',
  './legion-discipline.js',
  './legion-gov.js',
  './legion-mesh-policy.js',
  './legion-mesh.js',
  './legion-p2p.js',
  './legion-channel.js',
  './legion.js',
  './ai-watch.js',
  './ai-chat.js',
  './ai-train.js',
  './flip-guard.js',
  './voice-asr.js',
  './buddy.js',
  './buddy3d.js',
  './vendor/three.min.js',
  './hr.js',
  './api-bridge.js',
  './voice-lk.js',
  './vendor/livekit-client.umd.js',
  './native-guard.js',
  './core/pq-core.js',
  './core/pq-cloud.js',
  './vendor/workbuddy-cloud.js',
  './vendor/ort/ort.wasm.min.js',
  './vendor/ort/ort-wasm-simd-threaded.mjs',
  './vendor/ort/ort-wasm-simd-threaded.wasm',
  './vendor/pq-ai/best.onnx',
  './vendor/pq-ai/labels.json',
  './vendor/pq-ai/model_info.json',
  './assets/icon.png',
  './ind-icon.js',
  './assets/ind/00.png',
  './assets/ind/01.png',
  './assets/ind/02.png',
  './assets/ind/03.png',
  './assets/ind/04.png',
  './assets/ind/05.png',
  './manifest.webmanifest',
  './pq-web-notify.js',
  './msg-center.js',
  './pq-textlink.js',
  './pq-stage-tasks.js',
  './pq-stage-ui.js',
  './pq-stage-banter.js',
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE).then((c) => Promise.all(ASSETS.map((u) => c.add(u).catch(() => {})))).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== location.origin) return;

  // 页面导航：先联网，失败回落到缓存
  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req)
        .then((res) => {
          // 网关 502/503/504 是错误页，不缓存也不透传；抛给 catch 回落缓存页面
          if (res && res.status >= 500) throw new Error('gateway-' + res.status);
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
          return res;
        })
        .catch(() => caches.match('./index.html').then((r) => r || caches.match('./')))
    );
    return;
  }

  // 静态资源：缓存优先
  e.respondWith(
    caches.match(req).then((hit) => {
      if (hit) return hit;
      return fetch(req).then((res) => {
        if (res && res.status >= 500) throw new Error('gateway-' + res.status);
        if (res && res.status === 200) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
        }
        return res;
      }).catch(() => hit || new Response('', { status: 502 }));
    })
  );
});

/* 系统通知点击：完成打卡 / 稍后，回传给页面执行；否则只把页面带到前台 */
self.addEventListener('notificationclick', (e) => {
  const n = e.notification;
  const data = n.data || {};
  const action = e.action || 'open';
  n.close();
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      const client = list.find((c) => c.focus) || null;
      if (client && (action === 'done' || action === 'snooze')) {
        client.postMessage({
          type: 'pq-notify-action', action,
          planId: data.planId || '',
        });
        return client.focus();
      }
      if (client) return client.focus();
      return self.clients.openWindow('./index.html');
    })
  );
});

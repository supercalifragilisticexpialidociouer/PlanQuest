/* 尽早注册 Service Worker：网关偶发 502/503/504 时，SW 自动回落离线缓存。
   放在 head 里用独立小文件加载，避免首屏大 JS 出错/502 时注册不到。 */
(function () {
  if (!('serviceWorker' in navigator) || location.protocol === 'file:') return;
  function boot() {
    try { navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(function () {}); }
    catch (e) {}
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})();

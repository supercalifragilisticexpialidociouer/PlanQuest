/* pq-pwa-install.js —— 引导把网页版 PWA 装到桌面
 *
 * 纯前端能力（无后端、不联网）：捕获浏览器 beforeinstallprompt，暴露统一 API
 * 给设置页 / 首页提示条调用。桌面 Electron、安卓 APK 里自动降级为「已安装」。
 *
 * 口径：
 *   - supported()  : 浏览器是否给安装能力（Chromium 系 PWA）
 *   - installed()  : 是否已在 standalone 模式运行（装好了）
 *   - canPrompt()  : 现在能否弹原生安装框（用户还没装、且浏览器已给提示）
 *   - prompt()     : 弹原生安装框，返回 {ok, message}
 *   - installTip() : 给「不能自动装」的平台的人工指引文案
 */
(function (root) {
  'use strict';
  var deferred = null;
  var accepted = false;

  var IS_DESKTOP_APP =
    location.protocol === 'file:' ||
    !!(window.electronAPI || window.__ELECTRON__) ||
    !!(window.process && window.process.versions && window.process.versions.electron);
  var IS_NATIVE_APP =
    !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());

  function installed() {
    try {
      if (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) return true;
      if (window.navigator && window.navigator.standalone === true) return true; // iOS Safari
    } catch (_) {}
    return false;
  }

  function supported() {
    if (IS_DESKTOP_APP || IS_NATIVE_APP) return false;
    return 'BeforeInstallPromptEvent' in window || !!window.deferredPWAInstall;
  }

  function canPrompt() {
    return supported() && !installed() && !accepted && !!deferred;
  }

  function prompt() {
    if (!deferred) {
      return Promise.resolve({ ok: false, message: installTip() });
    }
    try {
      deferred.prompt();
      return deferred.userChoice.then(function (choice) {
        var ok = choice && choice.outcome === 'accepted';
        accepted = ok;
        deferred = null;
        return { ok: ok, message: ok ? '已添加到桌面' : '这次没装，随时可以从设置页再装' };
      }).catch(function () {
        deferred = null;
        return { ok: false, message: installTip() };
      });
    } catch (_) {
      return Promise.resolve({ ok: false, message: installTip() });
    }
  }

  function installTip() {
    if (IS_DESKTOP_APP) return '你已经在桌面版里了，不用再装。';
    if (IS_NATIVE_APP) return '你用的是手机版，桌面版请到官网下载。';
    var ua = String(navigator.userAgent || '');
    if (/Edg\//.test(ua)) return '点地址栏右侧的「安装」图标 → 安装此站点，即可固定到桌面。';
    if (/Chrome\//.test(ua)) return '点浏览器右上角 ⋮ → 「投放、保存和共享」→「安装页面」，即可装到桌面。';
    if (/Firefox\//.test(ua)) return 'Firefox 暂不支持一键安装 PWA，建议用 Chrome 或 Edge 打开本页再装。';
    if (/Safari\//.test(ua)) return 'iPhone/iPad 用 Safari 打开 → 点「分享」→「添加到主屏幕」。';
    return '用 Chrome 或 Edge 打开本页，地址栏会出现「安装」图标，点它即可装到桌面。';
  }

  /* 捕获原生事件（必须在页面加载早期监听） */
  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    deferred = e;
    try { window.deferredPWAInstall = e; } catch (_) {}
    document.dispatchEvent(new CustomEvent('pq-pwa-install-ready'));
  });
  window.addEventListener('appinstalled', function () {
    installedFlag = true;
    deferred = null;
    try { document.dispatchEvent(new CustomEvent('pq-pwa-installed')); } catch (_) {}
  });
  var installedFlag = false;
  function isInstalled() { return installedFlag || installed(); }

  root.PQPWAInstall = {
    supported: function () { return supported(); },
    isInstalled: isInstalled,
    canPrompt: canPrompt,
    prompt: prompt,
    tip: installTip,
  };
})(window);

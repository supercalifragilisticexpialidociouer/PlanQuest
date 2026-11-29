/* 原生守护插件适配层：把 Capacitor 的 NativeGuard 插件包成 pq-core 期望的 window.NativeGuard */
'use strict';

(function () {
  if (typeof window.Capacitor === 'undefined' || !window.Capacitor.registerPlugin) {
    window.NativeGuard = { capabilities: () => ({ available: false }) };
    return;
  }
  const native = window.Capacitor.registerPlugin('NativeGuard');

  window.NativeGuard = {
    capabilities: () => ({ available: true }),

    async setEnabled(on) {
      try { await native.setEnabled({ on }); return { ok: true }; }
      catch (e) { return { ok: false, message: String(e) }; }
    },

    async setLists(lists) {
      try { await native.setLists({ lists }); return { ok: true }; }
      catch (e) { return { ok: false, message: String(e) }; }
    },

    async grantTicket(minutes) {
      try { await native.grantTicket({ minutes }); return { ok: true }; }
      catch (e) { return { ok: false }; }
    },

    async listWindowApps() {
      try {
        const r = await native.listWindowApps();
        return (r && r.apps) || [];
      } catch (e) { return []; }
    },

    async notify(payload) {
      try { await native.notify(payload || {}); return { ok: true }; }
      catch (e) { return { ok: false }; }
    },

    async setAutoStart(on) {
      try { await native.setAutoStart({ on: !!on }); return { ok: true }; }
      catch (e) { return { ok: false, message: String(e) }; }
    },

    async autoStartOn() {
      try { const r = await native.autoStartInfo(); return !!(r && r.on); } catch (e) { return false; }
    },

    async setEyeCare(on, opts) {
      try {
        await native.setEyeCare({ on, opts: opts || {}, password: (opts && opts.password) || '' });
        return { ok: true };
      } catch (e) { return { ok: false, message: String(e) }; }
    },

    async skipEyeCare() {
      try { await native.skipEyeCare(); return { ok: true }; } catch (e) { return { ok: false }; }
    },

    async eyeCareDone() {
      try { await native.eyeCareDone(); return { ok: true }; } catch (e) { return { ok: false }; }
    },

    async eyeCareInfo() {
      try { return await native.eyeCareInfo(); } catch (e) { return { enabled: false, phase: 'idle', endsAt: 0 }; }
    },

    async requestUsageAccess() {
      try { await native.requestUsageAccess(); return { ok: true }; } catch (e) { return { ok: false }; }
    },

    async requestOverlay() {
      try { await native.requestOverlay(); return { ok: true }; } catch (e) { return { ok: false }; }
    },

    async showBlock(pkg) {
      try { await native.showBlock({ pkg }); return { ok: true }; } catch (e) { return { ok: false }; }
    },

    async goHome() {
      try { await native.goHome(); return { ok: true }; } catch (e) { return { ok: false }; }
    },

    /* 原生 → JS 事件 */
    onUnlisted(cb) { return _listen('unlisted', cb); },
    onEyeCare(cb) { return _listen('eyecareDone', cb); },

    _onViolation(cb) { return _listen('violation', cb); },
  };

  function _listen(eventName, cb) {
    const handler = (data) => { try { cb(data); } catch (e) {} };
    try {
      native.addListener(eventName, handler);
      return () => { try { native.removeAllListeners(eventName); } catch (e) {} };
    } catch (e) { return () => {}; }
  }

  /* 违规裁决桥：原生发现黑/灰名单应用在前台 → JS 核心裁决（负分升级/临时计划豁免）→ 原生拉起拦截页 */
  setTimeout(() => {
    if (!window.NativeGuard._onViolation) return;
    window.NativeGuard._onViolation(async (evt) => {
      const pkg = (evt && evt.pkg) || '';
      const label = pkg.toLowerCase();
      const g = data.guardian;
      if (!g.enabled) return;
      const grayHit = (g.graylist || []).some((x) => String(x).toLowerCase() === label);
      const blackHit = (g.blacklist || []).some((x) => String(x).toLowerCase() === label);
      const escalated = guardian.isEscalated();
      const ticketActive = Date.now() < (g.allowUntil || 0);
      const violated =
        blackHit ||
        (grayHit && !ticketActive) ||
        (escalated && grayHit); // 负分期间娱乐券不再豁免
      if (violated) window.NativeGuard.showBlock(label);
    });
  }, 1500);
})();

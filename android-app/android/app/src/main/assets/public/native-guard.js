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
      const o = payload || {};
      let id = o.id;
      if (!id) {
        if (o.planId) {
          const d = new Date();
          const p2 = (n) => String(n).padStart(2, '0');
          id = o.planId + '@' + d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate());
        } else {
          id = 'js-' + Date.now();
        }
      }
      try { await native.notify({ ...o, id }); return { ok: true }; }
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

    /* ---------------- 原生堡垒 ---------------- */
    async fortressInfo() {
      try { return await native.fortressInfo(); }
      catch (e) { return { on: false, locked: false, remainMs: 0, attemptsLeft: 3, deviceAdmin: false, usageStats: false, serviceRunning: false }; }
    },

    async fortressSet(on) {
      try { return await native.fortressSet({ on: !!on }); } catch (e) { return { ok: false }; }
    },

    /* 堡垒密码校验（3错锁5分钟，原生落盘） */
    async fortressVerify(password) {
      try { return await native.fortressVerify({ password }); }
      catch (e) { return { ok: false, message: String(e) }; }
    },

    async fortressAttemptStatus() {
      try { return await native.fortressAttemptStatus(); }
      catch (e) { return { locked: false, remainMs: 0, attemptsLeft: 3 }; }
    },

    async fortressPause(minutes) {
      try { return await native.fortressPause({ minutes: minutes || 15 }); } catch (e) { return { ok: false }; }
    },

    async requestDeviceAdmin() {
      try { return await native.requestDeviceAdmin(); } catch (e) { return { ok: false, message: String(e) }; }
    },

    async removeDeviceAdmin() {
      try { return await native.removeDeviceAdmin(); } catch (e) { return { ok: false }; }
    },

    /* ---- 违规处置等级 L1~L4（全端同一口径） ---- */
    async setEnforceLevel(level) {
      try { return await native.setEnforceLevel({ level: level }); } catch (e) { return { ok: false }; }
    },
    async enforceInfo() {
      try { return await native.enforceInfo(); }
      catch (e) { return { level: 3, deviceAdmin: false }; }
    },
    /* L4 单命令：锁屏 + 禁摄像头（未授权会 reject，由 UI 引导去授权） */
    async lockScreen() {
      try { return await native.lockScreen(); } catch (e) { return { ok: false, message: String(e) }; }
    },
    async setCameraDisabled(disabled) {
      try { return await native.setCameraDisabled({ disabled: disabled !== false }); }
      catch (e) { return { ok: false, message: String(e) }; }
    },

    async fortressRecoveryInfo() {
      try { return await native.fortressRecoveryInfo(); } catch (e) { return { hasRecovery: false, cooldownUntil: 0 }; }
    },

    async fortressRecover(code) {
      try { return await native.fortressRecover({ code }); } catch (e) { return { ok: false }; }
    },

    async fortressMeltRequest() {
      try { return await native.fortressMeltRequest(); } catch (e) { return { ok: false }; }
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

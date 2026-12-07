/* PlanQuest 网页版 · 浏览器系统通知
 *
 * 只服务纯浏览器（桌面版 / 安卓版各有原生通知，互不干扰）。
 * 浏览器现实约束：没有服务端 Push，页签关掉后 JS 定时器不跑——
 * 所以提醒只在「页面开着 / 装成 PWA 挂着」时准点；不假装有后台推送。
 * 口径与核心 reminderTick 一致：45 分钟窗口、重复提醒 2 小时一次、稍后顺延、完成即停。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PQWebNotify = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const LS_ON = 'pq-web-notify-on-v1';
  const LS_FIRED = 'pq-web-notify-fired-v1';
  const LS_SNOOZE = 'pq-web-notify-snooze-v1';
  const WINDOW_MIN = 45;
  const REPEAT_MS = 2 * 60 * 60 * 1000;
  const ICON = './assets/icon.png';

  let started = false;
  let swReg = null;
  let tickTimer = null;
  let patchTimer = null;
  let patchedMsg = null;

  function lsGet(k, def) {
    try {
      const v = localStorage.getItem(k);
      return v == null ? def : JSON.parse(v);
    } catch (_) {
      return def;
    }
  }
  function lsSet(k, v) {
    try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) {}
  }
  function dateKey(d) {
    const x = d || new Date();
    return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0');
  }
  function minutesOf(hhmm) {
    const a = String(hhmm || '00:00').split(':');
    return (parseInt(a[0], 10) || 0) * 60 + (parseInt(a[1], 10) || 0);
  }
  function nowMin() {
    const d = new Date();
    return d.getHours() * 60 + d.getMinutes();
  }

  function supported() {
    try {
      return typeof window !== 'undefined' && 'Notification' in window && 'serviceWorker' in navigator;
    } catch (_) {
      return false;
    }
  }
  function permission() {
    if (!supported()) return 'unsupported';
    try { return Notification.permission; } catch (_) { return 'denied'; }
  }
  function enabled() { return !!lsGet(LS_ON, false); }
  function setEnabled(on) { lsSet(LS_ON, !!on); }

  async function ensureSW() {
    if (!('serviceWorker' in navigator)) return null;
    if (swReg) return swReg;
    try {
      swReg = await navigator.serviceWorker.register('./sw.js', { scope: './' });
    } catch (_) {
      swReg = null;
    }
    return swReg;
  }

  function chime() {
    try {
      const C = window.AudioContext || window.webkitAudioContext;
      if (!C) return;
      const ctx = new C();
      [660, 880, 1100].forEach((f, i) => {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = 'sine';
        o.frequency.value = f;
        g.gain.setValueAtTime(0, ctx.currentTime + i * 0.16);
        g.gain.linearRampToValueAtTime(0.12, ctx.currentTime + i * 0.16 + 0.02);
        g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + i * 0.16 + 0.4);
        o.connect(g).connect(ctx.destination);
        o.start(ctx.currentTime + i * 0.16);
        o.stop(ctx.currentTime + i * 0.16 + 0.45);
      });
    } catch (_) {}
  }

  async function show(o) {
    if (!supported()) return { ok: false, message: '这个浏览器不支持系统通知' };
    let p = permission();
    if (p !== 'granted') {
      try { p = await Notification.requestPermission(); } catch (_) {}
      if (p !== 'granted') return { ok: false, message: '通知权限没给，去浏览器站点设置里允许一下' };
    }
    const opts = Object.assign({ icon: ICON, badge: ICON, tag: 'pq-' + Date.now() }, o || {});
    const title = String((o && o.title) || 'PlanQuest');
    const reg = await ensureSW();
    try {
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(title, opts);
      } else {
        new Notification(title, opts);
      }
      return { ok: true };
    } catch (_) {
      try {
        new Notification(title, opts);
        return { ok: true };
      } catch (e) {
        return { ok: false, message: String((e && e.message) || e) };
      }
    }
  }

  function snooze(planId, minutes, settings) {
    const s = lsGet(LS_SNOOZE, {});
    const min = Number(minutes) || ((settings && settings.snoozeMinutes) || 10);
    s[planId] = Date.now() + min * 60000;
    lsSet(LS_SNOOZE, s);
    const key = dateKey();
    const f = lsGet(LS_FIRED, {});
    if (f[key]) {
      delete f[key][planId];
      lsSet(LS_FIRED, f);
    }
    return min;
  }

  async function tick() {
    if (!enabled() || permission() !== 'granted') return;
    const A = window.api;
    if (!A || typeof A.getState !== 'function') return;
    let st = null;
    try { st = await A.getState(); } catch (_) { return; }
    if (!st || !Array.isArray(st.todayPlans)) return;
    const settings = st.settings || {};
    const key = dateKey();
    const fired = lsGet(LS_FIRED, {});
    const snoozeMap = lsGet(LS_SNOOZE, {});
    const now = Date.now();
    const nm = nowMin();
    const repeat = !!settings.repeatRemind;
    const snoozeMin = Number(settings.snoozeMinutes) || 10;
    let dirty = false;

    for (const p of st.todayPlans) {
      if (!p || p.status === 'done' || p.status === 'awaiting') continue;
      const start = p.when === 'boot' ? nm : minutesOf(p.time);
      if (nm < start || nm > start + WINDOW_MIN) continue;
      if (snoozeMap[p.id] && now < snoozeMap[p.id]) continue;
      const fk = fired[key] || {};
      const last = fk[p.id] || 0;
      if (last && (!repeat || now - last < REPEAT_MS)) continue;
      fk[p.id] = now;
      fired[key] = fk;
      dirty = true;

      const title = '⏰ 该做「' + String(p.title || '计划').slice(0, 40) + '」了';
      const body = '计划时间 ' + (p.time || '--:--') + '，完成后 +' + (Number(p.points) || 0) + ' 积分';
      show({
        title, body, tag: 'pq-plan-' + p.id, requireInteraction: true,
        actions: [
          { action: 'done', title: '✓ 完成打卡' },
          { action: 'snooze', title: '稍后 ' + snoozeMin + ' 分钟' },
        ],
        data: { kind: 'plan', planId: p.id, title },
      });
      if (settings.sound !== false) chime();
    }

    if (dirty) {
      const keys = Object.keys(fired).sort();
      while (keys.length > 7) delete fired[keys.shift()];
      lsSet(LS_FIRED, fired);
    }
  }

  function hint(msg, sub) {
    try {
      window.dispatchEvent(new CustomEvent('pq-web-notify-hint', { detail: { msg, sub } }));
    } catch (_) {}
  }

  /* 通知按钮回到页面：完成打卡 / 稍后 */
  function bindSWMessages() {
    if (!('serviceWorker' in navigator)) return;
    navigator.serviceWorker.addEventListener('message', (e) => {
      const d = (e && e.data) || {};
      if (d.type !== 'pq-notify-action') return;
      const planId = d.planId;
      if (d.action === 'done' && planId && window.api && typeof api.checkin === 'function') {
        try {
          const r = api.checkin(planId);
          if (r && typeof r.then === 'function') {
            r.then((res) => {
              if (res && res.ok) hint('打卡完成', '系统通知里点的「完成」');
              else if (res && res.needPassword) hint('这道计划要守护密码', '回应用里完成后再试');
            }).catch(() => {});
          }
        } catch (_) {}
      } else if (d.action === 'snooze' && planId) {
        const min = snooze(planId, 10);
        hint('已稍后提醒', min + ' 分钟后再弹一次');
      }
    });
  }

  /* 好友/房间消息：页面藏起来时才弹系统通知，避免和站内泡泡重复 */
  function patchMsgCenter() {
    if (patchedMsg) return;
    const M = window.PQMsg;
    if (!M || typeof M.push !== 'function') return;
    patchedMsg = M;
    const orig = M.push.bind(M);
    M.push = function (evt) {
      const r = orig(evt);
      try {
        if (enabled() && document.hidden && evt && !evt.sys) {
          const KINDS = (window.PQMsgCenter && window.PQMsgCenter.KINDS) || {};
          const label = (KINDS[evt.kind] && KINDS[evt.kind].label) || '消息';
          show({
            title: label + ' · ' + String(evt.name || evt.from || '新消息').slice(0, 24),
            body: String(evt.text || '').slice(0, 90),
            tag: 'pq-msg-' + String(evt.kind || 'system') + '-' + String(evt.convId || ''),
            data: { kind: 'msg', msgKind: evt.kind, convId: evt.convId },
          });
        }
      } catch (_) {}
      return r;
    };
  }

  async function start() {
    if (started) return;
    started = true;
    bindSWMessages();
    if (enabled() && permission() === 'granted') ensureSW();
    patchMsgCenter();
    patchTimer = setInterval(patchMsgCenter, 1500);
    tickTimer = setInterval(() => { tick().catch(() => {}); }, 30 * 1000);
    setTimeout(() => { tick().catch(() => {}); }, 4000);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && enabled()) tick().catch(() => {});
    });
  }

  async function enable() {
    if (!supported()) return { ok: false, message: '这个浏览器不支持系统通知（建议 Chrome / Edge / 安卓 Chrome）' };
    let p = permission();
    if (p !== 'granted') {
      try { p = await Notification.requestPermission(); } catch (_) {}
    }
    if (p !== 'granted') return { ok: false, message: '浏览器通知权限被拒绝，去站点设置里允许通知' };
    setEnabled(true);
    await ensureSW();
    start();
    return { ok: true };
  }

  function disable() { setEnabled(false); }

  async function test() {
    const r = await show({
      title: '⏰ 该做「测试计划」了',
      body: '这是一条测试通知，点「完成打卡」或「稍后」试试',
      tag: 'pq-test-' + Date.now(),
      requireInteraction: true,
      actions: [
        { action: 'done', title: '✓ 完成打卡' },
        { action: 'snooze', title: '稍后 10 分钟' },
      ],
      data: { kind: 'test' },
    });
    if (r.ok) chime();
    return r;
  }

  return {
    supported, permission, enabled, enable, disable, show, test, start, tick, snooze,
    status: () => ({
      supported: supported(), permission: permission(), enabled: enabled(),
      sw: !!swReg, pageOpen: !document.hidden,
    }),
  };
});

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      if (window.PQWebNotify && window.PQWebNotify.enabled()) window.PQWebNotify.start();
    });
  } else if (window.PQWebNotify && window.PQWebNotify.enabled()) {
    window.PQWebNotify.start();
  }
}

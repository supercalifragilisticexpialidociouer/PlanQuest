/* PlanQuest 手机版 API 桥
 * 提供与桌面版 preload 完全相同签名的 window.api。
 * 纯逻辑 → pq-core；系统能力 → Capacitor 原生插件（window.NativeGuard）；
 * 桌面专属（局域网房间/异地联机/屏幕共享/窗口控制）→ 优雅降级提示。
 */
'use strict';

/* 局域网组件缺失提示：按运行环境给准确说法，三端文案不再共用同一句，
   避免网页版冒出「请装最新版 APK」、手机版冒出「Windows 客户端」这种外行话。 */
function lanMissingMsg() {
  try {
    var isNative = !!(window.Capacitor || (window.navigator && /PlanQuestAndroid/i.test(window.navigator.userAgent)));
    var isDesktop = !!(window.electronAPI || window.__ELECTRON__ ||
      (window.process && window.process.versions && window.process.versions.electron));
    if (isNative) return '这个安装包缺少局域网组件，请装最新版 APK';
    if (isDesktop) return '这个安装包缺少局域网组件，请装最新版 Windows 客户端';
    return '当前网页版不支持局域网自习房，请用桌面版或手机版';
  } catch (e) { return '当前环境不支持局域网自习房'; }
}


/* 军团桥接（手机版只能当成员：开服务要监听端口，WebView 做不到）
 * 复用自习房的 LanRoom 原生插件，只是把协议换成了 logger 的批量上报。 */
let lgPlugin = null;
let lgBound = false;
let lgCbs = [];
let lgPending = null;
let lgState = { inLegion: false, role: 'member', code: '', ip: '', port: 48770, uid: '', agg: null };

function lgGetPlugin() {
  if (lgPlugin) return lgPlugin;
  try {
    if (window.Capacitor && typeof window.Capacitor.registerPlugin === 'function') {
      lgPlugin = window.Capacitor.registerPlugin('LanRoom');
    }
  } catch (e) {
    lgPlugin = null;
  }
  return lgPlugin;
}

function lgEmit(evt) {
  lgCbs.forEach((cb) => {
    try {
      cb(evt);
    } catch (e) {}
  });
}

function lgBind(p) {
  if (lgBound || !p || typeof p.addListener !== 'function') return;
  lgBound = true;
  p.addListener('line', (ev) => {
    let msg = null;
    try {
      msg = JSON.parse((ev && ev.line) || '');
    } catch (e) {
      return;
    }
    if (!msg) return;
    if (msg.t === 'welcome') {
      lgState.inLegion = true;
      lgState.code = msg.code || lgState.code;
      lgState.uid = msg.myUid || lgState.uid;
      if (msg.agg) lgState.agg = msg.agg;
      if (lgPending) {
        const fn = lgPending;
        lgPending = null;
        fn({ ok: true, code: lgState.code, uid: lgState.uid, agg: lgState.agg });
      }
      if (msg.agg) lgEmit({ type: 'agg', agg: msg.agg });
    } else if (msg.t === 'agg') {
      lgState.agg = msg.agg || null;
      lgEmit({ type: 'agg', agg: lgState.agg });
    } else if (msg.t === 'ack') {
      lgEmit({ type: 'ack', at: msg.at });
    } else if (msg.t === 'error') {
      if (lgPending) {
        const fn = lgPending;
        lgPending = null;
        fn({ ok: false, message: msg.message || '房主拒绝了' });
      }
    }
  });
  p.addListener('closed', () => {
    lgState.inLegion = false;
    if (lgPending) {
      const fn = lgPending;
      lgPending = null;
      fn({ ok: false, message: '连接被断开' });
    }
    lgEmit({ type: 'offline' });
  });
}

var __pqBridge = (() => {
  const stub = (msg) => async () => ({ ok: false, message: msg || '该功能需要在电脑版使用' });
  const DESKTOP_ONLY = '📱 手机版暂未开通此功能：请在电脑上使用（房间/联机功能后续迭代）';

  /* ---- 阿刺养成/PK 网页端本地兜底用的辅助（不依赖闭包 data，全部走 localStorage / 全局） ---- */
  function __pqAciProfile() {
    try {
      if (window.PQCore && typeof window.PQCore.getState === 'function') {
        const st = window.PQCore.getState();
        if (st && st.profile) return st.profile;
      }
    } catch (e) {}
    for (const key of ['pq-state-v1', 'pq-state', 'planquest-state']) {
      try { const s = JSON.parse(localStorage.getItem(key) || 'null'); if (s && s.profile) return s.profile; } catch (e) {}
    }
    return {};
  }
  function __pqAciAddPoints(delta) {
    if (!delta) return;
    /* 优先走应用暴露的积分变更，找不到就改 localStorage 里的 profile（尽力而为） */
    try {
      if (window.api && typeof window.api.setProfilePoints === 'function') { window.api.setProfilePoints(delta); return; }
    } catch (e) {}
    for (const key of ['pq-state-v1', 'pq-state', 'planquest-state']) {
      try {
        const s = JSON.parse(localStorage.getItem(key) || 'null');
        if (s && s.profile && typeof s.profile.points === 'number') {
          s.profile.points = Math.max(0, s.profile.points + delta);
          localStorage.setItem(key, JSON.stringify(s));
          return;
        }
      } catch (e) {}
    }
  }
  function __pqAciWeekRate() {
    try {
      const s = (window.PQCore && typeof window.PQCore.getState === 'function') ? window.PQCore.getState() : null;
      const plans = (s && (s.plans || s.today)) || [];
      const arr = Array.isArray(plans) ? plans : [];
      if (!arr.length) return 70;
      const done = arr.filter((p) => p && (p.done || p.completed)).length;
      return Math.round((done / arr.length) * 100);
    } catch (e) { return 70; }
  }

  /* 智能排期 v2：读问卷风险取向 + 已训练的 k_tag，供 solver 做估时校准。
   * 没有训练数据时，solver 用问卷 priorK 兜底（保守1.35/平衡1.15/激进1.00）。 */
  function schedV2Context(ctx) {
    ctx = Object.assign({}, ctx || {});
    try {
      const M = window.PQMirror;
      if (M && typeof M.effectiveValues === 'function' && window.PQAdaptive && window.PQAdaptive.PQData) {
        const rows = (window.PQAdaptive.PQData._tables && window.PQAdaptive.PQData._tables.adapt_log) || [];
        const eff = M.effectiveValues(rows);
        if (eff && eff.risk) ctx.riskOrientation = eff.risk; // 中文「保守/平衡/激进」→ solver 内部映射
      }
    } catch (_) {}
    if (ctx.riskOrientation == null) {
      try { if (data && data.profile && data.profile.riskOrientation != null) ctx.riskOrientation = data.profile.riskOrientation; } catch (_) {}
    }
    /* trainedK：从 adaptive 的历史完成记录聚合成的每 tag 系数（若已有则覆盖问卷先验） */
    try {
      const A = window.PQAdaptive;
      if (A && A.PQData && A.PQData._tables) {
        const hist = A.PQData._tables.task_timing || A.PQData._tables.task_complete || [];
        const k = {};
        hist.forEach((r) => {
          if (!r || !r.tag) return;
          const est = Number(r.estimateMin), act = Number(r.actualMin);
          if (!isFinite(est) || !isFinite(act) || est <= 0) return;
          const ratio = Math.max(0.5, Math.min(3, act / est));
          k[r.tag] = k[r.tag] == null ? ratio : (0.85 * k[r.tag] + 0.15 * ratio);
        });
        if (Object.keys(k).length) ctx.trainedK = Object.assign({}, k, ctx.trainedK || {});
      }
    } catch (_) {}
    return ctx;
  }
  function runSolverV2(tasks, ctx) {
    const V = (typeof window !== 'undefined' && window.PQSolverV2) || null;
    if (!V || typeof V.solve !== 'function') return null;
    try { return V.solve(Object.assign({}, schedV2Context(ctx), { tasks: tasks || [] })); }
    catch (e) { return { ok: false, reason: String(e && e.message || e), code: e && e.code }; }
  }

  /* ===== 两个排期引擎可切换：v2（问卷 priorK 兜底） / v58（经典 v5.8） =====
   * 偏好存 localStorage「pq-sched-engine」；ctx.engine 可临时覆盖（面板切换时用）。
   * 用户选中的引擎优先；该引擎失败/未加载时自动用另一个兜底，保证出得了结果。 */
  const SCHED_ENGINE_KEY = 'pq-sched-engine';
  function getSchedEngine(ctx) {
    let e = ctx && ctx.engine;
    if (!e) { try { e = localStorage.getItem(SCHED_ENGINE_KEY); } catch (_) {} }
    return e === 'v58' ? 'v58' : 'v2'; // 默认 v2
  }
  function setSchedEngine(v) {
    const e = v === 'v58' ? 'v58' : 'v2';
    try { localStorage.setItem(SCHED_ENGINE_KEY, e); } catch (_) {}
    return e;
  }
  function runSolverV58(tasks, ctx) {
    const S = (typeof window !== 'undefined' && window.PQScheduler) || null;
    if (!S || typeof S.planDraft !== 'function') return null;
    try { return S.planDraft(tasks || [], ctx || {}); }
    catch (e) { return { ok: false, reason: String(e && e.message || e) }; }
  }
  function runSchedDraft(tasks, ctx) {
    const eng = getSchedEngine(ctx);
    const order = eng === 'v58'
      ? [['v58', runSolverV58], ['v2', runSolverV2]]
      : [['v2', runSolverV2], ['v58', runSolverV58]];
    let last = null;
    for (const [key, fn] of order) {
      const out = fn(tasks, ctx);
      if (out && out.ok !== false) {
        try { out.engine = key; } catch (_) {} // 标记实际生效引擎，供 UI 高亮
        return out;
      }
      if (out) last = out;
    }
    return last || { ok: false, reason: '排期引擎未加载' };
  }

  /* .pqplan 覆盖留痕：旧计划不真删，AES-256-GCM 加密后藏进 localStorage。
   * 密钥单独存 pq-overwrite-vkey-v1，data 里只留索引，导出的文件看不到明文。 */
  const VAULT_KEY = 'pq-overwrite-vkey-v1';
  const VAULT_STORE = 'pq-overwrite-vault-v1';
  function b64(u8) {
    let s = '';
    for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    return btoa(s);
  }
  function fillRandom(u8) {
    if (window.crypto && window.crypto.getRandomValues) window.crypto.getRandomValues(u8);
    else for (let i = 0; i < u8.length; i++) u8[i] = Math.floor(Math.random() * 256);
    return u8;
  }
  async function webVaultKey() {
    let hex = null;
    try { hex = localStorage.getItem(VAULT_KEY); } catch (_) {}
    if (hex && /^[0-9a-f]{64}$/i.test(hex)) return hex;
    const arr = fillRandom(new Uint8Array(32));
    hex = Array.from(arr, (x) => ('0' + x.toString(16)).slice(-2)).join('');
    try { localStorage.setItem(VAULT_KEY, hex); } catch (_) {}
    return hex;
  }
  async function sealWebVault(payload) {
    const PO = window.PQPlanOverwrite;
    const hex = await webVaultKey();
    const keyBytes = new Uint8Array(hex.match(/../g).map((h) => parseInt(h, 16)));
    const iv = fillRandom(new Uint8Array(12));
    const plain = new TextEncoder().encode(JSON.stringify(payload));
    let blob = null, tag = new Uint8Array(0), alg = 'xor-stream';
    if (window.crypto && window.crypto.subtle) {
      try {
        const key = await window.crypto.subtle.importKey('raw', keyBytes, 'AES-GCM', false, ['encrypt']);
        const buf = new Uint8Array(await window.crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain));
        tag = buf.slice(buf.length - 16);
        blob = buf.slice(0, buf.length - 16);
        alg = 'aes-256-gcm';
      } catch (_) { blob = null; }
    }
    if (!blob) {
      blob = new Uint8Array(plain.length);
      for (let i = 0; i < plain.length; i++) blob[i] = plain[i] ^ keyBytes[i % 32] ^ ((i * 31) & 0xff);
    }
    let sum = '';
    try { sum = (await sha256Hex(JSON.stringify(payload))) || ''; } catch (_) {}
    let store = { v: 1, entries: [] };
    try {
      const old = JSON.parse(localStorage.getItem(VAULT_STORE) || 'null');
      if (old && Array.isArray(old.entries)) store = old;
    } catch (_) {}
    store.entries.push({
      at: payload.at, scope: payload.scope, n: payload.plans.length,
      cipher: { alg, iv: b64(iv), tag: b64(tag), blob: b64(blob) },
    });
    store.entries = store.entries.slice(-(PO ? PO.RULES.VAULT_KEEP : 20));
    try { localStorage.setItem(VAULT_STORE, JSON.stringify(store)); } catch (_) {}
    return PO ? PO.vaultIndex(payload, sum) : { at: payload.at, n: payload.plans.length, sha256: sum };
  }

  const refresh = () => {
    try { emitState(); } catch (e) {}
    /* 计划一改就把闹钟重排：签名没变时原生那边是空转，开销可忽略 */
    if (NATIVE_ON) setTimeout(() => { try { syncReminders(false); } catch (e) {} }, 1200);
  };

  /* ================= 安卓原生能力（PQNative 插件） =================
   * 桌面版没有这些键，调用处一律先判存在再走，所以同一份 app.js 三端通用。
   * 原则：原生能做的走原生（TTS/剪贴板/震动/文件/通知/更新），
   *       原生不在或是浏览器环境，退回 Web API，实在不行才报错。 */
  function nat() {
    try {
      const C = window.Capacitor;
      if (!C) return null;
      const isNative = typeof C.isNativePlatform === 'function' ? C.isNativePlatform() : !!(C.isNative);
      if (!isNative) return null;
      if (C.Plugins && C.Plugins.PQNative) return C.Plugins.PQNative;
      if (typeof C.registerPlugin === 'function') return C.registerPlugin('PQNative');
    } catch (e) {}
    return null;
  }
  const NATIVE_ON = !!nat();

  /* 安卓自更新：GitHub Release 上的 .apk 就是安装包 */
  const PQ_REPO = 'supercalifragilisticexpialidociouer/PlanQuest';
  let updateApk = null;
  let updateApkPath = '';
  const updateStageCbs = [];
  function emitUpdateStage(msg) {
    updateStageCbs.forEach((cb) => { try { cb({ message: msg }); } catch (e) {} });
  }
  async function fetchLatestRelease() {
    const res = await fetch('https://api.github.com/repos/' + PQ_REPO + '/releases/latest', {
      headers: { Accept: 'application/vnd.github+json' },
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const j = await res.json();
    const apk = (j.assets || []).find((a) => /\.apk$/i.test(a.name || '')) || null;
    return { tag: String(j.tag_name || ''), notes: j.body || '', apk };
  }
  function compareVersion(a, b) {
    const pa = String(a || '').split(/[.\-+]/).map((x) => parseInt(x, 10) || 0);
    const pb = String(b || '').split(/[.\-+]/).map((x) => parseInt(x, 10) || 0);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
      const d = (pa[i] || 0) - (pb[i] || 0);
      if (d) return d;
    }
    return 0;
  }

  function blobDownload(name, mime, text) {
    const url = URL.createObjectURL(new Blob([text], { type: mime }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    return name;
  }

  /* 落盘：安卓写「下载/PlanQuest」，浏览器走下载目录 */
  async function saveText(name, mime, text) {
    const n = nat();
    if (n) {
      try {
        const r = await n.saveFile({ name, mime, text });
        if (r && r.ok) return { ok: true, path: r.path || r.name || name, name: r.name || name, uri: r.uri || '', native: true };
        if (r && r.message) return { ok: false, message: r.message };
      } catch (e) {}
    }
    try {
      return { ok: true, path: blobDownload(name, mime, text) };
    } catch (e) {
      return { ok: false, message: '导出失败：' + (e && e.message ? e.message : '未知原因') };
    }
  }

  /* 提醒排期：把「今天到未来 7 天还没打的计划」排成系统闹钟，
   * 应用被划掉、息屏、进省电也能叫醒（桌面版由主进程定时器负责） */
  let lastRemindSig = '';
  async function syncReminders(force) {
    const n = nat();
    if (!n) return { ok: false, reason: 'no-native' };
    try {
      const list = [];
      const now = Date.now();
      const today = new Date();
      for (let i = 0; i < 8 && list.length < 40; i++) {
        const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + i);
        const key = dateKey(d);
        let due = [];
        try { due = plansForDate(key) || []; } catch (e) { due = []; }
        const log = logOf(key);
        for (const p of due) {
          const st = log[p.id];
          if (st && (st.status === 'done' || st.status === 'awaiting')) continue;
          const t = String(p.time || '');
          const m = /^(\d{1,2}):(\d{2})$/.exec(t);
          if (!m) continue;
          const at = new Date(d.getFullYear(), d.getMonth(), d.getDate(), Number(m[1]), Number(m[2]), 0, 0).getTime();
          if (at <= now + 30 * 1000) continue;
          /* 同一天同一计划每天重复：只在首次响过后按 24h 重排 */
          list.push({
            id: p.id + '@' + key,
            at,
            title: '⏰ 该做「' + String(p.title || '计划').slice(0, 40) + '」了',
            body: '计划时间 ' + t + '，完成后 +' + (Number(p.points) || 0) + ' 积分',
            repeatMs: 0,
          });
        }
      }
      const sig = list.map((x) => x.id + ':' + x.at).join('|');
      if (!force && sig === lastRemindSig) return { ok: true, scheduled: list.length, cached: true };
      lastRemindSig = sig;
      const r = await n.setReminders({ list });
      const exact = !!(r && r.exact);
      return { ok: true, scheduled: list.length, exact, needExact: !exact };
    } catch (e) {
      return { ok: false, message: String(e && e.message || e) };
    }
  }

  /* 通知按钮留下的动作（完成 / 稍后）：回到前台时取走并执行 */
  const reminderHandlers = [];
  async function drainReminderActions() {
    const n = nat();
    if (!n) return;
    try {
      const r = await n.pendingActions();
      const list = (r && r.list) || [];
      for (const a of list) {
        if (a.action === 'done') {
          const planId = String(a.planId || '').split('@')[0];
          if (!planId) continue;
          const res = doCheckin(planId, dateKey());
          if (res && res.ok) {
            saveNow();
            refresh();
            reminderHandlers.forEach((cb) => { try { cb({ ...a, planId, result: res }); } catch (e) {} });
          } else if (res && res.needPassword) {
            reminderHandlers.forEach((cb) => { try { cb({ ...a, planId, needPassword: true }); } catch (e) {} });
          }
        } else if (a.action === 'snooze') {
          const planId = String(a.planId || '').split('@')[0];
          if (!planId) continue;
          data.snooze[planId] = Date.now() + (Number(data.settings.snoozeMinutes) || 10) * 60000;
          saveNow();
          refresh();
        }
      }
      if (list.length) syncReminders(true);
    } catch (e) {}
  }

  /* 堡垒模式数据存取（本体在 pq-fortress.js 全局 PQFortress，脚本先于本文件加载） */
  function fortressData() {
    if (!data.fortress || typeof data.fortress !== 'object') data.fortress = {};
    const c = typeof PQFortress !== 'undefined' ? PQFortress.ensure(data.fortress) : data.fortress;
    /* 三端同源：已有全局守护密码的老账户，启动时一次性合并到一把钥匙 */
    if (typeof PQFortress !== 'undefined' && guardian && typeof guardian.hasPassword === 'function'
      && guardian.hasPassword() && PQFortress.needsMerge(c)) {
      try { PQFortress.migrate(c); saveNow(); } catch (_) {}
    }
    return c;
  }

  /* 安卓：启动排一次闹钟；回到前台结算通知按钮动作（完成 / 稍后） */
  if (NATIVE_ON) {
    async function ensureNotifyPerm() {
      const n = nat();
      if (!n) return;
      let asked = '';
      try { asked = localStorage.getItem('pq-notify-asked-v1') || ''; } catch (e) {}
      try {
        const p = await n.permState();
        /* Android 13+ 首次必须弹系统授权，否则到点提醒全是哑的 */
        if (p && p.notify === false && !asked) {
          try { localStorage.setItem('pq-notify-asked-v1', '1'); } catch (e) {}
          await n.requestPermission({ name: 'notify' });
        }
      } catch (e) {}
    }
    setTimeout(() => {
      try { syncReminders(true); } catch (e) {}
      drainReminderActions();
      ensureNotifyPerm();
    }, 2500);
    setInterval(() => { drainReminderActions(); }, 60 * 1000);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        drainReminderActions();
        try { syncReminders(false); } catch (e) {}
      }
    });
  }

  /* ================= 局域网自习房（成员端） =================
   * WebView 里没有裸 TCP，socket 下沉到原生 LanRoom 插件；
   * 协议语义由 www/room-lan.js（window.PQRoom）负责，和电脑版成员端一一对应。
   * 手机只当成员：开房要监听端口，电脑版仍是房主。 */
  function pqroom() {
    try {
      return (window.PQRoom && typeof window.PQRoom === 'object') ? window.PQRoom : null;
    } catch (e) { return null; }
  }

  /* 娱乐房入场费：按剩余时长每 30 分钟 15 分，最低 15、最高 60（与电脑版一致） */
  const funJoinFee = (leftMinutes) => Math.min(60, Math.max(15, Math.ceil(leftMinutes / 30) * 15));

  function roomStatus() {
    const r = pqroom();
    if (!r || typeof r.available !== 'function' || !r.available()) return { inRoom: false };
    try { return r.status(); } catch (e) { return { inRoom: false }; }
  }

  /* 事件转发：房间帧（画面）太密，只对「结构变化」补一次状态广播 */
  function roomEventTick(evt) {
    try {
      if (evt && (evt.type === 'snapshot' || evt.type === 'closed' || evt.type === 'funEnded')) {
        refresh();
      }
    } catch (e) {}
  }

  const api = {
    /* ---- v5.7 自适应算法 / 压力表 ---- */
    pressureTask: async (task) => {
      const s = await snapshot();
      const st = (typeof window !== 'undefined' && window.PQPressure) || null;
      if (!st) return { show: false };
      if (st.isOff(s)) return { show: false, off: true };
      return st.taskSignal(task, s, Date.now());
    },
    pressureLoad: async () => {
      const s = await snapshot();
      const st = (typeof window !== 'undefined' && window.PQPressure) || null;
      if (!st || st.isOff(s)) return { show: false };
      return st.loadSignal(s, Date.now());
    },
    pressureMaybePrompt: async () => {
      const s = await snapshot();
      const st = (typeof window !== 'undefined' && window.PQPressure) || null;
      if (!st || st.isOff(s)) return { show: false };
      return st.shouldPrompt(s, Date.now());
    },
    pressureSetEnabled: async (on) => {
      /* 就地关闭：写 core 的 data.adaptive，随 saveNow 落盘；不进 updateSettings 的白名单 */
      try {
        data.adaptive = data.adaptive || {};
        data.adaptive.pressureEnabled = !!on;
        saveNow();
        refresh();
        return { ok: true, pressureEnabled: !!on };
      } catch (e) { return { ok: false, reason: String(e && e.message || e) }; }
    },
    adaptiveLevel: async () => {
      const A = (typeof window !== 'undefined' && window.PQAdaptive) || null;
      return A ? { level: A.currentLevel(), version: A.CONST.TARGET_VERSION } : { level: 'normal' };
    },
    adaptiveRecompute: async () => {
      const A = (typeof window !== 'undefined' && window.PQAdaptive) || null;
      if (!A) return { ok: false };
      const rec = await A.userLoadRisk(Date.now(), {});
      const s = await snapshot();
      const ad = (s && s.adaptive) || {};
      const r = await A.applyLoadLevel(rec, { now: Date.now(), pending: ad.pending });
      return { ok: true, risk: rec, levelChange: r };
    },
    adaptivePlan: async (tasks, ctx) => {
      const st = (typeof window !== 'undefined' && window.PQPressure) || null;
      return st ? st.planToday(tasks || [], ctx || {}) : { tasks: [], g: 0 };
    },
    /* 智能排表草案（不写入，供按钮版 / 对话版共用）
     * 两个引擎可切换：v2（问卷 priorK 兜底）/ v58（经典 v5.8）。
     * 按用户偏好选引擎，偏好引擎失败时自动用另一个兜底，保证老端不炸。 */
    planDraft: async (tasks, ctx) => runSchedDraft(tasks, ctx),
    scheduleDraft: async (tasks, ctx) => runSchedDraft(tasks, ctx),
    /* 显式指定引擎版本，供设置页 / 自测调用 */
    planDraftV2: async (tasks, ctx) => {
      const v2 = runSolverV2(tasks, ctx);
      return v2 || { ok: false, reason: 'v2 排期引擎未加载' };
    },
    planDraftV58: async (tasks, ctx) => {
      const v58 = runSolverV58(tasks, ctx);
      return v58 || { ok: false, reason: 'v5.8 排期引擎未加载' };
    },
    /* 引擎偏好读写：排期面板切换开关调用 */
    schedEngine: async (ctx) => ({ ok: true, engine: getSchedEngine(ctx) }),
    setSchedEngine: async (v) => ({ ok: true, engine: setSchedEngine(v) }),
    adaptiveHistory: async () => {
      const A = (typeof window !== 'undefined' && window.PQAdaptive) || null;
      if (!A || !A.PQData) return { ok: false };
      const rows = A.PQData._tables.adapt_log || [];
      const levelEvents = rows.filter((r) => r && r.action === 'level_change' && !r.revoked)
        .sort((a, b) => (b.id || 0) - (a.id || 0));
      const last = levelEvents[0] || null;
      return {
        ok: true,
        level: A.currentLevel ? A.currentLevel() : 'normal',
        count: levelEvents.length,
        last: last ? {
          id: last.id, table: last.target_table || 'fortress_level_log',
          targetId: last.target_id, before: last.state_before, after: last.state_after,
          date: last.date, reason: last.reason,
        } : null,
      };
    },
    adaptiveUndo: async (table, id) => {
      const A = (typeof window !== 'undefined' && window.PQAdaptive) || null;
      if (!A) return { ok: false };
      try { return await A.revert(table, id); } catch (e) { return { ok: false, reason: String(e && e.message || e) }; }
    },
    /* 状态 */
    getState: async () => {
      const s = await snapshot();
      /* 房间状态由原生成员端说了算，覆盖核心层的空壳 */
      try { s.room = roomStatus(); } catch (e) {}
      /* 安卓原生层的开机自启真实状态（桌面版由 preload 提供 autoStartReal） */
      try {
        if (window.NativeGuard && typeof window.NativeGuard.autoStartOn === 'function') {
          s.autoStartReal = !!(await window.NativeGuard.autoStartOn());
        }
      } catch (e) {}
      return s;
    },
    onState: (cb) => onState(cb),
    onToast: (cb) => onToast(cb),
    onReminder: (cb) => cb,           // 手机版提醒走系统通知，无需窗口
    onRoom: (cb) => {
      const r = pqroom();
      if (!r || typeof cb !== 'function') return () => {};
      return r.onRoom((evt) => {
        roomEventTick(evt);
        try { cb(evt); } catch (e) {}
      });
    },
    onUnlisted: (cb) => {
      // 原生守护检测到名单外 App 时会回调
      if (window.NativeGuard && window.NativeGuard.onUnlisted) window.NativeGuard.onUnlisted(cb);
      return () => {};
    },

    /* 计划与打卡 */
    savePlan: async (p) => {
      /* 桌面版签名叫 api.savePlan({plan, password})，这里统一拆开喂给 pq-core */
      const plan = p && p.plan ? { ...p.plan, ...(p.password ? { password: p.password } : {}) } : p;
      const r = savePlan(plan);
      refresh();
      return r;
    },
    deletePlan: async (p) => {
      const r = typeof p === 'string' ? deletePlan(p) : deletePlan(p?.id, p?.password);
      refresh();
      if (r.needPassword) return r;
      return r;
    },
    /* 阶段任务面板（与桌面 preload 同签名） */
    stageList: async () => (window.PQCoreStage ? window.PQCoreStage.list() : { ok: false, tasks: [] }),
    stageCreate: async (p) => { const r = window.PQCoreStage ? window.PQCoreStage.create(p) : { ok: false }; refresh(); return r; },
    stageEdit: async (p) => { const r = window.PQCoreStage ? window.PQCoreStage.edit(p) : { ok: false }; refresh(); return r; },
    stageBatchEdit: async (p) => { const r = window.PQCoreStage ? window.PQCoreStage.batch(p) : { ok: false }; refresh(); return r; },
    stageDelete: async (id) => { const r = window.PQCoreStage ? window.PQCoreStage.remove(id) : { ok: false }; refresh(); return r; },
    stageClear: async (p) => { const r = window.PQCoreStage ? window.PQCoreStage.clear(p) : { ok: false }; refresh(); return r; },
    stageComplete: async (id) => { const r = window.PQCoreStage ? window.PQCoreStage.complete(id) : { ok: false }; refresh(); return r; },
    stageStatus: async (id, status) => { const r = window.PQCoreStage ? window.PQCoreStage.status(id, status) : { ok: false }; refresh(); return r; },
    stageCopy: async (id) => { const r = window.PQCoreStage ? window.PQCoreStage.copy(id) : { ok: false }; refresh(); return r; },
    stageMove: async (id, date) => { const r = window.PQCoreStage ? window.PQCoreStage.move(id, date) : { ok: false }; refresh(); return r; },
    stageStats: async (date) => (window.PQCoreStage ? window.PQCoreStage.stats(date) : { total: 0 }),
    dailyOverview: async (date) => (window.PQCoreStage ? window.PQCoreStage.dailyOverview(date) : { ok: false }),
    dailyEdit: async (p) => { const r = window.PQCoreStage ? window.PQCoreStage.dailyEdit(p) : { ok: false }; refresh(); return r; },
    dailyDelete: async (p) => { const r = window.PQCoreStage ? window.PQCoreStage.dailyDelete(p) : { ok: false }; refresh(); return r; },
    dailyClear: async (p) => { const r = window.PQCoreStage ? window.PQCoreStage.dailyClear(p) : { ok: false }; refresh(); return r; },
    dailyBatch: async (p) => { const r = window.PQCoreStage ? window.PQCoreStage.dailyBatch(p) : { ok: false }; refresh(); return r; },
    stageGroup: async () => (window.PQCoreStage ? window.PQCoreStage.group() : {}),
    stageHeat: async (date) => (window.PQCoreStage ? window.PQCoreStage.heat(date) : { level: 0 }),
    togglePlan: async (a, b) => {
      /* 桌面包是 (id, enabled)，手机版内部按对象走 —— 两种都收 */
      const id = a && typeof a === 'object' ? a.id : a;
      const enabled = a && typeof a === 'object' ? a.enabled : b;
      const r = togglePlan(id, enabled);
      refresh();
      return r;
    },
    checkin: async (id, password) => { const r = doCheckin(id, dateKey(), password); refresh(); return r; },
    undoCheckin: async (id) => { const r = undoCheckin(id); refresh(); return r; },
    makeupAdd: async (p) => { const r = makeupAdd(p); refresh(); return r; },
    testReminder: async (planId) => {
      const key = dateKey();
      const due = plansForDate(key);
      const plan = data.plans.find((p) => p.id === planId)
        || due.find((p) => (logOf(key)[p.id] || {}).status !== 'done')
        || due[0] || data.plans[0];
      const n = nat();
      if (!n) return { ok: false, message: '这台设备不支持系统通知' };
      try {
        const r = await n.notifyNow({
          id: 'test-' + Date.now(),
          title: plan ? '⏰ 该做「' + String(plan.title).slice(0, 40) + '」了' : '⏰ 这是一条测试提醒',
          body: plan ? '计划时间 ' + plan.time + '，完成后 +' + (Number(plan.points) || 0) + ' 积分' : '点通知上的「完成」或「稍后 10 分钟」试试',
          planId: plan ? plan.id : '',
        });
        return r && r.ok ? { ok: true, test: true } : { ok: false, message: (r && r.message) || '通知发不出去，检查通知权限' };
      } catch (e) { return { ok: false, message: String(e) }; }
    },

    /* 设置与资料 */
    updateSettings: async (patch) => {
      const p = { ...(patch || {}) };
      if ('eyeCare' in p || 'eyeCarePlan' in p) return { ok: false, needPassword: true }; // 与桌面版一致：护眼开关/节奏必须走密码通道
      for (const k of ['autoStart', 'closeToTray', 'sound', 'theme', 'snoozeMinutes', 'repeatRemind', 'netMode']) {
        if (k in p) data.settings[k] = p[k];
      }
      if ('guideDone' in p) data.settings.guideDone = !!p.guideDone;
      /* 异地通道中继配置：只接受合法结构（urls 非空），与桌面版 settings:update 的清洗一致 */
      if ('netTurn' in p) {
        const t = p.netTurn;
        data.settings.netTurn =
          t && t.urls && String(t.urls).trim()
            ? { urls: String(t.urls).trim().slice(0, 500), username: String(t.username || '').slice(0, 100), credential: String(t.credential || '').slice(0, 100) }
            : null;
      }
      if ('netMode' in p && p.netMode !== 'relay') data.settings.netMode = 'direct';
      /* 开机自启：真正落到安卓原生层（BOOT_COMPLETED 拉起提醒服务） */
      if ('autoStart' in p && window.NativeGuard && typeof window.NativeGuard.setAutoStart === 'function') {
        try { await window.NativeGuard.setAutoStart(!!p.autoStart); } catch (e) {}
      }
      saveNow(); refresh();
      return { ok: true, settings: { ...data.settings } };
    },
    profileUpdate: async (patch) => {
      for (const k of ['name', 'avatar']) if (patch && k in patch) data.profile[k] = String(patch[k]).slice(0, 12);
      if (patch && 'avatarImg' in patch) data.profile.avatarImg = String(patch.avatarImg || '').slice(0, 200000);
      if (patch && 'gender' in patch) data.profile.gender = ['保密', '男', '女'].indexOf(patch.gender) >= 0 ? patch.gender : '保密';
      if (patch && 'birthday' in patch) { const b = String(patch.birthday || '').trim(); data.profile.birthday = /^\d{4}-\d{2}-\d{2}$/.test(b) ? b : ''; }
      if (patch && 'province' in patch) data.profile.province = String(patch.province || '').slice(0, 20);
      if (patch && 'city' in patch) data.profile.city = String(patch.city || '').slice(0, 20);
      if (patch && 'ageBand' in patch) data.profile.ageBand = ['hidden', 'student', 'fresh', 'years', 'veteran'].indexOf(patch.ageBand) >= 0 ? patch.ageBand : 'hidden';
      if (patch && 'relationLevel' in patch) data.profile.relationLevel = Math.max(1, Math.min(4, Number(patch.relationLevel) || 1));
      if (patch && 'createdAt' in patch && !data.profile.createdAt) data.profile.createdAt = String(patch.createdAt || '').slice(0, 10);
      const SID = window.PQSocialId;
      if (SID && 'socialId' in (patch || {})) {
        const id = SID.normId(patch.socialId);
        if (!id) return { ok: false, message: `ID 至少 ${SID.ID_MIN} 个字` };
        data.profile.socialId = id;
      }
      if ('bio' in (patch || {})) data.profile.bio = SID ? SID.normBio(patch.bio) : String(patch.bio || '').slice(0, 80);
      if ('share' in (patch || {})) data.profile.share = SID ? SID.normalizeShare(patch.share) : (patch.share || {});
      saveNow(); refresh();
      return { ok: true, socialId: data.profile.socialId, bio: data.profile.bio, share: { ...data.profile.share } };
    },

    /* 结缘匹配码：网页/安卓端同样要「先结缘才给码」；好友功能本身依赖桌面中继，
       这里只做门禁判断 + 本地生成，粘贴结缘仍提示走中继。 */
    friendMkcode: async (ctx) => {
      const SID = window.PQSocialId;
      const gate = SID ? SID.canMakeCode(ctx || {}) : { ok: false, reason: '社交身份模块未加载' };
      if (!gate.ok) return { ok: false, message: gate.reason };
      const uid = (SID && SID.normId(data.profile.socialId)) || '';
      if (!uid) return { ok: false, message: '还没有你的社交 ID，去设置页设一个' };
      const alias = String(data.profile.name || '我').slice(0, 12);
      const code = 'PQ-' + Math.random().toString(36).slice(2, 6).toUpperCase() + Math.random().toString(36).slice(2, 6).toUpperCase();
      return { ok: true, uid, alias, code, via: gate.via };
    },
    friendBondCode: async () => ({ ok: false, message: '粘贴匹配码结缘要在电脑版完成' }),

    /* 守护 */
    guardInfo: async () => guardian.publicInfo(),
    /* 守护密码反暴力门禁：只校验+计数，不执行业务；供密码弹窗显示"剩余次数/锁定倒计时" */
    guardCheckPassword: async (pw) => (typeof guardian.verifyGuarded === 'function' ? guardian.verifyGuarded(pw) : { ok: guardian.verify(pw) }),
    guardAttemptStatus: async () => (typeof guardian.attemptStatus === 'function' ? guardian.attemptStatus() : { locked: false, remainMs: 0, attemptsLeft: 3 }),
    guardSetup: (info) => guardSetup(info || {}),
    guardSetLists: (p) => guardSetLists(p || {}),
    /* 违规处置等级 L1~L4：L1 提醒 / L2 遮挡 / L3 回桌面 / L4 加摩擦 */
    guardSetEnforceLevel: (p) => (typeof guardSetEnforceLevel === 'function' ? guardSetEnforceLevel(p || {}) : { ok: false }),
    guardEnforceInfo: async () => (window.NativeGuard && typeof window.NativeGuard.enforceInfo === 'function'
      ? await window.NativeGuard.enforceInfo() : { level: (guardian.publicInfo().enforceLevel || 3), deviceAdmin: false }),
    /* 忘记守护密码：三重保险（网页端验证码在软件内显示，不发信） */
    guardForgotInfo: async () => (window.PQCoreGuardForgot ? window.PQCoreGuardForgot.info() : { hasHint: false, hasRecovery: false, cooldownMs: 0, meltdown: {}, archive: [] }),
    guardForgotAttempt: async (pw) => (window.PQCoreGuardForgot ? window.PQCoreGuardForgot.attempt(pw) : { ok: false }),
    guardForgotHint: async () => (window.PQCoreGuardForgot ? window.PQCoreGuardForgot.hint() : { ok: false }),
    guardForgotRecover: async (code) => (window.PQCoreGuardForgot ? window.PQCoreGuardForgot.recover(code) : { ok: false }),
    guardForgotMeltRequest: async () => (window.PQCoreGuardForgot ? window.PQCoreGuardForgot.meltRequest() : { ok: false }),
    guardForgotMeltVerify: async (code) => (window.PQCoreGuardForgot ? window.PQCoreGuardForgot.meltVerify(code) : { ok: false }),
    guardForgotMeltCancel: async (reason) => (window.PQCoreGuardForgot ? window.PQCoreGuardForgot.meltCancel(reason) : { ok: false }),
    guardForgotMeltTick: async () => (window.PQCoreGuardForgot ? window.PQCoreGuardForgot.tick() : null),
    /* 网页端没有本机 SMTP，邮件通道相关给出明确降级提示 */
    guardMailGet: async () => ({ host: '', port: 587, secure: false, user: '', pass: '', from: '' }),
    guardMailSet: async () => ({ ok: false, error: '网页/安卓版不直发邮件，验证码在软件内显示' }),
    guardMailTest: async () => ({ ok: false, error: '网页/安卓版不直发邮件' }),

    /* ---------- 堡垒模式（手机/网页软约束：页面内遮罩 + 状态卡，无进程级拦截） ---------- */
    /* 一把钥匙：堡垒复用全局守护密码，和桌面端同一套口径 */
    fortressGet: async () => {
      return PQFortress.uiView(fortressData());
    },
    fortressSetup: async (opts) => {
      /* 一把钥匙：堡垒不另设密码，没全局守护密码就先去守护页建 */
      if (!(guardian && guardian.hasPassword && guardian.hasPassword())) {
        return { ok: false, reason: '先在「守护」页设置守护密码——堡垒和强制模式共用这一把。' };
      }
      const r = PQFortress.setup(fortressData(), opts || {});
      if (r.ok) saveNow();
      return r;
    },
    fortressMerge: async (pw) => {
      if (!(guardian && guardian.hasPassword && guardian.hasPassword())) {
        return { ok: false, reason: '还没有全局守护密码，先到「守护」页创建。' };
      }
      if (!guardian.verify(String(pw || ''))) return { ok: false, reason: '守护密码不对，合并不予执行。' };
      const r = PQFortress.migrate(fortressData());
      if (r.ok) saveNow();
      return { ...r, line: '堡垒已经只认这把全局守护密码，旧密码和旧恢复码都作废了。' };
    },
    fortressCoolingCancel: async () => {
      const r = PQFortress.coolingCancel(fortressData());
      if (r.ok) saveNow();
      return r;
    },
    fortressRelease: async (pw) => {
      const v = PQFortress.verify(fortressData(), pw);
      if (!v.ok) { saveNow(); return { ok: false, ...v }; }
      const r = PQFortress.release(fortressData());
      if (r.ok) saveNow();
      return r;
    },
    fortressRecover: async (code) => {
      const r = PQFortress.recover(fortressData(), code);
      if (r.ok) saveNow();
      return r;
    },
    fortressMeltdownStart: async (answer) => {
      const r = PQFortress.meltdownStart(fortressData(), answer);
      if (r.ok) saveNow();
      return r;
    },
    fortressVerifyGuest: async (code) => PQFortress.verifyGuest(fortressData(), code),
    fortressTick: async () => {
      const d = fortressData();
      const t = PQFortress.meltdownTick(d);
      if (t.message || t.released) saveNow();
      return { view: PQFortress.uiView(d), tick: { state: t.state, message: t.message || null, hoursLeft: t.hoursLeft, released: !!t.released } };
    },
    fortressAllowCloseOnce: async () => ({ ok: true }),
    fortressQuitNow: async () => ({ ok: true }),
    onFortressLockPrompt: (cb) => cb,
    onFortressNotice: (cb) => cb,
    /* ---------- 规则集市（网页/手机：页面内软约束，无进程级拦截） ---------- */
    rulesList: async () => (window.PQCoreRules ? window.PQCoreRules.list() : { list: [], templates: [], enabled: false, archive: [] }),
    rulesSave: async (rule) => (window.PQCoreRules ? window.PQCoreRules.save(rule) : { ok: false, reason: '规则模块没加载' }),
    rulesDelete: async (id) => (window.PQCoreRules ? window.PQCoreRules.del(id) : { ok: false }),
    rulesToggle: async (id) => (window.PQCoreRules ? window.PQCoreRules.toggle(id) : { ok: false }),
    rulesSetEnabled: async (on) => (window.PQCoreRules ? window.PQCoreRules.setEnabled(on) : { ok: false }),
    rulesConflicts: async (candidate) => (window.PQCoreRules ? window.PQCoreRules.conflicts(candidate) : []),
    rulesImport: async (raw) => (window.PQCoreRules ? window.PQCoreRules.importPack(raw) : { ok: false, reason: '规则模块没加载' }),
    rulesExport: async (meta) => (window.PQCoreRules ? window.PQCoreRules.exportPack(meta) : { rules: [] }),
    rulesTick: async () => (window.PQCoreRules ? window.PQCoreRules.tick() : null),
    onRuleAction: (cb) => {
      const h = (e) => cb(e.detail);
      window.addEventListener('pq-rule-action', h);
      return () => window.removeEventListener('pq-rule-action', h);
    },
    onRuleMood: (cb) => {
      const h = (e) => cb(e.detail);
      window.addEventListener('pq-rule-mood', h);
      return () => window.removeEventListener('pq-rule-mood', h);
    },

    guardToggle: (p) => guardToggle(p || {}),
    guardProcesses: () => guardProcesses(),
    guardAdminRestart: async () => ({ ok: true, alreadyAdmin: true }),
    guardRedeemGray: (p) => guardRedeemGray(p || {}),

    /* 积分商城 */
    shopInit: async () => { ensureShopDefaults(); return { ok: true }; },
    shopAddItem: async (item) => { const r = shopAddItem(item); refresh(); return r; },
    shopDeleteItem: async (payload) => { const r = shopDeleteItem(payload); refresh(); return r; },
    shopRedeem: async (id) => { const r = shopRedeem(id); refresh(); return r; },
    shopRescueStart: async () => { const r = shopRescueStart(); refresh(); return r; },
    microComplete: async (step) => { const r = microComplete(step); refresh(); return r; },
    creditBorrow: async (n) => { const r = creditBorrow(n); refresh(); return r; },
    creditState: async () => creditState(),
    creditPenalize: async ({ amount, note } = {}) => { const r = creditPenalize(amount, note); refresh(); return r; },
    creditEvent: async ({ type, note } = {}) => { const r = creditEvent(type, note); refresh(); return r; },

    /* 军团纪律（规则与桌面端同源：web/legion-discipline.js） */
    discState: async () => disciplineState(),
    discSession: async (s) => { const r = disciplineSession(s || {}); refresh(); return r; },
    discContractNew: async (p) => { const r = discContractNew(p || {}); refresh(); return r; },
    discContractSettle: async (p) => { const r = discContractSettle(p || {}); refresh(); return r; },
    discScan: async () => discScan(),
    discReview: async (p) => { const r = discReview(p || {}); refresh(); return r; },
    discThaw: async () => { const r = discThaw(); refresh(); return r; },
    pkToken: async () => ({
      ok: false,
      source: 'none',
      masked: '',
      hint: '手机版不做 PK 布告栏；电脑上配置后 token 会自动读取本机 gh / git 凭据。',
    }),
    pkTokenRefresh: async () => ({
      ok: false,
      source: 'none',
      masked: '',
      hint: '手机版不做 PK 布告栏；请在电脑上完成 GitHub 授权。',
    }),
    pkOauthStart: async () => ({ ok: false, status: 'unsupported', message: '手机版不做 PK 布告栏，请在电脑上登录 GitHub' }),
    pkOauthPoll: async () => ({ status: 'unsupported', message: '手机版不支持该操作' }),
    pkOauthCancel: async () => ({ ok: true }),
    pkOauthLogout: async () => ({ ok: true }),
    openExternal: async (url) => {
      const n = nat();
      if (n) {
        try { const r = await n.openUrl({ url: String(url) }); if (r && r.ok) return { ok: true }; } catch (e) {}
      }
      try {
        window.open(url, '_blank', 'noopener');
        return { ok: true };
      } catch (e) {
        return { ok: false };
      }
    },
    witnessSet: async (p) => { const r = witnessSet(p); refresh(); return r; },

    /* 三件事 / 番茄钟 */
    mitAdd: async (t) => { const r = mitAdd(t); refresh(); return r; },
    mitToggle: async (id) => { const r = mitToggle(id); refresh(); return r; },
    mitDelete: async (id) => { const r = mitDelete(id); refresh(); return r; },
    focusComplete: async (p) => { const r = focusComplete(p || {}); refresh(); return r; },
    focusToggle: async () => ({ ok: true, focusMode: false }), // 桌面图标隐藏为桌面专属

    /* 目标 / 契约 */
    goalAdd: async (g) => { const r = goalAdd(g); refresh(); return r; },
    goalDelete: async (id) => { const r = goalDelete(id); refresh(); return r; },
    goalAddMilestone: async (p) => { const r = goalAddMilestone(p); refresh(); return r; },
    goalDeleteMilestone: async (p) => { const r = goalDeleteMilestone(p); refresh(); return r; },
    goalToggleMilestone: async (p) => { const r = goalToggleMilestone(p); refresh(); return r; },
    contractAdd: async (c) => { const r = contractAdd(c); refresh(); return r; },
    contractCheckin: async (id) => { const r = contractCheckin(id); refresh(); return r; },
    contractPay: async (p) => { const r = contractPay(p || {}); refresh(); return r; },
    contractDelete: async (id) => { const r = contractDelete(id); refresh(); return r; },
    contractProjectAdd: async (p) => { const r = contractProjectAdd(p); refresh(); return r; },
    contractProjectDelete: async (id) => { const r = contractProjectDelete(id); refresh(); return r; },
    contractProjectPay: async (p) => { const r = contractProjectPay(p || {}); refresh(); return r; },
    contractInvite: async (p) => { const r = contractInvite(p || {}); refresh(); return r; },
    contractInviteAccept: async (p) => { const r = contractInviteAccept(p || {}); refresh(); return r; },
    contractReport: async (p) => contractReport(p || {}),

    /* 小结 / 复盘 */
    diarySave: async (p) => { const r = diarySave(p || {}); refresh(); return r; },
    reviewSetItems: async (p) => { const r = reviewSetItems(p || {}); refresh(); return r; },

    /* 护眼模式（原生悬浮窗实现） */
    eyeCareToggle: (p) => eyeCareToggle(p || {}),
    eyeCarePlan: (p) => eyeCareSetPlan(p || {}),
    eyeCareTest: async () => {
      if (window.NativeGuard && window.NativeGuard.eyeCareTest) return window.NativeGuard.eyeCareTest();
      return { ok: false, message: '当前端不支持预览，桌面版可直接试一次' };
    },
    eyeCareSkip: (p) => eyeCareSkip(p || {}),
    eyeCareDone: async () => { if (window.NativeGuard) await window.NativeGuard.eyeCareDone(); return { ok: true }; },
    eyeCareInfo: async () => {
      if (window.NativeGuard) { try { return await window.NativeGuard.eyeCareInfo(); } catch (e) {} }
      return { enabled: !!data.settings.eyeCare, phase: 'idle', endsAt: 0 };
    },
    onEyeCare: (cb) => {
      if (window.NativeGuard && window.NativeGuard.onEyeCare) return window.NativeGuard.onEyeCare(cb);
      return () => {};
    },

    /* 导出 */
    exportCsv: async () => {
      const r = exportCsv();
      if (!r || !r.ok) return r || { ok: false };
      const saved = await saveText('PlanQuest明细-' + dateKey() + '.csv', 'text/csv', '\ufeff' + String(r.csv || ''));
      return { ...saved, ok: saved.ok, csv: r.csv };
    },
    exportData: async () => {
      const r = exportData();
      if (!r || !r.ok) return r || { ok: false };
      return saveText('PlanQuest数据-' + dateKey() + '.json', 'application/json', String(r.json || ''));
    },
    /* 打卡日历图：与桌面版同一套配色和文案，手机上落成 HTML 存进「下载」再分享出去 */
    exportCalendar: async () => {
      try {
        const m = snapshot().month;
        const cells = m.days.map((d) => {
          const rate = d.due ? d.done / d.due : null;
          let bg = '#ebedf0';
          if (rate !== null) {
            if (rate === 0) bg = '#ffd7d5';
            else if (rate < 0.34) bg = '#d6f5d6';
            else if (rate < 0.67) bg = '#8fe88f';
            else if (rate < 1) bg = '#4fc44f';
            else bg = '#216e39';
          }
          return '<td title="' + d.key + '：' + d.done + '/' + d.due + '" style="background:' + bg + (d.isToday ? ';outline:3px solid #1f6feb' : '') + '">' + d.day + '</td>';
        }).join('');
        const html = '<!doctype html><html lang="zh"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
          + '<title>PlanQuest 打卡日历 ' + m.year + '年' + m.month + '月</title>'
          + '<style>body{font-family:system-ui,sans-serif;display:flex;flex-direction:column;align-items:center;padding:24px;color:#1f2328;background:#fff}'
          + 'h1{font-size:20px}table{border-collapse:separate;border-spacing:6px}td{width:44px;height:44px;border-radius:8px;text-align:center;vertical-align:middle;font-size:14px;color:#333}'
          + '.legend{margin-top:16px;font-size:12px;color:#57606a}.legend i{display:inline-block;width:14px;height:14px;border-radius:3px;vertical-align:-2px;margin:0 3px}'
          + '.tip{margin-top:20px;color:#8b949e;font-size:12px}</style></head><body>'
          + '<h1>🗓️ PlanQuest 打卡日历 · ' + m.year + ' 年 ' + m.month + ' 月</h1>'
          + '<table><tr>' + '<td></td>'.repeat(m.firstWeekday) + cells + '</tr></table>'
          + '<div class="legend">完成度：<i style="background:#ffd7d5"></i>0% <i style="background:#d6f5d6"></i>1-33% <i style="background:#8fe88f"></i>34-66% <i style="background:#4fc44f"></i>67-99% <i style="background:#216e39"></i>100% <i style="background:#ebedf0"></i>无计划</div>'
          + '<div class="tip">截图分享，或在电脑浏览器里打开后 Ctrl+P 打印</div></body></html>';
        const saved = await saveText('PlanQuest打卡日历-' + m.year + '-' + m.month + '.html', 'text/html', html);
        return saved;
      } catch (e) { return { ok: false, message: String(e) }; }
    },
    /* 数据目录：安卓没有「文件夹」，改成把备份包直接分享出去（微信/网盘/邮件都行） */
    openDataFolder: async () => {
      const n = nat();
      const json = JSON.stringify(data, null, 2);
      if (n) {
        try {
          const r = await n.shareFileData({ name: 'PlanQuest数据-' + dateKey() + '.json', mime: 'application/json', text: json, title: '分享数据备份' });
          if (r && r.ok) return { ok: true, shared: true, path: '已分享' };
        } catch (e) {}
      }
      return saveText('PlanQuest数据-' + dateKey() + '.json', 'application/json', json);
    },


/* ===== 【我的】认知档案接口（镜子，不是表单）===== */
    mirrorInfo: async () => {
      const M = window.PQMirror;
      const A = window.PQAdaptive;
      /* 网页版兜底：即使 pq-mirror.js 因任何原因没挂到 window，也不再弹
       * 「当前端不支持认知档案」——用 profile 里的数据渲染一个可用的镜子。 */
      if (!M) {
        const p = (data && data.profile) || {};
        const risk = p.riskOrientation || p.risk || '平衡';
        return {
          ok: true, fallback: true,
          memory: { count: 0, firstAt: 0, chatDays: 0, firstText: '' },
          relation: { level: Number(p.relationLevel) || 1, name: '初识' },
          declaration: null,
          effective: { tone: 0.6, risk: risk, source: 'default' },
          canCalibrate: true,
          levelName: '初识',
        };
      }
      const rows = (A && A.PQData && A.PQData._tables && A.PQData._tables.adapt_log) || [];
      const ev = (A && A.PQData && A.PQData._tables && A.PQData._tables.behavior_event) || [];
      const mem = M.aggregateMemory(ev, Date.now());
      const p = (data && data.profile) || {};
      const relation = M.relationLevel({
        memoryCount: mem.count, chatDays: mem.chatDays,
        previousLevel: Number(p.relationLevel) || 1,
      });
      const cur = M.currentDeclaration(rows);
      const eff = M.effectiveValues(rows);
      const can = M.canCalibrate(rows, Date.now());
      return {
        ok: true,
        memory: { count: mem.count, firstAt: mem.firstAt, chatDays: mem.chatDays, firstText: M.formatFirst(mem.firstAt) },
        relation: relation,
        declaration: cur,
        effective: eff,
        canCalibrate: can,
        levelName: M.levelName(relation.level),
      };
    },

    /* 唯一写入口：写档位 + 风险取向声明到 adapt_log，走 v5.7 撤销语义。
       source='onboarding' 入场问卷第一条；'manual_recalibrate' 校准问卷追加。 */
    mirrorCalibrate: async (answers, source) => {
      const M = window.PQMirror;
      const A = window.PQAdaptive;
      if (!M || !A) return { ok: false, reason: '认知档案模块未加载' };
      const scored = M.score(answers || {});
      const rows = A.PQData._tables.adapt_log || [];
      const prev = M.currentDeclaration(rows);
      if (source !== 'onboarding' && source !== 'manual_recalibrate') source = 'manual_recalibrate';
      const row = M.buildDeclaration({
        tone: scored.tone, risk: scored.risk, source: source,
        now: Date.now(), previous: prev ? { tone: prev.tone, risk: prev.risk } : {},
      });
      try {
        const id = await A.PQData.append('adapt_log', row);
        row.id = id;
        // 等级只升不降：把算出的最高等级落回 profile（静态字段，随 .pqme 走）
        try {
          const mem = M.aggregateMemory(A.PQData._tables.behavior_event || [], Date.now());
          const rel = M.relationLevel({ memoryCount: mem.count, chatDays: mem.chatDays, previousLevel: Number(data.profile.relationLevel) || 1 });
          if (rel.level > (Number(data.profile.relationLevel) || 1)) {
            data.profile.relationLevel = rel.level;
            saveNow();
          }
        } catch (_) {}
        refresh();
        return { ok: true, logId: id, scored: scored, declaration: M.currentDeclaration(A.PQData._tables.adapt_log) };
      } catch (e) { return { ok: false, reason: String(e && e.message || e) }; }
    },

    mirrorUndo: async (logId) => {
      const A = window.PQAdaptive;
      const M = window.PQMirror;
      if (!A || !M) return { ok: false, reason: '认知档案模块未加载' };
      const rows = A.PQData._tables.adapt_log || [];
      const target = rows.find((r) => r.id === Number(logId) && r.action === 'calibration');
      if (!target) return { ok: false, reason: '找不到这条声明' };
      try {
        // v5.7 revert 只允许撤最后一条未撤销行
        const live = rows.filter((r) => !r.revoked).slice(-1)[0];
        if (!live || live.id !== target.id) return { ok: false, reason: '只能撤销最近一次校准' };
        const r = await A.revert('adapt_log', target.id);
        refresh();
        return { ok: true, reverted: r, now: M.effectiveValues(A.PQData._tables.adapt_log) };
      } catch (e) { return { ok: false, reason: String(e && e.message || e) }; }
    },

    /* 人类可读报告：不懂 JSON 的人双击就能看。内嵌关键数据，离线可读。 */
    mirrorHtml: async () => {
      try {
        const info = await api.mirrorInfo();
        const p = (data && data.profile) || {};
        if (!info.ok) return info;
        const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
        const d = info.declaration;
        const toneTxt = { 0.3: '温和', 0.6: '中立', 0.9: '毒舌' }[info.effective.tone] || info.effective.tone;
        const html = '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">' +
          '<title>阿刺对你的认知档案</title><style>' +
          'body{font-family:-apple-system,"Segoe UI",sans-serif;max-width:640px;margin:48px auto;padding:0 24px;color:#23263c;line-height:1.7}' +
          'h1{font-size:26px}h2{font-size:15px;letter-spacing:.05em;color:#8a8fa8;margin:32px 0 8px;border-bottom:1px solid #e3e5ee;padding-bottom:6px}' +
          '.big{font-size:20px;font-weight:600}.kv{display:flex;justify-content:space-between;padding:6px 0;border-bottom:1px dashed #eceef4;font-size:14px}' +
          '.foot{margin-top:40px;font-size:12px;color:#9aa0b5}</style></head><body>' +
          '<h1>阿刺对你的认知档案</h1><p style="color:#8a8fa8">这里是镜子，不是表单。</p>' +
          '<h2>基本信息</h2>' +
          '<div class="kv"><span>昵称</span><span>' + esc(p.name || '我') + '</span></div>' +
          '<div class="kv"><span>性别</span><span>' + esc(p.gender || '保密') + '</span></div>' +
          '<div class="kv"><span>ID</span><span>' + esc(p.socialId || '') + '</span></div>' +
          '<h2>关系刻度</h2>' +
          '<div class="big">它记着你 ' + info.memory.count + ' 件事。</div>' +
          '<p>' + (info.memory.firstText ? '最早的一条，是 ' + esc(info.memory.firstText) + '。' : '还没有最早的一条。') + '</p>' +
          '<div class="kv"><span>关系等级</span><span>Lv.' + info.relation.level + ' ' + esc(info.levelName) + '</span></div>' +
          '<div class="kv"><span>有记录的天数</span><span>' + info.memory.chatDays + ' 天</span></div>' +
          '<h2>校准</h2>' +
          '<div class="kv"><span>毒舌档位</span><span>' + esc(toneTxt) + '（' + info.effective.tone + '）</span></div>' +
          '<div class="kv"><span>风险取向</span><span>' + esc(info.effective.risk) + '</span></div>' +
          '<div class="kv"><span>来源</span><span>' + (info.effective.source === 'declaration' ? '你的声明' : '默认值') + '</span></div>' +
          '<p class="foot">PlanQuest，一个会记住你的计划工具。数据在你本地，不上传。导出于 ' + esc(new Date().toLocaleString('zh-CN')) + '。</p>' +
          '</body></html>';
        const r = await saveText('阿刺的认知档案-' + dateKey() + '.html', 'text/html', html);
        return { ok: !!(r && r.ok), name: '阿刺的认知档案-' + dateKey() + '.html', reason: r && r.reason };
      } catch (e) { return { ok: false, reason: String(e && e.message || e) }; }
    },

    /* 同步码（跨设备迁移，纯本地） */
    syncCode: async () => { try { return { ok: true, code: encodeSyncCode() }; } catch (e) { return { ok: false, message: e.message }; } },

    /* ===== .pqme 自适应数据（身份证 + 大脑）：导出 / 导入 / 与计划一起备份 ===== */
    meExport: async (kind) => {
      try {
        const k = kind === 'params_only' ? 'params_only' : 'user_profile';
        const r = meBuild(k);
        if (!r.ok) return r;
        const M = window.PQMe;
        const name = M.fileName(k);
        return await saveText(name, 'application/json', JSON.stringify(r.envelope, null, 2));
      } catch (e) { return { ok: false, message: e.message }; }
    },
    mePick: () => new Promise(async (resolve) => {
      const n = nat();
      if (n) {
        try {
          const r = await n.pickFile({ mime: '*/*' });
          if (r && r.ok) {
            const parsed = window.PQMe ? window.PQMe.parse(r.text) : { ok: false, message: '模块没加载' };
            resolve(parsed.ok ? { ...parsed, source: r.name, inspect: meInspect(parsed) } : parsed);
            return;
          }
          if (r && r.cancelled) { resolve({ ok: false, cancelled: true }); return; }
        } catch (e) {}
      }
      const inp = document.createElement('input');
      inp.type = 'file';
      inp.accept = '.pqme,application/json';
      inp.onchange = async () => {
        const f = inp.files && inp.files[0];
        if (!f) return resolve({ ok: false });
        try {
          const parsed = window.PQMe.parse(await f.text());
          resolve(parsed.ok ? { ...parsed, source: f.name, inspect: meInspect(parsed) } : parsed);
        } catch (e) { resolve({ ok: false, message: '文件读取失败：' + e.message }); }
      };
      inp.click();
    }),
    meApply: async ({ envelope, mode }) => {
      try {
        const M = window.PQMe;
        if (!M) return { ok: false, message: '模块没加载' };
        const parsed = M.parse(JSON.stringify(envelope));
        if (!parsed.ok) return parsed;
        const r = meApply(parsed, { mode: mode === 'replace' ? 'replace' : 'merge' });
        refresh();
        return r;
      } catch (e) { return { ok: false, message: e.message }; }
    },
    meExportAll: async (legion) => {
      /* 一次操作导出两份文件：.pqme（人）+ .pqplan（事）。
       * 浏览器没有通用 zip 依赖，顺序触发两次下载，用户感知为一次「导出全部」。 */
      try {
        const now = new Date().toISOString();
        const M = window.PQMe;
        const meEnv = M.build(data, { kind: 'user_profile', now: now });
        const meName = M.fileName('user_profile', now);
        const planEnv = await planFileEnvelope('all', legion || null);
        const planName = 'PlanQuest计划-' + dateKey() + '.pqplan';
        const a = await saveText(meName, 'application/json', JSON.stringify(meEnv, null, 2));
        const b = await saveText(planName, 'application/json', JSON.stringify(planEnv, null, 2));
        return { ok: !!(a && a.ok) && !!(b && b.ok), me: meName, plan: planName, message: '自适应数据 + 计划文件已一起导出' };
      } catch (e) { return { ok: false, message: e.message }; }
    },
    meBugReport: async () => {
      try {
        const r = meBugReport();
        if (!r.ok) return r;
        return await saveText(r.name, 'application/json', JSON.stringify(r.env, null, 2));
      } catch (e) { return { ok: false, message: e.message }; }
    },

    syncImport: async (text, mode) => { const r = importData(text, mode); refresh(); return r; },

    /* 计划文件（.pqplan）：导出下载 / 文件选择导入 / 应用 */
    planfileExport: async (scope, legion) => {
      try {
        const s = ['all', 'normal', 'contract', 'meta', 'stage'].includes(scope) ? scope : 'all';
        const env = await planFileEnvelope(s, legion);
        const json = JSON.stringify(env, null, 2);
        const tip = s === 'normal' ? '-普通' : s === 'contract' ? '-契约' : s === 'meta' ? '-军团元数据' : s === 'stage' ? '-阶段任务' : '';
        const name = 'PlanQuest计划-' + dateKey() + tip + '.pqplan';
        return await saveText(name, 'application/json', json);
      } catch (e) { return { ok: false, message: e.message }; }
    },
    /* 新建空白计划文件：网页/手机版没有「另存为」，直接下载一份空白模版 */
    planfileNew: async () => {
      try {
        const payload = defaultData();
        const env = {
          magic: 'PLANQUEST-PLAN', format: 1, app: 'PlanQuest', version: '2.7.0',
          exportedAt: new Date().toISOString(), from: 'PlanQuest 空白模版',
          checksum: await sha256Hex(JSON.stringify(payload)),
          data: payload,
        };
        const name = 'PlanQuest新计划-' + dateKey() + '.pqplan';
        return await saveText(name, 'application/json', JSON.stringify(env, null, 2));
      } catch (e) { return { ok: false, message: e.message }; }
    },
    planfilePick: () => new Promise(async (resolve) => {
      const n = nat();
      if (n) {
        try {
          const r = await n.pickFile({ mime: '*/*' });
          if (r && r.ok) {
            const parsed = await parsePlanFileText(r.text);
            resolve(parsed.ok ? { ...parsed, source: r.name } : parsed);
            return;
          }
          if (r && r.cancelled) { resolve({ ok: false, cancelled: true }); return; }
        } catch (e) {}
      }
      const inp = document.createElement('input');
      inp.type = 'file';
      inp.accept = '.pqplan,application/json';
      inp.onchange = async () => {
        const f = inp.files && inp.files[0];
        if (!f) return resolve({ ok: false });
        try {
          const r = await parsePlanFileText(await f.text());
          resolve(r.ok ? { ...r, source: f.name } : r);
        } catch (e) { resolve({ ok: false, message: '文件读取失败：' + e.message }); }
      };
      inp.click();
    }),
    planfileApply: async ({ data: inc, mode, checksum, scope, confirmed, source }) => {
      if (checksum) {
        const sum = await sha256Hex(JSON.stringify(inc));
        if (sum && sum !== checksum) return { ok: false, message: '校验和不匹配：文件可能已损坏或被手动改动' };
      }
      const r = importDataObj(inc, mode, scope, { confirmed: !!confirmed, source: source || '' });
      /* 旧计划加密收尸：密文进 localStorage，索引写回账本 */
      if (r.ok && r.vaultPayload) {
        try {
          const idx = await sealWebVault(r.vaultPayload);
          if (typeof window.pushVaultIndex === 'function') window.pushVaultIndex(idx);
        } catch (_) {}
      }
      refresh();
      return {
        ok: r.ok, applied: r.applied, message: r.message,
        needConfirm: r.needConfirm, interrogation: r.interrogation, preview: r.preview,
        say: r.say, mood: r.mood, toast: r.toast, punish: r.punish, state: r.state,
        cover: r.cover, sin: r.sin, stats: r.stats,
      };
    },
    /* 只打开编辑：把编辑后的内容下载成 .pqplan，不应用到本机、不扣分 */
    planfileSaveEnvelope: async ({ data: payload } = {}) => {
      try {
        const env = {
          magic: 'PLANQUEST-PLAN', format: 1, app: 'PlanQuest', version: '2.7.0',
          exportedAt: new Date().toISOString(), from: 'PlanQuest 编辑',
          checksum: await sha256Hex(JSON.stringify(payload)), data: payload,
        };
        return await saveText('PlanQuest计划-编辑.pqplan', 'application/json', JSON.stringify(env, null, 2));
      } catch (e) { return { ok: false, message: e.message }; }
    },
    /* 启动翻旧账：读一次即销账 */
    overwriteBoot: async () => {
      try {
        return (typeof window.overwriteBoot === 'function') ? window.overwriteBoot() : { line: '', mood: '', state: null };
      } catch (_) { return { line: '', mood: '', state: null }; }
    },
    overwriteVault: async () => ({ ok: true, entries: [] }),
    /* 空白模版填充：桌面版写回原文件；网页/手机版拿不到原文件路径，改为下载空白模板 */
    planfileBlankTemplate: async () => {
      try {
        const payload = defaultData();
        const env = {
          magic: 'PLANQUEST-PLAN', format: 1, app: 'PlanQuest', version: '2.7.0',
          exportedAt: new Date().toISOString(), from: 'PlanQuest 空白模板',
          checksum: await sha256Hex(JSON.stringify(payload)),
          data: payload,
        };
        const name = 'PlanQuest空白模板.pqplan';
        return await saveText(name, 'application/json', JSON.stringify(env, null, 2));
      } catch (e) { return { ok: false, message: e.message }; }
    },

    /* 自习房：手机既能开房（原生 ServerSocket），也能加入电脑/别的手机开的房 */
    roomCreate: async (info) => {
      const r = pqroom();
      if (!r) return { ok: false, message: lanMissingMsg() };
      const o = info || {};
      const type = o.type === 'fun' ? 'fun' : 'study';
      let minutes = 0;
      let cost = 0;
      if (!data.shop || !Array.isArray(data.shop.history)) data.shop = { items: [], history: [] };
      if (type === 'fun') {
        minutes = Math.max(10, Math.min(120, Number(o.minutes) || 30));
        cost = Math.ceil(minutes / 10) * 15;
        if ((data.profile.points || 0) < cost) {
          return { ok: false, message: `里程不足：${minutes} 分钟需 ${cost} 分，当前 ${data.profile.points || 0} 分` };
        }
        data.profile.points = (data.profile.points || 0) - cost;
        data.shop.history.unshift({
          id: 'h-' + Date.now().toString(36),
          name: `娱乐房 ${minutes} 分钟`,
          icon: '🎉',
          cost,
          at: Date.now(),
          type: 'fun',
        });
        saveNow();
      }

      const res = await r.create({
        type, minutes,
        name: (data.profile && data.profile.name) || '房主',
        avatar: (data.profile && data.profile.avatar) || '🙂',
      });
      if (!res.ok) {
        if (type === 'fun' && cost) {
          data.profile.points = (data.profile.points || 0) + cost;
          saveNow();
        }
        return res;
      }
      if (type === 'fun' && res.funEndsAt) {
        data.guardian.allowUntil = res.funEndsAt;
        saveNow();
        res.cost = cost;
      }
      refresh();
      return res;
    },
    roomProbe: async (payload) => {
      const r = pqroom();
      if (!r) return { ok: false, message: lanMissingMsg() };
      const o = payload || {};
      return r.probe({ ip: o.ip, port: Number(o.port) || 48765, code: o.code });
    },
    roomJoin: async (payload) => {
      const r = pqroom();
      if (!r) return { ok: false, message: lanMissingMsg() };
      const o = payload || {};
      const ip = String(o.ip || '').trim();
      const port = Number(o.port) || 48765;
      const code = String(o.code || '').trim();
      if (!ip || !code) return { ok: false, message: '请填写 IP 和房间码' };

      /* 先探一次：娱乐房要先确认里程够，不然进去了再踢出来很尴尬 */
      const info = await r.probe({ ip, port, code });
      if (!info.ok) return info;
      if (info.roomType === 'fun') {
        if (!info.leftMin) return { ok: false, message: '该娱乐房时间已到' };
        if (!info.enough) return { ok: false, message: `里程不足：入场需 ${info.fee} 分，当前 ${info.points} 分` };
      }

      const res = await r.join({
        ip, port, code,
        name: (data.profile && data.profile.name) || '我',
        avatar: (data.profile && data.profile.avatar) || '🙂',
      });
      if (!res.ok) return res;

      /* 入场费：和电脑版同一套算法，扣完再落盘 */
      let fee = 0;
      if (res.type === 'fun' && res.funEndsAt) {
        const leftMin = Math.max(1, Math.ceil((res.funEndsAt - Date.now()) / 60000));
        fee = funJoinFee(leftMin);
        if (!data.shop || !Array.isArray(data.shop.history)) data.shop = { items: [], history: [] };
        if ((data.profile.points || 0) < fee) {
          await r.leave(true);
          return { ok: false, message: `里程不足：入场需 ${fee} 分，当前 ${data.profile.points || 0} 分` };
        }
        if (fee > 0) {
          data.profile.points = (data.profile.points || 0) - fee;
          data.shop.history.unshift({
            id: 'h-' + Date.now().toString(36),
            name: `娱乐房入场 ${leftMin} 分钟`,
            icon: '🎟️',
            cost: fee,
            at: Date.now(),
            type: 'fun',
          });
          saveNow();
        }
        data.guardian.allowUntil = res.funEndsAt;
        saveNow();
        res.fee = fee;
      }
      refresh();
      return res;
    },
    roomLeave: async () => {
      const r = pqroom();
      if (r) { try { await r.leave(false); } catch (e) {} }
      if (data.guardian && data.guardian.allowUntil) {
        data.guardian.allowUntil = 0;
        saveNow();
      }
      refresh();
      return { ok: true };
    },
    roomState: async (st) => {
      const r = pqroom();
      if (!r) return { ok: false };
      return r.sendState(st || {});
    },
    roomReaction: async (emoji) => {
      const r = pqroom();
      if (!r) return { ok: false };
      return r.sendReaction(emoji);
    },
    roomChat: async (text, attach) => {
      const r = pqroom();
      if (!r) return { ok: false, message: '还没进房间' };
      return r.sendChat(text, attach);
    },
    roomRtc: async (payload) => {
      const r = pqroom();
      const o = payload || {};
      if (!r || !o.to || !o.data) return { ok: false };
      return r.sendRtc(o.to, o.data);
    },
    roomCamFrame: async (d) => {
      const r = pqroom();
      return r ? r.sendCamFrame(d) : { ok: false };
    },
    roomShareFrame: async (d) => {
      const r = pqroom();
      return r ? r.sendShareFrame(d) : { ok: false };
    },
    roomMute: async (payload) => {
      const r = pqroom();
      const o = payload || {};
      if (!r || typeof r.muteMember !== 'function') return { ok: false, message: '这台设备不能禁言' };
      return r.muteMember(o.id, o.minutes, o.reason);
    },
    roomUnmute: async (id) => {
      const r = pqroom();
      if (!r || typeof r.unmuteMember !== 'function') return { ok: false, message: '这台设备不能解禁' };
      return r.unmuteMember(id);
    },
    roomPeers: async () => {
      const st = roomStatus();
      return (st.members || []).filter((m) => m.id !== st.myId).map((m) => ({ id: m.id, name: m.name, avatar: m.avatar }));
    },
    roomInvite: async () => ({ ok: false, message: '手机版不能邀请（邀请由房主电脑发出）' }),
    roomCompanion: async () => ({ ok: false, message: DESKTOP_ONLY }),
    roomFunConfig: async () => ({ minutes: 0, points: data.profile.points || 0, enough: false, leftMin: 0, fee: 0 }),

    /* 军团：手机版只能加入，不能当房主 */
    legionCreate: async () => ({ ok: false, message: '手机版不能当房主：请在电脑上创建军团' }),
    legionJoin: async (info) => {
      const o = info || {};
      const p = lgGetPlugin();
      if (!p) return { ok: false, message: '这台设备没有局域网同步能力' };
      const host = String(o.ip || '').trim();
      if (!host) return { ok: false, message: '请填房主的局域网 IP' };
      lgBind(p);
      const op = await p.open({ host, port: Number(o.port) || 48770, timeout: 5000 });
      if (!op || !op.ok) return { ok: false, message: (op && op.message) || '连不上房主' };
      lgState.ip = host;
      lgState.port = Number(o.port) || 48770;
      const res = await new Promise((resolve) => {
        const timer = setTimeout(() => {
          lgPending = null;
          resolve({ ok: false, message: '房主没回应（军团码可能不对）' });
        }, 6000);
        lgPending = (r) => {
          clearTimeout(timer);
          resolve(r);
        };
        p.write({
          line: JSON.stringify({
            t: 'hello',
            code: String(o.code || ''),
            alias: String(o.alias || ''),
            uid: String(o.uid || ''),
            intervalH: Number(o.intervalH) || 4,
            ver: 1,
          }),
        });
      });
      if (!res.ok) {
        try {
          await p.close();
        } catch (e) {}
      }
      return res;
    },
    legionLeave: async () => {
      const p = lgGetPlugin();
      if (p) {
        try {
          await p.write({ line: JSON.stringify({ t: 'bye' }) });
        } catch (e) {}
        try {
          await p.close();
        } catch (e) {}
      }
      lgState = { inLegion: false, role: 'member', code: '', ip: '', port: 48770, uid: '', agg: null };
      return { ok: true };
    },
    legionPush: async (bundle) => {
      const p = lgGetPlugin();
      if (!p || !lgState.inLegion) return { ok: false, message: '未连接房主' };
      try {
        await p.write({ line: JSON.stringify({ t: 'push', uid: lgState.uid, bundle: bundle || {} }) });
        return { ok: true };
      } catch (e) {
        return { ok: false, message: '发送失败' };
      }
    },
    legionStatus: async () => ({ ...lgState }),

    /* 军团治理：投票的权威结算在电脑端（谁发起、谁投票、怎么算，都写在同一份规则里）。
       手机版只做只读展示，不提供发起/投票入口，避免出现「手机投了、电脑没算」的分叉。 */
    govState: async () => {
      const G = window.PQLegionGov;
      const me = (() => {
        try {
          const d = JSON.parse(localStorage.getItem('planquest-data-v1') || '{}');
          const score = Number((d.credit || {}).score) || 0;
          return {
            uid: lgState.uid || '',
            alias: String((d.profile || {}).name || '我').slice(0, 12),
            credit: score,
            tier: G ? G.tierIndex(score) : 0,
            tierName: G ? G.tierOf(score).name : '受限',
            isHost: lgState.role === 'host',
            rosterSize: Math.max(1, Number(lgState.n) || 1),
            role: lgState.role || 'none',
            joined: !!lgState.inLegion,
          };
        } catch (e) {
          return { uid: lgState.uid || '', alias: '我', credit: 0, tier: 0, tierName: '受限', isHost: false, rosterSize: 1, role: 'none', joined: !!lgState.inLegion };
        }
      })();
      return {
        self: me,
        votes: [],
        roles: {},
        leftToday: 0,
        bannedUntil: 0,
        dailyCap: 0,
        log: [],
        smallLegion: me.rosterSize < 4,
        readonly: true,
      };
    },
    govCreate: async () => ({ ok: false, message: '发起投票要在电脑端的军团页操作' }),
    govCast: async () => ({ ok: false, message: '投票请在电脑端参与' }),
    govReport: async () => ({ ok: false, message: '举报请在电脑端操作' }),
    govAssign: async () => ({ ok: false, message: '任命职务请用电脑端' }),
    govRevoke: async () => ({ ok: false, message: '撤销职务请用电脑端' }),
    govDefs: async () => {
      const G = window.PQLegionGov;
      return G ? { tiers: G.TIERS, roles: G.ROLE_LIST, perms: G.PERMS, types: G.TYPES, limits: G.LIMITS } : null;
    },
    onLegion: (cb) => {
      if (typeof cb === 'function') lgCbs.push(cb);
      return () => {
        const i = lgCbs.indexOf(cb);
        if (i >= 0) lgCbs.splice(i, 1);
      };
    },
    // AI 盯学：摸鱼检测扣分（负数；与桌面版同一钳制规则）
    aiPenalty: async (points) => {
      const delta = Math.max(-100, Math.min(0, Math.round(Number(points) || 0)));
      setProfilePoints((data.profile.points || 0) + delta);
      saveNow();
      refresh();
      return { ok: true, points: data.profile.points || 0 };
    },
    roomOpenWindow: stub(DESKTOP_ONLY),
    netCreate: stub(DESKTOP_ONLY),
    netOpenWindow: stub(DESKTOP_ONLY),
    netCreateRoom: stub(DESKTOP_ONLY),
    netPeerId: async (p) => 'pq-' + Math.random().toString(36).slice(2, 8),
    netPack: async (o) => btoa(unescape(encodeURIComponent(JSON.stringify(o)))),
    netUnpack: async (t) => JSON.parse(decodeURIComponent(escape(atob(t)))),
    screenSources: async () => [],
    screenPick: async () => ({ ok: false }),
    unlistedClose: () => {},
    unlistedKill: async () => ({ ok: true }),
    /* 版本更新只在桌面版有：网页 / 安卓优雅降级，不让按钮点了报错 */
    /* 版本更新：安卓走「查 GitHub Release → 下 APK → 系统安装器」，桌面版走 exe 那套 */
    updateCheck: async () => {
      const n = nat();
      if (!n) return { ok: false, reason: DESKTOP_ONLY };
      try {
        const info = await n.appInfo();
        const cur = String((info && info.versionName) || '0');
        const latest = await fetchLatestRelease();
        const tag = String(latest.tag || '').replace(/^v/, '');
        if (!latest.apk) return { ok: true, hasUpdate: false, current: cur, via: 'GitHub', notes: '发布页上没有安卓安装包' };
        const hasUpdate = compareVersion(tag, cur) > 0;
        updateApk = { url: latest.apk.browser_download_url, name: latest.apk.name, sha256: latest.apk.digest || '' };
        return {
          ok: true, hasUpdate, current: cur, latest: tag, via: 'GitHub Release',
          notes: String(latest.notes || '').slice(0, 300), size: latest.apk.size,
        };
      } catch (e) {
        return { ok: false, reason: '查不到版本：' + String((e && e.message) || e) };
      }
    },
    updateDownload: async () => {
      const n = nat();
      if (!n) return { ok: false, message: DESKTOP_ONLY };
      if (!updateApk) {
        const r = await window.api.updateCheck();
        if (!r.ok || !r.hasUpdate) return { ok: false, message: (r && r.reason) || '没有可下载的新版本' };
      }
      try {
        emitUpdateStage('正在下载安装包…');
        const sha = /^sha256:([0-9a-f]{64})$/i.exec(String(updateApk.sha256 || ''));
        const r = await n.downloadApk({ url: updateApk.url, sha256: sha ? sha[1] : '' });
        if (r && r.ok) updateApkPath = r.path;
        emitUpdateStage(r && r.ok ? '下载完成' : (r && r.message) || '下载失败');
        return { ok: !!(r && r.ok), message: (r && r.message) || (r && r.ok ? '安装包已就绪，点「一键更新」继续' : '下载失败') };
      } catch (e) {
        return { ok: false, message: String(e) };
      }
    },
    updateInstall: async () => {
      const n = nat();
      if (!n) return { ok: false, message: DESKTOP_ONLY };
      try {
        let p = updateApkPath;
        if (!p) {
          const d = await window.api.updateDownload();
          if (!d.ok) return { ok: false, message: d.message || '下载没成功' };
          p = updateApkPath;
        }
        const r = await n.installApk({ path: p });
        if (r && r.needInstallPermission) {
          try { await n.requestPermission({ name: 'install' }); } catch (e) {}
          return { ok: false, message: '请在「安装未知应用」里允许 PlanQuest，再点一次一键更新' };
        }
        return { ok: !!(r && r.ok), message: (r && r.message) || (r && r.ok ? '已交给系统安装器，按提示完成安装' : '装不上') };
      } catch (e) {
        return { ok: false, message: String(e) };
      }
    },
    updateComponents: async () => ({ ok: false, message: DESKTOP_ONLY }),
    onUpdateStage: (cb) => {
      updateStageCbs.push(cb);
      return () => {
        const i = updateStageCbs.indexOf(cb);
        if (i >= 0) updateStageCbs.splice(i, 1);
      };
    },
    /* 阿刺养成/PK 只在桌面版有（数据落本地 data.json），网页/安卓优雅降级 */
    /* 战友调度（外派 / 访客 / 斗嘴）：纯本地状态机，三端都可用（不连账号、不依赖桌面） */
    companionState: async () => {
      if (window.PQCoreCompanion && typeof window.PQCoreCompanion.state === 'function') return window.PQCoreCompanion.state();
      try { return JSON.parse(localStorage.getItem('pq-companion-v1') || 'null') || (window.PQCompanion ? window.PQCompanion.defaultState() : {}); }
      catch (e) { return window.PQCompanion ? window.PQCompanion.defaultState() : {}; }
    },
    companionOp: async (op, payload) => {
      if (window.PQCoreCompanion && typeof window.PQCoreCompanion.op === 'function') return window.PQCoreCompanion.op(op, payload);
      const C = window.PQCompanion;
      if (!C) return { ok: false, message: '调度模块没加载' };
      const p = payload || {};
      let st;
      try { st = C.normalize(JSON.parse(localStorage.getItem('pq-companion-v1') || 'null')); }
      catch (e) { st = C.defaultState(); }
      let r;
      switch (op) {
        case 'activate': r = C.activate(st, p.companion, p); break;
        case 'retire': r = C.retire(st, p.reason); break;
        case 'deploy': r = C.deploy(st, p); break;
        case 'status': return C.deploymentStatus(st, Date.now());
        case 'finishDeploy': r = C.finishDeploy(st, p.report); break;
        case 'handover': r = C.handover(st, p.to); break;
        case 'receiveVisitor': r = C.receiveVisitor(st, p.visitor, p); break;
        case 'visitorStatus': return C.visitorStatus(st, Date.now());
        case 'finishVisit': r = C.finishVisit(st, p.report); break;
        case 'banter': return C.banter(st);
        case 'receiveGift': r = C.receiveGift(st, p.gift); break;
        case 'resolveGift': r = C.resolveGift(st, p.choice); break;
        default: return { ok: false, message: '未知调度操作：' + op };
      }
      if (r && r.state) { try { localStorage.setItem('pq-companion-v1', JSON.stringify(r.state)); } catch (e) {} }
      return r;
    },
    /* ---------------- 阿刺养成 / 竞技场：网页端本地兜底 ----------------
     * 桌面端走主进程 aci-core（数据落 data.json）；网页/安卓没有主进程，
     * 这里用同一份 core 的浏览器版（window.PQAciCore）+ localStorage 落盘，
     * 让「自习房 / 军团 / 在线发起挑战」在三端都能用，不再只剩「发起（本地）」。 */
    aciState: async () => {
      const C = window.PQAciCore;
      if (!C || typeof C.defaultAci !== 'function') return { ok: false, message: '养成核心没加载' };
      try {
        let aci = null;
        try { aci = JSON.parse(localStorage.getItem('pq-aci-v1') || 'null'); } catch (e) {}
        aci = C.normalizeAci ? C.normalizeAci(aci) : (aci || C.defaultAci());
        let points = 0;
        try {
          const st = (window.PQCore && typeof window.PQCore.getState === 'function') ? window.PQCore.getState() : null;
          points = (st && st.profile && st.profile.points) || 0;
        } catch (e) {}
        const rate = __pqAciWeekRate();
        const tier = C.tierOf ? C.tierOf(aci.level) : { id: 'new', name: '新芽段' };
        const mods = (window.PQPerk && typeof window.PQPerk.modsFor === 'function')
          ? window.PQPerk.modsFor(aci.identity.skin, { aciLevel: aci.level }) : {};
        return {
          ok: true, aci,
          rules: C.RULES || {}, tiers: C.TIERS || [], supplies: C.SUPPLIES || [],
          skins: (window.PQSkin && window.PQSkin.SKINS) || [],
          resetCost: (window.PQSkin && typeof window.PQSkin.resetCost === 'function') ? window.PQSkin.resetCost() : {},
          derived: {
            weekRate: rate, tier: tier.id, tierName: tier.name,
            power: Math.round((C.powerOf ? C.powerOf(rate, aci.level) : rate * 10) * (mods.arenaMul || 1) * 10) / 10,
            cooling: C.isCoolingDown ? C.isCoolingDown(aci, Date.now()) : false,
            hidden: C.isHidden ? C.isHidden(aci, Date.now()) : false,
            disappointed: !!aci.disappointed, mood: aci.mood || 'idle',
            expNeeded: C.expNeeded ? C.expNeeded(aci.level) : 0,
            ticketPrice: C.ticketPrice ? C.ticketPrice() : 0,
          },
        };
      } catch (e) { return { ok: false, message: '读取养成状态失败：' + String(e && e.message || e) }; }
    },
    aciAction: async (action, payload) => {
      const C = window.PQAciCore;
      if (!C) return { ok: false, message: '养成核心没加载' };
      const p = payload || {};
      const now = Date.now();
      let aci = null;
      try { aci = JSON.parse(localStorage.getItem('pq-aci-v1') || 'null'); } catch (e) {}
      aci = C.normalizeAci ? C.normalizeAci(aci) : (aci || C.defaultAci());
      let points = 0;
      try {
        const st = (window.PQCore && typeof window.PQCore.getState === 'function') ? window.PQCore.getState() : null;
        points = (st && st.profile && st.profile.points) || 0;
      } catch (e) {}
      let r = null;
      const dayKey = new Date().toISOString().slice(0, 10);
      switch (action) {
        case 'water': {
          const wm = (window.PQPerk && window.PQPerk.modsFor) ? window.PQPerk.modsFor(aci.identity.skin, { aciLevel: aci.level }) : {};
          r = C.water(aci, points, dayKey, now, wm);
          if (r && r.ok && r.effect) __pqAciAddPoints(-(r.effect.costPoints || 0));
          break;
        }
        case 'useSupply': r = C.useSupply(aci, p.supplyId, { source: p.source || 'manual', now }); break;
        case 'redeemSupply':
          r = C.redeemSupplyWithPoints(aci, p.supplyId, points);
          if (r && r.ok && r.effect) __pqAciAddPoints(-(r.effect.costPoints || 0));
          break;
        case 'buyTicket':
          r = C.buyTicket(aci, points);
          if (r && r.ok && r.effect) __pqAciAddPoints(-(r.effect.costPoints || 0));
          break;
        case 'skipCooldown': r = C.skipCooldown(aci, now); break;
        case 'setHidden': r = C.setHidden(aci, !!p.hidden, now); break;
        case 'setDisappointed': r = C.setDisappointed(aci, !!p.on, p.reason); break;
        case 'toggleGuarantee':
          if (C.toggleCreditGuarantee) r = C.toggleCreditGuarantee(aci, !!p.on);
          else r = { ok: true, message: '信用担保已切换' };
          break;
        case 'guardDeduct': r = C.guardDeduct ? C.guardDeduct(aci, p) : { ok: true, message: '已处理' }; break;
        case 'chooseSkin': r = C.chooseSkin(aci, p.skin); break;
        case 'resetIdentity': r = C.resetIdentity(aci, p); break;
        case 'tryRename':
          r = C.evaluateCompanionName ? C.evaluateCompanionName(aci, p.name) : { ok: true, message: '改名成功' };
          if (r && r.ok && C.setCompanionName) r = C.setCompanionName(aci, p.name);
          break;
        case 'requestSkinChange': r = C.requestCompanionSkinChange ? C.requestCompanionSkinChange(aci, p.skin) : { ok: false, message: '换皮不可用' }; break;
        case 'createChallenge': {
          const am = (window.PQPerk && window.PQPerk.modsFor) ? window.PQPerk.modsFor(aci.identity.skin, { aciLevel: aci.level }) : {};
          r = C.createChallenge(aci, Object.assign({
            now, challengerName: (__pqAciProfile() && __pqAciProfile().name) || '搭档',
            challengerRate: Math.min(100, Math.round(__pqAciWeekRate() * (am.arenaMul || 1))),
          }, p));
          break;
        }
        case 'acceptChallenge': r = C.acceptChallenge(aci, p.matchId, now); break;
        case 'acceptPkInvite': r = C.acceptPkInvite(aci, p.invite, now); break;
        case 'expireChallenge': r = C.expireChallenge(aci, p.matchId, p.reason || '过期'); break;
        case 'settle': r = C.settle ? C.settle(aci, p, now) : { ok: false, message: '结算不可用' }; break;
        default: return { ok: false, message: '网页端暂不支持：' + action };
      }
      if (r && r.aci) {
        try { localStorage.setItem('pq-aci-v1', JSON.stringify(r.aci)); } catch (e) {}
      } else if (r && r.ok) {
        try { localStorage.setItem('pq-aci-v1', JSON.stringify(aci)); } catch (e) {}
      }
      return r || { ok: false, message: '操作失败' };
    },
    aciRoomSay: async (text) => {
      /* 网页端没有主进程自习房旁路：交给军团/房间桥接，失败就只回本地 */
      try {
        if (window.api && typeof window.api.legionSend === 'function') return await window.api.legionSend(String(text || ''));
      } catch (e) {}
      return { ok: false, message: '网页端没有自习房发言旁路' };
    },
    /* 零知识加密库只在桌面端：平台认证器（Windows Hello / Touch ID）是系统能力 */
    vaultStatus: async () => ({ enabled: false, unlocked: false, passkeyAvailable: false }),
    vaultCreate: async () => ({ ok: false, message: DESKTOP_ONLY }),
    vaultUnlockPassword: async () => ({ ok: false, message: DESKTOP_ONLY }),
    vaultUnlockOS: async () => ({ ok: false, message: DESKTOP_ONLY }),
    vaultLock: async () => ({ ok: false, message: DESKTOP_ONLY }),
    vaultRekey: async () => ({ ok: false, message: DESKTOP_ONLY }),
    vaultTOTP: async () => ({ ok: false, message: DESKTOP_ONLY }),
    passkeyRegister: async () => ({ ok: false, message: DESKTOP_ONLY }),
    passkeyUnlock: async () => ({ ok: false, message: DESKTOP_ONLY }),
    gistStatus: async () => ({ configured: false }),
    gistSetup: async () => ({ ok: false, message: DESKTOP_ONLY }),
    gistCreate: async () => ({ ok: false, message: DESKTOP_ONLY }),
    gistPush: async () => ({ ok: false, message: DESKTOP_ONLY }),
    gistPull: async () => ({ ok: false, message: DESKTOP_ONLY }),

    /* ================= 安卓系统能力（桌面版没有这些键，前端按存在性判断） ================= */
    /* 朗读：阿刺说话优先用系统 TTS（中文音色），失败时 buddy.js 自己退回 speechSynthesis */
    nativeSpeak: async (p) => {
      const n = nat();
      if (!n) return { ok: false, reason: 'no-native' };
      const text = String((p && p.text) || '').slice(0, 900);
      if (!text) return { ok: false, reason: 'empty' };
      const speed = Number(p && p.speed) || 1;
      try {
        const r = await n.ttsSpeak({
          text,
          rate: Math.max(0.5, Math.min(2, speed * 1.06)),
          pitch: 1.12,
        });
        return { ok: !!(r && r.ok), reason: (r && r.reason) || '' };
      } catch (e) { return { ok: false, reason: 'error' }; }
    },
    nativeStopSpeak: async () => {
      const n = nat();
      if (n) { try { await n.ttsStop(); } catch (e) {} }
      return { ok: true };
    },
    ttsInfo: async () => {
      const n = nat();
      if (!n) return { ok: false, reason: 'no-native' };
      try { return await n.ttsInfo(); } catch (e) { return { ok: false }; }
    },
    /* 复制：桌面版走主进程剪贴板，手机走原生 ClipboardManager，浏览器退回 Web API */
    clipboardWrite: async (t) => {
      const text = String(t == null ? '' : t);
      const n = nat();
      if (n) {
        try { const r = await n.clipWrite({ text }); if (r && r.ok) return { ok: true, via: 'native' }; } catch (e) {}
      }
      try { await navigator.clipboard.writeText(text); return { ok: true, via: 'web' }; } catch (e) {}
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand('copy');
        ta.remove();
        return { ok, via: 'exec' };
      } catch (e) { return { ok: false }; }
    },
    /* 触觉：打卡、扣分、拦截各一套节奏（kind: tap | done | undo | penalty | block | remind） */
    vibrate: async (kind) => {
      const n = nat();
      if (!n) return { ok: false, reason: 'no-native' };
      const P = {
        tap: { ms: 12 },
        done: { pattern: [0, 18, 60, 24] },
        undo: { pattern: [0, 10, 40, 10] },
        penalty: { pattern: [0, 40, 80, 40] },
        block: { pattern: [0, 120, 70, 120] },
        remind: { pattern: [0, 30, 90, 30, 90, 30] },
      };
      const o = P[kind] || P.tap;
      try { return await n.vibrate(o); } catch (e) { return { ok: false }; }
    },
    /* 权限与设备信息：设置页「一项一项点进去」用 */
    nativeInfo: async () => {
      const n = nat();
      if (!n) return { available: false };
      try {
        const [perm, app, rem] = await Promise.all([
          n.permState().catch(() => null),
          n.appInfo().catch(() => null),
          n.reminderInfo().catch(() => null),
        ]);
        return { available: true, perm: perm || {}, app: app || {}, reminder: rem || {} };
      } catch (e) { return { available: false }; }
    },
    requestPerm: async (name) => {
      const n = nat();
      if (!n) return { ok: false, message: '这台设备没有原生权限通道' };
      try { return await n.requestPermission({ name }); } catch (e) { return { ok: false, message: String(e) }; }
    },
    /* 提醒排期：把未来 7 天的计划交给系统闹钟 */
    syncReminders: async () => syncReminders(true),
    reminderInfo: async () => {
      const n = nat();
      if (!n) return { ok: false, message: '这台设备不支持系统闹钟' };
      try { return { ok: true, ...(await n.reminderInfo()) }; } catch (e) { return { ok: false }; }
    },
    /* 通知按钮（完成/稍后）在回到前台时结算 */
    onReminderAction: (cb) => {
      if (typeof cb === 'function') reminderHandlers.push(cb);
      return () => {
        const i = reminderHandlers.indexOf(cb);
        if (i >= 0) reminderHandlers.splice(i, 1);
      };
    },
    reminderAction: async (p) => {
      /* 与桌面版 reminder:action 同语义：done 打卡 / snooze 顺延 / skip 今天不再提 */
      const planId = String((p && p.planId) || '');
      const action = String((p && p.action) || '');
      if (!planId) return { ok: false, message: '不知道是哪条计划' };
      if (action === 'done') {
        if (p && p.test) return { ok: true, test: true };
        const r = doCheckin(planId, dateKey(), p && p.password);
        delete (data.reminderStrikes || {})[planId];
        saveNow();
        refresh();
        return r && r.needPassword ? { ok: true, result: r } : { ok: true, result: r };
      }
      if (action === 'snooze') {
        data.snooze[planId] = Date.now() + (Number(data.settings.snoozeMinutes) || 10) * 60000;
        delete (data.reminderStrikes || {})[planId];
        saveNow();
        refresh();
        return { ok: true };
      }
      if (action === 'skip') {
        const key = dateKey();
        data.fired[key] = data.fired[key] || {};
        data.fired[key][planId] = true;
        delete data.snooze[planId];
        delete (data.reminderStrikes || {})[planId];
        saveNow();
        refresh();
        return { ok: true };
      }
      return { ok: false, message: '不认识的动作：' + action };
    },

    /* AI 训练集的本地存储（桌面版落文件，这边落 localStorage，接口是同步的） */
    aiStore: {
      load: () => {
        try { return localStorage.getItem('pq-ai-store-v1') || ''; } catch (e) { return ''; }
      },
      save: (s) => {
        try { localStorage.setItem('pq-ai-store-v1', String(s == null ? '' : s)); return true; } catch (e) { return false; }
      },
    },
    /* 本地模型/词表读取：桌面版直接发字节给渲染层，网页端 fetch 同一份 vendor 文件 */
    readVendorFile: async (relPath) => {
      const res = await fetch(String(relPath));
      if (!res.ok) throw new Error('读取失败 ' + relPath + ' (' + res.status + ')');
      return new Uint8Array(await res.arrayBuffer());
    },
    /* 好友 / 身份 / 联机语音 / 认知：需要中继服务或桌面端背书，手机端先给明确答复不报错 */
    friendState: async () => {
      const SID = window.PQSocialId;
      const me = {
        uid: (SID && SID.normId(data.profile.socialId)) || '',
        socialId: (SID && SID.normId(data.profile.socialId)) || '',
        alias: String(data.profile.name || '我'),
        bio: String(data.profile.bio || ''),
        share: SID ? SID.normalizeShare(data.profile.share) : (data.profile.share || {}),
      };
      return { ok: false, friends: {}, requests: [], rates: { my: 0 }, limits: { RATE_GATE: 50 }, me, message: '好友列表要在电脑版查看' };
    },
    friendSend: async () => ({ ok: false, message: '好友私聊要走中继服务，手机版暂未接入' }),
    friendMsgs: async () => ({ ok: false, msgs: [] }),
    friendPactSet: async () => ({ ok: false, message: '对赌契约要在电脑端发起' }),
    friendPactSettle: async () => ({ ok: false, message: '对赌结算在电脑端完成' }),
    identityDashboard: async () => ({ ok: false, message: '身份凭证与担保链在电脑端维护' }),
    livekitConfig: async () => ({ ok: false, message: '异地语音需要中继密钥，请在电脑端配置后同步' }),
    livekitStatus: async () => ({ ok: false, configured: false }),
    cognitionState: async () => ({ ok: false, message: '认知档案在电脑端生成' }),
    planPreview: async () => ({ ok: false, message: '计划包预览要跑电脑端的校验链，请先在电脑上打开' }),
    planfileImportText: async () => ({ ok: false, message: '计划包拆包要跑电脑端的校验链，请先在电脑上导入' }),
    planfileBuild: async () => ({ ok: false, message: '打包计划文件请用「导出」里的 .pqplan' }),
    planSandbox: async () => ({ ok: false, present: false, message: '沙箱在电脑端运行' }),
    planSandboxPromote: async () => ({ ok: false, message: '沙箱转正要在电脑端操作' }),
    planSandboxDrop: async () => ({ ok: false, message: '沙箱清理要在电脑端操作' }),
    planBanToggle: async () => ({ ok: false, message: '计划文件黑名单只有电脑端的军团长能改' }),
    govCollectiveProgress: async () => ({ ok: false, message: '集体任务进度由团长电脑统计' }),

    /* 窗口控制（手机上无意义，静默） */
    minimize: () => {},
    toggleFullscreen: async () => {
      try { if (document.fullscreenElement) await document.exitFullscreen(); else await document.documentElement.requestFullscreen(); } catch (e) {}
    },
    setFullscreen: async (on) => {
      try { if (on) await document.documentElement.requestFullscreen(); else if (document.fullscreenElement) await document.exitFullscreen(); } catch (e) {}
      return true;
    },
    hideWindow: () => {},
    closeWindow: () => {},
  };

  /* 桌面 preload 有、网页桥暂时没跟上的接口：全部给安全兜底。
   * 之前 app.js 调 api.identityGreet() 直接 TypeError，boot 后半段（按钮绑定、
   * 阿刺入场）全部不执行，页面就停在启动屏/空壳上。 */
  const dayKey = () => {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  };
  let greetedDay = '';
  const noopEvent = () => () => {};
  const fallbacks = {
    identityGreet: async () => {
      const day = dayKey();
      const already = greetedDay === day;
      greetedDay = day;
      const h = new Date().getHours();
      const greeting = h < 6 ? '这么晚还不睡？明天照样算账。'
        : h < 11 ? '早。今天别又拖到最后。'
        : h < 14 ? '中午了，先吃饭。'
        : h < 18 ? '下午了，别装忙。'
        : h < 22 ? '晚上了，今天的账清了吗？'
        : '太晚了，收工。';
      return { ok: !already, already: already, greeting: greeting, carry: '' };
    },
    identityVow: stub('誓约要写在电脑版'),
    identityVowSet: stub('誓约要写在电脑版'),
    identityVowSkip: stub('誓约要写在电脑版'),
    identityNovice: stub('新手契约请在电脑版签署'),
    identityQuitResolve: stub('退出结算在电脑版进行'),
    identityRedeem: stub('凭证兑换在电脑版进行'),
    identityReview: stub('见证权在电脑版维护'),
    cognitionAdjust: stub('认知档案在电脑端生成'),
    cognitionReset: stub('认知档案在电脑端生成'),
    cognitionSilence: stub('让阿刺闭嘴要在电脑版设置'),
    cognitionRemindAck: stub('节律提醒在电脑版记录'),
    cognitionReview: stub('认知档案在电脑端生成'),
    netOpenWindow: stub('局域网窗口由电脑版打开'),
    roomOpenWindow: stub('房间窗口由电脑版打开'),
    guardForgotEnroll: stub('守护密码找回要用电脑版'),
    onOverwriteSay: noopEvent,
    legionPkStatus: stub('军团 PK 状态由团长电脑统计'),
    legionPkJoin: stub('军团 PK 要在电脑版加入'),
    legionLamp: stub('军团灯台由团长电脑控制'),
    legionMute: stub('军团禁言由团长电脑执行'),
    legionClaimLamp: stub('军团灯台由团长电脑控制'),
    legionBadge: stub('军团徽章由团长电脑颁发'),
    roomInviteInfo: stub('房间邀请要在电脑版查看'),
    planfileForward: stub('计划转发要在电脑版打包'),
    legionChatSend: stub('军团私聊要走团长电脑'),
    govAnnounceLeave: stub('军团公告由团长电脑发布'),
    govElectionApply: stub('军团选举由团长电脑发起'),
    govCampaign: stub('军团竞选由团长电脑发起'),
    govBallot: stub('军团投票由团长电脑计票'),
    govAnnounceElection: stub('军团选举由团长电脑发布'),
    govCollectiveSet: stub('集体任务由团长电脑设置'),
    govFold: stub('军团编排由团长电脑执行'),
    govModerateStart: stub('军团 moderation 由团长电脑执行'),
    govEvictStart: stub('军团驱逐由团长电脑执行'),
    govAppeal: stub('军团申诉由团长电脑处理'),
    friendBond: stub('好友绑定要在电脑版进行'),
    friendGateNew: stub('好友验证要在电脑版发起'),
    friendGateAnswer: stub('好友验证要在电脑版答复'),
    friendSettle: stub('好友结算要在电脑版进行'),
    friendPeerRate: stub('好友互评要在电脑版进行'),
    friendSeen: stub('好友动态要在电脑版查看'),
    friendInbox: async () => ({ ok: false, msgs: [] }),
    onQuitWarn: noopEvent,
    onPlanDataChanged: noopEvent,
    onDeepLink: noopEvent,
    longcat: stub('联网问答需要电脑版的中继配置'),
    alaAsk: stub('阿刺问答需要电脑版模型'),
    alaProbe: stub('阿刺模型探测需要电脑版'),
    alaWeb: stub('联网搜索需要电脑版'),
    alaTtsProbe: stub('语音合成探测需要电脑版'),
    alaTts: stub('语音合成需要电脑版'),
    aiStore: stub('本地模型训练要读写电脑版文件'),
    github: stub('GitHub 同步要在电脑版进行'),
  };
  Object.keys(fallbacks).forEach((k) => {
    if (typeof api[k] !== 'function') api[k] = fallbacks[k];
  });
  return api;
})();

/* 一把钥匙：把全局守护密码接给堡垒模块（网页/安卓与桌面同一套口径）。
 * guardian 来自 pq-core.js 的全局对象，脚本顺序保证它在本文件之前加载。 */
function bindFortressGuardAdapter() {
  try {
    if (window.PQFortress && typeof window.PQFortress.setGuardAdapter === 'function'
      && typeof guardian !== 'undefined' && guardian && guardian.hasPassword) {
      window.PQFortress.setGuardAdapter({
        hasPassword: () => guardian.hasPassword(),
        verify: (pw) => guardian.verify(pw),
        verifyGuarded: (pw) => guardian.verifyGuarded(pw),
        verifyGuarded: (pw) => guardian.verifyGuarded(pw),
      });
    }
  } catch (_) {}
}
bindFortressGuardAdapter();
if (typeof window !== 'undefined') {
  window.addEventListener('DOMContentLoaded', bindFortressGuardAdapter);
  window.addEventListener('load', bindFortressGuardAdapter);
}


/* 桌面端 window.api 只读：把渲染层纯本地方法集挂到 PQBridge，供 app.js 回退。 */
try { if (typeof window !== 'undefined') window.PQBridge = __pqBridge; } catch (_) {}

/* BOOTGUARD: 桌面 preload api 为只读，只补缺方法，不整体覆盖 */
if (window.api && typeof window.api.getState === "function") {
  try { Object.keys(__pqBridge).forEach(function (k) { if (window.api[k] === undefined) window.api[k] = __pqBridge[k]; }); } catch (_) {}
} else {
  window.api = __pqBridge;
}

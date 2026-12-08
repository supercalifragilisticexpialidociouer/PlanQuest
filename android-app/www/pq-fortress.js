/* pq-fortress.js —— 堡垒模式（守护密码 / 恢复码 / 身份熔断）三端同源纯逻辑，无 DOM
 *
 * 产品口径（自愿开启，开启后需用守护密码关闭）：
 *  1. 状态机：off → cooling(24h 冷静期) → active → meltdown(48h 熔断等待) → off
 *  2. 一把钥匙：全局守护密码（与强制模式共用）。设置过守护密码后，开启堡垒必须输对同一把，
 *     不再另设密码、不另发恢复码；找不到密码就走设置页的「忘记守护密码」三重保险。
 *     未接全局密码适配器时（老数据 / 单测），退回本模块自带的密码 + 一次性恢复码
 *     （PQRS-XXXX-XXXX-XXXX）逻辑。
 *  3. 密码连错 5 次锁 30 分钟；锁定期内一切验证直接拒绝。
 *  4. 冷静期（开启后 24h 内）可无条件取消，仅限一次。
 *  5. 忘记密码：先看提示 → 恢复码（一次性）→ 熔断（密保验证 + 48h 等待期，每日提醒，
 *     到点自动解除并写入违约档案）。
 *  6. 堡垒档案（archive）永久留存：违约 / 熔断解除 / 恢复码解除 / 冷静期取消。
 *
 * 供 src/main.js（桌面主进程，含关闭拦截）与 web/core + api-bridge（手机/网页软约束）共用。
 */
(function (root, factory) {
  var mod = factory();
  if (typeof module === 'object' && module.exports) module.exports = mod;
  if (root) root.PQFortress = mod;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  'use strict';

  var COOLING_MS = 24 * 3600 * 1000;      // 冷静期 24h
  var MELTDOWN_MS = 48 * 3600 * 1000;     // 熔断等待 48h
  var MAX_ATTEMPTS = 3;                   // 连错锁定的次数
  var LOCK_MS = 5 * 60 * 1000;            // 连续输错锁定 5 分钟

  /* ---------- 全局守护密码适配器（一把钥匙） ----------
   * 各端启动时注入 guardian 的 hasPassword / verify：
   *  - 开启堡垒时必须输对全局守护密码，不再另设一把；
   *  - 解除堡垒时若本地哈希对不上，认全局那把（老数据/改过密码都能开）；
   *  - 全局找回（恢复码/熔断）成功后，由调用方同步拆除堡垒。 */
  var guardAdapter = null;
  function setGuardAdapter(ad) {
    guardAdapter = ad && typeof ad === 'object' ? ad : null;
  }
  function guardHasPassword() {
    try { return !!(guardAdapter && typeof guardAdapter.hasPassword === 'function' && guardAdapter.hasPassword()); } catch (_) { return false; }
  }
  function guardVerify(pw) {
    try { return !!(guardAdapter && typeof guardAdapter.verify === 'function' && guardAdapter.verify(pw)); } catch (_) { return false; }
  }
  /* 统一反暴力：适配器提供 verifyGuarded 时，失败计数/锁定与全局守护共享 */
  function guardVerifyGuarded(pw) {
    if (guardAdapter && typeof guardAdapter.verifyGuarded === 'function') {
      try { return guardAdapter.verifyGuarded(pw); } catch (_) {}
    }
    var ok = guardVerify(pw);
    return ok ? { ok: true } : { ok: false };
  }
  /* 统一反暴力：适配器提供 verifyGuarded 时，失败计数/锁定与全局守护共享 */
  function guardVerifyGuarded(pw) {
    if (guardAdapter && typeof guardAdapter.verifyGuarded === 'function') {
      try { return guardAdapter.verifyGuarded(pw); } catch (_) {}
    }
    var ok = guardVerify(pw);
    return ok ? { ok: true } : { ok: false };
  }

  /* ---------- 紧凑同步 SHA-256（标准常量表，短输入够用） ---------- */
  var K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2];

  function utf8(s) {
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(s);
    var b = [], str = unescape(encodeURIComponent(s));
    for (var i = 0; i < str.length; i++) b.push(str.charCodeAt(i) & 0xff);
    return b;
  }

  function sha256(msg) {
    var bytes = utf8(msg), l = bytes.length;
    var total = Math.ceil((l + 9) / 64) * 64;
    var m = new Array(total).fill(0);
    for (var i = 0; i < l; i++) m[i] = bytes[i];
    m[l] = 0x80;
    var bits = l * 8;
    m[total - 4] = (bits >>> 24) & 0xff; m[total - 3] = (bits >>> 16) & 0xff;
    m[total - 2] = (bits >>> 8) & 0xff; m[total - 1] = bits & 0xff;
    var H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    var w = new Array(64), rotr = function (x, n) { return (x >>> n) | (x << (32 - n)); };
    for (var b0 = 0; b0 < total; b0 += 64) {
      for (i = 0; i < 16; i++) w[i] = (m[b0 + i * 4] << 24) | (m[b0 + i * 4 + 1] << 16) | (m[b0 + i * 4 + 2] << 8) | m[b0 + i * 4 + 3];
      for (i = 16; i < 64; i++) {
        var s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
        var s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
      }
      var a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
      for (i = 0; i < 64; i++) {
        var S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        var ch = (e & f) ^ (~e & g);
        var t1 = (h + S1 + ch + K[i] + w[i]) | 0;
        var S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        var mj = (a & b) ^ (a & c) ^ (b & c);
        var t2 = (S0 + mj) | 0;
        h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
      }
      H[0] = (H[0] + a) | 0; H[1] = (H[1] + b) | 0; H[2] = (H[2] + c) | 0; H[3] = (H[3] + d) | 0;
      H[4] = (H[4] + e) | 0; H[5] = (H[5] + f) | 0; H[6] = (H[6] + g) | 0; H[7] = (H[7] + h) | 0;
    }
    var out = '';
    for (i = 0; i < 8; i++) out += ('00000000' + ((H[i] >>> 0).toString(16))).slice(-8);
    return out;
  }

  function genSalt() {
    var s = '';
    for (var i = 0; i < 8; i++) s += Math.floor(Math.random() * 16).toString(16);
    return s;
  }
  function hashPass(pw, salt) { return sha256(salt + '::' + String(pw)); }

  /* 一次性恢复码：PQRS-XXXX-XXXX-XXXX（去掉易混淆的 0/O/1/I） */
  var CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  function genRecoveryCode() {
    var g = function (n) {
      var s = '';
      for (var i = 0; i < n; i++) s += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
      return s;
    };
    return 'PQRS-' + g(4) + '-' + g(4) + '-' + g(4);
  }
  function normCode(s) { return String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); }

  /* ---------- 默认数据 ---------- */
  function ensure(c) {
    if (!c || typeof c !== 'object') c = {};
    if (!c.archive || !Array.isArray(c.archive)) c.archive = [];
    if (!c.recovery || typeof c.recovery !== 'object') c.recovery = { code: '', used: false, usedAt: 0 };
    if (c.status == null) c.status = 'off';
    if (!c.meltdown || typeof c.meltdown !== 'object') c.meltdown = { start: 0, end: 0, lastDay: '' };
    c.attempts = Number(c.attempts) || 0;
    /* 注意：lockedUntil 是 13 位毫秒时间戳，绝不能 |0（32 位溢出会截断成小数字） */
    if (!isFinite(Number(c.lockedUntil))) c.lockedUntil = 0;
    return c;
  }

  /* ---------- 台词（铁面守将人格） ---------- */
  var LOCK_LINE = '密码错误次数过多，请等待 5 分钟';
  var LINES = {
    setupDone: '堡垒落成。从现在开始，你没有退路了。把恢复码收好——弄丢了我可不会再发一张。',
    coolingCancel: '冷静期取消，堡垒拆除。这次不算数——但只有这一次。下次再建，就没有回头路了。',
    releaseOk: '你自由了。但我记得你放弃了什么。',
    verifyFail: '密码不对。看来你还没下定决心逃跑。',
    verifyLocked: '你急了。冷静一下再试。',
    hintShown: '提示给你了。想不起来，那是你自己当时埋的雷。',
    recoverOk: '恢复码用掉了。这是最后一次仁慈——再建堡垒，就没有这种好事了。',
    recoverBad: '码不对。伪造我的印信，胆子不小。',
    recoverUsed: '这张恢复码已经用掉了。说过只救你一次。',
    meltdownNeedAnswer: '密保答不上来，我凭什么信是你本人？',
    meltdownStart: '熔断流程启动。48 小时。每小时我都会问你一次：真的要弃城吗？',
    guestOk: '访客模式。看可以，动手不行。',
    guestBad: '访客码不对。',
  };
  function meltdownDayMsg(hoursLeft) {
    if (hoursLeft > 23) return '你在找恢复码？我记得你把它抄在某个「重要」的地方了。再找找？';
    if (hoursLeft > 1) return '已经过去一天了。你确定要等满 48 小时吗？趁现在试试回想密码——你设密码时心里想的是什么事？';
    return '还有不到一小时就要熔断了。这是你最后一次机会——真的想清楚了吗？这次弃城，你的堡垒档案上会多一笔记录。';
  }
  var RELEASE_LINE = '堡垒解除了。我不会怪你，因为这是我当初答应你的——你有权利选择退出。但我会记住你今天的选择。下次再建，我会问你一句：「你确定这次不会忘记密码了？」';

  function todayKey(ts) {
    var d = new Date(ts || Date.now());
    var p = function (n) { return (n < 10 ? '0' : '') + n; };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }

  function archivePush(c, type, note, now) {
    c = ensure(c);
    c.archive.push({ date: todayKey(now), ts: now | 0, type: type, note: String(note || '') });
    if (c.archive.length > 200) c.archive = c.archive.slice(-200);
  }

  /* 归一化状态：cooling 到点自动转 active；meltdown 到点自动解除（写档案） */
  function status(c, now) {
    c = ensure(c);
    now = now || Date.now();
    if (c.status === 'cooling' && now >= (c.coolingEndsAt || 0)) {
      c.status = 'active';
      c.activatedAt = c.activatedAt || now;
    }
    if (c.status === 'meltdown' && now >= (c.meltdown.end || 0)) {
      var line = finishMeltdown(c, now, '密码遗忘');
      return { state: 'off', released: true, releaseLine: RELEASE_LINE, archiveLine: line };
    }
    return { state: c.status === 'off' ? 'off' : c.status };
  }

  function finishMeltdown(c, now, reason) {
    var line = '堡垒模式于 ' + todayKey(now) + ' 通过熔断流程解除。原因：' + reason + '。你的堡垒档案上已记录此次违约。';
    archivePush(c, 'meltdown-release', line, now);
    c.status = 'off';
    c.meltdown = { start: 0, end: 0, lastDay: '' };
    c.attempts = 0; c.lockedUntil = 0;
    return line;
  }

  /* ---------- 老账户合并：堡垒不再单独持有密码 ----------
   * 把旧密码哈希、旧提示/密保/恢复码一次性清掉，此后只认全局守护密码。
   * 访客码与守护密码无关，保留；没有 salt 时补一个给访客码用。 */
  function migrate(c, now) {
    c = ensure(c);
    now = now || Date.now();
    var had = !!(c.passHash || (c.recovery && c.recovery.code) || c.answerHash || c.hint || c.question);
    c.unified = true;
    c.salt = c.salt || genSalt();
    c.passHash = '';
    c.hint = '';
    c.question = '';
    c.answerHash = '';
    c.recovery = { code: '', used: true, usedAt: now, global: true };
    if (had) archivePush(c, 'merge', '堡垒密码已合并到全局守护密码，旧密码与旧恢复码作废', now);
    return { ok: true, merged: had };
  }
  function needsMerge(c) {
    c = ensure(c);
    return !!(guardHasPassword() && !c.unified && (c.passHash || (c.recovery && c.recovery.code) || c.answerHash));
  }

  /* ---------- 开启（进入 24h 冷静期） ---------- */
  function setup(c, opts, now) {
    c = ensure(c);
    now = now || Date.now();
    var st = status(c, now);
    if (st.state !== 'off') return { ok: false, reason: '堡垒已在守护中', state: st.state };
    /* 一把钥匙：堡垒不另设密码。没建全局守护密码就先去「设置 → 守护」建，
     * 否则会出现两套密码，正是这次要收掉的口子。 */
    var hasGuard = guardHasPassword();
    if (!hasGuard && guardAdapter) {
      return { ok: false, reason: '请先到「设置 → 守护」创建全局守护密码。堡垒不另设密码，和强制模式共用同一把。' };
    }
    var pw = String((opts && opts.password) || '');
    if (!hasGuard) {
      /* 未接全局适配器（离线组件 / 老单测）的兼容分支：保留旧的自带密码逻辑。
       * 桌面主进程、网页、安卓启动时都会注入适配器，真实用户走不到这里。 */
      if (pw.length < 8) return { ok: false, reason: '守护密码至少 8 位' };
      var legacyCode = genRecoveryCode();
      c.status = 'cooling';
      c.unified = false;
      c.salt = genSalt();
      c.passHash = hashPass(pw, c.salt);
      c.hint = String((opts && opts.hint) || '').slice(0, 60);
      c.question = String((opts && opts.question) || '').slice(0, 60);
      var legacyAns = String((opts && opts.answer) || '').trim();
      c.answerHash = legacyAns ? hashPass(legacyAns.toLowerCase(), c.salt) : '';
      var legacyGuest = String((opts && opts.guestCode) || '').trim();
      c.guestHash = legacyGuest ? hashPass(legacyGuest, c.salt) : '';
      c.recovery = { code: legacyCode, used: false, usedAt: 0 };
      c.createdAt = now;
      c.coolingEndsAt = now + COOLING_MS;
      c.coolingCancelUsed = false;
      c.activatedAt = 0;
      c.attempts = 0; c.lockedUntil = 0;
      c.meltdown = { start: 0, end: 0, lastDay: '' };
      archivePush(c, 'setup', '自愿开启堡垒模式（冷静期至 ' + todayKey(now + COOLING_MS) + '）', now);
      return { ok: true, code: legacyCode, unified: false, coolingEndsAt: c.coolingEndsAt, line: LINES.setupDone };
    }
    if (!pw) return { ok: false, reason: '请输入你的守护密码' };
    if (!guardVerify(pw)) {
      return { ok: false, reason: '这不是你现在的守护密码。堡垒和强制模式共用同一把钥匙——用你解除强制模式那个。' };
    }
    /* 走这里即完成合并：旧密码/旧恢复码全部作废 */
    migrate(c, now);
    var guest = String((opts && opts.guestCode) || '').trim();
    c.guestHash = guest ? hashPass(guest, c.salt) : '';
    c.status = 'cooling';
    c.createdAt = now;
    c.coolingEndsAt = now + COOLING_MS;
    c.coolingCancelUsed = false;
    c.activatedAt = 0;
    c.attempts = 0; c.lockedUntil = 0;
    c.meltdown = { start: 0, end: 0, lastDay: '' };
    archivePush(c, 'setup', '自愿开启堡垒模式（冷静期至 ' + todayKey(now + COOLING_MS) + '）', now);
    return {
      ok: true, code: '', unified: true, coolingEndsAt: c.coolingEndsAt,
      line: '堡垒落成。钥匙就是你那把守护密码——和强制模式同一把，不用多记一个。',
    };
  }

  /* 冷静期取消：仅一次 */
  function coolingCancel(c, now) {
    c = ensure(c);
    now = now || Date.now();
    var st = status(c, now);
    if (st.state !== 'cooling') return { ok: false, reason: '不在冷静期内' };
    if (c.coolingCancelUsed) return { ok: false, reason: '冷静期取消机会已用过' };
    c.coolingCancelUsed = true;
    archivePush(c, 'cooling-cancel', '冷静期内取消堡垒模式（仅此一次，不留违约记录）', now);
    c.status = 'off';
    return { ok: true, line: LINES.coolingCancel };
  }

  /* ---------- 密码验证（解除 / 关闭入口共用） ---------- */
  function locked(c, now) {
    c = ensure(c);
    now = now || Date.now();
    return c.lockedUntil > now ? c.lockedUntil : 0;
  }

  function verify(c, password, now) {
    c = ensure(c);
    now = now || Date.now();
    var st = status(c, now);
    if (st.state === 'off') return { ok: false, reason: '堡垒未开启', state: 'off' };
    var lockUntil = locked(c, now);
    if (lockUntil) return { ok: false, locked: true, lockRemain: lockUntil - now, line: LINES.verifyLocked };
    var pwStr = String(password == null ? '' : password);
    var localOK = !!(c.passHash && hashPass(pwStr, c.salt) === c.passHash);
    /* 完全一把钥匙：只要设了全局守护密码，堡垒和强制模式就只认这一把，
     * 旧堡垒密码一律不认（fortressData() 在每次读取时已自动 migrate 清掉）。 */
    if (guardHasPassword()) {
      var gv = guardVerifyGuarded(pwStr);
      if (gv.ok) {
        migrate(c, now);
        c.attempts = 0; c.lockedUntil = 0;
        return { ok: true, unified: true };
      }
      if (gv.locked) return { ok: false, locked: true, lockRemain: gv.remainMs, line: LOCK_LINE };
      /* 输错计数以 guardian 全局为准，堡垒自身 attempts 同步展示剩余次数 */
      c.attempts = Math.max(0, MAX_ATTEMPTS - (gv.attemptsLeft != null ? gv.attemptsLeft : Math.max(0, MAX_ATTEMPTS - c.attempts - 1)));
      if (gv.attemptsLeft != null && gv.attemptsLeft <= 0) {
        c.lockedUntil = now + LOCK_MS;
        return { ok: false, locked: true, lockRemain: LOCK_MS, line: LOCK_LINE };
      }
      return { ok: false, attemptsLeft: gv.attemptsLeft != null ? gv.attemptsLeft : (MAX_ATTEMPTS - c.attempts), line: LINES.verifyFail };
    } else if (localOK) {
      /* 没接全局适配器（离线组件 / 老单测）的兼容分支，真实三端走不到 */
      c.attempts = 0; c.lockedUntil = 0;
      return { ok: true, line: '请尽快到「设置 → 守护」创建全局守护密码完成合并。' };
    }
    c.attempts++;
    var remain = MAX_ATTEMPTS - c.attempts;
    if (remain <= 0) {
      c.attempts = 0;
      c.lockedUntil = now + LOCK_MS;
      archivePush(c, 'escape-attempt', '连续输错守护密码，锁定 5 分钟', now);
      return { ok: false, locked: true, lockRemain: LOCK_MS, line: LINES.verifyLocked };
    }
    return { ok: false, attemptsLeft: remain, line: LINES.verifyFail };
  }

  function verifyGuest(c, code, now) {
    c = ensure(c);
    now = now || Date.now();
    if (!c.guestHash) return { ok: false, reason: '未设置访客码' };
    if (hashPass(String(code == null ? '' : code), c.salt) === c.guestHash) return { ok: true, line: LINES.guestOk };
    return { ok: false, line: LINES.guestBad };
  }

  function revealHint(c) {
    c = ensure(c);
    return c.hint || '';
  }

  /* ---------- 恢复码（一次性） ---------- */
  function recover(c, code, now) {
    c = ensure(c);
    now = now || Date.now();
    var st = status(c, now);
    if (st.state === 'off') return { ok: false, reason: '堡垒未开启' };
    /* 一把钥匙：统一模式下没有单独的堡垒恢复码，请用全局那张 */
    if (c.unified || (c.recovery && c.recovery.global)) {
      return { ok: false, useGlobal: true, line: '堡垒现在没有单独的恢复码——用守护密码那张（设置 → 🔑 忘记守护密码）。一张码开所有的锁。' };
    }
    if (c.recovery.used) return { ok: false, line: LINES.recoverUsed };
    if (normCode(code) !== normCode(c.recovery.code)) return { ok: false, line: LINES.recoverBad };
    c.recovery.used = true;
    c.recovery.usedAt = now;
    archivePush(c, 'recovery-release', '使用一次性恢复码解除堡垒模式（恢复码作废）', now);
    c.status = 'off';
    c.attempts = 0; c.lockedUntil = 0;
    c.meltdown = { start: 0, end: 0, lastDay: '' };
    return { ok: true, line: LINES.recoverOk };
  }

  /* ---------- 熔断 ---------- */
  function meltdownStart(c, answer, now) {
    c = ensure(c);
    now = now || Date.now();
    var st = status(c, now);
    if (st.state === 'off') return { ok: false, reason: '堡垒未开启' };
    if (st.state === 'meltdown') return { ok: false, reason: '熔断已在等待中' };
    /* 一把钥匙：统一模式下走全局守护密码的邮箱熔断（更长、更重），不另开一条 48 小时捷径 */
    if (c.unified || (c.recovery && c.recovery.global)) {
      return { ok: false, useGlobal: true, line: '堡垒和强制模式共用一把守护密码，所以救援也走同一条路：设置 → 🔑 忘记守护密码。提示 → 恢复码 → 邮箱熔断，一张门开所有的锁。' };
    }
    if (c.answerHash) {
      var a = String(answer == null ? '' : answer).trim().toLowerCase();
      if (hashPass(a, c.salt) !== c.answerHash) return { ok: false, line: LINES.meltdownNeedAnswer };
    }
    c.status = 'meltdown';
    c.meltdown.start = now;
    c.meltdown.end = now + MELTDOWN_MS;
    c.meltdown.lastDay = '';
    archivePush(c, 'meltdown-request', '发起身份验证熔断，进入 48 小时等待期', now);
    return { ok: true, endsAt: c.meltdown.end, line: LINES.meltdownStart };
  }

  /* 每日提醒 + 到点自动解除（status() 里也会兜底触发） */
  function meltdownTick(c, now) {
    c = ensure(c);
    now = now || Date.now();
    var st = status(c, now);
    if (st.state !== 'meltdown') {
      return { state: st.state, message: null, released: !!st.released, releaseLine: st.releaseLine || null };
    }
    var hoursLeft = Math.max(0, (c.meltdown.end - now) / 3600000);
    var day = todayKey(now);
    var message = null;
    if (c.meltdown.lastDay !== day) {
      c.meltdown.lastDay = day;
      message = meltdownDayMsg(hoursLeft);
    }
    return { state: 'meltdown', hoursLeft: hoursLeft, endsAt: c.meltdown.end, message: message };
  }

  /* ---------- 密码解除 ---------- */
  function release(c, now) {
    /* 调用前必须已通过 verify()；这里只做状态收尾 */
    c = ensure(c);
    now = now || Date.now();
    var st = status(c, now);
    if (st.state === 'off') return { ok: false };
    if (st.state === 'meltdown') {
      /* 等待期内想起密码：自己赢回来的，不记违约 */
      return releaseDuringMeltdown(c, now);
    }
    archivePush(c, 'release', '输入守护密码解除堡垒模式（坚守 ' + daysPersisted(c, now) + ' 天）', now);
    c.status = 'off';
    c.attempts = 0; c.lockedUntil = 0;
    c.meltdown = { start: 0, end: 0, lastDay: '' };
    return { ok: true, line: LINES.releaseOk };
  }

  /* 熔断期内密码想起来了：直接解除且不记违约（用户自己赢回的） */
  function releaseDuringMeltdown(c, now) {
    c = ensure(c);
    now = now || Date.now();
    if (c.status !== 'meltdown') return { ok: false };
    archivePush(c, 'meltdown-recall', '等待期内想起密码并解除，未记违约', now);
    c.status = 'off';
    c.meltdown = { start: 0, end: 0, lastDay: '' };
    c.attempts = 0; c.lockedUntil = 0;
    return { ok: true, line: '想起来了就好。这 48 小时你没白等——这次不算违约。' };
  }

  function daysPersisted(c, now) {
    c = ensure(c);
    if (!c.activatedAt) return 0;
    now = now || Date.now();
    return Math.max(0, Math.floor((now - c.activatedAt) / 86400000));
  }

  /* 脱敏视图（给渲染层 UI，绝不含哈希/恢复码明文） */
  function uiView(c, now) {
    c = ensure(c);
    now = now || Date.now();
    var st = status(c, now);
    return {
      state: st.state,
      released: !!st.released,
      releaseLine: st.releaseLine || null,
      archiveLine: st.archiveLine || null,
      hasHint: !!c.hint,
      hint: st.state !== 'off' && c.hint ? c.hint : '',
      hasQuestion: !!c.question,
      question: st.state !== 'off' && c.question ? c.question : '',
      unified: !!c.unified || !!(c.recovery && c.recovery.global),
      needsMerge: needsMerge(c),
      hasRecovery: !(c.unified || (c.recovery && c.recovery.global)) && !!c.recovery.code && !c.recovery.used,
      hasGuest: !!c.guestHash,
      attemptsLeft: MAX_ATTEMPTS - c.attempts,
      lockedUntil: locked(c, now),
      coolingEndsAt: st.state === 'cooling' ? c.coolingEndsAt : 0,
      coolingCancelUsed: !!c.coolingCancelUsed,
      meltdownEndsAt: st.state === 'meltdown' ? c.meltdown.end : 0,
      meltdownHoursLeft: st.state === 'meltdown' ? Math.max(0, (c.meltdown.end - now) / 3600000) : 0,
      days: daysPersisted(c, now),
      violations: c.archive.filter(function (a) { return a.type === 'meltdown-release'; }).length,
      archive: c.archive.slice(-20),
    };
  }

  /* 未完成任务 → 违约记录（由各端结算逻辑调用；仅堡垒开启期间记录） */
  function noteViolation(c, note, now) {
    c = ensure(c);
    var st = status(c, now || Date.now());
    if (st.state === 'off') return false;
    archivePush(c, 'violation', note, now || Date.now());
    return true;
  }

  return {
    sha256: sha256, genSalt: genSalt, genRecoveryCode: genRecoveryCode, hashPass: hashPass,
    COOLING_MS: COOLING_MS, MELTDOWN_MS: MELTDOWN_MS, MAX_ATTEMPTS: MAX_ATTEMPTS, LOCK_MS: LOCK_MS,
    LINES: LINES, RELEASE_LINE: RELEASE_LINE, meltdownDayMsg: meltdownDayMsg,
    ensure: ensure, status: status, setup: setup, coolingCancel: coolingCancel,
    migrate: migrate, needsMerge: needsMerge,
    setGuardAdapter: setGuardAdapter,
    verify: verify, verifyGuest: verifyGuest, revealHint: revealHint,
    recover: recover, meltdownStart: meltdownStart, meltdownTick: meltdownTick,
    release: release, releaseDuringMeltdown: releaseDuringMeltdown,
    daysPersisted: daysPersisted, uiView: uiView, archivePush: archivePush, noteViolation: noteViolation,
  };
});

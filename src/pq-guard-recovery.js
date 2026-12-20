/* pq-guard-recovery.js —— 全局守护密码「忘记密码」三重保险（纯逻辑，无 DOM / 无 I/O）
 *
 * 设计前提（用户口径，逐条落实）：
 *  1. 守护密码 ≠ 登录密码：PlanQuest 没有账户系统，它是本地的、独立的。
 *  2. 守护密码全局统一：强制模式 / 堡垒模式共用同一套，找回流程对两者统一生效。
 *  3. 守护密码不可找回：永远不会「重置成新密码」，只能靠证明身份后清除，再由用户重新设置。
 *  4. 但用户不能被永久锁在电脑外 —— 三重保险，逐级代价更大：
 *     ① 密码提示（强制设置，不能含密码本身）+ 输错 3 次显示 + 30 分钟冷却回溯
 *     ② 26 位一次性恢复码（仅展示一次，用后即作废）
 *     ③ 邮箱验证熔断：验证码 → 7 天等待 → 每天提醒（回复 STOP 可取消）→ 到点自动清除
 *  5. 熔断代价：所有锁定模式解除 + 档案永久「守护密码熔断」记录 + 阿刺一周冷淡。
 *
 * 注入依赖（deps）：
 *   verifyPassword(pw) -> bool    校验守护密码（交给 guardian.verify）
 *   clearPassword()               清除守护密码（由 main 落地，同时解除堡垒/强制模式）
 *   hashSecret(s) -> hex          哈希（恢复码 / 验证码），默认 sha256
 *   sendMail(to, subject, body) -> Promise<{ok,error}>   可选，邮箱通道
 *   now() -> ms                   可选，便于测试
 */
(function (root, factory) {
  var mod = factory();
  if (typeof module === 'object' && module.exports) module.exports = mod;
  if (root) root.PQGuardRecovery = mod;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  'use strict';

  var COOLDOWN_MS = 30 * 60 * 1000;          // 输错 5 次 → 30 分钟冷却
  var HINT_AFTER = 3;                        // 输错 3 次显示提示
  var LOCK_AFTER = 5;                        // 输错 5 次进入冷却
  var MELTDOWN_MS = 7 * 24 * 60 * 60 * 1000; // 7 天熔断等待期
  var CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

  var LINES = {
    wrong1: '不急，再想想。你设这个密码的时候，应该是很有信心不会忘的。',
    hintShown: '提示就在这里。如果你连自己写的提示都看不懂，那我真的帮不了你了。',
    locked: '30分钟。好好想想。或者去找找你的恢复码——我记得你当时说「这次我一定收好」。',
    recall1: '你设置这个密码那天，完成了什么任务？',
    recall2: '那天是周几？天气怎么样？',
    recall3: '密码长度是几位？包含特殊字符吗？',
    recoverBad: '码不对。你当初把它抄在哪儿了？',
    recoverUsed: '这张恢复码已经用掉了。说过只救你一次。',
    recoverOk: '恢复码认出来了。守护密码清除——现在，重新设一个。这次收好。',
    meltWarn: '你确定要走这条路？7天。你的所有契约都会被解除。档案上会多一笔记录。你确定？',
    meltNeedCode: '验证码不对。我看你连自己的邮箱都管不好。',
    meltStart: '熔断流程启动。7天。每天我都会提醒你一次：真的要走到底吗？期间想起来了，随时可以取消。',
    meltCancel: '想起来了？行。熔断取消，档案上记一笔「放弃」。这次算你运气好。',
    meltDone: '守护密码已清除。你可以设置一个新的了。这次，我希望你认真记住它。因为下一次忘记，代价还是一样的。',
    meltDay1: '还有6天。如果你想起来了，随时可以取消熔断。',
    meltDay3: '一半了。你的邮箱里应该有提醒邮件，确认一下是不是你本人的操作。',
    meltDay6: '明天这个时候，你的守护密码就会被清除。你真的想好了吗？',
    meltDaily: '你的守护密码熔断申请正在进行中，如果不是你本人操作，请立即回复 STOP。',
  };

  function defaultHash(s) {
    var crypto;
    try { crypto = require('node:crypto'); } catch (_) {}
    if (crypto && crypto.createHash) return crypto.createHash('sha256').update(String(s)).digest('hex');
    // 浏览器兜底（仅用于测试，不用于真实密码存储）
    var h = 0, str = String(s);
    for (var i = 0; i < str.length; i++) { h = ((h << 5) - h + str.charCodeAt(i)) | 0; }
    return 'fnv-' + (h >>> 0).toString(16);
  }

  function ensure(d) {
    if (!d || typeof d !== 'object') d = {};
    if (!d.meltdown || typeof d.meltdown !== 'object') {
      d.meltdown = { requested: false, deadline: 0, emailCodeHash: '', emailVerified: false, lastDay: '', cancelledAt: 0 };
    }
    d.attempts = Number(d.attempts) || 0;
    /* 13 位毫秒时间戳，绝不能 |0 —— 32 位溢出会把锁定期算错 */
    d.cooldownUntil = isFinite(Number(d.cooldownUntil)) ? Number(d.cooldownUntil) : 0;
    d.breachCount = Number(d.breachCount) || 0;
    d.recoveryCodeUsed = !!d.recoveryCodeUsed;
    if (!Array.isArray(d.archive)) d.archive = [];
    return d;
  }

  function nowOf(deps) {
    return typeof deps.now === 'function' ? Number(deps.now()) : Date.now();
  }
  function hashOf(deps, s) {
    return typeof deps.hashSecret === 'function' ? deps.hashSecret(s) : defaultHash(s);
  }
  function normCode(s) {
    return String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  }
  function archivePush(d, type, text, now) {
    d.archive.unshift({ t: now, type: type, text: String(text).slice(0, 120) });
    if (d.archive.length > 60) d.archive.length = 60;
  }
  function todayKey(ms) {
    var d = new Date(Number(ms) || Date.now());
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function fmtLeft(ms) {
    var min = Math.max(1, Math.ceil(Number(ms) / 60000));
    return min >= 60 ? Math.floor(min / 60) + ' 小时 ' + (min % 60) + ' 分' : min + ' 分钟';
  }

  /* 一次性恢复码：PQ-XXXX-XXXX-XXXX（去掉易混淆的 0/O/1/I） */
  function genRecoveryCode() {
    var g = function (n) {
      var s = '';
      for (var i = 0; i < n; i++) s += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
      return s;
    };
    return 'PQ-' + g(4) + '-' + g(4) + '-' + g(4);
  }
  function genEmailCode() {
    return String(Math.floor(100000 + Math.random() * 900000));
  }

  /* ---------------- ① 设置提示 + 备用邮箱 + 恢复码 ---------------- */
  function setup(d, opts, deps, now) {
    d = ensure(d);
    now = now || nowOf(deps);
    opts = opts || {};
    var hint = String(opts.hint || '').trim();
    var email = String(opts.backupEmail || '').trim();
    if (!hint) return { ok: false, error: '密码提示必填——给自己留一条线索。' };
    if (hint.length < 4) return { ok: false, error: '提示至少 4 个字，太短等于没写。' };
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { ok: false, error: '备用邮箱必填，且格式要正确。' };
    // 提示不能包含密码本身（大小写/空格不敏感）
    var pw = String(opts.password || '').trim().toLowerCase().replace(/\s+/g, '');
    var h = hint.toLowerCase().replace(/\s+/g, '');
    if (pw && h.indexOf(pw) >= 0) return { ok: false, error: '提示里不能有密码本身——那不叫提示，叫明牌。' };
    if (pw && pw.indexOf(h) >= 0 && h.length >= 4) return { ok: false, error: '提示不能就是密码的一部分。换一个。' };

    var code = genRecoveryCode();
    d.hint = hint.slice(0, 60);
    d.backupEmail = email.slice(0, 120);
    d.recoveryCodeHash = hashOf(deps, normCode(code));
    d.recoveryCodeUsed = false;
    d.attempts = 0;
    d.cooldownUntil = 0;
    d.createdAt = now;
    d.meltdown = { requested: false, deadline: 0, emailCodeHash: '', emailVerified: false, lastDay: '', cancelledAt: 0 };
    archivePush(d, 'setup', '设置守护密码：已登记密码提示与备用邮箱，发放一次性恢复码', now);
    return { ok: true, code: code, line: '记好了。这张恢复码只显示这一次——抄在纸上，别截图。' };
  }

  /* ---------------- ② 输错计数 → 提示 / 冷却 ---------------- */
  function cooldownLeft(d, now) {
    d = ensure(d);
    now = now || nowOf({});
    return Math.max(0, Number(d.cooldownUntil || 0) - now);
  }

  function verifyAttempt(d, password, deps, now) {
    d = ensure(d);
    now = now || nowOf(deps);
    var left = cooldownLeft(d, now);
    if (left > 0) {
      return { ok: false, locked: true, remainMs: left, line: LINES.locked + '（剩 ' + fmtLeft(left) + '）', recall: [LINES.recall1, LINES.recall2, LINES.recall3] };
    }
    var ok = typeof deps.verifyPassword === 'function' ? !!deps.verifyPassword(password) : false;
    if (ok) {
      d.attempts = 0;
      d.cooldownUntil = 0;
      return { ok: true };
    }
    d.attempts = Number(d.attempts) || 0;
    d.attempts++;
    if (d.attempts >= LOCK_AFTER) {
      d.attempts = 0;
      d.cooldownUntil = now + COOLDOWN_MS;
      archivePush(d, 'cooldown', '连续输错守护密码 5 次，进入 30 分钟冷却', now);
      return { ok: false, locked: true, remainMs: COOLDOWN_MS, line: LINES.locked, recall: [LINES.recall1, LINES.recall2, LINES.recall3] };
    }
    if (d.attempts === HINT_AFTER) {
      return { ok: false, showHint: true, attemptsLeft: LOCK_AFTER - d.attempts, line: LINES.hintShown, hint: d.hint };
    }
    return {
      ok: false,
      attemptsLeft: LOCK_AFTER - d.attempts,
      line: d.attempts === 1 ? LINES.wrong1 : '又错了。还剩 ' + (LOCK_AFTER - d.attempts) + ' 次机会。',
    };
  }

  function revealHint(d, deps, now) {
    d = ensure(d);
    now = now || nowOf(deps);
    if ((Number(d.attempts) || 0) < HINT_AFTER && cooldownLeft(d, now) <= 0) {
      return { ok: false, line: '提示是给真想不起来的人准备的。先自己试三次。' };
    }
    archivePush(d, 'hint', '查看密码提示', now);
    return { ok: true, hint: d.hint || '', line: LINES.hintShown };
  }

  /* ---------------- ③ 一次性恢复码 ---------------- */
  function useRecoveryCode(d, code, deps, now) {
    d = ensure(d);
    now = now || nowOf(deps);
    if (d.recoveryCodeUsed) return { ok: false, line: LINES.recoverUsed };
    if (!d.recoveryCodeHash) return { ok: false, line: '没有设置过恢复码。' };
    if (hashOf(deps, normCode(code)) !== d.recoveryCodeHash) return { ok: false, line: LINES.recoverBad };
    d.recoveryCodeUsed = true;
    d.attempts = 0;
    d.cooldownUntil = 0;
    d.meltdown = { requested: false, deadline: 0, emailCodeHash: '', emailVerified: false, lastDay: '', cancelledAt: 0 };
    archivePush(d, 'recovery-release', '使用一次性恢复码清除守护密码（恢复码作废）', now);
    if (typeof deps.clearPassword === 'function') deps.clearPassword('recovery');
    return { ok: true, needsReset: true, line: LINES.recoverOk };
  }

  /* ---------------- ④ 邮箱验证熔断（终极手段） ---------------- */
  function meltdownRequest(d, deps, now) {
    d = ensure(d);
    now = now || nowOf(deps);
    if (d.meltdown && d.meltdown.requested) return { ok: false, line: '熔断已经在等待中。' };
    var code = genEmailCode();
    d.meltdown.requested = true;      // 标记「申请中」，但未验证邮箱不算正式熔断
    d.meltdown.emailVerified = false;
    d.meltdown.emailCodeHash = hashOf(deps, code);
    d.meltdown.deadline = 0;
    d.meltdown.lastDay = '';
    archivePush(d, 'meltdown-request', '发起守护密码熔断：等待邮箱验证码', now);
    var email = d.backupEmail || '';
    var body = '你的 PlanQuest 守护密码熔断申请需要验证。\n\n验证码：' + code + '\n\n如果不是你本人操作，请忽略这封邮件。';
    var p = typeof deps.sendMail === 'function'
      ? deps.sendMail(email, 'PlanQuest 守护密码熔断验证码', body)
      : Promise.resolve({ ok: false, error: '未配置邮件通道' });
    return Promise.resolve(p).then(function (r) {
      return { ok: true, email: email, mailOk: !!(r && r.ok), mailError: (r && r.error) || '', code: (deps && deps.exposeCode) ? code : undefined, line: LINES.meltWarn };
    });
  }

  function meltdownVerify(d, code, deps, now) {
    d = ensure(d);
    now = now || nowOf(deps);
    if (!d.meltdown || !d.meltdown.requested) return { ok: false, line: '还没有发起熔断申请。' };
    if (d.meltdown.emailVerified) return { ok: false, line: '邮箱已经验证过了。' };
    if (hashOf(deps, String(code || '').trim()) !== d.meltdown.emailCodeHash) {
      return { ok: false, line: LINES.meltNeedCode };
    }
    d.meltdown.emailVerified = true;
    d.meltdown.deadline = now + MELTDOWN_MS;
    d.meltdown.emailCodeHash = '';
    d.meltdown.lastDay = '';
    archivePush(d, 'meltdown-verify', '邮箱验证通过，进入 7 天熔断等待期', now);
    return { ok: true, endsAt: d.meltdown.deadline, line: LINES.meltStart };
  }

  function meltdownCancel(d, reason, now) {
    d = ensure(d);
    now = now || nowOf(depsOf(d));
    if (!d.meltdown || (!d.meltdown.requested && !d.meltdown.emailVerified)) {
      return { ok: false, line: '当前没有熔断申请。' };
    }
    d.meltdown = { requested: false, deadline: 0, emailCodeHash: '', emailVerified: false, lastDay: '', cancelledAt: now };
    archivePush(d, 'meltdown-cancel', '熔断取消（' + (reason === 'STOP' ? '邮件回复 STOP' : '本人主动取消') + '）', now);
    return { ok: true, line: LINES.meltCancel };
  }
  function depsOf() { return {}; }

  /* STOP 回信识别：邮件正文/主题里出现独立的 STOP */
  function isStopMail(text) {
    return /\bSTOP\b/i.test(String(text || ''));
  }

  /* 每小时调用一次：到点清除 / 每日提醒。返回需要主进程执行的动作。 */
  function meltdownTick(d, deps, now) {
    d = ensure(d);
    now = now || nowOf(deps);
    var m = d.meltdown;
    var out = { actions: [], cleared: false };
    if (!m || !m.emailVerified || !m.deadline) return out;
    if (now >= Number(m.deadline)) {
      d.breachCount = Number(d.breachCount) || 0;
      d.breachCount++;
      archivePush(d, 'meltdown-release', '7 天熔断到期：守护密码清除，档案记一次永久违约', now);
      d.meltdown = { requested: false, deadline: 0, emailCodeHash: '', emailVerified: false, lastDay: '', cancelledAt: 0 };
      d.attempts = 0;
      d.cooldownUntil = 0;
      if (typeof deps.clearPassword === 'function') deps.clearPassword('meltdown');
      out.cleared = true;
      out.actions.push({ type: 'mail', subject: 'PlanQuest 守护密码已清除', body: LINES.meltDone });
      out.line = LINES.meltDone;
      return out;
    }
    var dayKey = todayKey(now);
    if (m.lastDay !== dayKey) {
      m.lastDay = dayKey;
      var hoursLeft = Math.ceil((Number(m.deadline) - now) / 3600000);
      var msg = hoursLeft > 145 ? LINES.meltDay1
        : hoursLeft > 72 ? LINES.meltDay3
          : hoursLeft > 20 ? LINES.meltDay6 : LINES.meltDaily;
      out.actions.push({ type: 'mail', subject: 'PlanQuest 熔断提醒（还剩 ' + Math.max(0, Math.ceil((Number(m.deadline) - now) / 86400000)) + ' 天）', body: msg + '\n\n' + LINES.meltDaily });
      out.line = msg;
      archivePush(d, 'meltdown-reminder', '熔断等待期每日提醒：' + todayKey(now), now);
    }
    return out;
  }

  function meltdownInfo(d, now) {
    d = ensure(d);
    now = now || nowOf({});
    var m = d.meltdown || {};
    return {
      requested: !!m.requested,
      emailVerified: !!m.emailVerified,
      deadline: Number(m.deadline) || 0,
      daysLeft: m.emailVerified && m.deadline ? Math.max(0, Math.ceil((Number(m.deadline) - now) / 86400000)) : 0,
      breachCount: Number(d.breachCount) || 0,
      coldUntil: Number(d.coldUntil) || 0,
    };
  }

  function publicInfo(d, now) {
    d = ensure(d);
    now = now || nowOf({});
    return {
      hasRecovery: !!d.recoveryCodeHash && !d.recoveryCodeUsed,
      recoveryUsed: !!d.recoveryCodeUsed,
      hasHint: !!d.hint,
      hint: d.hint || '',
      backupEmail: d.backupEmail || '',
      cooldownMs: cooldownLeft(d, now),
      attempts: Number(d.attempts) || 0,
      meltdown: meltdownInfo(d, now),
      breachCount: Number(d.breachCount) || 0,
      archive: (d.archive || []).slice(0, 20),
    };
  }

  return {
    LINES: LINES,
    COOLDOWN_MS: COOLDOWN_MS,
    MELTDOWN_MS: MELTDOWN_MS,
    HINT_AFTER: HINT_AFTER,
    LOCK_AFTER: LOCK_AFTER,
    ensure: ensure,
    genRecoveryCode: genRecoveryCode,
    genEmailCode: genEmailCode,
    normCode: normCode,
    setup: setup,
    cooldownLeft: cooldownLeft,
    verifyAttempt: verifyAttempt,
    revealHint: revealHint,
    useRecoveryCode: useRecoveryCode,
    meltdownRequest: meltdownRequest,
    meltdownVerify: meltdownVerify,
    meltdownCancel: meltdownCancel,
    meltdownTick: meltdownTick,
    meltdownInfo: meltdownInfo,
    isStopMail: isStopMail,
    publicInfo: publicInfo,
    archivePush: archivePush,
  };
});

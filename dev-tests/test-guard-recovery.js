'use strict';
/* 守护密码三重保险单测 */
const assert = require('node:assert');
const R = require('../src/pq-guard-recovery');

let pass = 0, fail = 0;
function t(name, fn) {
  try { fn(); console.log('  PASS ' + name); pass++; }
  catch (e) { console.log('  FAIL ' + name + ' :: ' + e.message); fail++; }
}
function at(name, fn) {
  return Promise.resolve().then(fn).then(() => { console.log('  PASS ' + name); pass++; })
    .catch((e) => { console.log('  FAIL ' + name + ' :: ' + e.message); fail++; });
}

const T0 = 1700000000000;
function deps(opts) {
  return Object.assign({
    verifyPassword: (pw) => pw === 'CorrectHorse9',
    clearPassword: () => {},
    hashSecret: (s) => 'h:' + s,   // 可预测的哈希便于断言
    now: () => T0,
  }, opts || {});
}
function fresh() {
  const d = R.ensure({});
  const r = R.setup(d, { password: 'CorrectHorse9', hint: '第一次跑完10公里的日子', backupEmail: 'me@example.com' }, deps(), T0);
  assert.equal(r.ok, true);
  return d;
}

(async () => {
  console.log('== 三重保险：提示 / 恢复码 / 熔断 ==');

  t('恢复码格式 PQ-XXXX-XXXX-XXXX', () => {
    const c = R.genRecoveryCode();
    assert.match(c, /^PQ-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
    assert.equal(c.length, 17);
  });

  t('setup 返回一次性恢复码，只存哈希', () => {
    const d = fresh();
    assert.ok(d.recoveryCodeHash);
    assert.equal(d.recoveryCodeUsed, false);
    assert.equal(d.hint, '第一次跑完10公里的日子');
    assert.equal(d.backupEmail, 'me@example.com');
  });

  t('提示必填', () => {
    const d = R.ensure({});
    const r = R.setup(d, { password: 'CorrectHorse9', hint: '', backupEmail: 'me@example.com' }, deps(), T0);
    assert.equal(r.ok, false);
    assert.match(r.error, /必填/);
  });

  t('提示不能包含密码本身', () => {
    const d = R.ensure({});
    const r = R.setup(d, { password: 'CorrectHorse9', hint: '我的密码是 CorrectHorse9', backupEmail: 'me@example.com' }, deps(), T0);
    assert.equal(r.ok, false);
    assert.match(r.error, /不能有密码/);
  });

  t('提示不能是密码的一部分', () => {
    const d = R.ensure({});
    const r = R.setup(d, { password: 'CorrectHorse9', hint: 'CorrectHorse', backupEmail: 'me@example.com' }, deps(), T0);
    assert.equal(r.ok, false);
  });

  t('备用邮箱格式校验', () => {
    const d = R.ensure({});
    const r = R.setup(d, { password: 'CorrectHorse9', hint: '我的第一条跑道', backupEmail: 'not-an-email' }, deps(), T0);
    assert.equal(r.ok, false);
    assert.match(r.error, /邮箱/);
  });

  t('输错1次：温和文案，无提示', () => {
    const d = fresh();
    const r = R.verifyAttempt(d, 'wrong', deps(), T0);
    assert.equal(r.ok, false);
    assert.equal(r.showHint, undefined);
    assert.match(r.line, /不急/);
  });

  t('输错3次：显示提示', () => {
    const d = fresh();
    let r;
    for (let i = 0; i < 3; i++) r = R.verifyAttempt(d, 'wrong', deps(), T0 + i);
    assert.equal(r.showHint, true);
    assert.equal(r.hint, '第一次跑完10公里的日子');
    assert.equal(r.attemptsLeft, 2);
  });

  t('输错5次：30分钟冷却，时间戳不溢出', () => {
    const d = fresh();
    let r;
    for (let i = 0; i < 5; i++) r = R.verifyAttempt(d, 'wrong', deps(), T0 + i);
    assert.equal(r.locked, true);
    assert.equal(d.cooldownUntil, T0 + 4 + R.COOLDOWN_MS);
    assert.ok(d.cooldownUntil > 1e12, '13位时间戳应保持完整');
    assert.equal(R.cooldownLeft(d, T0 + 4), R.COOLDOWN_MS);
  });

  t('冷却期内即使密码正确也拒绝', () => {
    const d = fresh();
    for (let i = 0; i < 5; i++) R.verifyAttempt(d, 'wrong', deps(), T0 + i);
    const r = R.verifyAttempt(d, 'CorrectHorse9', deps(), T0 + 1000);
    assert.equal(r.ok, false);
    assert.equal(r.locked, true);
    assert.ok(r.recall.length === 3, '冷却期给回溯三问');
  });

  t('冷却结束后密码正确 → 清零', () => {
    const d = fresh();
    for (let i = 0; i < 5; i++) R.verifyAttempt(d, 'wrong', deps(), T0 + i);
    const r = R.verifyAttempt(d, 'CorrectHorse9', deps(), T0 + 4 + R.COOLDOWN_MS + 1);
    assert.equal(r.ok, true);
    assert.equal(d.attempts, 0);
    assert.equal(d.cooldownUntil, 0);
  });

  t('未输错3次时不能偷看提示', () => {
    const d = fresh();
    R.verifyAttempt(d, 'wrong', deps(), T0);
    const r = R.revealHint(d, deps(), T0 + 1);
    assert.equal(r.ok, false);
  });

  t('恢复码错误 → 拒绝', () => {
    const d = fresh();
    const r = R.useRecoveryCode(d, 'PQ-AAAA-AAAA-AAAA', deps(), T0);
    assert.equal(r.ok, false);
    assert.equal(d.recoveryCodeUsed, false);
  });

  t('恢复码正确 → 清密码 + 作废 + 需重设', () => {
    const d = fresh();
    let cleared = 0;
    // 用 setup 返回的码
    const d2 = R.ensure({});
    const s = R.setup(d2, { password: 'CorrectHorse9', hint: '第一次跑完10公里的日子', backupEmail: 'me@example.com' }, deps(), T0);
    const r = R.useRecoveryCode(d2, s.code, deps({ clearPassword: () => cleared++ }), T0 + 1);
    assert.equal(r.ok, true);
    assert.equal(r.needsReset, true);
    assert.equal(cleared, 1);
    assert.equal(d2.recoveryCodeUsed, true);
    // 再用一次失败
    const r2 = R.useRecoveryCode(d2, s.code, deps(), T0 + 2);
    assert.equal(r2.ok, false);
    assert.match(r2.line, /用掉了/);
  });

  t('熔断请求生成验证码并发邮件（本地不暴露明文）', () => at('熔断请求生成验证码并发邮件（本地不暴露明文）', async () => {
    const d = fresh();
    let mailed = null;
    const r = await R.meltdownRequest(d, deps({ sendMail: (to, subj, body) => { mailed = { to, subj, body }; return Promise.resolve({ ok: true }); } }), T0);
    assert.equal(r.ok, true);
    assert.equal(r.mailOk, true);
    assert.equal(r.code, undefined);
    assert.equal(mailed.to, 'me@example.com');
    assert.match(mailed.body, /验证码：\d{6}/);
  }));

  t('验证码错误 → 拒绝；正确 → 进入7天等待', () => {
    const d = fresh();
    // 直接注入已知验证码哈希
    d.meltdown.requested = true;
    d.meltdown.emailCodeHash = 'h:123456';
    const bad = R.meltdownVerify(d, '000000', deps(), T0);
    assert.equal(bad.ok, false);
    const ok = R.meltdownVerify(d, '123456', deps(), T0);
    assert.equal(ok.ok, true);
    assert.equal(d.meltdown.deadline, T0 + R.MELTDOWN_MS);
    assert.equal(d.meltdown.emailVerified, true);
  });

  t('熔断期间每日只提醒一次', () => {
    const d = fresh();
    d.meltdown = { requested: true, emailVerified: true, deadline: T0 + R.MELTDOWN_MS, emailCodeHash: '', lastDay: '', cancelledAt: 0 };
    const a = R.meltdownTick(d, deps(), T0);
    assert.equal(a.actions.length, 1);
    const b = R.meltdownTick(d, deps(), T0 + 3600000);
    assert.equal(b.actions.length, 0);
    const c = R.meltdownTick(d, deps(), T0 + 86400000);
    assert.equal(c.actions.length, 1);
  });

  t('7天到期 → 清密码 + 违约记录 + 永久档案', () => {
    const d = fresh();
    d.meltdown = { requested: true, emailVerified: true, deadline: T0 + R.MELTDOWN_MS, emailCodeHash: '', lastDay: '', cancelledAt: 0 };
    let cleared = 0;
    const r = R.meltdownTick(d, deps({ clearPassword: () => cleared++ }), T0 + R.MELTDOWN_MS + 1);
    assert.equal(r.cleared, true);
    assert.equal(cleared, 1);
    assert.equal(d.breachCount, 1);
    assert.equal(d.meltdown.emailVerified, false);
    assert.ok(d.archive.some((x) => x.type === 'meltdown-release'));
  });

  t('熔断取消（STOP）→ 冻结申请，档案记一笔', () => {
    const d = fresh();
    d.meltdown = { requested: true, emailVerified: true, deadline: T0 + R.MELTDOWN_MS, emailCodeHash: '', lastDay: '', cancelledAt: 0 };
    assert.equal(R.isStopMail('请立即回复 STOP'), true);
    assert.equal(R.isStopMail('stop'), true);
    assert.equal(R.isStopMail('停一下'), false);
    const r = R.meltdownCancel(d, 'STOP', T0 + 1000);
    assert.equal(r.ok, true);
    assert.equal(d.meltdown.requested, false);
    assert.ok(d.archive.some((x) => x.type === 'meltdown-cancel'));
    // 取消后 tick 不再清密码
    const tick = R.meltdownTick(d, deps(), T0 + R.MELTDOWN_MS + 1);
    assert.equal(tick.cleared, false);
  });

  t('阿刺台词按用户口径覆盖', () => {
    assert.match(R.LINES.wrong1, /设这个密码的时候/);
    assert.match(R.LINES.locked, /这次我一定收好/);
    assert.match(R.LINES.meltWarn, /7天。你的所有契约都会被解除/);
    assert.match(R.LINES.meltDay1, /还有6天/);
    assert.match(R.LINES.meltDay3, /一半了/);
    assert.match(R.LINES.meltDay6, /明天这个时候/);
    assert.match(R.LINES.meltDone, /因为下一次忘记，代价还是一样的/);
  });

  console.log('\n结果：' + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

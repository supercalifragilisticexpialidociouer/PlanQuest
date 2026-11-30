/* 堡垒模式状态机单测：node dev-tests/test-fortress.js */
const F = require('../src/pq-fortress.js');
const assert = require('assert');
let passed = 0;
function t(name, fn) { fn(); passed++; console.log('  ok  ' + name); }

t('sha256 标准向量', () => {
  assert.strictEqual(F.sha256(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  assert.strictEqual(F.sha256('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});
t('sha256 中文稳定', () => {
  assert.strictEqual(F.sha256('守护密码测试123'), F.sha256('守护密码测试123'));
});
t('开启进入冷静期 + 恢复码格式', () => {
  const c = {};
  const r = F.setup(c, { password: 'abcd1234', hint: '宿舍门牌', question: 'q', answer: 'A', guestCode: 'g123' }, 1700000000000);
  assert.ok(r.ok && /^PQRS-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(r.code));
  assert.strictEqual(F.status(c, 1700000000000 + 1000).state, 'cooling');
});
t('密码太短拒绝', () => {
  const c = {};
  assert.ok(!F.setup(c, { password: '123' }, 0).ok);
});
t('验证：错一次剩 4 次，对密码通过', () => {
  const c = {}; const now = 1700000000000;
  F.setup(c, { password: 'abcd1234' }, now);
  assert.strictEqual(F.verify(c, 'wrong', now + 1000).attemptsLeft, 4);
  assert.ok(F.verify(c, 'abcd1234', now + 2000).ok);
});
t('冷静期取消（仅一次）', () => {
  const c = {}; const now = 1700000000000;
  F.setup(c, { password: 'abcd1234' }, now);
  assert.ok(F.coolingCancel(c, now + 1000).ok);
  assert.strictEqual(F.status(c, now + 2000).state, 'off');
});
t('冷静期到点自动激活 + 坚守天数', () => {
  const c = {}; const now = 1700000000000;
  F.setup(c, { password: 'xyz98765' }, now);
  const actAt = now + 24 * 3600 * 1000 + 1;
  assert.strictEqual(F.status(c, actAt).state, 'active');
  assert.strictEqual(F.daysPersisted(c, actAt + 5 * 86400000), 5);
});
t('5 连错锁 30 分钟（正确密码也被挡）', () => {
  const c = {}; const now = 1700000000000;
  F.setup(c, { password: 'xyz98765' }, now);
  const actAt = now + 24 * 3600 * 1000 + 1;
  F.status(c, actAt);
  for (let i = 0; i < 5; i++) F.verify(c, 'bad' + i, actAt + i * 1000);
  const lk = F.verify(c, 'xyz98765', actAt + 60000);
  assert.ok(lk.locked && lk.lockRemain > 0 && lk.lockRemain <= F.LOCK_MS);
});
t('恢复码一次性、锁定期内仍可用', () => {
  const c = {}; const now = 1700000000000;
  const r = F.setup(c, { password: 'xyz98765' }, now);
  const actAt = now + 24 * 3600 * 1000 + 1;
  F.status(c, actAt);
  for (let i = 0; i < 5; i++) F.verify(c, 'bad' + i, actAt + i * 1000);
  assert.ok(F.recover(c, r.code, actAt + 62000).ok);
  assert.ok(!F.recover(c, r.code, actAt + 63000).ok);
  assert.ok(!F.recover(c, 'PQRS-WRONG-CODE-XXXX', actAt + 64000).ok);
});
t('熔断：密保答错拒绝、答对进入 48h、每日提醒', () => {
  const c = {}; const now = 1700000000000;
  F.setup(c, { password: 'p1ssw0rd!', question: '城市', answer: '上海' }, now);
  const actAt = now + 24 * 3600 * 1000 + 1;
  F.status(c, actAt);
  assert.ok(!F.meltdownStart(c, '北京', actAt + 1000).ok);
  const ms = F.meltdownStart(c, '上海', actAt + 2000);
  assert.ok(ms.ok && ms.endsAt === actAt + 2000 + F.MELTDOWN_MS);
  const tick = F.meltdownTick(c, actAt + 2000 + 30 * 3600000);
  assert.ok(tick.message && tick.state === 'meltdown');
  const tick2 = F.meltdownTick(c, actAt + 2000 + 31 * 3600000);
  assert.strictEqual(tick2.message, null, '同一天不重复提醒');
});
t('熔断期内想起密码：解除且不记违约', () => {
  const c = {}; const now = 1700000000000;
  F.setup(c, { password: 'p1ssw0rd!' }, now);
  const actAt = now + 24 * 3600 * 1000 + 1;
  F.status(c, actAt);
  F.meltdownStart(c, undefined, actAt + 1000);
  assert.ok(F.releaseDuringMeltdown(c, actAt + 2000).ok);
  assert.strictEqual(F.uiView(c, actAt + 3000).violations, 0);
});
t('熔断到点自动解除并记违约档案', () => {
  const c = {}; const now = 1700000000000;
  F.setup(c, { password: 'final1234' }, now);
  const actAt = now + 24 * 3600 * 1000 + 1;
  F.status(c, actAt);
  F.meltdownStart(c, undefined, actAt + 1000);
  const t2 = F.meltdownTick(c, actAt + 1000 + F.MELTDOWN_MS + 1);
  assert.ok(t2.released);
  assert.strictEqual(F.uiView(c, actAt + 2000).violations, 1);
});
t('访客码验证', () => {
  const c = {}; const now = 1700000000000;
  F.setup(c, { password: 'guest1234', guestCode: '8888' }, now);
  assert.ok(F.verifyGuest(c, '8888', now + 1).ok);
  assert.ok(!F.verifyGuest(c, '0000', now + 2).ok);
});
t('脱敏视图不含哈希与恢复码', () => {
  const c = {}; const now = 1700000000000;
  const r = F.setup(c, { password: 'abcd1234', hint: '宿舍门牌' }, now);
  const v = JSON.stringify(F.uiView(c, now + 1));
  assert.ok(!v.includes(c.passHash) && !v.includes(r.code));
  assert.ok(v.includes('宿舍门牌'));
});
t('密码解除写档案（坚守天数）', () => {
  const c = {}; const now = 1700000000000;
  F.setup(c, { password: 'abcd1234' }, now);
  const actAt = now + 24 * 3600 * 1000 + 1;
  F.status(c, actAt);
  const rel = F.release(c, actAt + 3 * 86400000);
  assert.ok(rel.ok && rel.line.includes('你自由了'));
  assert.ok(c.archive.some((a) => a.type === 'release' && a.note.includes('3 天')));
});
t('未开启时一切操作拒绝', () => {
  const c = {};
  assert.ok(!F.verify(c, 'x', 0).ok || F.verify(c, 'x', 0).reason);
  assert.ok(!F.recover(c, 'PQRS-AAAA-BBBB-CCCC', 0).ok);
  assert.ok(!F.meltdownStart(c, '', 0).ok);
  assert.strictEqual(F.status(c, 0).state, 'off');
});

console.log('PASS ' + passed + ' 项');

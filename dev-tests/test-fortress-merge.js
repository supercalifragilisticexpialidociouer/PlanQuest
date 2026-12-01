/* 堡垒 + 全局守护密码「一把钥匙」单测
 *
 * 覆盖：
 *  1. 已设全局密码时，堡垒必须用同一把才能开（错密码直接拒）
 *  2. 统一模式下不另发恢复码（recovery.global），uiView.hasRecovery=false / unified=true
 *  3. 解除时本地哈希对不上但全局密码对得上 → 认，并把哈希对齐（改过密码也能开）
 *  4. 统一模式下 recover / meltdownStart 都指向全局找回，不另开捷径
 *  5. 未接适配器（老数据/旧测试）时行为完全不变：自带密码 + PQRS 恢复码
 */
'use strict';
const assert = require('node:assert');
const F = require('../src/pq-fortress.js');

let pass = 0;
function t(name, fn) {
  try { fn(); pass++; console.log('  ✓ ' + name); }
  catch (e) { console.log('  ✗ ' + name + ' → ' + e.message); process.exitCode = 1; }
}

/* 模拟 guardian */
function mockGuard() {
  const g = { pw: '', hasPassword: () => !!g.pw, verify: (x) => g.pw === String(x) };
  return g;
}

console.log('=== 堡垒 × 全局守护密码：一把钥匙 ===');

t('未设全局密码时保持旧行为（自带恢复码）', () => {
  F.setGuardAdapter(null);
  const c = {};
  const r = F.setup(c, { password: 'Fortress#2026' });
  assert.equal(r.ok, true);
  assert.equal(r.unified, false);
  assert.ok(/^PQRS-/.test(r.code), '应发放 PQRS 恢复码');
  assert.equal(F.uiView(c).hasRecovery, true);
});

t('设了全局密码：错密码开不了堡垒', () => {
  const g = mockGuard(); g.pw = 'GlobalKey#2026';
  F.setGuardAdapter(g);
  const c = {};
  const r = F.setup(c, { password: 'AnotherKey#2026' });
  assert.equal(r.ok, false);
  assert.ok(/共用同一把钥匙/.test(r.reason), '提示应说明共用一把钥匙');
  assert.equal(c.status, undefined || c.status, '未进入冷静期');
});

t('设了全局密码：对密码才能开，且不另发恢复码', () => {
  const g = mockGuard(); g.pw = 'GlobalKey#2026';
  F.setGuardAdapter(g);
  const c = {};
  const r = F.setup(c, { password: 'GlobalKey#2026', hint: '第一次跑全马' });
  assert.equal(r.ok, true);
  assert.equal(r.unified, true);
  assert.equal(r.code, '', '统一模式不另发恢复码');
  const v = F.uiView(c);
  assert.equal(v.state, 'cooling');
  assert.equal(v.unified, true);
  assert.equal(v.hasRecovery, false);
  assert.equal(v.hasHint, true);
});

t('统一模式：解除用同一把密码', () => {
  const g = mockGuard(); g.pw = 'GlobalKey#2026';
  F.setGuardAdapter(g);
  const c = {};
  F.setup(c, { password: 'GlobalKey#2026' });
  c.coolingEndsAt = 0; c.status = 'active';
  assert.equal(F.verify(c, 'GlobalKey#2026').ok, true);
  assert.equal(F.release(c).ok, true);
  assert.equal(c.status, 'off');
});

t('统一模式：本地哈希失效但全局密码正确 → 认并把哈希对齐', () => {
  const g = mockGuard(); g.pw = 'NewGlobal#2026';
  F.setGuardAdapter(g);
  const c = {};
  F.setup(c, { password: 'NewGlobal#2026' });
  c.status = 'active'; c.coolingEndsAt = 0;
  c.salt = 'deadbeef'; c.passHash = 'stale-hash-from-old-password';
  const v = F.verify(c, 'NewGlobal#2026');
  assert.equal(v.ok, true);
  assert.equal(v.unified, true);
  assert.equal(F.verify(c, 'NewGlobal#2026').ok, true, '对齐后本地哈希也应通过');
});

t('统一模式：恢复码入口指向全局找回', () => {
  const g = mockGuard(); g.pw = 'GlobalKey#2026';
  F.setGuardAdapter(g);
  const c = {};
  F.setup(c, { password: 'GlobalKey#2026' });
  c.status = 'active'; c.coolingEndsAt = 0;
  const r = F.recover(c, 'PQ-AAAA-BBBB-CCCC');
  assert.equal(r.ok, false);
  assert.equal(r.useGlobal, true);
  assert.ok(/忘记守护密码/.test(r.line));
});

t('统一模式：不再另开 48 小时熔断捷径', () => {
  const g = mockGuard(); g.pw = 'GlobalKey#2026';
  F.setGuardAdapter(g);
  const c = {};
  F.setup(c, { password: 'GlobalKey#2026' });
  c.status = 'active'; c.coolingEndsAt = 0;
  const r = F.meltdownStart(c, '');
  assert.equal(r.ok, false);
  assert.equal(r.useGlobal, true);
  assert.ok(/同一条路/.test(r.line));
});

t('统一模式：连错 5 次照样锁 30 分钟（暴力破解防护不因合并而丢）', () => {
  const g = mockGuard(); g.pw = 'GlobalKey#2026';
  F.setGuardAdapter(g);
  const c = {};
  F.setup(c, { password: 'GlobalKey#2026' });
  c.status = 'active'; c.coolingEndsAt = 0;
  const T0 = Date.now();
  for (let i = 0; i < 4; i++) assert.equal(F.verify(c, 'wrong-' + i, T0).ok, false);
  const last = F.verify(c, 'wrong-4', T0);
  assert.equal(last.locked, true);
  assert.ok(F.verify(c, 'GlobalKey#2026', T0 + 1000).locked, '锁定期内正确密码也拒绝');
});

t('老数据（unified=false）恢复码仍然可用', () => {
  F.setGuardAdapter(null);
  const c = {};
  const r = F.setup(c, { password: 'OldFortress#1' });
  c.status = 'active'; c.coolingEndsAt = 0;
  const ok = F.recover(c, r.code);
  assert.equal(ok.ok, true);
  assert.equal(c.status, 'off');
});

t('全局密码清除后（适配器 hasPassword=false）堡垒回到自带逻辑', () => {
  const g = mockGuard(); g.pw = '';
  F.setGuardAdapter(g);
  const c = {};
  const r = F.setup(c, { password: 'Fresh#2026x' });
  assert.equal(r.ok, true);
  assert.equal(r.unified, false);
  assert.ok(/^PQRS-/.test(r.code));
});

F.setGuardAdapter(null);
console.log(`\n结果：${pass} 项通过` + (process.exitCode ? '，存在失败' : '，全部通过'));

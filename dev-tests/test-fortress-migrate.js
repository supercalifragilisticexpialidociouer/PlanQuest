/* 堡垒老账户「一键合并到全局守护密码」单测
 *
 * 覆盖：
 *  1. migrate 清掉堡垒旧密码哈希 / 旧提示 / 旧密保 / 旧恢复码，只保留访客码
 *  2. needsMerge 只在「已设全局密码 + 未合并 + 有旧字段」时为真
 *  3. 老旧密码可过渡一次，开完立刻合并，旧密码随即作废
 *  4. 合并后旧恢复码和 48 小时密保捷径都指向全局救援
 *  5. 全局密码改过之后，堡垒仍用同一把钥匙
 */
'use strict';
const assert = require('node:assert');
const F = require('../src/pq-fortress.js');

let pass = 0;
function t(name, fn) {
  try { fn(); pass++; console.log('  ✓ ' + name); }
  catch (e) { console.log('  ✗ ' + name + ' → ' + e.message); process.exitCode = 1; }
}
function mockGuard(pw) {
  const g = { pw: pw, hasPassword: () => !!g.pw, verify: (x) => g.pw === String(x) };
  return g;
}
/* 造一个老账户：没有全局适配器时按旧逻辑设的堡垒 */
function oldFortress() {
  F.setGuardAdapter(null);
  const c = {};
  const r = F.setup(c, {
    password: 'old-pass-2024', hint: '旧提示', question: '旧问题', answer: '旧答案', guestCode: 'guest7',
  });
  assert.equal(r.ok, true);
  assert.ok(/^PQRS-/.test(r.code));
  return { c: c, code: r.code };
}

console.log('=== 堡垒老账户合并到全局守护密码 ===');

t('migrate 清掉旧密码 / 旧提示 / 旧密保 / 旧恢复码，保留访客码', () => {
  const { c } = oldFortress();
  assert.ok(c.passHash && c.answerHash && c.hint && c.question && c.recovery.code);
  assert.ok(c.guestHash);
  F.setGuardAdapter(mockGuard('global-pass'));
  const r = F.migrate(c);
  assert.equal(r.ok, true);
  assert.equal(r.merged, true);
  assert.equal(c.passHash, '');
  assert.equal(c.hint, '');
  assert.equal(c.question, '');
  assert.equal(c.answerHash, '');
  assert.equal(c.recovery.code, '');
  assert.equal(c.recovery.global, true);
  assert.equal(c.unified, true);
  assert.ok(c.guestHash, '访客码与守护密码无关，应保留');
  assert.equal(F.needsMerge(c), false);
});

t('needsMerge：没设全局密码 / 已合并 / 没旧字段 都不提示', () => {
  const a = oldFortress();
  F.setGuardAdapter(null);
  assert.equal(F.needsMerge(a.c), false, '没有全局密码时不提示合并');
  F.setGuardAdapter(mockGuard('global-pass'));
  assert.equal(F.needsMerge(a.c), true);
  F.migrate(a.c);
  assert.equal(F.needsMerge(a.c), false);
  const fresh = {};
  F.setup(fresh, { password: 'global-pass' });
  assert.equal(F.needsMerge(fresh), false, '新账户从一开始就是一把钥匙');
});

t('完全一把钥匙：有全局密码时旧密码一律不认，只认全局那把', () => {
  const { c } = oldFortress();
  F.setGuardAdapter(mockGuard('global-pass'));
  c.status = 'active'; c.coolingEndsAt = 0;
  /* 真实三端在 fortressData() 读取时已自动 migrate；这里模拟极端未迁移的旧数据 */
  const old = F.verify(c, 'old-pass-2024');
  assert.equal(old.ok, false, '旧密码不该再能开堡垒——两处完全同一把');
  assert.equal(F.verify(c, 'global-pass').ok, true, '只有全局守护密码能开');
  /* 全局密码通过即完成合并，旧哈希作废 */
  assert.equal(c.passHash, '', '全局密码通过后本地旧哈希清掉');
  assert.equal(F.needsMerge(c), false);
});

t('合并后旧恢复码不再有效，指向全局救援', () => {
  const { c, code } = oldFortress();
  F.setGuardAdapter(mockGuard('global-pass'));
  F.migrate(c);
  c.status = 'active'; c.coolingEndsAt = 0;
  const r = F.recover(c, code);
  assert.equal(r.ok, false);
  assert.equal(r.useGlobal, true);
});

t('合并后旧 48 小时密保熔断被拒，指向全局救援', () => {
  const { c } = oldFortress();
  F.setGuardAdapter(mockGuard('global-pass'));
  F.migrate(c);
  c.status = 'active'; c.coolingEndsAt = 0;
  const r = F.meltdownStart(c, '旧答案');
  assert.equal(r.ok, false);
  assert.equal(r.useGlobal, true);
  assert.ok(/忘记守护密码/.test(r.line));
});

t('全局密码改过之后，堡垒仍认新那把', () => {
  const g = mockGuard('global-pass');
  F.setGuardAdapter(g);
  const c = {};
  const r = F.setup(c, { password: 'global-pass' });
  assert.equal(r.ok, true);
  assert.equal(r.code, '');
  c.status = 'active'; c.coolingEndsAt = 0;
  g.pw = 'changed-global-pass';
  assert.equal(F.verify(c, 'global-pass').ok, false);
  assert.equal(F.verify(c, 'changed-global-pass').ok, true);
});

t('uiView 暴露 needsMerge，合并后消失且不含哈希明文', () => {
  const { c } = oldFortress();
  F.setGuardAdapter(mockGuard('global-pass'));
  assert.equal(F.uiView(c).needsMerge, true);
  const dump = JSON.stringify(F.uiView(c));
  assert.ok(!/old-pass-2024|旧答案/.test(dump), '视图不得泄露旧密码或密保');
  F.migrate(c);
  assert.equal(F.uiView(c).needsMerge, false);
});

t('有适配器但没设全局密码时，堡垒拒绝另设密码', () => {
  F.setGuardAdapter(mockGuard(''));
  const c = {};
  const r = F.setup(c, { password: 'brand-new-fortress-pass' });
  assert.equal(r.ok, false);
  assert.ok(/先到「设置 → 守护」创建全局守护密码/.test(r.reason));
  assert.equal(c.status, 'off', '没有偷偷进入冷静期');
});

F.setGuardAdapter(null);
console.log(`\n结果：${pass} 项通过` + (process.exitCode ? '，存在失败' : '，全部通过'));

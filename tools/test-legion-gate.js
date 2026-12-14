/* 军团入团门槛单测 */
'use strict';
const assert = require('assert');
const G = require('../web/legion-gate.js');

const NOW = new Date('2026-12-14T12:00:00').getTime();
const key = (offsetDays) => {
  const d = new Date(NOW - offsetDays * 86400e3);
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
};

// 1. 默认无门槛
assert.strictEqual(G.isEnabled(G.DEFAULTS), false);
let r = G.check({}, G.DEFAULTS, NOW);
assert.strictEqual(r.ok, true);
assert.ok(r.detail.skipped);

// 2. 出操率计算
const log = {};
[0, 1, 2].forEach((i) => { log[key(i)] = 2; }); // 近30天里3天打卡 = 10%
let a = G.attendance(log, 30, NOW);
assert.strictEqual(a.active, 3);
assert.strictEqual(a.days, 30);
assert.strictEqual(a.pct, 10);

// 3. 出操率不达标 → 拒绝并说清差值
const gate1 = { enabled: true, minAttendance: 50, windowDays: 30 };
r = G.check({ log }, gate1, NOW);
assert.strictEqual(r.ok, false);
assert.ok(r.reasons[0].includes('10%'));
assert.ok(r.reasons[0].includes('50%'));

// 4. 出操率达标 → 通过
const log2 = {};
for (let i = 0; i < 20; i++) log2[key(i)] = { done: 1 };
r = G.check({ log: log2 }, gate1, NOW);
assert.strictEqual(r.ok, true);
assert.strictEqual(r.detail.attendance.pct, Math.round(20 / 30 * 100));

// 5. 直接给 attendancePct 也能判
r = G.check({ attendancePct: 80 }, gate1, NOW);
assert.strictEqual(r.ok, true);

// 6. 要求提交计划
const gate2 = { enabled: true, requirePlan: true };
r = G.check({ plans: [] }, gate2, NOW);
assert.strictEqual(r.ok, false);
assert.ok(r.reasons[0].includes('计划'));
r = G.check({ plans: [{ title: '考研计划' }] }, gate2, NOW);
assert.strictEqual(r.ok, true);

// 7. 两个门槛同时设，缺一不可
const gate3 = { enabled: true, minAttendance: 50, requirePlan: true, windowDays: 30 };
r = G.check({ log }, gate3, NOW);
assert.strictEqual(r.ok, false);
assert.strictEqual(r.reasons.length, 2);
r = G.check({ log: log2, plans: [{ title: '计划' }] }, gate3, NOW);
assert.strictEqual(r.ok, true);

// 8. normalize 越界值
const n = G.normalize({ minAttendance: 999, windowDays: 3 });
assert.strictEqual(n.minAttendance, 100);
assert.strictEqual(n.windowDays, 7);
const n2 = G.normalize({ minAttendance: -20, windowDays: 9999 });
assert.strictEqual(n2.minAttendance, 0);
assert.strictEqual(n2.windowDays, 180);

// 9. describe 摘要
assert.strictEqual(G.describe({ enabled: true }), '无门槛，随时可加入');
assert.ok(G.describe(gate3).includes('出操率 ≥ 50%'));
assert.ok(G.describe(gate3).includes('已提交过计划'));

// 10. enabled=false 时即使设了值也不生效
r = G.check({ plans: [] }, { enabled: false, minAttendance: 90, requirePlan: true }, NOW);
assert.strictEqual(r.ok, true);

console.log('legion-gate tests passed: 默认/出操率/计划/双门槛/阈值清洗/摘要/开关');

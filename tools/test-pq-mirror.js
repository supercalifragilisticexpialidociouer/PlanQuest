/* 单测：pq-mirror.js —— 认知档案核心逻辑。纯 Node，无 DOM。 */
'use strict';
const assert = require('assert');
const C = require('../web/core/pq-mirror.js');
let pass = 0, fail = 0;
function t(name, fn) {
  try { fn(); pass++; console.log('  OK  ' + name); }
  catch (e) { fail++; console.log('  FAIL ' + name + ' :: ' + e.message); }
}

console.log('== 问卷计分（多数票 + 优先级，降档）==');
t('Q1 单独决定档位 A/B/C = 0.3/0.6/0.9', () => {
  assert.equal(C.score({ q1: 'A' }).tone, 0.3);
  assert.equal(C.score({ q1: 'B' }).tone, 0.6);
  assert.equal(C.score({ q1: 'C' }).tone, 0.9);
});
t('Q2 单独决定风险取向 A/B/C = 保守/平衡/激进', () => {
  assert.equal(C.score({ q2: 'A' }).risk, '保守');
  assert.equal(C.score({ q2: 'B' }).risk, '平衡');
  assert.equal(C.score({ q2: 'C' }).risk, '激进');
});
t('Q3=A 档位降一档：0.9->0.6, 0.6->0.3, 0.3 不降', () => {
  assert.equal(C.score({ q1: 'C', q3: 'A' }).tone, 0.6);
  assert.equal(C.score({ q1: 'B', q3: 'A' }).tone, 0.3);
  assert.equal(C.score({ q1: 'A', q3: 'A' }).tone, 0.3);
});
t('Q3=C 同 A，档位降一档', () => {
  assert.equal(C.score({ q1: 'C', q3: 'C' }).tone, 0.6);
});
t('Q3=B 风险往保守压一档：激进->平衡, 平衡->保守, 保守不降', () => {
  assert.equal(C.score({ q2: 'C', q3: 'B' }).risk, '平衡');
  assert.equal(C.score({ q2: 'B', q3: 'B' }).risk, '保守');
  assert.equal(C.score({ q2: 'A', q3: 'B' }).risk, '保守');
});
t('Q3=B 不动档位；Q3=A 不动风险', () => {
  assert.equal(C.score({ q1: 'C', q3: 'B' }).tone, 0.9);
  assert.equal(C.score({ q2: 'C', q3: 'A' }).risk, '激进');
});
t('全部跳过用默认值 0.6 / 平衡，且标记 skipped', () => {
  const r = C.score({});
  assert.equal(r.tone, 0.6);
  assert.equal(r.risk, '平衡');
  assert.equal(r.skipped.q1, true);
  assert.equal(r.skipped.q3, true);
});
t('三题一次问出两组值（题面齐备）', () => {
  assert.equal(C.QUESTIONS.length, 3);
  assert.equal(C.QUESTIONS[0].kind, 'tone');
  assert.equal(C.QUESTIONS[1].kind, 'risk');
  assert.equal(C.QUESTIONS[2].kind, 'boundary');
  assert.equal(C.QUESTIONS[2].options.find(o => o.riskDown).key, 'B');
});

console.log('== 记忆聚合（只读 behavior_event，不碰 θ）==');
t('计数 / 最早日期 / 聊天天数', () => {
  const D = (s) => new Date(s).getTime();
  const rows = [
    { occurred_at: D('2026-12-01T09:00:00') },
    { occurred_at: D('2026-12-01T18:00:00') },
    { occurred_at: D('2026-12-03T09:00:00') },
    { occurred_at: D('2026-12-05T09:00:00'), revoked: 1 },
  ];
  const r = C.aggregateMemory(rows, D('2026-12-06T00:00:00'));
  assert.equal(r.count, 3);           // revoked 不计
  assert.equal(r.chatDays, 2);        // 12-01 两条算一天，12-03 一天
  assert.equal(C.formatFirst(r.firstAt), '12 月 1 日');
});
t('兼容 date 字段 / 空数据', () => {
  const r = C.aggregateMemory([{ date: new Date('2026-01-02').getTime() }], 0);
  assert.equal(r.count, 1);
  const e = C.aggregateMemory([], 0);
  assert.equal(e.count, 0);
  assert.equal(e.firstAt, 0);
  assert.equal(C.formatFirst(0), '');
});

console.log('== 关系等级（只升不降，取先到者）==');
t('Lv1 初识 -> Lv2 熟识 -> Lv3 默契 -> Lv4 知己', () => {
  assert.equal(C.relationLevel({ memoryCount: 0, chatDays: 0 }).level, 1);
  assert.equal(C.relationLevel({ memoryCount: 10, chatDays: 0 }).level, 2);
  assert.equal(C.relationLevel({ memoryCount: 50, chatDays: 0 }).level, 3);
  assert.equal(C.relationLevel({ memoryCount: 150, chatDays: 0 }).level, 4);
});
t('取先到者：聊天天数先达标也算等级', () => {
  const r = C.relationLevel({ memoryCount: 2, chatDays: 30 });
  assert.equal(r.level, 3);
  assert.equal(r.computed, 3);
});
t('只升不降：数据倒退也不会降级', () => {
  const r = C.relationLevel({ memoryCount: 0, chatDays: 0, previousLevel: 4 });
  assert.equal(r.level, 4);
  assert.equal(r.justUpgraded, false);
  const u = C.relationLevel({ memoryCount: 200, chatDays: 0, previousLevel: 1 });
  assert.equal(u.justUpgraded, true);
});
t('等级名称映射', () => {
  assert.equal(C.levelName(1), '初识');
  assert.equal(C.levelName(4), '知己');
});

console.log('== 声明写入 adapt_log / 撤销 / 24h 提示 ==');
t('buildDeclaration 产出 v5.7 表结构（onboarding）', () => {
  const row = C.buildDeclaration({ tone: 0.9, risk: '激进', source: 'onboarding', now: 1000 });
  assert.equal(row.action, 'calibration');
  assert.equal(row.reason, 'onboarding');
  assert.equal(row.reversible, true);
  assert.equal(row.revoked, 0);
  assert.deepEqual(JSON.parse(row.state_after), { tone: 0.9, risk: '激进' });
});
t('currentDeclaration 读最后一条未撤销声明，撤销后回退', () => {
  const t0 = C.buildDeclaration({ tone: 0.3, risk: '保守', source: 'onboarding', now: 1000, previous: {} });
  t0.id = 1;
  const t1 = C.buildDeclaration({ tone: 0.9, risk: '激进', source: 'manual_recalibrate', now: 2000, previous: { tone: 0.3, risk: '保守' } });
  t1.id = 2;
  assert.equal(C.currentDeclaration([t0, t1]).tone, 0.9);
  t1.revoked = 1;                      // 模拟 PQData.revert
  const back = C.currentDeclaration([t0, t1]);
  assert.equal(back.tone, 0.3);
  assert.equal(back.risk, '保守');
  assert.equal(back.logId, 1);
});
t('effectiveValues 声明优先，无声明用默认', () => {
  const none = C.effectiveValues([]);
  assert.equal(none.source, 'default');
  assert.equal(none.tone, 0.6);
  const d = C.buildDeclaration({ tone: 0.9, risk: '激进', now: 1 }); d.id = 1;
  const yes = C.effectiveValues([d]);
  assert.equal(yes.source, 'declaration');
  assert.equal(yes.tone, 0.9);
});
t('24h 提示：<24h 拒绝并给出等待小时，无声明放行', () => {
  const d = C.buildDeclaration({ tone: 0.6, risk: '平衡', now: 1000 }); d.id = 1;
  assert.equal(C.canCalibrate([], 3600000).ok, true);
  const soon = C.canCalibrate([d], 1000 + 3600000);
  assert.equal(soon.ok, false);
  assert.ok(soon.waitHours >= 23);
  const later = C.canCalibrate([d], 1000 + 25 * 3600000);
  assert.equal(later.ok, true);
});

console.log('\n结果: ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);

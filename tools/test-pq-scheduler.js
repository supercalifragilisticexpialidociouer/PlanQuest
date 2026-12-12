/* 更迭算法 v5.8 回归：L1 预处理 / L2 依赖闭合 / L3 排期 / L4 修复 / L5 理由。 */
'use strict';
const assert = require('assert');
const S = require('../web/core/pq-scheduler.js');

function near(a, b, msg) { assert.ok(Math.abs(a - b) < 1e-6, (msg || '') + ' expected ' + b + ', got ' + a); }

/* ---------- L1：闭包 / 环 / 校准 / 有效风险 / 默认风险 ---------- */
const chain = [
  { id: 'a', deps: [] },
  { id: 'b', deps: ['a'] },
  { id: 'c', deps: ['b'] },
];
const expanded = S.expandDeps(chain);
assert.strictEqual(expanded[2].depsAll.join(','), 'b,a', '传递依赖应全部展开');
assert.throws(() => S.expandDeps([{ id: 'x', deps: ['y'] }, { id: 'y', deps: ['x'] }]), /依赖成环/);

const ctx0 = { origin: 0, bufferRatio: 0 };
const prep = S.preprocess([
  { id: 'p', duration: 100, task_risk: 0.8, progress: 0.25, type: 'write' },
  { id: 'q', estimate_hours: 1, progress: 0 },
], Object.assign({ alphaByType: { write: 1.5 }, alphaDefault: 1.2 }, ctx0));
near(prep.tasks[0].durationAdj, 150, '时长按类型 alpha 校准');
near(prep.tasks[0].effectiveRisk, 0.6, '有效风险 = risk × (1-progress)');
assert.strictEqual(prep.tasks[1].riskAssessed, false, '缺失风险应标记未评估');
near(prep.tasks[1].effectiveRisk, 0.5, '缺失风险补默认 0.5');
near(prep.tasks[1].durationAdj, 72, '小时字段换算分钟后校准');

/* ---------- 规格里的完整示例 ---------- */
const ctx = { origin: 0, slots: [{ start: 0, end: 180, capacity: 1 }], capacity: 180, bufferRatio: 0, engine: 'greedy' };
const tasks = [
  { id: 't1', title: '写报告', duration: 90, deadline: '+2d', deps: [], task_risk: 0.8, progress: 0.1 },
  { id: 't2', title: '改代码', duration: 60, deadline: '+5d', deps: ['t1'], task_risk: 0.5, progress: 0 },
  { id: 't3', title: '回邮件', duration: 15, deadline: '+1d', deps: [], task_risk: 0.3, progress: 0 },
];
const r = S.planDraft(tasks, ctx);
assert.strictEqual(r.ok, true);
assert.deepStrictEqual(r.draft.map(x => x.id), ['t1', 't3'], '依赖闭合后应选中 t1+t3，不选 t2');
assert.deepStrictEqual(r.draft.map(x => [x.start, x.end]), [[0, 108], [108, 126]]);
assert.strictEqual(r.dropped.length, 1);
assert.strictEqual(r.dropped[0].id, 't2');
assert.ok(/依赖闭合/.test(r.dropped[0].reason), '放弃 t2 必须说明依赖闭合原因，不能静默丢弃');
assert.ok(/风险高/.test(r.draft[0].why) && /前置/.test(r.draft[0].why), '理由应来自约束反推');
assert.strictEqual(r.issues.length, 0, '校验应通过');

/* ---------- L2：依赖闭合先补前置，再算容量 ---------- */
const sel = S.selectTasks(S.preprocess([
  { id: 'd1', duration: 30, task_risk: 0.9 },
  { id: 'd2', duration: 30, deps: ['d1'], task_risk: 0.1 },
], ctx0).tasks, 80, ctx0, {});
assert.deepStrictEqual(sel.selected.map(x => x.id), ['d1', 'd2'], '选了依赖方就必须把前置一起选进来');

/* ---------- L3/L4：截止不可行 → 踢任务重排；仍失败 → 尽力而为 ---------- */
const tight = S.planDraft([
  { id: 'late', title: '超大任务', duration: 200, deadline: 0, task_risk: 0.9 },
  { id: 'small', title: '小任务', duration: 10, deadline: 1000, task_risk: 0.2 },
], { origin: 0, slots: [{ start: 0, end: 300, capacity: 1 }], capacity: 210, bufferRatio: 0, maxRepairs: 2 });
assert.strictEqual(tight.ok, true);
assert.ok(tight.dropped.some(x => x.id === 'late'), '违反截止的任务必须被踢出并写明原因');
assert.ok(tight.draft.some(x => x.id === 'small'), '可排任务不应被连坐');
assert.ok(tight.trace.attempts <= 2, '修复最多两轮');

const impossible = S.planDraft([
  { id: 'only', title: '放不下', duration: 120, deadline: 0, task_risk: 0.9 },
], { origin: 0, slots: [{ start: 0, end: 60, capacity: 1 }], capacity: 120, bufferRatio: 0 });
assert.strictEqual(impossible.bestEffort, true, '全失败应标记尽力而为');
assert.ok(impossible.dropped.some(x => x.id === 'only'), '尽力而为也要列出没排进去的任务和原因');

/* ---------- 环检测走结构化返回，不抛到 UI ---------- */
const cyc = S.planDraft([
  { id: 'x', deps: ['y'], duration: 30, task_risk: 0.5 },
  { id: 'y', deps: ['x'], duration: 30, task_risk: 0.5 },
], ctx);
assert.strictEqual(cyc.ok, false);
assert.ok(/依赖成环/.test(cyc.reason));

/* ---------- A* 与并行槽 / 缓冲 ---------- */
const ast = S.planDraft([
  { id: 'a1', title: 'A1', duration: 40, deadline: 300, task_risk: 0.9 },
  { id: 'a2', title: 'A2', duration: 40, deadline: 300, task_risk: 0.8, deps: ['a1'] },
  { id: 'a3', title: 'A3', duration: 20, deadline: 300, task_risk: 0.7 },
], { origin: 0, slots: [{ start: 0, end: 300, capacity: 2 }], capacity: 300, bufferRatio: 0.25, engine: 'astar', astarNodeLimit: 5000 });
assert.strictEqual(ast.engine, 'astar');
assert.strictEqual(ast.issues.length, 0);
assert.ok(ast.draft.find(x => x.id === 'a2').start >= ast.draft.find(x => x.id === 'a1').end, 'A* 必须尊重依赖');

const parallel = S.planDraft([
  { id: 'b1', title: 'B1', duration: 30, deadline: 300, task_risk: 0.9 },
  { id: 'b2', title: 'B2', duration: 30, deadline: 300, task_risk: 0.9 },
], { origin: 0, slots: [{ start: 0, end: 300, capacity: 2 }], capacity: 300, bufferRatio: 0, engine: 'greedy' });
assert.strictEqual(parallel.issues.length, 0, '并行度为 2 时两个任务可同时排');

/* ---------- 理由规则 ---------- */
const why = S.explain(
  { id: 'r1', title: 'R1', effectiveRisk: 0.2, riskDensity: 0.01, riskAssessed: false, deadlineMin: 1440, depsAll: [] },
  {}, [{ id: 'r2', title: 'R2', depsAll: ['r1'] }], { origin: 0 },
  [{ id: 'r2', title: 'R2', depsAll: ['r1'] }]
);
assert.ok(/临近截止/.test(why) && /前置/.test(why) && /未评估/.test(why), '理由应覆盖截止/依赖/未评估');

console.log('scheduler tests passed: L1-L5 / deps closure / repair / astar / reasons');

/* ---------- 伪代码主流程：PlanResult 形状 / 配置别名 / trimToCapacity ---------- */
const cfg = {
  origin: 0,
  slots: [{ start: 0, end: 300, capacity: 1 }],
  alpha_type: { code: 1.3 },
  parallel_limit: 1,
  buffer_ratio: 0,
  max_retry: 2,
};
const canon = S.plan([
  { id: 'c1', title: '写代码', type: 'code', duration: 60, deadline: '+1d', task_risk: 0.8, progress: 0 },
  { id: 'c2', title: '回消息', duration: 30, deadline: '+2d', task_risk: 0.2, progress: 0 },
], cfg.slots, cfg);
assert.ok(canon.scheduled && canon.unscheduled && canon.reasons, 'PlanResult 必须有 scheduled/unscheduled/reasons');
assert.strictEqual(canon.scheduled.c1.durationAdj, undefined, 'scheduled 只放 start/end');
assert.ok(canon.reasons.c1 && typeof canon.reasons.c1 === 'string', '每个排入任务必须有理由');
assert.strictEqual(canon.trace.used, 114, 'alpha_type.code=1.3 应生效：60→78，另一条 30×1.2=36');

const trimmed = S.trimToCapacity([
  { id: 'low', durationAdj: 50, riskDensity: 0.01 },
  { id: 'high', durationAdj: 50, riskDensity: 0.9 },
], 50);
assert.deepStrictEqual(trimmed.tasks.map(t => t.id), ['high'], '超容量按风险密度升序踢');
assert.strictEqual(S.capacityOf([{ start: 0, end: 60, capacity: 2 }]), 120, '容量 = 时长 × 并行度');

console.log('canonical plan tests passed: PlanResult / config aliases / trim');

/* ---------- v1 无解谈判：缺口 + 三个带代价的选项 ---------- */
const gapped = S.planDraft([
  { id: 'g1', title: '低星任务', duration: 120, deadline: '+3d', stars: 1, task_risk: 0.2 },
  { id: 'g2', title: '高星任务', duration: 120, deadline: '+3d', stars: 5, task_risk: 0.8 },
], { origin: 0, slots: [{ start: 0, end: 180, capacity: 1 }], capacity: 180, bufferRatio: 0, engine: 'greedy', alphaDefault: 1 });
assert.strictEqual(gapped.verdict, 'infeasible', '排不下时必须承认无解');
assert.strictEqual(gapped.gap.required_hours, 4);
assert.strictEqual(gapped.gap.available_hours, 3);
assert.strictEqual(gapped.gap.deficit_hours, 1);
assert.strictEqual(gapped.options.length, 3);
assert.deepStrictEqual(gapped.options.map(o => o.action), ['drop_low_star', 'extend_deadline', 'increase_capacity']);
gapped.options.forEach(o => {
  assert.ok(o.detail && o.effect && o.cost, '每个选项都要有做法/效果/代价：' + o.id);
});
assert.ok(/缺口 1 小时/.test(gapped.insight), 'insight 要直接说出缺口');

console.log('negotiation tests passed: infeasible / gap / options');

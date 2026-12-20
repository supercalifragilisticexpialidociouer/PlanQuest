/* test-pq-solver-v2.js —— v2 排期引擎单测（无依赖，node 直接跑） */
'use strict';
var S = require('../web/core/pq-solver-v2.js');
var pass = 0, fail = 0;
function ok(cond, name) { if (cond) { pass++; console.log('  ok  ' + name); } else { fail++; console.log('  FAIL ' + name); } }
function eq(a, b, name) { ok(a === b, name + ' (got ' + a + ', want ' + b + ')'); }

console.log('\n== 1. 问卷 priorK 兜底 ==');
eq(S.priorK(-1), 1.35, '保守先验');
eq(S.priorK(0), 1.15, '平衡先验');
eq(S.priorK(1), 1.00, '激进先验');
eq(S.priorK('保守'), 1.35, '中文-保守');
eq(S.priorK('平衡'), 1.15, '中文-平衡');
eq(S.priorK('激进'), 1.00, '中文-激进');
eq(S.priorK(null), 1.15, '缺省=平衡');

console.log('\n== 2. kForTag：无训练数据用问卷，有训练数据优先 ==');
eq(S.kForTag('code', null, -1), 1.35, '无训练+保守');
eq(S.kForTag('code', { code: 1.4 }, -1), 1.4, '有训练覆盖问卷');
eq(S.kForTag('writing', { code: 1.4 }, 1), 1.0, '该tag无训练→问卷激进');

console.log('\n== 3. EMA 更新 ==');
// ratio=2 (clamp内), 0.85*1.15 + 0.15*2 = 0.9775+0.3 = 1.2775 → 1.28
eq(S.updateK(1.15, 100, 200), 1.28, 'EMA ratio=2');
// ratio=10 → clamp 3: 0.85*1.15+0.15*3=0.9775+0.45=1.4275 → 1.43
eq(S.updateK(1.15, 100, 1000), 1.43, 'EMA clamp上限3');

console.log('\n== 4. 拓扑分层 + 环检测 ==');
var layers = S.topoLayers([
  { id: 'a', deps: [] }, { id: 'b', deps: ['a'] }, { id: 'c', deps: ['a'] }, { id: 'd', deps: ['b', 'c'] },
]);
eq(layers.length, 3, '分层数=3');
eq(layers[0].join(','), 'a', '第0层=a');
var threw = false;
try { S.topoLayers([{ id: 'x', deps: ['y'] }, { id: 'y', deps: ['x'] }]); } catch (e) { threw = e.code === 'DEP_CYCLE'; }
ok(threw, '环→DEP_CYCLE');

console.log('\n== 5. solve 主流程 + 复现性 ==');
var now = Date.UTC(2026, 11, 18, 0, 0, 0);
var tasks = [
  { id: 't1', title: '写方案', tag: 'writing', remainMin: 60, priority: 3, deadline: now + 6 * 3600000, hardDeadline: true, energy: 'high', chunkMin: 90, minBlockMin: 15, createdAt: now },
  { id: 't2', title: '改代码', tag: 'code', remainMin: 90, priority: 2, deadline: now + 24 * 3600000, energy: 'high', chunkMin: 90, minBlockMin: 15, createdAt: now, deps: ['t1'] },
  { id: 't3', title: '回消息', tag: 'admin', remainMin: 30, priority: 1, energy: 'low', chunkMin: 60, minBlockMin: 15, createdAt: now },
];
var input = {
  tasks: tasks, now: now, horizonDays: 2, riskOrientation: '保守',
  avail: { weekly: { 0: [[9 * 60, 18 * 60]], 1: [[9 * 60, 18 * 60]], 2: [[9 * 60, 18 * 60]], 3: [[9 * 60, 18 * 60]], 4: [[9 * 60, 18 * 60]], 5: [[9 * 60, 18 * 60]], 6: [[9 * 60, 18 * 60]] } },
};
var r1 = S.solve(input);
var r2 = S.solve(input);
ok(r1.ok === true, 'solve ok');
eq(r1.engineVersion, 'v2.0.0', '版本号');
eq(r1.riskOrientation, -1, '问卷取向映射到数值');
eq(r1.kByTag.writing, 1.35, 'writing 用保守先验');
ok(r1.blocks.length > 0, '排出块');
ok(r1.explain && Object.keys(r1.explain).length > 0, '解释链非空');
ok(Object.keys(r1.explain).some(function (k) { return r1.explain[k].indexOf('问卷') >= 0; }), '解释链含问卷兜底说明');
eq(r1.inputHash, r2.inputHash, 'inputHash 可复现');
eq(JSON.stringify(r1.blocks), JSON.stringify(r2.blocks), '排期结果可复现');

console.log('\n== 6. 无解修复 ==');
var tight = S.solve({
  tasks: [{ id: 'big', title: '巨任务', remainMin: 3000, priority: 1, energy: 'flat', createdAt: now }],
  now: now, horizonDays: 1, riskOrientation: 0,
  avail: { weekly: { 0: [[9 * 60, 10 * 60]] }, dailyCapMin: 60 },
});
ok(tight.infeasible && tight.infeasible.deficitMin > 0, '排不下→有缺口报告');
ok(tight.infeasible.options.length > 0, '给出修复方案');
ok(tight.infeasible.options[0].cost <= tight.infeasible.options[1].cost, '方案按代价升序');

console.log('\n== 7. Scheduler 幂等 + 学习 ==');
var sch = S.createScheduler({ tasks: [{ id: 'a', title: 'A', tag: 'code', remainMin: 60, createdAt: now }], riskOrientation: 0 });
var d1 = sch.dispatch({ type: 'taskCompleted', taskId: 'a', actualMin: 120 });
ok(d1.changed === true, '首次事件生效');
var d2 = sch.dispatch({ type: 'taskCompleted', taskId: 'a', actualMin: 120 });
ok(d2.skipped === true, '同事件幂等跳过');
var st = sch.getState();
ok(st.kTags.code != null && st.kTags.code !== S.priorK(0), '完成后 k_tag 被 EMA 更新');

console.log('\n========== 结果: ' + pass + ' passed, ' + fail + ' failed ==========');
process.exit(fail ? 1 : 0);

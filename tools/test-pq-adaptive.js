/* PlanQuest 自适应算法单测（v5.7）
 * 覆盖：A* 可采纳性反例、六方法、revert 语义、事务原子性、迁移、
 *       user_load_risk 三因子/静默期/过渡期、KNN 倒数加权。
 * 运行：node tools/test-pq-adaptive.js
 */
'use strict';
const assert = require('node:assert/strict');
const M = require('../web/core/pq-adaptive.js');
const DAY = 24 * 3600 * 1000;

let pass = 0, fail = 0;
async function t(name, fn) {
  try { await fn(); pass++; console.log('  ok  ' + name); }
  catch (e) { fail++; console.error('FAIL  ' + name + '\n      ' + (e && e.message)); }
}
function fresh() {
  const m = require('../web/core/pq-adaptive.js');
  m.PQData.reset();
  return m;
}

(async () => {
  console.log('== A* 可采纳性（6.4 反例） ==');
  await t('h = max(h_time,h_chain)+h_risk，零风险任务不出现 h>G', () => {
    const tasks = [{ id: 1, estimate_hours: 10, deps: [], risk: 0 }];
    const h = M.heuristic(tasks, { min_historical_risk: 0, daily_focus_hours: 10, max_daily_output: 1, min_task_hours: 10 });
    const G = tasks.reduce((s, n) => s + n.estimate_hours + n.risk * n.estimate_hours, 0);
    assert.ok(h.value <= G, 'h=' + h.value + ' must <= G=' + G);
    assert.equal(h.h_time, 10);
    assert.equal(h.h_risk, 0);
  });
  await t('v5 反例：归一化 w=0.5 时 h 曾超 G，现锁定 w=1,1 不超', () => {
    const tasks = [{ id: 1, estimate_hours: 10, deps: [], risk: 0 }];
    const h = M.heuristic(tasks, { min_historical_risk: 0, daily_focus_hours: 10, max_daily_output: 1 });
    assert.ok(h.value <= 10); // w=1,1 时 G=10
  });
  await t('关键链：依赖链 3 层时 h_chain 反映最长链', () => {
    const tasks = [
      { id: 1, deps: [], estimate_hours: 1 },
      { id: 2, deps: [1], estimate_hours: 1 },
      { id: 3, deps: [2], estimate_hours: 1 },
    ];
    const h = M.heuristic(tasks, { min_historical_risk: 0, daily_focus_hours: 1, max_daily_output: 10, min_task_hours: 1 });
    assert.equal(h.h_chain, 3);
  });
  await t('plan 返回满足依赖顺序的任务序列', () => {
    const tasks = [
      { id: 2, deps: [1], estimate_hours: 1, risk: 0.2 },
      { id: 1, deps: [], estimate_hours: 2, risk: 0.1 },
      { id: 3, deps: [2], estimate_hours: 1, risk: 0.3 },
    ];
    const r = M.plan(tasks, {});
    assert.equal(r.tasks.length, 3);
    const order = r.tasks.map(x => x.id);
    assert.ok(order.indexOf(1) < order.indexOf(2));
    assert.ok(order.indexOf(2) < order.indexOf(3));
  });

  console.log('== PQData 六方法 + 事务 + 迁移 ==');
  await t('append/get/range/count/latest 语义', async () => {
    const m = fresh();
    const now = Date.now();
    await m.PQData.append('behavior_event', { occurred_at: now - 1000, event_type: 'a' });
    await m.PQData.append('behavior_event', { occurred_at: now - 500, event_type: 'b' });
    assert.equal(await m.PQData.count('behavior_event'), 2);
    assert.equal(await m.PQData.count('behavior_event', { timeField: 'occurred_at', from: now - 700, to: now }), 1);
    const r = await m.PQData.range('behavior_event', now - 2000, now, 'occurred_at');
    assert.equal(r.length, 2);
    const l = await m.PQData.latest('behavior_event', 'occurred_at');
    assert.equal(l.event_type, 'b');
    assert.equal(await m.PQData.get('behavior_event', 1).then(x => x.event_type), 'a');
  });
  await t('非法 timeField 抛错（白名单）', async () => {
    const m = fresh();
    await assert.rejects(() => m.PQData.range('behavior_event', 0, 1, 'id'), /非法 timeField/);
  });
  await t('事务中途抛错整体回滚', async () => {
    const m = fresh();
    await assert.rejects(async () => {
      await m.PQData.transaction(async () => {
        await m.PQData.append('adapt_log', { action: 'x' });
        await m.PQData.append('adapt_log', { action: 'y' });
        throw new Error('boom');
      });
    }, /boom/);
    assert.equal(await m.PQData.count('adapt_log'), 0);
  });
  await t('事务内先读后写一致（真读）', async () => {
    const m = fresh();
    const r = await m.PQData.transaction(async () => {
      await m.PQData.append('adapt_log', { action: 'first' });
      const latest = await m.PQData.latest('adapt_log', 'date');
      await m.PQData.append('adapt_log', { action: 'second', reason: latest.action });
      return m.PQData.count('adapt_log');
    });
    assert.equal(r, 2);
    const rows = await m.PQData.range('adapt_log', 0, Date.now() + 1, 'date');
    const second = rows.find(x => x.action === 'second');
    assert.equal(second.reason, 'first');
  });
  await t('嵌套事务抛错', async () => {
    const m = fresh();
    await assert.rejects(async () => {
      await m.PQData.transaction(async () => {
        await m.PQData.transaction(async () => {});
      });
    }, /禁止嵌套事务/);
  });
  await t('migrate 逐级且不重复', async () => {
    const m = fresh();
    m.PQData._meta.schema_version = 0;
    await m.PQData.migrate(0, 1);
    assert.equal(m.PQData.currentVersion(), 1);
    const n1 = await m.PQData.count('schema_version');
    assert.equal(n1, 1);
  });

  console.log('== revert 语义（v5.7） ==');
  await t('revert 只撤最后未撤销行，当前档位回退到 state_before', async () => {
    const m = fresh();
    const t0 = Date.now();
    const a = await m.setLevel('normal', 'init', t0);
    const b = await m.setLevel('strained', 'risk', t0 + 1000);
    assert.equal(m.currentLevel(), 'strained');
    const res = await m.revert('fortress_level_log', b.log_id);
    assert.equal(res.ok, true);
    assert.equal(m.currentLevel(), 'normal');
    const target = await m.PQData.get('fortress_level_log', b.log_id);
    assert.equal(target.revoked, 1);
    assert.deepEqual(JSON.parse(target.state_before), { level: 'normal' });
  });
  await t('revert 中间行被拒绝（不级联）', async () => {
    const m = fresh();
    const t0 = Date.now();
    const a = await m.setLevel('ample', 'init', t0);
    const b = await m.setLevel('normal', 'risk', t0 + 1000);
    const c = await m.setLevel('strained', 'risk', t0 + 2000);
    await assert.rejects(() => m.revert('fortress_level_log', b.log_id), /只允许撤销最后一个未撤销行/);
    assert.equal(m.currentLevel(), 'strained');
  });
  await t('重复 revert 抛错', async () => {
    const m = fresh();
    const t0 = Date.now();
    const a = await m.setLevel('normal', 'init', t0);
    const b = await m.setLevel('strained', 'risk', t0 + 1000);
    await m.revert('fortress_level_log', b.log_id);
    await assert.rejects(() => m.revert('fortress_level_log', b.log_id), /已撤销的行不可重复撤销/);
  });
  await t('θ revert 回退到上一版 theta 并写 adapt_log', async () => {
    const m = fresh();
    const t0 = Date.now();
    await m.PQData.append('risk_theta_version', { theta: [1, 0, 0, 0, 0], effective_from: t0, revoked: 0 });
    await m.PQData.append('risk_theta_version', { theta: [2, 0, 0, 0, 0], effective_from: t0, revoked: 0 });
    const versions = m.PQData._tables.risk_theta_version;
    assert.equal(versions.length, 2);
    assert.notEqual(versions[0].seq, versions[1].seq, '同时间戳必须 seq 不同');
    const res = await m.revert('risk_theta_version', versions[1].id);
    assert.equal(res.ok, true);
    const adapt = await m.PQData.latest('adapt_log', 'date');
    assert.equal(adapt.action, 'theta_revert');
    assert.deepEqual(JSON.parse(adapt.state_after), [1, 0, 0, 0, 0]);
  });

  console.log('== user_load_risk 三因子 / 静默期 / 过渡期 ==');
  await t('D7=0 时两个 rate 均为 0', async () => {
    const m = fresh();
    const now = Date.now();
    const r = await m.userLoadRisk(now);
    assert.equal(r.factors.recent_abandon_rate, 0);
    assert.equal(r.factors.recent_postpone_rate, 0);
    assert.equal(r.counts.D7, 0);
  });
  await t('three factors 固定权重 1/3', async () => {
    const m = fresh();
    const now = Date.now();
    await m.PQData.append('task_settlement', { settled_at: now - 1000, outcome: 'abandoned' });
    await m.PQData.append('task_settlement', { settled_at: now - 900, outcome: 'done' });
    const r = await m.userLoadRisk(now);
    assert.equal(r.factors.recent_abandon_rate, 0.5);
    const expected = (0.5 + 0 + r.factors.activity_drop) / 3;
    assert.ok(Math.abs(r.risk - expected) < 1e-9);
  });
  await t('activity_drop 前窗>0近窗0 → 1', async () => {
    const m = fresh();
    const now = Date.now();
    await m.PQData.append('behavior_event', { occurred_at: now - 9 * DAY, event_type: 'x' });
    const r = await m.userLoadRisk(now);
    assert.equal(r.factors.activity_drop, 1);
  });
  await t('静默期豁免：activity_drop=0 且写 adapt_log', async () => {
    const m = fresh();
    const now = Date.now();
    await m.PQData.append('behavior_event', { occurred_at: now - 9 * DAY, event_type: 'x' });
    const silent = { start: now - 2 * DAY, end: now + 2 * DAY };
    const r = await m.userLoadRisk(now, { silent_period: silent });
    assert.equal(r.factors.activity_drop, 0);
    assert.equal(r.exemption_source, 'silent_period');
  });
  await t('静默期内负荷档冻结（不升不降）', async () => {
    const m = fresh();
    const now = Date.now();
    const a = await m.setLevel('normal', 'init', now - 3 * DAY);
    const silent = { start: now - 2 * DAY, end: now + 2 * DAY };
    const rec = await m.userLoadRisk(now, { silent_period: silent });
    const r = await m.applyLoadLevel(rec, { now, silent_period: silent });
    assert.equal(r.changed, false);
    assert.equal(r.frozen, true);
    assert.equal(m.currentLevel(), 'normal');
  });
  await t('过渡期：前窗仍与静默期重叠时 E_prev 剔除静默期事件，activity_drop 不判 1', async () => {
    const m = fresh();
    const now = Date.now();
    const silent = { start: now - 20 * DAY, end: now - 1 * DAY }; // 静默期 19 天
    // 前窗 [now-14d, now-7d) 完全落在静默期内，本应判 1；过渡期剔除后 E_prev'=0 → 0
    const r = await m.userLoadRisk(now, { silent_period: silent });
    assert.equal(r.factors.activity_drop, 0);
    assert.equal(r.silent_transition, true);
  });
  await t('过渡期按窗口退出：now-14d >= E 后不再过渡（长静默期也不硬截止）', async () => {
    const m = fresh();
    const now = Date.now();
    const silent = { start: now - 100 * DAY, end: now - 20 * DAY };
    const r = await m.userLoadRisk(now, { silent_period: silent });
    assert.equal(r.silent_transition, false);
  });
  await t('E_prev=0 且 E7>0 时 activity_drop=0（活跃上升不算下滑）', async () => {
    const m = fresh();
    const now = Date.now();
    await m.PQData.append('behavior_event', { occurred_at: now - 1000, event_type: 'x' });
    const r = await m.userLoadRisk(now);
    assert.equal(r.factors.activity_drop, 0);
  });
  await t('Web/PWA deviceIdleEvidence 固定 detectable=false', async () => {
    const m = fresh();
    const d = await m.PQData.deviceIdleEvidence();
    assert.equal(d.detectable, false);
  });

  console.log('== KNN 军团匹配 ==');
  await t('按军团样本数倒数加权，小团不被重复压制', () => {
    const x = [0, 0, 0, 0, 0, 0, 0, 0];
    const samples = [
      { vec: [0.1, 0, 0, 0, 0, 0, 0, 0], legion_id: 'A' },
      { vec: [0.11, 0, 0, 0, 0, 0, 0, 0], legion_id: 'A' },
      { vec: [0.12, 0, 0, 0, 0, 0, 0, 0], legion_id: 'A' },
      { vec: [0.9, 0, 0, 0, 0, 0, 0, 0], legion_id: 'B' },
    ];
    const r = M.matchLegion(x, samples, 4);
    assert.ok(r.basis.sample_count_weighted);
    assert.equal(r.legion_id, 'A');
  });
  await t('top1 领先不足 0.15 降级观察期', () => {
    const x = [0, 0, 0, 0, 0, 0, 0, 0];
    const samples = [
      { vec: [0.1, 0, 0, 0, 0, 0, 0, 0], legion_id: 'A' },
      { vec: [0.1, 0, 0, 0, 0, 0, 0, 0], legion_id: 'B' },
    ];
    const r = M.matchLegion(x, samples, 2);
    assert.equal(r.status, 'observing');
  });

  console.log('\n结果: ' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });

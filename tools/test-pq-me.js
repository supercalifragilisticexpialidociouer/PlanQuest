/* .pqme 回归测试：结构 / 两种 kind / 单向依赖 / 导入三场景 / 命名 / 时间差 / bugreport */
'use strict';
const assert = require('assert');
const M = require('../web/core/pq-me.js');

const data = {
  profile: { name: '开发者本人' },
  settings: { theme: 'dark' },
  me: {
    profile: { user_id: 'uuid-user', display_name: '我', timezone: 'Asia/Shanghai', locale: 'zh-CN', created_at: '2026-11-01T00:00:00.000Z' },
    learned_params: {
      model_version: 'duration-calib-v1',
      alpha_type: { code: 1.8, write: 1.3 },
      sample_counts: { code: 23, write: 11 },
      risk_weights: { base_risk: 0.4, postpone_count: 0.3, dependency_timeout: 0.2, deadline_density: 0.1 },
      thresholds: { high_risk: 0.65, overload_warning: 0.8 },
    },
    settings: { week_start: 1, work_hours: { start: '09:00', end: '18:00' }, parallel_limit: 1, buffer_ratio: 0.15 },
  },
  plans: [{ id: 't1', title: '不应进 pqme' }],
  log: { '2026-12-12': { t1: { status: 'done' } } },
};
const NOW = '2026-12-12T21:00:00.000Z';

/* 1. 完整档案结构 */
const full = M.build(data, { kind: 'user_profile', now: NOW, appVersion: '0.1.0' });
assert.strictEqual(full.format, 'pqme');
assert.strictEqual(full.format_version, 1);
assert.strictEqual(full.schema_version, '1.0');
assert.strictEqual(full.kind, 'user_profile');
assert.strictEqual(full.exported_at, NOW);
assert.strictEqual(full.app_version, '0.1.0');
assert.strictEqual(full.payload.profile.user_id, 'uuid-user');
assert.strictEqual(full.payload.profile.display_name, '开发者本人'); // 从 data.profile.name 推导
assert.strictEqual(full.payload.learned_params.alpha_type.code, 1.8);
assert.strictEqual(full.payload.settings.work_hours.end, '18:00');
assert.ok(!JSON.stringify(full).includes('不应进 pqme'), 'pqme 不得含任务/计划');
assert.ok(!full.payload.tasks && !full.payload.plans && !full.payload.history, 'payload 只有 profile/learned_params/settings');

/* 2. params_only 不含 profile */
const params = M.build(data, { kind: 'params_only', now: NOW });
assert.strictEqual(params.kind, 'params_only');
assert.strictEqual(params.payload.profile, undefined);
assert.strictEqual(params.payload.learned_params.alpha_type.write, 1.3);

/* 3. parse 校验 */
const ok = M.parse(JSON.stringify(full));
assert.ok(ok.ok);
assert.strictEqual(ok.kind, 'user_profile');
assert.ok(!M.parse('not json').ok);
assert.ok(!M.parse(JSON.stringify({ ...full, format: 'pqplan' })).ok);
assert.ok(!M.parse(JSON.stringify({ ...full, format_version: 99 })).ok, '未知版本拒绝');
assert.ok(!M.parse(JSON.stringify({ ...full, kind: 'full' })).ok, '旧 kind 值拒绝');
assert.ok(!M.parse(JSON.stringify({ ...full, payload: { ...full.payload, profile: {} } })).ok, '完整档案缺 user_id 拒绝');

/* 4. 导入场景：A 同用户 / A 不同用户 / B params_only / 时间差警告 */
const same = M.inspectImport(ok, data, NOW);
assert.strictEqual(same.scenario, 'A');
assert.strictEqual(same.ownerMatches, true);
assert.strictEqual(same.warnings.length, 0);

const other = { me: { ...data.me, profile: { ...data.me.profile, user_id: 'another-user' } }, profile: data.profile };
const clash = M.inspectImport(ok, other, NOW);
assert.strictEqual(clash.ownerMatches, false);
assert.ok(clash.warnings.some((w) => w.includes('不属于当前用户')), '异用户要警告');

const paramsParsed = M.parse(JSON.stringify(params));
const b = M.inspectImport(paramsParsed, data, NOW);
assert.strictEqual(b.scenario, 'B');
assert.ok(b.warnings.some((w) => w.includes('任务与打卡记录不动')));

const stale = M.inspectImport(ok, data, '2026-12-12T18:00:00.000Z'); // 差 3 小时
assert.ok(stale.warnings.some((w) => w.includes('超过 1 小时')), '时间差警告');

/* 5. apply 只改 me，不碰任务 */
const applied = M.apply(data, ok, { mode: 'merge' });
assert.deepStrictEqual(applied.plans, data.plans, '任务不动');
assert.deepStrictEqual(applied.log, data.log, '打卡不动');
assert.strictEqual(applied.me.learned_params.alpha_type.code, 1.8);
const replaced = M.apply({ ...data, me: M.defaultMe() }, M.parse(JSON.stringify({ ...full, payload: { profile: full.payload.profile, learned_params: { model_version: 'v2' }, settings: {} } })), { mode: 'replace' });
assert.strictEqual(replaced.me.learned_params.model_version, 'v2');
assert.ok(replaced.me.learned_params.thresholds.high_risk, 'replace 补默认阈值');

/* 6. 命名规范 */
assert.ok(/^planquest-user-\d{8}T\d{6}\.pqme$/.test(M.fileName('user_profile', NOW)));
assert.ok(/^planquest-params-\d{8}T\d{6}\.pqme$/.test(M.fileName('params_only', NOW)));
assert.ok(/^planquest-bugreport-[\d.]+-.*\.pqme$/.test(M.fileName('bugreport', NOW)));

/* 7. bugreport 只带 pqme，不含任务 */
const bug = M.bugReport(data, { now: NOW });
assert.strictEqual(bug.env.kind, 'user_profile');
assert.ok(!JSON.stringify(bug.env).includes('不应进 pqme'), 'bugreport 不带任务');
assert.ok(bug.env.note && bug.env.note.includes('不含任务'));

/* 8. normalize 老数据补齐 */
const norm = M.normalize({ me: { learned_params: { alpha_type: { code: 2 } } } });
assert.strictEqual(norm.learned_params.alpha_type.code, 2);
assert.strictEqual(norm.learned_params.risk_weights.base_risk, 0.4);
assert.strictEqual(norm.settings.buffer_ratio, 0.15);

console.log('pqme tests passed: 结构 / kind / 校验 / 三场景 / apply / 命名 / bugreport / normalize');

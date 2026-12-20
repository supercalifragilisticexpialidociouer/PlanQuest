function buildCtxSafe(c) { return R.buildCtx(c); }
/* 规则集市核心单测：node dev-tests/test-pq-rules.js */
'use strict';
const R = require('../src/pq-rules.js');
const T = require('../src/pq-rule-templates.js').list;
const assert = require('assert');

let n = 0;
function ok(cond, name) { assert.ok(cond, name); n++; }

/* 清洗 */
ok(T.length === 50, '模板 50 条');
const rules = T.map((t) => R.cleanRule(t));
ok(rules.every(Boolean), '50 条全部清洗通过');
ok(R.cleanRule({ condition: { type: 'evil' }, action: { type: 'nudge' } }) === null, '未知条件类型拒绝');
ok(R.cleanRule({ condition: { type: 'afterTime', params: { time: '99:99' } }, action: { type: 'nudge', params: {} } }) === null, '非法时间拒绝');
ok(R.cleanRule({ condition: { type: 'afterTime', params: { time: '22:00' } }, action: { type: 'evil' } }) === null, '未知动作类型拒绝');
ok(R.cleanRule({ name: 'x'.repeat(999), desc: '<script>', condition: { type: 'allDone', params: {} }, action: { type: 'praise', params: { message: 'y'.repeat(999) } } }).name.length <= 40, '超长截断');

/* 求值 */
const mk = (minute, extra) => Object.assign({ minute, dow: 3, streak: 2, due: 4, done: 1, incomplete: 3, pomodoro: 1, points: 10, streakLost: false }, extra);
const now = 1700000000000;
let r = R.evalRules(rules, mk(1200), now, {});
ok(r.fired.length >= 1 && r.fired[0].rule.priority === 90, '20点最高优先级放行');
ok(r.suppressed.length >= 1, '低优先级被压制');
ok(R.evalRules(rules, mk(120), now, {}).fired[0].rule.name.indexOf('00:00') > 0, '凌晨2点触发红线');
ok(R.evalRules(rules, mk(1200, { points: 90 }), now, {}).fired.some((f) => f.rule.name.indexOf('高积分') > 0), 'pointsAbove 命中');
ok(R.evalRules(rules, mk(1200, { points: 10 }), now, {}).fired.every((f) => f.rule.name.indexOf('高积分') < 0), 'pointsBelow 不误触 pointsAbove');
/* 冷却 */
const rule1 = [rules[0]];
const c1 = R.evalRules(rule1, mk(1200), now, {});
ok(c1.fired.length === 1, '首次触发');
const c2 = R.evalRules(rule1, mk(1200), now + 60 * 1000, { [c1.fired[0].rule.id]: now });
ok(c2.fired.length === 0, '冷却期内不再触发');
const c3 = R.evalRules(rule1, mk(1200), now + 46 * 60 * 1000, { [c1.fired[0].rule.id]: now });
ok(c3.fired.length === 1, '冷却过后再触发');
/* 断签 */
ok(R.evalRules(rules, mk(1200, { streakLost: true }), now, {}).suppressed.some((f) => f.rule.name.indexOf('断签') > 0), '断签 speak 命中但被更高优先级 nudge 压制（仲裁正确）');
ok(T.filter((r) => r.condition.type === 'streak' && r.condition.params.mode === 'lost')
  .every((r) => R.matchRule(r, buildCtxSafe(mk(1200)), { streakLost: true })), '断签条件 matchRule 命中');
/* 组合条件 */
const combo = R.cleanRule({ name: 'combo', condition: { type: 'and', params: { list: [
  { type: 'weekday', params: { days: [3] } },
  { type: 'afterTime', params: { time: '19:00' } },
  { type: 'incomplete', params: { threshold: 1 } },
] } }, action: { type: 'nudge', params: { message: 'x', tone: '暴躁', intervalMin: 30 } } });
ok(R.matchRule(combo, mk(1200), {}), '组合命中');
ok(!R.matchRule(combo, mk(600), {}), '组合时间不满足');
ok(!R.matchRule(combo, mk(1200, { dow: 0 }), {}), '组合星期不满足');

/* 冲突检测 */
const cand = { name: '夜间催促', priority: 60, cooldownMin: 15,
  condition: { type: 'timeWindow', params: { start: '21:00', end: '22:00' } },
  action: { type: 'nudge', params: { message: 'x', tone: '暴躁', intervalMin: 30 } } };
const conf = R.detectConflicts(rules, cand);
ok(conf.length >= 1, '检出冲突');
ok(conf.some((c) => c.higher === null || typeof c.higher === 'string'), '冲突带优先级归属');
const praiseCand = { name: '全天表扬', priority: 10, cooldownMin: 60,
  condition: { type: 'allDone', params: {} }, action: { type: 'praise', params: { message: '好' } } };
ok(R.detectConflicts(rules, praiseCand).length === 0, '表扬类不与强制类判冲突');

/* 导入导出 */
const pack = R.exportPack(rules.slice(0, 3), { name: '测试包', desc: 'd', author: '阿刺官方' });
ok(pack.magic === 'PQRULES' && pack.rules.length === 3, '导出格式');
const back = R.importPack(JSON.stringify(pack));
ok(back.ok && back.rules.length === 3, '导入 round-trip');
ok(back.rules.every((x) => /^r_[a-z0-9]/.test(x.id) && x.enabled), '导入 id 重生成且启用');
ok(!R.importPack('{"magic":"NOPE"}').ok, '错 magic 拒绝');
ok(!R.importPack('not json').ok, '坏 JSON 拒绝');
const evil = R.importPack(JSON.stringify({ magic: 'PQRULES', version: 1, rules: [
  { name: '<img onerror>', condition: { type: 'afterTime', params: { time: '10:00' } }, action: { type: 'speak', params: { message: '<script>alert(1)</script>' } } },
] }));
ok(evil.ok && evil.rules[0].action.type === 'speak' && evil.rules[0].condition.type === 'afterTime', '恶意包按白名单清洗为合法规则（无代码执行面）');

console.log('PASS ' + n + ' 项');

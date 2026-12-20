/* dev-tests/test-engine-switch.js
 * 双引擎切换契约测试：v2（问卷 priorK 兜底） / v58（经典 v5.8）
 * 用 vm 模拟浏览器 script 环境加载真实模块，验证偏好、切换、回退与 UI 开关存在。
 */
'use strict';
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const ROOT = path.join(__dirname, '..');

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  PASS ' + name); }
  else { fail++; console.log('  FAIL ' + name + (extra ? '  -> ' + extra : '')); }
}

const store = {};
const ctx = {
  console, Date, Math, JSON, Intl, URL, TextEncoder, TextDecoder,
  setTimeout, clearTimeout, setInterval, clearInterval,
  navigator: { userAgent: 'node' },
  location: { protocol: 'https:', href: 'https://planquest-pwa-v2.app.workbuddy.host/?sharecode=HSCOLDEJ5A' },
  localStorage: {
    getItem: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: (k) => { delete store[k]; },
  },
  fetch: () => Promise.reject(new Error('offline')),
  alert: () => {},
  addEventListener: () => {},
  removeEventListener: () => {},
  document: {
    addEventListener: () => {},
    getElementById: () => null,
    createElement: () => ({ style: {}, appendChild() {}, setAttribute() {} }),
    querySelector: () => null,
    querySelectorAll: () => [],
    head: { appendChild() {} },
    body: { appendChild() {} },
  },
  chrome: {
    runtime: { id: 'test', onMessage: { addListener() {} }, onInstalled: { addListener() {} }, sendMessage() {}, getManifest: () => ({}) },
    storage: { local: { get() {}, set() {}, remove() {} } },
  },
};
ctx.window = ctx; ctx.globalThis = ctx; ctx.self = ctx; ctx.top = ctx;
vm.createContext(ctx);
const load = (rel) => vm.runInContext(fs.readFileSync(path.join(ROOT, rel), 'utf8'), ctx, { filename: rel });

console.log('\n[1] 模块加载');
try {
  ['web/core/pq-adaptive.js', 'web/core/pq-mirror.js', 'web/core/pq-scheduler.js', 'web/core/pq-solver-v2.js'].forEach(load);
  ok('核心模块 v2 + v5.8 均已加载', !!(ctx.PQSolverV2 && ctx.PQScheduler));
  load('web/api-bridge.js');
  ok('api-bridge 加载并暴露 window.api', !!ctx.api);
} catch (e) {
  ok('模块加载', false, e.message);
  process.exit(1);
}

const api = ctx.api;
const now = Date.now();
const tasks = [{ id: 't1', title: '写方案', tag: 'writing', duration: 60, remainMin: 60, priority: 3, energy: 'high', createdAt: now, deadline: now + 86400000 }];
const baseCtx = {
  origin: Math.floor(now / 60000),
  window: { start: Math.floor(now / 60000) + 540, end: Math.floor(now / 60000) + 1080 },
  parallelism: 1,
  defaultDeadline: Math.floor(now / 60000) + 1080,
};

(async () => {
  console.log('\n[2] 默认引擎 = v2');
  delete store['pq-sched-engine'];
  const e0 = await api.schedEngine();
  ok('未设偏好时默认 v2', e0 && e0.engine === 'v2', JSON.stringify(e0));
  const rV2 = await api.planDraft(tasks, baseCtx);
  ok('v2 planDraft 成功', rV2 && rV2.ok !== false, rV2 && rV2.reason);
  ok('实际生效引擎标记为 v2', rV2 && rV2.engine === 'v2', rV2 && rV2.engine);
  ok('v2 结果含 blocks', Array.isArray(rV2 && rV2.blocks));

  console.log('\n[3] 切到经典 v5.8');
  const setR = await api.setSchedEngine('v58');
  ok('setSchedEngine 返回 v58', setR && setR.engine === 'v58', JSON.stringify(setR));
  ok('偏好已持久化', store['pq-sched-engine'] === 'v58', store['pq-sched-engine']);
  const e1 = await api.schedEngine();
  ok('schedEngine 读到 v58', e1 && e1.engine === 'v58', JSON.stringify(e1));
  const r58 = await api.planDraft(tasks, baseCtx);
  ok('v5.8 planDraft 成功', r58 && r58.ok !== false, r58 && r58.reason);
  ok('实际生效引擎标记为 v58', r58 && r58.engine === 'v58', r58 && r58.engine);
  ok('v5.8 返回经典引擎版本', !!(r58 && (r58.engineVersion || '').indexOf('v2') !== 0), r58 && r58.engineVersion);
  ok('两个引擎结果不同源（确实切换了）',
    JSON.stringify(rV2.blocks || []) !== JSON.stringify(r58.blocks || []));

  console.log('\n[4] ctx.engine 临时覆盖持久化偏好');
  const rOverride = await api.planDraft(tasks, Object.assign({}, baseCtx, { engine: 'v2' }));
  ok('ctx.engine=v2 覆盖偏好 v58', rOverride && rOverride.engine === 'v2', rOverride && rOverride.engine);

  console.log('\n[5] 偏好引擎不可用时自动回退');
  const savedV2 = ctx.PQSolverV2;
  ctx.PQSolverV2 = null; // 模拟 v2 引擎未加载
  const rFallback = await api.planDraft(tasks, Object.assign({}, baseCtx, { engine: 'v2' }));
  ok('v2 缺失时回退到 v5.8', rFallback && rFallback.engine === 'v58', rFallback && rFallback.engine);
  ctx.PQSolverV2 = savedV2;

  console.log('\n[6] 切换入口在设置页 + 面板只读提示');
  const appSrc = fs.readFileSync(path.join(ROOT, 'web/app.js'), 'utf8');
  ok('设置页有排期引擎面板', appSrc.includes('function schedEnginePanelHTML'));
  ok('设置页有 v2 选项', appSrc.includes('v2 智能排期（推荐）'));
  ok('设置页有 v58 选项', appSrc.includes('经典 v5.8 排期'));
  ok('设置页绑定了切换事件', appSrc.includes('function bindSchedEnginePanel') && appSrc.includes('bindSchedEnginePanel();'));
  ok('切换写偏好 setSchedEngine', appSrc.includes('api.setSchedEngine(v)'));
  ok('面板已移除切换按钮', !appSrc.includes('data-engine="v58"'));
  const uiSrc = fs.readFileSync(path.join(ROOT, 'web/pq-schedule-ui.js'), 'utf8');
  ok('面板引擎条为只读 + 跳转', uiSrc.includes('pq-sched-engine-tip') && uiSrc.includes('H.gotoSettings()'));
  ok('宿主提供 gotoSettings', appSrc.includes('gotoSettings: () =>'));

  console.log('\n=== ' + pass + ' passed, ' + fail + ' failed ===');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

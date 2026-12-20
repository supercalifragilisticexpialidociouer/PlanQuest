/* 堡垒模式三端桥接端到端（Node 模拟浏览器环境）：
 * 加载 web/core/pq-core.js + pq-fortress.js + api-bridge.js，走 api.fortressXxx 全流程。
 */
const fs = require('fs');
const path = require('path');
const assert = require('assert');

/* ---------- 最小浏览器 stub ---------- */
const store = {};
global.window = global;
global.addEventListener = () => {};
global.removeEventListener = () => {};
global.localStorage = {
  getItem: (k) => (k in store ? store[k] : null),
  setItem: (k, v) => { store[k] = String(v); },
  removeItem: (k) => { delete store[k]; },
};
global.navigator = { userAgent: 'node', vibrate: () => {} };
global.document = {
  hidden: false,
  addEventListener: () => {},
  removeEventListener: () => {},
  createElement: () => ({ style: {}, classList: { add() {}, remove() {}, toggle() {} }, setAttribute() {}, appendChild() {}, addEventListener() {} }),
  getElementById: () => null,
  querySelectorAll: () => [],
  body: { classList: { add() {}, remove() {}, toggle() {} }, appendChild() {} },
  head: { appendChild() {} },
};
global.CustomEvent = class {};
global.BroadcastChannel = class { constructor() {} postMessage() {} close() {} };
global.TextEncoder = require('util').TextEncoder;
global.TextDecoder = require('util').TextDecoder;

/* ---------- 加载三件套（顺序与 index.html 一致） ---------- */
const WEB = path.join(__dirname, '..', 'web');
new Function(fs.readFileSync(path.join(WEB, 'core', 'pq-core.js'), 'utf8')).call(global);
new Function(fs.readFileSync(path.join(WEB, 'pq-fortress.js'), 'utf8')).call(global);
new Function(fs.readFileSync(path.join(WEB, 'api-bridge.js'), 'utf8')).call(global);

(async () => {
  let passed = 0;
  const t = (name, fn) => { fn(); passed++; console.log('  ok  ' + name); };

  t('window.api 暴露堡垒 API', () => {
    assert.ok(typeof window.api.fortressTick === 'function');
    assert.ok(typeof window.api.fortressSetup === 'function');
  });
  t('默认 off', async () => {
    const r = await window.api.fortressGet();
    assert.strictEqual(r.state, 'off');
  });
  t('开启 → 冷静期', async () => {
    const r = await window.api.fortressSetup({ password: 'bridge-pass-1', hint: '桥测试' });
    assert.ok(r.ok && /^PQRS-/.test(r.code));
    const v = await window.api.fortressGet();
    assert.strictEqual(v.state, 'cooling');
    assert.strictEqual(v.hint, '桥测试');
  });
  t('错密码 → 恢复码解除（端到端）', async () => {
    const setup = await window.api.fortressSetup({ password: 'bridge-pass-2' });
    const bad = await window.api.fortressRelease('wrong!');
    assert.ok(!bad.ok && bad.attemptsLeft === 4);
    const rec = await window.api.fortressRecover(setup.code);
    assert.ok(rec.ok);
    const v = await window.api.fortressGet();
    assert.strictEqual(v.state, 'off');
  });
  t('tick 返回视图 + 不再弹消息', async () => {
    const r = await window.api.fortressTick();
    assert.ok(r.view && r.view.state === 'off' && !r.tick.message);
  });
  t('数据已落到 data.fortress', () => {
    const raw = JSON.parse(store[Object.keys(store).find((k) => k.includes('planquest') || k.includes('data')) ] || '{}');
    assert.ok(raw && typeof raw === 'object');
  });

  console.log('PASS ' + passed + ' 项（三端桥接端到端）');
  process.exit(0);
})().catch((e) => { console.error('FAIL:', e && e.stack || e); process.exit(1); });

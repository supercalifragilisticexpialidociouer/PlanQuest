/* 回归测试：桌面端认知档案只读 api 回退（patch-mirror-desktop.js）
 * 场景：桌面 window.api 来自 preload，只读、无 mirror* 方法；
 *       纯本地方法在 window.PQBridge（= __pqBridge）上。
 * 断言：mirrorApi() 能回退到 PQBridge，mirrorData() 返回真实数据而不是「不支持」。
 * 运行：node dev-tests/test-mirror-desktop-20261221.js
 */
'use strict';

let pass = 0, fail = 0;
function ok(cond, msg) { if (cond) { pass++; console.log('  PASS ' + msg); } else { fail++; console.log('  FAIL ' + msg); } }

// 把 app.js 里的 mirrorApi / mirrorData 抽出来在隔离作用域里跑（与源码同构）
function makeEnv(windowObj) {
  global.window = windowObj; // 模拟浏览器全局 window
  const api = windowObj.api;
  function mirrorApi() {
    const B = (typeof window !== 'undefined' && window.PQBridge) || null;
    const pick = (name) => (B && typeof B[name] === 'function') ? B[name].bind(B)
      : (typeof api[name] === 'function' ? api[name].bind(api) : null);
    return {
      info: pick('mirrorInfo'), html: pick('mirrorHtml'),
      calibrate: pick('mirrorCalibrate'), undo: pick('mirrorUndo'),
    };
  }
  async function mirrorData() {
    const fn = mirrorApi().info;
    if (typeof fn !== 'function') return { ok: false, reason: '当前端不支持认知档案' };
    try { return await fn(); } catch (e) { return { ok: false, reason: String(e && e.message || e) }; }
  }
  return { mirrorApi, mirrorData };
}

(async () => {
  console.log('=== 场景1：桌面端只读 api（无 mirror*），PQBridge 有全部方法 ===');
  const desktop = {
    api: { getState: async () => ({}), openExternal: () => {} }, // 只读语义：无 mirror*
    PQBridge: {
      mirrorInfo: async () => ({ ok: true, memory: { count: 7 }, levelName: '熟络' }),
      mirrorHtml: async () => ({ ok: true, name: 'a.html' }),
      mirrorCalibrate: async (a) => ({ ok: true, scored: a }),
      mirrorUndo: async () => ({ ok: true }),
    },
  };
  const d = makeEnv(desktop);
  ok(typeof d.mirrorApi().info === 'function', '桌面端 mirrorInfo 从 PQBridge 回退可用');
  ok(typeof d.mirrorApi().html === 'function', '桌面端 mirrorHtml 回退可用');
  ok(typeof d.mirrorApi().calibrate === 'function', '桌面端 mirrorCalibrate 回退可用');
  ok(typeof d.mirrorApi().undo === 'function', '桌面端 mirrorUndo 回退可用');
  const data = await d.mirrorData();
  ok(data.ok === true && data.memory.count === 7, 'mirrorData 拿到真实数据（不再是「不支持」）');

  console.log('=== 场景2：网页端 api 自带 mirror*，无 PQBridge ===');
  const web = {
    api: { mirrorInfo: async () => ({ ok: true, src: 'web-api' }) },
  };
  const w = makeEnv(web);
  ok(typeof w.mirrorApi().info === 'function', '网页端 api.mirrorInfo 可用');
  const wd = await w.mirrorData();
  ok(wd.ok === true && wd.src === 'web-api', '网页端优先用 api（行为不回归）');

  console.log('=== 场景3：两端都没有 mirror*（真不支持）===');
  const none = { api: {} };
  const n = makeEnv(none);
  const nd = await n.mirrorData();
  ok(nd.ok === false && nd.reason === '当前端不支持认知档案', '真不支持时仍给出明确提示');

  console.log('=== 源码接线检查 ===');
  const fs = require('fs');
  const path = require('path');
  const root = path.join(__dirname, '..');
  const files = [
    'dist/BestirDawn-win64/resources/app/src/renderer/api-bridge.js',
    'dist/BestirDawn-win64/resources/app/src/renderer/app.js',
    'web/api-bridge.js', 'web/app.js',
    'src/renderer/api-bridge.js', 'src/renderer/app.js',
  ];
  files.forEach((f) => {
    const p = path.join(root, f);
    if (!fs.existsSync(p)) { ok(false, f + ' 存在'); return; }
    const s = fs.readFileSync(p, 'utf8');
    if (f.indexOf('api-bridge') !== -1) ok(s.includes('window.PQBridge = __pqBridge'), f + ' 已挂 PQBridge');
    else ok(s.includes('function mirrorApi()') && s.includes('mirrorApi().info'), f + ' mirror 调用已走回退');
  });

  console.log('\n结果: ' + pass + ' PASS / ' + fail + ' FAIL');
  process.exit(fail ? 1 : 0);
})();

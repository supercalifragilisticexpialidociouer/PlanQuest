/* 幂等补丁：修复桌面端(Electron)【我的】认知档案显示"当前端不支持认知档案"
 * 根因：preload 用 contextBridge 注入只读 window.api，_bridge 结尾 BOOTGUARD 给只读对象
 * 补 mirrorInfo 等方法的赋值被静默吞掉 → app.js 取不到接口。
 * 修法：把纯本地桥对象 __pqBridge 单独挂到 window.PQBridge（渲染进程内可读写，不受
 * contextBridge 限制），app.js 的认知档案调用统一走 mirrorApi() 从这里取。
 * 对四端幂等，可重复运行。
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const DIRS = ['web', 'tauri-app/frontend', 'src/renderer', 'android-app/www'];

// app.js: 新增 mirrorApi() helper（普通字符串拼接，避免内联反引号踩坑）
const HELPER = [
  'function mirrorApi() {',
  '  /* 桌面端 preload 的 window.api 是 contextBridge 只读对象，认知档案这类纯本地接口',
  '     补不进去；api-bridge.js 已把完整桥对象挂到 window.PQBridge，从这里取。',
  '     web / 安卓没有只读桥，则照常用 api。 */',
  '  var B = (typeof window !== \'undefined\' && window.PQBridge) || null;',
  '  return (B && typeof B.mirrorInfo === \'function\') ? B : (window.api || api);',
  '}',
  '',
].join('\n');

const APP_REPL = [
  ['typeof api.mirrorInfo !== \'function\'', 'typeof mirrorApi().mirrorInfo !== \'function\''],
  ['return await api.mirrorInfo();', 'return await mirrorApi().mirrorInfo();'],
  ['const r = await api.mirrorHtml();', 'const r = await mirrorApi().mirrorHtml();'],
  ['const r = await api.mirrorCalibrate(ans, \'manual_recalibrate\');', 'const r = await mirrorApi().mirrorCalibrate(ans, \'manual_recalibrate\');'],
  ['const r = await api.mirrorUndo(info.declaration && info.declaration.logId);', 'const r = await mirrorApi().mirrorUndo(info.declaration && info.declaration.logId);'],
  ['await api.mirrorCalibrate(ans, \'onboarding\')', 'await mirrorApi().mirrorCalibrate(ans, \'onboarding\')'],
];

const BRIDGE_TAIL = [
  '',
  '/* APPFIX: 桌面 preload api 只读，纯本地接口补不进去；单独挂渲染进程内全局供直调 */',
  'if (typeof window !== \'undefined\') { window.PQBridge = __pqBridge; }',
  '',
].join('\n');

let changed = 0;
for (const d of DIRS) {
  const appPath = path.join(ROOT, d, 'app.js');
  const brPath = path.join(ROOT, d, 'api-bridge.js');
  if (!fs.existsSync(appPath) || !fs.existsSync(brPath)) {
    console.log('SKIP (missing):', d);
    continue;
  }

  // --- app.js ---
  let a = fs.readFileSync(appPath, 'utf8');
  let aChanged = false;
  if (!a.includes('function mirrorApi()')) {
    const anchor = 'async function mirrorData() {';
    if (!a.includes(anchor)) {
      console.log('  WARN app.js anchor not found:', appPath);
    } else {
      a = a.replace(anchor, HELPER + anchor);
      aChanged = true;
    }
  }
  for (const [from, to] of APP_REPL) {
    if (a.includes(from)) { a = a.split(from).join(to); aChanged = true; }
  }
  if (aChanged) { fs.writeFileSync(appPath, a); changed++; console.log('  patched app.js:', d); }
  else console.log('  app.js already ok:', d);

  // --- api-bridge.js ---
  let b = fs.readFileSync(brPath, 'utf8');
  if (!b.includes('window.PQBridge = __pqBridge')) {
    b = b.replace(/\s*$/, '') + '\n' + BRIDGE_TAIL;
    fs.writeFileSync(brPath, b);
    changed++;
    console.log('  patched api-bridge.js:', d);
  } else console.log('  api-bridge.js already ok:', d);
}

console.log('done. files changed:', changed);

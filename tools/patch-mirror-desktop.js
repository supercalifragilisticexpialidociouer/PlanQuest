/* 修复：桌面端「认知档案」显示「当前端不支持认知档案」
 *
 * 根因：桌面端 window.api 来自 Electron preload（contextBridge 暴露，只读），
 *       mirrorInfo/mirrorHtml/mirrorCalibrate/mirrorUndo 这些纯本地方法只定义在
 *       渲染层桥接对象 __pqBridge 里；api-bridge.js 末尾的「补缺」逻辑对只读对象
 *       赋值无效，导致 api.mirrorInfo === undefined，mirrorData() 走到不支持分支。
 *       项目里已有 adaptiveApi() 的 window.PQBridge 回退模式，但 PQBridge 从未被赋值。
 *
 * 修复：
 *   1) api-bridge.js 末尾无条件把 __pqBridge 挂到 window.PQBridge（纯本地方法集）
 *   2) app.js 新增 mirrorApi() 回退函数（优先 PQBridge，兜底 api）
 *   3) app.js 里 4 处 api.mirror* 调用改走 mirrorApi()
 *
 * 幂等；保留各文件原有换行风格（打包副本为 CRLF）。
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = __dirname + '/..';

const BRIDGE_HOOK =
`/* 桌面端 window.api 只读：把渲染层纯本地方法集挂到 PQBridge，供 app.js 回退。 */
try { if (typeof window !== 'undefined') window.PQBridge = __pqBridge; } catch (_) {}
`;

const MIRROR_API_FN =
`/* 认知档案 API：桌面端 window.api 只读，纯本地方法从 window.PQBridge 回退。 */
function mirrorApi() {
  const B = (typeof window !== 'undefined' && window.PQBridge) || null;
  const pick = (name) => (B && typeof B[name] === 'function') ? B[name].bind(B)
    : (typeof api[name] === 'function' ? api[name].bind(api) : null);
  return {
    info: pick('mirrorInfo'),
    html: pick('mirrorHtml'),
    calibrate: pick('mirrorCalibrate'),
    undo: pick('mirrorUndo'),
  };
}

`;

const OLD_MIRROR_DATA =
`async function mirrorData() {
  if (typeof api.mirrorInfo !== 'function') return { ok: false, reason: '当前端不支持认知档案' };
  try { return await api.mirrorInfo(); } catch (e) { return { ok: false, reason: String(e && e.message || e) }; }
}`;

const NEW_MIRROR_DATA =
`async function mirrorData() {
  const fn = mirrorApi().info;
  if (typeof fn !== 'function') return { ok: false, reason: '当前端不支持认知档案' };
  try { return await fn(); } catch (e) { return { ok: false, reason: String(e && e.message || e) }; }
}`;

function patch(file, kind) {
  if (!fs.existsSync(file)) { console.log('SKIP (missing): ' + file); return; }
  const raw = fs.readFileSync(file, 'utf8');
  const crlf = raw.includes('\r\n');
  let s = raw.replace(/\r\n/g, '\n');
  const hits = [];

  if (kind === 'bridge') {
    if (s.indexOf('window.PQBridge = __pqBridge') === -1) {
      // 挂到 BOOTGUARD 之前，确保 __pqBridge 已定义
      const anchor = '/* BOOTGUARD: 桌面 preload api 为只读，只补缺方法，不整体覆盖 */';
      if (s.indexOf(anchor) !== -1) {
        s = s.replace(anchor, BRIDGE_HOOK + '\n' + anchor);
        hits.push('PQBridge hook');
      } else {
        console.log('  !! anchor missing in ' + file);
      }
    }
  } else if (kind === 'app') {
    if (s.indexOf('function mirrorApi()') === -1) {
      if (s.indexOf(OLD_MIRROR_DATA) !== -1) {
        s = s.replace(OLD_MIRROR_DATA, MIRROR_API_FN + OLD_MIRROR_DATA);
        hits.push('mirrorApi fn');
      } else {
        console.log('  !! mirrorData anchor missing in ' + file);
      }
    }
    if (s.indexOf(OLD_MIRROR_DATA) !== -1 && s.indexOf(NEW_MIRROR_DATA) === -1) {
      s = s.replace(OLD_MIRROR_DATA, NEW_MIRROR_DATA);
      hits.push('mirrorData body');
    }
    const swaps = [
      ['api.mirrorHtml(', 'mirrorApi().html('],
      ['api.mirrorCalibrate(', 'mirrorApi().calibrate('],
      ['api.mirrorUndo(', 'mirrorApi().undo('],
    ];
    swaps.forEach(([a, b]) => {
      if (s.indexOf(a) !== -1) {
        const n = s.split(a).length - 1;
        s = s.split(a).join(b);
        hits.push(a + ' x' + n);
      }
    });
  }

  if (hits.length) {
    fs.writeFileSync(file, crlf ? s.replace(/\n/g, '\r\n') : s, 'utf8');
    console.log('PATCHED ' + file + '  [' + hits.join(', ') + ']');
  } else {
    console.log('OK (already) ' + file);
  }
}

const targets = [
  // 桌面打包副本（运行时）
  [ROOT + '/dist/BestirDawn-win64/resources/app/src/renderer/api-bridge.js', 'bridge'],
  [ROOT + '/dist/BestirDawn-win64/resources/app/src/renderer/app.js', 'app'],
  // 源码三端
  [ROOT + '/web/api-bridge.js', 'bridge'],
  [ROOT + '/web/app.js', 'app'],
  [ROOT + '/src/renderer/api-bridge.js', 'bridge'],
  [ROOT + '/src/renderer/app.js', 'app'],
  // 老工作区（GitHub/Gitee 线）
  ['C:/Users/18824/WorkBuddy/2026-10-27-21-28-50/planquest/web/api-bridge.js', 'bridge'],
  ['C:/Users/18824/WorkBuddy/2026-10-27-21-28-50/planquest/web/app.js', 'app'],
  ['C:/Users/18824/WorkBuddy/2026-10-27-21-28-50/planquest/src/renderer/api-bridge.js', 'bridge'],
  ['C:/Users/18824/WorkBuddy/2026-10-27-21-28-50/planquest/src/renderer/app.js', 'app'],
  ['C:/Users/18824/WorkBuddy/2026-10-27-21-28-50/planquest/tauri-app/frontend/api-bridge.js', 'bridge'],
  ['C:/Users/18824/WorkBuddy/2026-10-27-21-28-50/planquest/tauri-app/frontend/app.js', 'app'],
  // E 盘备份
  ['E:/planquest/web/api-bridge.js', 'bridge'],
  ['E:/planquest/web/app.js', 'app'],
  ['E:/planquest/src/renderer/api-bridge.js', 'bridge'],
  ['E:/planquest/src/renderer/app.js', 'app'],
  ['E:/planquest/tauri-app/frontend/api-bridge.js', 'bridge'],
  ['E:/planquest/tauri-app/frontend/app.js', 'app'],
];

console.log('=== mirror desktop patch ===');
targets.forEach(([f, k]) => patch(f, k));
console.log('=== done ===');

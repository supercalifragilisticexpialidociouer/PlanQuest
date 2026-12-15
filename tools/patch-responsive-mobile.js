/* 幂等补丁：APK / 手机网页版自动识别窄屏，侧边栏改为底部横向导航，不再按 PC 排版。
 * 纯 CSS 响应式（按视口宽度），PC 端(>760px)完全不受影响。
 * 追加到四端 styles.css 末尾，可重复运行。
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const DIRS = ['web', 'tauri-app/frontend', 'src/renderer', 'android-app/www'];
const MARK = '/* ===== PQ-MOBILE-RESPONSIVE ===== */';

const CSS = [
  MARK,
  '/* 手机/窄屏：侧边栏变底部横向导航，主内容占满宽度。APK 与手机网页版自动生效。 */',
  '@media (max-width: 760px) {',
  '  #app { display: flex; flex-direction: column; height: 100dvh; }',
  '  .layout { flex-direction: column; min-height: 0; flex: 1; }',
  '  /* 窗口控制按钮：手机无意义 */',
  '  .titlebar .tb-right { display: none !important; }',
  '  .titlebar { padding-left: max(10px, env(safe-area-inset-left)); padding-right: max(10px, env(safe-area-inset-right)); }',
  '  /* 侧边栏 -> 底部导航条 */',
  '  .sidebar {',
  '    order: 2;',
  '    position: sticky;',
  '    bottom: 0;',
  '    left: auto; right: auto;',
  '    width: auto !important;',
  '    flex: none;',
  '    flex-direction: row;',
  '    padding: 4px 4px calc(4px + env(safe-area-inset-bottom));',
  '    border-right: 0;',
  '    border-top: 1px solid var(--border);',
  '    background: var(--bg, #0e1020);',
  '    z-index: 50;',
  '  }',
  '  #nav {',
  '    display: flex;',
  '    flex-direction: row;',
  '    gap: 2px;',
  '    width: 100%;',
  '    overflow-x: auto;',
  '    overflow-y: hidden;',
  '    -webkit-overflow-scrolling: touch;',
  '    scrollbar-width: none;',
  '  }',
  '  #nav::-webkit-scrollbar { display: none; }',
  '  .nav-group-label, .nav-sep, .side-card { display: none !important; }',
  '  .nav-item {',
  '    flex: 0 0 auto;',
  '    min-width: 56px;',
  '    flex-direction: column;',
  '    gap: 3px;',
  '    padding: 6px 8px;',
  '    font-size: 11px;',
  '    border-radius: 10px;',
  '  }',
  '  .nav-ico { font-size: 18px; width: auto; }',
  '  .nav-ico svg { width: 20px; height: 20px; }',
  '  /* 主内容占满，底部留出导航条空间 */',
  '  .view { order: 1; flex: 1; min-width: 0; width: 100%; overflow-y: auto; padding-bottom: 8px; }',
  '}',
  '@media (max-width: 420px) {',
  '  .nav-item { min-width: 50px; padding: 6px 5px; font-size: 10px; }',
  '  .nav-ico { font-size: 17px; }',
  '}',
  '',
].join('\n');

let changed = 0;
for (const d of DIRS) {
  const p = path.join(ROOT, d, 'styles.css');
  if (!fs.existsSync(p)) { console.log('SKIP (missing):', p); continue; }
  let s = fs.readFileSync(p, 'utf8');
  if (s.includes(MARK)) { console.log('already ok:', d); continue; }
  s = s.replace(/\s*$/, '') + '\n\n' + CSS;
  fs.writeFileSync(p, s);
  changed++;
  console.log('patched:', d);
}
console.log('done. files changed:', changed);

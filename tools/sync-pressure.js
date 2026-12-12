/* 同步 v5.7 算法运行时 + 压力表到四端源码与桌面/E盘镜像。幂等。
 * 注意：app.js / styles.css 有端差异，源码端只复制「新文件 pq-pressure.js」并注入 index，
 *       app.js/styles.css 由各自 patch 脚本处理；镜像端从对应源码整体复制。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');

/* 源码四端：新模块 + 已统一文件可从 web 复制 */
const SRC_DIRS = [
  { dir: path.join(ROOT, 'web'), label: 'web' },
  { dir: path.join(ROOT, 'tauri-app/frontend'), label: 'tauri' },
  { dir: path.join(ROOT, 'src/renderer'), label: 'renderer' },
  { dir: path.join(ROOT, 'android-app/www'), label: 'android' },
];
/* 镜像：dir -> 对应源码 dir */
const MIRRORS = [
  { dir: 'C:/Users/18824/Desktop/planquest/web', src: path.join(ROOT, 'web'), label: 'desktop/web' },
  { dir: 'C:/Users/18824/Desktop/planquest/src/renderer', src: path.join(ROOT, 'src/renderer'), label: 'desktop/renderer' },
  { dir: 'C:/Users/18824/Desktop/planquest/dist/PlanQuest-win64/resources/app/src/renderer', src: path.join(ROOT, 'src/renderer'), label: 'desktop/runtime' },
  { dir: 'C:/Users/18824/Desktop/planquest/android-app/www', src: path.join(ROOT, 'android-app/www'), label: 'desktop/android' },
  { dir: 'E:/planquest/web', src: path.join(ROOT, 'web'), label: 'E/web' },
  { dir: 'E:/planquest/src/renderer', src: path.join(ROOT, 'src/renderer'), label: 'E/renderer' },
  { dir: 'E:/planquest/tauri-app/frontend', src: path.join(ROOT, 'tauri-app/frontend'), label: 'E/tauri' },
  { dir: 'E:/planquest/android-app/www', src: path.join(ROOT, 'android-app/www'), label: 'E/android' },
  { dir: 'E:/planquest/dist/PlanQuest-win64/resources/app/src/renderer', src: path.join(ROOT, 'src/renderer'), label: 'E/runtime' },
];

const ADAPTIVE_TAG = '<script defer src="core/pq-adaptive.js"></script>';
const ADAPTIVE_TAG_PLAIN = '<script src="core/pq-adaptive.js"></script>';
const PRESSURE_TAG = '<script defer src="pq-pressure.js"></script>';
const PRESSURE_TAG_PLAIN = '<script src="pq-pressure.js"></script>';

function copyFile(src, dst) {
  if (!fs.existsSync(src)) return 'NO-SRC';
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  if (fs.existsSync(dst) && fs.readFileSync(src).equals(fs.readFileSync(dst))) return 'SAME';
  fs.copyFileSync(src, dst);
  return 'OK';
}
const CORE_TAG = '<script defer src="core/pq-core.js"></script>';
const CORE_TAG_PLAIN = '<script src="core/pq-core.js"></script>';
function injectIndex(idx) {
  if (!fs.existsSync(idx)) return 'MISS';
  let s = fs.readFileSync(idx, 'utf8');
  if (s.includes('pq-pressure.js')) return 'SAME';
  if (s.includes(ADAPTIVE_TAG)) { s = s.replace(ADAPTIVE_TAG, ADAPTIVE_TAG + '\n  ' + PRESSURE_TAG); }
  else if (s.includes(ADAPTIVE_TAG_PLAIN)) { s = s.replace(ADAPTIVE_TAG_PLAIN, ADAPTIVE_TAG_PLAIN + '\n  ' + PRESSURE_TAG_PLAIN); }
  else if (s.includes(CORE_TAG)) {
    /* 旧镜像缺 pq-adaptive：一次补齐 adaptive + pressure（core 之后加载） */
    s = s.replace(CORE_TAG, CORE_TAG + '\n  ' + ADAPTIVE_TAG + '\n  ' + PRESSURE_TAG);
  } else if (s.includes(CORE_TAG_PLAIN)) {
    s = s.replace(CORE_TAG_PLAIN, CORE_TAG_PLAIN + '\n  ' + ADAPTIVE_TAG_PLAIN + '\n  ' + PRESSURE_TAG_PLAIN);
  } else if (s.includes('<script src="pq-stage-tasks.js"></script>')) {
    /* 极旧运行目录：无 core 锚点，退化用 stage-tasks 之后插入 */
    s = s.replace('<script src="pq-stage-tasks.js"></script>',
      '<script src="pq-stage-tasks.js"></script>\n  <script src="pq-pressure.js"></script>');
  } else return 'NO-ANCHOR';
  fs.writeFileSync(idx, s, 'utf8');
  return 'OK';
}

console.log('--- 源码四端 ---');
for (const t of SRC_DIRS) {
  const m = copyFile(path.join(ROOT, 'web/pq-pressure.js'), path.join(t.dir, 'pq-pressure.js'));
  const idx = injectIndex(path.join(t.dir, 'index.html'));
  console.log(t.label.padEnd(12), 'pq-pressure=' + m, 'index=' + idx);
}
console.log('--- 镜像 ---');
/* 镜像整体复制：pq-pressure.js + 已统一文件(core/api) + 端差异文件(app/styles/index) */
const SYNC_FILES = ['pq-pressure.js', 'app.js', 'styles.css', 'api-bridge.js', 'core/pq-core.js', 'core/pq-adaptive.js'];
for (const t of MIRRORS) {
  const results = [];
  for (const f of SYNC_FILES) results.push(f + ':' + copyFile(path.join(t.src, f), path.join(t.dir, f)));
  results.push('index:' + injectIndex(path.join(t.dir, 'index.html')));
  console.log(t.label.padEnd(16), results.join(' '));
}

/*
 * sync-ui-fixes.js —— 同步本轮 UI 修复到桌面/E盘镜像。幂等。
 * 本轮改动文件：pq-timeline.js / pq-stage-ui.js / app.js / styles.css（四端源码已就绪）。
 * 镜像从对应的源码目录整体复制（镜像不需要保留端差异，跟各自源码一致即可）。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');

const MIRRORS = [
  { dir: 'C:/Users/18824/Desktop/planquest/web', src: 'web', label: 'desktop/web' },
  { dir: 'C:/Users/18824/Desktop/planquest/src/renderer', src: 'src/renderer', label: 'desktop/renderer' },
  { dir: 'C:/Users/18824/Desktop/planquest/dist/PlanQuest-win64/resources/app/src/renderer', src: 'src/renderer', label: 'desktop/runtime' },
  { dir: 'C:/Users/18824/Desktop/planquest/android-app/www', src: 'android-app/www', label: 'desktop/android' },
  { dir: 'C:/Users/18824/Desktop/planquest/tauri-app/frontend', src: 'tauri-app/frontend', label: 'desktop/tauri' },
  { dir: 'E:/planquest/web', src: 'web', label: 'E/web' },
  { dir: 'E:/planquest/src/renderer', src: 'src/renderer', label: 'E/renderer' },
  { dir: 'E:/planquest/tauri-app/frontend', src: 'tauri-app/frontend', label: 'E/tauri' },
  { dir: 'E:/planquest/android-app/www', src: 'android-app/www', label: 'E/android' },
  { dir: 'E:/planquest/dist/PlanQuest-win64/resources/app/src/renderer', src: 'src/renderer', label: 'E/runtime' },
];
const FILES = ['pq-timeline.js', 'pq-stage-ui.js', 'app.js', 'styles.css'];

function copyFile(src, dst) {
  if (!fs.existsSync(src)) return 'NO-SRC';
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  if (fs.existsSync(dst) && fs.readFileSync(src).equals(fs.readFileSync(dst))) return 'SAME';
  fs.copyFileSync(src, dst);
  return 'OK';
}

for (const t of MIRRORS) {
  if (!fs.existsSync(t.dir)) { console.log(t.label.padEnd(16), 'DIR-MISS'); continue; }
  const results = [];
  for (const f of FILES) results.push(f.replace('.js', '').replace('.css', '') + ':' + copyFile(path.join(ROOT, t.src, f), path.join(t.dir, f)));
  console.log(t.label.padEnd(16), results.join(' '));
}

/* 同步【我的】认知档案到四端 / 桌面运行目录 / E盘 / 网页版发布副本。幂等。
 * 源文件全部以 web/ 为准。 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const WEB = path.join(ROOT, 'web');
const WS = 'C:/Users/18824/WorkBuddy/2026-10-27-21-28-50';

const FILES = [
  'core/pq-mirror.js', 'api-bridge.js', 'app.js', 'styles.css', 'index.html',
];

const TARGETS = [
  [path.join(ROOT, 'tauri-app/frontend'), 'tauri'],
  [path.join(ROOT, 'src/renderer'), 'renderer'],
  [path.join(ROOT, 'android-app/www'), 'android'],
  ['C:/Users/18824/Desktop/planquest/web', 'desktop/web'],
  ['C:/Users/18824/Desktop/planquest/src/renderer', 'desktop/renderer'],
  ['C:/Users/18824/Desktop/planquest/dist/PlanQuest-win64/resources/app/src/renderer', 'desktop/runtime'],
  ['C:/Users/18824/Desktop/planquest/android-app/www', 'desktop/android'],
  ['E:/planquest/web', 'E/web'],
  ['E:/planquest/src/renderer', 'E/renderer'],
  ['E:/planquest/tauri-app/frontend', 'E/tauri'],
  ['E:/planquest/android-app/www', 'E/android'],
  ['E:/planquest/dist/PlanQuest-win64/resources/app/src/renderer', 'E/runtime'],
  [path.join(WS, 'planquest-web'), 'publish/web'],
];

function copy(src, dst) {
  if (!fs.existsSync(src)) return 'NO-SRC';
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  const data = fs.readFileSync(src);
  let changed = true;
  if (fs.existsSync(dst) && Buffer.compare(fs.readFileSync(dst), data) === 0) changed = false;
  if (changed) fs.writeFileSync(dst, data);
  return changed ? 'COPY' : 'SAME';
}

let copies = 0;
for (const [dir, label] of TARGETS) {
  if (!fs.existsSync(dir)) { console.log(label, 'DIR-MISS'); continue; }
  const stats = FILES.map((f) => copy(path.join(WEB, f), path.join(dir, f)));
  console.log(label.padEnd(16), stats.join(' '));
  copies += stats.filter((x) => x === 'COPY').length;
}
console.log('total copied:', copies);

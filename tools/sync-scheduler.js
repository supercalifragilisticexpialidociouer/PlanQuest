/* 同步更迭算法 v5.8 + 契约邀请/进度报告 + 跨天批量编辑到五端与桌面/E盘镜像。幂等。 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const WEB = path.join(ROOT, 'web');

const FILES = [
  'core/pq-scheduler.js', 'core/pq-core.js', 'api-bridge.js',
  'pq-stage-ui.js', 'styles.css', 'app.js',
];

const TARGETS = [
  [path.join(ROOT, 'web'), 'web'],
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
];

const TAG_DEFER = '<script defer src="core/pq-scheduler.js"></script>';
const TAG_PLAIN = '<script src="core/pq-scheduler.js"></script>';

function copy(src, dst) {
  if (!fs.existsSync(src)) return 'NO-SRC';
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  const data = fs.readFileSync(src);
  let changed = true;
  if (fs.existsSync(dst) && Buffer.compare(fs.readFileSync(dst), data) === 0) changed = false;
  if (changed) fs.writeFileSync(dst, data);
  return changed ? 'COPY' : 'SAME';
}

function injectIndex(dir) {
  const idx = path.join(dir, 'index.html');
  if (!fs.existsSync(idx)) return 'MISS';
  let s = fs.readFileSync(idx, 'utf8');
  if (s.includes('pq-scheduler.js')) return 'HAS';
  let anchor = '', tag = '';
  if (s.includes('<script defer src="core/pq-adaptive.js"></script>')) {
    anchor = '<script defer src="core/pq-adaptive.js"></script>'; tag = TAG_DEFER;
  } else if (s.includes('<script src="core/pq-adaptive.js"></script>')) {
    anchor = '<script src="core/pq-adaptive.js"></script>'; tag = TAG_PLAIN;
  } else if (s.includes('<script defer src="core/pq-core.js"></script>')) {
    anchor = '<script defer src="core/pq-core.js"></script>'; tag = TAG_DEFER;
  } else if (s.includes('<script src="core/pq-core.js"></script>')) {
    anchor = '<script src="core/pq-core.js"></script>'; tag = TAG_PLAIN;
  } else return 'NO-ANCHOR';
  s = s.replace(anchor, anchor + '\n  ' + tag);
  fs.writeFileSync(idx, s, 'utf8');
  return 'INJECT';
}

for (const [dir, label] of TARGETS) {
  if (!fs.existsSync(dir)) { console.log(label.padEnd(18), 'SKIP'); continue; }
  const results = FILES.map((f) => f + ':' + copy(path.join(WEB, f), path.join(dir, f)));
  results.push('index:' + injectIndex(dir));
  console.log(label.padEnd(18), results.join(' '));
}
console.log('done');

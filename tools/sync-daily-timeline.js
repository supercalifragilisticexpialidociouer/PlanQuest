/* 同步需求4/5：每日任务当日视图 + Canvas 时间线到四端源码与桌面/E盘镜像。幂等。 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');

const WEB = path.join(ROOT, 'web');
const SRC_STAGE = path.join(ROOT, 'src/pq-stage-tasks.js');
const SRC_CORE = path.join(WEB, 'core/pq-core.js');

const FILES = ['pq-daily-view.js', 'pq-timeline.js', 'pq-stage-ui.js', 'pq-stage-tasks.js', 'styles.css', 'api-bridge.js'];
const ANCHOR = '<script defer src="pq-stage-tasks.js"></script>';
const ANCHOR_PLAIN = '<script src="pq-stage-tasks.js"></script>';
const TAGS = [
  '<script defer src="pq-daily-view.js"></script>',
  '<script defer src="pq-timeline.js"></script>',
];

const TARGETS = [
  // 四端源码（web 源本身也要从 src 刷新 pq-stage-tasks.js）
  { dir: path.join(ROOT, 'web'), label: 'web' },
  { dir: path.join(ROOT, 'tauri-app/frontend'), label: 'tauri' },
  { dir: path.join(ROOT, 'src/renderer'), label: 'renderer' },
  { dir: path.join(ROOT, 'android-app/www'), label: 'android' },
  // 桌面镜像
  { dir: 'C:/Users/18824/Desktop/planquest/web', label: 'desktop/web' },
  { dir: 'C:/Users/18824/Desktop/planquest/src/renderer', label: 'desktop/renderer' },
  { dir: 'C:/Users/18824/Desktop/planquest/dist/PlanQuest-win64/resources/app/src/renderer', label: 'desktop/runtime' },
  { dir: 'C:/Users/18824/Desktop/planquest/android-app/www', label: 'desktop/android' },
  // E 盘镜像
  { dir: 'E:/planquest/web', label: 'E/web' },
  { dir: 'E:/planquest/src/renderer', label: 'E/renderer' },
  { dir: 'E:/planquest/tauri-app/frontend', label: 'E/tauri' },
  { dir: 'E:/planquest/android-app/www', label: 'E/android' },
  { dir: 'E:/planquest/dist/PlanQuest-win64/resources/app/src/renderer', label: 'E/runtime' },
];

function copy(src, dst) {
  if (!fs.existsSync(src)) return 'NO-SRC';
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
  return 'OK';
}

function injectIndex(idx) {
  if (!fs.existsSync(idx)) return 'MISS';
  let s = fs.readFileSync(idx, 'utf8');
  let changed = false;
  if (!s.includes('pq-daily-view.js')) {
    if (s.includes(ANCHOR)) { s = s.replace(ANCHOR, ANCHOR + '\n  ' + TAGS[0] + '\n  ' + TAGS[1]); changed = true; }
    else if (s.includes(ANCHOR_PLAIN)) {
      const p = '<script src="pq-daily-view.js"></script>';
      const q = '<script src="pq-timeline.js"></script>';
      s = s.replace(ANCHOR_PLAIN, ANCHOR_PLAIN + '\n  ' + p + '\n  ' + q); changed = true;
    }
    else if (s.includes('<script defer src="pq-stage-ui.js"></script>')) {
      s = s.replace('<script defer src="pq-stage-ui.js"></script>', TAGS[0] + '\n  ' + TAGS[1] + '\n  <script defer src="pq-stage-ui.js"></script>'); changed = true;
    } else return 'NOANCHOR';
  } else if (!s.includes('pq-timeline.js')) {
    s = s.replace(TAGS[0], TAGS[0] + '\n  ' + TAGS[1]); changed = true;
  }
  if (changed) fs.writeFileSync(idx, s, 'utf8');
  return changed ? 'INJECT' : 'HAS';
}

for (const t of TARGETS) {
  if (!fs.existsSync(t.dir)) { console.log(t.label.padEnd(18), 'SKIP (dir missing)'); continue; }
  const results = [];
  for (const name of FILES) {
    const src = name === 'pq-stage-tasks.js' ? SRC_STAGE : path.join(WEB, name);
    results.push(name + ':' + copy(src, path.join(t.dir, name)));
  }
  results.push('core:' + copy(SRC_CORE, path.join(t.dir, 'core/pq-core.js')));
  results.push('index:' + injectIndex(path.join(t.dir, 'index.html')));
  console.log(t.label.padEnd(18), results.join(' '));
}
console.log('done');

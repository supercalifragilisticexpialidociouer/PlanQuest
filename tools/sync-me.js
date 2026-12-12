/* 同步 .pqme 自适应数据 + 专属图标到五端 / 桌面 / E盘 / 网页版发布目录。幂等。
 * 同时把 <script core/pq-me.js> 注入各端 index.html（必须在 pq-core.js 之前）。 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const WEB = path.join(ROOT, 'web');
const WS = 'C:/Users/18824/WorkBuddy/2026-10-27-21-28-50';

const FILES = [
  'core/pq-me.js', 'core/pq-core.js', 'core/pq-pet-memory.js',
  'api-bridge.js', 'app.js', 'pq-social.js', 'share.js',
  'assets/pqme-icon.svg', 'assets/pqc-icon.svg',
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

function injectIndex(dir) {
  const idx = path.join(dir, 'index.html');
  if (!fs.existsSync(idx)) return 'MISS';
  let s = fs.readFileSync(idx, 'utf8');
  let changed = false;
  // pq-me 必须在 pq-core 之前（defaultData/normalize 读 window.PQMe）
  if (!s.includes('pq-me.js')) {
    let anchor = '', tag = '';
    if (s.includes('<script defer src="core/pq-core.js"></script>')) {
      anchor = '<script defer src="core/pq-core.js"></script>';
      tag = '<script defer src="core/pq-me.js"></script>';
    } else if (s.includes('<script src="core/pq-core.js"></script>')) {
      anchor = '<script src="core/pq-core.js"></script>';
      tag = '<script src="core/pq-me.js"></script>';
    } else if (s.includes('<script defer src="core/pq-adaptive.js"></script>')) {
      // 桌面 renderer 镜像：无 pq-core 引用，退而插在 pq-adaptive 前
      anchor = '<script defer src="core/pq-adaptive.js"></script>';
      tag = '<script defer src="core/pq-me.js"></script>';
    } else if (s.includes('<script src="core/pq-adaptive.js"></script>')) {
      anchor = '<script src="core/pq-adaptive.js"></script>';
      tag = '<script src="core/pq-me.js"></script>';
    } else return 'NO-ANCHOR';
    s = s.replace(anchor, tag + '\n  ' + anchor);
    changed = true;
  }
  // pq-pet-memory 在 pq-social 之前（运行期读取，提前更稳妥）
  if (!s.includes('pq-pet-memory.js')) {
    let anchor = '', tag = '';
    if (s.includes('<script defer src="pq-social.js"></script>')) {
      anchor = '<script defer src="pq-social.js"></script>';
      tag = '<script defer src="core/pq-pet-memory.js"></script>';
    } else if (s.includes('<script src="pq-social.js"></script>')) {
      anchor = '<script src="pq-social.js"></script>';
      tag = '<script src="core/pq-pet-memory.js"></script>';
    }
    if (anchor) { s = s.replace(anchor, tag + '\n  ' + anchor); changed = true; }
  }
  if (changed) { fs.writeFileSync(idx, s, 'utf8'); return 'INJECT'; }
  return s.includes('pq-pet-memory.js') ? 'HAS' : 'PARTIAL';
}

for (const [dir, label] of TARGETS) {
  if (!fs.existsSync(dir)) { console.log(label.padEnd(18), 'SKIP'); continue; }
  const results = FILES.map((f) => f.split('/').pop() + ':' + copy(path.join(WEB, f), path.join(dir, f)));
  results.push('index:' + injectIndex(dir));
  console.log(label.padEnd(18), results.join(' '));
}
console.log('done');

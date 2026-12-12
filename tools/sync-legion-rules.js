/* 同步需求2：军团集体规则到四端源码 + 桌面/E盘运行镜像。幂等。 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const WS = path.resolve(ROOT, '..');

const FRONTENDS = [
  'web', 'tauri-app/frontend', 'src/renderer', 'android-app/www',
];
// 镜像：桌面的 web / renderer、E 盘 web（存在才处理）
const MIRRORS = [
  'C:/Users/18824/Desktop/planquest/web',
  'C:/Users/18824/Desktop/planquest/src/renderer',
  'C:/Users/18824/Desktop/planquest/dist/PlanQuest-win64/resources/app/src/renderer',
  'E:/planquest/web',
];

const TAG = '<script defer src="pq-legion-rules.js"></script>';
const ANCHOR = '<script defer src="pq-rules.js"></script>';
const ANCHOR_PLAIN = '<script src="pq-rules.js"></script>';

function copyIf(src, dstDir, name) {
  const dst = path.join(dstDir, name);
  if (!fs.existsSync(dstDir)) return false;
  fs.copyFileSync(src, dst);
  return true;
}
function injectIndex(idx) {
  if (!fs.existsSync(idx)) return 'MISS';
  let s = fs.readFileSync(idx, 'utf8');
  if (s.includes('pq-legion-rules.js')) return 'HAS';
  if (s.includes(ANCHOR)) s = s.replace(ANCHOR, ANCHOR + '\n  ' + TAG);
  else if (s.includes(ANCHOR_PLAIN)) s = s.replace(ANCHOR_PLAIN, ANCHOR_PLAIN + '\n  ' + TAG);
  else return 'NOANCHOR';
  fs.writeFileSync(idx, s, 'utf8');
  return 'INJECT';
}

const srcRules = path.join(ROOT, 'web/pq-legion-rules.js');
const srcLegion = path.join(ROOT, 'web/legion.js');
const srcCore = path.join(ROOT, 'web/core/pq-core.js');

console.log('== source frontends ==');
for (const rel of FRONTENDS) {
  const dir = path.join(ROOT, rel);
  copyIf(srcRules, dir, 'pq-legion-rules.js');
  // legion.js 四端同源
  copyIf(srcLegion, dir, 'legion.js');
  const st = injectIndex(path.join(dir, 'index.html'));
  console.log(rel.padEnd(22), 'rules+legion copied, index:', st);
}
// core/pq-core.js：web/tauri/android 同源（renderer 的 core 由桌面覆盖脚本处理）
for (const rel of ['tauri-app/frontend', 'android-app/www']) {
  const dir = path.join(ROOT, rel, 'core');
  copyIf(srcCore, dir, 'pq-core.js');
  console.log(rel + '/core', 'pq-core synced');
}

console.log('== mirrors ==');
for (const dir of MIRRORS) {
  if (!fs.existsSync(dir)) { console.log('SKIP ' + dir); continue; }
  copyIf(srcRules, dir, 'pq-legion-rules.js');
  copyIf(srcLegion, dir, 'legion.js');
  const coreDir = path.join(dir, 'core');
  if (fs.existsSync(coreDir)) copyIf(srcCore, coreDir, 'pq-core.js');
  const st = injectIndex(path.join(dir, 'index.html'));
  console.log(dir, 'index:', st);
}
console.log('done');

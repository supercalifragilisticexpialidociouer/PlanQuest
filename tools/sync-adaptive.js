/* 把 core/pq-adaptive.js 同步到五端，并在各端 index.html 注入脚本标签。
 * 官网(pub-official)不落本地算法数据，不接入。
 * 运行：node tools/sync-adaptive.js
 */
'use strict';
const fs = require('fs');
const path = require('path');

const WS = path.resolve(__dirname, '..');
const SRC = path.join(WS, 'web', 'core', 'pq-adaptive.js');
const TAG = '<script defer src="core/pq-adaptive.js"></script>';

/* [index.html 路径, core 目录路径] */
const TARGETS = [
  [path.join(WS, 'web', 'index.html'), path.join(WS, 'web', 'core')],
  [path.join(WS, 'tauri-app', 'frontend', 'index.html'), path.join(WS, 'tauri-app', 'frontend', 'core')],
  [path.join(WS, 'android-app', 'www', 'index.html'), path.join(WS, 'android-app', 'www', 'core')],
  [path.join(WS, 'src', 'renderer', 'index.html'), path.join(WS, 'src', 'renderer', 'core')],
];

/* 桌面运行目录 + E盘镜像（若存在） */
const EXTRA = [
  'C:/Users/18824/Desktop/planquest/web',
  'C:/Users/18824/Desktop/planquest/src/renderer',
  'C:/Users/18824/Desktop/planquest/dist/PlanQuest-win64/resources/app/src/renderer',
  'E:/planquest/web',
];

function inject(htmlPath) {
  if (!fs.existsSync(htmlPath)) { console.log('  [MISS] ' + htmlPath); return; }
  let html = fs.readFileSync(htmlPath, 'utf8');
  if (html.includes('pq-adaptive.js')) { console.log('  [HAS]  ' + htmlPath); return; }
  let anchor, tag;
  if (html.includes('<script defer src="core/pq-core.js"></script>')) {
    anchor = '<script defer src="core/pq-core.js"></script>'; tag = TAG;
  } else if (html.includes('<script src="core/pq-core.js"></script>')) {
    anchor = '<script src="core/pq-core.js"></script>'; tag = '<script src="core/pq-adaptive.js"></script>';
  } else if (html.includes('<script defer src="pq-cognition.js"></script>')) {
    anchor = '<script defer src="pq-cognition.js"></script>'; tag = TAG;
  } else if (html.includes('<script src="pq-cognition.js"></script>')) {
    anchor = '<script src="pq-cognition.js"></script>'; tag = '<script src="core/pq-adaptive.js"></script>';
  } else { console.log('  [NO-ANCHOR] ' + htmlPath); return; }
  html = html.replace(anchor, anchor + '\n  ' + tag);
  fs.writeFileSync(htmlPath, html);
  console.log('  [INJECT] ' + htmlPath);
}

const srcBuf = fs.readFileSync(SRC);
console.log('源文件: ' + SRC + ' (' + srcBuf.length + ' bytes)');

console.log('=== 工作区五端 ===');
for (const [html, coreDir] of TARGETS) {
  fs.mkdirSync(coreDir, { recursive: true });
  const dst = path.join(coreDir, 'pq-adaptive.js');
  fs.writeFileSync(dst, srcBuf);
  console.log('  [COPY] -> ' + dst);
  inject(html);
}

console.log('=== 桌面/E盘镜像 ===');
for (const base of EXTRA) {
  if (!fs.existsSync(base)) { console.log('  [SKIP] ' + base); continue; }
  const coreDir = path.join(base, 'core');
  fs.mkdirSync(coreDir, { recursive: true });
  const dst = path.join(coreDir, 'pq-adaptive.js');
  fs.writeFileSync(dst, srcBuf);
  console.log('  [COPY] -> ' + dst);
  inject(path.join(base, 'index.html'));
}
console.log('同步完成');

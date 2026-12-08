/* 把 web/ 前端同步到 tauri-app/frontend/，并在 index.html 注入 tauri-adapter.js。
 * Tauri 版复用同一套前端代码，只多一个适配层；三端文案由各脚本自行判断平台。 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'web');
const DST = path.join(ROOT, 'tauri-app', 'frontend');

function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    // 跳过与桌面无关的大模型/语音资产（Tauri 版按需从下载页获取）
    if (['node_modules', '.git', '.pq-web-model-backup'].includes(e.name)) continue;
    const s = path.join(src, e.name);
    const d = path.join(dst, e.name);
    if (e.isDirectory()) copyDir(s, d);
    else if (e.isFile()) fs.copyFileSync(s, d);
  }
}

copyDir(SRC, DST);

// 注入适配层：必须在 api-bridge.js 之前加载
const idx = path.join(DST, 'index.html');
let html = fs.readFileSync(idx, 'utf8');
const tag = '<script defer src="tauri-adapter.js"></script>';
if (!html.includes('tauri-adapter.js')) {
  html = html.replace('<script defer src="api-bridge.js"></script>', tag + '\n  <script defer src="api-bridge.js"></script>');
  // 兜底：若找不到 api-bridge 引用，插到第一个 defer 脚本前
  if (!html.includes('tauri-adapter.js')) html = html.replace(/<script defer /, tag + '\n  <script defer ');
  fs.writeFileSync(idx, html);
  console.log('已注入 tauri-adapter.js');
}
console.log('前端同步完成：web/ -> tauri-app/frontend/');

/* 同步桌面 web/ 前端 -> tauri-app/frontend/（老工作区 + E盘）
 *
 * 规则：
 *  - 以桌面 web/ 为源：同名文件覆盖、web 新增文件复制过去；
 *  - 保留 Tauri frontend 独有文件（tauri-adapter.js / legion-gate.js 等）与 vendor 专属资产，不删；
 *  - 不碰 src-tauri（Rust 侧）、不碰 tauri.conf.json；
 *  - index.html 确保注入 tauri-adapter.js（已注入则不动）。
 * 幂等：仅当内容不同才写。
 */
'use strict';
const fs = require('fs');
const path = require('path');

const SRC = 'C:\\Users\\18824\\Desktop\\planquest\\web';
const TARGETS = [
  'C:\\Users\\18824\\WorkBuddy\\2026-10-27-21-28-50\\planquest\\tauri-app\\frontend',
  'E:\\planquest\\tauri-app\\frontend',
];

// Tauri 版独有大资产目录：不覆盖、不删除
const KEEP_DIRS = new Set(['vendor']);

function syncDir(src, dst, stat) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    if (['node_modules', '.git'].includes(e.name)) continue;
    const s = path.join(src, e.name);
    const d = path.join(dst, e.name);
    if (e.isDirectory()) {
      if (KEEP_DIRS.has(e.name) && fs.existsSync(d)) continue; // 保留 Tauri 专属 vendor
      syncDir(s, d, stat);
    } else if (e.isFile()) {
      const sb = fs.readFileSync(s);
      const db = fs.existsSync(d) ? fs.readFileSync(d) : null;
      if (db && sb.equals(db)) continue;
      fs.writeFileSync(d, sb);
      stat.files++;
      stat.bytes += sb.length;
    }
  }
}

let total = 0;
for (const DST of TARGETS) {
  if (!fs.existsSync(DST)) { console.log('SKIP (missing) ' + DST); continue; }
  const stat = { files: 0, bytes: 0 };
  syncDir(SRC, DST, stat);

  // 注入 tauri-adapter.js（若 index.html 尚未引用）
  const idx = path.join(DST, 'index.html');
  if (fs.existsSync(idx)) {
    let html = fs.readFileSync(idx, 'utf8');
    const tag = '<script defer src="tauri-adapter.js"></script>';
    if (!html.includes('tauri-adapter.js')) {
      html = html.replace('<script defer src="api-bridge.js"></script>',
        tag + '\n  <script defer src="api-bridge.js"></script>');
      if (!html.includes('tauri-adapter.js')) html = html.replace(/<script defer /, tag + '\n  <script defer ');
      fs.writeFileSync(idx, html);
      stat.files++;
      console.log('  注入 tauri-adapter.js');
    }
  }
  console.log(`OK ${DST}  更新 ${stat.files} 文件 (${(stat.bytes / 1024).toFixed(1)} KB)`);
  total += stat.files;
}
console.log(`\n同步完成，共更新 ${total} 处。`);

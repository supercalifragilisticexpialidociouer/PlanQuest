#!/usr/bin/env node
/* 2026-12-20 UI 修复同步：桌面 web/ → 桌面 renderer / 安卓 / 部署 / Tauri(老工作区+E盘)
 * 只覆盖本次改动的文件，不动各端独有文件。index.html 只加行不删结构，安全覆盖。
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.resolve(__dirname, '..');
const OLD = 'C:/Users/18824/WorkBuddy/2026-10-27-21-28-50';
const E = 'E:/planquest';

const FILES = [
  'buddy.js', 'pq-social.js', 'api-bridge.js', 'app.js', 'styles.css', 'index.html',
  'core/pq-aci-core.js',
];
const TARGETS = [
  { name: '桌面 renderer', dir: path.join(ROOT, 'src/renderer') },
  { name: '安卓 www', dir: path.join(ROOT, 'android-app/www') },
  { name: '部署 planquest-web', dir: path.join(OLD, 'planquest-web') },
  { name: 'Tauri frontend（老工作区）', dir: path.join(OLD, 'planquest/tauri-app/frontend') },
  { name: 'Tauri frontend（E盘）', dir: path.join(E, 'tauri-app/frontend') },
];

let n = 0;
for (const t of TARGETS) {
  if (!fs.existsSync(t.dir)) { console.log('SKIP', t.name, '(不存在)'); continue; }
  let c = 0;
  for (const rel of FILES) {
    const src = path.join(ROOT, 'web', rel);
    const dst = path.join(t.dir, rel);
    if (!fs.existsSync(src)) { console.log('  MISS SRC', rel); continue; }
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
    c++; n++;
  }
  console.log('OK', t.name, c, 'files');
}
console.log('完成，共复制', n, '个文件');

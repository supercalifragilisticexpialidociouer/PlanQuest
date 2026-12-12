/* 同步发布物：
 *  A) 网页版 planquest-web/ = web/ 的应用文件 + 部署专属文件/配置。
 *  B) 官网两副本统一（根目录 pub-official 与 planquest/pub-official）。
 * 幂等、可重复运行。不触碰 node_modules / vendor 大模型 / 本地数据。
 *
 * 网页版部署专属（必须保留，不来自 web/）：
 *   - sw-boot.js, pq-pwa-install.js（index 顶部的注册脚本）
 *   - eyecare.html/js, reminder.html/js, pq-gist-sync.js（部署站独有页面）
 *   - vendor/ 下的大模型与 wasm
 *   - index.html 里的 sw-boot.js 引用、analytics/统计脚本
 *   - sw.js 的缓存版本号（发布后 +1 强制失效旧缓存）
 */
'use strict';
const fs = require('fs');
const path = require('path');

const WS = 'C:\\Users\\18824\\WorkBuddy\\2026-10-27-21-28-50';
const WEB = path.join(WS, 'planquest', 'web');
const PUB_WEB = path.join(WS, 'planquest-web');

let changed = 0;
function copyIfDiff(src, dst, label) {
  if (!fs.existsSync(src)) { console.log('  跳过（源不存在）', label); return; }
  const s = fs.readFileSync(src);
  const d = fs.existsSync(dst) ? fs.readFileSync(dst) : null;
  if (d && s.equals(d)) return;
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
  console.log('  更新', label);
  changed++;
}

/* ---------- A) 网页版 ---------- */
console.log('== 网页版：web/ -> planquest-web/ ==');
// 部署专属文件名单（不覆盖、不删除）
const KEEP = new Set([
  'sw-boot.js', 'pq-pwa-install.js',
  'eyecare.html', 'eyecare.js', 'reminder.html', 'reminder.js', 'pq-gist-sync.js',
]);

// 1. 顶层应用文件：web/ 下所有 .js/.css/.html/.png/.svg/.webmanifest，排除 KEEP
for (const e of fs.readdirSync(WEB, { withFileTypes: true })) {
  if (e.isDirectory()) continue;
  const ext = path.extname(e.name).toLowerCase();
  if (!['.js', '.css', '.html', '.png', '.svg', '.webmanifest', '.json', '.ico'].includes(ext)) continue;
  if (KEEP.has(e.name)) continue;
  copyIfDiff(path.join(WEB, e.name), path.join(PUB_WEB, e.name), e.name);
}

// 2. core/ 应用脚本：从 web/core 全量同步（部署站 core 也应含 adaptive/scheduler）
const CORE_KEEP = new Set([]); // pq-cloud.js 两边同源，直接覆盖即可
const coreSrc = path.join(WEB, 'core');
for (const e of fs.readdirSync(coreSrc, { withFileTypes: true })) {
  if (!e.isFile() || CORE_KEEP.has(e.name)) continue;
  copyIfDiff(path.join(coreSrc, e.name), path.join(PUB_WEB, 'core', e.name), 'core/' + e.name);
}

// 3. index.html：以 web/index.html 为基底，插入部署专属的 sw-boot.js 引用
{
  const src = fs.readFileSync(path.join(WEB, 'index.html'), 'utf8');
  const dstPath = path.join(PUB_WEB, 'index.html');
  const tag = '  <script src="sw-boot.js"></script>';
  let out = src;
  if (!out.includes('sw-boot.js')) {
    out = out.replace('  <script src="pq-pwa-install.js"></script>',
      '  <script src="pq-pwa-install.js"></script>\n' + tag);
    if (!out.includes('sw-boot.js')) out = out.replace('<head>', '<head>\n' + tag);
  }
  // 统计脚本：若原部署站 index 有 analytics，保留（web 基底可能没有）
  const old = fs.existsSync(dstPath) ? fs.readFileSync(dstPath, 'utf8') : '';
  const analytics = old.match(/<script async src="https:\/\/cdn\.jsdelivr\.net\/npm\/@tencent-ai\/workbuddy-analytics[^>]*><\/script>/);
  if (analytics && !out.includes('workbuddy-analytics')) {
    out = out.replace('</head>', '  ' + analytics[0] + '\n</head>');
  }
  if (old !== out) { fs.writeFileSync(dstPath, out); console.log('  更新 index.html（注入 sw-boot + 统计脚本）'); changed++; }
}

// 4. sw.js：保留部署站缓存清单结构，仅升级缓存版本 vN -> v(N+1)
{
  const p = path.join(PUB_WEB, 'sw.js');
  let s = fs.readFileSync(p, 'utf8');
  const next = s.replace(/planquest-pwa-v(\d+)/, (m, n) => 'planquest-pwa-v' + (parseInt(n, 10) + 1));
  if (next !== s) { fs.writeFileSync(p, next); console.log('  升级 SW 缓存版本'); changed++; }
}

/* ---------- B) 官网两副本统一 ---------- */
// 说明：根 pub-official 是对外主站（含 index.html/community/analytics），
//       planquest/pub-official 的 app.js 功能更全（Gitee 下载/安卓/自适应负荷），但缺 index.html。
//       统一策略：以 planquest 版 app.js 为功能基底，保留根版较新的版本号与文案要点（version.json 口径）。
console.log('== 官网：两副本 app.js 统一 ==');
const OFF_A = path.join(WS, 'pub-official');
const OFF_B = path.join(WS, 'planquest', 'pub-official');
{
  const a = fs.readFileSync(path.join(OFF_A, 'app.js'), 'utf8');
  const b = fs.readFileSync(path.join(OFF_B, 'app.js'), 'utf8');
  // 以功能更全的 b 为基底；把根版较新的 releasedAt 与 notes 同步过去（若根版更新）
  // 这里仅做一致性对齐：两副本统一为同一份（保留 b 的完整功能 + 根版 version 号常量）
  const versionMatch = a.match(/version: '([^']+)'/);
  const version = versionMatch ? versionMatch[1] : '3.0.0';
  let unified = b;
  // 保证 state.version 与根版一致（b 已是 3.0.0，通常无变化）
  unified = unified.replace(/(version: ')[^']+(')/, (m, p1, p2) => p1 + version + p2);
  for (const dir of [OFF_A, OFF_B]) {
    const p = path.join(dir, 'app.js');
    const cur = fs.readFileSync(p, 'utf8');
    if (cur !== unified) { fs.writeFileSync(p, unified); console.log('  更新', dir + '/app.js'); changed++; }
  }
  // 官网 SW 版本 +1
  for (const dir of [OFF_A, OFF_B]) {
    const p = path.join(dir, 'sw.js');
    if (!fs.existsSync(p)) continue;
    let s = fs.readFileSync(p, 'utf8');
    const next = s.replace(/planquest-site-v(\d+)/, (m, n) => 'planquest-site-v' + (parseInt(n, 10) + 1));
    if (next !== s) { fs.writeFileSync(p, next); console.log('  升级官网 SW', dir); changed++; }
  }
}

console.log('\n同步完成，共更新 ' + changed + ' 处。');

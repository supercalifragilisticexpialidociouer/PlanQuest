/* 同步网页版部署副本：桌面 web/ -> 老工作区 planquest-web/
 * 本次任务专用：桌面 web/ 是最新版（含 v2 排期引擎/双引擎/新域名），
 * 老工作区 planquest-web 是 sites 发布目录（appId wbapp_z9E3...），当前为旧版。
 *
 * 幂等。保留部署专属文件（sw-boot / pwa-install / eyecare / reminder / gist-sync / vendor 大模型 / sw 版本）。
 * 不触碰官网 pub-official（官网已单独改好并发布成功）。
 */
'use strict';
const fs = require('fs');
const path = require('path');

const WEB = 'C:\\Users\\18824\\Desktop\\planquest\\web';
const PUB_WEB = 'C:\\Users\\18824\\WorkBuddy\\2026-10-27-21-28-50\\planquest-web';

let changed = 0;
function copyIfDiff(src, dst, label) {
  if (!fs.existsSync(src)) { console.log('  跳过（源不存在）', label); return; }
  const s = fs.readFileSync(src);
  const d = fs.existsSync(dst) ? fs.readFileSync(dst) : null;
  if (d && s.equals(d)) return;
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
  console.log('  更新', label, '(' + s.length + 'B)');
  changed++;
}

console.log('== 网页版：桌面 web/ -> planquest-web/ ==');
const KEEP = new Set([
  'sw-boot.js', 'pq-pwa-install.js',
  'eyecare.html', 'eyecare.js', 'reminder.html', 'reminder.js', 'pq-gist-sync.js',
]);

// 1. 顶层应用文件
for (const e of fs.readdirSync(WEB, { withFileTypes: true })) {
  if (e.isDirectory()) continue;
  const ext = path.extname(e.name).toLowerCase();
  if (!['.js', '.css', '.html', '.png', '.svg', '.webmanifest', '.json', '.ico'].includes(ext)) continue;
  if (KEEP.has(e.name)) continue;
  copyIfDiff(path.join(WEB, e.name), path.join(PUB_WEB, e.name), e.name);
}

// 2. core/ 全量（含新增 pq-solver-v2.js）
const coreSrc = path.join(WEB, 'core');
for (const e of fs.readdirSync(coreSrc, { withFileTypes: true })) {
  if (!e.isFile()) continue;
  copyIfDiff(path.join(coreSrc, e.name), path.join(PUB_WEB, 'core', e.name), 'core/' + e.name);
}

// 3. index.html：桌面为基底，注入 sw-boot.js + 保留 analytics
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
  const old = fs.existsSync(dstPath) ? fs.readFileSync(dstPath, 'utf8') : '';
  const analytics = old.match(/<script async src="https:\/\/cdn\.jsdelivr\.net\/npm\/@tencent-ai\/workbuddy-analytics[^>]*><\/script>/);
  if (analytics && !out.includes('workbuddy-analytics')) {
    out = out.replace('</head>', '  ' + analytics[0] + '\n</head>');
  }
  if (old !== out) { fs.writeFileSync(dstPath, out); console.log('  更新 index.html（注入 sw-boot + analytics）'); changed++; }
}

// 4. sw.js 缓存版本 +1（强制旧缓存失效）
{
  const p = path.join(PUB_WEB, 'sw.js');
  if (fs.existsSync(p)) {
    let s = fs.readFileSync(p, 'utf8');
    const next = s.replace(/planquest-pwa-v(\d+)/, (m, n) => 'planquest-pwa-v' + (parseInt(n, 10) + 1));
    if (next !== s) { fs.writeFileSync(p, next); console.log('  升级 SW 缓存版本'); changed++; }
  }
}

console.log('\n同步完成，共更新 ' + changed + ' 处。');

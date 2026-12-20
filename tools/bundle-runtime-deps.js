/* 把 vault / Passkey / WebAuthn 运行所需的最小依赖裁剪进 src/node_modules。
 *
 * 绿色包与主安装包只带 resources/app/src，没有根 node_modules；
 * 这几个模块又必须能被 Electron 直接 require，所以随源码一起发。
 * 只复制闭包内真正用到的包（约十几 MB），不要把 500MB 的整个 node_modules 塞进包里。
 *
 * 用法：node tools/bundle-runtime-deps.js
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'src');
const OUT = path.join(SRC, 'node_modules');
const ROOTS = [
  '@noble/hashes',
  '@clerk/electron-passkeys',
  '@clerk/electron-passkeys-win32-x64-msvc',
  '@simplewebauthn/server',
];

const seen = new Set();
const missing = [];

function pkgDir(name) {
  /* 有些包用 exports 锁住 package.json 子路径（@noble/hashes、@simplewebauthn/server），
   * require.resolve 会失败；直接按 node_modules/<name> 找目录。 */
  const d = path.join(ROOT, 'node_modules', ...name.split('/'));
  return fs.existsSync(path.join(d, 'package.json')) ? d : null;
}

function add(name) {
  if (!name || seen.has(name)) return;
  const dir = pkgDir(name);
  if (!dir) { missing.push(name); return; }
  seen.add(name);
  const pj = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
  const deps = Object.assign({}, pj.dependencies || {}, pj.optionalDependencies || {});
  for (const d of Object.keys(deps)) {
    /* 只收当前平台能用的可选包，别把 macOS 的 .node 一起拖进来 */
    if (pj.optionalDependencies && d in pj.optionalDependencies && !pkgDir(d)) continue;
    add(d);
  }
}

for (const r of ROOTS) add(r);

fs.mkdirSync(OUT, { recursive: true });
let bytes = 0;
for (const name of seen) {
  const src = pkgDir(name);
  const dst = path.join(OUT, ...name.split('/'));
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.cpSync(src, dst, { recursive: true, force: true });
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).reduce((n, e) => {
    const f = path.join(d, e.name);
    return n + (e.isDirectory() ? walk(f) : fs.statSync(f).size);
  }, 0);
  bytes += walk(dst);
}

console.log('runtime deps bundled: ' + seen.size + ' packages, ' + (bytes / 1024 / 1024).toFixed(1) + ' MB');
console.log('  ' + Array.from(seen).sort().join('\n  '));
if (missing.length) console.log('missing (ignored): ' + missing.join(', '));

/* 同步「链接版本化」到四端源码与桌面/E盘镜像，并给各端 app.js 的计划附件补 v:2。幂等。 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const WEB = path.join(ROOT, 'web');

const FILES = ['pq-textlink.js', 'legion-chat.js'];

const TARGETS = [
  path.join(ROOT, 'web'),
  path.join(ROOT, 'tauri-app/frontend'),
  path.join(ROOT, 'src/renderer'),
  path.join(ROOT, 'android-app/www'),
  'C:/Users/18824/Desktop/planquest/web',
  'C:/Users/18824/Desktop/planquest/src/renderer',
  'C:/Users/18824/Desktop/planquest/dist/PlanQuest-win64/resources/app/src/renderer',
  'C:/Users/18824/Desktop/planquest/android-app/www',
  'E:/planquest/web',
  'E:/planquest/src/renderer',
  'E:/planquest/tauri-app/frontend',
  'E:/planquest/android-app/www',
  'E:/planquest/dist/PlanQuest-win64/resources/app/src/renderer',
];

function patchApp(file) {
  if (!fs.existsSync(file)) return 'MISS';
  const raw = fs.readFileSync(file, 'utf8');
  const crlf = raw.indexOf('\r\n') >= 0;
  let s = raw.replace(/\r\n/g, '\n');
  let n = 0;
  const a1 = `      kind: 'plan',\n      name: f.name,`;
  const b1 = `      kind: 'plan',\n      v: 2,\n      name: f.name,`;
  if (s.indexOf(a1) >= 0) { s = s.replace(a1, b1); n++; }
  const a2 = `{ link: { kind: 'plan', name: f.name,`;
  const b2 = `{ link: { kind: 'plan', v: 2, name: f.name,`;
  if (s.indexOf(a2) >= 0) { s = s.replace(a2, b2); n++; }
  const out = crlf ? s.replace(/\n/g, '\r\n') : s;
  if (out !== raw) fs.writeFileSync(file, out, 'utf8');
  return 'app:' + n;
}

for (const dir of TARGETS) {
  if (!fs.existsSync(dir)) { console.log('SKIP', dir); continue; }
  const res = [];
  for (const name of FILES) {
    fs.copyFileSync(path.join(WEB, name), path.join(dir, name));
    res.push(name + ':OK');
  }
  res.push(patchApp(path.join(dir, 'app.js')));
  console.log(dir.padEnd(76), res.join(' '));
}
console.log('done');

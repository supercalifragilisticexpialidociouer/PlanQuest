/*
 * patch-card-editor-fields.js —— 把 web 端改好的 openCardEditor（头像/昵称/ID/生日/性别/省市）
 * 同步到其他三端 app.js（这些端有历史差异，不能整文件覆盖）。
 * 用「/* 修改名片和 ID」注释到「/* 退出前置」注释之间的区间替换，幂等。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = __dirname + '/..';
const TARGETS = ['tauri-app/frontend', 'src/renderer', 'android-app/www'];

const SRC = fs.readFileSync(path.join(ROOT, 'web', 'app.js'), 'utf8');
const START = '/* 修改名片和 ID：';
const END = '/* 退出前置：';

function slice(s) {
  const i = s.indexOf(START);
  const j = s.indexOf(END, i + 1);
  if (i < 0 || j < 0) return null;
  return { i: i, j: j, text: s.slice(i, j) };
}

const srcSlice = slice(SRC);
if (!srcSlice) { console.error('SRC slice fail'); process.exit(1); }
const newFn = srcSlice.text;
if (newFn.indexOf('pq-ce-gender') < 0) { console.error('new fn missing gender — abort'); process.exit(1); }

TARGETS.forEach(function (d) {
  const f = path.join(ROOT, d, 'app.js');
  if (!fs.existsSync(f)) { console.log(d, 'MISS'); return; }
  let s = fs.readFileSync(f, 'utf8');
  const sl = slice(s);
  if (!sl) { console.log(d, 'SLICE-FAIL'); return; }
  if (sl.text.indexOf('pq-ce-gender') >= 0) { console.log(d, 'SKIP (already new)'); return; }
  const out = s.slice(0, sl.i) + newFn + s.slice(sl.j);
  fs.writeFileSync(f, out, 'utf8');
  console.log(d, 'PATCHED', sl.text.length + '->' + newFn.length);
});

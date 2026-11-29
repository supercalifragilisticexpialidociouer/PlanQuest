#!/usr/bin/env node
/* 生成 pq-3d-inline.js：把软件正在用的 Three.js + 3D 建模源码内联成字符串。
 * 互动快照导出时把它塞进 .html，双击离线打开也能看到和软件里同一只 3D 阿刺。
 * 用法：node tools/build-pq-3d-inline.js
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const three = read('src/renderer/vendor/three.min.js');
const buddy3d = read('src/renderer/buddy3d.js');
const skinsApi = require(path.join(root, 'src/renderer/aci-skin.js'));
const skins = {};
(skinsApi.SKINS || []).forEach(function (s) {
  skins[s.id] = { look: s.look, theme: s.theme, kind: s.kind };
});
const out = ('/* 自动生成：node tools/build-pq-3d-inline.js —— 3D 快照内联源码，勿手改 */\n'
  + 'window.PQ3DInline = ' + JSON.stringify({ three: three, buddy3d: buddy3d, skins: skins }) + ';\n');
fs.writeFileSync(path.join(root, 'src/renderer/pq-3d-inline.js'), out);
console.log('pq-3d-inline.js: %d bytes (three %d + buddy3d %d)', out.length, three.length, buddy3d.length);

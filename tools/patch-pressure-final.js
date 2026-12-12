/*
 * patch-pressure-final.js —— 压力表最终定稿收敛（幂等）
 *  用户定稿：压力表只在任务详情页显示；不在主界面常驻、不在首页挂仪表盘。
 *  → 删除位置三「每分钟预警灯」setInterval（走 api.pressureMaybePrompt + PQAlly.card）。
 *  → 位置二（任务详情页 plan-pressure）保留不动：不显示百分比、一句话+动作、
 *    就地「不想看这个」可关、濒危只一句。
 * 打四端 app.js。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = __dirname + '/..';
const DIRS = ['web', 'tauri-app/frontend', 'src/renderer', 'android-app/www'];

/* 要删除的整段（含前后注释）。用起止标记裁剪，避免精确匹配换行差异。 */
const START = `  /* v5.7 压力表（位置三）：只在特定时刻弹一次预警灯，按天去重，可就地关 */`;
const END_MARK = `  }, 90 * 1000);`;

function strip(s) {
  const i = s.indexOf(START);
  if (i < 0) return { s: s, hit: false };
  const j = s.indexOf(END_MARK, i);
  if (j < 0) return { s: s, hit: false };
  const end = j + END_MARK.length;
  return { s: s.slice(0, i) + s.slice(end), hit: true };
}

DIRS.forEach(function (d) {
  const f = path.join(ROOT, d, 'app.js');
  if (!fs.existsSync(f)) { console.log(d, 'MISS'); return; }
  let s = fs.readFileSync(f, 'utf8');
  const r = strip(s);
  if (r.hit) {
    fs.writeFileSync(f, r.s, 'utf8');
    console.log(d, 'REMOVED alert interval');
  } else {
    console.log(d, 'SKIP (already removed or anchor missing)', s.includes('pressureMaybePrompt') ? 'still-has-call' : 'clean');
  }
});

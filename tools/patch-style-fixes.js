/*
 * patch-style-fixes.js —— 把本轮四处样式修复打到三端 styles.css（web 已改）。
 * 四端 styles.css 本就有差异，用锚点替换；若锚点不存在则追加到末尾。幂等。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = __dirname + '/..';
const TARGETS = ['tauri-app/frontend', 'src/renderer', 'android-app/www'];

const RULES = [
  {
    name: 'pc-chip-time',
    anchor: '.pc-chip.time { font-variant-numeric: tabular-nums; }',
    replacement: '.pc-chip.time { font-variant-numeric: tabular-nums; white-space: nowrap; max-width: 100%; overflow: hidden; text-overflow: ellipsis; }\n.pc-chip.time svg { width: 11px; height: 11px; flex: none; vertical-align: -1px; }',
    detect: '.pc-chip.time { font-variant-numeric: tabular-nums; white-space: nowrap;',
  },
  {
    name: 'bar-light',
    anchor: '.bar { height: 6px; background: #eef0f3; }\n.bar-fill { background: var(--accent); }',
    replacement: '.bar { height: 6px; background: var(--panel-hover); box-shadow: inset 0 0 0 1px var(--border); }\n.bar-fill { background: var(--accent); }',
    detect: '.bar { height: 6px; background: var(--panel-hover); box-shadow:',
  },
  {
    name: 'card-edit-fields',
    anchor: '.pq-card-edit-fields label .input,.pq-card-edit-bio .input{flex:1;min-width:0}',
    replacement: '.pq-card-edit-fields label .input,.pq-card-edit-bio .input{flex:1;min-width:0}\n.pq-card-edit-fields label{min-height:34px}\n.pq-card-edit-fields select.input,.pq-card-edit-fields input[type=date].input{min-height:34px;color:var(--text)}\n.pq-ce-upload-lb{display:inline-flex;align-items:center;justify-content:center;position:absolute;right:4px;bottom:4px;padding:2px 6px;border-radius:6px;background:rgba(0,0,0,.55);color:#fff;font-size:10px;font-weight:600;cursor:pointer;line-height:1.2}\n.pq-card-edit-avatar{position:relative}',
    detect: '.pq-ce-upload-lb',
  },
  {
    name: 'daily-merged',
    anchor: '.st-md-daily-ctrl .input{flex:1;min-width:0}',
    replacement: '.st-md-daily-ctrl .input{flex:1;min-width:0}\n/* 每日任务并入阶段列表：去掉独立卡片边框，用一条细分隔线与上方任务区分 */\n.st-md-list .st-md-daily.merged,.st-md-list .st-md-daily-merged{margin-top:2px;padding:8px 0 0;border:0;border-top:1px dashed var(--border);border-radius:0;background:transparent}\n.st-md-list .st-md-daily-merged .st-md-day-h{color:var(--text-3);font-size:11px}\n.st-md-list .st-md-daily-merged .st-md-daily-list{margin-top:4px}',
    detect: '.st-md-list .st-md-daily-merged',
  },
];

TARGETS.forEach(function (d) {
  const f = path.join(ROOT, d, 'styles.css');
  if (!fs.existsSync(f)) { console.log(d, 'MISS'); return; }
  let s = fs.readFileSync(f, 'utf8');
  const notes = [];
  RULES.forEach(function (r) {
    if (s.indexOf(r.detect) >= 0) { notes.push(r.name + ':skip'); return; }
    if (s.indexOf(r.anchor) >= 0) { s = s.replace(r.anchor, r.replacement); notes.push(r.name + ':replaced'); }
    else { s = s + '\n' + r.replacement + '\n'; notes.push(r.name + ':appended'); }
  });
  fs.writeFileSync(f, s, 'utf8');
  console.log(d, notes.join(' '));
});

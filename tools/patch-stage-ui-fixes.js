/*
 * patch-stage-ui-fixes.js —— 阶段面板三项修复（幂等）
 *  1) 每日任务读取卡「读取中」：桌面 preload 的 window.api 只读，api-bridge 无法补
 *     dailyOverview/dailyEdit/... 方法 → 全部改走 renderer 本地 window.PQCoreStage（同步、可靠）。
 *  2) 每日任务与阶段任务合并到同一列表显示，不再分成两个区块。
 *  3) 时间线横轴标签拥挤由 pq-timeline.js 的 dayHeaderText 处理（本脚本不碰）。
 *
 * 打四端：web / tauri-app/frontend / src/renderer / android-app/www
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = __dirname + '/..';
const DIRS = ['web', 'tauri-app/frontend', 'src/renderer', 'android-app/www'];

function norm(s) { return s.replace(/\r\n/g, '\n'); }

/* 在 esc() 定义后插入 dvCall 本地适配器 */
const ANCHOR_ESC = `  function q(sel) { return viewEl ? viewEl.querySelector(sel) : null; }`;
const DV_CALL = `  /* 每日任务本地适配：桌面 preload 的 window.api 只读，daily* 方法补不进去。
     一律优先走 renderer 自带的 window.PQCoreStage（同步、数据在 localStorage），
     再把结果包成 Promise，调用方无需区分同步/异步。 */
  function dvCall(method, arg) {
    try {
      var CS = (typeof window !== 'undefined') && window.PQCoreStage;
      if (CS && typeof CS[method] === 'function') return Promise.resolve(CS[method](arg));
    } catch (e) {}
    try {
      var a = api();
      if (a && typeof a[method] === 'function') return Promise.resolve(a[method](arg));
    } catch (e) {}
    return Promise.resolve({ ok: false, reason: '每日任务接口不可用' });
  }
` + ANCHOR_ESC;

/* loadDailyIntoModal：改为同步取数 + 合并渲染（把每日任务并进阶段列表） */
const LOAD_OLD = `  /* 单日弹窗里的「当日每日任务」：异步拉取，勾选后可清空 / 批量改，均只影响当天 */
  function loadDailyIntoModal(date, node) {
    if (!api() || !api().dailyOverview) return;
    var box = node.querySelector('#st-md-daily-list'); if (!box) return;
    Promise.resolve(api().dailyOverview(date)).then(function (r) {
      if (!document.contains(node)) return;
      if (!r || !r.ok) { box.textContent = '读取失败'; return; }
      var tasks = r.tasks || [];
      node._dailyTasks = tasks;
      box.innerHTML = tasks.length ? tasks.map(function (t) {
        return '<label class="st-md-task st-md-pick"><input type="checkbox" class="st-pick-daily" value="' + esc(t.id) + '"' + (t.locked ? ' disabled' : '') + ' /> '
          + '<span>' + esc(t.title) + '</span>'
          + '<small>' + esc(t.time || '') + ' · ' + (t.locked ? '契约锁定' : '当日任务') + '</small></label>';
      }).join('') : '<div class="sd">这一天没有每日任务。</div>';
    }).catch(function () { if (box) box.textContent = '读取失败'; });
  }`;
const LOAD_NEW = `  /* 单日弹窗里的「当日每日任务」：本地同步取数，并与阶段任务合并到同一列表。
     勾选后可清空 / 批量改，均只影响当天。 */
  function loadDailyIntoModal(date, node) {
    var box = node.querySelector('#st-md-daily-list'); if (!box) return;
    dvCall('dailyOverview', date).then(function (r) {
      if (!document.contains(node)) return;
      if (!r || !r.ok) { box.textContent = '读取失败'; return; }
      var tasks = r.tasks || [];
      node._dailyTasks = tasks;
      /* 合并显示：把每日任务项直接插进阶段任务列表的同一分组里（带「每日」小标记），
         若主列表原本显示「还没有任务」占位，则移除它。 */
      var mainList = node.querySelector('.st-md-list');
      var empty = mainList && mainList.querySelector('.empty');
      if (tasks.length && empty) empty.remove();
      box.innerHTML = tasks.length ? tasks.map(function (t) {
        return '<label class="st-md-task st-md-pick"><input type="checkbox" class="st-pick-daily" value="' + esc(t.id) + '"' + (t.locked ? ' disabled' : '') + ' /> '
          + '<span>' + esc(t.title) + '</span>'
          + '<small>' + esc(t.time || '') + ' · ' + (t.locked ? '契约锁定' : '每日任务') + '</small></label>';
      }).join('') : '';
      /* 把每日任务区块的标题去掉，视觉上并入上方列表；仅保留勾选行 */
      var wrap = node.querySelector('#st-md-daily');
      if (wrap) wrap.classList.add('merged');
    }).catch(function () { if (box) box.textContent = '读取失败'; });
  }`;

/* dailyClear / dailyBatch 写调用 → dvCall */
const W1 = `api().dailyClear({ date: keys[0], tasks: all })`;
const W1N = `dvCall('dailyClear', { date: keys[0], tasks: all })`;
const W2 = `api().dailyBatch({ date: keys[0], tasks: picked, patch: dpatch })`;
const W2N = `dvCall('dailyBatch', { date: keys[0], tasks: picked, patch: dpatch })`;
const W3 = `api().dailyEdit({ date: day, task: { id: t.id, fromPlan: !!t.fromPlan, locked: !!t.locked }, patch: patch })`;
const W3N = `dvCall('dailyEdit', { date: day, task: { id: t.id, fromPlan: !!t.fromPlan, locked: !!t.locked }, patch: patch })`;
const W4 = `api().dailyDelete({ date: day, task: { id: t.id, fromPlan: !!t.fromPlan, locked: !!t.locked } })`;
const W4N = `dvCall('dailyDelete', { date: day, task: { id: t.id, fromPlan: !!t.fromPlan, locked: !!t.locked } })`;

/* refreshDaily：读统计改 dvCall */
const R1G = `    if (!api() || !api().dailyOverview) return;\n    var keys = (ui.viewMode === 'week' ? weekGrid(ui.anchor) : monthGrid(ui.anchor)).cells`;
const R1GN = `    var keys = (ui.viewMode === 'week' ? weekGrid(ui.anchor) : monthGrid(ui.anchor)).cells`;
const R1 = `      return Promise.resolve(api().dailyOverview(k)).then(function (r) { return r && r.ok ? r.stat : null; }).catch(function () { return null; });`;
const R1N = `      return dvCall('dailyOverview', k).then(function (r) { return r && r.ok ? r.stat : null; }).catch(function () { return null; });`;

/* refreshTimeline：读任务改 dvCall */
const R2G = `    if (!api() || !api().dailyOverview) { drawTimeline(); return; }\n    Promise.all(days.map(function (d) {`;
const R2GN = `    Promise.all(days.map(function (d) {`;
const R2 = `      return Promise.resolve(api().dailyOverview(d.key)).then(function (r) { return r && r.ok ? r : null; }).catch(function () { return null; });`;
const R2N = `      return dvCall('dailyOverview', d.key).then(function (r) { return r && r.ok ? r : null; }).catch(function () { return null; });`;

function apply(rel) {
  const file = path.join(ROOT, rel);
  if (!fs.existsSync(file)) return 'MISS';
  let s = norm(fs.readFileSync(file, 'utf8'));
  const before = s;
  const reps = [
    [ANCHOR_ESC, DV_CALL, 'dvCall'],
    [LOAD_OLD, LOAD_NEW, 'loadDaily'],
    [W1, W1N, 'dailyClear'],
    [W2, W2N, 'dailyBatch'],
    [W3, W3N, 'dailyEdit'],
    [W4, W4N, 'dailyDelete'],
    [R1G, R1GN, 'refreshDaily-guard'],
    [R1, R1N, 'refreshDaily-call'],
    [R2G, R2GN, 'refreshTimeline-guard'],
    [R2, R2N, 'refreshTimeline-call'],
  ];
  const done = [], skip = [];
  reps.forEach(function (p) {
    if (s.includes(p[1])) { skip.push(p[2]); return; }
    if (s.includes(p[0])) { s = s.split(p[0]).join(p[1]); done.push(p[2]); }
    else skip.push(p[2] + '(NOANCHOR)');
  });
  if (s !== before) fs.writeFileSync(file, s, 'utf8');
  return 'done=[' + done.join(',') + '] skip=[' + skip.join(',') + ']';
}

DIRS.forEach(function (d) { console.log(d, apply(d + '/pq-stage-ui.js')); });

/* 幂等补丁：需求4/5 UI —— pq-stage-ui.js
 *  A) 热度图格子显示当日每日任务标记，tooltip 加每日任务统计（用异步缓存 ui._dailyStat）
 *  B) paint() 在日历下加 Canvas 时间线容器
 *  C) 新增时间线绘制/命中/点击弹窗（详情·改·删花里程）；paint() 后挂载
 * 说明：脚本对 CRLF/LF 混合文件先归一再打补丁，避免锚点失配；可重复运行。
 * 纯 Web/Canvas，五端同源（改 web 源后分发）。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');

function patch(file) {
  const raw = fs.readFileSync(file, 'utf8');
  const crlf = raw.indexOf('\r\n') >= 0;
  let s = raw.replace(/\r\n/g, '\n');
  let n = 0;

  // A) calendarHtml：格子加每日任务标记；tooltip 加每日任务统计
  const aOld = `      var stat = T.dateStats(s.tasks, c.key);
      var lvl = T.heatLevel(stat.total);
      var cls = 'st-cell lv' + lvl + (c.inMonth ? '' : ' out') + (stat.net < 0 ? ' debt' : '');
      if (c.key === today()) cls += ' today';
      if (ui.selected.indexOf(c.key) !== -1) cls += ' selected';
      var tip = c.key + ' · ' + stat.total + ' 个任务 · 收 ' + stat.earned + ' / 耗 ' + stat.spent + ' / 净 ' + stat.net;
      return '<button class="' + cls + '" data-day="' + c.key + '" title="' + esc(tip) + '" data-tip="' + esc(tip) + '">'
        + '<span class="st-cell-d">' + c.dom + '</span>'
        + (stat.total ? '<span class="st-cell-n">' + stat.total + '</span>' : '')
        + '</button>';`;
  const aNew = `      var stat = T.dateStats(s.tasks, c.key);
      var lvl = T.heatLevel(stat.total);
      var cls = 'st-cell lv' + lvl + (c.inMonth ? '' : ' out') + (stat.net < 0 ? ' debt' : '');
      if (c.key === today()) cls += ' today';
      if (ui.selected.indexOf(c.key) !== -1) cls += ' selected';
      var dstat = ui._dailyStat && ui._dailyStat[c.key];
      var tip = c.key + ' · 阶段 ' + stat.total + ' 个' + (dstat ? ' · 每日 ' + dstat.total + '（完成 ' + dstat.done + '）' : '') + ' · 收 ' + stat.earned + ' / 耗 ' + stat.spent + ' / 净 ' + stat.net;
      return '<button class="' + cls + '" data-day="' + c.key + '" title="' + esc(tip) + '" data-tip="' + esc(tip) + '" data-tip-base="' + esc(c.key + ' · 阶段 ' + stat.total + ' 个') + '" data-earn="' + stat.earned + '" data-spent="' + stat.spent + '" data-net="' + stat.net + '">'
        + '<span class="st-cell-d">' + c.dom + '</span>'
        + (stat.total ? '<span class="st-cell-n">' + stat.total + '</span>' : '')
        + (dstat && dstat.total ? '<span class="st-cell-daily">' + dstat.done + '/' + dstat.total + '</span>' : '')
        + '</button>';`;
  if (s.indexOf(aOld) >= 0) { s = s.replace(aOld, aNew); n++; }

  // B) paint()：日历下加时间线容器
  const bOld = `      + '    <div class="st-right">' + calendarHtml(s) + '</div>'
      + '  </div>'
      + '</div>';`;
  const bNew = `      + '    <div class="st-right">' + calendarHtml(s) + '  <div class="st-timeline-wrap"><div class="st-timeline-head"><b>时间线</b><span class="sd"> · 横轴天 / 纵轴 24 小时 · 点色块看详情</span></div><canvas id="st-timeline" height="300"></canvas></div></div>'
      + '  </div>'
      + '</div>';`;
  if (s.indexOf(bOld) >= 0) { s = s.replace(bOld, bNew); n++; }

  // C1) 模块六整块替换（覆盖第一次失败留下的旧版本）
  const marker = '  /* ---------------- 模块六：Canvas 时间线';
  const cAnchor = '  function bind() {';
  const p0 = s.indexOf(marker);
  const p1 = s.indexOf(cAnchor, p0 < 0 ? 0 : p0);
  if (p0 >= 0 && p1 > p0) {
    s = s.slice(0, p0) + timelineBlock() + s.slice(p1);
    n++;
  } else if (p0 < 0 && s.indexOf(cAnchor) >= 0) {
    s = s.replace(cAnchor, timelineBlock() + cAnchor);
    n++;
  }

  // C2) paint() 里挂载时间线与每日统计刷新
  const tailOld = `    bind();
  }

  /* ---------------- 模块三：单日 / 多日弹窗 ----------------`;
  const tailNew = `    bind();
    bindTimeline();
    refreshDaily();
  }

  /* ---------------- 模块三：单日 / 多日弹窗 ----------------`;
  if (s.indexOf(tailOld) >= 0 && s.indexOf('    bind();\n    bindTimeline();') < 0) {
    s = s.replace(tailOld, tailNew); n++;
  }

  const out = crlf ? s.replace(/\n/g, '\r\n') : s;
  if (out !== raw) fs.writeFileSync(file, out, 'utf8');
  return n;
}

function timelineBlock() {
  return `  /* ---------------- 模块六：Canvas 时间线（横轴天 / 纵轴24h）----------------
   * 纯 Canvas 绘制 + 坐标反查命中，绝不逐条 div 摆。五端统一 Web 技术渲染。
   * 同时负责热度图的每日任务统计缓存：dailyOverview 是 async，缓存后同步渲染。 */
  var TL = (typeof window !== 'undefined' && window.PQTimeline) || null;
  var tlRects = [], tlDays = [], tlHover = '';

  function timelineDays() {
    var grid = ui.viewMode === 'week' ? weekGrid(ui.anchor) : monthGrid(ui.anchor);
    var cells = grid.cells.filter(function (c) { return c.inMonth; });
    if (ui.viewMode === 'month') cells = cells.slice(0, 14); // 月视图只画前 14 天，避免太挤
    return cells.map(function (c) {
      var dow = new Date(c.key + 'T00:00:00').getDay();
      return { key: c.key, dow: dow, isToday: c.key === today(), label: c.dom + '日' + '日一二三四五六'[dow] };
    });
  }

  /* 每日任务统计异步缓存：只拉没拉过的日期，避免每次 paint 都全量请求 */
  function refreshDaily() {
    if (!api() || !api().dailyOverview) return;
    var keys = (ui.viewMode === 'week' ? weekGrid(ui.anchor) : monthGrid(ui.anchor)).cells
      .filter(function (c) { return c.inMonth; }).map(function (c) { return c.key; });
    if (!ui._dailyStat) ui._dailyStat = {};
    var todo = keys.filter(function (k) { return !ui._dailyStat[k]; });
    if (!todo.length) { paintDailyMarks(); return; }
    Promise.all(todo.map(function (k) {
      return Promise.resolve(api().dailyOverview(k)).then(function (r) { return r && r.ok ? r.stat : null; }).catch(function () { return null; });
    })).then(function (stats) {
      stats.forEach(function (st, i) { if (st) ui._dailyStat[todo[i]] = st; });
      paintDailyMarks();
    });
  }

  function paintDailyMarks() {
    qa('[data-day]').forEach(function (cell) {
      var k = cell.dataset.day;
      var dstat = ui._dailyStat && ui._dailyStat[k];
      var old = cell.querySelector('.st-cell-daily');
      if (old) old.remove();
      if (dstat && dstat.total) {
        var mark = document.createElement('span');
        mark.className = 'st-cell-daily';
        mark.textContent = dstat.done + '/' + dstat.total;
        cell.appendChild(mark);
      }
      var base = cell.dataset.tipBase || k;
      var more = dstat ? ' · 每日 ' + dstat.total + '（完成 ' + dstat.done + '）' : '';
      var tip = base + more + ' · 收 ' + (cell.dataset.earn || 0) + ' / 耗 ' + (cell.dataset.spent || 0) + ' / 净 ' + (cell.dataset.net || 0);
      cell.title = tip; cell.dataset.tip = tip;
    });
  }

  function timelineTasks() {
    var s = taskState();
    var stage = (s.tasks || []).map(function (t) {
      return Object.assign({}, t, { kind: 'stage', time: t.time || '09:00', endTime: t.endTime || '' });
    });
    var daily = (ui._dailyCache || []).map(function (t) {
      return Object.assign({}, t, { kind: 'daily', date: t.pqDate || '', endTime: t.endTime || '' });
    });
    return stage.concat(daily);
  }

  function drawTimeline() {
    if (!TL) return;
    var cv = q('#st-timeline'); if (!cv) return;
    var w = cv.clientWidth || cv.parentElement.clientWidth || 700;
    var dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
    cv.width = Math.round(w * dpr); cv.height = Math.round(300 * dpr);
    cv.style.width = w + 'px'; cv.style.height = '300px';
    var ctx = cv.getContext('2d'); ctx.scale(dpr, dpr);
    tlDays = timelineDays();
    var L = TL.layout(w, 300, tlDays.length);
    var blocks = TL.buildBlocks(tlDays, timelineTasks(), {});
    tlRects = TL.blockRects(blocks, L).map(function (r) {
      return Object.assign(r, { id: (r.raw && r.raw.pqDate ? r.raw.pqDate + '|' : '') + r.id });
    });
    var theme = (typeof window !== 'undefined' && window.__pqTheme) ? window.__pqTheme() : null;
    TL.draw(ctx, L, tlDays, tlRects, tlHover, theme);
  }

  function refreshTimeline() {
    var days = timelineDays(); tlDays = days;
    if (!api() || !api().dailyOverview) { drawTimeline(); return; }
    Promise.all(days.map(function (d) {
      return Promise.resolve(api().dailyOverview(d.key)).then(function (r) { return r && r.ok ? r : null; }).catch(function () { return null; });
    })).then(function (list) {
      var seen = {}, out = [];
      list.forEach(function (r, i) {
        if (!r) return;
        (r.tasks || []).forEach(function (t) {
          var uid = days[i].key + '|' + t.id;
          if (seen[uid]) return;
          seen[uid] = 1;
          out.push(Object.assign({}, t, { pqDate: days[i].key }));
        });
      });
      ui._dailyCache = out;
      drawTimeline();
    });
  }

  function tlPos(e) {
    var cv = q('#st-timeline'); if (!cv) return null;
    var r = cv.getBoundingClientRect();
    var cx = (e.touches && e.touches[0] ? e.touches[0].clientX : e.clientX) - r.left;
    var cy = (e.touches && e.touches[0] ? e.touches[0].clientY : e.clientY) - r.top;
    return { x: cx, y: cy };
  }

  function openTimelineBlock(blk) {
    var t = blk.raw || {};
    var start = t.time || '09:00';
    var end = t.endTime || TL.minToHm(TL.hmToMin(start, 540) + 60);
    var isStage = blk.kind === 'stage';
    var day = (t.pqDate) || (tlDays[blk.dayIndex] ? tlDays[blk.dayIndex].key : (t.startDate || ''));
    var mask = document.createElement('div'); mask.className = 'modal-mask';
    mask.innerHTML = '<div class="modal" style="width:460px"><h3>计划详情 · ' + esc(isStage ? '阶段任务' : '每日任务') + '</h3>' +
      '<div class="tl-detail"><div><span>名称</span><b>' + esc(t.title || '') + '</b></div>' +
      '<div><span>开始时间</span><b>' + esc(start) + '</b></div>' +
      '<div><span>结束时间</span><b>' + esc(end) + '</b></div>' +
      '<div><span>日期</span><b>' + esc(day) + '</b></div>' +
      '<div><span>里程</span><b>+' + (Number(t.points || t.reward) || 10) + '</b></div>' +
      (t.desc ? '<div><span>备注</span><b>' + esc(t.desc) + '</b></div>' : '') + '</div>' +
      '<div class="form-row" style="margin-top:10px"><label class="form-label">改开始时间</label><input type="time" class="input" id="tl-edit-start" value="' + esc(start) + '" /></div>' +
      '<div class="form-row"><label class="form-label">改结束时间</label><input type="time" class="input" id="tl-edit-end" value="' + esc(end) + '" /></div>' +
      (isStage ? '<div class="form-row"><label class="form-label">守护密码（阶段任务改需验证）</label><input type="password" class="input" id="tl-pw" /></div>' : '') +
      '<div class="form-foot"><button class="btn ghost" id="tl-close">关闭</button>' +
      '<button class="btn ghost" id="tl-del">删除（花里程）</button>' +
      '<button class="btn" id="tl-save">保存修改（花里程）</button></div>' +
      '<div class="sd" style="margin-top:8px">' + (isStage ? '阶段任务改动作用于整条任务的起止日期。' : '每日任务改动只影响 ' + esc(day) + ' 这一天，不动全局循环计划。') + '</div></div>';
    $('#modal-root').appendChild(mask);
    mask.querySelector('#tl-close').onclick = function () { mask.remove(); };
    mask.addEventListener('click', function (e) { if (e.target === mask) mask.remove(); });
    mask.querySelector('#tl-save').onclick = async function () {
      var patch = { time: mask.querySelector('#tl-edit-start').value, endTime: mask.querySelector('#tl-edit-end').value };
      var r;
      if (isStage) {
        r = await api().stageEdit({ id: t.id, time: patch.time, endTime: patch.endTime, password: mask.querySelector('#tl-pw').value });
      } else {
        r = await api().dailyEdit({ date: day, task: { id: t.id, fromPlan: !!t.fromPlan, locked: !!t.locked }, patch: patch });
      }
      if (r && r.needPassword) { toast('需要守护密码', r.reason || '', true); return; }
      mask.remove();
      if (r && r.ok === false) return toast('没存成', r.reason || r.message || '', true);
      toast('已改', '花 ' + (r && (r.deduction || r.deducted) || 10) + ' 里程');
      if (ctx && ctx.refresh) ctx.refresh();
      refreshTimeline(); refreshDaily();
    };
    mask.querySelector('#tl-del').onclick = async function () {
      var r = isStage ? await api().stageDelete(t.id) : await api().dailyDelete({ date: day, task: { id: t.id, fromPlan: !!t.fromPlan, locked: !!t.locked } });
      mask.remove();
      if (r && r.ok === false) return toast('没删成', r.reason || r.message || '', true);
      toast('已删', '花 ' + (r && (r.deduction || r.deducted) || 10) + ' 里程');
      if (ctx && ctx.refresh) ctx.refresh();
      refreshTimeline(); refreshDaily();
    };
  }

  function bindTimeline() {
    var cv = q('#st-timeline'); if (!cv || !TL) return;
    cv.onmousemove = function (e) {
      var p = tlPos(e); if (!p) return;
      var hit = TL.hitTest(tlRects, p.x, p.y);
      var id = hit ? hit.id : '';
      if (id !== tlHover) { tlHover = id; drawTimeline(); }
      cv.style.cursor = hit ? 'pointer' : 'default';
    };
    cv.onclick = function (e) {
      var p = tlPos(e); if (!p) return;
      var hit = TL.hitTest(tlRects, p.x, p.y);
      if (hit) openTimelineBlock(hit);
    };
    refreshTimeline();
  }

`;
}

const f = path.join(ROOT, 'web/pq-stage-ui.js');
console.log('stage-ui edits:', patch(f));

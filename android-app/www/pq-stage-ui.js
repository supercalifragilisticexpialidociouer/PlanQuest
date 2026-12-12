/* pq-stage-ui.js —— 阶段任务面板五模块 UI（桌面 / Web 双端同源）
 *
 * 模块一：阶段任务面板（按日期分组卡片、右键菜单、拖拽、筛选）
 * 模块二：日历热度图 + Tooltip（收支统计、负数标红、今日按钮）
 * 模块三：单日 / 多日弹窗（Shift/Ctrl 多选、二次确认扣费）
 * 模块四：编辑任务（守护密码 + 白名单新增检测）
 * 模块五：跳转导航（箭头 / 今日 / 日期选择器 / 周月视图）
 *
 * 不直接依赖 app.js 的局部变量：全部通过 mount(view, ctx) 注入，
 * ctx = { api, state, toast, confirmDialog, esc, refresh, aciSay }
 */
(function (root, factory) {
  var mod = factory();
  if (typeof module === 'object' && module.exports) module.exports = mod;
  if (root) root.PQStageUI = mod;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  'use strict';

  /* 浏览器（含 Electron renderer）一律用全局 PQStageTasks；
     只有纯 Node 无 window 时才回退 require——避免 renderer 里 nodeIntegration 下
     require 相对路径解析错误导致整个模块挂不上 window。 */
  var T = (typeof window !== 'undefined' && window.PQStageTasks)
    ? window.PQStageTasks
    : ((typeof module === 'object' && module.exports && typeof require === 'function')
      ? (function () { try { return require('../src/pq-stage-tasks.js'); } catch (_) { return {}; } })()
      : (root.PQStageTasks || {}));

  var ctx = null;
  var viewEl = null;
  var rangeListenerBound = false;
  var ui = {
    anchor: '',        // 当前日历锚点日期 YYYY-MM-DD
    viewMode: 'month', // month | week
    filter: { from: '', to: '', status: '', whitelistOnly: false },
    selected: [],      // 多选日期
    dragId: '',
    entered: false,    // 进入面板只喊一次
    lastHover: '',     // tooltip 去重
    pwFails: 0,        // 守护密码连续错误次数（超过 3 触发专门台词）
    rangeAnchor: '',   // 日历框选起点日期
    rangeHover: '',    // 日历框选当前终点日期
    dragging: false,   // 是否正在框选
    rangeDoneAt: 0,    // 框选完成时间戳：用来吞掉随后的 click
    draftRange: null,  // 弹窗「设为起始/终止时间」暂存的区间 {start,end}
  };

  function esc(s) {
    if (ctx && ctx.esc) return ctx.esc(s);
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  /* 每日任务本地适配：桌面 preload 的 window.api 只读，daily* 方法补不进去。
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
  function q(sel) { return viewEl ? viewEl.querySelector(sel) : null; }
  function qa(sel) { return viewEl ? Array.prototype.slice.call(viewEl.querySelectorAll(sel)) : []; }
  function today() { return T.dateKeyOf(Date.now()); }
  function api() { return ctx.api; }

  function toast(msg, sub, warn) { if (ctx && ctx.toast) ctx.toast(msg, sub, warn); }
  function aciSay(scene, payload) { if (ctx && ctx.aciSay) { try { ctx.aciSay(scene, payload || {}); } catch (_) {} } }

  function taskState() {
    var v = ctx.state || {};
    return {
      tasks: v.stageTasks || [],
      points: Number(v.profile && v.profile.points) || 0,
      whitelist: (v.guard && v.guard.whitelist) || [],
      escalated: !!(v.stageEscalation) || ((Number(v.profile && v.profile.points) || 0) < 0),
    };
  }

  function monthGrid(anchorKey) {
    var p = T.dateKeyOf(anchorKey).split('-');
    var y = Number(p[0]), m = Number(p[1]);
    var first = new Date(y, m - 1, 1);
    var start = new Date(y, m - 1, 1 - first.getDay());
    var cells = [];
    for (var i = 0; i < 42; i++) {
      var d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
      cells.push({ key: T.dateKeyOf(d), dom: d.getDate(), inMonth: d.getMonth() === m - 1 });
    }
    return { y: y, m: m, cells: cells };
  }

  function weekGrid(anchorKey) {
    var p = T.dateKeyOf(anchorKey).split('-');
    var dt = new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
    dt.setDate(dt.getDate() - dt.getDay());
    var cells = [];
    for (var i = 0; i < 7; i++) {
      var d = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate() + i);
      cells.push({ key: T.dateKeyOf(d), dom: d.getDate(), inMonth: true });
    }
    return { cells: cells };
  }

  /* ---------------- 模块二：日历热力图 ---------------- */
  function calendarHtml(s) {
    var grid = ui.viewMode === 'week' ? weekGrid(ui.anchor) : monthGrid(ui.anchor);
    var byDate = T.groupByDate(s.tasks);
    var cellHtml = grid.cells.map(function (c) {
      var stat = T.dateStats(s.tasks, c.key);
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
        + '</button>';
    }).join('');
    var title = ui.viewMode === 'week'
      ? '本周 · ' + esc(grid.cells[0].key) + ' 起'
      : grid.y + ' 年 ' + grid.m + ' 月';
    return ''
      + '<div class="st-cal">'
      + '  <div class="st-cal-head">'
      + '    <button class="btn small ghost" data-nav="prev" title="上一个月">←</button>'
      + '    <button class="btn small ghost" data-nav="next" title="下一个月">→</button>'
      + '    <button class="btn small" data-nav="today">今日</button>'
      + '    <button class="btn small ghost" data-nav="mode">' + (ui.viewMode === 'month' ? '月视图' : '周视图') + '</button>'
      + '    <span class="st-cal-title">' + title + '</span>'
      + '  </div>'
      + '  <div class="st-cal-jump">'
      + '    <input type="text" id="st-date-input" placeholder="YYYY-MM-DD 或 YYYY年M月D日" />'
      + '    <button class="btn small ghost" data-nav="jump">跳转</button>'
      + '  </div>'
      + '  <div class="st-cal-grid">' + cellHtml + '</div>'
      + '  <div class="st-tip" id="st-tip" style="display:none"></div>'
      + '</div>';
  }

  /* ---------------- 模块一：阶段任务面板 ---------------- */
  function taskCard(t) {
    var stCls = t.status === 'done' ? 'done' : (t.status === 'doing' ? 'doing' : '');
    var label = T.STATUS_LABEL[t.status] || '待办';
    var wl = (t.whitelistHits || []).length
      ? '<span class="st-chip wl" title="含白名单词条">⚠ ' + esc((t.whitelistHits || []).join('、')) + '</span>' : '';
    var cost = Number(t.spent) || 0;
    var dateLabel = (t.startDate && t.endDate && t.startDate !== t.endDate)
      ? (t.startDate + ' → ' + t.endDate) : (t.date || t.startDate || '');
    var cls = 'st-card' + (stCls ? ' ' + stCls : '');
    return ''
      + '<div class="' + cls + '" draggable="true" data-task="' + esc(t.id) + '">'
      + '  <div class="st-card-top">'
      + '    <button class="st-check ' + (t.status === 'done' ? 'on' : '') + '" data-complete="' + esc(t.id) + '" title="标记完成（免费）">'
      + (t.status === 'done' ? '✓' : '')
      + '    </button>'
      + '    <div class="st-card-main">'
      + '      <div class="st-card-title">' + esc(t.title) + '</div>'
      + '      <div class="st-card-desc">' + esc(t.desc || '无描述') + '</div>'
      + '    </div>'
      + '    <span class="st-status ' + esc(t.status) + '">' + label + '</span>'
      + '  </div>'
      + '  <div class="st-card-foot">'
      + '    <span class="st-chip date">' + esc(dateLabel) + '</span>'
      + wl
      + ''
      + (t.status === 'done' ? '<span class="st-chip earn">+' + (t.reward || 10) + '</span>' : '')
      + '    <span class="st-card-ops">'
      + '      <button data-op="edit" data-id="' + esc(t.id) + '" title="编辑（需守护密码）">编辑</button>'
      + '      <button data-op="copy" data-id="' + esc(t.id) + '" title="复制（免费）">复制</button>'
      + '      <button data-op="del" data-id="' + esc(t.id) + '" class="danger" title="删除（扣 10 里程）">删除</button>'
      + '    </span>'
      + '  </div>'
      + '</div>';
  }

  function panelHtml(s) {
    var filtered = T.filterTasks(s.tasks, ui.filter);
    var sorted = T.sortTasks(filtered, 'date');
    var groups = T.groupByDate(sorted);
    var keys = Object.keys(groups).sort();
    var body = keys.length ? keys.map(function (k) {
      var dayTasks = groups[k];
      var stat = T.dateStats(s.tasks, k);
      return ''
        + '<div class="st-day-group" data-group="' + k + '">'
        + '  <div class="st-day-head">'
        + '    <span class="st-day-date">' + k + ' · ' + T.weekdayOf(k) + '</span>'
        + '    <span class="st-day-stat ' + (stat.net < 0 ? 'debt' : '') + '">收 ' + stat.earned + ' / 耗 ' + stat.spent + ' / 净 ' + stat.net + '</span>'
        + '    <button class="btn small ghost" data-day-action="' + k + '">单日视图</button>'
        + '  </div>'
        + '  <div class="st-day-tasks">' + dayTasks.map(taskCard).join('') + '</div>'
        + '</div>';
    }).join('') : '<div class="empty" style="padding:24px"><p>还没有阶段任务，点右上角「新建任务」开个头</p></div>';

    return ''
      + '<div class="st-panel">'
      + '  <div class="st-panel-head">'
      + '    <div><h2 style="margin:0">阶段任务</h2><p class="st-sub">一次性的事，按日期区间摆开。删任务免费，只有描述里写了「计划内需要的软件」才扣里程。</p></div>'
      + '    <div class="st-panel-ops">'
      + '      <button class="btn" data-op="new">＋ 新建任务</button>'
      + '      <button class="btn ghost small" data-op="clear">清空（免费）</button>'
      + '    </div>'
      + '  </div>'
      + '  <div class="st-filter">'
      + '    <label>从 <input type="date" id="st-filter-from" value="' + esc(ui.filter.from) + '" /></label>'
      + '    <label>到 <input type="date" id="st-filter-to" value="' + esc(ui.filter.to) + '" /></label>'
      + '    <label>状态 <select id="st-filter-status">'
      + '      <option value="">全部</option>'
      + '      <option value="todo"' + (ui.filter.status === 'todo' ? ' selected' : '') + '>待办</option>'
      + '      <option value="doing"' + (ui.filter.status === 'doing' ? ' selected' : '') + '>进行中</option>'
      + '      <option value="done"' + (ui.filter.status === 'done' ? ' selected' : '') + '>已完成</option>'
      + '    </select></label>'
      + '    <label class="st-check-label"><input type="checkbox" id="st-filter-wl"' + (ui.filter.whitelistOnly ? ' checked' : '') + ' /> 含白名单</label>'
      + '    <span class="st-filter-tip">筛选 / 排序免费</span>'
      + '  </div>'
      + '  <div class="st-panel-body">' + body + '</div>'
      + '</div>';
  }

  /* 日历框选高亮：不重绘整页，只给区间内的格子加 selected 样式
     跨月时锚点可能不在当前网格里：仍按日期字符串比较，落在本月的区间自然会亮起。 */
  function highlightRange() {
    var a = ui.rangeAnchor, z = ui.rangeHover;
    if (!a || !z) return;
    if (z < a) { var t = a; a = z; z = t; }
    qa('[data-day]').forEach(function (cell) {
      var k = cell.dataset.day;
      if (k >= a && k <= z) cell.classList.add('selected');
      else if (!ui.selected.length) cell.classList.remove('selected');
    });
  }

  /* 按住鼠标拖动时滚滚轮 → 翻到上一个/下一个月继续框选。
     只换日历网格，不重置 dragging / rangeAnchor，滑过的日期仍会实时高亮。
     滚轮方向：deltaY>0 向下滚 = 下个月，<0 = 上个月（符合日历直觉）。 */
  function wheelWhileDragging(e) {
    if (!ui.dragging) return;
    // 只处理日历范围内的滚轮，别拦住页面其它区域的滚动
    var t = e.target;
    var cal = viewEl && viewEl.querySelector('.st-cal');
    if (!cal || (t !== cal && !cal.contains(t))) return;
    e.preventDefault();
    var now = Date.now();
    if (now - (ui.lastWheelAt || 0) < 180) return; // 节流：一次滚轮手势只翻一月
    ui.lastWheelAt = now;
    if (ui.viewMode === 'week') {
      ui.anchor = T.shiftDate(ui.anchor, e.deltaY > 0 ? 7 : -7);
    } else {
      ui.anchor = shiftMonth(e.deltaY > 0 ? 1 : -1);
    }
    paint();                    // 重绘新月份的日历（bind 会重新接上单元格事件）
    highlightRange();           // 跨月区间：让本月落在区间里的格子继续高亮
    var tip = q('#st-tip');
    if (tip) tip.style.display = 'none';
    aciSay(e.deltaY > 0 ? 'next' : 'prev');
  }

  /* ---------------- 主渲染 ---------------- */
  function paint() {
    if (!viewEl || !ctx) return;
    var s = taskState();
    var escNote = s.escalated
      ? '<div class="st-alert">里程为负：灰名单已升黑名单、强制模式关闭。完成任务把里程挣回正数即可自动降回。</div>' : '';
    if (!ui.entered) { ui.entered = true; aciSay('enterPanel'); }
    viewEl.innerHTML = ''
      + '<div class="stage-view">'
      + escNote
      + '  <div class="st-top">'
      + '    <div class="st-top-stat"><span>当前里程</span><b class="' + (s.points < 0 ? 'debt' : '') + '">' + s.points + '</b></div>'
      + '    <div class="st-top-stat"><span>任务总数</span><b>' + s.tasks.length + '</b></div>'
      + '    <div class="st-top-stat"><span>白名单（共用守护）</span><b class="sm">' + esc((s.whitelist || []).join('、') || '未设置') + '</b></div>'
      + '  </div>'
      + '  <div class="st-layout">'
      + '    <div class="st-left">' + panelHtml(s) + '</div>'
      + '    <div class="st-right">' + calendarHtml(s) + '  <div class="st-timeline-wrap"><div class="st-timeline-head"><b>时间线</b><span class="sd"> · 横轴天 / 纵轴 24 小时 · 滚轮向两侧滑动 · 点色块看详情</span></div><div class="st-timeline-scroll" id="st-timeline-scroll"><div class="st-timeline-inner" id="st-timeline-inner"><canvas id="st-timeline" height="300"></canvas></div></div></div></div>'
      + '  </div>'
      + '</div>';
    bind();
    bindTimeline();
    refreshDaily();
  }

  /* ---------------- 模块三：单日 / 多日弹窗 ----------------
   * 点一个日期 / 框选一段日期后弹出。三个操作：清空、批量编辑、新建阶段任务。
   * 弹窗里还能把当前日期设为「起始时间 / 终止时间」（暂存到 ui.draftRange，供新建表单带入）。 */
  function dayModalHtml(keys, s) {
    var multi = keys.length > 1;
    var label = multi
      ? keys[0] + ' - ' + keys[keys.length - 1]
      : keys[0] + ' · ' + T.weekdayOf(keys[0]);
    /* 用区间覆盖判定：任务起止日与所选日期有交集即算命中（框选日期 = 执行日） */
    var set = {};
    keys.forEach(function (k) { set[k] = 1; });
    var tasks = s.tasks.filter(function (t) {
      var a = T.dateKeyOf(t.startDate || t.date);
      var z = T.dateKeyOf(t.endDate || t.startDate || t.date) || a;
      if (!a) return false;
      for (var k in set) if (k >= a && k <= z) return true;
      return false;
    });
    var grouped = T.groupByDate(T.sortTasks(tasks, 'date'));
    var listHtml = Object.keys(grouped).sort().map(function (k) {
      return '<div class="st-md-day"><div class="st-md-day-h">' + k + '</div>'
        + grouped[k].map(function (t) {
          return '<label class="st-md-task st-md-pick"><input type="checkbox" class="st-pick-task" value="' + esc(t.id) + '" /> '
            + '<span>' + esc(t.title) + '</span>'
            + '<small>' + (T.STATUS_LABEL[t.status] || '待办') + ' · 奖励 ' + (Number(t.reward) || 10) + '</small></label>';
        }).join('') + '</div>';
    }).join('') || '<div class="empty" style="padding:12px"><p>这些天还没有任务</p></div>';
    var dr = ui.draftRange || {};
    return ''
      + '<div class="modal-mask" id="st-day-mask">'
      + '  <div class="modal" style="width:560px;max-height:82vh;overflow:auto">'
      + '    <h2>' + (multi ? '日期区间 · ' + esc(label) : '单日 · ' + esc(label)) + '</h2>'
      + '    <p class="st-md-sub">共 ' + tasks.length + ' 个阶段任务（下方另列当日每日任务） · 起始 ' + esc(dr.start || (multi ? keys[0] : keys[0])) + ' / 终止 ' + esc(dr.end || (multi ? keys[keys.length-1] : keys[0])) + '</p>'
      + '    <div class="st-range-btns">'
      + '      <button class="btn small ghost" data-md="setstart">设为起始时间 · ' + esc(multi ? keys[0] : keys[0]) + '</button>'
      + '      <button class="btn small ghost" data-md="setend">设为终止时间 · ' + esc(multi ? keys[keys.length-1] : keys[0]) + '</button>'
      + '      <span class="st-range-cur">' + (dr.start ? (esc(dr.start) + ' → ' + esc(dr.end || dr.start)) : '（未设起止）') + '</span>'
      + '    </div>'
      + '    <div class="form-hint">阶段任务：勾选后「批量编辑」统一改奖励 / 状态 / 起止日期。每日任务：与阶段任务列在一起，勾选后可跨天批量改开始/结束时间或清空，按每条所在天扣里程，只影响勾选的那些天。</div>'
      + '    <div class="st-md-list" id="st-md-list">' + listHtml
      /* 每日任务并入同一列表：作为最后一组合并在 st-md-list 内，不再独立区块 */
      + '      <div class="st-md-day st-md-daily-merged" id="st-md-daily">'
      + '        <div class="st-md-day-h">每日任务 · ' + esc(multi ? (keys[0] + ' 至 ' + keys[keys.length - 1]) : keys[0]) + (multi ? '（可跨天批量）' : '') + '</div>'
      + '        <div id="st-md-daily-list" class="st-md-daily-list">读取中…</div>'
      + '        <div class="st-md-daily-ctrl"><input type="time" class="input" id="st-md-daily-start" placeholder="统一开始" /><input type="time" class="input" id="st-md-daily-end" placeholder="统一结束" /></div>'
      + '      </div>'
      + '    </div>'
      + '    <div class="form-foot">'
      + '      <button class="btn ghost" data-md="close">关闭</button>'
      + '      <button class="btn ghost" data-md="batch">批量编辑</button>'
      + '      <button class="btn ghost" data-md="clear"' + (tasks.length ? '' : ' disabled') + '>清空' + (multi ? '区间' : '当日') + '</button>'
      + '      <button class="btn ghost" data-md="dailyclear">清空' + (multi ? '区间' : '当日') + '每日（花里程）</button>'
      + '      <button class="btn ghost" data-md="dailybatch">批量改每日' + (multi ? '（跨天）' : '') + '（花里程）</button>'
      + '      <button class="btn" data-md="add">＋ 新建阶段任务</button>'
      + '    </div>'
      + '  </div>'
      + '</div>';
  }

  /* 单日 / 多日弹窗里的「每日任务」：逐日取数，按日期分组列在同一列表里。
     勾选可跨天批量改 / 清空；每条仍只作用于它自己那一天（按日期收费）。 */
  function loadDailyIntoModal(keys, node) {
    var box = node.querySelector('#st-md-daily-list'); if (!box) return;
    var dates = Array.isArray(keys) ? keys : [keys];
    Promise.all(dates.map(function (date) {
      return dvCall('dailyOverview', date).then(function (r) {
        return (r && r.ok) ? (r.tasks || []).map(function (t) { return Object.assign({}, t, { pqDate: date }); }) : [];
      }).catch(function () { return []; });
    })).then(function (groups) {
      if (!document.contains(node)) return;
      var tasks = [];
      groups.forEach(function (g) { tasks = tasks.concat(g); });
      node._dailyTasks = tasks;
      var mainList = node.querySelector('.st-md-list');
      var empty = mainList && mainList.querySelector('.empty:not(.st-md-daily-merged)');
      if (tasks.length && empty && empty.parentNode === mainList) empty.remove();
      box.innerHTML = tasks.length ? dates.map(function (date) {
        var rows = tasks.filter(function (t) { return t.pqDate === date; });
        if (!rows.length) return '';
        return '<div class="st-md-daily-day"><span class="sd">' + esc(date) + '</span>'
          + rows.map(function (t) {
            return '<label class="st-md-task st-md-pick"><input type="checkbox" class="st-pick-daily" value="' + esc(date + '|' + t.id) + '"' + (t.locked ? ' disabled' : '') + ' /> '
              + '<span>' + esc(t.title) + '</span>'
              + '<small>' + esc(t.time || '') + ' · ' + (t.locked ? '契约锁定' : '每日任务') + '</small></label>';
          }).join('') + '</div>';
      }).join('') : '';
    }).catch(function () { if (box) box.textContent = '读取失败'; });
  }

  function pickedDaily(node) {
    var vals = Array.prototype.slice.call(node.querySelectorAll('.st-pick-daily:checked')).map(function (c) { return c.value; });
    return (node._dailyTasks || []).filter(function (t) {
      return vals.indexOf(t.pqDate + '|' + t.id) >= 0 && !t.locked;
    });
  }

  function handleDailyResults(results, msg, node, keys) {
    var failed = results.filter(function (r) { return !r || r.ok === false; });
    if (failed.length) {
      toast('部分日期没改成', (failed[0] && (failed[0].reason || failed[0].message)) || '', true);
      return;
    }
    var cost = results.reduce(function (s, r) { return s + (r && (r.deduction || r.deducted) || 0); }, 0);
    if (node) node.remove();
    toast(msg, '花 ' + cost + ' 里程 · 只影响所选 ' + keys.length + ' 天');
    results.forEach(function (r) {
      if (r && r.transition === 'escalate') aciSay('milesNegative');
      if (r && r.transition === 'restore') aciSay('milesRecovered');
    });
    refresh();
  }

  function handleDailyResult(r, msg, node, date) {
    if (!r || r.ok === false) { toast('操作失败', (r && (r.reason || r.message)) || '', true); return; }
    if (node) node.remove();
    toast(msg, '花 ' + (r.deduction || 0) + ' 里程 · 只影响 ' + date);
    if (r.transition === 'escalate') aciSay('milesNegative');
    if (r.transition === 'restore') aciSay('milesRecovered');
    refresh();
  }

  function openDayModal(keys, range) {
    var s = taskState();
    if (range && range.start && range.end) ui.draftRange = { start: range.start, end: range.end };
    var mask = document.createElement('div');
    mask.innerHTML = dayModalHtml(keys, s);
    var node = mask.firstElementChild;
    document.getElementById('modal-root').appendChild(node);
    loadDailyIntoModal(keys, node);
    node.addEventListener('click', function (e) {
      var el = e.target.closest('[data-md]');
      var act = el && el.dataset.md;
      if (act === 'close' || e.target === node) { node.remove(); return; }
      if (act === 'setstart') { ui.draftRange = ui.draftRange || {}; ui.draftRange.start = keys[0]; ui.draftRange.end = ui.draftRange.end || keys[keys.length - 1]; node.remove(); openDayModal(keys, ui.draftRange); return; }
      if (act === 'setend') { ui.draftRange = ui.draftRange || {}; ui.draftRange.end = keys[keys.length - 1]; ui.draftRange.start = ui.draftRange.start || keys[0]; node.remove(); openDayModal(keys, ui.draftRange); return; }
      if (act === 'add') { var dr = ui.draftRange; node.remove(); openEditor(null, keys[0], dr || { start: keys[0], end: keys[keys.length - 1] }); return; }
      if (act === 'clear') { node.remove(); doClear(keys); return; }
      if (act === 'dailyclear') {
        var all = (node._dailyTasks || []).filter(function (t) { return !t.locked; });
        if (!all.length) { toast('所选日期没有可清空的每日任务', '', true); return; }
        var cost = all.length * 10;
        var desc = '确定清空所选 ' + keys.length + ' 天的 ' + all.length + ' 个每日任务吗？\n共花 ' + cost + ' 里程，只影响这些天。\n当前里程：' + s.points;
        Promise.resolve(ctx.confirmDialog ? ctx.confirmDialog('每日任务清空', desc) : true).then(function (yes) {
          if (!yes) return;
          return Promise.all(keys.map(function (date) {
            var dayTasks = all.filter(function (t) { return t.pqDate === date; });
            if (!dayTasks.length) return { ok: true, deduction: 0 };
            return dvCall('dailyClear', { date: date, tasks: dayTasks });
          })).then(function (rs) {
            handleDailyResults(rs, '已清空所选日期的每日任务', node, keys);
          });
        });
        return;
      }
      if (act === 'dailybatch') {
        var picked = pickedDaily(node);
        if (!picked.length) { toast('先勾选要改的每日任务', '', true); return; }
        var dpatch = {};
        var sv = node.querySelector('#st-md-daily-start').value;
        var ev = node.querySelector('#st-md-daily-end').value;
        if (sv) dpatch.time = sv;
        if (ev) dpatch.endTime = ev;
        if (!Object.keys(dpatch).length) { toast('至少填开始或结束时间', '', true); return; }
        var byDate = {};
        picked.forEach(function (t) { (byDate[t.pqDate] || (byDate[t.pqDate] = [])).push(t); });
        Promise.all(Object.keys(byDate).map(function (date) {
          return dvCall('dailyBatch', { date: date, tasks: byDate[date], patch: dpatch });
        })).then(function (rs) {
          handleDailyResults(rs, '已跨天批量修改每日任务', node, Object.keys(byDate));
        });
        return;
      }
      if (act === 'batch') {
        var ids = Array.prototype.slice.call(node.querySelectorAll('.st-pick-task:checked')).map(function (c) { return c.value; });
        if (!ids.length) { toast('先勾选要改的任务', '', true); return; }
        node.remove();
        openBatchEdit(ids);
        return;
      }
    });
  }

  /* 批量编辑：多选任务统一改 奖励 / 状态 / 起止日期（一次守护密码） */
  function openBatchEdit(ids) {
    var s = taskState();
    var picked = s.tasks.filter(function (t) { return ids.indexOf(t.id) !== -1; });
    if (!picked.length) return;
    var mask = document.createElement('div');
    mask.innerHTML = ''
      + '<div class="modal-mask" id="st-batch-mask">'
      + '  <div class="modal" style="width:460px">'
      + '    <h2>批量编辑 · ' + picked.length + ' 个任务</h2>'
      + '    <p class="st-md-sub">只改填了值的字段，其它保持原样。编辑免费；批量新增「计划内需要的软件」才扣里程。</p>'
      + '    <div class="form-row" style="display:flex;gap:14px">'
      + '      <div style="flex:1"><label class="form-label">统一奖励里程（留空不改）</label>'
      + '        <input class="input" type="number" id="st-b-reward" min="5" max="200" placeholder="留空不改" /></div>'
      + '      <div style="flex:1"><label class="form-label">统一状态</label>'
      + '        <select class="select" id="st-b-status"><option value="">不改</option>'
      + '          <option value="todo">待办</option><option value="doing">进行中</option><option value="done">已完成</option>'
      + '        </select></div>'
      + '    </div>'
      + '    <div class="form-row" style="display:flex;gap:14px">'
      + '      <div style="flex:1"><label class="form-label">新开始日期（留空不改）</label>'
      + '        <input class="input" type="date" id="st-b-start" /></div>'
      + '      <div style="flex:1"><label class="form-label">新结束日期（留空不改）</label>'
      + '        <input class="input" type="date" id="st-b-end" /></div>'
      + '    </div>'
      + '    <div class="form-row"><label class="form-label">守护密码（必填）</label>'
      + '      <input class="input" type="password" id="st-b-pw" placeholder="输入守护密码" /></div>'
      + '    <div class="form-foot">'
      + '      <button class="btn ghost" data-be="cancel">取消</button>'
      + '      <button class="btn" data-be="save">批量保存</button>'
      + '    </div>'
      + '  </div>'
      + '</div>';
    var node = mask.firstElementChild;
    document.getElementById('modal-root').appendChild(node);
    node.addEventListener('click', function (e) {
      var el = e.target.closest('[data-be]');
      var act = el && el.dataset.be;
      if (act === 'cancel' || e.target === node) { node.remove(); return; }
      if (act === 'save') {
        var patch = {};
        var rv = node.querySelector('#st-b-reward').value.trim();
        if (rv) patch.reward = Number(rv) || 10;
        var sv = node.querySelector('#st-b-status').value;
        if (sv) patch.status = sv;
        var st = node.querySelector('#st-b-start').value;
        if (st) patch.startDate = st;
        var en = node.querySelector('#st-b-end').value;
        if (en) patch.endDate = en;
        if (!Object.keys(patch).length) { toast('至少填一个要改的字段', '', true); return; }
        var pw = node.querySelector('#st-b-pw').value;
        Promise.resolve(api().stageBatchEdit({ ids: ids, patch: patch, password: pw })).then(function (r) {
          if (!r || !r.ok) {
            if (r && r.needPassword) toast('守护密码不正确', '', true);
            else toast('批量编辑失败', (r && r.reason) || '', true);
            return;
          }
          node.remove();
          ui.draftRange = null;
          toast('已批量编辑 ' + r.changed + ' 个任务', r.deducted ? '扣 ' + r.deducted + ' 里程' : '免费', false);
          refresh();
        });
      }
    });
  }

  /* ---------------- 模块四：编辑 / 新建任务 ---------------- */
  function openEditor(taskId, defaultDate, defaultRange) {
    var s = taskState();
    var t = taskId ? s.tasks.find(function (x) { return x.id === taskId; }) : null;
    var isEdit = !!t;
    var range = defaultRange || ui.draftRange || null;
    var startVal = t ? (t.startDate || t.date) : ((range && range.start) || defaultDate || today());
    var endVal = t ? (t.endDate || t.startDate || t.date) : ((range && range.end) || defaultDate || today());
    var mask = document.createElement('div');
    /* 表单字段与普通任务完全对齐：名称 / 备注 / 图标 / 颜色 / 触发时机 / 提醒时间 /
       打卡里程 / 完成确认 / 计划内需要的软件；阶段任务额外多「开始日期 / 结束日期」。
       普通任务用「重复星期」决定执行日，阶段任务用起止日期区间。 */
    var ICON_KEYS = ['book', 'code', 'run', 'write', 'music', 'clean', 'call', 'idea', 'water', 'focus'];
    var COLORS = { mint: '#17cda8', indigo: '#7c6cff', coral: '#ff6b81', amber: '#ffb454', violet: '#a855f7', sky: '#38bdf8' };
    function iconHtml(k) {
      return (typeof planIconSvg === 'function') ? planIconSvg(k) : '';
    }
    var curIcon = t && t.icon ? t.icon : 'book';
    var curColor = t && t.color ? t.color : 'indigo';
    var curWhen = t && t.when === 'boot' ? 'boot' : 'time';
    var curTime = t && t.time ? t.time : '09:00';
    var curProc = (t && Array.isArray(t.allowProcs) ? t.allowProcs : []).join(', ');
    mask.innerHTML = ''
      + '<div class="modal-mask" id="st-edit-mask">'
      + '  <div class="modal" style="width:520px;max-height:88vh;overflow:auto">'
      + '    <h2>' + (isEdit ? '编辑阶段任务' : '新建阶段任务') + '</h2>'
      + (isEdit
        ? '    <p class="st-md-sub">修改已有任务需要守护密码。只有这里新增「计划内需要的软件」才扣 10 里程。</p>'
        : '')
      + '    <div class="form-row"><label class="form-label">计划名称</label>'
      + '      <input class="input" type="text" id="st-f-title" maxlength="50" value="' + esc(t ? t.title : '') + '" placeholder="例如：晨间阅读" /></div>'
      + '    <div class="form-row"><label class="form-label">备注（可选）</label>'
      + '      <textarea class="textarea" id="st-f-desc" maxlength="200" rows="3" placeholder="具体要做什么？">' + esc(t ? t.desc : '') + '</textarea></div>'
      + '    <div class="form-row"><label class="form-label">图标</label>'
      + '      <div class="emoji-row" id="st-f-emoji">' + ICON_KEYS.map(function (k) {
        return '<button type="button" class="emoji-opt icon-opt ' + (k === curIcon ? 'sel' : '') + '" data-v="' + k + '" title="' + k + '">' + iconHtml(k) + '</button>';
      }).join('') + '</div></div>'
      + '    <div class="form-row"><label class="form-label">颜色</label>'
      + '      <div class="color-row" id="st-f-color">' + Object.keys(COLORS).map(function (k) {
        return '<button type="button" class="color-opt ' + (k === curColor ? 'sel' : '') + '" data-v="' + k + '" style="background:' + COLORS[k] + '"></button>';
      }).join('') + '</div></div>'
      + '    <div class="form-row"><label class="form-label">触发时机</label>'
      + '      <div class="day-picker" id="st-f-when">'
      + '        <button type="button" class="day-opt ' + (curWhen !== 'boot' ? 'sel' : '') + '" data-v="time">⏰ 定时时间</button>'
      + '        <button type="button" class="day-opt ' + (curWhen === 'boot' ? 'sel' : '') + '" data-v="boot">开机后提醒</button>'
      + '      </div>'
      + '      <div class="form-hint">选「开机后提醒」：会自动开启开机自启；每次开机后弹窗提醒，不需要固定时间。</div></div>'
      + '    <div class="form-row" style="display:flex;gap:14px">'
      + '      <div style="flex:1"><label class="form-label">提醒时间</label>'
      + '        <input type="time" class="input" id="st-f-time" value="' + esc(curTime) + '"' + (curWhen === 'boot' ? ' disabled style="opacity:.4"' : '') + ' /></div>'
      + '      <div style="flex:1"><label class="form-label">打卡里程（5~200）</label>'
      + '        <input type="number" class="input" id="st-f-reward" min="5" max="200" value="' + (t ? (Number(t.reward) || 10) : 10) + '" /></div>'
      + '    </div>'
      + '    <div class="form-row" style="display:flex;gap:14px">'
      + '      <div style="flex:1"><label class="form-label">开始日期</label>'
      + '        <input class="input" type="date" id="st-f-start" value="' + esc(startVal) + '" /></div>'
      + '      <div style="flex:1"><label class="form-label">结束日期</label>'
      + '        <input class="input" type="date" id="st-f-end" value="' + esc(endVal) + '" /></div>'
      + '    </div>'
      + '    <div class="form-hint">区间内每天都算执行日，完成一次即算完成；也可以在日历上按住鼠标拖动 / 手指滑动框选，按住时滚滚轮可翻到上个月 / 下个月继续框选。</div>'
      + '    <div class="form-row"><label class="form-label">完成确认</label>'
      + '      <div class="day-picker" id="st-f-confirm">'
      + '        <button type="button" class="day-opt ' + (t && t.needConfirm ? 'sel' : '') + '" data-v="1">需密码确认</button>'
      + '      </div>'
      + '      <div class="form-hint">开启后，打卡先记为「待验证」；要真正完成、拿到里程，必须在主界面输入守护密码验证——防止顺手点掉。</div></div>'
      + '    <div class="form-row"><label class="form-label">计划内需要的软件（可选）</label>'
      + '      <select class="select" id="st-f-procs-pick" style="margin-bottom:8px"><option value="">从运行中的应用选择…</option></select>'
      + '      <input class="input" id="st-f-procs" maxlength="120" placeholder="例如：chrome, wechat, vscode（逗号分隔）" value="' + esc(curProc) + '" />'
      + '      <div class="form-hint">计划时段内放行这些软件，累计使用不超过 <b>1 小时</b>；用满后按普通软件处理。<br/>不能与黑名单 / 灰名单重叠，重叠的会被自动剔除。<br/>只有这里<b>新增非白名单普通软件</b>时才扣 10 里程；改标题、时间、星期不扣分。'
      + '      </div></div>'
      + (isEdit ? '<div class="form-row"><label class="form-label">守护密码（编辑必填）</label><input class="input" type="password" id="st-f-pw" placeholder="输入守护密码" /></div>' : '')
      + '    <div class="form-foot">'
      + '      <button class="btn ghost" data-fe="cancel">取消</button>'
      + '      <button class="btn" data-fe="save">' + (isEdit ? '保存修改' : '创建阶段任务') + '</button>'
      + '    </div>'
      + '  </div>'
      + '</div>';
    var node = mask.firstElementChild;
    document.getElementById('modal-root').appendChild(node);

    /* 选择型控件：图标 / 颜色 / 完成确认 单选；触发时机切换禁用时间输入 */
    function bindSingle(sel) {
      Array.prototype.slice.call(node.querySelectorAll(sel + ' [data-v]')).forEach(function (b) {
        b.onclick = function () {
          Array.prototype.slice.call(node.querySelectorAll(sel + ' .sel')).forEach(function (x) { x.classList.remove('sel'); });
          b.classList.add('sel');
        };
      });
    }
    bindSingle('#st-f-emoji');
    bindSingle('#st-f-color');
    bindSingle('#st-f-when');
    bindSingle('#st-f-confirm');
    Array.prototype.slice.call(node.querySelectorAll('#st-f-when [data-v]')).forEach(function (b) {
      var orig = b.onclick;
      b.onclick = function () {
        orig();
        var timeInput = node.querySelector('#st-f-time');
        if (timeInput) {
          if (b.dataset.v === 'boot') { timeInput.setAttribute('disabled', ''); timeInput.style.opacity = '.4'; }
          else { timeInput.removeAttribute('disabled'); timeInput.style.opacity = ''; }
        }
      };
    });
    /* 从运行中的应用挑选，和普通任务一致 */
    Promise.resolve(api().guardProcesses ? api().guardProcesses() : []).then(function (procs) {
      var sel = node.querySelector('#st-f-procs-pick');
      if (!sel || !procs || !procs.length) return;
      sel.innerHTML = '<option value="">从运行中的应用选择…</option>' + procs.map(function (p) {
        return '<option value="' + esc(p.name) + '">' + esc(p.name) + '</option>';
      }).join('');
      sel.onchange = function () {
        var v = sel.value;
        if (!v) return;
        var input = node.querySelector('#st-f-procs');
        var cur = (input.value || '').split(/[,，;；\s]+/).map(function (x) { return x.trim(); }).filter(Boolean);
        if (!cur.some(function (x) { return x.toLowerCase() === v.toLowerCase(); })) cur.push(v);
        input.value = cur.join(', ');
        sel.value = '';
      };
    }).catch(function () {});

    node.addEventListener('click', function (e) {
      var act = e.target.closest('[data-fe]') && e.target.closest('[data-fe]').dataset.fe;
      if (act === 'cancel' || e.target === node) { node.remove(); aciSay('cancelEdit'); return; }
      if (act === 'save') {
        var whenSel = node.querySelector('#st-f-when .sel');
        var when = whenSel && whenSel.dataset.v === 'boot' ? 'boot' : 'time';
        var iconSel = node.querySelector('#st-f-emoji .sel');
        var colorSel = node.querySelector('#st-f-color .sel');
        var allowProcs = (node.querySelector('#st-f-procs').value || '')
          .split(/[,，;；\s]+/).map(function (x) { return x.trim().replace(/\.exe$/i, ''); }).filter(Boolean).slice(0, 12);
        var payload = {
          id: t ? t.id : undefined,
          title: node.querySelector('#st-f-title').value.trim(),
          desc: node.querySelector('#st-f-desc').value,
          startDate: node.querySelector('#st-f-start').value,
          endDate: node.querySelector('#st-f-end').value,
          icon: iconSel ? iconSel.dataset.v : 'book',
          color: colorSel ? colorSel.dataset.v : 'indigo',
          when: when,
          time: when === 'boot' ? (t && t.time ? t.time : '09:00') : (node.querySelector('#st-f-time').value || '09:00'),
          reward: node.querySelector('#st-f-reward') ? Number(node.querySelector('#st-f-reward').value) || 10 : 10,
          needConfirm: !!node.querySelector('#st-f-confirm .sel'),
          allowProcs: allowProcs,
          password: isEdit ? (node.querySelector('#st-f-pw') || {}).value : undefined,
        };
        if (!payload.title) { toast('标题不能为空', '', true); return; }
        var p = isEdit ? api().stageEdit(payload) : api().stageCreate(payload);
        Promise.resolve(p).then(function (r) {
          if (!r || !r.ok) {
            if (r && r.needPassword) {
              ui.pwFails++;
              toast('守护密码不正确，请重试', '', true);
              aciSay(ui.pwFails >= 3 ? 'passwordThrice' : 'passwordWrong');
            } else toast('保存失败', (r && r.reason) || '', true);
            return;
          }
          ui.pwFails = 0;
          node.remove();
          ui.draftRange = null;
          if (isEdit) aciSay('passwordRight');
          aciSay(isEdit ? 'editSaved' : 'created', { deducted: r.deducted, hits: r.hits || r.added, added: r.added });
          toast(isEdit ? '已修改' : '已创建', r.deducted ? '扣除 ' + r.deducted + ' 里程' : '免费', false);
          aciSay('milesChanged', { after: r.points });
          refresh();
        });
      }
    });
  }

  function doClear(keys) {
    var s = taskState();
    var tasks = s.tasks.filter(function (t) { return keys.indexOf(T.dateKeyOf(t.date)) !== -1; });
    var label = keys.length > 1 ? (keys[0] + ' - ' + keys[keys.length - 1]) : (keys[0] + ' · ' + T.weekdayOf(keys[0]));
    var cf = T.clearConfirmText(tasks, label, s.points);
    var need = cf.deduction;
    aciSay('beforeClear', { count: cf.count, deducted: need });
    var desc = '确定要清空 ' + label + ' 的所有任务吗？\n'
      + '共 ' + cf.count + ' 个任务，清空免费\n'
      + '当前里程：' + s.points;
    if (ctx.confirmDialog) {
      ctx.confirmDialog('清空确认', desc).then(function (yes) {
        if (!yes) return;
        Promise.resolve(api().stageClear({ dates: keys })).then(function (r) {
          if (!r || !r.ok) { toast('清空失败', (r && r.reason) || '', true); return; }
          toast('已清空', '免费', false);
          aciSay('cleared', { count: r.count, deducted: r.deducted });
          if (r.transition === 'escalate') aciSay('milesNegative');
          if (r.transition === 'restore') aciSay('milesRecovered');
          refresh();
        });
      });
    }
  }

  function doDelete(id) {
    var s = taskState();
    var t = s.tasks.find(function (x) { return x.id === id; });
    if (!t) return;
    aciSay('beforeDelete');
    var desc = '删除「' + t.title + '」？删除免费，想清楚就行。\n当前里程：' + s.points + '（不变）';
    if (ctx.confirmDialog) {
      ctx.confirmDialog('删除任务', desc).then(function (yes) {
        if (!yes) return;
        Promise.resolve(api().stageDelete(id)).then(function (r) {
          if (!r || !r.ok) { toast('删除失败', '', true); return; }
          toast('已删除', '免费', false);
          aciSay('deleted', { points: r.points });
          if (r.transition === 'escalate') aciSay('milesNegative');
          refresh();
        });
      });
    }
  }

  /* ---------------- 事件绑定 ---------------- */
  /* ---------------- 模块六：Canvas 时间线（横轴天 / 纵轴24h）----------------
   * 纯 Canvas 绘制 + 坐标反查命中，绝不逐条 div 摆。五端统一 Web 技术渲染。
   * 同时负责热度图的每日任务统计缓存：dailyOverview 是 async，缓存后同步渲染。 */
  var TL = (typeof window !== 'undefined' && window.PQTimeline) || null;
  var tlRects = [], tlDays = [], tlHover = '', tlColW = 0;

  /* 时间线区间：不再只画 7/14 天，横向可滚 —— 周视图铺 21 天（三周），
   * 月视图铺满整月。列宽固定，多出来的天数靠滚轮/触控横移查看。 */
  function timelineDays() {
    var start = '', count = 0;
    if (ui.viewMode === 'week') {
      var p = T.dateKeyOf(ui.anchor).split('-');
      var dt = new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
      dt.setDate(dt.getDate() - dt.getDay());
      start = T.dateKeyOf(dt); count = 21;
    } else {
      var cells = monthGrid(ui.anchor).cells.filter(function (c) { return c.inMonth; });
      start = cells.length ? cells[0].key : T.dateKeyOf(ui.anchor);
      count = cells.length || 30;
    }
    var out = [];
    for (var i = 0; i < count; i++) {
      var key = T.shiftDate(start, i);
      var dow = new Date(key + 'T00:00:00').getDay();
      out.push({ key: key, dom: Number(key.slice(8, 10)), dow: dow, isToday: key === today(),
        label: Number(key.slice(8, 10)) + '日' + '日一二三四五六'[dow] });
    }
    return out;
  }

  /* 每日任务统计异步缓存：只拉没拉过的日期，避免每次 paint 都全量请求 */
  function refreshDaily() {
    // 覆盖时间线的全部天数（周视图 21 天 / 月视图整月），否则横移过去会缺每日任务
    var keys = timelineDays().map(function (d) { return d.key; });
    if (!ui._dailyStat) ui._dailyStat = {};
    var todo = keys.filter(function (k) { return !ui._dailyStat[k]; });
    if (!todo.length) { paintDailyMarks(); return; }
    Promise.all(todo.map(function (k) {
      return dvCall('dailyOverview', k).then(function (r) { return r && r.ok ? r.stat : null; }).catch(function () { return null; });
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
    var sc = q('#st-timeline-scroll'), inner = q('#st-timeline-inner');
    var w = (sc && sc.clientWidth) || cv.clientWidth || cv.parentElement.clientWidth || 700;
    var h = 300;
    var dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
    cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
    cv.style.width = w + 'px'; cv.style.height = h + 'px';
    var ctx = cv.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.scale(dpr, dpr);
    tlDays = timelineDays();
    // 列宽固定：时间线整体拉长，靠横向滚动查看；左侧小时栏由 draw 固定绘制
    var colW = TL.MIN_COL_W;
    tlColW = colW;
    if (inner) inner.style.width = (TL.LABEL_W + colW * tlDays.length) + 'px';
    var off = sc ? sc.scrollLeft : 0;
    var L = TL.layout(w, h, tlDays.length, { colW: colW, offsetX: off });
    var blocks = TL.buildBlocks(tlDays, timelineTasks(), {});
    tlRects = TL.blockRects(blocks, L).map(function (r) {
      return Object.assign(r, { id: r.kind + '|' + r.id + '|' + r.dayIndex + '|' + r.startMin });
    });
    var theme = (typeof window !== 'undefined' && window.__pqTheme) ? window.__pqTheme() : null;
    TL.draw(ctx, L, tlDays, tlRects, tlHover, theme);
  }

  function refreshTimeline() {
    var days = timelineDays(); tlDays = days;
    Promise.all(days.map(function (d) {
      return dvCall('dailyOverview', d.key).then(function (r) { return r && r.ok ? r : null; }).catch(function () { return null; });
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

  function openTimelineBlock(blk, px) {
    var t = blk.raw || {};
    var isStage = blk.kind === 'stage';
    /* 连成一条的色块按「点在哪天」决定当日任务对象；每日任务仍只改那一天。 */
    var clickedKey = '';
    if (px != null && tlColW > 0) {
      var idx = Math.floor((px - TL.LABEL_W + (ui._tlScroll || 0)) / tlColW);
      if (idx >= 0 && idx < tlDays.length) clickedKey = tlDays[idx].key;
    }
    var dayKeys = blk.dayKeys || [];
    if (!isStage && clickedKey && dayKeys.indexOf(clickedKey) >= 0) {
      var found = (ui._dailyCache || []).find(function (x) {
        return x.pqDate === clickedKey && String(x.id) === String(t.id);
      });
      if (found) t = found;
    }
    var day = isStage
      ? ((t.pqDate) || (tlDays[blk.dayIndex] ? tlDays[blk.dayIndex].key : (t.startDate || '')))
      : ((clickedKey && dayKeys.indexOf(clickedKey) >= 0) ? clickedKey : (dayKeys[0] || t.pqDate || ''));
    var start = t.time || '09:00';
    var end = t.endTime || TL.minToHm(TL.hmToMin(start, 540) + 60);
    var spanTxt = blk.spanDays > 1 ? '<div><span>覆盖</span><b>同一任务连续 ' + blk.spanDays + ' 天</b></div>' : '';
    var mask = document.createElement('div'); mask.className = 'modal-mask';
    mask.innerHTML = '<div class="modal" style="width:460px"><h3>计划详情 · ' + esc(isStage ? '阶段任务' : '每日任务') + '</h3>' +
      '<div class="tl-detail"><div><span>名称</span><b>' + esc(t.title || '') + '</b></div>' +
      '<div><span>开始时间</span><b>' + esc(start) + '</b></div>' +
      '<div><span>结束时间</span><b>' + esc(end) + '</b></div>' +
      '<div><span>日期</span><b>' + esc(day) + '</b></div>' +
      spanTxt +
      '<div><span>里程</span><b>+' + (Number(t.points || t.reward) || 10) + '</b></div>' +
      (t.desc ? '<div><span>备注</span><b>' + esc(t.desc) + '</b></div>' : '') + '</div>' +
      '<div class="form-row" style="margin-top:10px"><label class="form-label">改开始时间</label><input type="time" class="input" id="tl-edit-start" value="' + esc(start) + '" /></div>' +
      '<div class="form-row"><label class="form-label">改结束时间</label><input type="time" class="input" id="tl-edit-end" value="' + esc(end) + '" /></div>' +
      (isStage ? '<div class="form-row"><label class="form-label">守护密码（阶段任务改需验证）</label><input type="password" class="input" id="tl-pw" /></div>' : '') +
      '<div class="form-foot"><button class="btn ghost" id="tl-close">关闭</button>' +
      '<button class="btn ghost" id="tl-del">删除（花里程）</button>' +
      '<button class="btn" id="tl-save">保存修改（花里程）</button></div>' +
      '<div class="sd" style="margin-top:8px">' + (isStage ? '阶段任务改动作用于整条任务的起止日期。' : '每日循环计划算一整个任务，色块连成一条；改动只影响你点的 ' + esc(day) + ' 这一天，不动全局循环计划。') + '</div></div>';
    $('#modal-root').appendChild(mask);
    mask.querySelector('#tl-close').onclick = function () { mask.remove(); };
    mask.addEventListener('click', function (e) { if (e.target === mask) mask.remove(); });
    mask.querySelector('#tl-save').onclick = async function () {
      var patch = { time: mask.querySelector('#tl-edit-start').value, endTime: mask.querySelector('#tl-edit-end').value };
      var r;
      if (isStage) {
        r = await api().stageEdit({ id: t.id, time: patch.time, endTime: patch.endTime, password: mask.querySelector('#tl-pw').value });
      } else {
        r = await dvCall('dailyEdit', { date: day, task: { id: t.id, fromPlan: !!t.fromPlan, locked: !!t.locked }, patch: patch });
      }
      if (r && r.needPassword) { toast('需要守护密码', r.reason || '', true); return; }
      mask.remove();
      if (r && r.ok === false) return toast('没存成', r.reason || r.message || '', true);
      toast('已改', '花 ' + (r && (r.deduction || r.deducted) || 10) + ' 里程');
      if (ui._dailyStat) delete ui._dailyStat[day];
      ui._dailyCache = null;
      if (ctx && ctx.refresh) ctx.refresh();
      refreshTimeline(); refreshDaily();
    };
    mask.querySelector('#tl-del').onclick = async function () {
      var r = isStage ? await api().stageDelete(t.id) : await dvCall('dailyDelete', { date: day, task: { id: t.id, fromPlan: !!t.fromPlan, locked: !!t.locked } });
      mask.remove();
      if (r && r.ok === false) return toast('没删成', r.reason || r.message || '', true);
      toast('已删', '花 ' + (r && (r.deduction || r.deducted) || 10) + ' 里程');
      if (ui._dailyStat) delete ui._dailyStat[day];
      ui._dailyCache = null;
      if (ctx && ctx.refresh) ctx.refresh();
      refreshTimeline(); refreshDaily();
    };
  }

  function bindTimeline() {
    var cv = q('#st-timeline'); if (!cv || !TL) return;
    var sc = q('#st-timeline-scroll');
    if (sc) {
      if (ui._tlScroll == null) ui._tlScroll = 0;
      sc.scrollLeft = ui._tlScroll;
      sc.onscroll = function () { ui._tlScroll = sc.scrollLeft; drawTimeline(); };
      // 滚轮上下滚 → 时间线向两侧横移；触控板横向增量也照常生效
      sc.onwheel = function (e) {
        var d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
        if (!d) return;
        e.preventDefault();
        var max = Math.max(0, sc.scrollWidth - sc.clientWidth);
        sc.scrollLeft = Math.max(0, Math.min(max, sc.scrollLeft + d));
        ui._tlScroll = sc.scrollLeft;
      };
    }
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
      if (hit) openTimelineBlock(hit, p.x);
    };
    refreshTimeline();
  }

  function bind() {
    // 跳转导航
    qa('[data-nav]').forEach(function (btn) {
      btn.onclick = function () {
        var act = btn.dataset.nav;
        if (act === 'prev') { ui.anchor = ui.viewMode === 'week' ? T.shiftDate(ui.anchor, -7) : shiftMonth(-1); paint(); aciSay('prev'); }
        else if (act === 'next') { ui.anchor = ui.viewMode === 'week' ? T.shiftDate(ui.anchor, 7) : shiftMonth(1); paint(); aciSay('next'); }
        else if (act === 'today') { ui.anchor = today(); ui.selected = []; paint(); aciSay('today'); }
        else if (act === 'mode') { ui.viewMode = ui.viewMode === 'month' ? 'week' : 'month'; paint(); aciSay('viewMode'); }
        else if (act === 'jump') {
          var raw = q('#st-date-input') && q('#st-date-input').value.trim();
          var parsed = T.parseDateInput(raw);
          if (!parsed.ok) { toast('请输入有效日期', '', true); aciSay('invalidDate'); return; }
          if (T.isFuture(parsed.key)) aciSay('futureDate');
          ui.anchor = parsed.key;
          ui.selected = [parsed.key];
          paint();
          openDayModal([parsed.key]);
        }
      };
    });
    // 日历按日点击 / 框选（按住拖动 → 起止日期区间 → 打开新建任务）
    qa('[data-day]').forEach(function (cell) {
      cell.onmousedown = function (e) {
        if (e.button !== 0) return;
        ui.dragging = true;
        ui.rangeAnchor = cell.dataset.day;
        ui.rangeHover = cell.dataset.day;
      };
      cell.onclick = function (e) {
        if (Date.now() - ui.rangeDoneAt < 350) return;
        var key = cell.dataset.day;
        if (e.shiftKey || e.ctrlKey || e.metaKey) {
          var i = ui.selected.indexOf(key);
          if (i === -1) ui.selected.push(key); else ui.selected.splice(i, 1);
          paint();
          return;
        }
        if (ui.selected.length > 1) ui.selected = [];
        ui.draftRange = null;
        openDayModal([key]);
      };
      /* 单一 onmouseenter：拖动时实时高亮滑过的日期；同时更新 tooltip 与悬停台词。
         之前这里被写了两次、后一次覆盖前一次，导致拖动高亮完全失效。 */
      cell.onmouseenter = function () {
        var key = cell.dataset.day;
        if (ui.dragging) {
          ui.rangeHover = key;
          highlightRange();
        }
        var tip = q('#st-tip');
        if (tip) {
          tip.style.display = 'block';
          tip.textContent = cell.getAttribute('data-tip') || '';
        }
        if (ui.lastHover === key) return;
        ui.lastHover = key;
        var s2 = taskState();
        var st = T.dateStats(s2.tasks, key);
        if (st.net < 0) aciSay('hoverDebt');
        else if (st.total > 0) aciSay('hoverTasks', { count: st.total, spent: st.spent });
        else aciSay('hoverEmpty');
      };
      cell.onmouseleave = function () { var tip = q('#st-tip'); if (tip) tip.style.display = 'none'; };
      // 触摸框选（安卓）：按下记录起点，移动经过的格子实时高亮
      cell.ontouchstart = function (e) {
        ui.dragging = true;
        ui.rangeAnchor = cell.dataset.day;
        ui.rangeHover = cell.dataset.day;
      };
      cell.ontouchmove = function (e) {
        if (!ui.dragging || !e.touches || !e.touches[0]) return;
        var pt = e.touches[0];
        var el = document.elementFromPoint(pt.clientX, pt.clientY);
        var target = el && el.closest && el.closest('[data-day]');
        if (target && target.dataset.day) { ui.rangeHover = target.dataset.day; highlightRange(); }
      };
    });
    // 框选结束：有起点且终点不同 → 打开日期弹窗（带区间），用户可选设为起止 / 批量 / 新建
    function onRangeDone() {
      if (!ui.dragging) return;
      ui.dragging = false;
      var a = ui.rangeAnchor, z = ui.rangeHover;
      ui.rangeAnchor = ''; ui.rangeHover = '';
      qa('[data-day]').forEach(function (c) { if (!ui.selected.length) c.classList.remove('selected'); });
      if (a && z) {
        ui.rangeDoneAt = Date.now();
        var lo = a < z ? a : z, hi = a < z ? z : a;
        var keys = T.rangeKeys(lo, hi);
        ui.draftRange = { start: lo, end: hi };
        openDayModal(keys, ui.draftRange);
      }
    }
    ui.onRangeDone = onRangeDone;
    if (!rangeListenerBound) {
      document.addEventListener('mouseup', function () { if (ui.onRangeDone) ui.onRangeDone(); });
      document.addEventListener('touchend', function () { if (ui.onRangeDone) ui.onRangeDone(); });
      // 按住拖动时滚轮翻月继续框选。绑 document 级、只绑一次——
      // 绑在 .st-cal 上会因每次 paint 重建 DOM 而失效。
      document.addEventListener('wheel', wheelWhileDragging, { passive: false });
      rangeListenerBound = true;
    }
    // 面板操作
    q('[data-op="new"]').onclick = function () { openEditor(null, ui.anchor); };
    q('[data-op="clear"]').onclick = function () {
      var keys = ui.selected.length ? ui.selected.slice() : [today()];
      doClear(keys);
    };
    qa('[data-op]').forEach(function (btn) {
      var act = btn.dataset.op;
      if (act !== 'edit' && act !== 'copy' && act !== 'del') return;
      btn.onclick = function (e) {
        e.stopPropagation();
        var id = btn.dataset.id;
        if (act === 'edit') openEditor(id);
        else if (act === 'copy') {
          Promise.resolve(api().stageCopy(id)).then(function (r) {
            if (r && r.ok) { toast('已复制', '免费', false); refresh(); }
          });
        } else if (act === 'del') doDelete(id);
      };
    });
    qa('[data-complete]').forEach(function (btn) {
      btn.onclick = function (e) {
        e.stopPropagation();
        Promise.resolve(api().stageComplete(btn.dataset.complete)).then(function (r) {
          if (!r || !r.ok) return;
          toast('完成 +' + r.earned + ' 里程', '免费', false);
          aciSay('completed', { earned: r.earned });
          if (r.transition === 'restore') aciSay('milesRecovered');
          refresh();
        });
      };
    });
    qa('[data-day-action]').forEach(function (btn) {
      btn.onclick = function () { ui.draftRange = null; openDayModal([btn.dataset.dayAction]); };
    });
    // 筛选
    var from = q('#st-filter-from'), to = q('#st-filter-to'), sel = q('#st-filter-status'), wl = q('#st-filter-wl');
    if (from) from.onchange = function () { ui.filter.from = from.value; paint(); };
    if (to) to.onchange = function () { ui.filter.to = to.value; paint(); };
    if (sel) sel.onchange = function () { ui.filter.status = sel.value; paint(); };
    if (wl) wl.onchange = function () { ui.filter.whitelistOnly = wl.checked; paint(); };
    // 拖拽改日期（免费）
    qa('[data-task]').forEach(function (card) {
      card.ondragstart = function (e) { ui.dragId = card.dataset.task; e.dataTransfer.effectAllowed = 'move'; };
      card.ondragover = function (e) { e.preventDefault(); };
      card.ondrop = function (e) {
        e.preventDefault();
        var targetGroup = e.target.closest('[data-group]');
        if (!targetGroup || !ui.dragId) return;
        var date = targetGroup.dataset.group;
        Promise.resolve(api().stageMove(ui.dragId, date)).then(function (r) {
          ui.dragId = '';
          if (r && r.ok) { toast('已改到 ' + date, '免费', false); aciSay('dragged'); refresh(); }
        });
      };
    });
  }

  function shiftMonth(delta) {
    var p = T.dateKeyOf(ui.anchor).split('-');
    var y = Number(p[0]), m = Number(p[1]) - 1 + delta;
    var dt = new Date(y, m, 1);
    return T.dateKeyOf(dt);
  }

  function refresh() { if (ctx && ctx.refresh) ctx.refresh(); else paint(); }

  /* ---------------- 对外入口 ---------------- */
  function mount(view, context) {
    viewEl = view;
    ctx = context || {};
    if (!ui.anchor) ui.anchor = today();
    paint();
  }

  function reset() {
    ui.anchor = today();
    ui.viewMode = 'month';
    ui.filter = { from: '', to: '', status: '', whitelistOnly: false };
    ui.selected = [];
    ui.dragId = '';
    ui.rangeAnchor = ''; ui.rangeHover = ''; ui.dragging = false; ui.rangeDoneAt = 0;
    ui.draftRange = null;
  }

  return { mount: mount, reset: reset, paint: paint };
});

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
      var tip = c.key + ' · ' + stat.total + ' 个任务 · 收 ' + stat.earned + ' / 耗 ' + stat.spent + ' / 净 ' + stat.net;
      return '<button class="' + cls + '" data-day="' + c.key + '" title="' + esc(tip) + '" data-tip="' + esc(tip) + '">'
        + '<span class="st-cell-d">' + c.dom + '</span>'
        + (stat.total ? '<span class="st-cell-n">' + stat.total + '</span>' : '')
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

  /* 日历框选高亮：不重绘整页，只给区间内的格子加 selected 样式 */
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
      + '    <div class="st-right">' + calendarHtml(s) + '</div>'
      + '  </div>'
      + '</div>';
    bind();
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
      + '    <p class="st-md-sub">共 ' + tasks.length + ' 个任务 · 起始 ' + esc(dr.start || (multi ? keys[0] : keys[0])) + ' / 终止 ' + esc(dr.end || (multi ? keys[keys.length-1] : keys[0])) + '</p>'
      + '    <div class="st-range-btns">'
      + '      <button class="btn small ghost" data-md="setstart">设为起始时间 · ' + esc(multi ? keys[0] : keys[0]) + '</button>'
      + '      <button class="btn small ghost" data-md="setend">设为终止时间 · ' + esc(multi ? keys[keys.length-1] : keys[0]) + '</button>'
      + '      <span class="st-range-cur">' + (dr.start ? (esc(dr.start) + ' → ' + esc(dr.end || dr.start)) : '（未设起止）') + '</span>'
      + '    </div>'
      + '    <div class="form-hint">勾选任务后点「批量编辑」可统一改奖励 / 状态 / 起止日期。</div>'
      + '    <div class="st-md-list">' + listHtml + '</div>'
      + '    <div class="form-foot">'
      + '      <button class="btn ghost" data-md="close">关闭</button>'
      + '      <button class="btn ghost" data-md="batch">批量编辑</button>'
      + '      <button class="btn ghost" data-md="clear"' + (tasks.length ? '' : ' disabled') + '>清空' + (multi ? '区间' : '当日') + '</button>'
      + '      <button class="btn" data-md="add">＋ 新建阶段任务</button>'
      + '    </div>'
      + '  </div>'
      + '</div>';
  }

  function openDayModal(keys, range) {
    var s = taskState();
    if (range && range.start && range.end) ui.draftRange = { start: range.start, end: range.end };
    var mask = document.createElement('div');
    mask.innerHTML = dayModalHtml(keys, s);
    var node = mask.firstElementChild;
    document.getElementById('modal-root').appendChild(node);
    node.addEventListener('click', function (e) {
      var el = e.target.closest('[data-md]');
      var act = el && el.dataset.md;
      if (act === 'close' || e.target === node) { node.remove(); return; }
      if (act === 'setstart') { ui.draftRange = ui.draftRange || {}; ui.draftRange.start = keys[0]; ui.draftRange.end = ui.draftRange.end || keys[keys.length - 1]; node.remove(); openDayModal(keys, ui.draftRange); return; }
      if (act === 'setend') { ui.draftRange = ui.draftRange || {}; ui.draftRange.end = keys[keys.length - 1]; ui.draftRange.start = ui.draftRange.start || keys[0]; node.remove(); openDayModal(keys, ui.draftRange); return; }
      if (act === 'add') { var dr = ui.draftRange; node.remove(); openEditor(null, keys[0], dr || { start: keys[0], end: keys[keys.length - 1] }); return; }
      if (act === 'clear') { node.remove(); doClear(keys); return; }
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
    /* 表单结构与普通任务一致：form-row / form-label / input / textarea / select；
       阶段任务特有的只是「开始日期 / 结束日期」两项（普通任务用重复星期）。 */
    mask.innerHTML = ''
      + '<div class="modal-mask" id="st-edit-mask">'
      + '  <div class="modal" style="width:480px">'
      + '    <h2>' + (isEdit ? '编辑阶段任务' : '新建阶段任务') + '</h2>'
      + '    <p class="st-md-sub">' + (isEdit
        ? '改已有任务要输守护密码——哪怕一个字没动。描述里新增「计划内需要的软件」才扣 10 里程。'
        : '和新建计划一样，只是把「重复星期」换成「开始 / 结束日期」。描述含「计划内需要的软件」扣 10 里程。') + '</p>'
      + '    <div class="form-row"><label class="form-label">任务名称</label>'
      + '      <input class="input" type="text" id="st-f-title" maxlength="50" value="' + esc(t ? t.title : '') + '" placeholder="例如：写完论文初稿" /></div>'
      + '    <div class="form-row"><label class="form-label">备注（可选）</label>'
      + '      <textarea class="textarea" id="st-f-desc" maxlength="200" rows="3" placeholder="具体要做什么？">' + esc(t ? t.desc : '') + '</textarea></div>'
      + '    <div class="form-row" style="display:flex;gap:14px">'
      + '      <div style="flex:1"><label class="form-label">开始日期（执行的天）</label>'
      + '        <input class="input" type="date" id="st-f-start" value="' + esc(startVal) + '" /></div>'
      + '      <div style="flex:1"><label class="form-label">结束日期</label>'
      + '        <input class="input" type="date" id="st-f-end" value="' + esc(endVal) + '" /></div>'
      + '    </div>'
      + '    <div class="form-hint">区间内每天都算执行日，完成一次即算完成；也可以在日历上按住鼠标拖动 / 手指滑动框选。</div>'
      + '    <div class="form-row" style="display:flex;gap:14px">'
      + '      <div style="flex:1"><label class="form-label">打卡里程（5~200）</label>'
      + '        <input class="input" type="number" id="st-f-reward" min="5" max="200" value="' + (t ? (Number(t.reward) || 10) : 10) + '" /></div>'
      + '    </div>'
      + (isEdit ? '<div class="form-row"><label class="form-label">守护密码（编辑必填）</label><input class="input" type="password" id="st-f-pw" placeholder="输入守护密码" /></div>' : '')
      + '    <div class="form-foot">'
      + '      <button class="btn ghost" data-fe="cancel">取消</button>'
      + '      <button class="btn" data-fe="save">' + (isEdit ? '保存修改' : '创建阶段任务') + '</button>'
      + '    </div>'
      + '  </div>'
      + '</div>';
    var node = mask.firstElementChild;
    document.getElementById('modal-root').appendChild(node);
    node.addEventListener('click', function (e) {
      var act = e.target.closest('[data-fe]') && e.target.closest('[data-fe]').dataset.fe;
      if (act === 'cancel' || e.target === node) { node.remove(); aciSay('cancelEdit'); return; }
      if (act === 'save') {
        var payload = {
          id: t ? t.id : undefined,
          title: node.querySelector('#st-f-title').value.trim(),
          desc: node.querySelector('#st-f-desc').value,
          startDate: node.querySelector('#st-f-start').value,
          endDate: node.querySelector('#st-f-end').value,
          reward: node.querySelector('#st-f-reward') ? Number(node.querySelector('#st-f-reward').value) || 10 : 10,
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

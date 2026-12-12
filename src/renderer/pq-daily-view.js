/* pq-daily-view.js —— 每日任务「当日视图」+ 耗费里程的当日操作（五端同源纯逻辑，无 DOM）
 *
 * 背景：阶段任务面板的日历热度图原本只统计阶段任务。本模块让热度图也能显示「当天的每日任务」，
 * 并支持在当天对每日任务做 修改 / 清空 / 删除 / 批量修改 —— 全部只影响当天，不动全局循环计划。
 *
 * 口径（用户确认）：
 *  1. 作用域 = 只影响当天：每天一份覆盖 { removed:[planId], edits:{planId:patch}, added:[task] }，
 *     叠加在按星期投影的每日任务上。改/删/清空某一天，其他天照旧。
 *  2. 费率 = 同其他阶段计划：直接对齐 PQStageTasks 的付费档 COST.whitelist = 10 里程。
 *     改一条 10 / 删一条 10 / 清空 N 条 10N / 批量改 N 条 5N（半价，鼓励批量整理）。
 *     里程可扣成负（与阶段任务里程经济一致，负分联动名单由既有逻辑处理）。
 *  3. 只读投影不收费；契约任务不可在当日改/删（与全局规则一致，到期前锁定）。
 *  4. 纯逻辑，可单测；落盘由各端 core 层调用 saveNow 完成。
 */
(function (root, factory) {
  var mod = factory();
  if (typeof module === 'object' && module.exports) module.exports = mod;
  if (root) root.PQDailyView = mod;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  'use strict';

  var COST = Object.freeze({
    edit: 10,       // 当日改一条
    delete: 10,     // 当日删一条
    clearPerTask: 10, // 当日清空：每条
    batchEditPerTask: 5, // 当日批量改：每条（半价）
    read: 0,
  });

  function num(v, d) { var n = Number(v); return isFinite(n) ? n : (d || 0); }
  function str(v) { return v == null ? '' : String(v); }
  function clamp(n, lo, hi) { return Math.min(hi, Math.max(lo, n)); }

  /* 空白当日覆盖 */
  function blank() { return { removed: [], edits: {}, added: [] }; }

  /* 清洗覆盖结构：坏数据不炸，字段逐个白名单 */
  function normalize(ov) {
    ov = ov || {};
    var removed = Array.isArray(ov.removed) ? ov.removed.map(str).filter(Boolean).slice(0, 500) : [];
    var edits = {}, srcEdits = ov.edits && typeof ov.edits === 'object' ? ov.edits : {};
    Object.keys(srcEdits).slice(0, 500).forEach(function (id) {
      var p = srcEdits[id] && typeof srcEdits[id] === 'object' ? srcEdits[id] : {};
      var clean = {};
      if (p.title != null) clean.title = str(p.title).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 40);
      if (p.desc != null) clean.desc = str(p.desc).slice(0, 80);
      if (p.time != null && /^\d{1,2}:\d{2}$/.test(str(p.time))) clean.time = str(p.time);
      if (p.endTime != null && /^\d{1,2}:\d{2}$/.test(str(p.endTime))) clean.endTime = str(p.endTime);
      if (p.points != null) clean.points = clamp(Math.round(num(p.points, 20)), 1, 200);
      if (p.status === 'done' || p.status === 'todo') clean.status = p.status;
      edits[str(id)] = clean;
    });
    var added = Array.isArray(ov.added) ? ov.added.slice(0, 100).map(function (t) {
      return { id: str(t.id) || ('d-' + Date.now().toString(36)), title: str(t.title).slice(0, 40), desc: str(t.desc).slice(0, 80), time: /^\d{1,2}:\d{2}$/.test(str(t.time)) ? t.time : '08:00', points: clamp(Math.round(num(t.points, 20)), 1, 200), status: t.status === 'done' ? 'done' : 'todo', dailyAdded: true };
    }) : [];
    return { removed: removed, edits: edits, added: added };
  }

  /* 按星期把全局 plans 投影成某天的任务（只读；contractProjects 用于锁定判定）。
   * plan 形如 { id,title,time,days[],contract,... }；log 形如 { [planId]:{status} }。 */
  function projectDay(dateKey, plans, log, override, contractProjects) {
    var dow = new Date(dateKey + 'T00:00:00').getDay();
    var ov = normalize(override);
    var removedSet = {};
    ov.removed.forEach(function (id) { removedSet[id] = 1; });
    var dayLog = (log && log[dateKey]) || {};
    var base = (plans || []).filter(function (p) {
      return p && !p.temp && p.enabled !== false && (p.days || []).indexOf(dow) >= 0 && !removedSet[p.id];
    }).map(function (p) {
      var rec = dayLog[p.id] || {};
      var merged = Object.assign({
        id: p.id, title: p.title, desc: p.desc || '', time: p.time || '08:00',
        endTime: p.endTime || '',
        points: num(p.points, 20), contract: p.contract || null,
        status: rec.status === 'done' ? 'done' : 'todo',
      }, ov.edits[p.id] || {});
      merged.fromPlan = true;
      merged.locked = isContractLocked(p, contractProjects);
      return merged;
    });
    var extra = ov.added.map(function (t) {
      return Object.assign({}, t, { locked: false, fromPlan: false });
    });
    return base.concat(extra).sort(function (a, b) { return str(a.time).localeCompare(str(b.time)); });
  }

  function isContractLocked(plan, projects) {
    if (!plan || !plan.contract) return false;
    var c = (projects || []).find(function (x) { return x.id === plan.contract; });
    return !!(c && !c.expired && c.endDate);
  }

  /* ---------- 当日操作（返回 { ok, override, deduction, reason }，不改入参） ---------- */

  function cloneOV(ov) {
    var n = normalize(ov);
    return { removed: n.removed.slice(), edits: JSON.parse(JSON.stringify(n.edits)), added: JSON.parse(JSON.stringify(n.added)) };
  }

  /* 可操作校验：契约任务锁定 */
  function actionable(task) {
    if (!task) return { ok: false, reason: '任务不存在' };
    if (task.locked) return { ok: false, reason: '契约任务到期前不可改，先去契约面板处理' };
    return { ok: true };
  }

  function editTask(override, task, patch) {
    var chk = actionable(task);
    if (!chk.ok) return { ok: false, reason: chk.reason, deduction: 0, override: override };
    var ov = cloneOV(override);
    if (task.fromPlan) {
      ov.edits[task.id] = Object.assign({}, ov.edits[task.id] || {}, normalize({ edits: {} }).edits, patchClean(patch));
    } else {
      var idx = -1;
      ov.added.forEach(function (t, i) { if (t.id === task.id) idx = i; });
      if (idx >= 0) ov.added[idx] = Object.assign({}, ov.added[idx], patchClean(patch));
    }
    return { ok: true, override: ov, deduction: COST.edit, reason: '当日修改 1 条：' + COST.edit + ' 里程' };
  }

  function deleteTask(override, task) {
    var chk = actionable(task);
    if (!chk.ok) return { ok: false, reason: chk.reason, deduction: 0, override: override };
    var ov = cloneOV(override);
    if (task.fromPlan) {
      if (ov.removed.indexOf(task.id) < 0) ov.removed.push(task.id);
      delete ov.edits[task.id];
    } else {
      ov.added = ov.added.filter(function (t) { return t.id !== task.id; });
    }
    return { ok: true, override: ov, deduction: COST.delete, reason: '当日删除 1 条：' + COST.delete + ' 里程' };
  }

  function clearTasks(override, tasks) {
    var ov = cloneOV(override);
    var n = 0;
    (tasks || []).forEach(function (t) {
      var chk = actionable(t);
      if (!chk.ok) return;
      n++;
      if (t.fromPlan) { if (ov.removed.indexOf(t.id) < 0) ov.removed.push(t.id); delete ov.edits[t.id]; }
      else ov.added = ov.added.filter(function (x) { return x.id !== t.id; });
    });
    return { ok: n > 0, override: ov, count: n, deduction: n * COST.clearPerTask, reason: '当日清空 ' + n + ' 条：' + (n * COST.clearPerTask) + ' 里程' };
  }

  function batchEdit(override, tasks, patch) {
    var ov = cloneOV(override);
    var n = 0;
    (tasks || []).forEach(function (t) {
      var chk = actionable(t);
      if (!chk.ok) return;
      n++;
      if (t.fromPlan) ov.edits[t.id] = Object.assign({}, ov.edits[t.id] || {}, patchClean(patch));
      else {
        var idx = -1; ov.added.forEach(function (x, i) { if (x.id === t.id) idx = i; });
        if (idx >= 0) ov.added[idx] = Object.assign({}, ov.added[idx], patchClean(patch));
      }
    });
    return { ok: n > 0, override: ov, count: n, deduction: n * COST.batchEditPerTask, reason: '当日批量改 ' + n + ' 条：' + (n * COST.batchEditPerTask) + ' 里程' };
  }

  function patchClean(p) {
    p = p || {};
    var out = {};
    if (p.title != null) out.title = str(p.title).trim().slice(0, 40) || '未命名';
    if (p.desc != null) out.desc = str(p.desc).slice(0, 80);
  if (p.time != null && /^\d{1,2}:\d{2}$/.test(str(p.time))) out.time = str(p.time);
  if (p.endTime != null && /^\d{1,2}:\d{2}$/.test(str(p.endTime))) out.endTime = str(p.endTime);
  if (p.points != null) out.points = clamp(Math.round(num(p.points, 20)), 1, 200);
    if (p.status === 'done' || p.status === 'todo') out.status = p.status;
    return out;
  }

  /* 热度图统计：某天每日任务总数 / 完成数（叠加当日覆盖） */
  function dayDailyStats(dateKey, plans, log, override, contractProjects) {
    var tasks = projectDay(dateKey, plans, log, override, contractProjects);
    var done = tasks.filter(function (t) { return t.status === 'done'; }).length;
    return { total: tasks.length, done: done, undone: tasks.length - done };
  }

  return {
    COST: COST,
    blank: blank, normalize: normalize,
    projectDay: projectDay,
    editTask: editTask, deleteTask: deleteTask, clearTasks: clearTasks, batchEdit: batchEdit,
    dayDailyStats: dayDailyStats,
  };
});

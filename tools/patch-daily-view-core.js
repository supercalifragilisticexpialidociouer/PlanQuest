/* 幂等补丁：需求4/5 接入层 —— pq-core.js（当日覆盖存取+扣里程）+ api-bridge.js（暴露）。
 * 作用于 web/core/pq-core.js 与 web/api-bridge.js，随后由同步脚本分发到各端。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');

function patchCore(file) {
  let s = fs.readFileSync(file, 'utf8');
  const before = s; let n = 0;

  // 1) base state 加 dailyOverrides
  const a1 = `    stageTasks: [],
    stageEscalation: null,`;
  const b1 = `    stageTasks: [],
    stageEscalation: null,
    dailyOverrides: {},   // 每日任务「当日覆盖」：{ [dateKey]: {removed,edits,added} }，只影响当天`;
  if (s.includes(a1) && !s.includes('dailyOverrides: {},')) { s = s.replace(a1, b1); n++; }

  // 2) normalizeState
  const a2 = `  out.stageTasks = Array.isArray(d?.stageTasks) ? d.stageTasks.slice() : [];
  out.stageEscalation = d?.stageEscalation && typeof d.stageEscalation === 'object' ? d.stageEscalation : null;`;
  const b2 = `  out.stageTasks = Array.isArray(d?.stageTasks) ? d.stageTasks.slice() : [];
  out.stageEscalation = d?.stageEscalation && typeof d.stageEscalation === 'object' ? d.stageEscalation : null;
  out.dailyOverrides = d?.dailyOverrides && typeof d.dailyOverrides === 'object' ? d.dailyOverrides : {};`;
  if (s.includes(a2) && !s.includes('out.dailyOverrides =')) { s = s.replace(a2, b2); n++; }

  // 3) state 暴露
  const a3 = `    stageTasks: data.stageTasks || [],
    stageEscalation: data.stageEscalation || null,`;
  const b3 = `    stageTasks: data.stageTasks || [],
    stageEscalation: data.stageEscalation || null,
    dailyOverrides: data.dailyOverrides || {},`;
  if (s.includes(a3) && !s.includes('dailyOverrides: data.dailyOverrides')) { s = s.replace(a3, b3); n++; }

  // 4) 隐私导出清理：dailyOverrides 属于本地细节，不进军团 .pqplan
  const a4 = `'overwrite', 'sin', 'stageTasks', 'stageEscalation']) delete out[k];`;
  const b4 = `'overwrite', 'sin', 'stageTasks', 'stageEscalation', 'dailyOverrides']) delete out[k];`;
  if (s.includes(a4)) { s = s.replace(a4, b4); n++; }

  // 5) PQCoreStage return 加 daily* 方法（插在 heat 方法之后、IIFE 结束前）
  const a5 = `    group: function () { const st = ST(); return st ? st.groupByDate(data.stageTasks) : {}; },`;
  const b5 = `    group: function () { const st = ST(); return st ? st.groupByDate(data.stageTasks) : {}; },
    /* ---- 每日任务当日视图 + 里程操作（只影响当天，不动全局 plans） ---- */
    _dv: function () { return (typeof window !== 'undefined' && window.PQDailyView) || (typeof PQDailyView !== 'undefined' ? PQDailyView : null); },
    dailyOverview: function (date) {
      const dv = this._dv(); if (!dv) return { ok: false, reason: '每日任务视图模块没加载' };
      const key = date || dateKey();
      const tasks = dv.projectDay(key, data.plans, data.log, (data.dailyOverrides || {})[key], data.contractProjects);
      const stat = dv.dayDailyStats(key, data.plans, data.log, (data.dailyOverrides || {})[key], data.contractProjects);
      return { ok: true, date: key, tasks: tasks, stat: stat, points: Number(data.profile.points) || 0 };
    },
    _dailyCommit: function (date, r) {
      if (!r.ok) return r;
      data.dailyOverrides = data.dailyOverrides || {};
      data.dailyOverrides[date] = dvNormalize(r.override);
      const tr = apply(r.deduction, 0);
      return { ok: true, deduction: r.deduction, points: tr.after, reason: r.reason, transition: tr.mode, count: r.count };
    },
    dailyEdit: function (p) {
      const dv = this._dv(); if (!dv) return { ok: false, reason: '模块没加载' };
      const date = dateKeyOfInput(p && p.date);
      const ov = (data.dailyOverrides || {})[date];
      const r = dv.editTask(ov, p && p.task, p && p.patch);
      return this._dailyCommit(date, r);
    },
    dailyDelete: function (p) {
      const dv = this._dv(); if (!dv) return { ok: false, reason: '模块没加载' };
      const date = dateKeyOfInput(p && p.date);
      const r = dv.deleteTask((data.dailyOverrides || {})[date], p && p.task);
      return this._dailyCommit(date, r);
    },
    dailyClear: function (p) {
      const dv = this._dv(); if (!dv) return { ok: false, reason: '模块没加载' };
      const date = dateKeyOfInput(p && p.date);
      const r = dv.clearTasks((data.dailyOverrides || {})[date], (p && p.tasks) || []);
      return this._dailyCommit(date, r);
    },
    dailyBatch: function (p) {
      const dv = this._dv(); if (!dv) return { ok: false, reason: '模块没加载' };
      const date = dateKeyOfInput(p && p.date);
      const r = dv.batchEdit((data.dailyOverrides || {})[date], (p && p.tasks) || [], (p && p.patch) || {});
      return this._dailyCommit(date, r);
    },`;
  if (s.includes(a5) && !s.includes('dailyOverview: function')) { s = s.replace(a5, b5); n++; }

  // 6) 辅助函数（dateKeyOfInput / dvNormalize）插在 PQCoreStage IIFE 之前
  const a6 = `window.PQCoreStage = (function () {`;
  const b6 = `function dateKeyOfInput(v) {
  const s = String(v == null ? '' : v).trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  return m ? s : dateKey();
}
function dvNormalize(ov) {
  const dv = (typeof window !== 'undefined' && window.PQDailyView) || (typeof PQDailyView !== 'undefined' ? PQDailyView : null);
  return dv ? dv.normalize(ov) : (ov || {});
}
window.PQCoreStage = (function () {`;
  if (s.includes(a6) && !s.includes('function dateKeyOfInput(')) { s = s.replace(a6, b6); n++; }

  if (s !== before) fs.writeFileSync(file, s, 'utf8');
  return n;
}

function patchApi(file) {
  let s = fs.readFileSync(file, 'utf8');
  const before = s; let n = 0;
  const a = `    stageStats: async (date) => (window.PQCoreStage ? window.PQCoreStage.stats(date) : { total: 0 }),`;
  const b = `    stageStats: async (date) => (window.PQCoreStage ? window.PQCoreStage.stats(date) : { total: 0 }),
    dailyOverview: async (date) => (window.PQCoreStage ? window.PQCoreStage.dailyOverview(date) : { ok: false }),
    dailyEdit: async (p) => { const r = window.PQCoreStage ? window.PQCoreStage.dailyEdit(p) : { ok: false }; refresh(); return r; },
    dailyDelete: async (p) => { const r = window.PQCoreStage ? window.PQCoreStage.dailyDelete(p) : { ok: false }; refresh(); return r; },
    dailyClear: async (p) => { const r = window.PQCoreStage ? window.PQCoreStage.dailyClear(p) : { ok: false }; refresh(); return r; },
    dailyBatch: async (p) => { const r = window.PQCoreStage ? window.PQCoreStage.dailyBatch(p) : { ok: false }; refresh(); return r; },`;
  if (s.includes(a) && !s.includes('dailyOverview: async')) { s = s.replace(a, b); n++; }
  if (s !== before) fs.writeFileSync(file, s, 'utf8');
  return n;
}

let total = 0;
const core = path.join(ROOT, 'web/core/pq-core.js');
console.log('core edits:', patchCore(core));
const apiW = path.join(ROOT, 'web/api-bridge.js');
console.log('api web edits:', patchApi(apiW));
console.log('done');

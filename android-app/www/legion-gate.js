/* PlanQuest · 军团入团门槛（纯逻辑，可单测）
 *
 * 团长可设两类门槛，申请人本地自证，不上传隐私明细：
 *   1) 出操率：近 windowDays 天里，打卡天数占比 ≥ minAttendance（%）
 *   2) 提交计划：申请人至少有一份计划（进行中或已完成），证明不是空号
 *
 * 设计原则：
 *   - 纯函数，不读全局状态、不碰时钟偏移（now 由调用方传入）
 *   - 判定结果说清楚「差什么」，不是干巴巴一个 false
 *   - 门槛配置进军团元数据，随军团同步；成员端拿到的是同一份规则
 *   - 只判定，不执行——拒绝入团由调用方决定
 */
(function (root) {
  'use strict';

  const DAY = 86400e3;
  const DEFAULTS = {
    enabled: false,
    minAttendance: 0,   // 0-100，0 表示不设出操率门槛
    requirePlan: false, // 是否要求提交过计划
    windowDays: 30,     // 出操率统计窗口
  };

  function dateKey(ts) {
    const d = new Date(ts);
    const p = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }

  function clampPct(v) {
    const n = Number(v);
    if (!Number.isFinite(n)) return 0;
    return Math.max(0, Math.min(100, Math.round(n)));
  }

  /** 清洗团长设置，拒绝越界值 */
  function normalize(cfg) {
    const c = cfg || {};
    return {
      enabled: !!c.enabled,
      minAttendance: clampPct(c.minAttendance),
      requirePlan: !!c.requirePlan,
      windowDays: Math.max(7, Math.min(180, Math.round(Number(c.windowDays) || 30))),
    };
  }

  function isEnabled(gate) {
    const g = gate || {};
    return !!g.enabled && (clampPct(g.minAttendance) > 0 || !!g.requirePlan);
  }

  /** 从打卡日志算出操率：log[dateKey] = 当天完成数 或 {done:n} 或 布尔 */
  function attendance(log, windowDays, now) {
    const days = Math.max(1, Math.min(365, Number(windowDays) || 30));
    const end = dateKey(now || Date.now());
    const endDate = new Date(end + 'T00:00:00');
    let active = 0;
    for (let i = 0; i < days; i++) {
      const d = new Date(endDate.getTime() - i * DAY);
      const k = dateKey(d);
      const v = log && log[k];
      if (!v) continue;
      const done = (v && typeof v === 'object') ? Number(v.done || v.count || 0) : Number(v);
      if (v === true || done > 0) active++;
    }
    return { active, days, pct: Math.round(active / days * 100) };
  }

  /**
   * 判定申请人是否满足门槛。
   * @param {{log?:object, plans?:Array, attendancePct?:number}} applicant
   *        申请人证据：打卡日志 + 计划列表；也可直接给出已算好的 attendancePct
   * @param {object} gate 门槛配置
   * @param {number} now 传入的当前时间戳（可单测）
   * @returns {{ok:boolean, reasons:string[], detail:object}}
   */
  function check(applicant, gate, now) {
    const g = normalize(gate);
    const a = applicant || {};
    const reasons = [];
    const detail = { enabled: g.enabled };

    if (!isEnabled(g)) return { ok: true, reasons: [], detail: { enabled: false, skipped: true } };

    if (g.minAttendance > 0) {
      const att = (Number.isFinite(a.attendancePct) && a.attendancePct >= 0)
        ? { pct: Math.round(a.attendancePct), active: null, days: g.windowDays }
        : attendance(a.log, g.windowDays, now);
      detail.attendance = att;
      if (att.pct < g.minAttendance) {
        reasons.push('近 ' + g.windowDays + ' 天出操率 ' + att.pct + '%，低于团长要求的 ' + g.minAttendance + '%');
      }
    }

    if (g.requirePlan) {
      const plans = Array.isArray(a.plans) ? a.plans : [];
      const hasPlan = plans.some((p) => p && (p.title || p.name || p.tasks));
      detail.hasPlan = hasPlan;
      if (!hasPlan) reasons.push('团长要求提交过计划，你还没有任何计划记录');
    }

    return { ok: reasons.length === 0, reasons, detail };
  }

  /** 门槛的人类可读摘要，给成员端展示 */
  function describe(gate) {
    const g = normalize(gate);
    if (!isEnabled(g)) return '无门槛，随时可加入';
    const parts = [];
    if (g.minAttendance > 0) parts.push('近 ' + g.windowDays + ' 天出操率 ≥ ' + g.minAttendance + '%');
    if (g.requirePlan) parts.push('已提交过计划');
    return parts.join('，且');
  }

  const API = { DEFAULTS, normalize, isEnabled, attendance, check, describe };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  if (typeof window !== 'undefined') window.PQLegionGate = API;
})(typeof window !== 'undefined' ? window : globalThis);

'use strict';
/* 护眼模式纯计算：节奏档位、下次触发时间。
 * 不放 Electron 依赖，主进程和单测共用；改了这里三端同步即可。 */

/* 工作 N 分钟 → 休息 M 分钟。这是唯一的档位表，UI 文案也从这里取。 */
const EYE_PLANS = { 30: 10, 45: 15, 60: 20 };

/* 错过太久（关机 / 退出）时，不立刻全屏糊脸，先给 90 秒把手上的事收尾 */
const OVERDUE_GRACE_MS = 90 * 1000;

function normPlan(v) {
  const m = Number(v);
  return EYE_PLANS[m] ? m : 45;
}

function restMin(plan) {
  return EYE_PLANS[normPlan(plan)];
}

function intervalMs(plan, override) {
  const o = Number(override);
  if (Number.isFinite(o) && o > 0) return o;
  return normPlan(plan) * 60000;
}

function restMs(plan, override) {
  const o = Number(override);
  if (Number.isFinite(o) && o > 0) return o;
  return restMin(plan) * 60000;
}

/* 下次该在什么时候弹眼保健操。
 * prevNext：上次算好的时间点（落盘，重启后继续算而不是重新计一整轮）
 * 返回 { dueAt, overdue }，overdue=true 表示已经错过了本该休息的时间。 */
function nextDue(prevNext, now, interval, grace) {
  const t = Number(now) || Date.now();
  const span = Number(interval) > 0 ? Number(interval) : 45 * 60000;
  const g = Number(grace) > 0 ? Number(grace) : OVERDUE_GRACE_MS;
  const prev = Number(prevNext);
  if (Number.isFinite(prev) && prev > 0) {
    if (prev > t) {
      // 正常：还没到点；顺带兜住被人为改大/时钟回拨的异常值
      return { dueAt: Math.min(prev, t + span), overdue: false };
    }
    // 已经到点（关机 / 锁屏期间错过）→ 宽限一下，别一开机就全屏
    return { dueAt: t + g, overdue: true };
  }
  return { dueAt: t + span, overdue: false };
}

module.exports = {
  EYE_PLANS,
  OVERDUE_GRACE_MS,
  normPlan,
  restMin,
  intervalMs,
  restMs,
  nextDue,
};

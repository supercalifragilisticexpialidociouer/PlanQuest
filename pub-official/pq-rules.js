/* pq-rules.js —— 规则集市（Rule Market）三端同源纯逻辑，无 DOM
 *
 * 产品口径（规则是 JSON 配置，不是代码；编辑器是积木式，不是填 JSON）：
 *  1. 规则 = 条件(condition) + 动作(action) + 优先级(priority) + 冷却(cooldownMin)。
 *     条件与动作都是有限枚举类型 + 参数对象，求值只读上下文，永不执行用户代码。
 *  2. 条件类型：afterTime / beforeTime / timeWindow / incomplete / allDone /
 *     streak / weekday / pomodoro / pointsBelow / and（组合）。
 *  3. 动作类型：nudge(催促) / praise(表扬) / speak(说一句) / mood(换心情) / log(写档案)。
 *  4. 求值 evalRules(rules, ctx, now)：条件命中且过了冷却 → 触发；
 *     同一轮多条触发时按 priority 降序，只放行最高优先级，其余记入 suppressed（运行时仲裁）。
 *  5. 冲突检测 detectConflicts(rules, candidate)：解析每条规则的"时间约束"为当日
 *     分钟区间，重叠即冲突；返回冲突明细 + 谁优先（保存时提示用户）。
 *  6. 导出/导入：PQRULES 文件格式（magic+version+rules），字段逐个白名单清洗，
 *     越界值截断——别人的规则包永远不可能塞进恶意内容。
 *
 * 供 src/main.js（桌面求值巡检）与 web/core + api-bridge（网页/手机求值）共用。
 */
(function (root, factory) {
  var mod = factory();
  if (typeof module === 'object' && module.exports) module.exports = mod;
  if (root) root.PQRules = mod;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  'use strict';

  var MAGIC = 'PQRULES';
  var VERSION = 1;

  var CONDITION_TYPES = ['afterTime', 'beforeTime', 'timeWindow', 'incomplete',
    'allDone', 'streak', 'weekday', 'pomodoro', 'pointsBelow', 'pointsAbove', 'and'];
  var ACTION_TYPES = ['nudge', 'praise', 'speak', 'mood', 'log'];
  var TONES = ['暴躁', '温柔', '损友', '教官', '傲娇'];
  var MOODS = ['idle', 'happy', 'disappointed', 'angry', 'sad'];

  /* ---------- 小工具 ---------- */

  function clamp(n, lo, hi) { n = Number(n); if (!isFinite(n)) n = lo; return Math.min(hi, Math.max(lo, n)); }

  function str(v, max) { return String(v == null ? '' : v).slice(0, max); }

  function hmToMin(hm) {
    var m = /^(\d{1,2}):(\d{2})$/.exec(String(hm || ''));
    if (!m) return null;
    var h = +m[1], mm = +m[2];
    if (h > 23 || mm > 59) return null;   /* 严格校验：非法时间直接拒绝，不悄悄截断 */
    return h * 60 + mm;
  }

  function minToHm(min) {
    min = ((Math.round(min) % 1440) + 1440) % 1440;
    return String(Math.floor(min / 60)).padStart(2, '0') + ':' + String(min % 60).padStart(2, '0');
  }

  function uid() {
    return 'r_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  /* ---------- 规则清洗（白名单，导入/编辑共用） ---------- */

  function cleanCondition(c) {
    if (!c || CONDITION_TYPES.indexOf(c.type) < 0) return null;
    var p = c.params || {};
    switch (c.type) {
      case 'afterTime':
      case 'beforeTime': {
        var t = hmToMin(p.time);
        if (t == null) return null;
        return { type: c.type, params: { time: p.time, _min: t } };
      }
      case 'timeWindow': {
        var s = hmToMin(p.start), e = hmToMin(p.end);
        if (s == null || e == null || s === e) return null;
        return { type: c.type, params: { start: p.start, end: p.end, _s: s, _e: e } };
      }
      case 'incomplete':
        return {
          type: 'incomplete',
          params: {
            by: hmToMin(p.by) != null ? p.by : null,
            _by: hmToMin(p.by),
            threshold: clamp(p.threshold, 1, 50),
          },
        };
      case 'allDone':
        return { type: 'allDone', params: {} };
      case 'streak':
        return {
          type: 'streak',
          params: { days: clamp(p.days, 1, 365), mode: p.mode === 'lost' ? 'lost' : 'reach' },
        };
      case 'weekday': {
        var days = Array.isArray(p.days) ? p.days.map(function (d) { return clamp(d, 0, 6); })
          .filter(function (d, i, a) { return a.indexOf(d) === i; }) : [];
        if (!days.length) return null;
        return { type: 'weekday', params: { days: days } };
      }
      case 'pomodoro':
        return {
          type: 'pomodoro',
          params: { min: clamp(p.min, 0, 99), max: clamp(p.max, 0, 99) },
        };
      case 'pointsBelow':
        return { type: 'pointsBelow', params: { points: clamp(p.points, 1, 999) } };
      case 'pointsAbove':
        return { type: 'pointsAbove', params: { points: clamp(p.points, 1, 999) } };
      case 'and': {
        var list = (Array.isArray(p.list) ? p.list : []).map(cleanCondition).filter(Boolean);
        if (!list.length) return null;
        if (list.length === 1) return list[0];
        return { type: 'and', params: { list: list.slice(0, 4) } };
      }
    }
    return null;
  }

  function cleanAction(a) {
    if (!a || ACTION_TYPES.indexOf(a.type) < 0) return null;
    var p = a.params || {};
    switch (a.type) {
      case 'nudge':
        return {
          type: 'nudge',
          params: {
            message: str(p.message, 160) || '该干活了。',
            tone: TONES.indexOf(p.tone) >= 0 ? p.tone : '暴躁',
            intervalMin: clamp(p.intervalMin, 5, 240),
          },
        };
      case 'praise':
        return { type: 'praise', params: { message: str(p.message, 160) || '干得漂亮。' } };
      case 'speak':
        return { type: 'speak', params: { message: str(p.message, 160), tone: TONES.indexOf(p.tone) >= 0 ? p.tone : '损友' } };
      case 'mood':
        return { type: 'mood', params: { mood: MOODS.indexOf(p.mood) >= 0 ? p.mood : 'idle' } };
      case 'log':
        return { type: 'log', params: { text: str(p.text, 120) } };
    }
    return null;
  }

  function cleanRule(r) {
    if (!r || typeof r !== 'object') return null;
    var cond = cleanCondition(r.condition);
    var act = cleanAction(r.action);
    if (!cond || !act) return null;
    return {
      id: /^r_[a-z0-9]{4,20}$/.test(String(r.id)) ? r.id : uid(),
      name: str(r.name, 40) || '未命名规则',
      desc: str(r.desc, 120),
      author: str(r.author, 24) || '刺友',
      tags: Array.isArray(r.tags) ? r.tags.slice(0, 4).map(function (t) { return str(t, 10); }) : [],
      enabled: r.enabled !== false,
      priority: clamp(r.priority, 1, 100),
      cooldownMin: clamp(r.cooldownMin, 1, 720),
      builtin: false,
      condition: cond,
      action: act,
    };
  }

  /* ---------- 上下文 ---------- */

  /* ctx: { minute(0-1439), dow(0-6), streak, due(今日应做数), done(今日完成数),
   *       incomplete, pomodoro, points } —— 缺的按 0 兜底 */
  function buildCtx(partial) {
    var c = partial || {};
    return {
      minute: clamp(c.minute, 0, 1439),
      dow: clamp(c.dow, 0, 6),
      streak: clamp(c.streak, 0, 9999),
      due: clamp(c.due, 0, 999),
      done: clamp(c.done, 0, 999),
      incomplete: c.incomplete != null ? clamp(c.incomplete, 0, 999) : Math.max(0, clamp(c.due, 0, 999) - clamp(c.done, 0, 999)),
      pomodoro: clamp(c.pomodoro, 0, 99),
      points: clamp(c.points, 0, 9999),
    };
  }

  function condMatch(c, ctx) {
    switch (c.type) {
      case 'afterTime': return ctx.minute >= c.params._min;
      case 'beforeTime': return ctx.minute <= c.params._min;
      case 'timeWindow': return ctx.minute >= c.params._s && ctx.minute <= c.params._e;
      case 'incomplete':
        if (c.params._by != null && ctx.minute < c.params._by) return false;
        return ctx.incomplete >= c.params.threshold;
      case 'allDone': return ctx.due > 0 && ctx.incomplete === 0;
      case 'streak': return c.params.mode === 'lost' ? false : ctx.streak >= c.params.days;
      case 'weekday': return c.params.days.indexOf(ctx.dow) >= 0;
      case 'pomodoro': return ctx.pomodoro >= c.params.min && ctx.pomodoro <= c.params.max;
      case 'pointsBelow': return ctx.points < c.params.points;
      case 'pointsAbove': return ctx.points >= c.params.points;
      case 'and': return c.params.list.every(function (x) { return condMatch(x, ctx); });
    }
    return false;
  }

  /* streakLost 需要历史（昨天有安排但没完成），运行时单独判断 */
  function matchRule(rule, ctx, extra) {
    if (!rule || rule.enabled === false) return false;
    /* 断签需要历史信息（昨天有安排但没完成），不走普通条件求值 */
    if (rule.condition.type === 'streak' && rule.condition.params.mode === 'lost') {
      return !!(extra && extra.streakLost);
    }
    if (!condMatch(rule.condition, ctx)) return false;
    return true;
  }

  /* 求值：返回 { fired:[{rule, action}], suppressed:[{rule, by}] }
   * 仲裁口径与冲突检测一致：强制类动作（nudge/speak/mood）同一轮只放行最高优先级，
   * 其余强制动作被压制；praise/log 不互斥，各自放行最高优先级。
   * lastFired: { ruleId: timestamp } 由调用方持久化。 */
  function isForce(action) {
    return !!action && (action.type === 'nudge' || action.type === 'speak' || action.type === 'mood');
  }

  function evalRules(rules, ctxPartial, now, lastFired) {
    var ctx = buildCtx(ctxPartial);
    var hits = (Array.isArray(rules) ? rules : [])
      .filter(function (r) { return matchRule(r, ctx, ctxPartial || {}); })
      .filter(function (r) {
        var last = (lastFired || {})[r.id] || 0;
        return now - last >= r.cooldownMin * 60 * 1000;
      });
    hits.sort(function (a, b) { return b.priority - a.priority || (a.id < b.id ? -1 : 1); });
    var fired = [], suppressed = [];
    var forceWinner = null, softWinner = null;
    hits.forEach(function (r) {
      if (isForce(r.action)) {
        if (!forceWinner) { forceWinner = r; fired.push({ rule: r, action: r.action }); }
        else suppressed.push({ rule: r, by: forceWinner.name });
      } else {
        if (!softWinner) { softWinner = r; fired.push({ rule: r, action: r.action }); }
        else suppressed.push({ rule: r, by: softWinner.name });
      }
    });
    return { fired: fired, suppressed: suppressed };
  }

  /* ---------- 冲突检测：时间约束 → 当日分钟区间 ---------- */

  /* 返回 [[startMin,endMin],...]；全天规则返回 [[0,1439]]；无时间概念返回 [] */
  function timeRangesOf(rule) {
    if (!rule) return [];
    var ranges = [];
    function fromCond(c) {
      if (!c) return;
      switch (c.type) {
        case 'afterTime': ranges.push([c.params._min, 1439]); break;
        case 'beforeTime': ranges.push([0, c.params._min]); break;
        case 'timeWindow': ranges.push([Math.min(c.params._s, c.params._e), Math.max(c.params._s, c.params._e)]); break;
        case 'incomplete':
          if (c.params._by != null) ranges.push([c.params._by, 1439]);
          else ranges.push([0, 1439]);
          break;
        case 'allDone': ranges.push([0, 1439]); break;
        case 'and': c.params.list.forEach(fromCond); break;
      }
    }
    fromCond(rule.condition);
    if (!ranges.length) ranges.push([0, 1439]);
    return ranges;
  }

  function rangesOverlap(a, b) {
    return a[0] <= b[1] && b[0] <= a[1];
  }

  /* candidate 与 rules 里已启用的规则比较；只在动作都是"催促类"(nudge/speak/mood)时才算真冲突
   * ——一个催促 + 一个表扬同时段不算冲突（情绪不同路，可共存）。 */
  function detectConflicts(rules, candidate) {
    var out = [];
    var cand = cleanRule(candidate) || candidate;
    if (!cand) return out;
    var candForce = cand.action && (cand.action.type === 'nudge' || cand.action.type === 'speak' || cand.action.type === 'mood');
    /* 只有强制类（抢同一情绪出口）才算冲突；praise/log 永远不冲突 */
    if (!candForce) return out;
    var candRanges = timeRangesOf(cand);
    (Array.isArray(rules) ? rules : []).forEach(function (r) {
      if (!r || !r.enabled || r.id === cand.id) return;
      var rForce = r.action && (r.action.type === 'nudge' || r.action.type === 'speak' || r.action.type === 'mood');
      if (candForce !== rForce) return;
      var overlapped = timeRangesOf(r).some(function (ra) {
        return candRanges.some(function (rb) { return rangesOverlap(ra, rb); });
      });
      if (overlapped) {
        out.push({
          withRule: { id: r.id, name: r.name, priority: r.priority },
          overlapLabel: overlapLabel(candRanges, timeRangesOf(r)),
          higher: r.priority > cand.priority ? r.name : (r.priority < cand.priority ? cand.name : null),
        });
      }
    });
    return out;
  }

  function overlapLabel(a, b) {
    var s = Math.max(a[0][0], b[0][0]);
    var e = Math.min(a[0][1], b[0][1]);
    var rest = a.concat(b).some(function (r) { return rangesOverlap(r, [s, e]) === false; });
    return minToHm(s) + ' – ' + minToHm(e) + (rest ? ' 等时段' : '');
  }

  /* ---------- 导出 / 导入 ---------- */

  function exportPack(rules, meta) {
    var list = (Array.isArray(rules) ? rules : []).map(cleanRule).filter(Boolean);
    return {
      magic: MAGIC,
      version: VERSION,
      name: str(meta && meta.name, 40) || '我的规则包',
      desc: str(meta && meta.desc, 160),
      author: str(meta && meta.author, 24) || '刺友',
      exportedAt: new Date().toISOString().slice(0, 10),
      rules: list,
    };
  }

  /* 返回 { ok, rules:[...], meta } —— 逐条白名单清洗，坏条目直接丢弃不炸 */
  function importPack(raw) {
    var data = raw;
    if (typeof raw === 'string') {
      try { data = JSON.parse(raw); } catch (e) { return { ok: false, reason: '不是合法的 JSON 文件。' }; }
    }
    if (!data || typeof data !== 'object') return { ok: false, reason: '文件内容为空。' };
    if (data.magic !== MAGIC) return { ok: false, reason: '不是 PlanQuest 规则包（缺少 PQRULES 标识）。' };
    if (Number(data.version) > VERSION) return { ok: false, reason: '规则包版本更新，请先升级软件。' };
    var list = (Array.isArray(data.rules) ? data.rules : []).slice(0, 100)
      .map(cleanRule).filter(Boolean)
      .map(function (r) { return Object.assign({}, r, { id: uid(), enabled: true }); });
    if (!list.length) return { ok: false, reason: '规则包里没有可用规则。' };
    return {
      ok: true,
      rules: list,
      meta: { name: str(data.name, 40), desc: str(data.desc, 160), author: str(data.author, 24) },
    };
  }

  return {
    MAGIC: MAGIC, VERSION: VERSION,
    CONDITION_TYPES: CONDITION_TYPES, ACTION_TYPES: ACTION_TYPES, TONES: TONES, MOODS: MOODS,
    hmToMin: hmToMin, minToHm: minToHm, uid: uid,
    cleanRule: cleanRule, cleanCondition: cleanCondition, cleanAction: cleanAction,
    buildCtx: buildCtx, matchRule: matchRule, evalRules: evalRules,
    timeRangesOf: timeRangesOf, detectConflicts: detectConflicts,
    exportPack: exportPack, importPack: importPack,
  };
});

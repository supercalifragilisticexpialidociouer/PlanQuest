/* pq-scheduler.js —— 更迭算法 v5.8 / 智能排表引擎
 *
 * 同时落实两份规格：
 *   A. L0–L5 全景管线（依赖闭包 / 风险密度 / 依赖闭合 / A*或贪心 / 校验修复 / 理由）
 *   B. plan(tasks, slots, config) 主流程伪代码（retry + excluded + trimToCapacity + fallbackPlan）
 *
 * v5.7 的 PQAdaptive.plan() 保持原接口不动。本模块通过
 * window.api.planDraft(tasks, ctx) / scheduleDraft 暴露给按钮版与对话版共用。
 *
 * 时间口径：内部统一「相对规划原点的分钟数」。deadline 支持数字、'+2d'/'+3h'/'+15m'、
 * ISO 字符串（需 ctx.originDate）。duration 默认分钟；estimate_hours 按小时换算。
 * 纯逻辑、无 DOM，五端（Web/PWA/Android/Electron/Tauri）同源。
 */
(function (root, factory) {
  var mod = factory();
  if (typeof module === 'object' && module.exports) module.exports = mod;
  if (root) root.PQScheduler = mod;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  'use strict';

  var VERSION = 'v5.8-scheduler';
  var DAY = 1440;

  function num(v, d) { var n = Number(v); return isFinite(n) ? n : (d === undefined ? 0 : d); }
  function clamp(n, lo, hi) { return Math.min(hi, Math.max(lo, n)); }
  function text(v) { return v == null ? '' : String(v); }
  function idOf(t) { return text(t && t.id) || text(t && t.title); }
  function round2(n) { return Math.round(num(n, 0) * 100) / 100; }

  /* 新伪代码字段名 alpha_type / parallel_limit / buffer_ratio / max_retry 与旧别名互通 */
  function normalizeConfig(ctx) {
    var c = Object.assign({}, ctx || {});
    c.alphaByType = c.alphaByType || c.alpha_type || {};
    c.alpha_type = c.alphaByType;
    c.alphaDefault = num(c.alphaDefault != null ? c.alphaDefault : c.alpha_default, 1.2);
    c.alpha_default = c.alphaDefault;
    c.bufferRatio = clamp(num(c.buffer_ratio != null ? c.buffer_ratio : c.bufferRatio, 0.15), 0, 1);
    c.buffer_ratio = c.bufferRatio;
    c.maxRepairs = clamp(Math.floor(num(c.max_retry != null ? c.max_retry : c.maxRepairs, 2)), 0, 5);
    c.max_retry = c.maxRepairs;
    c.parallelism = Math.max(1, Math.floor(num(c.parallel_limit != null ? c.parallel_limit : c.parallelism, 1)));
    c.parallel_limit = c.parallelism;
    return c;
  }

  function originOf(ctx) { return num(ctx.origin != null ? ctx.origin : ctx.now, 0); }

  function toMin(v, ctx) {
    var origin = originOf(ctx);
    if (v == null || v === '') return origin;
    if (typeof v === 'number') return isFinite(v) ? v : origin;
    var s = text(v).trim();
    var m = /^\+(\d+(?:\.\d+)?)d$/i.exec(s);
    if (m) return origin + Number(m[1]) * DAY;
    m = /^\+(\d+(?:\.\d+)?)h$/i.exec(s);
    if (m) return origin + Number(m[1]) * 60;
    m = /^\+(\d+(?:\.\d+)?)m$/i.exec(s);
    if (m) return origin + Number(m[1]);
    var ts = Date.parse(s);
    if (isFinite(ts)) {
      var ots = ctx.originDate ? Date.parse(ctx.originDate) : Date.parse('1970-01-01T00:00:00');
      if (isFinite(ots)) return (ts - ots) / 60000;
    }
    return origin;
  }

  function daysUntil(deadlineMin, ctx) {
    if (deadlineMin == null) return null;
    return (deadlineMin - originOf(ctx)) / DAY;
  }

  /* ---------------- L1 ---------------- */

  function expandDeps(tasks) {
    var list = tasks || [];
    var map = {};
    list.forEach(function (t) { var id = idOf(t); if (id) map[id] = t; });
    var memo = {};
    function closure(id, visiting) {
      if (memo[id]) return memo[id];
      if (visiting[id]) throw new Error('依赖成环: ' + id);
      visiting[id] = 1;
      var t = map[id] || {}, all = {};
      (t.deps || []).forEach(function (d) { all[d] = 1; });
      Object.keys(all).forEach(function (d) {
        if (!map[d]) return; /* 缺失前置不进闭包，交给上层标记 */
        closure(d, visiting).forEach(function (x) { all[x] = 1; });
      });
      delete visiting[id];
      memo[id] = Object.keys(all);
      return memo[id];
    }
    return list.map(function (t) {
      return Object.assign({}, t, { depsAll: closure(idOf(t), {}) });
    });
  }

  function alphaFor(t, c) {
    if (t.type && c.alpha_type && c.alpha_type[t.type] != null) {
      return Math.max(0.2, num(c.alpha_type[t.type], 1.2));
    }
    var hist = (c.history || {})[t.type];
    if (hist && num(hist.estimated, 0) > 0) {
      return clamp(num(hist.actual, 0) / num(hist.estimated, 1), 0.2, 4);
    }
    return Math.max(0.2, num(c.alphaDefault, 1.2));
  }

  function durationOf(t, c) {
    var d = Number(t.duration);
    if (!isFinite(d)) {
      var h = Number(t.estimate_hours != null ? t.estimate_hours : t.duration_hours);
      d = isFinite(h) ? h * 60 : 60;
    }
    return Math.max(1, Math.round(d * alphaFor(t, c)));
  }

  function preprocess(tasks, ctx) {
    var c = normalizeConfig(ctx);
    var result = { ok: true, tasks: [], cycles: [], missingDeps: [] };
    var expanded;
    try {
      expanded = expandDeps(tasks || []);
    } catch (e) {
      result.ok = false;
      result.reason = String(e && e.message || e);
      result.cycles.push(result.reason.replace(/^依赖成环:\s*/, ''));
      return result;
    }
    var ids = {};
    expanded.forEach(function (t) { ids[idOf(t)] = 1; });
    result.tasks = expanded.map(function (t) {
      var assessed = t.task_risk != null && isFinite(Number(t.task_risk));
      var risk = assessed ? clamp(num(t.task_risk, 0.5), 0, 1) : 0.5;
      var progress = clamp(num(t.progress, 0), 0, 1);
      (t.depsAll || []).forEach(function (d) {
        if (!ids[d] && result.missingDeps.indexOf(d) < 0) result.missingDeps.push(d);
      });
      var hasDeadline = t.deadline != null || c.defaultDeadline != null;
      var deadlineMin = hasDeadline ? toMin(t.deadline != null ? t.deadline : c.defaultDeadline, c) : null;
      var days = daysUntil(deadlineMin, c);
      var urgency = days == null ? 0.3 : clamp(1 - days / 14, 0, 1);
      return Object.assign({}, t, {
        durationAdj: durationOf(t, c),
        riskAssessed: assessed,
        effectiveRisk: risk * (1 - progress),
        deadlineMin: deadlineMin,
        urgency: urgency,
        stars: num(t.stars, 0),
      });
    });
    return result;
  }

  /* ---------------- L2 ---------------- */

  function deadlineCmp(a, b) {
    var da = a && a.deadlineMin, db = b && b.deadlineMin;
    if (da == null && db == null) return 0;
    if (da == null) return 1;
    if (db == null) return -1;
    return da - db;
  }

  function selectTasks(prepared, capacity, ctx, forcedExclude) {
    var c = normalizeConfig(ctx);
    var cap = Math.max(0, num(capacity, 0));
    var banned = forcedExclude || {};
    var scored = prepared.filter(function (t) {
      return t.enabled !== false && !t.temp && !banned[idOf(t)];
    }).map(function (t) {
      var density = t.effectiveRisk / Math.max(1, t.durationAdj);
      return Object.assign({}, t, {
        riskDensity: density,
        priority: t.effectiveRisk * (t.urgency != null ? t.urgency : 0.3),
      });
    }).sort(function (a, b) {
      return (b.riskDensity - a.riskDensity) || deadlineCmp(a, b) || text(idOf(a)).localeCompare(text(idOf(b)));
    });
    var picked = [], inSet = {}, used = 0, excluded = [];
    scored.forEach(function (t) {
      var need = [], seen = {};
      (t.depsAll || []).forEach(function (d) {
        if (inSet[d] || seen[d]) return;
        seen[d] = 1;
        var dep = scored.concat(prepared).find(function (x) { return idOf(x) === d; });
        if (!dep) { excluded.push({ id: idOf(t), reason: '前置任务不存在: ' + d }); return; }
        need.push(dep);
      });
      var add = need.concat([t]).filter(function (x) { return !inSet[idOf(x)]; });
      var cost = add.reduce(function (s, x) { return s + num(x.durationAdj, 0); }, 0);
      if (used + cost > cap) {
        excluded.push({ id: idOf(t), reason: need.length ? '依赖闭合后超出容量，前置任务一并计入' : '超出可用容量' });
        return;
      }
      add.forEach(function (x) {
        if (inSet[idOf(x)]) return;
        picked.push(x); inSet[idOf(x)] = 1; used += num(x.durationAdj, 0);
      });
    });
    return { selected: picked, excluded: excluded, used: used, capacity: cap };
  }

  function closeUnderDeps(picked, allTasks) {
    var map = {};
    (allTasks || []).forEach(function (t) { map[idOf(t)] = t; });
    var ids = {}, queue = [], source = {};
    (picked || []).forEach(function (t) {
      var id = idOf(t);
      source[id] = t; /* 保留 L2 算出的 priority / riskDensity，不被 allTasks 覆盖 */
      if (!ids[id]) { ids[id] = 1; queue.push(id); }
    });
    while (queue.length) {
      var id = queue.pop(), t = map[id];
      if (!t) continue;
      (t.depsAll || []).forEach(function (d) {
        if (ids[d] || !map[d]) return;
        ids[d] = 1; queue.push(d);
      });
    }
    return Object.keys(ids).map(function (id) { return source[id] || map[id]; }).filter(Boolean);
  }

  function totalDuration(tasks) {
    return (tasks || []).reduce(function (s, t) { return s + num(t.durationAdj, 1); }, 0);
  }

  function trimToCapacity(tasks, capacity) {
    var cap = Math.max(0, num(capacity, 0));
    var result = (tasks || []).slice();
    var removed = [];
    var sorted = result.slice().sort(function (a, b) {
      return (num(a.riskDensity, 0) - num(b.riskDensity, 0)) || text(idOf(a)).localeCompare(text(idOf(b)));
    });
    var guard = 0;
    while (totalDuration(result) > cap && sorted.length && guard++ < 200) {
      var victim = sorted.shift();
      result = result.filter(function (t) { return t !== victim; });
      removed.push(victim);
    }
    return { tasks: result, removed: removed };
  }

  /* ---------------- L3 ---------------- */

  function normalizeSlots(slots, c) {
    return (slots || []).map(function (s) {
      return {
        start: toMin(s.start, c),
        end: toMin(s.end != null ? s.end : (num(s.start, 0) + 480), c),
        capacity: Math.max(0, Math.min(c.parallelism, Math.floor(num(s.capacity, 1)))),
      };
    }).filter(function (s) { return s.end > s.start && s.capacity > 0; })
      .sort(function (a, b) { return a.start - b.start; });
  }

  function buildSlots(ctx) {
    var c = normalizeConfig(ctx);
    if (Array.isArray(c.slots) && c.slots.length) return normalizeSlots(c.slots, c);
    var w = c.window || {};
    var start = toMin(w.start != null ? w.start : 540, c);
    var end = toMin(w.end != null ? w.end : 1080, c);
    var days = Math.max(1, Math.floor(num(c.days, 1)));
    var out = [];
    for (var i = 0; i < days; i++) {
      out.push({ start: start + i * DAY, end: end + i * DAY, capacity: c.parallelism });
    }
    return out;
  }

  function capacityOf(slots) {
    return (slots || []).reduce(function (s, x) { return s + (x.end - x.start) * x.capacity; }, 0);
  }

  function slotCapacity(slots, start) {
    for (var i = 0; i < slots.length; i++) {
      if (start >= slots[i].start && start < slots[i].end) return slots[i].capacity;
    }
    return 0;
  }

  function fits(occupancy, start, end, capacity) {
    var points = [start];
    occupancy.forEach(function (o) { if (o.start > start && o.start < end) points.push(o.start); });
    for (var i = 0; i < points.length; i++) {
      var p = points[i], n = 1;
      occupancy.forEach(function (o) { if (o.start <= p && o.end > p) n++; });
      if (n > capacity) return false;
    }
    return true;
  }

  function earliestFit(slots, duration, notBefore, deadline, occupancy, ctx, ignoreDeadline) {
    var c = normalizeConfig(ctx);
    var buf = Math.round(duration * c.bufferRatio);
    for (var i = 0; i < slots.length; i++) {
      var s = slots[i];
      var first = Math.max(s.start, num(notBefore, 0));
      /* 槽首被占时跳到占用结束处再试，避免误判「无槽」。 */
      var candidates = [first];
      occupancy.forEach(function (o) {
        if (o.end > first && o.end < s.end) candidates.push(Math.max(first, o.end));
      });
      candidates.sort(function (a, b) { return a - b; });
      for (var j = 0; j < candidates.length; j++) {
        var start = candidates[j], end = start + duration + buf;
        if (end > s.end) continue;
        if (!ignoreDeadline && deadline != null && end > deadline) continue;
        if (fits(occupancy, start, end, s.capacity)) {
          return { slot: s, start: start, end: start + duration, occupyEnd: end };
        }
      }
    }
    return null;
  }

  function placedMap(placements) {
    var m = {};
    (placements || []).forEach(function (p) { m[idOf(p)] = p; });
    return m;
  }

  function depsEnd(t, placed) {
    var end = 0;
    (t.depsAll || []).forEach(function (d) { if (placed[d]) end = Math.max(end, placed[d].end); });
    return end;
  }

  function depsReady(t, placed) {
    return (t.depsAll || []).every(function (d) { return !!placed[d]; });
  }

  function byPriority(a, b) {
    return (num(b.priority, 0) - num(a.priority, 0)) || deadlineCmp(a, b) || text(idOf(a)).localeCompare(text(idOf(b)));
  }

  function greedySchedule(tasks, slots, ctx, opts) {
    var c = normalizeConfig(ctx), o = opts || {};
    var sorted = (tasks || []).slice().sort(byPriority);
    var placements = [], occup = [], byId = {};
    var changed = true, guard = 0;
    while (changed && guard++ < sorted.length + 2) {
      changed = false;
      for (var i = 0; i < sorted.length; i++) {
        var t = sorted[i], id = idOf(t);
        if (byId[id] || (!o.ignoreDeps && !depsReady(t, placedMap(placements)))) continue;
        var slot = earliestFit(slots, t.durationAdj,
          o.ignoreDeps ? 0 : depsEnd(t, placedMap(placements)),
          t.deadlineMin, occup, c, !!o.ignoreDeadline);
        if (!slot) continue;
        var p = { id: id, title: t.title || '', start: slot.start, end: slot.end, task: t };
        placements.push(p); occup.push({ start: slot.start, end: slot.occupyEnd }); byId[id] = p;
        changed = true;
      }
    }
    return { placements: placements, unscheduled: [], engine: 'greedy' };
  }

  function astarSchedule(tasks, slots, ctx) {
    var c = normalizeConfig(ctx), list = (tasks || []).slice();
    if (list.length > Math.max(1, Math.floor(num(c.astarMaxTasks, 20)))) {
      var g = greedySchedule(list, slots, c, {});
      g.fallbackReason = '任务数超过 A* 上限';
      return g;
    }
    var open = [{ placed: [], g: 0, h: 0, cursor: 0 }];
    var seen = {}, best = null, nodes = 0;
    var limit = Math.max(100, Math.floor(num(c.astarNodeLimit, 20000)));
    while (open.length && nodes++ < limit) {
      open.sort(function (a, b) { return ((a.g + a.h) - (b.g + b.h)) || (b.g - a.g); });
      var st = open.shift();
      var key = st.placed.map(function (p) { return p.id; }).sort().join(',') + '|' + st.cursor;
      if (seen[key] !== undefined && seen[key] <= st.g) continue;
      seen[key] = st.g;
      if (st.placed.length === list.length) { if (!best || st.g < best.g) best = st; continue; }
      var placed = placedMap(st.placed);
      var occup = st.placed.map(function (p) { return { start: p.start, end: p.occupyEnd }; });
      var expanded = {};
      for (var i = 0; i < list.length; i++) {
        var t = list[i], id = idOf(t);
        if (placed[id] || !depsReady(t, placed)) continue;
        var sig = text(t.type) + '|' + t.durationAdj;
        if (expanded[sig]) continue; /* 对称剪枝 */
        expanded[sig] = 1;
        var slot = earliestFit(slots, t.durationAdj, depsEnd(t, placed), t.deadlineMin, occup, c, false);
        if (!slot) continue; /* 截止违反剪枝 */
        var delay = Math.max(0, slot.end - t.deadlineMin) / 60;
        var gap = Math.max(0, slot.start - st.cursor) / 60 * 0.05;
        open.push({
          placed: st.placed.concat([{
            id: id, title: t.title || '', start: slot.start, end: slot.end,
            occupyEnd: slot.occupyEnd, task: t,
          }]),
          g: st.g + delay + gap, h: 0, cursor: Math.max(st.cursor, slot.end),
        });
      }
    }
    if (!best) {
      var gf = greedySchedule(list, slots, c, {});
      gf.fallbackReason = 'A* 在节点上限内未找到可行解';
      return gf;
    }
    return { placements: best.placed, unscheduled: [], engine: 'astar', nodes: nodes };
  }

  function schedule(tasks, slots, ctx) {
    var c = normalizeConfig(ctx), engine = c.engine || 'auto';
    if (engine === 'astar' || (engine === 'auto' && tasks.length <= 8)) return astarSchedule(tasks, slots, c);
    return greedySchedule(tasks, slots, c, {});
  }

  /* ---------------- L4 ---------------- */

  function violations(placements, tasks, slots, ctx) {
    var out = [], placed = placedMap(placements), byId = {};
    (tasks || []).forEach(function (t) { byId[idOf(t)] = t; });
    (tasks || []).forEach(function (t) {
      var id = idOf(t);
      if (!placed[id]) {
        out.push({ taskId: id, reason: '未排入草案' });
        return;
      }
      (t.depsAll || []).forEach(function (d) {
        if (!placed[d]) out.push({ taskId: id, reason: '依赖未排: ' + d });
        else if (placed[d].end > placed[id].start) out.push({ taskId: id, reason: '依赖时序错误: ' + d });
      });
      if (t.deadlineMin != null && placed[id].end > t.deadlineMin) {
        out.push({ taskId: id, reason: '超截止' });
      }
      var cap = slotCapacity(slots, placed[id].start), n = 1;
      placements.forEach(function (q) {
        if (q !== placed[id] && q.start <= placed[id].start && q.end > placed[id].start) n++;
      });
      if (cap && n > cap) out.push({ taskId: 'overlap@' + placed[id].start, reason: '并行超限' });
    });
    return out;
  }

  /* 对外兼容旧名 validate */
  function validate(placements, tasks, slots, ctx) { return violations(placements, tasks, slots, ctx); }

  /* ---------------- L5 ---------------- */

  function explain(t, placed, selected, ctx, all) {
    var c = normalizeConfig(ctx), parts = [];
    if (num(t.effectiveRisk, 0) >= 0.6) parts.push('风险高（' + round2(t.effectiveRisk) + '）');
    var d = daysUntil(t.deadlineMin, c);
    if (d != null && d <= 2) parts.push('临近截止');
    var deps = (all || selected || []).filter(function (x) {
      return (x.depsAll || []).indexOf(idOf(t)) >= 0;
    }).map(function (x) { return x.title || idOf(x); });
    if (deps.length) parts.push('是「' + deps[0] + '」的前置');
    var postpone = num(t.postponeCount, 0);
    if (postpone > 0) parts.push('曾推迟 ' + postpone + ' 次');
    if (c.previousDeferred && c.previousDeferred.indexOf(idOf(t)) >= 0) parts.push('上次没做成，这次排前面');
    if (!t.riskAssessed) parts.push('风险未评估，按默认 0.5');
    return parts.length ? parts.join('，') : '按优先级排入';
  }

  function buildOutput(result, tasks, ctx, reasonMap) {
    var c = normalizeConfig(ctx), map = {}, scheduled = {}, reasons = {};
    (tasks || []).forEach(function (t) { map[idOf(t)] = t; });
    (result || []).forEach(function (p) {
      scheduled[p.id] = { start: p.start, end: p.end };
      reasons[p.id] = explain(map[p.id] || {}, placedMap(result), tasks, c, tasks);
    });
    var unscheduled = (tasks || []).filter(function (t) { return !scheduled[idOf(t)]; }).map(function (t) {
      var id = idOf(t);
      return { taskId: id, reason: (reasonMap && reasonMap[id]) || '容量不足或依赖未满足' };
    });
    return { scheduled: scheduled, unscheduled: unscheduled, reasons: reasons };
  }

  function fallbackPlan(tasks, slots, ctx, reasonMap) {
    var c = normalizeConfig(ctx);
    var sorted = (tasks || []).slice().sort(function (a, b) {
      return deadlineCmp(a, b) || (num(b.priority, 0) - num(a.priority, 0)) || text(idOf(a)).localeCompare(text(idOf(b)));
    });
    var placed = [], occup = [];
    sorted.forEach(function (t) {
      var slot = earliestFit(slots, t.durationAdj, 0, null, occup, c, true);
      if (!slot) return;
      placed.push({ id: idOf(t), title: t.title || '', start: slot.start, end: slot.end, task: t });
      occup.push({ start: slot.start, end: slot.occupyEnd });
    });
    var out = buildOutput(placed, tasks, c, reasonMap);
    out.bestEffort = true;
    return out;
  }

  /* ---------------- 无解谈判（v1：把「容量不足」变成带代价的选项） ---------------- */

  function whatIf(tasks, slots, c) {
    return plan(tasks, slots, Object.assign({}, c, { noOptions: true }));
  }

  function negotiation(out, prep, slots, c) {
    if (c.noOptions) { if (!out.verdict) out.verdict = 'feasible'; return out; }
    var uns = out.unscheduled || [];
    if (!uns.length) { out.verdict = 'feasible'; return out; }
    var required = totalDuration(prep.tasks), available = capacityOf(slots);
    var deficit = Math.max(0, required - available);
    var dayCount = 0, days = {};
    slots.forEach(function (s) { days[Math.floor(s.start / DAY)] = 1; });
    dayCount = Math.max(1, Object.keys(days).length);
    var perDay = Math.max(1, available / dayCount);
    var gap = {
      required_hours: round2(required / 60), available_hours: round2(available / 60),
      deficit_hours: round2(deficit / 60), deficit_days: Math.ceil(deficit / perDay),
    };
    var options = [];

    /* A：砍低星任务——按 stars 升序，再按风险密度升序 */
    var kept = prep.tasks.slice();
    var drop = [], byStar = kept.slice().sort(function (a, b) {
      return (num(a.stars, 3) - num(b.stars, 3)) ||
        (num(a.riskDensity, 0) - num(b.riskDensity, 0)) || text(idOf(a)).localeCompare(text(idOf(b)));
    });
    for (var i = 0; i < byStar.length && totalDuration(kept) > available; i++) {
      var victim = byStar[i];
      if (kept.indexOf(victim) < 0) continue;
      kept = kept.filter(function (t) { return t !== victim; });
      drop.push(victim);
    }
    var simA = whatIf(kept, slots, c);
    options.push({
      id: 'A', action: 'drop_low_star',
      detail: '砍掉 ' + drop.map(idOf).join('/') + '（' + drop.map(function (t) { return num(t.stars, 0) + '星'; }).join('/') + '）',
      effect: '需求降至 ' + round2(totalDuration(kept) / 60) + ' 小时，可排入 ' + Object.keys(simA.scheduled).length + ' 项',
      cost: '放弃 ' + drop.length + ' 个低优先级任务',
    });

    /* B：延截止——只动没排进去的任务 */
    var addDays = Math.max(1, gap.deficit_days + 1);
    var extended = prep.tasks.map(function (t) {
      var hit = uns.some(function (x) { return x.taskId === idOf(t); });
      if (!hit || t.deadlineMin == null) return t;
      var next = t.deadlineMin + addDays * DAY;
      return Object.assign({}, t, { deadline: next, deadlineMin: next });
    });
    var simB = whatIf(extended, slots, c);
    options.push({
      id: 'B', action: 'extend_deadline',
      detail: '把 ' + uns.map(function (x) { return x.taskId; }).join('/') + ' 截止延到 ' + addDays + ' 天后',
      effect: '可排入 ' + Object.keys(simB.scheduled).length + ' 项',
      cost: '这些任务整体延期 ' + addDays + ' 天',
    });

    /* C：加产能——补一段等长时段，复用原排期器模拟 */
    var extraStart = slots.reduce(function (m, s) { return Math.max(m, s.end); }, originOf(c) + 540);
    var extraSlots = slots.concat([{ start: extraStart, end: extraStart + Math.max(1, deficit), capacity: c.parallelism }]);
    var simC = whatIf(prep.tasks, extraSlots, c);
    options.push({
      id: 'C', action: 'increase_capacity',
      detail: '增加 ' + gap.deficit_hours + ' 小时可用时段',
      effect: '可用升至 ' + round2(capacityOf(extraSlots) / 60) + ' 小时，可排入 ' + Object.keys(simC.scheduled).length + ' 项',
      cost: '平均每天多投入 ' + round2(deficit / dayCount / 60) + ' 小时',
    });

    out.verdict = 'infeasible';
    out.gap = gap;
    out.options = options;
    out.insight = '以当前产能，你需要 ' + gap.required_hours + ' 小时，可用 ' + gap.available_hours +
      ' 小时，缺口 ' + gap.deficit_hours + ' 小时。';
    return out;
  }

  /* ---------------- 主流程（伪代码 plan） ---------------- */

  function plan(tasks, slots, config) {
    var c = normalizeConfig(config);
    var prep = preprocess(tasks, c);
    if (!prep.ok) {
      return { ok: false, reason: prep.reason, cycles: prep.cycles, scheduled: {}, unscheduled: [], reasons: {} };
    }
    var slotList = normalizeSlots(slots && slots.length ? slots : buildSlots(c), c);
    var cap = Math.min(num(c.capacity, capacityOf(slotList)), capacityOf(slotList));
    var excluded = {}, retry = 0, reasonMap = {}, lastOutput = null;
    while (true) {
      var candidates = prep.tasks.filter(function (t) { return !excluded[idOf(t)]; });
      var sel = selectTasks(candidates, cap, c, {});
      sel.excluded.forEach(function (x) { reasonMap[x.id] = x.reason; });
      var selected = closeUnderDeps(sel.selected, prep.tasks);
      if (totalDuration(selected) > cap) {
        var trimmed = trimToCapacity(selected, cap);
        trimmed.removed.forEach(function (t) { reasonMap[idOf(t)] = '容量复查后裁剪'; });
        selected = closeUnderDeps(trimmed.tasks, prep.tasks);
        var guard = 0;
        while (totalDuration(selected) > cap && guard++ < 10) {
          trimmed = trimToCapacity(selected, cap);
          trimmed.removed.forEach(function (t) { reasonMap[idOf(t)] = '依赖闭合后仍超容量，裁剪'; });
          selected = closeUnderDeps(trimmed.tasks, prep.tasks);
        }
      }
      var result = schedule(selected, slotList, c);
      var vs = violations(result.placements, selected, slotList, c);
      lastOutput = buildOutput(result.placements, prep.tasks, c, reasonMap);
      lastOutput.violations = vs.slice();
      lastOutput.engine = result.engine;
      lastOutput.trace = {
        attempts: retry, capacity: cap, used: totalDuration(selected),
        selected: selected.map(function (t) { return idOf(t); }),
        astarNodes: result.nodes || 0, cycles: prep.cycles, missingDeps: prep.missingDeps,
        version: VERSION,
      };
      if (!vs.length) {
        /* 全被容量挡在门外 = 没有产出草案，按规格降级为尽力而为并标明原因 */
        if (prep.tasks.length && !Object.keys(lastOutput.scheduled).length) {
          var emptyFb = fallbackPlan(prep.tasks, slotList, c, reasonMap);
          emptyFb.violations = [];
          emptyFb.engine = 'greedy';
          emptyFb.trace = lastOutput.trace || {};
          emptyFb.trace.fallback = true;
          return negotiation(emptyFb, prep, slotList, c);
        }
        return negotiation(lastOutput, prep, slotList, c);
      }
      retry++;
      if (retry > c.max_retry) break;
      vs.forEach(function (v) {
        if (!v.taskId || text(v.taskId).indexOf('overlap@') === 0) return;
        excluded[v.taskId] = 1;
        reasonMap[v.taskId] = v.reason;
      });
    }
    var fb = fallbackPlan(prep.tasks, slotList, c, reasonMap);
    fb.violations = [];
    fb.engine = 'greedy';
    fb.trace = lastOutput.trace || { attempts: retry, capacity: cap, version: VERSION };
    fb.trace.fallback = true;
    return negotiation(fb, prep, slotList, c);
  }

  /* ---------------- UI 友好包装（保留 v5.8 早版形状） ---------------- */

  function planDraft(tasks, ctx) {
    var c = normalizeConfig(ctx);
    var out = plan(tasks, c.slots || c, c);
    if (out.ok === false) {
      return { ok: false, version: VERSION, reason: out.reason, cycles: out.cycles || [], draft: [], dropped: [], issues: [] };
    }
    var titleById = {};
    (tasks || []).forEach(function (t) { titleById[idOf(t)] = t.title || ''; });
    var draft = Object.keys(out.scheduled).map(function (id) {
      return {
        id: id, title: titleById[id] || '', start: out.scheduled[id].start, end: out.scheduled[id].end,
        why: out.reasons[id] || '', reason: out.reasons[id] || '',
      };
    }).sort(function (a, b) { return a.start - b.start || a.end - b.end; });
    var dropped = (out.unscheduled || []).map(function (x) {
      return { type: 'unscheduled', id: x.taskId, taskId: x.taskId, reason: x.reason };
    });
    var issues = (out.violations || []).map(function (v) {
      return { type: v.reason, id: v.taskId, taskId: v.taskId, reason: v.reason };
    });
    return {
      ok: true, version: VERSION, engine: out.engine || 'greedy',
      verdict: out.verdict || 'feasible', gap: out.gap || null,
      options: (out.options || []).slice(), insight: out.insight || '',
      bestEffort: !!out.bestEffort, draft: draft, dropped: dropped, issues: issues,
      scheduled: out.scheduled, reasons: out.reasons,
      trace: out.trace || {},
    };
  }

  return {
    VERSION: VERSION, DAY: DAY,
    expandDeps: expandDeps, preprocess: preprocess,
    selectTasks: selectTasks, closeUnderDeps: closeUnderDeps,
    trimToCapacity: trimToCapacity, capacityOf: capacityOf, totalDuration: totalDuration,
    buildSlots: buildSlots, greedySchedule: greedySchedule, astarSchedule: astarSchedule,
    validate: validate, explain: explain, buildOutput: buildOutput, fallbackPlan: fallbackPlan,
    plan: plan, planDraft: planDraft, negotiation: negotiation,
    toMin: toMin, daysUntil: daysUntil,
  };
});

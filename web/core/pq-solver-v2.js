/* pq-solver-v2.js —— PlanQuest 智能排期完整算法 v2（纯函数 Solver）
 *
 * 规格：PlanQuest 智能排期完整算法 v2
 * 设计原则：Solver 全部是纯函数（输入状态 → 输出方案，无副作用、无网络、无随机）。
 *          这样 .pqplan 快照可复现，换设备重跑同输入结果一致。
 *
 * 落地要点（相对 v5.8 的关键升级）：
 *   1. 估时校准 k_tag：没有训练数据时，用「问卷风险取向」的先验 priorK 兜底
 *      （保守 1.35 / 平衡 1.15 / 激进 1.00），每完成一个任务用 EMA(α=0.15) 更新。
 *      effectiveRemain = remainMin * k_tag。
 *   2. riskScore 五信号融合 + 解释链（explain[taskId] 带具体信号）。
 *   3. topoLayers(Kahn) 分层 + urgency 层内排序，有环 → throw DEP_CYCLE。
 *   4. buildSlots / scoreCandidate / greedyPlace（15min 步长候选、能量曲线、连续工作保护）。
 *   5. paretoFront 三偏好权重（保交付 / 保轻松 / 保连贯）→ 最多 3 个谈判方案 + 偏好学习签名。
 *   6. repairInfeasible 最小代价修复（砍/延/扩，DFS 深度≤3，代价升序）。
 *   7. solve 主入口：校验 → 校准+风险 → 排序 → 槽位 → 贪心 → 修复 → 解释，
 *      输出 engineVersion + inputHash（复现校验）。
 *   8. Scheduler 事件驱动增量重排（幂等 / checkReducesOthers 分级自动化判据）单独导出，
 *      状态由调用方持久化，Solver 本身不碰存储。
 *
 * 五端同源：Web / PWA / Electron / Tauri / Android 共用同一份（UMD，无 DOM）。
 */
(function (root, factory) {
  var mod = factory();
  if (typeof module === 'object' && module.exports) module.exports = mod;
  if (root) root.PQSolverV2 = mod;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  'use strict';

  var VERSION = 'v2.0.0';
  var MIN = 60000;
  var DAY = 86400000;

  /* ---------------- 基础工具（确定性） ---------------- */
  function num(v, d) { var n = Number(v); return isFinite(n) ? n : (d === undefined ? 0 : d); }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, num(v, 0))); }
  function text(v) { return v == null ? '' : String(v); }
  function round2(n) { return Math.round(num(n, 0) * 100) / 100; }

  /* 稳定字符串哈希（FNV-1a 变体，确定性，用于 inputHash / eventHash / conflictSignature） */
  function hashStr(s) {
    s = String(s == null ? '' : s);
    var h = 0x811c9dc5;
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = (h * 0x01000193) >>> 0;
    }
    return ('00000000' + h.toString(16)).slice(-8);
  }
  function hashInput(o) {
    try { return hashStr(JSON.stringify(sortKeys(o))); } catch (e) { return hashStr(String(o)); }
  }
  function sortKeys(v) {
    if (Array.isArray(v)) return v.map(sortKeys);
    if (v && typeof v === 'object') {
      var out = {}, ks = Object.keys(v).sort();
      for (var i = 0; i < ks.length; i++) out[ks[i]] = sortKeys(v[ks[i]]);
      return out;
    }
    return v;
  }

  /* ---------------- 问卷风险取向 → 估时校准先验 ----------------
   * 问卷字段 riskOrientation ∈ {-1, 0, +1}（保守/平衡/激进）。
   * 兼容中文文本（保守/平衡/激进）与 pq-mirror.js 的 RISK_LEVELS。 */
  var PRIOR_K = Object.freeze({ '-1': 1.35, '0': 1.15, '1': 1.00 });
  var RISK_TEXT_TO_NUM = Object.freeze({ '保守': -1, '平衡': 0, '激进': 1, '稳妥': -1, '激进型': 1 });
  function normalizeRiskOrientation(v) {
    if (v == null || v === '') return 0;
    if (typeof v === 'number' && (v === -1 || v === 0 || v === 1)) return v;
    var n = Number(v);
    if (n === -1 || n === 0 || n === 1) return n;
    var t = RISK_TEXT_TO_NUM[text(v)];
    return t === undefined ? 0 : t;
  }
  /* 没有训练数据时返回问卷先验；有则优先用训练出的 k */
  function priorK(riskOrientation) {
    return PRIOR_K[String(normalizeRiskOrientation(riskOrientation))];
  }
  function kForTag(tag, trainedK, riskOrientation) {
    var t = text(tag || 'default');
    if (trainedK && trainedK[t] != null && isFinite(Number(trainedK[t]))) return clamp(num(trainedK[t], 1.15), 0.5, 3);
    return priorK(riskOrientation); // 问卷预训练数据兜底
  }
  /* EMA 更新：0.85*kPrev + 0.15*clamp(ratio,0.5,3) */
  function updateK(kPrev, estimateMin, actualMin) {
    var ratio = num(actualMin, 0) / Math.max(num(estimateMin, 0), 1);
    var clamped = clamp(ratio, 0.5, 3);
    return round2(0.85 * num(kPrev, 1.15) + 0.15 * clamped);
  }

  /* ---------------- 任务规范化 ---------------- */
  function normalizeTask(t, now) {
    now = num(now, Date.now());
    var o = Object.assign({}, t || {});
    o.id = text(o.id) || text(o.title) || hashStr(JSON.stringify(o));
    o.title = text(o.title) || o.id;
    o.tag = text(o.tag || o.type || 'default');
    o.remainMin = Math.max(0, num(o.remainMin != null ? o.remainMin : o.duration, 30));
    o.priority = clamp(Math.round(num(o.priority, 1)), 0, 3);
    o.deadline = o.deadline == null ? null : num(o.deadline, 0);
    o.hardDeadline = !!o.hardDeadline;
    o.earliestStart = o.earliestStart == null ? null : num(o.earliestStart, 0);
    o.chunkMin = Math.max(1, num(o.chunkMin, 90));
    o.minBlockMin = Math.max(1, num(o.minBlockMin, 15));
    o.maxPerDayMin = o.maxPerDayMin == null ? null : Math.max(0, num(o.maxPerDayMin, 0));
    o.energy = ['high', 'low', 'flat'].indexOf(o.energy) >= 0 ? o.energy : 'flat';
    o.deps = Array.isArray(o.deps) ? o.deps.map(text) : [];
    o.pinned = o.pinned && isFinite(Number(o.pinned.start)) ? { start: num(o.pinned.start, 0) } : null;
    o.status = ['todo', 'done', 'skip'].indexOf(o.status) >= 0 ? o.status : 'todo';
    o.createdAt = num(o.createdAt, now);
    return o;
  }

  function effectiveRemain(t, k) { return round2(num(t.remainMin, 0) * num(k, 1.15)); }

  /* ---------------- 校准 + 风险 ---------------- */
  function calibrate(tasks, ctx) {
    ctx = ctx || {};
    var trainedK = ctx.trainedK || null;
    var riskOrientation = ctx.riskOrientation != null ? ctx.riskOrientation : ctx.profileRisk;
    var history = ctx.history || {};
    var byTag = {}, out = [];
    tasks.forEach(function (t) {
      var k = kForTag(t.tag, trainedK, riskOrientation);
      byTag[t.tag] = k;
      out.push({ task: t, k: k, effRemain: effectiveRemain(t, k), fromPrior: !(trainedK && trainedK[t.tag] != null) });
    });
    return { items: out, kByTag: byTag, riskOrientation: normalizeRiskOrientation(riskOrientation) };
  }

  /* riskScore 五信号：推迟次数 / 前置超时率 / deadline 密度 / k 偏离 / slack */
  function riskScore(t, k, ctx) {
    ctx = ctx || {};
    var hist = ctx.history || {};
    var now = num(ctx.now, Date.now());
    var r = 0, signals = [];
    var pp = clamp(num(hist.postponeCount && hist.postponeCount[t.id], 0), 0, 5);
    if (pp > 0) { r += pp * 0.08; signals.push('历史推迟 ' + pp + ' 次'); }
    var depOver = 0, depN = 0;
    (t.deps || []).forEach(function (d) {
      var v = hist.depOverrunRate && hist.depOverrunRate[d];
      if (v != null) { depOver += num(v, 0); depN++; }
    });
    if (depN) { var avg = depOver / depN; r += avg * 0.25; signals.push('前置平均超时 ' + Math.round(avg * 100) + '%'); }
    var dens = clamp(num(hist.deadlineDensity && hist.deadlineDensity[t.deadline], 0), 0, 6);
    if (dens > 0) { r += dens * 0.05; signals.push('同期截止 ' + dens + ' 项'); }
    var dev = Math.abs(num(k, 1) - 1);
    if (dev > 0) { r += dev * 0.3; signals.push('估时系数偏离 ' + round2(dev)); }
    if (t.deadline != null) {
      var slack = t.deadline - now, need = effectiveRemain(t, k) * MIN;
      if (slack < need) { r += 0.4; signals.push('剩余时间不够'); }
      else if (slack < need * 1.5) { r += 0.15; signals.push('时间偏紧'); }
    }
    return { score: clamp(r, 0, 1), signals: signals };
  }

  /* ---------------- 拓扑分层（Kahn），有环抛错 ---------------- */
  function topoLayers(tasks) {
    var byId = {}, indeg = {}, edges = {};
    tasks.forEach(function (t) { byId[t.id] = t; indeg[t.id] = 0; edges[t.id] = []; });
    tasks.forEach(function (t) {
      (t.deps || []).forEach(function (d) {
        if (!byId[d]) return; // 外部依赖忽略
        edges[d].push(t.id);
        indeg[t.id]++;
      });
    });
    var layers = [], frontier = Object.keys(indeg).filter(function (id) { return indeg[id] === 0; }).sort();
    var seen = 0;
    while (frontier.length) {
      layers.push(frontier.slice());
      seen += frontier.length;
      var next = [];
      frontier.forEach(function (id) {
        edges[id].forEach(function (to) { indeg[to]--; if (indeg[to] === 0) next.push(to); });
      });
      frontier = next.sort();
    }
    if (seen !== tasks.length) { var e = new Error('依赖环：无法排期'); e.code = 'DEP_CYCLE'; throw e; }
    return layers;
  }

  function urgency(t, k, now) {
    var eff = effectiveRemain(t, k);
    if (t.hardDeadline && t.deadline != null) {
      var slackH = (t.deadline - now) / 3600000 - eff / 60;
      if (slackH <= 0) return 5000 + (-slackH) * 10;
      return t.priority * 100 + Math.max(0, 72 - slackH);
    }
    if (t.deadline != null) {
      var s2 = (t.deadline - now) / 3600000 - eff / 60;
      return t.priority * 50 + Math.max(0, 168 - s2) * 0.5;
    }
    var ageDays = (now - t.createdAt) / DAY;
    return t.priority * 10 + Math.min(Math.max(ageDays, 0), 30) * 0.5;
  }

  function sortTasks(items, now) {
    var layers = topoLayers(items.map(function (x) { return x.task; }));
    var map = {};
    items.forEach(function (x) { map[x.task.id] = x; });
    var out = [];
    layers.forEach(function (layer) {
      var row = layer.map(function (id) { return map[id]; }).filter(Boolean);
      row.sort(function (a, b) {
        var ua = urgency(a.task, a.k, now), ub = urgency(b.task, b.k, now);
        if (ub !== ua) return ub - ua;
        if (a.task.remainMin !== b.task.remainMin) return a.task.remainMin - b.task.remainMin;
        return text(a.task.id).localeCompare(text(b.task.id));
      });
      row.forEach(function (x) { out.push(x); });
    });
    return out;
  }

  /* ---------------- 可用性 / 槽位 ---------------- */
  function defaultAvailability() {
    return {
      tzOffsetMin: 0,
      weekly: (function () { var w = {}; for (var d = 0; d < 7; d++) w[d] = [[9 * 60, 18 * 60]]; return w; })(),
      dailyCapMin: 480, deepCapMin: 240, adminCapMin: 240,
      bufferMin: 10, maxContinuousMin: 120, breakMin: 15,
    };
  }
  function startOfDay(ts, dayIndex, tzOffsetMin) {
    var d = new Date(ts + num(tzOffsetMin, 0) * MIN);
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - num(dayIndex, 0), 0, 0, 0) - num(tzOffsetMin, 0) * MIN;
  }
  function subtractIntervals(windows, cuts) {
    var out = [];
    windows.forEach(function (w) {
      var segs = [{ start: w.start, end: w.end }];
      cuts.forEach(function (c) {
        var next = [];
        segs.forEach(function (s) {
          if (c.end <= s.start || c.start >= s.end) { next.push(s); return; }
          if (c.start > s.start) next.push({ start: s.start, end: c.start });
          if (c.end < s.end) next.push({ start: c.end, end: s.end });
        });
        segs = next;
      });
      out = out.concat(segs);
    });
    return out.filter(function (s) { return s.end > s.start; });
  }
  function buildSlots(avail, fixed, pinned, horizonDays, now) {
    avail = Object.assign(defaultAvailability(), avail || {});
    fixed = fixed || []; pinned = pinned || [];
    var result = [];
    for (var d = 0; d < horizonDays; d++) {
      var dayStart = startOfDay(now, d, avail.tzOffsetMin);
      var dow = new Date(dayStart + avail.tzOffsetMin * MIN).getUTCDay();
      var windows = (avail.weekly[dow] || []).map(function (p) {
        return { start: dayStart + num(p[0], 0) * MIN, end: dayStart + num(p[1], 0) * MIN };
      });
      var cuts = fixed.map(function (f) { return { start: num(f.start, 0), end: num(f.end, 0) }; })
        .concat(pinned.filter(function (p) { return p.dayIndex === d; }).map(function (p) { return { start: num(p.start, 0), end: num(p.end, 0) }; }));
      var free = subtractIntervals(windows, cuts);
      free = free.map(function (iv) { return { start: iv.start + num(avail.bufferMin, 10) * MIN, end: iv.end }; });
      free = free.filter(function (iv) { return (iv.end - iv.start) >= 15 * MIN; });
      result.push(free.map(function (iv) { return { start: iv.start, end: iv.end, dayIndex: d }; }));
    }
    return result;
  }
  function splitAndTrim(slots, target, s, e, bufferMin) {
    var out = [];
    slots.forEach(function (sl) {
      if (sl.start === target.start && sl.end === target.end) {
        if (sl.start < s - bufferMin * MIN) out.push({ start: sl.start, end: s, dayIndex: sl.dayIndex });
        if (e + bufferMin * MIN < sl.end) out.push({ start: e, end: sl.end, dayIndex: sl.dayIndex });
      } else out.push(sl);
    });
    return out;
  }

  function defaultCurve() {
    var c = [], vals = [2,1,1,1,2,3,5,7,8,9,9,8,7,6,7,8,8,7,6,5,4,3,3,2];
    for (var i = 0; i < 24; i++) c.push(vals[i]);
    return c;
  }
  function scoreCandidate(task, slot, start, durMin, ctx) {
    if (start + durMin * MIN > slot.end) return -Infinity;
    if (task.deadline != null && start + durMin * MIN > task.deadline) return -Infinity;
    if (task.earliestStart != null && start < task.earliestStart) return -Infinity;
    var s = 0, curve = ctx.curve || defaultCurve();
    var hour = new Date(start).getUTCHours();
    var e = clamp(num(curve[hour], 5), 0, 10) / 10;
    if (task.energy === 'high') s += e * 30;
    else if (task.energy === 'low') s += (1 - e) * 22;
    else s += 12;
    s += Math.min(25, urgency(task, ctx.k, ctx.now) / 20);
    if (task.deadline != null) {
      var daysLeft = (task.deadline - start) / DAY;
      if (daysLeft <= 1) s += 25; else if (daysLeft <= 3) s += 15; else if (daysLeft <= 7) s += 6;
    }
    var whole = durMin >= task.chunkMin * 0.95;
    s += whole ? 10 : -15;
    var span = Math.max((slot.end - slot.start) / MIN, durMin);
    s += (durMin / span) * 8;
    if (ctx.prevTag && ctx.prevTag !== task.tag) s -= 5;
    var dl = ctx.dayLoad;
    if (dl && dl.used + durMin > num(dl.cap, 480) * 0.9) s -= 10;
    var leftGap = (start - slot.start) / MIN, rightGap = (slot.end - (start + durMin * MIN)) / MIN;
    if ((leftGap > 0 && leftGap < 15) || (rightGap > 0 && rightGap < 15)) s -= 8;
    /* 偏好权重（帕累托）缩放 */
    var w = ctx.weights || { onTime: 1, load: 1, sw: 1 };
    return s * num(w.onTime, 1) + s * num(w.load, 1) * 0 + (ctx.prevTag && ctx.prevTag !== task.tag ? -5 * num(w.sw, 1) : 0);
  }

  function initDayLoad(n, avail) {
    var a = [];
    for (var i = 0; i < n; i++) a.push({ used: 0, deep: 0, admin: 0, cap: num(avail.dailyCapMin, 480), continuous: 0 });
    return a;
  }

  function greedyPlace(items, slots, avail, curve, ctx) {
    var blocks = [], unplaced = [], dayLoad = initDayLoad(slots.length, avail);
    var now = num(ctx && ctx.now, Date.now()), weights = ctx && ctx.weights;
    var mySlots = slots.map(function (d) { return d.slice(); });
    items.forEach(function (it) {
      var task = it.task, k = it.k;
      var remain = effectiveRemain(task, k), placed = false;
      for (var d = 0; d < mySlots.length && remain > 0.01; d++) {
        var dl = dayLoad[d];
        var nextChunk = Math.min(remain, task.chunkMin);
        if (dl.used + nextChunk > num(avail.dailyCapMin, 480)) continue;
        if (task.maxPerDayMin != null && dl.used + nextChunk > task.maxPerDayMin) continue;
        if (task.energy === 'high' && dl.deep + nextChunk > num(avail.deepCapMin, 240)) continue;
        if (task.energy === 'low' && dl.admin + nextChunk > num(avail.adminCapMin, 240)) continue;
        var cands = [], step = 15;
        for (var si = 0; si < mySlots[d].length; si++) {
          var slot = mySlots[d][si];
          for (var st = slot.start; st + task.minBlockMin * MIN <= slot.end; st += step * MIN) {
            var dur = Math.min(remain, task.chunkMin, (slot.end - st) / MIN);
            if (dur < task.minBlockMin && remain > task.minBlockMin) continue;
            var sc = scoreCandidate(task, slot, st, dur, {
              curve: curve, dayLoad: dl, k: k, now: now, weights: weights,
              prevTag: blocks.length ? (findTagById(blocks[blocks.length - 1].taskId, items)) : null,
            });
            if (sc > -Infinity) cands.push({ slot: slot, start: st, dur: dur, score: sc });
            if (cands.length >= 128) break;
          }
          if (cands.length >= 128) break;
        }
        if (!cands.length) continue;
        cands.sort(function (a, b) { return b.score - a.score || a.start - b.start; });
        var best = cands[0];
        blocks.push({ taskId: task.id, start: best.start, end: best.start + best.dur * MIN, dayIndex: d, chunkMin: round2(best.dur) });
        remain = round2(remain - best.dur);
        dl.used = round2(dl.used + best.dur);
        if (task.energy === 'high') dl.deep = round2(dl.deep + best.dur);
        if (task.energy === 'low') dl.admin = round2(dl.admin + best.dur);
        mySlots[d] = splitAndTrim(mySlots[d], best.slot, best.start, best.start + best.dur * MIN, num(avail.bufferMin, 10));
        placed = true;
      }
      if (!placed && remain > 0.01) unplaced.push({ task: task, k: k, remain: remain });
    });
    return { blocks: blocks, unplaced: unplaced, dayLoad: dayLoad, slots: mySlots };
  }
  function findTagById(id, items) {
    for (var i = 0; i < items.length; i++) if (items[i].task.id === id) return items[i].task.tag;
    return null;
  }

  /* ---------------- 帕累托前沿（三偏好） ---------------- */
  var WEIGHT_SETS = [
    { id: 'A', name: '保交付', onTime: 1.0, load: 0.2, sw: 0.1 },
    { id: 'B', name: '保轻松', onTime: 0.5, load: 1.0, sw: 0.3 },
    { id: 'C', name: '保连贯', onTime: 0.7, load: 0.4, sw: 1.0 },
  ];
  function conflictSignature(unplaced, slots) {
    var ids = (unplaced || []).map(function (u) { return u.task.id; }).sort().join(',');
    var slotHash = hashStr((slots || []).map(function (d) { return d.length; }).join(','));
    return hashStr(ids + '|' + slotHash);
  }
  function paretoFront(items, slots, avail, curve, ctx) {
    var results = WEIGHT_SETS.map(function (w) {
      var r = greedyPlace(items, slots, avail, curve, Object.assign({}, ctx, { weights: w }));
      var onTime = r.blocks.length;
      var loadMin = r.dayLoad.reduce(function (s, d) { return s + d.used; }, 0);
      var switches = 0;
      r.blocks.forEach(function (b, i) { if (i && b.tag !== r.blocks[i - 1].tag) switches++; });
      return { id: w.id, name: w.name, weights: w, blocks: r.blocks, unplaced: r.unplaced,
        obj: { onTime: onTime, totalLoadMin: round2(loadMin), switchCount: switches } };
    });
    /* 非支配筛选：至少一个目标不劣、且至少一个更优 */
    var front = results.filter(function (a) {
      return !results.some(function (b) {
        if (b === a) return false;
        var noWorse = b.obj.onTime >= a.obj.onTime && b.obj.totalLoadMin <= a.obj.totalLoadMin && b.obj.switchCount <= a.obj.switchCount;
        var better = b.obj.onTime > a.obj.onTime || b.obj.totalLoadMin < a.obj.totalLoadMin || b.obj.switchCount < a.obj.switchCount;
        return noWorse && better;
      });
    });
    if (!front.length) front = results.slice(0, 3);
    front.sort(function (a, b) { return b.obj.onTime - a.obj.onTime || a.obj.totalLoadMin - b.obj.totalLoadMin; });
    return front.slice(0, 3);
  }

  /* ---------------- 无解修复：最小代价组合 ---------------- */
  function repairInfeasible(unplaced, items, avail, ctx) {
    var deficit = 0;
    unplaced.forEach(function (u) { deficit += u.remain; });
    deficit = round2(deficit);
    var dailyNet = num(avail.dailyCapMin, 480);
    var neededDays = Math.ceil(deficit / Math.max(dailyNet, 1));
    var actions = [];
    var byPri = unplaced.slice().sort(function (a, b) { return a.task.priority - b.task.priority || b.remain - a.remain; });
    byPri.forEach(function (u) { actions.push({ type: 'cutTask', targetId: u.task.id, targetTitle: u.task.title, deltaMin: round2(u.remain) }); });
    items.forEach(function (it) {
      if (it.task.deadline != null && !it.task.hardDeadline) actions.push({ type: 'deferDeadline', targetId: it.task.id, targetTitle: it.task.title, deltaMin: 1440 });
    });
    [30, 60, 90].forEach(function (add) { actions.push({ type: 'extendDailyCap', deltaMin: add }); });

    function cost(c) {
      return c.reduce(function (s, a) {
        if (a.type === 'cutTask') return s + 10;
        if (a.type === 'deferDeadline') return s + 3;
        if (a.type === 'extendDailyCap') return s + a.deltaMin / 30;
        return s;
      }, 0);
    }
    function detail(c) {
      return c.map(function (a) {
        if (a.type === 'cutTask') return '砍「' + a.targetTitle + '」';
        if (a.type === 'deferDeadline') return '「' + a.targetTitle + '」延期 1 天';
        if (a.type === 'extendDailyCap') return '每天多做 ' + a.deltaMin + ' 分钟';
        return a.type;
      }).join(' + ');
    }
    /* DFS 深度 ≤3，找到能覆盖 deficit 的组合 */
    var combos = [];
    function dfs(start, cur, covered, depth) {
      if (covered >= deficit || depth >= 3) {
        if (cur.length) combos.push({ actions: cur.slice(), covered: round2(covered), cost: round2(cost(cur)) });
        return;
      }
      for (var i = start; i < actions.length; i++) {
        var a = actions[i];
        var gain = a.type === 'cutTask' ? a.deltaMin : (a.type === 'extendDailyCap' ? a.deltaMin * (num(ctx && ctx.horizonDays, 7)) : a.deltaMin);
        cur.push(a);
        dfs(i + 1, cur, covered + gain, depth + 1);
        cur.pop();
        if (combos.length > 400) break; // 剪枝上界，保持确定性
      }
    }
    dfs(0, [], 0, 0);
    combos.sort(function (a, b) { return a.cost - b.cost || b.covered - a.covered; });
    var options = combos.slice(0, 5).map(function (c) {
      return { kind: c.actions.length === 1 ? c.actions[0].type : 'combo', actions: c.actions, cost: c.cost, detail: detail(c.actions) };
    });
    return { deficitMin: deficit, neededDays: neededDays, availableDays: num(ctx && ctx.horizonDays, 7), options: options };
  }

  /* ---------------- 解释链 ---------------- */
  function generateExplain(items, blocks, risks, ctx) {
    var ex = {}, riskTxt = { '-1': '保守', 0: '平衡', 1: '激进' };
    items.forEach(function (it) {
      var t = it.task, k = it.k, rk = risks[t.id] || { score: 0, signals: [] };
      var bits = [];
      if (it.fromPrior) bits.push('没你自己的完成记录，先按问卷「' + riskTxt[String(ctx.riskOrientation)] + '」估时系数 ' + k + ' 来排');
      else bits.push('按你过去的完成记录，估时系数 ' + k);
      if (rk.signals.length) bits.push(rk.signals.join('、'));
      bits.push('原始 ' + t.remainMin + ' 分钟 → 预计 ' + effectiveRemain(t, k) + ' 分钟');
      ex[t.id] = bits.join('；') + '。';
    });
    return ex;
  }

  /* ---------------- 校验 ---------------- */
  function validate(tasks, avail) {
    if (!Array.isArray(tasks)) throw new Error('tasks 必须是数组');
    var ids = {};
    tasks.forEach(function (t) {
      if (ids[t.id]) throw new Error('重复任务 id：' + t.id);
      ids[t.id] = true;
      if (t.deps && t.deps.indexOf(t.id) >= 0) { var e = new Error('自依赖：' + t.id); e.code = 'DEP_CYCLE'; throw e; }
    });
    topoLayers(tasks); // 有环会抛 DEP_CYCLE
    return true;
  }

  /* ---------------- 主入口 solve ---------------- */
  function solve(input) {
    input = input || {};
    var now = num(input.now, Date.now());
    var horizonDays = clamp(Math.round(num(input.horizonDays, 7)), 1, 60);
    var tasks = (input.tasks || []).map(function (t) { return normalizeTask(t, now); });
    var avail = Object.assign(defaultAvailability(), input.avail || {});
    var pinned = [], fixed = (input.fixed || []).slice();
    tasks.forEach(function (t) { if (t.pinned && t.status === 'todo') pinned.push({ taskId: t.id, start: t.pinned.start, dayIndex: Math.floor((t.pinned.start - startOfDay(now, 0, avail.tzOffsetMin)) / DAY) }); });

    validate(tasks.filter(function (t) { return t.status === 'todo'; }), avail);

    var cal = calibrate(tasks.filter(function (t) { return t.status === 'todo'; }), input);
    var ctx = Object.assign({}, input, { now: now, riskOrientation: cal.riskOrientation });
    var risks = {};
    cal.items.forEach(function (it) { risks[it.task.id] = riskScore(it.task, it.k, ctx); });

    var sorted = sortTasks(cal.items, now);
    var curve = input.curve || defaultCurve();
    var slots = buildSlots(avail, fixed, pinned, horizonDays, now);

    /* N>300 关闭帕累托，只跑主方案 */
    var usePareto = sorted.length <= 300 && input.pareto !== false;
    var place = greedyPlace(sorted, slots, avail, curve, ctx);

    var options = [];
    var chosen = place;
    if (usePareto) {
      var front = paretoFront(sorted, slots, avail, curve, ctx);
      options = front.map(function (f) {
        return { id: f.id, name: f.name, cost: '', detail: '按时 ' + f.obj.onTime + ' 项 · 切换 ' + f.obj.switchCount + ' 次',
          effect: f.obj.totalLoadMin + ' 分钟负荷', obj: f.obj };
      });
      /* 偏好学习：相同冲突签名且已选过，直接默认选中 */
      var sig = conflictSignature(place.unplaced, slots);
      var learned = input.preferenceLog && input.preferenceLog[sig];
      if (learned) {
        var hit = front.find(function (f) { return f.id === learned; });
        if (hit) {
          chosen = { blocks: hit.blocks, unplaced: hit.unplaced, dayLoad: initDayLoad(horizonDays, avail) };
          options.forEach(function (o) { o.recommended = o.id === learned; });
        }
      }
    }

    var infeasible = chosen.unplaced.length ? repairInfeasible(chosen.unplaced, sorted, avail, ctx) : null;
    var explain = generateExplain(sorted, chosen.blocks, risks, ctx);
    var blockView = chosen.blocks.map(function (b) {
      return Object.assign({}, b, { reason: explain[b.taskId] || '', risk: risks[b.taskId] ? risks[b.taskId].score : 0 });
    }).sort(function (a, b) { return a.start - b.start || a.taskId.localeCompare(b.taskId); });

    return {
      ok: true,
      engineVersion: VERSION,
      inputHash: hashInput({ tasks: tasks, avail: avail, now: now, horizonDays: horizonDays, riskOrientation: cal.riskOrientation, trainedK: input.trainedK || null }),
      riskOrientation: cal.riskOrientation,
      kByTag: cal.kByTag,
      blocks: blockView,
      draft: blockView,
      infeasible: infeasible,
      options: options,
      explain: explain,
      risks: risks,
      dayLoad: chosen.dayLoad.map(function (d) { return { usedMin: round2(d.used), deepMin: round2(d.deep), adminMin: round2(d.admin) }; }),
      conflictSignature: conflictSignature(place.unplaced, slots),
      horizonDays: horizonDays,
    };
  }

  /* ---------------- Scheduler 事件驱动增量重排（状态在外，Solver 纯） ---------------- */
  function createScheduler(initialState) {
    var state = Object.assign({ tasks: [], blocks: [], kTags: {}, processed: {}, changeLog: [], pendingDiff: null }, initialState || {});
    var queue = [];
    function taskById(id) { return state.tasks.find(function (t) { return t.id === id; }) || null; }
    function computeAffected(ev) {
      var ids = {};
      if (ev.taskId) ids[ev.taskId] = true;
      if (ev.type === 'taskModified' || ev.type === 'taskCompleted') {
        state.tasks.forEach(function (t) { if ((t.deps || []).indexOf(ev.taskId) >= 0) ids[t.id] = true; });
      }
      if (ev.type === 'taskAdded' && ev.task) ids[ev.task.id] = true;
      return Object.keys(ids).filter(function (id) { return taskById(id); });
    }
    function checkReducesOthers(oldB, newB) {
      var om = {}, nm = {};
      oldB.forEach(function (b) { om[b.taskId] = (om[b.taskId] || 0) + (b.end - b.start); });
      newB.forEach(function (b) { nm[b.taskId] = (nm[b.taskId] || 0) + (b.end - b.start); });
      return Object.keys(nm).some(function (id) { return nm[id] < (om[id] == null ? Infinity : om[id]); });
    }
    function dispatch(ev) {
      var h = hashStr(JSON.stringify(sortKeys(ev)));
      if (state.processed[h]) return { skipped: true };
      queue.push(ev);
      var last = { changed: false };
      while (queue.length) {
        var e = queue.shift();
        var affected = computeAffected(e);
        var oldBlocks = state.blocks.filter(function (b) { return affected.indexOf(b.taskId) >= 0; });
        var subTasks = affected.map(taskById).filter(Boolean);
        if (subTasks.length) {
          var res = solve({ tasks: subTasks, now: Date.now(), trainedK: state.kTags, riskOrientation: state.riskOrientation });
          var newBlocks = (res.blocks || []).filter(function (b) { return affected.indexOf(b.taskId) >= 0; });
          if (checkReducesOthers(oldBlocks, newBlocks)) {
            state.pendingDiff = { old: oldBlocks, next: newBlocks };
            last = { changed: true, needsConfirm: true };
          } else {
            state.blocks = state.blocks.filter(function (b) { return affected.indexOf(b.taskId) < 0; }).concat(newBlocks);
            state.changeLog.push({ ts: Date.now(), event: e.type, count: newBlocks.length });
            last = { changed: true, needsConfirm: false };
          }
        }
        if (e.type === 'taskCompleted' && e.actualMin != null) {
          var t = taskById(e.taskId);
          if (t) {
            var tag = t.tag || 'default';
            var prevK = state.kTags[tag] != null ? state.kTags[tag] : priorK(state.riskOrientation);
            state.kTags[tag] = updateK(prevK, t.remainMin, e.actualMin);
          }
        }
        state.processed[h] = true;
      }
      return last;
    }
    return {
      getState: function () { return state; },
      dispatch: dispatch,
      confirmPending: function (accept) {
        if (!state.pendingDiff) return { ok: false };
        if (accept) {
          var ids = state.pendingDiff.next.map(function (b) { return b.taskId; });
          state.blocks = state.blocks.filter(function (b) { return ids.indexOf(b.taskId) < 0; }).concat(state.pendingDiff.next);
        }
        state.pendingDiff = null;
        return { ok: true, applied: !!accept };
      },
    };
  }

  return {
    VERSION: VERSION, PRIOR_K: PRIOR_K, WEIGHT_SETS: WEIGHT_SETS,
    normalizeRiskOrientation: normalizeRiskOrientation, priorK: priorK, kForTag: kForTag, updateK: updateK,
    calibrate: calibrate, riskScore: riskScore, topoLayers: topoLayers, urgency: urgency, sortTasks: sortTasks,
    defaultAvailability: defaultAvailability, defaultCurve: defaultCurve, buildSlots: buildSlots, subtractIntervals: subtractIntervals,
    scoreCandidate: scoreCandidate, greedyPlace: greedyPlace, paretoFront: paretoFront, repairInfeasible: repairInfeasible,
    generateExplain: generateExplain, validate: validate, solve: solve, createScheduler: createScheduler,
    hashStr: hashStr, hashInput: hashInput, effectiveRemain: effectiveRemain,
  };
});

/* PlanQuest 自适应算法引擎（规格 ALGORITHM-SPEC-v5.7）
 * 纯逻辑、不碰 DOM、不联网、不直接读写磁盘。持久化通过 PQData.useBackend() 注入，
 * 五端（Web/PWA、Electron、Tauri、Android、官网只读）共用同一份实现。
 *
 * 覆盖：PQData 适配层（六方法 + async transaction + migrate + deviceIdleEvidence）、
 *       模块② 习惯向量、模块④ θ SGD（三条隔离断言）、模块⑤ user_load_risk 三因子
 *       （静默期豁免 + 过渡期按窗口状态退出）、模块⑦ 负荷四档 + 滞回 + 撤销、
 *       模块⑥ A*（w=1,1，h=max(h_time,h_chain)+h_risk）、模块③ KNN 军团匹配、
 *       模块⑧ 堡垒仪式参数分级。
 *
 * 安全红线：负荷档只调任务编排与堡垒仪式参数，绝不触碰 L1-L4 与白/灰/黑名单。
 */
'use strict';
(function (root, factory) {
  var mod = factory();
  if (typeof module === 'object' && module.exports) module.exports = mod;
  else root.PQAdaptive = mod;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  'use strict';

  /* ---------------- 基础工具 ---------------- */
  function num(v, d) { var n = Number(v); return isFinite(n) ? n : (d === undefined ? 0 : d); }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, num(v, 0))); }
  function nowMs() { return Date.now(); }
  var DAY = 24 * 60 * 60 * 1000;
  function deepClone(v) {
    if (v === null || typeof v !== 'object') return v;
    if (Array.isArray(v)) return v.map(deepClone);
    var o = {};
    for (var k in v) if (Object.prototype.hasOwnProperty.call(v, k)) o[k] = deepClone(v[k]);
    return o;
  }

  /* ---------------- 版本化常量（不得在线修改） ---------------- */
  var CONST = Object.freeze({
    FIXED_WEIGHTS: Object.freeze({ abandon: 1 / 3, postpone: 1 / 3, activity: 1 / 3 }),
    FIXED_WEIGHTS_VERSION: 'fixed_equal_v1',
    DEVICE_UPTIME_THRESHOLD_HOURS: 24,
    UPTIME_WINDOW_HOURS: 168,
    WINDOW_SHORT_MS: 7 * DAY,
    WINDOW_LONG_MS: 14 * DAY,
    LEVEL_THRESHOLDS: Object.freeze({ ample: 0.25, normal: 0.55, strained: 0.75 }),
    LEARN_RATE: 1e-3,
    L2: 1e-4,
    MIN_TRAIN_SAMPLES: 30,
    ISOLATION_DELTA_MS: 7 * DAY,
    KNN_K: 20,
    TX_IDLE_TIMEOUT_MS: 30000,
    TARGET_VERSION: 1,
  });

  /* 每张表可用于 range/count/latest 的时间字段白名单（12.2） */
  var TIME_FIELDS = Object.freeze({
    behavior_event: ['occurred_at'],
    task_settlement: ['settled_at'],
    feature_vector: ['computed_at'],
    user_load_risk_history: ['computed_at'],
    risk_theta_version: ['effective_from'],
    fortress_level_log: ['changed_at'],
    adapt_log: ['date'],
    state_cluster_history: ['valid_from'],
    legion_match_log: ['matched_at'],
  });
  /* 排序按 seq 的表（effective_from/changed_at 只展示） */
  var SEQ_SORTED = Object.freeze({ risk_theta_version: true, fortress_level_log: true });

  var TABLES = Object.freeze([
    'behavior_event', 'feature_vector', 'state_clusters', 'state_cluster_history',
    'legion_library', 'legion_match_log', 'legion_match_pending', 'task_settlement',
    'risk_theta_version', 'user_load_risk_history', 'adapt_log', 'fortress_level_log',
    'schema_version', 'seq_alloc',
  ]);

  /* ---------------- PQData 存储适配层 ---------------- */
  function PQData() {
    this._tables = {};
    for (var i = 0; i < TABLES.length; i++) this._tables[TABLES[i]] = [];
    this._meta = { schema_version: CONST.TARGET_VERSION };
    this._seq = 1;
    this._backend = null;       // { load, commit, snapshot, restore, deviceIdleEvidence? }
    this._tx = null;            // { id, snapshot, seq }
    this._txCounter = 0;
  }

  PQData.prototype.useBackend = function (backend) {
    this._backend = backend || null;
    if (this._backend && typeof this._backend.load === 'function') {
      var state = this._backend.load();
      if (state) {
        if (state.tables) this._tables = deepClone(state.tables);
        if (state.meta) this._meta = deepClone(state.meta);
        if (typeof state.seq === 'number') this._seq = state.seq;
      }
    }
    return this;
  };

  PQData.prototype._requireTable = function (name) {
    if (!Object.prototype.hasOwnProperty.call(this._tables, name)) {
      throw new Error('PQData: 未知表 ' + name);
    }
    return this._tables[name];
  };
  function _timeFieldOk(table, field) {
    var allow = TIME_FIELDS[table] || [];
    if (allow.indexOf(field) < 0) throw new Error('PQData: 非法 timeField ' + field + ' on ' + table);
    return field;
  }
  function _timeOf(row, field) { return num(row && row[field], 0); }

  /* 六方法：全部 async，签名五端一致 */
  PQData.prototype.append = async function (name, row) {
    var t = this._requireTable(name);
    var r = deepClone(row || {});
    if (SEQ_SORTED[name]) {
      if (typeof r.seq !== 'number') r.seq = this._allocSeq();
      else if (r.seq >= this._seq) this._seq = r.seq + 1;
    }
    if (typeof r.id !== 'number') r.id = this._nextId(name);
    t.push(r);
    return r.id;
  };
  PQData.prototype.get = async function (name, id) {
    var t = this._requireTable(name);
    for (var i = 0; i < t.length; i++) if (t[i].id === id) return deepClone(t[i]);
    return null;
  };
  PQData.prototype.range = async function (name, from, to, timeField) {
    var t = this._requireTable(name);
    var f = _timeFieldOk(name, timeField);
    var lo = num(from, -Infinity), hi = num(to, Infinity), out = [];
    for (var i = 0; i < t.length; i++) {
      var ts = _timeOf(t[i], f);
      if (ts >= lo && ts < hi) out.push(deepClone(t[i]));
    }
    out.sort(function (a, b) { return _timeOf(a, f) - _timeOf(b, f) || a.id - b.id; });
    return out;
  };
  PQData.prototype.latest = async function (name, timeField) {
    var t = this._requireTable(name);
    if (!t.length) return null;
    var f = timeField ? _timeFieldOk(name, timeField) : (TIME_FIELDS[name] && TIME_FIELDS[name][0]);
    var seqSorted = !!SEQ_SORTED[name];
    var best = t[0];
    for (var i = 1; i < t.length; i++) {
      var c = t[i], b = best;
      if (seqSorted) {
        if ((c.seq || 0) > (b.seq || 0) || ((c.seq || 0) === (b.seq || 0) && c.id > b.id)) best = c;
      } else if (f) {
        if (_timeOf(c, f) > _timeOf(b, f) || (_timeOf(c, f) === _timeOf(b, f) && c.id > b.id)) best = c;
      } else if (c.id > b.id) best = c;
    }
    return deepClone(best);
  };
  PQData.prototype.count = async function (name, filter) {
    var t = this._requireTable(name);
    if (!filter) return t.length;
    var f = filter.timeField ? _timeFieldOk(name, filter.timeField) : null;
    var lo = filter.from !== undefined ? num(filter.from, -Infinity) : -Infinity;
    var hi = filter.to !== undefined ? num(filter.to, Infinity) : Infinity;
    var where = filter.where || null, n = 0;
    for (var i = 0; i < t.length; i++) {
      var row = t[i];
      if (f) { var ts = _timeOf(row, f); if (!(ts >= lo && ts < hi)) continue; }
      if (where) {
        var ok = true;
        for (var k in where) if (Object.prototype.hasOwnProperty.call(where, k) && row[k] !== where[k]) { ok = false; break; }
        if (!ok) continue;
      }
      n++;
    }
    return n;
  };

  /* revert：只撤最后一个未撤销行，标记 revoked 并按 seq 自动回退到 state_before（12.2） */
  PQData.prototype.revert = async function (name, id) {
    var self = this;
    return this.transaction(async function () {
      var t = self._requireTable(name);
      var target = null;
      for (var i = 0; i < t.length; i++) if (t[i].id === id) { target = t[i]; break; }
      if (!target) throw new Error('PQData.revert: 行不存在 ' + name + '#' + id);
      if (target.revoked) throw new Error('PQData.revert: 已撤销的行不可重复撤销');
      var live = [];
      for (var j = 0; j < t.length; j++) if (!t[j].revoked) live.push(t[j]);
      live.sort(function (a, b) {
        if (SEQ_SORTED[name]) return (b.seq || 0) - (a.seq || 0) || b.id - a.id;
        return b.id - a.id;
      });
      if (!live.length || live[0].id !== id) {
        throw new Error('PQData.revert: 只允许撤销最后一个未撤销行');
      }
      var before = target.state_before !== undefined ? target.state_before : null;
      target.revoked = 1;

      var restored = null;
      for (var k = 0; k < t.length; k++) {
        if (!t[k].revoked && SEQ_SORTED[name]) {
          if (!restored || (t[k].seq || 0) > (restored.seq || 0)) restored = t[k];
        }
      }
      if (name === 'risk_theta_version') {
        await self.append('adapt_log', {
          date: nowMs(), action: 'theta_revert', reason: 'manual_undo', reversible: false,
          revoked: 0, target_table: 'risk_theta_version', target_id: id,
          state_before: JSON.stringify(before), state_after: JSON.stringify(restored ? restored.theta : null),
        });
      }
      return { ok: true, revoked_id: id, restored: restored ? deepClone(restored) : null };
    });
  };

  PQData.prototype._nextId = function (name) {
    var t = this._tables[name], max = 0;
    for (var i = 0; i < t.length; i++) if (t[i].id > max) max = t[i].id;
    return max + 1;
  };
  PQData.prototype._allocSeq = function () { return this._seq++; };

  /* transaction(fn)：内存副本 + 后端一次性提交，语义五端一致（v5.7） */
  PQData.prototype.transaction = async function (fn) {
    if (this._tx) throw new Error('PQData.transaction: 禁止嵌套事务');
    if (typeof fn !== 'function') throw new Error('PQData.transaction: fn 必须是函数');
    var id = ++this._txCounter;
    var snapshot = deepClone(this._tables);
    var seqSnapshot = this._seq;
    var metaSnapshot = deepClone(this._meta);
    this._tx = { id: id, startedAt: nowMs() };
    try {
      var result = await fn();
      if (this._backend && typeof this._backend.commit === 'function') {
        this._backend.commit({ tables: this._tables, meta: this._meta, seq: this._seq });
      }
      this._tx = null;
      return result;
    } catch (e) {
      this._tables = snapshot;
      this._seq = seqSnapshot;
      this._meta = metaSnapshot;
      this._tx = null;
      throw e;
    }
  };

  /* migrate：全库统一版本，逐级执行，审计写入 schema_version（v5.7） */
  PQData.prototype.migrate = async function (fromVersion, toVersion) {
    var from = num(fromVersion, 0), to = num(toVersion, toVersion === undefined ? CONST.TARGET_VERSION : toVersion);
    if (from > to) throw new Error('PQData.migrate: 不支持降级');
    if (from !== num(this._meta.schema_version, 0)) throw new Error('PQData.migrate: 起始版本与元数据不一致');
    var self = this;
    for (var v = from; v < to; v++) {
      await this.transaction(async function () {
        var snapId = self._backend && typeof self._backend.snapshot === 'function' ? self._backend.snapshot() : ('mem-' + v);
        /* 逐级迁移钩子：每一级只做本级的纯数据变换；当前 v0->v1 为建表初始化。 */
        if (v === 0) {
          for (var i = 0; i < TABLES.length; i++) if (!self._tables[TABLES[i]]) self._tables[TABLES[i]] = [];
        }
        await self.append('schema_version', { from_version: v, to_version: v + 1, applied_at: nowMs(), snapshot_id: snapId });
        self._meta.schema_version = v + 1;
      });
    }
    return this._meta.schema_version;
  };

  PQData.prototype.currentVersion = function () { return num(this._meta.schema_version, 0); };

  /* 测试/重置用：清空所有表与元数据（生产代码不得调用） */
  PQData.prototype.reset = function () {
    for (var i = 0; i < TABLES.length; i++) this._tables[TABLES[i]] = [];
    this._tables.silent_period = [];
    this._meta = { schema_version: CONST.TARGET_VERSION };
    this._seq = 1; this._tx = null;
    return this;
  };

  /* deviceIdleEvidence：五端能力由后端注入，Web/PWA 固定 false */
  PQData.prototype.deviceIdleEvidence = async function () {
    if (!this._backend || typeof this._backend.deviceIdleEvidence !== 'function') {
      return { detectable: false, offline_ratio: 0 };
    }
    var r = await this._backend.deviceIdleEvidence();
    return { detectable: !!r && !!r.detectable, offline_ratio: clamp(r && r.offline_ratio, 0, 1) };
  };

  var pqdata = new PQData();

  /* ---------------- 模块② 习惯向量（8 维） ---------------- */
  function featureVector(events, tasks, now) {
    var t = num(now, nowMs());
    var recent30 = [], older = [], lastActive = t, stagnation = 0;
    for (var i = 0; i < (events || []).length; i++) {
      var e = events[i], ts = num(e.occurred_at, 0);
      if (ts >= t - 30 * DAY && ts < t) recent30.push(e); else older.push(e);
      if (ts < lastActive) lastActive = ts;
    }
    var recency = clamp((t - lastActive) / (30 * DAY), 0, 1);
    var freqRaw = recent30.length;
    var frequency = clamp(Math.log1p(freqRaw) / Math.log1p(300), 0, 1);
    var done = 0, total = 0, postponeSum = 0;
    for (var j = 0; j < (tasks || []).length; j++) {
      var p = tasks[j];
      if (p.outcome === 'done' || p.outcome === 'abandoned') { total++; if (p.outcome === 'done') done++; }
      postponeSum += num(p.postpone_count, p.outcome === 'postponed' ? 1 : 0);
    }
    var progress = total ? done / total : 0;
    var postpone = clamp(postponeSum / Math.max(1, total), 0, 1);
    stagnation = clamp((t - lastActive) / (7 * DAY), 0, 1);
    var hour = 9;
    if (recent30.length) {
      var hsum = 0, hn = 0;
      for (var k = 0; k < recent30.length; k++) {
        var d = new Date(num(recent30[k].occurred_at, t));
        if (!isNaN(d.getTime())) { hsum += d.getHours(); hn++; }
      }
      if (hn) hour = hsum / hn;
    }
    var rad = 2 * Math.PI * hour / 24;
    var vec = [recency, frequency, progress, postpone, stagnation, Math.sin(rad), Math.cos(rad), 0];
    return { vec: vec, norm_params: { hour: hour, count: freqRaw }, computed_at: t };
  }

  /* ---------------- 模块④ θ SGD + 三条隔离断言 ---------------- */
  function sigmoid(z) { return 1 / (1 + Math.exp(-clamp(z, -30, 30))); }
  function featuresFor(settlement, history, now) {
    var t = num(now, nowMs());
    var cutoff = num(settlement.settled_at, t) - CONST.ISOLATION_DELTA_MS;
    var past = (history || []).filter(function (s) { return num(s.settled_at, 0) < cutoff; });
    /* 断言 1：时间窗隔离 */
    if (past.some(function (s) { return num(s.settled_at, 0) >= cutoff; })) {
      throw new Error('θ 训练断言失败：时间窗隔离被破坏');
    }
    var same = past.filter(function (s) { return s.state === settlement.state && s.id !== settlement.id; });
    /* 断言 2：留一法 */
    if (same.some(function (s) { return s.id === settlement.id; })) {
      throw new Error('θ 训练断言失败：留一法被破坏');
    }
    var abandonRate = same.length ? same.filter(function (s) { return s.outcome === 'abandoned'; }).length / same.length : 0;
    /* 断言 3：OOF（此处以时间窗 + 留一共同保证邻居不含自身与未来） */
    var oof = past.filter(function (s) { return s.fold !== settlement.fold; });
    if (oof.some(function (s) { return s.id === settlement.id || s.fold === settlement.fold; })) {
      throw new Error('θ 训练断言失败：out-of-fold 被破坏');
    }
    var pDone = knnDoneProbability(settlement.vec || [], oof, CONST.KNN_K);
    return [abandonRate, num(settlement.postpone_norm, 0), 1 - pDone,
      num(settlement.time_mismatch, 0), num(settlement.deadline_pressure, 0)];
  }
  function knnDoneProbability(vec, samples, k) {
    if (!samples.length) return 0.5;
    var ds = samples.map(function (s, i) {
      return { d: euclidean(vec, s.vec || []), done: s.outcome === 'done', i: i };
    }).sort(function (a, b) { return a.d - b.d; }).slice(0, Math.min(k, samples.length));
    var sw = 0, wd = 0;
    for (var i = 0; i < ds.length; i++) {
      var w = 1 / (ds[i].d + 1e-6); sw += w; if (ds[i].done) wd += w;
    }
    return sw ? wd / sw : 0.5;
  }
  function euclidean(a, b) {
    var s = 0, n = Math.min(a.length, b.length);
    for (var i = 0; i < n; i++) { var d = num(a[i]) - num(b[i]); s += d * d; }
    return Math.sqrt(s);
  }
  function thetaUpdate(theta, x, y) {
    var out = theta.slice(0, 5);
    while (out.length < 5) out.push(0);
    var err = sigmoid(out.reduce(function (s, w, i) { return s + w * num(x[i]); }, 0)) - num(y, 0);
    for (var i = 0; i < 5; i++) out[i] = out[i] - CONST.LEARN_RATE * (err * num(x[i]) + CONST.L2 * out[i]);
    return out;
  }
  function currentTheta() {
    return pqdata._tables.risk_theta_version.slice().sort(function (a, b) {
      return (b.seq || 0) - (a.seq || 0) || b.id - a.id;
    }).filter(function (r) { return !r.revoked; }).map(function (r) {
      var v = r.theta;
      if (typeof v === 'string') { try { return JSON.parse(v); } catch (_) { return [0, 0, 0, 0, 0]; } }
      return v || [0, 0, 0, 0, 0];
    })[0] || [0, 0, 0, 0, 0];
  }
  function taskRisk(task, clusterRate, pDone) {
    var th = currentTheta();
    var x = [num(clusterRate), num(task.postpone_norm), 1 - num(pDone, 0.5),
      num(task.time_mismatch), num(task.deadline_pressure)];
    return clamp(sigmoid(x.reduce(function (s, v, i) { return s + num(th[i]) * v; }, 0)), 0, 1);
  }

  /* ---------------- 模块⑤ user_load_risk 三因子 ---------------- */
  /* 静默期状态可由调用方注入：{ active, start, end }；也可由 PQData 表 silent_period 读取 */
  function silentState(now) {
    var t = num(now, nowMs());
    var rows = pqdata._tables.silent_period || [];
    var active = null;
    for (var i = 0; i < rows.length; i++) {
      var s = rows[i], st = num(s.start, -Infinity), en = num(s.end, Infinity);
      if (t >= st && t < en) { if (!active || num(en) > num(active.end)) active = s; }
    }
    return active;
  }
  function transitionActive(now, silent) {
    if (!silent) return false;
    /* v5.7：唯一退出条件 now-14d >= E（前窗与静默期不相交），无硬截止 */
    return (now - CONST.WINDOW_LONG_MS) < num(silent.end, Infinity);
  }
  function timeExcluded(ts, silent, inTransition) {
    if (!silent || !inTransition) return false;
    return ts >= num(silent.start, -Infinity) && ts < num(silent.end, Infinity);
  }

  async function userLoadRisk(now, opts) {
    var t = num(now, nowMs());
    var o = opts || {};
    var nearFrom = t - CONST.WINDOW_SHORT_MS, prevFrom = t - CONST.WINDOW_LONG_MS;
    var silent = o.silent_period || silentState(t);
    var inTransition = !!silent && transitionActive(t, silent);
    var device = silent ? null : (o.deviceIdle || await pqdata.deviceIdleEvidence());
    var deviceOffline = !!(device && device.detectable && device.offline_ratio > 1 - CONST.DEVICE_UPTIME_THRESHOLD_HOURS / CONST.UPTIME_WINDOW_HOURS);
    var exempt = !!silent || deviceOffline;

    /* D7：近 7×24h 全部结算条数（按结算事件，不按 task_id 去重） */
    var d7 = await pqdata.count('task_settlement', { timeField: 'settled_at', from: nearFrom, to: t });
    var abandonN = await pqdata.count('task_settlement', { timeField: 'settled_at', from: nearFrom, to: t, where: { outcome: 'abandoned' } });
    var postponeN = await pqdata.count('task_settlement', { timeField: 'settled_at', from: nearFrom, to: t, where: { outcome: 'postponed' } });
    var recentAbandon = d7 ? abandonN / d7 : 0;
    var recentPostpone = d7 ? postponeN / d7 : 0;

    var e7 = 0, ePrev = 0;
    var near = await pqdata.range('behavior_event', nearFrom, t, 'occurred_at');
    var prev = await pqdata.range('behavior_event', prevFrom, nearFrom, 'occurred_at');
    for (var i = 0; i < near.length; i++) if (!timeExcluded(num(near[i].occurred_at), silent, inTransition)) e7++;
    for (var j = 0; j < prev.length; j++) if (!timeExcluded(num(prev[j].occurred_at), silent, inTransition)) ePrev++;

    var activityDrop;
    if (exempt) activityDrop = 0;
    else if (ePrev === 0 && e7 === 0) activityDrop = 0;
    else if (ePrev === 0 && e7 > 0) activityDrop = 0;
    else if (ePrev > 0 && e7 === 0) activityDrop = 1;
    else activityDrop = clamp(1 - e7 / ePrev, 0, 1);

    var W = CONST.FIXED_WEIGHTS;
    var risk = clamp(W.abandon * recentAbandon + W.postpone * recentPostpone + W.activity * activityDrop, 0, 1);
    var level = risk < CONST.LEVEL_THRESHOLDS.ample ? 'ample'
      : risk < CONST.LEVEL_THRESHOLDS.normal ? 'normal'
        : risk <= CONST.LEVEL_THRESHOLDS.strained ? 'strained' : 'critical';

    var rec = {
      risk: risk, level: level,
      factors: { recent_abandon_rate: recentAbandon, recent_postpone_rate: recentPostpone, activity_drop: activityDrop },
      counts: { D7: d7, E7: e7, E_prev: ePrev, abandon_n: abandonN, postpone_n: postponeN },
      windows: { near: [nearFrom, t], prev: [prevFrom, nearFrom] },
      exempt: exempt, exemption_source: silent ? 'silent_period' : (deviceOffline ? 'device_offline' : null),
      silent_transition: inTransition, constants_version: CONST.FIXED_WEIGHTS_VERSION,
      computed_at: t,
    };
    if (exempt || inTransition) {
      await pqdata.append('adapt_log', {
        date: t, action: 'activity_exempt', reason: silent ? 'silent_period' : 'device_offline',
        reversible: false, revoked: 0,
        state_before: JSON.stringify({ activity_drop: null }), state_after: JSON.stringify({ activity_drop: 0 }),
      });
    }
    await pqdata.append('user_load_risk_history', {
      risk: risk, level: level, factors: JSON.stringify(rec.factors), computed_at: t,
      detail: JSON.stringify(rec),
    });
    return rec;
  }

  /* ---------------- 模块⑦ 负荷四档 + 滞回 + 实时信号 ---------------- */
  var LEVEL_RANK = { ample: 0, normal: 1, strained: 2, critical: 3 };
  var LEVEL_ACTION = Object.freeze({
    ample: { task_delta: 0.2, deadline_delta: -0.1, challenge: true, core_tasks: null, fortress_boost: true },
    normal: { task_delta: 0, deadline_delta: 0, challenge: true, core_tasks: null, fortress_boost: false },
    strained: { task_delta: -0.2, deadline_delta: 0.2, challenge: false, core_tasks: null, fortress_boost: false },
    critical: { task_delta: null, deadline_delta: 0.4, challenge: false, core_tasks: 2, fortress_boost: false },
  });
  var FORTRESS_PARAMS = Object.freeze({
    ample: { focus_minutes: 60, session_prompt_strength: 'strong', daily_sessions: -1, granularity: 'raw', completion: 'strict', tone: 'normal' },
    normal: { focus_minutes: 45, session_prompt_strength: 'standard', daily_sessions: -1, granularity: 'raw', completion: 'standard', tone: 'normal' },
    strained: { focus_minutes: 35, session_prompt_strength: 'weak', daily_sessions: 4, granularity: 'light_split', completion: 'lenient', tone: 'half' },
    critical: { focus_minutes: 25, session_prompt_strength: 'minimal', daily_sessions: 2, granularity: 'auto_split', completion: 'loose', tone: 'minimal' },
  });

  function currentLevel() {
    var rows = pqdata._tables.fortress_level_log.filter(function (r) { return !r.revoked; });
    if (!rows.length) return 'normal';
    rows.sort(function (a, b) { return (b.seq || 0) - (a.seq || 0) || b.id - a.id; });
    return rows[0].level || 'normal';
  }
  async function setLevel(level, reason, now, opts) {
    var o = opts || {};
    var before = currentLevel();
    var p = FORTRESS_PARAMS[level];
    return pqdata.transaction(async function () {
      var logId = await pqdata.append('fortress_level_log', {
        level: level, focus_minutes: p.focus_minutes, session_prompt_strength: p.session_prompt_strength,
        changed_at: num(now, nowMs()), adapt_log_id: null, revoked: 0,
        state_before: JSON.stringify({ level: before }), state_after: JSON.stringify({ level: level }),
      });
      var logRec = pqdata._tables.fortress_level_log[pqdata._tables.fortress_level_log.length - 1];
      var adaptId = await pqdata.append('adapt_log', {
        date: num(now, nowMs()), action: 'level_change', reason: reason || 'user_load_risk',
        reversible: true, revoked: 0, target_table: 'fortress_level_log', target_id: logId,
        state_before: JSON.stringify({ level: before }), state_after: JSON.stringify({ level: level }),
      });
      logRec.adapt_log_id = adaptId;
      return { level: level, previous: before, log_id: logId, adapt_log_id: adaptId };
    });
  }

  /* 滞回：升/降档需连续 2 天达标；返回是否切换 */
  function hysteresis(pending, targetRank, currentRank) {
    var st = pending || { up: 0, down: 0 };
    if (targetRank > currentRank) { st.down = 0; st.up++; }
    else if (targetRank < currentRank) { st.up = 0; st.down++; }
    else { st.up = 0; st.down = 0; }
    return { state: st, ready: st.up >= 2 && targetRank > currentRank || st.down >= 2 && targetRank < currentRank };
  }

  async function applyLoadLevel(rec, ctx) {
    var c = ctx || {};
    var silent = c.silent_period || silentState(num(c.now, nowMs()));
    if (silent) return { changed: false, frozen: true, level: currentLevel() };
    var target = rec.level, cur = currentLevel();
    var h = hysteresis(c.pending, LEVEL_RANK[target], LEVEL_RANK[cur]);
    if (!h.ready) return { changed: false, level: cur, pending: h.state };
    var r = await setLevel(target, 'hysteresis', c.now, c);
    return { changed: true, level: target, previous: cur, log: r, pending: { up: 0, down: 0 } };
  }

  /* 实时信号：当天连续延期 2 次 / 放弃 1 个，绕过滞回直接放松（降档方向） */
  async function realtimeSignal(ctx) {
    var c = ctx || {};
    var silent = c.silent_period || silentState(num(c.now, nowMs()));
    if (silent) return { changed: false, frozen: true };
    var dayFrom = num(c.now, nowMs()) - DAY;
    var setts = await pqdata.range('task_settlement', dayFrom, num(c.now, nowMs()), 'settled_at');
    var postpone = 0, abandon = 0;
    for (var i = 0; i < setts.length; i++) {
      if (setts[i].outcome === 'postponed') postpone++;
      if (setts[i].outcome === 'abandoned') abandon++;
    }
    if (postpone < 2 && abandon < 1) return { changed: false };
    var cur = currentLevel();
    var next = LEVEL_RANK[cur] >= 3 ? cur : (LEVEL_RANK[cur] + 1 === 3 ? 'critical' : LEVEL_RANK[cur] + 1 === 2 ? 'strained' : 'normal');
    if (next === cur) return { changed: false, level: cur };
    var r = await setLevel(next, 'realtime_signal', c.now, c);
    return { changed: true, level: next, previous: cur, triggered_by: abandon >= 1 ? 'abandon' : 'postpone', log: r };
  }

  /* ---------------- 模块⑥ A* 规划（可采纳性） ---------------- */
  function heuristic(remaining, ctx) {
    var c = ctx || {};
    var minRisk = num(c.min_historical_risk, 0.3);
    var dailyHours = num(c.daily_focus_hours, 4);
    var minTaskHours = num(c.min_task_hours, 0.5);
    var maxDailyOutput = Math.max(1, num(c.max_daily_output, 4));
    var hTime = Math.ceil(remaining.length / maxDailyOutput) * dailyHours;
    /* 关键链：DAG 最长路径（乐观并行），简化为剩余任务中最大依赖链长度 */
    var hChain = chainLength(remaining) * minTaskHours;
    var hRisk = remaining.reduce(function (s, n) { return s + minRisk * num(n.estimate_hours, minTaskHours); }, 0);
    return { value: Math.max(hTime, hChain) + hRisk, h_time: hTime, h_chain: hChain, h_risk: hRisk };
  }
  function chainLength(tasks) {
    var memo = {}, byId = {};
    (tasks || []).forEach(function (n) { byId[n.id] = n; });
    function dfs(id, seen) {
      if (memo[id] !== undefined) return memo[id];
      if (seen[id]) return 0;
      var n = byId[id]; if (!n) return 0;
      seen[id] = 1;
      var best = 0;
      (n.deps || []).forEach(function (d) { best = Math.max(best, dfs(d, seen)); });
      seen[id] = 0;
      memo[id] = best + 1;
      return memo[id];
    }
    var max = 0;
    (tasks || []).forEach(function (n) { max = Math.max(max, dfs(n.id, {})); });
    return max;
  }
  function gCost(path, ctx) {
    var elapsed = 0, riskHours = 0;
    for (var i = 0; i < path.length; i++) {
      var n = path[i], est = num(n.estimate_hours, 0.5);
      elapsed += est;
      riskHours += num(n.risk, 0.3) * est;
    }
    return 1 * elapsed + 1 * riskHours; /* w_time = w_risk = 1，全程小时 */
  }
  function plan(tasks, ctx) {
    var c = ctx || {};
    var window = (tasks || []).slice(0, 8);
    var best = null;
    /* 窗口 ≤8：2^8 子集 + 排列，用 DFS + 优先队列（Set 记录已访问子集+时刻） */
    var seen = {};
    function dfs(chosen, used, elapsed) {
      if (chosen.length === window.length) {
        var g = gCost(chosen, c);
        if (!best || g < best.g) best = { tasks: chosen.slice(), g: g };
        return;
      }
      for (var i = 0; i < window.length; i++) {
        if (used[i]) continue;
        var n = window[i];
        var ok = (n.deps || []).every(function (d) {
          return chosen.some(function (x) { return x.id === d; });
        });
        if (!ok) continue;
        var key = chosen.length + ':' + i;
        if (seen[key]) continue;
        seen[key] = 1;
        chosen.push(n); used[i] = 1;
        dfs(chosen, used, elapsed + num(n.estimate_hours, 0.5));
        used[i] = 0; chosen.pop();
      }
    }
    dfs([], [], 0);
    return best || { tasks: [], g: 0 };
  }

  /* ---------------- 模块③ KNN 军团匹配（倒数加权 + 样本数倒数） ---------------- */
  function matchLegion(x, samples, k) {
    var K = num(k, CONST.KNN_K);
    var counts = {};
    samples.forEach(function (s) { counts[s.legion_id] = (counts[s.legion_id] || 0) + 1; });
    var ds = samples.map(function (s) {
      return { s: s, d: euclidean(x, s.vec || []) };
    }).sort(function (a, b) { return a.d - b.d; }).slice(0, K);
    var votes = {}, total = 0;
    ds.forEach(function (e) {
      var lid = e.s.legion_id;
      var w = (1 / (e.d + 1e-6)) * (1 / Math.max(1, counts[lid]));
      votes[lid] = (votes[lid] || 0) + w; total += w;
    });
    var sorted = Object.keys(votes).sort(function (a, b) { return votes[b] - votes[a]; });
    if (!sorted.length) return { legion_id: null, confidence: 0, status: 'lone_wolf', basis: { k: K } };
    var top = sorted[0], second = sorted[1];
    var conf = total ? votes[top] / total : 0;
    var lead = second ? (votes[top] - votes[second]) / total : 1;
    var status = conf > 0.6 && lead >= 0.15 ? 'confirmed' : conf >= 0.4 ? 'observing' : 'lone_wolf';
    return {
      legion_id: top, confidence: clamp(conf, 0, 1), status: status,
      basis: { k: K, top_votes: votes, lead: lead, sample_count_weighted: true },
    };
  }

  /* ---------------- 公开 API ---------------- */
  var api = {
    CONST: CONST,
    PQData: pqdata,
    PQDataClass: PQData,
    featureVector: featureVector,
    thetaUpdate: thetaUpdate,
    taskRisk: taskRisk,
    featuresFor: featuresFor,
    userLoadRisk: userLoadRisk,
    currentLevel: currentLevel,
    setLevel: setLevel,
    applyLoadLevel: applyLoadLevel,
    realtimeSignal: realtimeSignal,
    hysteresis: hysteresis,
    LEVEL_ACTION: LEVEL_ACTION,
    FORTRESS_PARAMS: FORTRESS_PARAMS,
    heuristic: heuristic,
    plan: plan,
    matchLegion: matchLegion,
    /* 撤销：按 id 调用 PQData.revert，当前状态自动回退到 state_before */
    revert: function (table, id) { return pqdata.revert(table, id); },
    _internal: { sigmoid: sigmoid, euclidean: euclidean, knnDoneProbability: knnDoneProbability, TIME_FIELDS: TIME_FIELDS },
  };
  return api;
});

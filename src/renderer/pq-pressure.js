/* pq-pressure.js —— 压力表（v5.7 自适应算法的 UI 翻译层）
 *
 * 设计约束（用户定稿，别改）：
 *  1. 位置二为主：压力是「任务级」的，只在用户点开某任务时看到，不常驻。
 *  2. 位置三为辅：只在特定时刻（连续没动 / 临近截止 / 负荷高档）弹一次预警灯。
 *  3. 绝不显示裸百分比。输出 = 一个可行动的数字 + 一句人话 + 一个可选动作。
 *  4. 濒危档只留一句，不给三个动作。
 *  5. 用户可就地关掉（压力表旁「不想看这个」），关掉后 everywhere 都不再评价他。
 *
 * 纯逻辑：不碰 DOM、不发网络。持久化经 PQAdaptive.PQData 的 backend（localStorage，
 * 与 pq-core 同构，五端 WebView 一致，不给 Tauri 开原生分支）。
 */
'use strict';
(function (root, factory) {
  var mod = factory();
  if (typeof module === 'object' && module.exports) module.exports = mod;
  else root.PQPressure = mod;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  'use strict';

  function adaptive() {
    try { if (typeof window !== 'undefined' && window.PQAdaptive) return window.PQAdaptive; } catch (e) {}
    try { return require('./core/pq-adaptive.js'); } catch (e) {}
    try { return require('./pq-adaptive.js'); } catch (e) {}
    return null;
  }
  var DAY = 24 * 60 * 60 * 1000;
  var STORE_KEY = 'pq-adaptive-v1';
  var ATTACHED = false;

  function num(v, d) { var n = Number(v); return isFinite(n) ? n : (d === undefined ? 0 : d); }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, num(v, 0))); }
  function parseDay(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
    if (!m) return NaN;
    return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime();
  }

  /* ---------------- PQData 后端（五端 WebView 统一的 localStorage） ---------------- */
  function backend() {
    return {
      load: function () {
        try { return JSON.parse((typeof localStorage !== 'undefined' && localStorage.getItem(STORE_KEY)) || 'null'); }
        catch (e) { return null; }
      },
      commit: function (state) {
        try { if (typeof localStorage !== 'undefined') localStorage.setItem(STORE_KEY, JSON.stringify(state)); }
        catch (e) {}
      },
      snapshot: function () { return STORE_KEY + '@' + Date.now(); },
      deviceIdleEvidence: function () {
        /* 浏览器/WebView 不可靠：一律报告不可检测，只认用户声明的静默期（规格 5.5） */
        return Promise.resolve({ detectable: false, offline_ratio: 0 });
      },
    };
  }
  function attach() {
    if (ATTACHED) return !!adaptive();
    var A = adaptive();
    if (!A || !A.PQData) return false;
    A.PQData.useBackend(backend());
    ATTACHED = true;
    return true;
  }

  /* ---------------- 事件采集（按天+对象去重，避免重复计数） ----------------
   * 从 pq-core 的 data 派生，不碰每个结算点，风险最小。
   * behavior_event：当天有任务结算就记一条（occurred_at）。
   * task_settlement：data.log 里每条 done 记一条，撤销后标记 outcome。 */
  function observe(state, now) {
    if (!attach()) return Promise.resolve({ ok: false, reason: '算法模块未加载' });
    var A = adaptive(), t = num(now, Date.now());
    var log = (state && state.log) || {};
    var seenEvent = {};
    var seenSettle = {};
    try {
      var rows = A.PQData._tables.behavior_event || [];
      rows.forEach(function (r) { if (r && r.dedupe) seenEvent[r.dedupe] = 1; });
      var srows = A.PQData._tables.task_settlement || [];
      srows.forEach(function (r) { if (r && r.dedupe) seenSettle[r.dedupe] = 1; });
    } catch (e) {}

    var jobs = [];
    Object.keys(log).forEach(function (date) {
      var dayMs = parseDay(date);
      if (!isFinite(dayMs)) return;
      var entries = log[date] || {};
      var dayDone = 0;
      Object.keys(entries).forEach(function (pid) {
        var rec = entries[pid];
        if (!rec || rec.status !== 'done') return;
        dayDone++;
        var dk = 'st:' + date + ':' + pid;
        if (!seenSettle[dk]) {
          seenSettle[dk] = 1;
          jobs.push(A.PQData.append('task_settlement', {
            task_id: String(pid), outcome: 'done', settled_at: dayMs + 12 * 60 * 60 * 1000,
            dedupe: dk, reversible: false,
          }));
        }
      });
      if (dayDone > 0) {
        var ek = 'be:' + date;
        if (!seenEvent[ek]) {
          seenEvent[ek] = 1;
          jobs.push(A.PQData.append('behavior_event', {
            kind: 'task_progress', count: dayDone, occurred_at: dayMs + 12 * 60 * 60 * 1000,
            dedupe: ek,
          }));
        }
      }
    });
    /* 延期 / 放弃：从 snooze 与删除历史派生（有则记，没有不硬造） */
    var snooze = (state && state.snooze) || {};
    Object.keys(snooze).forEach(function (pid) {
      var at = num(snooze[pid], t);
      var dk = 'st:postpone:' + pid + ':' + Math.floor(at / DAY);
      if (!seenSettle[dk]) {
        seenSettle[dk] = 1;
        jobs.push(A.PQData.append('task_settlement', {
          task_id: String(pid), outcome: 'postponed', settled_at: at, dedupe: dk, reversible: false,
        }));
      }
    });
    return Promise.all(jobs).then(function () { return { ok: true, added: jobs.length }; });
  }

  /* ---------------- 任务级信号（位置二，纯函数） ----------------
   * 输入：task + state。输出永不含 risk 百分比数值。
   * number 用「天数 / 顺位 / 条数」这类可行动数字，不用 0~1 的风险读数。 */
  function taskSignal(task, state, now) {
    var t = num(now, Date.now());
    if (!task) return { show: false };
    var title = String(task.title || '这个任务');
    var log = (state && state.log) || {};
    var lastDone = -1;
    Object.keys(log).forEach(function (date) {
      var rec = log[date] && log[date][task.id];
      if (rec && rec.status === 'done') { var ms = parseDay(date); if (isFinite(ms) && ms > lastDone) lastDone = ms; }
    });
    var daysIdle = lastDone < 0
      ? (task.createdAt ? Math.max(0, Math.floor((t - num(task.createdAt, t)) / DAY)) : 0)
      : Math.floor((t - lastDone) / DAY);

    /* 截止：优先任务自带 deadline/endDate/dueDate，没有就不触发「临近截止」 */
    var deadlineMs = NaN;
    if (task.deadline != null) deadlineMs = parseDay(task.deadline);
    if (!isFinite(deadlineMs) && task.endDate != null) deadlineMs = parseDay(task.endDate);
    if (!isFinite(deadlineMs) && task.dueDate != null) deadlineMs = parseDay(task.dueDate);
    var daysLeft = isFinite(deadlineMs) ? Math.ceil((deadlineMs - t) / DAY) : null;

    var snooze = (state && state.snooze) || {};
    var postponed = snooze[task.id] ? 1 : num(task.postpone_count, 0);

    /* 负荷档（若已接入） */
    var level = 'normal';
    try {
      var A = adaptive();
      if (A) level = A.currentLevel();
    } catch (e) {}

    /* 濒危档：只留一句，不给动作（伦理：不再施压） */
    if (level === 'critical') {
      return {
        show: true, level: 'critical', number: daysIdle > 0 ? daysIdle + ' 天' : '先歇会儿',
        human: '「' + title + '」放着好几天了。先挑最小的一步，动一下就行，别的不急。',
        actions: [], oneLine: true,
      };
    }

    /* 连续没动：可行动数字 = 天数；人话按「习惯」说，不裸露风险率 */
    if (daysIdle >= 3) {
      return {
        show: true, level: 'strained', number: daysIdle + ' 天没动',
        human: '「' + title + '」最近 ' + daysIdle + ' 天没推进。按你以往的习惯，这类任务容易搁置。',
        actions: [
          { id: 'split', label: '拆成两步' },
          { id: 'shift', label: '往后挪两天' },
          { id: 'now', label: '现在干十分钟' },
        ],
      };
    }
    /* 临近截止：可行动数字 = 剩余天数 / 小时 */
    if (daysLeft != null && daysLeft >= 0 && daysLeft <= 2) {
      return {
        show: true, level: daysLeft <= 0 ? 'strained' : 'normal',
        number: daysLeft <= 0 ? '今天到期' : daysLeft + ' 天后到期',
        human: '「' + title + '」' + (daysLeft <= 0 ? '今天到期' : '还有 ' + daysLeft + ' 天') + '。现在做十分钟，比明天赶容易得多。',
        actions: [
          { id: 'now', label: '现在干十分钟' },
          { id: 'shift', label: '挪到明天' },
        ],
      };
    }
    /* 反复延期：点出事实，不评判人 */
    if (postponed >= 2) {
      return {
        show: true, level: 'normal', number: postponed + ' 次延期',
        human: '「' + title + '」你已经挪过 ' + postponed + ' 次了。要不要拆小一点，或者干脆挪到周末？',
        actions: [{ id: 'split', label: '拆成两步' }, { id: 'shift', label: '挪到周末' }],
      };
    }
    return { show: false };
  }

  /* ---------------- 负荷信号（位置三，负荷档升高时用） ---------------- */
  function loadSignal(state, now) {
    var t = num(now, Date.now());
    var plans = (state && state.plans) || [];
    var active = plans.filter(function (p) { return p && p.enabled !== false; });
    var week = active.filter(function (p) {
      var due = (p.days || [1, 2, 3, 4, 5]).length || 5;
      return due >= 3;
    }).length;
    var level = 'normal';
    try { var A = adaptive(); if (A) level = A.currentLevel(); } catch (e) {}
    /* 平时：以 profile 里的历史均值为准，没有就用 6 条做保守基线 */
    var usual = num(state && state.profile && state.profile.usualWeeklyTasks, 0) || 6;
    if (level !== 'strained' && level !== 'critical' && week <= Math.ceil(usual * 1.4)) {
      return { show: false };
    }
    var ratio = usual ? (week / usual).toFixed(1) : '';
    return {
      show: true, level: level,
      number: week + ' 个任务 / 周',
      human: '你这周排了 ' + week + ' 个任务' + (ratio ? '，比你平时多' : '，有点多') + (ratio ? '（平时约 ' + usual + ' 个）' : '') + '。要不要把几个往后挪？',
      actions: [{ id: 'review', label: '看看排期' }, { id: 'shift', label: '挪走两个' }],
    };
  }

  /* ---------------- 位置三预警判定（每天最多一次，命中才亮） ---------------- */
  function shouldPrompt(state, now) {
    if (!attach()) return { show: false };
    var A = adaptive();
    var last = (state && state.pressure && state.pressure.lastPromptDay) || '';
    var today = new Date(num(now, Date.now())).toISOString().slice(0, 10);
    if (last === today) return { show: false, reason: '今天已亮过' };
    var level = 'normal';
    try { level = A.currentLevel(); } catch (e) {}
    var sig = null;
    if (level === 'strained' || level === 'critical') sig = loadSignal(state, now);
    if (!sig || !sig.show) {
      /* 连续没动：任一启用任务 ≥4 天没打卡 */
      var plans = (state && state.plans) || [];
      var log = (state && state.log) || {};
      for (var i = 0; i < plans.length; i++) {
        var p = plans[i]; if (!p || p.enabled === false) continue;
        var s = taskSignal(p, state, now);
        if (s.show && s.level === 'strained' && /天没动/.test(s.number)) {
          var n = parseInt(s.number, 10);
          if (n >= 4) { sig = s; break; }
        }
      }
    }
    if (!sig || !sig.show) return { show: false };
    return { show: true, signal: sig, day: today };
  }

  /* ---------------- 可行动动作（由 UI 执行，算法只给 id） ---------------- */
  var ACTION_HELP = {
    split: '把它拆成两步：先做最小的一步',
    shift: '挪到往后两天，别硬扛',
    now: '就现在，先干十分钟',
    review: '打开排期看看哪几个能往后挪',
  };

  /* ---------------- 开关：就地关闭，全局生效 ---------------- */
  function isOff(state) {
    return !!(state && state.settings && state.settings.pressureEnabled === false);
  }

  /* ---------------- A* 今日排程（把算法 plan 暴露给运行时） ---------------- */
  function planToday(tasks, ctx) {
    if (!attach()) return { tasks: [], g: 0, reason: '算法模块未加载' };
    var A = adaptive();
    try { return A.plan(tasks || [], ctx || {}); }
    catch (e) { return { tasks: [], g: 0, reason: String(e && e.message || e) }; }
  }

  return {
    attach: attach,
    observe: observe,
    taskSignal: taskSignal,
    loadSignal: loadSignal,
    shouldPrompt: shouldPrompt,
    planToday: planToday,
    isOff: isOff,
    ACTION_HELP: ACTION_HELP,
    _adaptive: adaptive,
  };
});

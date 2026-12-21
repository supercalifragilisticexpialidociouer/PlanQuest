/* pq-gauntlet.js —— BestirDawn Gauntlet 赛事面板（桌面 / Web / 安卓五端同源）
 *
 * 语言规则：品牌说英文（Gauntlet），功能说中文，器物说英文。
 * 导航一级写「赛事」，进去标题写「Gauntlet」，六个 tab 全中文。
 * 纯 UI：所有规则走 window.PQGauntletCore，数据挂 state.data.gauntlet，由 ctx.save 落盘。
 * ctx = { state, save, toast, confirmDialog, esc, aciSay, refresh }
 */
(function (root, factory) {
  var mod = factory();
  if (typeof module === 'object' && module.exports) module.exports = mod;
  if (root) root.PQGauntlet = mod;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  'use strict';

  var C = (typeof window !== 'undefined' && window.PQGauntletCore)
    ? window.PQGauntletCore
    : ((typeof module === 'object' && module.exports && typeof require === 'function')
      ? (function () { try { return require('./pq-gauntlet-core.js'); } catch (_) { return {}; } })()
      : (root.PQGauntletCore || {}));

  var ctx = null, viewEl = null;
  var activeTab = 'monthly';
  var query = '';

  /* 赛事数据自包含存储：Web 端 state 是扁平结构（无 state.data），
     不能依赖 state.data.gauntlet。独立 key 三端通用（桌面/Web/安卓都有 localStorage），
     不污染核心引擎 data，也不影响主备份导入导出。 */
  var STORE_KEY = 'bestirdawn-gauntlet-v1';
  var store = null;

  function loadStore() {
    if (store) return store;
    try {
      var raw = (typeof localStorage !== 'undefined') && localStorage.getItem(STORE_KEY);
      store = raw ? JSON.parse(raw) : null;
    } catch (e) { store = null; }
    if (!store || typeof store !== 'object') store = C.defaultGauntlet ? C.defaultGauntlet() : {};
    return store;
  }
  function persistStore() {
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(STORE_KEY, JSON.stringify(store));
    } catch (e) { /* 隐私模式/配额满：静默，内存里仍可用 */ }
  }

  function esc(s) { return (ctx && ctx.esc) ? ctx.esc(s) : String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function G() { return loadStore(); }
  function save() { persistStore(); }
  function toast(t, s, e) { if (ctx && ctx.toast) ctx.toast(t, s, e); }
  function aci(line) { if (ctx && ctx.aciSay) ctx.aciSay('chat', { body: line }); }
  function now() { return Date.now(); }

  /* ---------- 内置赛事种子（首次进入生成官方月赛 + 模拟赛池） ---------- */
  function ensureSeed() {
    var g = G();
    if (!g.events || !g.events.length) {
      var t = now();
      var ev = C.createEvent({
        type: 'monthly', name: 'BestirDawn  Monthly · 本期', tier: 'light',
        now: t, startAt: t + 2 * C.dayMs(), endAt: t + 9 * C.dayMs(),
        enrollStartAt: t - 2 * 3600 * 1000, enrollEndAt: t + 2 * C.dayMs(),
        tasks: [
          { id: 'm1', title: '连续 7 天在 9:00 前完成第一个任务', judge: 'before_time', target: 7, param: '09:00', unit: '天' },
        ],
      });
      g.events.push(ev);
      save();
    }
    return g;
  }

  /* ---------- 官方题库 → 赛题 ---------- */
  function officialTasks() {
    return (C.OFFICIAL_TASKS || []).map(function (t) {
      return { id: t.id, title: t.title, judge: t.judge, target: t.target, param: t.param || '', unit: t.unit, source: 'official' };
    });
  }

  /* ---------- 主渲染 ---------- */
  function render() {
    if (!viewEl) return;
    var g = ensureSeed();
    var tabs = C.TYPES || [];
    var tabHTML = tabs.map(function (t) {
      return '<button class="gt-tab' + (t.key === activeTab ? ' active' : '') + '" data-tab="' + t.key + '">' + esc(t.name) + '</button>';
    }).join('');

    var body = '';
    switch (activeTab) {
      case 'monthly': body = viewOfficial(g, 'monthly'); break;
      case 'theme': body = viewOfficial(g, 'theme'); break;
      case 'mock': body = viewMock(g); break;
      case 'team': body = viewSocial(g, 'team'); break;
      case 'invite': body = viewSocial(g, 'invite'); break;
      case 'self': body = viewSelf(g); break;
      default: body = viewOfficial(g, 'monthly');
    }

    viewEl.innerHTML =
      '<div class="view-title">Gauntlet <span class="gauntlet-sub">赛事</span></div>' +
      '<div class="gauntlet-lead">日常任务是自己的事，赛事是把这件事变成「有人陪、有结果、有交代」的事。</div>' +
      '<div class="gt-tabs">' + tabHTML + '</div>' +
      '<div class="gauntlet-body">' + body + '</div>';
    bind();
  }

  /* ---------- 月赛 / 主题赛 ---------- */
  function viewOfficial(g, type) {
    var list = g.events.filter(function (e) { return e.type === type; });
    var isTheme = type === 'theme';
    var head = isTheme ? themeSchedule() : '';
    if (!list.length) {
      return head + '<div class="empty"><p>' + (isTheme ? '当前没有进行中的主题赛，档期会提前一个月公告。' : '本期月赛准备中。') + '</p></div>';
    }
    return head + list.map(function (ev) { return eventCard(g, ev); }).join('');
  }

  function themeSchedule() {
    var slots = C.THEME_SLOTS || [];
    return '<div class="panel gt-theme-sched"><h3>主题赛档期</h3><div class="sd">跟着真实的人生节点走，不跟着日历走。每季度提前一个月公告。</div>' +
      '<div class="gt-sched-grid">' + slots.map(function (s) {
        return '<div class="gt-sched-item"><b>' + esc(s.name) + '</b><span>' + esc(s.start) + ' — ' + esc(s.end) + '（' + s.days + ' 天）</span><span class="sd">' + esc(s.crowd) + ' · ' + esc(s.dir) + '</span></div>';
      }).join('') + '</div></div>';
  }

  function eventCard(g, ev) {
    var j = g.joins[ev.id];
    var status = { upcoming: '未开赛', open: '报名中', running: '进行中', ended: '已结束' }[ev.status] || ev.status;
    var tiers = C.TIERS || [];
    var tierBtns = tiers.map(function (t) {
      return '<button class="gt-tier' + (j && j.tier === t.key ? ' selected' : '') + '" data-tier="' + t.key + '" data-ev="' + ev.id + '">' + esc(t.name) + '</button>';
    }).join('');
    var action = '';
    if (!j) {
      action = '<button class="btn primary" data-enroll="' + ev.id + '">报名</button>';
    } else if (j.status === 'joined') {
      action = '<button class="btn" data-checkin="' + ev.id + '">记录今日进度</button> ' +
        '<button class="btn ghost" data-rank="' + ev.id + '">' + (j.rankVisible ? '隐藏排名' : '公开排名') + '</button> ' +
        '<button class="btn ghost" data-quit="' + ev.id + '">退出</button>';
    } else {
      action = '<span class="sd">已' + (j.status === 'settled' ? '结算' : '退出') + ' · ' + (j.result || '') + '</span>';
    }
    var judgeLine = '';
    if (j && j.progress) {
      judgeLine = '<div class="gt-progress"><div class="gt-progress-bar"><i style="width:' + Math.round(100 * (j.progress.target ? j.progress.done / j.progress.target : 0)) + '%"></i></div>' +
        '<span>' + j.progress.done + ' / ' + j.progress.target + ' · 达标线</span></div>';
    }
    var tasks = (ev.tasks || []).map(function (t) {
      return '<li>' + esc(t.title) + ' <span class="sd">· ' + t.target + ' ' + esc(t.unit) + '</span></li>';
    }).join('');
    return '<div class="panel gt-event" data-event="' + ev.id + '">' +
      '<div class="gt-event-top"><h3>' + esc(ev.name) + '</h3><span class="gt-status ' + ev.status + '">' + esc(status) + '</span></div>' +
      '<div class="sd">' + esc((C.RELATIONS || {})[ev.type] || '') + ' · 每期 7 天 · 以任务完成时间戳为准 · 补录不算</div>' +
      '<div class="gt-tier-row">' + tierBtns + '</div>' +
      '<div class="gt-tasks"><b>赛题</b><ul>' + tasks + '</ul></div>' +
      judgeLine +
      '<div class="gt-actions">' + action + '</div>' +
      '<div class="gt-solutions"><button class="btn ghost" data-board="' + ev.id + '">查看榜单</button>' +
      (ev.status === 'ended' ? ' <button class="btn ghost" data-learn="' + ev.id + '">看看前几名是怎么安排的</button>' : '') + '</div>' +
      '</div>';
  }

  /* ---------- 模拟赛 ---------- */
  function viewMock(g) {
    var pool = officialTasks();
    var opts = pool.map(function (t, i) {
      return '<label class="gt-opt"><input type="radio" name="mock-task" value="' + i + '"' + (i === 0 ? ' checked' : '') + '> ' + esc(t.title) + '</label>';
    }).join('');
    return '<div class="panel"><h3>模拟赛</h3><div class="sd">随时可开，不计正式成绩。想练某个习惯但不想背压力，或正式赛前热身。</div>' +
      '<div class="gt-task-pool">' + opts + '</div>' +
      '<button class="btn primary" id="mock-start">开一场模拟赛</button>' +
      '<div class="gt-mock-stat">模拟赛完成次数：<b>' + (g.practiceCount || 0) + '</b></div></div>';
  }

  /* ---------- 团队赛 / 个人邀请赛 ---------- */
  function viewSocial(g, type) {
    var isTeam = type === 'team';
    var title = isTeam ? '团队赛' : '个人邀请赛';
    var desc = isTeam ? '军团团长发起的内部赛，规模小、关系近。给团队的归属。' : '用户之间一对一的私人约定，规模最小、私密性最强。给熟人之间的约定。';
    var tpls = (g.templates || []).filter(function (t) { return t.type === type; });
    var tplHTML = tpls.length ? tpls.map(function (t) {
      return '<button class="gt-tpl" data-tpl="' + t.id + '">' + esc(t.name) + ' <span class="sd">· 复用 ' + t.uses + ' 次</span></button>';
    }).join('') : '<span class="sd">暂无模板。发起的赛题会沉淀成模板，别人可一键复用。</span>';
    var pool = officialTasks().map(function (t) {
      return '<label class="gt-opt"><input type="checkbox" name="social-task" value="' + t.id + '"> ' + esc(t.title) + '</label>';
    }).join('');
    return streakPanel(g, isTeam ? 'team' : 'invite', isTeam ? 'team' : 'shared') +
      '<div class="panel"><h3>' + title + '</h3><div class="sd">' + desc + '</div>' +
      '<div class="gt-privacy">' + (isTeam ? '结果只在军团内可见 · 不进官方统计 · 默认只公布完赛名单' : '结果只有参与双方可见 · 不排名 · 不进任何榜单') + '</div>' +
      '<h4>赛题模板（一键复用）</h4><div class="gt-tpls">' + tplHTML + '</div>' +
      '<h4>选赛题（官方题库 / 勾选已有 + 现场新建可混用）</h4><div class="gt-task-pool">' + pool + '</div>' +
      '<button class="btn primary" id="social-create" data-type="' + type + '">发起' + title + '</button>' +
      '<div class="sd" style="margin-top:8px">发起后赛题锁定，不可中途增删。平台不托管任何金钱，不得设惩罚性条款。</div></div>';
  }

  /* ---------- 连胜面板（贯穿六层的通用计量单位，默认私密） ----------
   * 三种形态：个人 / 共享 / 团队（周连胜）。里程道具冻结20/修复60，只收里程不收钱。
   * 补是止损不是投资——面板明确写净账，不做断签诱导。 */
  function streakPanel(g, eventId, form) {
    var S = C.MECHANICS.streak || {};
    var mappingNote = {
      personal: '个人连胜：连续达标天数，断了归零。只算排程日，计划休息日不算失败。',
      shared: '共享连胜：双方同日完成才续，一人断两边断。可选开关，不绑架。',
      team: '团队连胜：团队连续达标天数，用周连胜容忍休息日——一周动一次就算活。',
    };
    var st = C.streakOf ? C.streakOf(g, eventId, form) : { current: 0, max: 0 };
    var item = C.streakItemStatus ? C.streakItemStatus(g, eventId, now()) : { freezeLeft: 2, repairLeft: 1, balance: 0 };
    var net = C.repairNetNote ? C.repairNetNote() : { cost: 60, mileBack: 15, rule: '' };
    var records = g.streakRecords || {};
    var maxRec = Number(records[eventId] || 0);
    var mstones = (S.rewards && S.rewards.milestones || []).map(function (m) {
      var got = (g.streakRewards && g.streakRewards[eventId] && g.streakRewards[eventId][m.days]);
      return '<span class="gt-stone' + (got ? ' got' : '') + '">' + m.days + '天' + (m.mile ? ' +' + m.mile : '') + (got ? ' ✓' : '') + '</span>';
    }).join('');
    return '<div class="panel gt-streak-panel">' +
      '<div class="gt-streak-top"><h3>连胜 <span class="gt-private">🔒 默认私密</span></h3>' +
      '<span class="sd">' + esc((mappingNote[form] || mappingNote.personal)) + '</span></div>' +
      '<div class="gt-streak-nums"><div><b>' + (st.current || 0) + '</b><span>当前连胜</span></div>' +
      '<div><b>' + (st.max || 0) + '</b><span>历史最长</span></div>' +
      '<div><b>' + maxRec + '</b><span>个人纪录</span></div></div>' +
      '<div class="gt-stones"><b>里程碑</b>' + mstones + '</div>' +
      '<div class="gt-streak-items"><b>里程道具</b>' +
      '<span>冻结 ' + item.freezeLeft + ' 次（20 里程）</span>' +
      '<span>修复 ' + item.repairLeft + ' 次（60 里程）</span>' +
      '<span>余额 ' + item.balance + ' 里程</span></div>' +
      '<div class="gt-streak-rule">' + esc(net.rule) + ' 补一次 ' + net.cost + '，30 天里程碑才给 ' + net.mileBack + '。' + '</div>' +
      '</div>';
  }

  /* ---------- 自我赛 ---------- */
  function viewSelf(g) {
    var best = g.soloBest || {};
    var bestHTML = Object.keys(best).length
      ? Object.keys(best).map(function (k) { return '<div class="gt-best"><b>' + esc(k) + '</b><span>' + best[k] + '</span></div>'; }).join('')
      : '<span class="sd">还没有个人最好成绩。先跑一场，和自己比。</span>';
    return streakPanel(g, 'self', 'personal') +
      '<div class="panel"><h3>自我赛</h3><div class="sd">用户与自己的过去比。给自己和自己的账。随时开始，随时结束。</div>' +
      '<div class="gt-goal"><label>本周目标（例：比上周多完成三次专注）</label><input id="self-goal" class="input" placeholder="写一个能和自己比的目标"></div>' +
      '<button class="btn primary" id="self-start">开始自我赛</button>' +
      '<h4>个人最好成绩</h4><div class="gt-bests">' + bestHTML + '</div>' +
      '<div class="sd" style="margin-top:8px">阿刺：' + esc((C.BANTER || {}).soloNudge || '') + '</div></div>';
  }

  /* ---------- 事件绑定 ---------- */
  function bind() {
    if (!viewEl) return;
    viewEl.querySelectorAll('.gt-tab').forEach(function (b) {
      b.addEventListener('click', function () { activeTab = b.dataset.tab; render(); });
    });
    viewEl.querySelectorAll('[data-tier]').forEach(function (b) {
      b.addEventListener('click', function () {
        var j = G().joins[b.dataset.ev];
        if (j) { j.tier = b.dataset.tier; save(); render(); }
        else toast('先报名再选档位', '', true);
      });
    });
    viewEl.querySelectorAll('[data-enroll]').forEach(function (b) {
      b.addEventListener('click', function () {
        var g = G(), ev = g.events.filter(function (e) { return e.id === b.dataset.enroll; })[0];
        if (!ev) return;
        var r = C.enroll(g, ev, { now: now(), uid: 'me', tier: ev.tier || 'light' });
        if (!r.ok) return toast(r.message, '', true);
        save(); render();
        toast('报名成功', '默认隐身，想上榜自己打开');
        if (r.line) aci(r.line);
      });
    });
    viewEl.querySelectorAll('[data-quit]').forEach(function (b) {
      b.addEventListener('click', function () {
        var g = G(), ev = g.events.filter(function (e) { return e.id === b.dataset.quit; })[0];
        if (!ev) return;
        var r = C.quit(g, ev, { now: now() });
        if (!r.ok) return toast(r.message, '', true);
        save(); render(); toast(r.message);
      });
    });
    viewEl.querySelectorAll('[data-rank]').forEach(function (b) {
      b.addEventListener('click', function () {
        var g = G(), id = b.dataset.rank;
        var r = C.setRankVisible(g, id, !g.joins[id].rankVisible);
        save(); render(); toast(r.visible ? '已公开排名' : '已隐身');
        if (r.line) aci(r.line);
      });
    });
    viewEl.querySelectorAll('[data-checkin]').forEach(function (b) {
      b.addEventListener('click', function () { checkin(b.dataset.checkin); });
    });
    viewEl.querySelectorAll('[data-learn]').forEach(function (b) {
      b.addEventListener('click', function () { showLearn(b.dataset.learn); });
    });
    viewEl.querySelectorAll('[data-board]').forEach(function (b) {
      b.addEventListener('click', function () { showBoard(b.dataset.board); });
    });
    var mockStart = viewEl.querySelector('#mock-start');
    if (mockStart) mockStart.addEventListener('click', function () {
      var g = G();
      var sel = viewEl.querySelector('input[name="mock-task"]:checked');
      var pool = officialTasks();
      var t = pool[Number(sel ? sel.value : 0)] || pool[0];
      var ev = C.createEvent({ type: 'mock', name: '模拟赛 · ' + t.title, now: now(),
        startAt: now() - 1000, endAt: now() + 7 * C.dayMs(), tasks: [t] });
      g.events.push(ev);
      C.enroll(g, ev, { now: now(), uid: 'me' });
      save();
      toast('模拟赛已开', '完成一次就算', false);
      if ((C.BANTER || {}).mockOpen) aci(C.BANTER.mockOpen);
      // 直接给一次可判定进度（本地演示：点一次记录一天达标）
      var j = g.joins[ev.id];
      var rec = { taskId: t.id, done: true };
      if (t.judge === 'before_time') rec.beforeTime = '08:30';
      if (t.judge === 'focus') rec.focusMin = t.param;
      if (t.judge === 'study_check') rec.studyDone = true;
      if (t.judge === 'review') rec.reviewDone = true;
      if (t.judge === 'sleep_before') rec.sleepBefore = t.param;
      var jr = C.judge(ev, j, [rec]);
      if (jr.finished) {
        var st = C.settle(g, ev, jr, { now: now() });
        save(); toast('练习完成', '+' + st.gain + ' 里程');
        if ((C.BANTER || {}).mockDone) aci(C.BANTER.mockDone);
      }
      render();
    });
    var socialCreate = viewEl.querySelector('#social-create');
    if (socialCreate) socialCreate.addEventListener('click', function () {
      var g = G(), type = socialCreate.dataset.type;
      var checks = Array.prototype.slice.call(viewEl.querySelectorAll('input[name="social-task"]:checked'));
      var tasks = checks.map(function (c) {
        var t = officialTasks().filter(function (x) { return x.id === c.value; })[0];
        return t ? Object.assign({}, t, { source: 'official' }) : null;
      }).filter(Boolean);
      if (!tasks.length) return toast('至少选一道赛题', '', true);
      var ev = C.createEvent({ type: type, name: (type === 'team' ? '团队赛' : '个人邀请赛') + ' · 新赛事', now: now(),
        startAt: now(), endAt: now() + 7 * C.dayMs(), tasks: tasks,
        scope: type === 'team' ? 'internal' : 'private', rankPublic: false });
      g.events.push(ev);
      C.enroll(g, ev, { now: now(), uid: 'me' });
      C.saveTemplate(g, { name: ev.name, type: type, tasks: tasks, author: 'me' });
      save(); render();
      toast('已发起', '赛题已锁定 · 已存为模板', false);
      if ((C.BANTER || {}).taskCare) aci(C.BANTER.taskCare);
    });
    viewEl.querySelectorAll('[data-tpl]').forEach(function (b) {
      b.addEventListener('click', function () {
        var r = C.useTemplate(G(), b.dataset.tpl);
        toast(r.ok ? ('已载入模板：' + r.name) : r.message, '', !r.ok);
      });
    });
    var selfStart = viewEl.querySelector('#self-start');
    if (selfStart) selfStart.addEventListener('click', function () {
      var g = G(), goalEl = viewEl.querySelector('#self-goal');
      var goal = goalEl && goalEl.value.trim();
      if (!goal) return toast('先写一个能和自己比的目标', '', true);
      var ev = C.createEvent({ type: 'self', name: '自我赛 · ' + goal, now: now(), startAt: now(), endAt: now() + 7 * C.dayMs(),
        tasks: [{ id: 'self1', title: goal, judge: 'task_done', target: 1 }] });
      g.events.push(ev);
      C.enroll(g, ev, { now: now(), uid: 'me' });
      save(); render(); toast('自我赛已开始', '只和你自己的过去比');
      if ((C.BANTER || {}).soloNudge) aci(C.BANTER.soloNudge);
    });
  }

  /* ---------- 记录进度判定 ---------- */
  function checkin(eventId) {
    var g = G(), ev = g.events.filter(function (e) { return e.id === eventId; })[0], j = g.joins[eventId];
    if (!ev || !j) return;
    // 本地演示：每次点记录一天达标，按赛题构造记录
    var recs = [];
    (ev.tasks || []).forEach(function (t) {
      var r = { taskId: t.id, done: true };
      if (t.judge === 'before_time') r.beforeTime = '08:30';
      if (t.judge === 'focus') r.focusMin = t.param;
      if (t.judge === 'study_check') r.studyDone = true;
      if (t.judge === 'review') r.reviewDone = true;
      if (t.judge === 'sleep_before') r.sleepBefore = t.param;
      recs.push(r);
    });
    var jr = C.judge(ev, j, recs);
    j.progress.done = jr.done; j.progress.target = jr.target;
    if (jr.finished && j.status !== 'settled') {
      var st = C.settle(g, ev, jr, { now: now() });
      save(); render();
      toast('完赛！+' + st.gain + ' 里程', st.badge ? st.badge.name : '');
      if (st.line) aci(st.line);
    } else {
      save(); render(); toast('进度已记录', jr.done + ' / ' + jr.target);
    }
  }

  /* ---------- 排行榜（脱敏）+ 好友申请（只对公开者、点名次不人肉、四件套） ---------- */
  function showBoard(eventId) {
    var g = G(), ev = g.events.filter(function (e) { return e.id === eventId; })[0];
    if (!ev || !C.buildLeaderboard) return;
    // 本地演示：榜单数据取 joins（公开者），profile 用昵称；真实环境由云端拉公开者
    var profiles = {};
    Object.keys(g.joins || {}).forEach(function (uid) {
      var j = g.joins[uid];
      profiles[uid] = { name: j.uid || uid, nickname: j.uid || uid, badges: [] };
    });
    var rows = C.buildLeaderboard(ev, g.joins || {}, profiles);
    var cards = rows.map(function (c) {
      var isMe = c.uid === 'me';
      return '<div class="gt-board-row" data-uid="' + esc(c.uid) + '">' +
        '<span class="gt-board-rank">#' + c.rank + '</span>' +
        '<span class="gt-board-name">' + esc(c.nickname) + '</span>' +
        '<span class="gt-board-prog">' + (c.progress ? c.progress.done + '/' + c.progress.target : '—') + '</span>' +
        (isMe ? '<span class="sd">（我）</span>' : '<button class="btn small ghost" data-fr="' + esc(c.uid) + '">申请好友</button>') +
        '</div>';
    }).join('');
    var html = '<div class="gt-board"><h3>榜单 · ' + esc(ev.name) + '</h3>' +
      '<div class="sd">只显示公开排名的人。看不到真实姓名、联系方式和具体任务；想认识就点卡片申请，对方可无视。</div>' +
      '<div class="gt-board-list">' + (cards || '<span class="sd">还没有人公开排名。</span>') + '</div>' +
      '<div class="gt-board-note">拒绝只显示「未响应」，不通知对方；每天限发 8 条，被拒 30 天内不能再发。不显示「谁看过我」。</div>' +
      '</div>';
    var modal = document.createElement('div');
    modal.className = 'gt-modal-mask';
    modal.innerHTML = '<div class="gt-modal">' + html + '<button class="btn ghost" id="gt-board-close">关闭</button></div>';
    (document.getElementById('modal-root') || document.body).appendChild(modal);
    modal.querySelector('#gt-board-close').addEventListener('click', function () { modal.remove(); });
    modal.querySelectorAll('[data-fr]').forEach(function (b) {
      b.addEventListener('click', function () {
        var r = C.sendFriendRequest(g, 'me', b.dataset.fr, now());
        toast(r.ok ? '申请已发送' : r.message, '', !r.ok);
        if (r.ok) { save(); b.disabled = true; b.textContent = '已申请'; }
      });
    });
  }

  /* ---------- 赛后学习 ---------- */
  function showLearn(eventId) {
    var g = G(), ev = g.events.filter(function (e) { return e.id === eventId; })[0];
    if (!ev) return;
    // 冠军自述（Kaggle）+ 阿刺点评并列
    var w = C.getWriteup ? C.getWriteup(g, eventId) : { text: '' };
    var cands = C.learningCandidates(g, ev, g.joins, { viewerUid: 'me' });
    var cards = cands.map(function (c) {
      return '<div class="gt-learn-card"><b>第 ' + c.rank + ' 名 · ' + esc(c.uid) + '</b>' +
        '<div class="sd">' + (c.habits || []).map(function (h) { return '· ' + esc(h); }).join('<br>') + '</div>' +
        (c.banter ? '<div class="gt-aci">阿刺：' + esc(c.banter) + '</div>' : '') + '</div>';
    }).join('');
    var html = '<div class="gt-learn"><h3>看看前几名是怎么安排的</h3>' +
      '<div class="sd">不是看名次，是看方法。别人的排期是参考，不是标准答案。</div>' +
      '<div class="gt-writeup"><b>冠军自述</b><textarea id="gt-writeup-input" class="input" placeholder="我怎么安排的…">' + esc(w.text) + '</textarea>' +
      '<button class="btn small" id="gt-writeup-save">保存自述</button></div>' +
      '<div class="gt-learn-cards">' + (cards || '<span class="sd">暂无公开的排期安排。</span>') + '</div></div>';
    var modal = document.createElement('div');
    modal.className = 'gt-modal-mask';
    modal.innerHTML = '<div class="gt-modal">' + html + '<button class="btn ghost" id="gt-learn-close">关闭</button></div>';
    (document.getElementById('modal-root') || document.body).appendChild(modal);
    modal.querySelector('#gt-learn-close').addEventListener('click', function () { modal.remove(); });
    var saveW = modal.querySelector('#gt-writeup-save');
    if (saveW) saveW.addEventListener('click', function () {
      C.saveWriteup(g, eventId, modal.querySelector('#gt-writeup-input').value);
      save(); toast('冠军自述已保存');
    });
  }

  function mount(root, context) {
    ctx = context || {};
    viewEl = root;
    C = (typeof window !== 'undefined' && window.PQGauntletCore) ? window.PQGauntletCore : C;
    render();
  }

  return { mount: mount, render: render };
});

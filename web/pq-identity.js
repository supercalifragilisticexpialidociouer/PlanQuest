'use strict';
/* ------------------------------------------------------------------ *
 * 身份系统（纯逻辑，三端同源）
 *
 * 解决四件事，全都落在「你是个能履约的人」这条线上：
 *   1) 第一次打开不能是空白 —— 问候 / 新手契约 / 昨日对比
 *   2) 完成任务要有回声 —— 台词、飘分、进度推进、连续解锁
 *   3) 惩罚要前置 —— 快退出时才提醒，而不是第二天账单
 *   4) 积分要有意义出口 —— 称号 / 台词库 / 赦免券 / 见证权
 *
 * 这里不碰 DOM、不碰磁盘、不联网；谁调用谁负责落库。
 * ------------------------------------------------------------------ */
(function (root, factory) {
  var mod = factory();
  if (typeof module === 'object' && module.exports) module.exports = mod;
  else root.PQIdentity = mod;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  function num(v, d) { var n = Number(v); return isFinite(n) ? n : (d || 0); }

  /* ---------------- 称号阶梯 ----------------
   * 只认「契约履约天数」：当天排了任务且全部做完，才算一天。
   * 没排任务的日子既不加也不减（不惩罚空白日）。 */
  var TITLES = [
    { key: 'none', name: '尚未履约', minDays: 0, note: '还没有完整交付过一天契约' },
    { key: 'pledge', name: '初级履约者', minDays: 7, note: '连续交付满 7 天' },
    { key: 'guard', name: '契约卫士', minDays: 21, note: '交付满 21 天，说话开始有分量' },
    { key: 'tyrant', name: '自律暴君', minDays: 60, note: '交付满 60 天，连阿刺都懒得挑刺' },
  ];

  /* 契约履约统计：累计全做完的天数 + 当前连续天数
   * projects: [{ start:'YYYY-MM-DD', days:n, settlements:{date:{pct,owe,due,done}}, expired }]
   * today: 'YYYY-MM-DD'
   * 结算账本里 pct===100 视为交付；today 当天用 passed 参数显式给（因为还没结算）。 */
  function contractStats(projects, today, todayAllDone) {
    var days = {};
    var list = Array.isArray(projects) ? projects : [];
    for (var i = 0; i < list.length; i++) {
      var c = list[i] || {};
      var st = c.settlements || {};
      Object.keys(st).forEach(function (d) {
        var s = st[d] || {};
        if (num(s.due) > 0 && num(s.pct) >= 100) days[d] = true;
      });
    }
    if (todayAllDone) days[today] = true;
    var total = Object.keys(days).length;
    /* 当前连续：从今天（或昨天）往回数，允许今天还没做完 */
    var run = 0;
    var d = new Date(today + 'T00:00:00');
    if (!days[today]) d.setDate(d.getDate() - 1);
    for (var guard = 0; guard < 400; guard++) {
      var k = fmt(d);
      if (!days[k]) break;
      run++;
      d.setDate(d.getDate() - 1);
    }
    return { totalDays: total, run: run };
  }

  function fmt(d) {
    var m = d.getMonth() + 1, day = d.getDate();
    return d.getFullYear() + '-' + (m < 10 ? '0' : '') + m + '-' + (day < 10 ? '0' : '') + day;
  }

  function titleOf(totalDays) {
    var t = TITLES[0];
    for (var i = 0; i < TITLES.length; i++) if (num(totalDays) >= TITLES[i].minDays) t = TITLES[i];
    return { key: t.key, name: t.name, minDays: t.minDays, note: t.note };
  }

  function nextTitle(totalDays) {
    for (var i = 0; i < TITLES.length; i++) {
      if (TITLES[i].minDays > num(totalDays)) return { key: TITLES[i].key, name: TITLES[i].name, need: TITLES[i].minDays - num(totalDays) };
    }
    return null;
  }

  /* ---------------- 契约誓言：给未来的自己留一个坐标 ----------------
   * 不是任务，是坐标。首页顶部永远显示它，用户每天第一眼看见的是自己写下的那句话。
   * 强制但不重：可以从预设画像里选，也可以只写一个词。跳过要付心理成本。 */
  var VOW_PRESETS = [
    { key: 'health', word: '健康', line: '身体撑得住，才谈得上别的' },
    { key: 'free', word: '自由', line: '不再被截止日期追着跑' },
    { key: 'strong', word: '强大', line: '遇事有底气，不用解释' },
    { key: 'focus', word: '专注', line: '一天只把一件事做透' },
    { key: 'respected', word: '被尊重', line: '说的话有人信，做的事有人等' },
  ];
  var VOW_ASK = '如果一年后的你，活成了你最羡慕的样子，他的一天是什么样的？';
  var VOW_CONFIRM = '你写下来的这个人，是你真心想成为的，还是你觉得「应该」成为的？想清楚再回答我，因为接下来的路，我是认真的。';
  var VOW_SKIP_WARN = '你确定要跳过？这意味着你放弃了给未来的自己留一个坐标。我只能把你当成一个普通的打卡机器来对待了。你不会后悔？';

  var VOW_MAX = 60;

  function normalizeVow(v) {
    var o = v && typeof v === 'object' ? v : {};
    var text = String(o.text || '').trim().slice(0, VOW_MAX);
    return {
      text: text,
      preset: typeof o.preset === 'string' ? o.preset : '',
      at: Number(o.at) || 0,
      skipped: !!o.skipped,
      skippedAt: Number(o.skippedAt) || 0,
    };
  }

  /* 有了文字或选了预设，就算抛下锚点 */
  function vowReady(v) {
    var o = normalizeVow(v);
    return !!(o.text || o.preset);
  }

  function vowLine(v) {
    var o = normalizeVow(v);
    if (o.text) return o.text;
    for (var i = 0; i < VOW_PRESETS.length; i++) if (VOW_PRESETS[i].key === o.preset) return '成为' + VOW_PRESETS[i].word + '的人';
    return '';
  }

  /* ---------------- 阿刺的四副面孔 ----------------
   * 只有毒舌的是损友；会在对的时候换脸，才是伙伴。
   *   cheer   履约 → 傲娇的认可
   *   observe 连续 → 冷静的观察
   *   wake    濒临放弃 → 严厉的唤醒（念出他写下的那句话）
   *   quiet   真的失败 → 沉默的陪伴（不嘲讽） */
  function voice(mode, o) {
    var p = o || {};
    var vow = String(p.vow || '').trim();
    if (mode === 'cheer') {
      return p.allDone
        ? '哼，全做完了。看来我今天不用准备嘲讽台词了。'
        : '哼，做得不错嘛。离你写下的那个人，近了 ' + (p.pct === undefined ? '一点' : p.pct + '%') + '。不多，但你没后退。';
    }
    if (mode === 'observe') {
      var run = num(p.run);
      if (run >= 21) return '二十一天。习惯已经长在你身上了。接下来别用「忙」当借口。';
      if (run >= 7) return '七天。你已经开始形成习惯了。但真正的考验是第二周，别松懈。';
      return '三天。能撑过第三天的人不多，你是其中之一。继续。';
    }
    if (mode === 'wake') {
      return vow
        ? '你忘了你当初写下的那句话了吗？「' + vow + '」。需要我念给你听吗？'
        : '你还没写下你想成为谁。现在补上，还来得及。';
    }
    /* quiet */
    return '……还好吗？不急着解释。准备好了就重新开始，我在。';
  }

  /* 按当天状态自动选脸 */
  function voiceFor(ctx) {
    var c = ctx || {};
    if (num(c.done) >= num(c.total) && num(c.total) > 0) return voice('cheer', Object.assign({}, c, { allDone: true }));
    if (num(c.leftStreakDays) >= 1 && num(c.doneToday) === 0) return voice('quiet', c);
    if (num(c.hoursLeft) >= 0 && num(c.hoursLeft) <= 3 && num(c.done) < num(c.total)) return voice('wake', c);
    if (num(c.run) >= 3) return voice('observe', c);
    return voice('cheer', c);
  }

  /* ---------------- 理想距离报告 ----------------
   * 不比排名、不给假百分比：用它自己的速度算「还要多久」。
   * 样本不足时明说样本不足，不硬编一个天数。 */
  function distanceReport(o) {
    var p = o || {};
    var weekDone = num(p.weekDone), weekDue = num(p.weekDue);
    var totalDone = num(p.totalDone), activeDays = num(p.activeDays), span = num(p.span, 1);
    var vow = String(p.vow || '').trim();
    var who = vow || '你写下的那个人';
    if (!totalDone) {
      return { enough: false, lines: ['还没有可用的记录。先做一件，我才有东西给你算。'] };
    }
    var perDay = totalDone / Math.max(1, span);
    var perWeek = perDay * 7;
    var lines = [];
    if (weekDue > 0) {
      lines.push('这周你完成了 ' + weekDone + ' 个任务，排了 ' + weekDue + ' 个。');
    } else {
      lines.push('这周你完成了 ' + weekDone + ' 个任务。');
    }
    if (perWeek <= 0) {
      return { enough: false, lines: lines.concat(['样本太少，算不出「还要多久」。再走一周。']) };
    }
    /* 目标不是天数是坐标：用「稳定程度」表达，避免编一个精确到天的谎言 */
    var steady = activeDays / Math.max(1, span);
    var pace = steady >= 0.7 ? '稳' : (steady >= 0.4 ? '还行' : '偏慢');
    lines.push('按这个速度（每周约 ' + perWeek.toFixed(1) + ' 件），你离「' + who + '」不是差一个数字，是差 ' + (steady >= 0.7 ? '继续保持' : '把断掉的日子接回来') + '。');
    lines.push('中途可以休息，但别下车。');
    return { enough: true, perWeek: perWeek, steady: steady, pace: pace, lines: lines };
  }

  /* ---------------- 首屏：问候 / 昨日 / 新手契约 ---------------- */
  var GREETINGS = [
    { from: 5, to: 9, tag: '早', text: '哟，终于舍得睁眼了。今天打算真的做点事，还是继续收藏计划？' },
    { from: 9, to: 12, tag: '上午', text: '上午了。你现在打开它，说明还有救，别浪费这个念头。' },
    { from: 12, to: 14, tag: '午', text: '吃完饭了？那就别躺着。挑一件做掉，比刷半小时视频实在。' },
    { from: 14, to: 18, tag: '下午', text: '下午三点是最容易放弃的时段。你现在来，算你有点自觉。' },
    { from: 18, to: 22, tag: '晚', text: '晚上了。今天还剩多少没做？别跟我说「明天补」，我记性好得很。' },
    { from: 22, to: 24, tag: '深夜', text: '这个点还开着，要么是刚想起来，要么是睡不着。选一件最小的，做完就睡。' },
    { from: 0, to: 5, tag: '凌晨', text: '凌晨了还不睡？我不劝你努力，我劝你睡觉——明天再战。' },
  ];

  function greeting(hour) {
    var h = num(hour, new Date().getHours());
    for (var i = 0; i < GREETINGS.length; i++) {
      if (h >= GREETINGS[i].from && h < GREETINGS[i].to) return GREETINGS[i];
    }
    return GREETINGS[0];
  }

  /* 昨日对比：只讲事实，不编「超过 99% 用户」这种没有数据支撑的话 */
  function yesterdayLine(y) {
    var o = y || {};
    var focus = num(o.focus), done = num(o.done), due = num(o.due);
    if (due === 0 && focus === 0) return '昨天你什么都没记。没关系，空白也是记录——今天写第一笔。';
    if (due > 0 && done === 0) return '昨天排了 ' + due + ' 件，一件没动，专注 ' + focus + ' 分钟。今天的起点就是从这里往上。';
    if (due > 0 && done < due) return '昨天 ' + done + '/' + due + '，专注 ' + focus + ' 分钟。差的那几件，今天要不要补上？';
    return '昨天 ' + done + '/' + due + ' 全部做完，专注 ' + focus + ' 分钟。别飘，今天从零开始。';
  }

  /* 新手契约：不要求你努力，只要求你出现 */
  var NOVICE = { title: '今天打开 PlanQuest，就算完成 1 件事', points: 1, gain: 1 };

  /* 完成后的台词：认可，但绝不夸成「你真棒」 */
  function praise(o) {
    var p = o || {};
    var streak = num(p.streak), done = num(p.done), total = num(p.total);
    if (total > 0 && done >= total) return '全做完了。行吧，今天这句「可以」我给你。';
    if (streak >= 21) return '又是你。都已经做成习惯了，还要我夸？……做得不错。';
    if (streak >= 7) return '一周了还在这儿，看来不是三分钟热度。继续。';
    if (streak >= 3) return '三天了？你是不是被夺舍了。保持住，我倒要看看你能撑多久。';
    if (streak === 1) return '呵，居然真做了。看来你今天没打算当废物。';
    return '记下了。别停在这儿，下一件还没动。';
  }

  /* 连续完成解锁的额外台词（只在跨过阈值那天播一次） */
  var STREAK_LINES = {
    3: '三天了？你是不是被夺舍了。',
    7: '整整一周。行，我收回之前说你坚持不过三天的话。',
    21: '二十一天。习惯这东西，你居然真的养出来了。',
    60: '六十天。我现在挑你刺都得想想词了。',
  };

  function streakUnlock(streak) {
    return STREAK_LINES[num(streak)] || '';
  }

  /* ---------------- 惩罚前置 ----------------
   * 不是第二天给你账单，而是在你要走的那一刻拦一下。 */
  function quitWarn(o) {
    var p = o || {};
    var owe = num(p.owe);
    var lines = [
      '今天还有 ' + num(p.left) + ' 件契约任务没做。现在退出，这 ' + owe + ' 元就记在账上了。',
      '你设这个契约的时候，可不是这么说的。',
    ];
    if (num(p.pardon) > 0) lines.push('你还有一张赦免券。用掉它，这次不算——但只有这一张。');
    return {
      title: owe > 0 ? '现在退出，契约破裂' : '现在退出？',
      owe: owe,
      lines: lines,
      canPardon: num(p.pardon) > 0 && owe > 0,
    };
  }

  /* ---------------- 积分的意义出口 ---------------- */
  var REWARDS = [
    {
      key: 'pardon',
      name: '赦免券',
      cost: 60,
      once: true,
      stock: 1,
      desc: '一次免扣款。用了就没了，不补货——所以别拿来试探。',
    },
    {
      key: 'voice',
      name: '毒舌台词库',
      cost: 80,
      once: true,
      desc: '解锁阿刺的额外台词：更毒、更准，也更少重复。',
    },
    {
      key: 'witness',
      name: '见证权',
      cost: 120,
      once: true,
      desc: '打开历史回顾：三个月前的你 vs 现在的你，用你自己的数据说话。',
    },
    {
      key: 'title-guard',
      name: '称号 · 契约卫士',
      cost: 200,
      once: true,
      desc: '天数还没到也能先拿到称号。但放弃契约，它会灰掉。',
    },
    {
      key: 'title-tyrant',
      name: '称号 · 自律暴君',
      cost: 500,
      once: true,
      desc: '最高一档。戴上它就别再解释自己为什么没做完。',
    },
  ];

  function rewardOf(key) {
    for (var i = 0; i < REWARDS.length; i++) if (REWARDS[i].key === key) return REWARDS[i];
    return null;
  }

  function defaultState() {
    return {
      greeted: {},      // greeted['2026-12-01'] = true 当天问候是否已展示
      noviceAt: 0,      // 新手契约领取时间戳（0 = 还没领）
      pardon: 0,        // 赦免券库存（0/1）
      pardonUsedAt: 0,
      witnessAt: 0,     // 见证权解锁时间
      voiceAt: 0,       // 台词库解锁时间
      purchased: [],    // 已兑换 key 列表
      titleOwned: [],   // 花钱买到的称号 key
      revokedAt: 0,     // 最近一次契约放弃时间（称号置灰）
      vow: { text: '', preset: '', at: 0, skipped: false, skippedAt: 0 }, // 契约誓言（坐标）
      /* 关机 / 断电的断点：todayLeft 是今天的实时余量，dayLeft 是上一次关掉时的存档。
         两个都要留在盘上 —— 系统关机不会给你弹窗的机会。 */
      todayLeft: { date: '', left: 0, owe: 0, at: 0 },
      dayLeft: { date: '', left: 0, owe: 0, at: 0 },
      lastQuitAt: 0,    // 走弹窗退出的时间
      lastQuitOwe: 0,
    };
  }

  function normalizeDayLeft(v) {
    var o = v && typeof v === 'object' ? v : {};
    return {
      date: typeof o.date === 'string' ? o.date : '',
      left: num(o.left),
      owe: num(o.owe),
      at: num(o.at),
    };
  }

  function ensure(st) {
    var d = defaultState();
    var o = st && typeof st === 'object' ? st : {};
    var out = {};
    Object.keys(d).forEach(function (k) {
      if (k === 'greeted') out[k] = o[k] && typeof o[k] === 'object' ? o[k] : {};
      else if (k === 'vow') out[k] = normalizeVow(o[k]);
      else if (k === 'dayLeft' || k === 'todayLeft') out[k] = normalizeDayLeft(o[k]);
      else if (Array.isArray(d[k])) out[k] = Array.isArray(o[k]) ? o[k] : [];
      else out[k] = o[k] === undefined || o[k] === null ? d[k] : o[k];
    });
    return out;
  }

  /* 能否兑换：返回 { ok, reason } */
  function canRedeem(st, points, key) {
    var s = ensure(st);
    var r = rewardOf(key);
    if (!r) return { ok: false, reason: '没有这个兑换项' };
    if (s.purchased.indexOf(key) >= 0) return { ok: false, reason: '已经兑换过了' };
    if (key === 'pardon' && num(s.pardon) > 0) return { ok: false, reason: '你手上还有一张赦免券，先用掉再说' };
    if (num(points) < r.cost) return { ok: false, reason: '还差 ' + (r.cost - num(points)) + ' 分' };
    return { ok: true, reason: '' };
  }

  /* 兑换：返回新的 { state, points, message }，不改入参 */
  function redeem(st, points, key) {
    var chk = canRedeem(st, points, key);
    if (!chk.ok) return { ok: false, reason: chk.reason };
    var s = ensure(st);
    var r = rewardOf(key);
    s.purchased = s.purchased.concat([key]);
    if (key === 'pardon') s.pardon = 1;
    if (key === 'witness') s.witnessAt = Date.now();
    if (key === 'voice') s.voiceAt = Date.now();
    if (key === 'title-guard' || key === 'title-tyrant') s.titleOwned = s.titleOwned.concat([key.replace('title-', '')]);
    return { ok: true, state: s, points: num(points) - r.cost, message: r.name + ' 已到手' };
  }

  /* 当前生效称号：买到的称号与天数称号取更高一档 */
  function effectiveTitle(st, totalDays) {
    var s = ensure(st);
    var byDays = titleOf(totalDays);
    var order = { none: 0, pledge: 1, guard: 2, tyrant: 3 };
    var best = byDays;
    (s.titleOwned || []).forEach(function (k) {
      if ((order[k] || 0) > (order[best.key] || 0)) best = titleOf(TITLES.filter(function (t) { return t.key === k; })[0] ? TITLES.filter(function (t) { return t.key === k; })[0].minDays : 0);
    });
    var revoked = !!s.revokedAt && (Date.now() - s.revokedAt) < 7 * 86400000;
    return { key: best.key, name: best.name, note: best.note, revoked: revoked };
  }

  /* 放弃契约后的嘲讽 */
  function revokeLine(titleName) {
    return '哟，「' + (titleName || '初级履约者') + '」？我看是「初级逃避者」吧。';
  }

  /* 历史回顾（见证权）：用自己的账本说话，不编数据 */
  function historyReview(data, todayKey) {
    var log = (data && data.log) || {};
    var keys = Object.keys(log).sort();
    if (!keys.length) return { empty: true, lines: ['还没有记录。见证权先放着，等你有点东西可看再来。'] };
    var first = keys[0];
    var days = Object.keys(log).filter(function (k) {
      return Object.keys(log[k] || {}).some(function (id) { return log[k][id] && log[k][id].status === 'done'; });
    });
    var totalDone = 0;
    keys.forEach(function (k) {
      Object.keys(log[k] || {}).forEach(function (id) { if (log[k][id] && log[k][id].status === 'done') totalDone++; });
    });
    var span = Math.max(1, Math.round((new Date(todayKey) - new Date(first)) / 86400000) + 1);
    var lines = [
      '从 ' + first + ' 到现在，' + span + ' 天里你有 ' + days.length + ' 天真正动过手。',
      '累计完成 ' + totalDone + ' 件事。平均每 ' + Math.max(1, Math.round(span / Math.max(1, days.length))) + ' 天有一件落地。',
      days.length >= span / 2 ? '一半以上的日子你都在。这不是运气，是习惯。' : '断过，但还在回来——这比一直没断更难。',
    ];
    return { empty: false, first: first, span: span, activeDays: days.length, totalDone: totalDone, lines: lines };
  }

  return {
    TITLES: TITLES,
    NOVICE: NOVICE,
    REWARDS: REWARDS,
    GREETINGS: GREETINGS,
    contractStats: contractStats,
    titleOf: titleOf,
    nextTitle: nextTitle,
    greeting: greeting,
    yesterdayLine: yesterdayLine,
    praise: praise,
    streakUnlock: streakUnlock,
    quitWarn: quitWarn,
    rewardOf: rewardOf,
    defaultState: defaultState,
    ensure: ensure,
    canRedeem: canRedeem,
    redeem: redeem,
    effectiveTitle: effectiveTitle,
    revokeLine: revokeLine,
    VOW_PRESETS: VOW_PRESETS,
    VOW_ASK: VOW_ASK,
    VOW_CONFIRM: VOW_CONFIRM,
    VOW_SKIP_WARN: VOW_SKIP_WARN,
    normalizeVow: normalizeVow,
    vowReady: vowReady,
    vowLine: vowLine,
    voice: voice,
    voiceFor: voiceFor,
    distanceReport: distanceReport,
    historyReview: historyReview,
    fmt: fmt,
  };
});

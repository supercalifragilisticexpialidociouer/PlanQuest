'use strict';
/* ------------------------------------------------------------------ *
 * 认知层（纯逻辑，三端同源）：把《认知觉醒》里能落成规则的部分先做出来。
 *
 *   1) 三个大脑 → 阿刺三层人格（本能 / 情绪 / 理智）的切换依据
 *   2) 七个小球 → 每日活跃任务上限 7，超出进「待办池」
 *   3) 清晰     → 模糊任务检测（「好好学习」不算任务）
 *   4) 一对翅膀 → 复盘三问
 *   5) 生理节律 → 体力 23 / 情绪 28 / 智力 33 天正弦曲线
 *   6) 伙伴语言 → 一套统一口径的改名表
 *
 * 不碰 DOM、不碰磁盘、不联网。生物节律是娱乐性参考，不做医疗或决策依据。
 * ------------------------------------------------------------------ */
(function (root, factory) {
  var mod = factory();
  if (typeof module === 'object' && module.exports) module.exports = mod;
  else root.PQCognition = mod;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  function num(v, d) { var n = Number(v); return isFinite(n) ? n : (d || 0); }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

  /* ---------------- 1. 三个大脑 ---------------- */
  var BRAINS = {
    instinct: { key: 'instinct', name: '本能脑', line: '哟，又来了？我以为你今天要躺平呢。' },
    emotion: { key: 'emotion', name: '情绪脑', line: '卧槽？你真做了？我收回刚才的话。' },
    reason: { key: 'reason', name: '理智脑', line: '你刚才想刷视频，是因为任务太难，还是单纯不想动？' },
  };

  /* 按当下状态选一层：懈怠→本能；刚完成/失败→情绪；复盘/迷茫→理智 */
  function brainMode(ctx) {
    var c = ctx || {};
    if (c.reviewing) return BRAINS.reason;
    if (c.justDone || c.justFailed) return BRAINS.emotion;
    if (num(c.idleHours) >= 3 || (num(c.done) === 0 && num(c.total) > 0 && num(c.hoursLeft) <= 6)) return BRAINS.instinct;
    if (num(c.done) >= num(c.total) && num(c.total) > 0) return BRAINS.emotion;
    return BRAINS.reason;
  }

  /* ---------------- 2. 七个小球 ---------------- */
  var DAILY_MAX = 7;

  function capCheck(activeCount, max) {
    var n = num(activeCount), m = num(max, DAILY_MAX);
    if (n < m) return { ok: true, over: 0 };
    return {
      ok: false,
      over: n - m + 1,
      title: '等等。',
      line: '你手上已经有 ' + n + ' 件事了。你确定你的脑子装得下第 ' + (n + 1) + ' 件？历史上试图一天做 8 件事的人，最后一件都没做完。要不要先清一清？',
      keep: '我就要加，后果自负',
      clean: '接受建议，先清旧任务',
    };
  }

  /* ---------------- 3. 清晰：模糊任务检测 ---------------- */
  var VAGUE_WORDS = ['好好学习', '学习', '努力', '多锻炼', '锻炼身体', '健身', '看书', '读书', '学英语', '复习', '整理一下', '早点睡', '减肥', '提升自己', '要做的事'];
  var QUANT = /(\d+|[一二三四五六七八九十百千]+)\s*(个|页|篇|遍|次|分钟|小时|公里|米|组|章|节|单词|字|题|杯|步)/;

  /* 明确可衡量 = 有数量词，或动作足够具体（动词 + 对象） */
  function isVague(title) {
    var t = String(title || '').trim();
    if (!t) return { vague: true, reason: '空标题' };
    if (QUANT.test(t)) return { vague: false };
    for (var i = 0; i < VAGUE_WORDS.length; i++) {
      if (t === VAGUE_WORDS[i]) return { vague: true, reason: '只有方向，没有数量' };
    }
    if (t.length <= 3) return { vague: true, reason: '太短，看不出做什么' };
    return { vague: false };
  }

  function vagueDialog(title) {
    return {
      title: '「' + String(title || '').trim() + '」的意思是？',
      line: '背 10 个单词算不算？读一页书算不算？你给我一个具体的数字，我才知道怎么帮你庆祝。',
      fix: '好，我改具体',
      keep: '就这样，我心里有数',
      followUp: '你刚才完成了「' + String(title || '').trim() + '」。具体做了什么？下次写清楚点，我好给你鼓掌。',
    };
  }

  /* ---------------- 4. 一对翅膀：复盘三问 ---------------- */
  var REVIEW_QUESTIONS = [
    '今天哪个瞬间差点放弃？是什么拉住了你？',
    '今天哪个任务最轻松？为什么？',
    '如果今天重来，你会改变哪一个决定？',
  ];

  function reviewPrompt(skipDays) {
    var n = num(skipDays);
    if (n >= 3) {
      return '你已经 ' + n + ' 天没复盘了。我不是要管你，只是提醒你——不复盘的人，容易在同一条沟里摔倒两次。你确定要继续赶路？';
    }
    return '今天的任务都搞定了。要不要花 30 秒回头看一眼？很多人走得太快，忘了自己为什么出发。';
  }

  /* ---------------- 5. 生理节律（娱乐性参考） ---------------- */
  var CYCLES = { physical: 23, emotional: 28, intellectual: 33 };
  var LINES = [
    { key: 'physical', name: '体力', color: 'red', means: '体能、耐力、免疫力', good: '去干最费体力的那件事' },
    { key: 'emotional', name: '情绪', color: 'blue', means: '心情、社交、创造力', good: '去谈事、去写、去见人' },
    { key: 'intellectual', name: '智力', color: 'green', means: '逻辑、记忆、决策', good: '学最难的那一门' },
  ];

  function daysBetween(a, b) {
    var d1 = new Date(a + 'T00:00:00'), d2 = new Date(b + 'T00:00:00');
    if (isNaN(d1) || isNaN(d2)) return 0;
    return Math.floor((d2 - d1) / 86400000);
  }

  function curve(birth, date, period) {
    var d = daysBetween(birth, date);
    return Math.round(Math.sin((d / period) * Math.PI * 2) * 100);
  }

  /* 单日三条线 + 综合分 */
  function rhythmDay(birth, date) {
    var out = {
      physical: curve(birth, date, CYCLES.physical),
      emotional: curve(birth, date, CYCLES.emotional),
      intellectual: curve(birth, date, CYCLES.intellectual),
    };
    out.avg = Math.round((out.physical + out.emotional + out.intellectual) / 3);
    return out;
  }

  /* 一段时间的三条曲线：from/to 是相对今天的偏移天数 */
  function rhythmSeries(birth, date, from, to) {
    var a = num(from, -10), b = num(to, 10);
    var list = [];
    var base = new Date(date + 'T00:00:00');
    for (var i = a; i <= b; i++) {
      var d = new Date(base.getTime());
      d.setDate(d.getDate() + i);
      var k = d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
      var one = rhythmDay(birth, k);
      list.push({ date: k, off: i, physical: one.physical, emotional: one.emotional, intellectual: one.intellectual, avg: one.avg });
    }
    return list;
  }

  /* 五种趋势：↗上升 / ↘下降 / →平稳 / ↑即将冲顶 / ↓即将触底 */
  function trendState(v, d) {
    var val = num(v), delta = num(d);
    if (Math.abs(delta) <= 1) return { key: 'flat', arrow: '→', label: '平稳' };
    if (val > 60 && delta > 0) return { key: 'peak', arrow: '↑', label: '即将冲顶' };
    if (val < -60 && delta < 0) return { key: 'bottom', arrow: '↓', label: '即将触底' };
    if (delta > 0) return { key: 'up', arrow: '↗', label: '上升中' };
    return { key: 'down', arrow: '↘', label: '下降中' };
  }

  /* 今日判定 + 台词：综合档位（高/正常/低）与单项极端（>85 / <15） */
  function rhythmVerdict(r) {
    if (!r || r.avg === undefined) return { level: 'none', lines: [] };
    var avg = num(r.avg);
    var level = avg > 70 ? 'high' : avg >= 30 ? 'normal' : 'low';
    var lines = [];
    if (level === 'high') lines.push('你今天三条线都在高位。理论上你干啥啥行。别浪费了，去干那件你最怕的事。');
    else if (level === 'low') lines.push('你今天三条线都在低位。别逞强。活着就行，能完成一件事就算你赢。');
    else lines.push('今天正常水平。别指望状态帮你，也别拿状态当借口。');
    var singles = [];
    for (var i = 0; i < LINES.length; i++) {
      var L = LINES[i], v = num(r[L.key]);
      if (v > 85) {
        singles.push({ key: L.key, kind: 'high', text: '你今天' + L.name + '爆表。适合' + L.good + '。别用来刷短视频。' });
      } else if (v < 15) {
        singles.push({ key: L.key, kind: 'low', text: '你今天' + L.name + '见底。建议你避开要用' + L.name + '的任务，或者直接休息。' });
      }
    }
    return { level: level, lines: lines.concat(singles.map(function (s) { return s.text; })), singles: singles, avg: avg };
  }

  /* 契约难度建议 */
  function advise(avg) {
    var a = num(avg);
    if (a > 60) return { key: 'high', level: '可以硬一点', line: '今天状态在线，正常或略高难度都扛得住。' };
    if (a >= 30) return { key: 'mid', level: '中等难度', line: '选中等难度。别贪，也别怂。' };
    return { key: 'low', level: '安排恢复性任务', line: '你今天三条线都在低位，别跟自己过不去。选个简单的，活下来就行。' };
  }

  /* 兼容旧接口：当日三条线 + 明日涨跌 */
  function biorhythm(birth, date, nextDate) {
    if (!birth) return { ok: false, reason: '还没填出生日期' };
    var out = rhythmDay(birth, date);
    out.ok = true;
    if (nextDate) {
      var nx = rhythmDay(birth, nextDate);
      out.trend = {
        physical: nx.physical - out.physical,
        emotional: nx.emotional - out.emotional,
        intellectual: nx.intellectual - out.intellectual,
      };
      out.next = nx;
      out.states = {
        physical: trendState(out.physical, out.trend.physical),
        emotional: trendState(out.emotional, out.trend.emotional),
        intellectual: trendState(out.intellectual, out.trend.intellectual),
      };
    }
    return out;
  }

  /* 每日首次打开时的整体一句话（保留旧接口） */
  function rhythmLine(r) {
    if (!r || !r.ok) return '';
    return rhythmVerdict(r).lines[0] || '';
  }

  function rhythmTone(r) {
    if (!r || !r.ok) return { sat: 0, light: 0 };
    var sat = r.avg > 70 ? 0.05 : 0;
    var light = r.avg < 30 ? -0.05 : 0;
    return { sat: sat, light: light };
  }

  /* ---------------- 5b. 手动纠偏：限次 / 日志 / 重置 ----------------
     用户说「今天就是不行」，比算法准。但一天每条线最多改 3 次（生日当天 10 次），
     免得改到算法人格分裂。所有操作留日志，可一键重置基线。 */
  var ADJUST_LIMIT = 3;
  var ADJUST_LIMIT_BIRTHDAY = 10;
  var ADJUST_LOG_MAX = 200;

  function adjustLimit(isBirthday) { return isBirthday ? ADJUST_LIMIT_BIRTHDAY : ADJUST_LIMIT; }

  function adjustUsed(state, date, key) {
    var c = state && state.count && state.count[date] ? num(state.count[date][key]) : 0;
    return c;
  }

  /* 纯函数：返回新的认知状态（不落盘） */
  function applyAdjust(state, date, key, value, isBirthday) {
    var st = state && typeof state === 'object' ? state : {};
    st.today = st.today && typeof st.today === 'object' ? st.today : {};
    st.count = st.count && typeof st.count === 'object' ? st.count : {};
    st.log = Array.isArray(st.log) ? st.log : [];
    var used = adjustUsed(st, date, key);
    var limit = adjustLimit(isBirthday);
    if (used >= limit) {
      return {
        ok: false,
        used: used,
        limit: limit,
        line: '今天这条线你已经改了 ' + used + ' 次。' + (isBirthday ? '生日也不能一直改，歇会儿。' : '算法快被你改到人格分裂了，明天再来。'),
      };
    }
    var day = st.today[date] && typeof st.today[date] === 'object' ? st.today[date] : {};
    var from = day[key] === undefined ? null : day[key];
    if (value === null || value === undefined || value === 'reset') delete day[key];
    else day[key] = clamp(Math.round(num(value)), -100, 100);
    st.today[date] = day;
    var cnt = st.count[date] && typeof st.count[date] === 'object' ? st.count[date] : {};
    cnt[key] = used + 1;
    st.count[date] = cnt;
    st.log.push({ at: Date.now(), date: date, key: key, from: from, to: day[key] === undefined ? null : day[key] });
    if (st.log.length > ADJUST_LOG_MAX) st.log = st.log.slice(-ADJUST_LOG_MAX);
    return { ok: true, used: used + 1, limit: limit, value: day[key] === undefined ? null : day[key] };
  }

  var ADJUST_LINES = {
    low: '你说今天是低谷？行，我信你。但别滥用这功能，不然算法会人格分裂。',
    high: '你说今天是高潮？收到。那你去干点大事，别浪费了这个状态。',
    reset: '恢复默认了。算法重新接管。祝你好运。',
    custom: '你说了算。但明天我可不管了。',
  };

  /* 快捷按钮那一档：整体很差 / 很好 → ±60 */
  var QUICK_VALUE = 60;

  /* ---------------- 5c. 生日 ---------------- */
  function birthdayInfo(birth, today) {
    if (!birth || !/^\d{4}-\d{2}-\d{2}$/.test(birth)) return { ok: false, isBirthday: false, isMonth: false, daysTo: -1, age: 0 };
    var bm = birth.slice(5, 7), bd = birth.slice(5, 10);
    var tm = today.slice(5, 7), td = today.slice(5, 10);
    var isBirthday = bm + '-' + bd.slice(3) === tm + '-' + td.slice(3);
    var y = num(today.slice(0, 4)), by = num(birth.slice(0, 4));
    var age = isBirthday ? y - by : 0;
    var daysTo = -1;
    if (!isBirthday) {
      var thisYear = new Date(y + '-' + bm + '-' + bd.slice(3) + 'T00:00:00');
      if (isNaN(thisYear)) return { ok: true, isBirthday: false, isMonth: bm === tm, daysTo: -1, age: 0 };
      if (thisYear < new Date(today + 'T00:00:00')) thisYear = new Date((y + 1) + '-' + bm + '-' + bd.slice(3) + 'T00:00:00');
      daysTo = daysBetween(today, thisYear.getFullYear() + '-' + ('0' + (thisYear.getMonth() + 1)).slice(-2) + '-' + ('0' + thisYear.getDate()).slice(-2));
    }
    return { ok: true, isBirthday: isBirthday, isMonth: bm === tm, daysTo: daysTo, age: age };
  }

  var BIRTHDAY_LINES = {
    open: '今天你生日。按理说我应该祝你生日快乐。但你知道我不太会说人话……所以，生日快乐。就这一次，明年别指望了。',
    high: '你今天生日，三条线还都在高位。老天爷都在帮你。别浪费了。',
    low: '你今天生日，但三条线都在低位。没事，今天你有光环，低谷也能打。',
    mixed: '你今天生日，曲线有高有低。挑你擅长的干，别跟短板较劲。',
    monthLazy: '你生日月诶，能不能给这一年开个好头？',
    monthDone: '不错嘛，生日月果然有 buff。',
    monthFail: '行吧，生日月允许你犯错一次。就一次。',
    monthEnd: '生日月过了。你不再是那个被偏爱的孩子了。回来干活。',
    halo: '生日光环已激活：当日打卡双倍里程，外加一张让我闭嘴 1 小时的券。别浪费了，一年就这一次。别的以后再说。',
    expire30: '你的生日光环还有 30 分钟过期。没用完的闭嘴券会自动作废。还有什么想干的赶紧。',
    after: '生日过了。光环消失了。你又是那个普通人了。明年再见。',
  };

  function birthdayTone(r, info) {
    if (!info || !info.isBirthday) return '';
    if (!r || r.avg === undefined) return BIRTHDAY_LINES.open;
    if (r.avg > 70) return BIRTHDAY_LINES.high;
    if (r.avg < 30) return BIRTHDAY_LINES.low;
    return BIRTHDAY_LINES.mixed;
  }

  /* ---------------- 6. 伙伴语言 ---------------- */
  var WORDS = {
    task: '约定',
    points: '印记',
    graylist: '迷途',
    fine: '契约金',
    checkin: '留痕',
    level: '旅程',
    achievement: '里程碑',
  };

  function say(key) { return WORDS[key] || key; }

  return {
    BRAINS: BRAINS,
    DAILY_MAX: DAILY_MAX,
    REVIEW_QUESTIONS: REVIEW_QUESTIONS,
    WORDS: WORDS,
    CYCLES: CYCLES,
    LINES: LINES,
    QUICK_VALUE: QUICK_VALUE,
    ADJUST_LINES: ADJUST_LINES,
    BIRTHDAY_LINES: BIRTHDAY_LINES,
    brainMode: brainMode,
    capCheck: capCheck,
    isVague: isVague,
    vagueDialog: vagueDialog,
    reviewPrompt: reviewPrompt,
    biorhythm: biorhythm,
    rhythmDay: rhythmDay,
    rhythmSeries: rhythmSeries,
    trendState: trendState,
    rhythmVerdict: rhythmVerdict,
    advise: advise,
    rhythmLine: rhythmLine,
    rhythmTone: rhythmTone,
    adjustLimit: adjustLimit,
    adjustUsed: adjustUsed,
    applyAdjust: applyAdjust,
    birthdayInfo: birthdayInfo,
    birthdayTone: birthdayTone,
    daysBetween: daysBetween,
    say: say,
  };
});

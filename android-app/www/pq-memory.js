/* 阿刺对话三层查表引擎：状态表 → 记忆表 → 性格表 → 生成对话
 * 所谓"学习"就是三张表的动态维护（统计/增删改/微调），纯本地、零网络。
 * 桌面 / 网页 / 安卓同源。
 *
 * 口径：对用户说"阿刺会记住你的习惯"，绝不说"学习 / AI / 上传"。
 * 记忆模糊化：只说"上周二"，不说"2026-11-22 09:15"。
 * 性格微调单次 ≤ 0.5，慢变才自然。
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.PQMemory = api;
})(typeof window !== 'undefined' ? window : this, function () {
  'use strict';

  var DAY = 86400000;

  /* ---------------- 第一层：状态表（事件 + 用户状态 → 意图标签） ---------------- */
  function intentOf(event, user) {
    var u = user || {};
    var combo = Number(u.combo || 0);
    var sinceBreak = Number(u.daysSinceBreak || 0);
    switch (event) {
      case 'taskDone':
        return combo > 7 ? '鼓励' : (combo <= 0 ? '嘲讽' : '鼓励');
      case 'idle':
        return sinceBreak < 3 ? '威胁' : (sinceBreak > 30 ? '温和提醒' : '催促');
      case 'visitorArrive':
        return (Number(u.localBite || 5) >= 7) ? '挑衅问候' : '礼貌试探';
      case 'disconnect':
        return '失望';
      case 'comboBreak':
        return '嘲讽';
      default:
        return '日常';
    }
  }

  /* ---------------- 记忆表 ---------------- */
  function defaultState() {
    return {
      petId: 'AC-001',
      personality: { toxicity: 7, tsundere: 8, diligence: 5 },
      memory: [],   // { id, type, date(ts), detail, weight, petId }
      stats: { commonBreakTime: '', weakDay: '', strongTaskType: '' },
      seq: 0,
    };
  }

  function normalize(s) {
    var d = defaultState();
    var o = Object.assign({}, d, s || {});
    o.personality = Object.assign({}, d.personality, o.personality || {});
    o.memory = Array.isArray(o.memory) ? o.memory.slice(-500) : [];
    o.stats = Object.assign({}, d.stats, o.stats || {});
    o.seq = Number(o.seq) || 0;
    return o;
  }

  /* 增加一条记忆。weight 越高越容易被查到（超常发挥/超级摆烂权重高）。 */
  function addMemory(state, item) {
    var s = normalize(state);
    if (!item || !item.type) return { ok: false, message: '记忆没类型', state: s };
    s.seq++;
    var rec = {
      id: 'M' + String(s.seq).padStart(3, '0'),
      type: String(item.type),
      date: Number(item.date) || Date.now(),
      detail: String(item.detail || ''),
      weight: Math.max(1, Math.min(10, Number(item.weight) || 5)),
      petId: item.petId || s.petId,
    };
    s.memory.push(rec);
    return { ok: true, state: s, record: rec };
  }

  /* 删除 / 归档：> 90 天且权重 ≤ 3 的记忆自动清理 */
  function prune(state, now) {
    var s = normalize(state);
    var t = now || Date.now();
    var before = s.memory.length;
    s.memory = s.memory.filter(function (m) {
      return (t - m.date) <= 90 * DAY || m.weight > 3;
    });
    return { ok: true, state: s, removed: before - s.memory.length };
  }

  var INTENT_TO_TYPE = {
    '鼓励': ['burst', 'taskDone'],
    '嘲讽': ['combo_break', 'slack'],
    '威胁': ['slack', 'combo_break'],
    '温和提醒': ['slack'],
    '催促': ['slack'],
    '失望': ['combo_break'],
    '挑衅问候': ['visitor', 'burst'],
    '礼貌试探': ['visitor'],
    '日常': [],
  };

  function fuzzyWhen(ts, now) {
    if (!ts) return '';
    var days = Math.floor(((now || Date.now()) - Number(ts)) / DAY);
    if (days <= 0) return '今天';
    if (days === 1) return '昨天';
    if (days <= 3) return '前几天';
    if (days <= 7) return '上周';
    if (days <= 14) return '上上周';
    return '很久以前';
  }

  /* 第二层：记忆查表。按意图匹配事件类型，按"时效性 × 权重"排序，取最相关一条。 */
  function queryMemory(state, intent, petId, now) {
    var s = normalize(state);
    var t = now || Date.now();
    var types = INTENT_TO_TYPE[intent] || [];
    var candidates = s.memory.filter(function (m) {
      return (!petId || m.petId === petId) && types.indexOf(m.type) >= 0;
    });
    if (!candidates.length) return null;
    var scored = candidates.map(function (m) {
      var ageDays = Math.max(0, (t - m.date) / DAY);
      var recency = Math.max(0.1, 1 - ageDays / 60); // 60 天内线性衰减
      return { m: m, score: m.weight * recency };
    }).sort(function (a, b) { return b.score - a.score; });
    var top = scored[0].m;
    return {
      id: top.id,
      type: top.type,
      when: fuzzyWhen(top.date, t),
      detail: top.detail,
      weight: top.weight,
    };
  }

  /* ---------------- 第三层：性格表（句式库） ---------------- */
  var PATTERNS = {
    cactus:    ['你又…', '呵，…', '行吧…'],
    rose:      ['亲爱的，你…', '哟，…', '我早说了…'],
    hedgehog:  ['没事…', '下次注意…', '尽力就好…'],
    chestnut:  ['事实是…', '账我记着…', '照数算…'],
    porcupine: ['你丫…', '就这？', '废物…'],
  };

  var INTENT_TEMPLATE = {
    '鼓励': '不错嘛，{mem}。虽然我知道你明天大概率又会躺回去。',
    '嘲讽': '又来？{mem}你是好了伤疤忘了疼是吧？',
    '威胁': '再不动？上次{mem}，这次我可不只嘴上说说。',
    '温和提醒': '歇够了吧？{mem}。慢慢来，别硬撑。',
    '催促': '该动了。{mem}。',
    '失望': '算了。{mem}。我连骂都懒得骂了。',
    '挑衅问候': '哟，来新的了？{mem}别碍着我盯人。',
    '礼貌试探': '来了？坐。{mem}别客气。',
    '日常': '……{mem}你自己看着办。',
  };

  function decorate(skinId, text, traits) {
    var pats = PATTERNS[skinId] || PATTERNS.cactus;
    var t = traits || {};
    var bite = Number(t.toxicity || t.bite || 5);
    var out = text;
    if (bite >= 8 && /不错|还行|行吧/.test(out)) out = out.replace('不错嘛', '就这');
    if ((t.tsundere || t.tsun || 0) >= 8 && /别客气|没事/.test(out)) out += '（才不是关心你）';
    // 句式前缀（轻度，避免生硬）：取一个句式库的开头词
    if (pats && pats.length && Math.random() < 0.3) {
      var prefix = pats[Math.floor(Math.random() * pats.length)].replace('…', '');
      if (prefix && out.indexOf(prefix) !== 0) out = prefix + '，' + out;
    }
    return out;
  }

  /* 三层查表生成对话：状态 → 意图 → 记忆 → 性格 → 文本 */
  function generate(state, opts) {
    var s = normalize(state);
    var o = opts || {};
    var intent = o.intent || intentOf(o.event, o.user);
    var mem = queryMemory(s, intent, o.petId || s.petId, o.now);
    var memPart = mem ? (mem.when + (mem.detail ? '你' + mem.detail : '')) : '';
    var tpl = INTENT_TEMPLATE[intent] || INTENT_TEMPLATE['日常'];
    var text = tpl.replace('{mem}', memPart).replace(/。{2,}/g, '。').replace(/^，/, '');
    text = decorate(o.skin || 'cactus', text, o.traits || s.personality);
    return { ok: true, intent: intent, memory: mem, text: text, state: s };
  }

  /* 状态表"学习"：统计用户行为模式（纯统计，无 AI） */
  function learnStats(state, events) {
    var s = normalize(state);
    var list = Array.isArray(events) ? events : [];
    var breakHours = {}, weakDays = {}, taskTypes = {};
    list.forEach(function (e) {
      if (e.type === 'combo_break' && e.date) {
        var d = new Date(e.date);
        var key = d.getHours() < 12 ? '上午' : (d.getHours() < 18 ? '下午' : '晚上');
        breakHours[key] = (breakHours[key] || 0) + 1;
      }
      if (e.type === 'slack' && e.date) {
        var day = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][new Date(e.date).getDay()];
        weakDays[day] = (weakDays[day] || 0) + 1;
      }
      if (e.type === 'taskDone' && e.taskType) taskTypes[e.taskType] = (taskTypes[e.taskType] || 0) + 1;
    });
    function top(obj) { var k = Object.keys(obj).sort(function (a, b) { return obj[b] - obj[a]; }); return k[0] || ''; }
    s.stats.commonBreakTime = top(breakHours);
    s.stats.weakDay = top(weakDays);
    s.stats.strongTaskType = top(taskTypes);
    return { ok: true, state: s, stats: s.stats };
  }

  /* 性格表微调（战友同化）：完成率高 → 毒舌降、傲娇升；低 → 毒舌升。
   * 单次调整幅度 ≤ 0.5，慢变才自然。 */
  function adjustPersonality(state, completionRate, days) {
    var s = normalize(state);
    var n = Number(completionRate);
    if (!isFinite(n)) return { ok: false, message: '完成率无效', state: s };
    var rate = Math.max(0, Math.min(1, n));
    // 原始公式：toxicity -= (rate - 0.5) * 0.01 * days；单次封顶 0.5
    var deltaRaw = -((rate - 0.5) * 0.01) * Math.max(1, Number(days) || 1);
    var delta = Math.max(-0.5, Math.min(0.5, deltaRaw));
    var p = s.personality;
    p.toxicity = Math.max(1, Math.min(10, Math.round((p.toxicity + delta) * 100) / 100));
    // 长期表现好，嘴更硬心更软：傲娇缓慢上升；差则微降
    var tsunDelta = Math.max(-0.2, Math.min(0.2, (rate - 0.5) * 0.2));
    p.tsundere = Math.max(1, Math.min(10, Math.round((p.tsundere + tsunDelta) * 100) / 100));
    return { ok: true, state: s, personality: p, changed: Math.abs(delta) };
  }

  return {
    DAY: DAY,
    intentOf: intentOf,
    defaultState: defaultState,
    normalize: normalize,
    addMemory: addMemory,
    prune: prune,
    queryMemory: queryMemory,
    generate: generate,
    learnStats: learnStats,
    adjustPersonality: adjustPersonality,
    fuzzyWhen: fuzzyWhen,
    PATTERNS: PATTERNS,
  };
});

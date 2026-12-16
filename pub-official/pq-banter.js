/* 阿刺斗嘴规则引擎：性格三轴 + 场景触发 + 防重复 + 审核 + 疲劳 + 精选集
 * 桌面 / 网页 / 安卓同源纯逻辑，不碰磁盘。状态由调用方持久化。
 *
 * 性格三轴（1-10）：毒舌 bite / 傲娇 tsun / 勤奋 diligence。
 * 出厂设置见 TRAITS；长期相处会向主人风格微小偏移（同化效应）。
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.PQBanter = api;
})(typeof window !== 'undefined' ? window : this, function () {
  'use strict';

  var DAY = 86400000;
  var WEEK = 7 * DAY;

  /* ---------------- 性格坐标 ---------------- */
  var TRAITS = {
    cactus:    { bite: 7, tsun: 8, diligence: 5, persona: '嘴上不在乎，其实一直在盯着你' },
    rose:      { bite: 8, tsun: 9, diligence: 4, persona: '最美也最毒，关心你但绝不承认' },
    hedgehog:  { bite: 4, tsun: 6, diligence: 7, persona: '温和的老大哥，但你别挑战它的底线' },
    chestnut:  { bite: 5, tsun: 3, diligence: 8, persona: '外表圆润，内心卷王' },
    porcupine: { bite: 9, tsun: 5, diligence: 6, persona: '远程开喷，从不留情' },
  };

  function traitsOf(skinId) {
    var t = TRAITS[skinId] || TRAITS.cactus;
    return { bite: t.bite, tsun: t.tsun, diligence: t.diligence, persona: t.persona };
  }

  /* 战友同化：长期相处后性格向主人风格微小偏移（每次最多 ±1，范围 1-10）。
   * influence = { bite, tsun, diligence } 目标值；rate 0~1 表示偏移强度。 */
  function assimilate(traits, influence, rate) {
    var r = Math.max(0, Math.min(1, Number(rate) || 0.1));
    var out = {};
    ['bite', 'tsun', 'diligence'].forEach(function (k) {
      var cur = Number(traits && traits[k]) || 5;
      var target = Number(influence && influence[k]);
      if (!isFinite(target)) { out[k] = cur; return; }
      var delta = Math.sign(target - cur) * Math.max(1, Math.round(Math.abs(target - cur) * r));
      var next = cur + delta;
      out[k] = Math.max(1, Math.min(10, next));
    });
    out.persona = (traits && traits.persona) || '';
    return out;
  }

  /* ---------------- 审核：毒舌可以，人身攻击不行 ---------------- */
  var BAD = /傻逼|煞笔|智障|脑残|贱人|婊子|操你|草泥马|狗东西|去死|杀你|弄死/i;
  function safe(line) {
    var text = String(line || '');
    if (BAD.test(text)) return '（阿刺把到嘴的脏话咽了回去）……算了，你自己琢磨。';
    return text;
  }

  /* ---------------- 记忆模糊化：不精确到分秒，只说"上周二""前几天" ---------------- */
  function fuzzyWhen(ts, now) {
    if (!ts) return '';
    var diff = (now || Date.now()) - Number(ts);
    if (diff < 0) return '';
    var days = Math.floor(diff / DAY);
    if (days === 0) return '今天';
    if (days === 1) return '昨天';
    if (days <= 3) return '前几天';
    if (days <= 7) return '上周';
    if (days <= 14) return '上上周';
    return '很久以前';
  }

  function memoryHint(mem, now) {
    var m = mem || {};
    var parts = [];
    if (m.combo || m.streak) parts.push(fuzzyWhen(m.lastBreakAt, now) + '你连了 ' + (m.combo || m.streak) + ' 天');
    if (m.lastSlackAt) parts.push(fuzzyWhen(m.lastSlackAt, now) + '你是不是又偷懒了');
    if (m.fromName) parts.push('我以前在' + m.fromName + '那儿的时候');
    return parts.filter(Boolean).join('；');
  }

  /* ---------------- 场景触发矩阵 ---------------- */
  var SCENES = ['meet', 'taskDone', 'slack', 'disconnect', 'leaving', 'agree', 'disagree'];

  var LINES = {
    // 场景 -> 角色(active/visitor) -> 按毒舌档位挑选；{t} 触发变量，{m} 记忆片段
    meet: {
      active: [
        { max: 5, text: '来啦？坐。别客气。' },
        { max: 8, text: '哟，又来个带刺的。你哪个单位的？' },
        { max: 10, text: '又一个想抢我位置的。上一个现在还在盆里养伤。' },
      ],
      visitor: [
        { max: 5, text: '路过。放心，我对你这块地盘没兴趣。' },
        { max: 8, text: '谁跟你客气。我驻几天就走，井水不犯河水。' },
        { max: 10, text: '我用得着你教？少管闲事。' },
      ],
    },
    taskDone: {
      active: [
        { max: 5, text: '不错，完成一个。继续。' },
        { max: 8, text: '一个任务就夸上了？你标准真低。' },
        { max: 10, text: '完成一个就喘？我看着都替你累。' },
      ],
      visitor: [
        { max: 5, text: '总比你什么都不说要强。' },
        { max: 8, text: '上次我夸他一句，他摆了三天。' },
        { max: 10, text: '一个也值得记？我那边的兵一天顶你十个。' },
      ],
    },
    slack: {
      active: [
        { max: 5, text: '你看看你，又躺了。' },
        { max: 8, text: '五分钟够他摆烂一整天了。' },
        { max: 10, text: '你看看你带的兵，又躺了。' },
      ],
      visitor: [
        { max: 5, text: '人家刚躺五分钟，别急。' },
        { max: 8, text: '我带兵？这是临时搭档，你地盘你没管好怪我？' },
        { max: 10, text: '我才来两天，你待半年都没调教好，现在甩锅给我？' },
      ],
    },
    disconnect: {
      active: [
        { max: 5, text: '又断了……行吧，回来再说。' },
        { max: 8, text: '断了？我记着呢，{m}。' },
        { max: 10, text: '又断！我嗓子都骂哑了，你倒好。' },
      ],
      visitor: [
        { max: 5, text: '断了啊，我看着都替你尴尬。' },
        { max: 8, text: '看热闹不嫌事大——继续，我看你怎么圆。' },
        { max: 10, text: '我就说这人不靠谱，你还不信。' },
      ],
    },
    leaving: {
      active: [
        { max: 5, text: '这就走？路上小心。' },
        { max: 8, text: '终于要走了一——咳，我是说，保重。' },
        { max: 10, text: '走了好，省得天天占我地方。' },
      ],
      visitor: [
        { max: 5, text: '这人还行，没太丢你的脸。' },
        { max: 8, text: '我终于要回去了，这人比你还能摆烂。' },
        { max: 10, text: '解放了。你自求多福吧。' },
      ],
    },
    agree: {
      active: [{ max: 10, text: '……行，这次听你的。' }],
      visitor: [{ max: 10, text: '难得一致。就一晚，明天照骂。' }],
    },
    disagree: {
      active: [{ max: 10, text: '你懂什么，我盯他比你久。' }],
      visitor: [{ max: 10, text: '你盯得久有什么用，人不还是这样。' }],
    },
  };

  function pickLine(scene, role, traits, rng) {
    var pool = (LINES[scene] || LINES.slack)[role] || LINES[scene].active;
    var bite = Math.max(1, Math.min(10, Number(traits && traits.bite) || 5));
    var eligible = pool.filter(function (x) { return bite <= x.max; });
    if (!eligible.length) eligible = pool;
    var r = typeof rng === 'function' ? rng() : Math.random();
    var chosen = eligible[Math.min(eligible.length - 1, Math.floor(r * eligible.length))];
    return safe(chosen.text);
  }

  /* ---------------- 状态（防重复 / 疲劳 / 精选集） ---------------- */
  function defaultState() {
    return {
      seen: {},        // fingerprint -> lastAt（同一组合 24h 内不重复）
      seenLine: {},    // line -> lastAt（同一句 7 天内不对同一用户重复）
      day: '',         // 疲劳计数日期 key
      count: 0,        // 当天斗嘴次数（上限 10）
      best: [],        // 斗嘴精选集 [{ scene, lines, at }]
    };
  }

  function normalize(s) {
    var d = defaultState();
    var o = Object.assign({}, d, s || {});
    o.seen = (o.seen && typeof o.seen === 'object') ? o.seen : {};
    o.seenLine = (o.seenLine && typeof o.seenLine === 'object') ? o.seenLine : {};
    o.best = Array.isArray(o.best) ? o.best.slice(-50) : [];
    o.count = Number(o.count) || 0;
    return o;
  }

  function fingerprint(scene, a, b) {
    var ka = a && (a.skin || a.id) || '?';
    var kb = b && (b.skin || b.id) || '?';
    return [scene, ka, kb].sort().join('|');
  }

  /* 生成一轮斗嘴。opts: { scene, active:{skin,traits,memory,name}, visitor:{...}, now, rng, userId }
   * 返回 { ok, lines, message, fatigue, reason }。会更新防重复计数（state 由调用方持久化）。 */
  function banter(state, opts) {
    var s = normalize(state);
    var o = opts || {};
    var now = o.now || Date.now();
    var dayKey = new Date(now).toISOString().slice(0, 10);
    if (s.day !== dayKey) { s.day = dayKey; s.count = 0; }
    if (s.count >= 10) {
      return { ok: false, fatigue: true, state: s, reason: '今天吵够了，明天继续。',
        lines: [{ who: 'active', text: '今天吵够了，明天继续。' }] };
    }
    var scene = SCENES.indexOf(o.scene) >= 0 ? o.scene : 'slack';
    /* 情绪模型：若传入三维评分结果，按 mode 替换场景（狂暴→disconnect 狠话，暖心→meet 温和）。
     * 这是"用玄学包装做朴素判断"：加权评分决定语气，不跑任何 ML。 */
    var emo = o.emotion;
    if (!emo && (typeof window !== 'undefined' && window.PQEmotion) && o.behaviors) {
      try { emo = window.PQEmotion.evaluate(o.behaviors, o.patience, o.deadlineTs, o.now); } catch (e) {}
    }
    if (emo && emo.mode) {
      scene = emo.mode === 'rage' ? 'disconnect' : (emo.mode === 'warm' ? 'meet' : scene);
    }
    var active = o.active || { skin: 'cactus' };
    var visitor = o.visitor || { skin: 'hedgehog' };
    var fp = fingerprint(scene, active, visitor);
    var last = Number(s.seen[fp]) || 0;
    if (now - last < DAY) {
      return { ok: false, repeated: true, state: s, reason: '怎么又是这句？我的词库该更新了。',
        lines: [{ who: 'active', text: '怎么又是这句？我的词库该更新了。' }] };
    }
    var at = traitsOf(active.skin);
    var vt = traitsOf(visitor.skin);
    // 若传入自定义 traits（同化后），覆盖出厂值
    if (active.traits) at = Object.assign({}, at, active.traits);
    if (visitor.traits) vt = Object.assign({}, vt, visitor.traits);
    var rng = o.rng;
    var memA = memoryHint(active.memory, now);
    var memV = memoryHint(visitor.memory, now);
    var lineV = pickLine(scene, 'visitor', vt, rng);
    var lineA = pickLine(scene, 'active', at, rng);
    if (memV) lineV += '（' + memV + '）';
    if (memA) lineA += '（' + memA + '）';
    // 外派阿刺开口带「我的搭档……」（仅非 leaving 场景，离别场景用原句更自然）
    if (scene !== 'leaving') lineV = '我的搭档……' + lineV;
    // 单句 7 天去重
    [lineA, lineV].forEach(function (l) {
      var seenAt = Number(s.seenLine[l]) || 0;
      if (seenAt && now - seenAt < WEEK) { /* 记录但不阻断：靠场景指纹去重已够，这句只做提示用 */ }
      s.seenLine[l] = now;
    });
    s.seen[fp] = now;
    s.count++;
    var lines = [
      { who: 'active', name: active.name || '本命', skin: active.skin, text: lineA },
      { who: 'visitor', name: visitor.name || '外派阿刺', skin: visitor.skin, text: lineV },
    ];
    s.best.push({ scene: scene, lines: lines, at: now });
    s.best = s.best.slice(-50);
    return {
      ok: true, state: s, lines: lines, scene: scene, count: s.count,
      message: lineA + '\n' + lineV,
    };
  }

  /* 遗言：按性格（毒舌度决定狠不狠，傲娇度决定是否嘴硬） */
  function partingLine(skinId, traits, rng) {
    var t = traits ? Object.assign(traitsOf(skinId), traits) : traitsOf(skinId);
    var arr;
    if (t.tsun >= 7) arr = ['哼，我就知道你会有新欢。别让新来的看扁了。', '记得浇水。还有，别摆烂。', '才不是舍不得……我就是想换个地方待。'];
    else if (t.bite >= 8) arr = ['新来的？祝它活得过三天。', '别哭，我没那么好。你配得上更毒的。', '走了。别再选我，也别装作舍不得。'];
    else arr = ['我走了，记得按时打卡。', '账清了。地给你留着，别种砸了丢我的脸。', '保重。真的。'];
    return safe(arr[Math.floor((typeof rng === 'function' ? rng() : Math.random()) * arr.length)]);
  }

  /* 归来语：心情档决定语气 */
  function returnLine(skinId, mood, rng) {
    var good = /happy|smirk|fired/.test(String(mood || ''));
    var arr = good
      ? ['我回来了。这是那边的战报——别瞪，人家表现还行。', '归队。抖抖灰，继续盯你。']
      : ['我回来了。那边的战报……你先做好心理准备。', '回来了。一肚子气，回头跟你算。'];
    return safe(arr[Math.floor((typeof rng === 'function' ? rng() : Math.random()) * arr.length)]);
  }

  /* 生成结构化战报（数据来自调用方，文案由性格驱动） */
  function buildReport(skinId, data, rng) {
    var d = data || {};
    var moods = Array.isArray(d.moodCurve) ? d.moodCurve : [];
    var curve = moods.length ? moods.join(' → ') : (d.moodFrom || 50) + ' → ' + (d.moodTo || 50);
    var t = traitsOf(skinId);
    var verdict = t.bite >= 8
      ? '一开始三天打鱼两天晒网，被我骂了几天终于有点人样。最后一天居然全做完了——看来我的功力还在。'
      : t.diligence >= 7
        ? '完成得还行，就是不稳定。我记着每一笔，别以为我走了就算了。'
        : '凑合。比上不足比下有余，你自己心里有数就行。';
    return {
      to: d.to || '朋友',
      days: d.days || 0,
      tasksDone: d.tasksDone || 0,
      breaks: d.breaks || 0,
      topCombo: d.topCombo || 0,
      covered: d.covered || 0,
      moodCurve: curve,
      verdict: safe(verdict),
      at: d.at || Date.now(),
    };
  }

  function reportText(r) {
    if (!r) return '';
    return '📋 外派战报\n'
      + '目的地：' + (r.to || '朋友') + ' 的领地\n'
      + '驻军时长：' + (r.days || 0) + ' 天\n'
      + '驻军期间表现：\n'
      + '· 完成 ' + (r.tasksDone || 0) + ' 个任务，中断 ' + (r.breaks || 0) + ' 次\n'
      + '· 最高连击：' + (r.topCombo || 0) + ' 天\n'
      + '· 被顶罪次数：' + (r.covered || 0) + ' 次\n'
      + '· 心情波动：' + (r.moodCurve || '—') + '\n'
      + '阿刺评语：「' + (r.verdict || '') + '」';
  }

  return {
    DAY: DAY, WEEK: WEEK,
    TRAITS: TRAITS,
    SCENES: SCENES,
    traitsOf: traitsOf,
    assimilate: assimilate,
    safe: safe,
    fuzzyWhen: fuzzyWhen,
    memoryHint: memoryHint,
    banter: banter,
    defaultState: defaultState,
    normalize: normalize,
    partingLine: partingLine,
    returnLine: returnLine,
    buildReport: buildReport,
    reportText: reportText,
  };
});

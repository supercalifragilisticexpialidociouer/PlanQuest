/* 战友调度协议：唯一本命 + 访客（外派来的第二只）+ 派遣（永久传承 / 限时出差）
 * 桌面 / 网页 / 安卓同源。只做状态机与规则，不碰磁盘；持久化由调用方写进 data。
 *
 * 口径：
 *   1) 每人只有一个本命阿刺；导入 / 收礼直接覆盖本命（旧的进纪念馆）。
 *   2) 外派两种：永久（传承，本命移交）与限时（出差，到期带战报回归）。
 *   3) 外派期间，对方本机可临时有两只：本命 + 访客；到期访客自动离开并留下战报。
 *   4) 两只阿刺按各自的记忆说话、互相斗嘴；访客开口必带「我的搭档……」。
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.PQCompanion = api;
})(typeof window !== 'undefined' ? window : this, function () {
  'use strict';

  var DAY = 86400000;

  function defaultState() {
    return {
      active: null,        // 本命：{ uid, skin, skinName, name, since, from, memory:{...} }
      visitor: null,       // 外派来访的临时第二只：{ ...companion, isVisitor:true, from, fromName, endAt, report }
      deployment: null,    // 我方派出去的记录：{ companionUid, mode, to, startAt, endAt, report }
      museum: [],          // 纪念馆：[{ ...companion, reason, archivedAt }]
      pendingGift: null,   // 待处理礼物
      banterState: null,   // 斗嘴引擎状态（防重复/疲劳/精选集）
    };
  }

  function normalize(s) {
    var d = defaultState();
    var o = Object.assign({}, d, s || {});
    o.active = o.active && typeof o.active === 'object' ? o.active : null;
    o.visitor = o.visitor && typeof o.visitor === 'object' ? o.visitor : null;
    o.deployment = o.deployment && typeof o.deployment === 'object' ? o.deployment : null;
    o.museum = Array.isArray(o.museum) ? o.museum.slice(-100) : [];
    o.pendingGift = o.pendingGift && typeof o.pendingGift === 'object' ? o.pendingGift : null;
    o.banterState = o.banterState && typeof o.banterState === 'object' ? o.banterState : null;
    return o;
  }

  function clone(c) { return JSON.parse(JSON.stringify(c || {})); }

  function mkCompanion(companion) {
    return Object.assign({
      uid: 'aci-' + Date.now().toString(36) + '-' + Math.floor(Math.random() * 1e4).toString(36),
      skin: 'cactus', skinName: '仙人掌', name: '阿刺',
      since: Date.now(), from: '本机', memory: {},
    }, companion || {});
  }

  /* 激活本命：覆盖式。已有本命 → 旧进纪念馆，新人上岗（不需要二次确认） */
  function activate(state, companion, opts) {
    var s = normalize(state);
    if (!companion || typeof companion !== 'object') return { ok: false, message: '没有可激活的战友', state: s };
    var replaced = null;
    if (s.active) {
      replaced = clone(s.active);
      s.museum.push(Object.assign(replaced, { reason: (opts && opts.reason) || '被替换', archivedAt: Date.now() }));
    }
    s.active = mkCompanion(companion);
    s.pendingGift = null;
    return {
      ok: true, state: s, replaced: replaced,
      message: replaced ? '旧战友进纪念馆，新战友上岗。别指望它念旧情。' : '本命到岗。别对它太温柔。',
    };
  }

  /* 退役：本命移入纪念馆（不删记忆） */
  function retire(state, reason) {
    var s = normalize(state);
    if (!s.active) return { ok: false, message: '没有本命可退役', state: s };
    var archived = clone(s.active);
    archived.reason = reason || '退役';
    archived.archivedAt = Date.now();
    s.museum.push(archived);
    s.active = null;
    return { ok: true, state: s, archived: archived };
  }

  /* 派遣：mode='timed'（限时出差，到期回归）| 'permanent'（永久传承/一直外派）
   * 派遣后本命离开本机活跃位；永久模式本命进纪念馆，限时模式回归后复位。 */
  function deploy(state, opts) {
    var s = normalize(state);
    if (!s.active) return { ok: false, message: '没有本命可派遣', state: s };
    if (s.deployment) return { ok: false, message: '已有战友在外出差，别贪心', state: s };
    var o = opts || {};
    var mode = o.mode === 'permanent' ? 'permanent' : 'timed';
    var days = Math.max(1, Math.min(365, Number(o.days) || 7));
    var now = Date.now();
    var out = clone(s.active);
    var record = {
      companionUid: s.active.uid,
      companion: out,
      mode: mode,
      to: String(o.to || '朋友'),
      startAt: now,
      endAt: mode === 'permanent' ? null : now + days * DAY,
      days: mode === 'permanent' ? null : days,
      report: null,
    };
    s.deployment = record;
    if (mode === 'permanent') {
      s.museum.push(Object.assign(clone(s.active), { reason: '一直外派给 ' + record.to, archivedAt: now }));
      s.active = null;
    } else {
      s.active = null; // 出差期间本命不在位；对方那台机上是访客
    }
    return {
      ok: true, state: s, deployment: record,
      message: mode === 'permanent'
        ? '本命已永久外派给 ' + record.to + '，本机只留回忆。'
        : '本命出差 ' + days + ' 天，去陪 ' + record.to + ' 熬。到期带战报回来。',
    };
  }

  function deploymentStatus(state, now) {
    var s = normalize(state);
    if (!s.deployment) return { active: false };
    var d = s.deployment;
    if (d.mode === 'permanent') return { active: true, mode: 'permanent', returned: false, to: d.to };
    var t = now || Date.now();
    var left = Math.max(0, d.endAt - t);
    return {
      active: true, mode: 'timed', returned: left === 0,
      remainingMs: left, remainingDays: Math.ceil(left / DAY), to: d.to,
    };
  }

  /* 结束派遣：限时回归，带回战报；本命复位。永久模式不走这里。 */
  function finishDeploy(state, report) {
    var s = normalize(state);
    if (!s.deployment) return { ok: false, message: '没有在外的战友', state: s };
    var d = s.deployment;
    if (d.mode === 'permanent') return { ok: false, message: '永久外派不回归', state: s };
    if (report) d.report = report;
    if (d.companion) s.active = clone(d.companion); // 出差不算搬家，记忆心情原样带回
    s.deployment = null;
    return { ok: true, state: s, report: d.report, message: '战友回来了，带了份战报。心情没变——它只是出差。' };
  }

  /* 接收外派来访：对方本机临时出现第二只（访客），不动本命 */
  function receiveVisitor(state, visitor, opts) {
    var s = normalize(state);
    if (!visitor || typeof visitor !== 'object') return { ok: false, message: '来访的战友是空的', state: s };
    if (s.visitor) return { ok: false, message: '已经有一位外派战友驻扎了', state: s };
    var o = opts || {};
    var mode = o.mode === 'permanent' ? 'permanent' : 'timed';
    var days = Math.max(1, Math.min(365, Number(o.days) || 7));
    var now = Date.now();
    s.visitor = Object.assign(mkCompanion(visitor), {
      isVisitor: true,
      from: String(o.from || visitor.from || '朋友'),
      fromName: String(o.fromName || o.from || '搭档'),
      mode: mode,
      arrivedAt: now,
      endAt: mode === 'permanent' ? null : now + days * DAY,
      report: null,
    });
    return {
      ok: true, state: s, visitor: s.visitor,
      message: '外派战友驻扎成功。现在你这儿有两只——本命管你，访客管嘴。',
    };
  }

  function visitorStatus(state, now) {
    var s = normalize(state);
    if (!s.visitor) return { active: false };
    var v = s.visitor;
    if (v.mode === 'permanent') return { active: true, mode: 'permanent', left: false };
    var left = Math.max(0, (v.endAt || 0) - (now || Date.now()));
    return { active: true, mode: 'timed', left: left === 0, remainingMs: left, remainingDays: Math.ceil(left / DAY) };
  }

  /* 访客到期离开，留下战报（战报由本机代写） */
  function finishVisit(state, report) {
    var s = normalize(state);
    if (!s.visitor) return { ok: false, message: '没有驻扎的访客', state: s };
    var v = s.visitor;
    if (v.mode === 'permanent') return { ok: false, message: '这位是永久驻扎，不走了', state: s };
    var gone = clone(v);
    gone.report = report || null;
    gone.reason = '外派到期';
    gone.archivedAt = Date.now();
    s.museum.push(gone);
    s.visitor = null;
    return { ok: true, state: s, left: gone, message: '访客回去了，留下一份战报。你的本命还在。' };
  }

  /* 传承：永久移交本命（等价于永久外派的发送侧） */
  function handover(state, to) {
    var s = normalize(state);
    if (!s.active) return { ok: false, message: '没有本命可传承', state: s };
    if (s.deployment) return { ok: false, message: '战友还在出差，等它回来再说', state: s };
    return deploy(s, { mode: 'permanent', to: to });
  }

  /* 收到礼物：不改变本命，先挂起等用户决定（覆盖 or 拒绝） */
  function receiveGift(state, gift) {
    var s = normalize(state);
    if (!gift) return { ok: false, message: '礼物是空的', state: s };
    s.pendingGift = Object.assign({ receivedAt: Date.now() }, gift);
    return {
      ok: true, state: s, needChoice: true,
      options: ['replace', 'reject'],
      message: '收到一只战友。本命怎么办？覆盖它（旧的进纪念馆），还是退回？',
    };
  }

  function resolveGift(state, choice) {
    var s = normalize(state);
    if (!s.pendingGift) return { ok: false, message: '没有待处理的礼物', state: s };
    var gift = s.pendingGift;
    s.pendingGift = null;
    if (choice === 'reject') return { ok: true, state: s, action: 'rejected', message: '礼物退回。本命保住位子。' };
    if (choice === 'replace' || choice === 'accept' || choice === 'import') {
      return activate(s, gift.companion || gift.snapshot || gift, { reason: '被导入覆盖' });
    }
    s.pendingGift = gift;
    return { ok: false, message: '选覆盖或退回，别模棱两可', state: s };
  }

  /* ---------------- 两只阿刺斗嘴：各按自己的记忆说话 ---------------- */
  var PLANT_LINE = [
    '我扎根这么久，见的摆烂比你这辈子加的班还多。',
    '别跟我比耐心，我能一动不动熬过整个旱季。',
    '你上次说「明天开始」的时候，我都快开花了。',
  ];
  var ANIMAL_LINE = [
    '我囤的粮够过冬，你囤的 flag 够我笑三年。',
    '别惹我，我扎起人来不认主人。',
    '跑得快的都活着，磨蹭的都进了我的晚餐。',
  ];

  function memoryOf(c) {
    var m = (c && c.memory) || {};
    return {
      combo: Number(m.combo || m.streak || 0),
      topCombo: Number(m.topCombo || 0),
      totalTasks: Number(m.totalTasks || 0),
      days: Number(m.daysSinceCreation || m.days || 0),
      note: String(m.note || m.title || ''),
    };
  }

  function memoryLine(c, rng) {
    var m = memoryOf(c);
    var r = typeof rng === 'function' ? rng : Math.random;
    var pool = (c && c.kind === 'animal') ? ANIMAL_LINE : PLANT_LINE;
    var line = pool[Math.min(pool.length - 1, Math.floor(r() * pool.length))];
    var bits = [];
    if (m.combo) bits.push('我跟着这位连了 ' + m.combo + ' 天');
    else if (m.totalTasks) bits.push('我记着 ' + m.totalTasks + ' 笔账');
    else if (m.days) bits.push('我陪了 ' + m.days + ' 天');
    if (m.note) bits.push('还记着「' + m.note + '」');
    return bits.length ? line + '（' + bits.join('，') + '）' : line;
  }

  /* 斗嘴一轮：返回两条发言。访客必带「我的搭档……」前缀。
   * 传入 rng 可单测。 */
  function banter(state, rng) {
    var s = normalize(state);
    if (!s.active || !s.visitor) return { ok: false, message: '得有两只阿刺才吵得起来', lines: [] };
    var mine = s.active, guest = s.visitor;
    var mineLine = memoryLine(mine, rng);
    var guestLine = '我的搭档……' + memoryLine(guest, rng);
    return {
      ok: true,
      lines: [
        { who: 'visitor', name: guest.name || '外派阿刺', skin: guest.skin, text: guestLine },
        { who: 'active', name: mine.name || '本命', skin: mine.skin, text: mineLine },
      ],
      message: guestLine,
    };
  }

  /* 斗嘴 V2：接入性格三轴规则引擎（PQBanter）。state 里额外存 banterState 做防重复/疲劳/精选集。
   * 未加载引擎时回退到旧 banter。 */
  function banterV2(state, opts) {
    var s = normalize(state);
    var o = opts || {};
    var root = typeof window !== 'undefined' ? window : this;
    var E = root.PQBanter || (typeof require === 'function' ? (function () { try { return require('./pq-banter'); } catch (e) { return null; } })() : null);
    if (!E || !s.active || !s.visitor) {
      var fallback = banter(s, o.rng);
      fallback.state = s;
      return fallback;
    }
    var r = E.banter(s.banterState || E.defaultState(), {
      scene: o.scene || 'slack',
      active: s.active,
      visitor: s.visitor,
      now: o.now || Date.now(),
      rng: o.rng,
    });
    if (r.state) s.banterState = r.state;
    return Object.assign({}, r, { state: s });
  }

  /* 空窗期：本命外派后本机没有活跃战友时的文案 */
  function vacancyLine(state) {
    var s = normalize(state);
    if (s.active) return null;
    if (s.deployment && s.deployment.mode === 'permanent') {
      return { mode: 'permanent', text: '你的战友已永久驻扎在别处。本机留守中——你可以照常用，但没人骂你了。' };
    }
    if (s.deployment) {
      return { mode: 'timed', text: '你的战友正在远方战斗，别让它失望。' };
    }
    return { mode: 'none', text: '窝是空的。去领养一只吧。' };
  }

  /* 覆盖仪式信息：替换前给用户看的对照卡 */
  function replacePreview(state, incoming) {
    var s = normalize(state);
    if (!s.active) return { ok: true, needConfirm: false, text: '本机还没有本命，直接上岗。' };
    var old = s.active;
    var days = Math.max(1, Math.floor(((Date.now() - (old.since || Date.now())) / DAY)));
    var inc = incoming || {};
    return {
      ok: true, needConfirm: true,
      current: { name: old.name, skin: old.skinName || old.skin, days: days },
      incoming: { name: inc.name || '新阿刺', skin: inc.skinName || inc.skin || '?', from: inc.from || '朋友' },
      text: '⚠️ 这将替换你当前的战友\n当前战友：' + (old.skinName || old.skin) + '·' + old.name + '（服役 ' + days + ' 天）\n'
        + '导入战友：' + (inc.skinName || inc.skin || '?') + '·' + (inc.name || '阿刺') + '（来自 ' + (inc.from || '朋友') + ' 的馈赠）\n'
        + '替换后，当前战友将进入荣誉退役状态。它的所有记忆和战绩将被永久保存。',
    };
  }

  return {
    DAY: DAY,
    defaultState: defaultState,
    normalize: normalize,
    activate: activate,
    retire: retire,
    deploy: deploy,
    deploymentStatus: deploymentStatus,
    finishDeploy: finishDeploy,
    receiveVisitor: receiveVisitor,
    visitorStatus: visitorStatus,
    finishVisit: finishVisit,
    handover: handover,
    receiveGift: receiveGift,
    resolveGift: resolveGift,
    banter: banter,
    banterV2: banterV2,
    vacancyLine: vacancyLine,
    replacePreview: replacePreview,
    memoryOf: memoryOf,
  };
});

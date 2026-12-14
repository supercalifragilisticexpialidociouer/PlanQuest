/* pq-mirror.js —— 【我的】认知档案的纯逻辑核心（镜子，不是表单）
 *
 * 职责边界（严格，见 PRODUCT-SPEC）：
 *   1) 只读算法结果：记忆聚合只读 behavior_event 计数/最早日期，不碰 θ / KNN / 负荷档。
 *   2) 一个写入口：入场问卷 + 重新校准写「档位 + 风险取向」到 adapt_log，走 v5.7 撤销语义。
 *   3) 问卷产出的是「声明」，行为是「实际」：声明优先，实际修正。
 *      本模块只产出/读取声明；实际对行为的修正由 v5.7 行为管线负责，本模块不参与 θ 计算。
 *   4) 等级是关系，不是绩效：只升不降，不影响任何算法输出，不显示进度条。
 *
 * 纯逻辑，不碰 DOM / 网络 / 磁盘；五端同源，可 Node 单测。
 */
(function (root, factory) {
  var mod = factory();
  if (typeof module === 'object' && module.exports) module.exports = mod;
  if (root) root.PQMirror = mod;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  'use strict';

  var VERSION = '1.0';
  var TONE_TIERS = [0.3, 0.6, 0.9];           // 毒舌档位：温和 / 中立 / 毒舌
  var RISK_LEVELS = ['保守', '平衡', '激进'];  // 风险取向
  var DEFAULT_VALUES = { tone: 0.6, risk: '平衡' };
  var CALIBRATION_GAP_MS = 24 * 60 * 60 * 1000; // 两次校准 <24h 提示

  /* 关系等级：按「聊天天数」或「记忆条数」取先到者，只升不降。
     阈值是产品默认值；两个维度谁先到更高等级，就算谁。 */
  var RELATION_LEVELS = Object.freeze([
    { level: 1, name: '初识', mem: 0, chat: 0 },
    { level: 2, name: '熟识', mem: 10, chat: 7 },
    { level: 3, name: '默契', mem: 50, chat: 30 },
    { level: 4, name: '知己', mem: 150, chat: 100 },
  ]);

  /* 三道情境题——入场问卷与校准问卷共用同一套题。
     第一题测接受度→档位；第二题测节奏→风险；第三题测边界→同时校正两组值。
     key->值的映射放这里，计分与 UI 共用一份，避免两边漂移。 */
  var QUESTIONS = Object.freeze([
    {
      id: 'q1', kind: 'tone',
      title: '你辛辛苦苦排了一周的计划，第三天就崩了。你希望它怎么跟你说？',
      options: [
        { key: 'A', text: '没事，计划赶不上变化，我们重排。', tone: 0.3 },
        { key: 'B', text: '崩了就崩了，看看哪儿出的问题。', tone: 0.6 },
        { key: 'C', text: '第三天就崩？你上周立的 flag 我还留着呢。', tone: 0.9 },
      ],
    },
    {
      id: 'q2', kind: 'risk',
      title: '给你一个新目标，你更希望它怎么帮你拆？',
      options: [
        { key: 'A', text: '先拆成最小的一步，稳着来。', risk: '保守' },
        { key: 'B', text: '拆成几步，边做边调。', risk: '平衡' },
        { key: 'C', text: '直接给个大胆的方案，不行再退。', risk: '激进' },
      ],
    },
    {
      id: 'q3', kind: 'boundary',
      title: '以下哪种说法，你最不能接受？',
      options: [
        { key: 'A', text: '你这计划做得挺敷衍的。', toneDown: true },
        { key: 'B', text: '要不这周先别做了？', riskDown: true },
        { key: 'C', text: '我早就说过会这样。', toneDown: true },
      ],
    },
  ]);

  function num(v, d) { return typeof v === 'number' && isFinite(v) ? v : (Number(v) || d); }
  function optionOf(qid, key) {
    var q = null;
    for (var i = 0; i < QUESTIONS.length; i++) if (QUESTIONS[i].id === qid) { q = QUESTIONS[i]; break; }
    if (!q) return null;
    for (var j = 0; j < q.options.length; j++) if (q.options[j].key === key) return q.options[j];
    return null;
  }
  function stepDownTone(tone) {
    var i = TONE_TIERS.indexOf(tone);
    if (i < 0) i = 1;
    return TONE_TIERS[i - 1 >= 0 ? i - 1 : 0];
  }
  function stepDownRisk(risk) {
    var i = RISK_LEVELS.indexOf(risk);
    if (i < 0) i = 1;
    return RISK_LEVELS[i - 1 >= 0 ? i - 1 : 0];
  }

  /* 问卷计分：多数票 + 优先级，不搞加权。
     第一题直接给档位；第三题选 A/C 档位降一档，选 B 风险往保守压一档。
     跳过(空)用默认值，不追问。 */
  function score(answers) {
    var a = answers || {};
    var q1 = optionOf('q1', a.q1);
    var q2 = optionOf('q2', a.q2);
    var q3 = optionOf('q3', a.q3);
    var tone = q1 && q1.tone != null ? q1.tone : DEFAULT_VALUES.tone;
    var risk = q2 && q2.risk ? q2.risk : DEFAULT_VALUES.risk;
    // 第三题边界优先：人对「讨厌什么」比对「想要什么」更稳定
    if (q3 && q3.toneDown) tone = stepDownTone(tone);
    if (q3 && q3.riskDown) risk = stepDownRisk(risk);
    return {
      tone: tone,
      risk: risk,
      answers: { q1: a.q1 || '', q2: a.q2 || '', q3: a.q3 || '' },
      skipped: { q1: !a.q1, q2: !a.q2, q3: !a.q3 },
    };
  }

  /* 从 behavior_event 聚合记忆。只读计数，不碰 θ。
     兼容 occurred_at / date 两种毫秒时间字段；revoked 行不计。 */
  function aggregateMemory(events, now) {
    var rows = Array.isArray(events) ? events : [];
    var count = 0, minAt = Infinity, days = {};
    for (var i = 0; i < rows.length; i++) {
      var e = rows[i];
      if (!e || e.revoked) continue;
      var t = e.occurred_at != null ? e.occurred_at : e.date;
      t = Number(t);
      if (!isFinite(t)) continue;
      count++;
      if (t < minAt) minAt = t;
      var d = new Date(t);
      days[d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate()] = 1;
    }
    return {
      count: count,
      firstAt: isFinite(minAt) ? minAt : 0,
      chatDays: Object.keys(days).length,
      computedAt: num(now, Date.now()),
    };
  }

  /* 关系等级：取「聊天天数」与「记忆条数」两条维度各自达到的等级的较大者（先到者），
     再与历史最高取 max —— 只升不降。不产生任何算法输出。 */
  function relationLevel(inp) {
    inp = inp || {};
    var mem = Math.max(0, num(inp.memoryCount, 0));
    var chat = Math.max(0, num(inp.chatDays, 0));
    var prev = Math.max(1, num(inp.previousLevel, 1));
    var byMem = 1, byChat = 1;
    for (var i = 0; i < RELATION_LEVELS.length; i++) {
      var L = RELATION_LEVELS[i];
      if (mem >= L.mem) byMem = L.level;
      if (chat >= L.chat) byChat = L.level;
    }
    var computed = Math.max(byMem, byChat);
    var level = Math.max(prev, computed);
    var name = RELATION_LEVELS[level - 1] ? RELATION_LEVELS[level - 1].name : '知己';
    return { level: level, name: name, computed: computed, floor: prev, justUpgraded: level > prev };
  }

  function levelName(level) {
    return RELATION_LEVELS[Math.max(0, Math.min(RELATION_LEVELS.length - 1, num(level, 1) - 1))].name;
  }

  /* 构造一条「声明」adapt_log 行（v5.7 表结构）。
     source='onboarding' 是入场问卷第一条；'manual_recalibrate' 是校准问卷追加。 */
  function buildDeclaration(inp) {
    inp = inp || {};
    var tone = TONE_TIERS.indexOf(inp.tone) >= 0 ? inp.tone : DEFAULT_VALUES.tone;
    var risk = RISK_LEVELS.indexOf(inp.risk) >= 0 ? inp.risk : DEFAULT_VALUES.risk;
    var prev = inp.previous || {};
    return {
      date: num(inp.now, Date.now()),
      action: 'calibration',
      reason: inp.source === 'onboarding' ? 'onboarding' : 'manual_recalibrate',
      reversible: true,
      revoked: 0,
      target_table: '',
      target_id: 0,
      state_before: JSON.stringify({ tone: prev.tone != null ? prev.tone : null, risk: prev.risk || null }),
      state_after: JSON.stringify({ tone: tone, risk: risk }),
    };
  }

  /* 从 adapt_log 读当前生效声明：最后一条未撤销的 calibration 行。
     撤销走 PQData.revert('adapt_log', logId) 把该行 revoked=1，再读自然回退。 */
  function currentDeclaration(rows) {
    var list = Array.isArray(rows) ? rows : [];
    for (var i = list.length - 1; i >= 0; i--) {
      var r = list[i];
      if (!r || r.revoked || r.action !== 'calibration') continue;
      var after = {};
      try { after = JSON.parse(r.state_after) || {}; } catch (_) {}
      var before = {};
      try { before = JSON.parse(r.state_before) || {}; } catch (_) {}
      return {
        tone: after.tone != null ? after.tone : DEFAULT_VALUES.tone,
        risk: after.risk || DEFAULT_VALUES.risk,
        previous: before,
        source: r.reason,
        at: num(r.date, 0),
        logId: r.id,
      };
    }
    return null;
  }

  /* 生效值：有声明用声明（声明优先），否则用默认。行为修正交给 v5.7。 */
  function effectiveValues(rows) {
    var d = currentDeclaration(rows);
    return d
      ? { tone: d.tone, risk: d.risk, source: 'declaration', at: d.at, logId: d.logId }
      : { tone: DEFAULT_VALUES.tone, risk: DEFAULT_VALUES.risk, source: 'default', at: 0, logId: 0 };
  }

  /* 校准频率：距上次声明 <24h 时提示「刚校准过」（不拦，只提示）。 */
  function canCalibrate(rows, now, gapMs) {
    var cur = currentDeclaration(rows);
    if (!cur || !cur.at) return { ok: true, lastAt: 0, waitHours: 0 };
    var gap = num(gapMs, CALIBRATION_GAP_MS);
    var diff = num(now, Date.now()) - cur.at;
    if (diff < gap) return { ok: false, lastAt: cur.at, waitHours: Math.ceil((gap - diff) / 3600000) };
    return { ok: true, lastAt: cur.at, waitHours: 0 };
  }

  function formatFirst(at) {
    if (!at) return '';
    var d = new Date(num(at, 0));
    if (isNaN(d.getTime())) return '';
    return (d.getMonth() + 1) + ' 月 ' + d.getDate() + ' 日';
  }

  return {
    VERSION: VERSION,
    TONE_TIERS: TONE_TIERS,
    RISK_LEVELS: RISK_LEVELS,
    DEFAULT_VALUES: DEFAULT_VALUES,
    RELATION_LEVELS: RELATION_LEVELS,
    QUESTIONS: QUESTIONS,
    CALIBRATION_GAP_MS: CALIBRATION_GAP_MS,
    score: score,
    aggregateMemory: aggregateMemory,
    relationLevel: relationLevel,
    levelName: levelName,
    buildDeclaration: buildDeclaration,
    currentDeclaration: currentDeclaration,
    effectiveValues: effectiveValues,
    canCalibrate: canCalibrate,
    formatFirst: formatFirst,
  };
});

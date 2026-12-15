/* pq-legion-bylaws.js —— 军团团规（真实约束 + 投票立法/废除）
 *
 * 产品口径：
 *  1. 团规不是「阿刺说什么」，而是真实限制团员行为的约束（禁词 / 出操率 / 禁言时段 /
 *     必须提交计划 / 闲聊上限）。命中后由调用方就地执行（禁言、拦发言、扣里程）。
 *  2. 立规必须投票：团长只能「发起提案」，不能自己拍板生效；提案过全团法定数才算通过。
 *     废除同样必须投票——没有任何人（含团长）能直接删团规。
 *  3. 团规内容可「用模板」或「自定义」，自定义同样过白名单清洗，绝不执行用户代码。
 *  4. 纯逻辑、无 DOM / 无 IO，五端同源（web / tauri / renderer / android / pwa）。
 */
(function (root, factory) {
  var mod = factory();
  if (typeof module === 'object' && module.exports) module.exports = mod;
  if (root) root.PQLegionBylaws = mod;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  'use strict';

  /* 约束类型：每种都有明确的判定参数与违规动作 */
  var KINDS = {
    no_words: {
      id: 'no_words', name: '频道禁词',
      desc: '命中词表就拦下发言并按设定分钟数禁言。',
      defaults: { words: ['广告', '加群', '刷单'], minutes: 5 },
    },
    min_attendance: {
      id: 'min_attendance', name: '最低出操率',
      desc: '近 N 天打卡天数占比不达标，暂时失去发言资格（打卡可挣回来）。',
      defaults: { percent: 70, windowDays: 14 },
    },
    quiet_hours: {
      id: 'quiet_hours', name: '静音时段',
      desc: '设定时段内禁发言（如考前静音 22:00–06:00）。',
      defaults: { start: '22:00', end: '06:00', minutes: 10 },
    },
    require_plan: {
      id: 'require_plan', name: '必须提交计划',
      desc: '没有提交过任何计划的人不能发言。',
      defaults: {},
    },
    chat_cap: {
      id: 'chat_cap', name: '闲聊上限',
      desc: '单位时间内发言超过上限就降速禁言。',
      defaults: { limit: 12, minutes: 10, windowMin: 30 },
    },
  };

  /* 模板库：一键取用，参数仍可读改 */
  var TEMPLATES = [
    {
      id: 'exam-silence', name: '考研静音令', kind: 'quiet_hours',
      desc: '22:00–06:00 全团静音，考前别互相熬夜带节奏。',
      params: { start: '22:00', end: '06:00', minutes: 10 },
    },
    {
      id: 'attendance-70', name: '打卡底线 70%', kind: 'min_attendance',
      desc: '近 14 天出勤低于 70% 暂停发言，打卡补回来。',
      params: { percent: 70, windowDays: 14 },
    },
    {
      id: 'clean-talk', name: '文明用语', kind: 'no_words',
      desc: '广告/引战词一律拦，禁言 5 分钟。',
      params: { words: ['广告', '加群', '刷单', '傻逼'], minutes: 5 },
    },
    {
      id: 'plan-first', name: '无计划不发言', kind: 'require_plan',
      desc: '先交计划再说话，军团不是聊天室。',
      params: {},
    },
    {
      id: 'chat-limit', name: '闲聊降速', kind: 'chat_cap',
      desc: '30 分钟内超过 12 条就降速 10 分钟。',
      params: { limit: 12, minutes: 10, windowMin: 30 },
    },
  ];

  function templateList() {
    return TEMPLATES.map(function (t) {
      return { id: t.id, name: t.name, kind: t.kind, desc: t.desc };
    });
  }
  function getTemplate(id) {
    for (var i = 0; i < TEMPLATES.length; i++) if (TEMPLATES[i].id === id) return TEMPLATES[i];
    return null;
  }
  function kindList() {
    return Object.keys(KINDS).map(function (k) {
      return { id: k, name: KINDS[k].name, desc: KINDS[k].desc, defaults: KINDS[k].defaults };
    });
  }

  function clamp(n, lo, hi, dflt) {
    var v = Number(n);
    if (!isFinite(v)) return dflt;
    return Math.max(lo, Math.min(hi, v));
  }
  function normWords(arr) {
    if (!Array.isArray(arr)) return null;
    var out = arr.map(function (w) { return String(w || '').trim().slice(0, 12); })
      .filter(function (w) { return w.length >= 2; });
    return out.slice(0, 20);
  }
  function hhmm(s) {
    var m = /^(\d{1,2}):(\d{2})$/.exec(String(s || ''));
    if (!m) return null;
    var h = Number(m[1]), mi = Number(m[2]);
    if (h > 23 || mi > 59) return null;
    return h * 60 + mi;
  }

  /* 清洗一条团规：只保留白名单字段与合法参数；坏条目返回 null */
  function cleanRule(raw) {
    if (!raw || typeof raw !== 'object') return null;
    var kind = KINDS[raw.kind] ? raw.kind : '';
    if (!kind) return null;
    var d = KINDS[kind].defaults || {};
    var p = raw.params && typeof raw.params === 'object' ? raw.params : {};
    var params = {};
    if (kind === 'no_words') {
      params.words = normWords(p.words) || d.words.slice();
      params.minutes = clamp(p.minutes, 1, 1440, d.minutes);
    } else if (kind === 'min_attendance') {
      params.percent = clamp(p.percent, 1, 100, d.percent);
      params.windowDays = clamp(p.windowDays, 7, 180, d.windowDays);
    } else if (kind === 'quiet_hours') {
      params.start = hhmm(p.start) != null ? String(p.start) : d.start;
      params.end = hhmm(p.end) != null ? String(p.end) : d.end;
      params.minutes = clamp(p.minutes, 1, 1440, d.minutes);
    } else if (kind === 'chat_cap') {
      params.limit = clamp(p.limit, 3, 200, d.limit);
      params.windowMin = clamp(p.windowMin, 1, 240, d.windowMin);
      params.minutes = clamp(p.minutes, 1, 1440, d.minutes);
    }
    return {
      id: String(raw.id || '').slice(0, 40),
      kind: kind,
      title: String(raw.title || KINDS[kind].name).slice(0, 40),
      desc: String(raw.desc || '').slice(0, 120),
      params: params,
    };
  }

  /* 从「模板 id」或「自定义 rule」构造一条待投票团规 */
  function fromProposal(proposal) {
    var p = proposal || {};
    if (p.templateId) {
      var t = getTemplate(p.templateId);
      if (!t) return null;
      var rule = cleanRule({ kind: t.kind, title: t.name, desc: t.desc, params: t.params });
      if (rule) rule.templateId = t.id;
      return rule;
    }
    return cleanRule(p.rule || p);
  }

  function describe(rule) {
    if (!rule || !KINDS[rule.kind]) return '';
    var p = rule.params || {};
    if (rule.kind === 'no_words') return '禁词：' + p.words.join('、') + '（禁言 ' + p.minutes + ' 分钟）';
    if (rule.kind === 'min_attendance') return '近 ' + p.windowDays + ' 天出操率 ≥ ' + p.percent + '%';
    if (rule.kind === 'quiet_hours') return '静音 ' + p.start + '–' + p.end + '（禁言 ' + p.minutes + ' 分钟）';
    if (rule.kind === 'require_plan') return '必须先提交计划';
    if (rule.kind === 'chat_cap') return p.windowMin + ' 分钟内最多 ' + p.limit + ' 条（超限禁言 ' + p.minutes + ' 分钟）';
    return KINDS[rule.kind].name;
  }

  function inQuiet(start, end, now) {
    var d = new Date(now || Date.now());
    var cur = d.getHours() * 60 + d.getMinutes();
    var a = hhmm(start), b = hhmm(end);
    if (a == null || b == null) return false;
    if (a === b) return false;
    return a < b ? (cur >= a && cur < b) : (cur >= a || cur < b); // 跨午夜
  }

  /* 真实约束检查：ctx = { text, at, recent[], attendancePct, hasPlan }
     返回第一条违规 { ruleId, kind, reason, minutes }；无违返回 null。 */
  function check(bylaws, ctx, now) {
    var list = Array.isArray(bylaws) ? bylaws : [];
    var c = ctx || {};
    var t = now || Date.now();
    var text = String(c.text || '');
    for (var i = 0; i < list.length; i++) {
      var r = list[i];
      if (!r || !KINDS[r.kind]) continue;
      var p = r.params || {};
      if (r.kind === 'no_words') {
        var low = text.toLowerCase();
        var hit = (p.words || []).some(function (w) { return low.indexOf(String(w).toLowerCase()) >= 0; });
        if (hit) return { ruleId: r.id, kind: r.kind, reason: '团规禁词：' + (r.title || '文明用语'), minutes: p.minutes };
      } else if (r.kind === 'require_plan') {
        if (c.hasPlan === false) return { ruleId: r.id, kind: r.kind, reason: '团规：先提交计划再发言', minutes: 0 };
      } else if (r.kind === 'min_attendance') {
        if (typeof c.attendancePct === 'number' && c.attendancePct < p.percent)
          return { ruleId: r.id, kind: r.kind, reason: '出操率 ' + c.attendancePct + '% 低于团规 ' + p.percent + '%', minutes: 0 };
      } else if (r.kind === 'quiet_hours') {
        if (inQuiet(p.start, p.end, t)) return { ruleId: r.id, kind: r.kind, reason: '团规静音时段 ' + p.start + '–' + p.end, minutes: p.minutes };
      } else if (r.kind === 'chat_cap') {
        var recent = Array.isArray(c.recent) ? c.recent : [];
        var win = p.windowMin * 60e3;
        var n = recent.filter(function (m) { return m && t - (Number(m.at) || 0) < win; }).length;
        if (n >= p.limit) return { ruleId: r.id, kind: r.kind, reason: '发言过快（' + p.windowMin + ' 分钟 ' + n + ' 条）', minutes: p.minutes };
      }
    }
    return null;
  }

  return {
    KINDS: KINDS,
    TEMPLATES: TEMPLATES,
    templateList: templateList,
    getTemplate: getTemplate,
    kindList: kindList,
    cleanRule: cleanRule,
    fromProposal: fromProposal,
    describe: describe,
    check: check,
    inQuiet: inQuiet,
  };
});

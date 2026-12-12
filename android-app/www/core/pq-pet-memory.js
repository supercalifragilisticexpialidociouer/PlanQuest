/* pq-pet-memory.js —— .pqc 的「灵魂」层：四层记忆深度 + persona_version 对账
 *
 * 核心观点（来自规格）：照片的意义固定在像素里，灵魂的意义浮动在代码里。
 * .pqc 存的是人格参数 + 记忆摘要，靠代码解释；代码一变，同样的数据跑出来就「变味」。
 * 所以 .pqc 必须带 persona_version —— 不是为迁移，是为对账：导入时检查
 * 「这个灵魂是用哪个版本的代码塑造的」，版本不符就警告「味道可能变了」。
 *
 * 四层深度（越深越难迁移，因为越依赖解释器）：
 *   浅  认得名字           user_traits: ['开发者']
 *   中  记得偏好           user_traits + known_decisions
 *   深  接得上语境         open_questions + known_decisions
 *   极深 延续风格          persona 全套（voiceHint / moodRules / roastIntensity / lineStyle）
 *
 * 纯逻辑、无 DOM，五端同源，可 Node 单测。
 */
(function (root, factory) {
  var mod = factory();
  if (typeof module === 'object' && module.exports) module.exports = mod;
  if (root) root.PQPetMemory = mod;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  'use strict';

  var VERSION = '1.0';
  var PERSONA_VERSION = 'persona-v1'; // 当前「解释器」版本：改 prompt / moodRules 语义必须 +1
  var DEPTHS = ['浅', '中', '深', '极深'];

  function arr(v) { return Array.isArray(v) ? v.slice() : []; }
  function obj(v) { return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; }
  function str(v, d) { return v == null ? (d || '') : String(v); }
  function clone(v) { try { return JSON.parse(JSON.stringify(v)); } catch (_) { return v; } }

  function defaultMemory() {
    return {
      persona_version: PERSONA_VERSION,
      user_traits: [],       // ['开发者', '不喜欢被催']
      known_decisions: [],   // [{ topic, decision, at }] 已知结论/待确认
      open_questions: [],    // [{ topic, question, at }] 悬而未决（接语境用）
      persona: {
        voiceHint: '',
        moodRules: null,     // 由 pq-social.personalityData 提供
        roastIntensity: 0.8, // 解释器语义：0.8 当前=中度毒舌（版本绑定！）
        lineStyle: '带刺、记仇、偶尔背锅',
      },
    };
  }

  /* 把已有数据规范化为四层结构。老 .pqc 缺这些字段时给默认，不丢数据。 */
  function normalize(input) {
    var m = obj(input);
    var base = defaultMemory();
    var persona = obj(m.persona);
    return {
      persona_version: str(m.persona_version, PERSONA_VERSION),
      user_traits: arrOrEmpty(m.user_traits),
      known_decisions: arrOfObj(m.known_decisions),
      open_questions: arrOfObj(m.open_questions),
      persona: {
        voiceHint: str(persona.voiceHint, base.persona.voiceHint),
        moodRules: persona.moodRules && typeof persona.moodRules === 'object' ? clone(persona.moodRules) : null,
        roastIntensity: numOr(persona.roastIntensity, base.persona.roastIntensity),
        lineStyle: str(persona.lineStyle, base.persona.lineStyle),
      },
    };
  }
  function arrOrEmpty(v) {
    if (!Array.isArray(v)) return [];
    return v.filter(function (x) { return typeof x === 'string' && x.trim(); }).map(function (x) { return x.trim(); }).slice(0, 64);
  }
  function arrOfObj(v) {
    if (!Array.isArray(v)) return [];
    return v.filter(function (x) { return x && typeof x === 'object'; }).map(clone).slice(0, 128);
  }
  function numOr(v, d) { var n = Number(v); return isFinite(n) ? n : d; }

  /* 从阿刺快照 + 用户数据推导四层记忆（导出时调用，不写回 data）。
   * 浅/中/深靠摘要字段，极深靠 persona（voiceHint + moodRules + roastIntensity）。 */
  function fromSnapshot(snap, data, opts) {
    opts = opts || {};
    var m = normalize(opts.existing || defaultMemory());
    var s = obj(snap);
    var d = obj(data);

    // 浅：认得名字 / 身份标签
    var traits = m.user_traits.slice();
    var name = str(obj(d.profile).name, '');
    if (name && name !== '我' && traits.indexOf(name) < 0) traits.unshift(name);
    // 「开发者」这类身份标签可由外部（对话/画像）注入
    arrOrEmpty(opts.traits).forEach(function (t) { if (traits.indexOf(t) < 0) traits.push(t); });
    m.user_traits = traits.slice(0, 64);

    // 极深：persona 全套 —— 意图是风格延续，靠 persona_version 锁定解释语义
    var persona = obj(opts.persona);
    if (opts.roastIntensity != null) m.persona.roastIntensity = numOr(opts.roastIntensity, m.persona.roastIntensity);
    if (opts.moodRules && typeof opts.moodRules === 'object') m.persona.moodRules = clone(opts.moodRules);
    if (opts.voiceHint) m.persona.voiceHint = str(opts.voiceHint, '');
    if (opts.lineStyle) m.persona.lineStyle = str(opts.lineStyle, m.persona.lineStyle);

    m.persona_version = str(opts.personaVersion, m.persona_version || PERSONA_VERSION);
    return m;
  }

  /* 判断记忆达到哪一层（用于 UI 展示「这个灵魂有多深」）。
   * 极深：persona 完整（voiceHint + moodRules + roastIntensity）
   * 深：有 open_questions 或 known_decisions
   * 中：有 user_traits 且有 known_decisions
   * 浅：只有 user_traits */
  function depth(memory) {
    var m = normalize(memory);
    // 极深：persona 全套（voiceHint + moodRules + roastIntensity 三者齐）
    if (m.persona.voiceHint && m.persona.moodRules && m.persona.roastIntensity != null) return 3;
    // 深：接得上语境 —— open_questions + known_decisions 都有
    if (m.open_questions.length && m.known_decisions.length) return 2;
    // 中：记得偏好 —— user_traits + known_decisions
    if (m.user_traits.length && m.known_decisions.length) return 1;
    // 浅：认得名字 —— 只要 user_traits 有一条
    if (m.user_traits.length) return 0;
    return 0;
  }
  function depthLabel(memory) { return DEPTHS[depth(memory)]; }

  /* 导入对账：版本不符返回警告（不静默覆盖）。
   * - 缺 persona_version：老包，警告「味道可能变了」
   * - 版本不同：警告变化；strict=true 时直接拒绝 */
  function reconcile(incoming, currentVersion, opts) {
    opts = opts || {};
    var cur = str(currentVersion, PERSONA_VERSION);
    var inVer = str(obj(incoming).persona_version, '');
    if (!inVer) {
      return {
        ok: !opts.strict,
        version: cur,
        status: 'unknown',
        message: '这份 .pqc 没带 persona_version（老格式），导入后味道可能变了，请留意。',
      };
    }
    if (inVer !== cur) {
      return {
        ok: !opts.strict,
        version: cur,
        status: 'mismatch',
        message: '灵魂版本对不上：文件是 ' + inVer + '，本机解释器是 ' + cur + '。同一份数据跑出来的阿刺可能变味（比如毒舌程度不同）。',
      };
    }
    return { ok: true, version: cur, status: 'match', message: '灵魂版本一致，味道不会变。' };
  }

  return {
    VERSION: VERSION, PERSONA_VERSION: PERSONA_VERSION, DEPTHS: DEPTHS,
    defaultMemory: defaultMemory, normalize: normalize, fromSnapshot: fromSnapshot,
    depth: depth, depthLabel: depthLabel, reconcile: reconcile,
  };
});

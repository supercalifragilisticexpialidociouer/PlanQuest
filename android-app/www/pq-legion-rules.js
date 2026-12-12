/* pq-legion-rules.js —— 军团集体规则（规则集市式可选规则包）
 *
 * 产品口径：
 *  1. 军团像「规则集市」一样提供一组集体规则包（考研军团 / 早起军团 / 健身军团 /
 *     熬夜红线 / 番茄专注），团长选一个包启用，全团共用同一套阿刺反应。
 *  2. 示例（考研军团）：21:00 后还有任务没做完 → 阿刺说「苦命的人儿哦」。
 *     规则本体就是标准 PQRules 规则（condition + action），复用同一套清洗与求值，
 *     绝不另起炉灶、不执行用户代码。
 *  3. 每个包的规则先过 PQRules.cleanRule 白名单；自定义规则同样清洗，坏条目直接丢弃。
 *  4. 纯逻辑无 DOM / 无 IO，五端同源（web / tauri / renderer / android）。
 */
(function (root, factory) {
  var mod = factory();
  if (typeof module === 'object' && module.exports) module.exports = mod;
  if (root) root.PQLegionRules = mod;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  'use strict';

  function RulesLib() {
    try {
      if (typeof window !== 'undefined' && window.PQRules) return window.PQRules;
    } catch (e) {}
    try { if (typeof PQRules !== 'undefined') return PQRules; } catch (e) {}
    try { return require('./pq-rules.js'); } catch (e) {}
    return null;
  }

  /* 规则包：id / name / desc / author / rules[]
   * 每条 rule 的 name 加前缀「军团·」，与玩家个人规则区分（冷却 key 独立）。 */
  var PACKS = [
    {
      id: 'exam', name: '考研军团', author: '阿刺官方',
      desc: '21:00 后还在刷题就损一句，专业课和单词都管；只催不完，不替你熬夜。',
      rules: [
        {
          name: '军团·深夜刷题', priority: 82, cooldownMin: 45,
          condition: { type: 'and', params: { list: [
            { type: 'afterTime', params: { time: '21:00' } },
            { type: 'incomplete', params: { threshold: 1 } },
          ] } },
          action: { type: 'speak', params: { tone: '损友', message: '苦命的人儿哦。都 21 点了题还在刷，上岸靠的是脑子不是熬夜。' } },
        },
        {
          name: '军团·上午单词', priority: 60, cooldownMin: 60,
          condition: { type: 'and', params: { list: [
            { type: 'weekday', params: { days: [1, 2, 3, 4, 5] } },
            { type: 'timeWindow', params: { start: '07:30', end: '12:00' } },
            { type: 'incomplete', params: { threshold: 1 } },
          ] } },
          action: { type: 'nudge', params: { tone: '教官', intervalMin: 60, message: '单词还没过完？考研的地基，别等考前补。' } },
        },
        {
          name: '军团·七连嘉奖', priority: 20, cooldownMin: 1440,
          condition: { type: 'and', params: { list: [
            { type: 'streak', params: { days: 7 } },
            { type: 'afterTime', params: { time: '08:00' } },
          ] } },
          action: { type: 'praise', params: { message: '七连了，全团都看着。别飘，今天照旧。' } },
        },
      ],
    },
    {
      id: 'earlybird', name: '早起军团', author: '阿刺官方',
      desc: '22:30 后还在磨就是熬夜红线；早上过了点还没起就推出去晒太阳。',
      rules: [
        {
          name: '军团·熬夜红线', priority: 90, cooldownMin: 60,
          condition: { type: 'afterTime', params: { time: '22:30' } },
          action: { type: 'speak', params: { tone: '暴躁', message: '22:30 了还不睡？早起军团不收熬夜冠军。' } },
        },
        {
          name: '军团·晨间点名', priority: 65, cooldownMin: 120,
          condition: { type: 'and', params: { list: [
            { type: 'timeWindow', params: { start: '07:00', end: '09:00' } },
            { type: 'incomplete', params: { threshold: 1 } },
          ] } },
          action: { type: 'nudge', params: { tone: '傲娇', intervalMin: 120, message: '别人都起了，就你?哼，我才没等你。' } },
        },
      ],
    },
    {
      id: 'fitness', name: '健身军团', author: '阿刺官方',
      desc: '到点没动就催，完成了就夸；只盯打卡，不管你练多重。',
      rules: [
        {
          name: '军团·训练点名', priority: 70, cooldownMin: 90,
          condition: { type: 'and', params: { list: [
            { type: 'afterTime', params: { time: '19:00' } },
            { type: 'incomplete', params: { threshold: 1 } },
          ] } },
          action: { type: 'nudge', params: { tone: '教官', intervalMin: 90, message: '今天的训练还没打卡。肌肉不会自己长。' } },
        },
        {
          name: '军团·完训嘉奖', priority: 25, cooldownMin: 1440,
          condition: { type: 'allDone', params: {} },
          action: { type: 'praise', params: { message: '今天全做完，可以理直气壮地躺平了。' } },
        },
      ],
    },
    {
      id: 'pomodoro', name: '番茄专注军团', author: '阿刺官方',
      desc: '番茄数掉队就提醒，专注够量就放行；不盯屏幕，只看你完成没完成。',
      rules: [
        {
          name: '军团·番茄掉队', priority: 55, cooldownMin: 120,
          condition: { type: 'and', params: { list: [
            { type: 'afterTime', params: { time: '15:00' } },
            { type: 'pomodoro', params: { min: 0, max: 1 } },
          ] } },
          action: { type: 'nudge', params: { tone: '损友', intervalMin: 120, message: '一下午一个番茄都没攒到，时间在看你。' } },
        },
      ],
    },
    {
      id: 'nightrule', name: '熬夜红线军团', author: '阿刺官方',
      desc: '过了 23:00 还没收工就强提醒，morning 人别拿命换进度。',
      rules: [
        {
          name: '军团·23点红线', priority: 95, cooldownMin: 30,
          condition: { type: 'afterTime', params: { time: '23:00' } },
          action: { type: 'speak', params: { tone: '暴躁', message: '23 点了。再不睡，明天你自己都嫌自己。' } },
        },
      ],
    },
  ];

  function list() {
    return PACKS.map(function (p) {
      return { id: p.id, name: p.name, author: p.author, desc: p.desc, count: p.rules.length };
    });
  }
  function getPack(id) {
    for (var i = 0; i < PACKS.length; i++) if (PACKS[i].id === id) return PACKS[i];
    return null;
  }

  /* 清洗军团选择：{ packId, customRules[] }
   * packId 必须是内置包之一（或空 = 不启用）；customRules 走 PQRules.cleanRule。 */
  function cleanSelection(sel) {
    sel = sel || {};
    var out = { packId: '', customRules: [] };
    if (sel.packId && getPack(sel.packId)) out.packId = sel.packId;
    var RL = RulesLib();
    var listRaw = Array.isArray(sel.customRules) ? sel.customRules : [];
    if (RL && typeof RL.cleanRule === 'function') {
      out.customRules = listRaw.slice(0, 10).map(function (r) { return RL.cleanRule(r); }).filter(Boolean);
    } else {
      out.customRules = listRaw.slice(0, 10).filter(function (r) {
        return r && r.condition && r.action && typeof r.condition === 'object' && typeof r.action === 'object';
      });
    }
    // 自定义规则也加「军团·」前缀，和玩家个人规则区分冷却
    out.customRules.forEach(function (r) {
      if (String(r.name || '').indexOf('军团·') !== 0) r.name = '军团·' + String(r.name || '自定义').slice(0, 24);
    });
    return out;
  }

  /* 展开成可直接喂给 PQRules.evalRules 的规则数组（已清洗、带 enabled）。 */
  function expand(sel) {
    var s = cleanSelection(sel);
    var out = [];
    var pack = s.packId ? getPack(s.packId) : null;
    var RL = RulesLib();
    function push(raw) {
      var r = RL && typeof RL.cleanRule === 'function' ? RL.cleanRule(raw) : raw;
      if (r) out.push(Object.assign({}, r, { id: 'lg_' + (out.length) + '_' + String(r.name || 'r').slice(0, 8), enabled: true }));
    }
    if (pack) pack.rules.forEach(push);
    s.customRules.forEach(push);
    return out;
  }

  /* 给 UI 预览：某包启用后会说哪些话 */
  function preview(packId) {
    var pack = getPack(packId);
    if (!pack) return [];
    return pack.rules.map(function (r) {
      return { name: r.name, message: (r.action && r.action.params && r.action.params.message) || '' };
    });
  }

  return {
    PACKS: PACKS,
    list: list, getPack: getPack, cleanSelection: cleanSelection, expand: expand, preview: preview,
  };
});

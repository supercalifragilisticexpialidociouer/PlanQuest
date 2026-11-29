/* 阿刺照料状态：植物系浇水（水分三档）/ 动物系充能（能量三档）+ 心情联动
 * 桌面 / 网页 / 安卓同源纯逻辑。状态由调用方持久化。
 *
 * 皮肤分类与 aci-skin.kind 对齐：植物 cactus/rose/chestnut，动物 hedgehog/porcupine。
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.PQCare = api;
})(typeof window !== 'undefined' ? window : this, function () {
  'use strict';

  var DAY = 86400000;

  var KIND = {
    cactus: 'plant', rose: 'plant', chestnut: 'plant',
    hedgehog: 'animal', porcupine: 'animal',
  };

  function kindOf(skinId) { return KIND[skinId] === 'animal' ? 'animal' : 'plant'; }

  function defaultState() {
    return {
      skin: 'cactus',
      level: 70,        // 0-100：植物=水分，动物=能量
      lastCareAt: 0,
      careDay: '',
      todayCount: 0,
      mood: 'idle',
    };
  }

  function normalize(s) {
    var d = defaultState();
    var o = Object.assign({}, d, s || {});
    o.level = Math.max(0, Math.min(100, Number(o.level) || 0));
    o.todayCount = Number(o.todayCount) || 0;
    return o;
  }

  /* 照料一次：植物+水分，动物+能量。过多会"淹了/过载"。返回新状态与反馈。 */
  function care(state, opts) {
    var s = normalize(state);
    var o = opts || {};
    var now = o.now || Date.now();
    var skin = o.skin || s.skin || 'cactus';
    s.skin = skin;
    var kind = kindOf(skin);
    var dayKey = new Date(now).toISOString().slice(0, 10);
    if (s.careDay !== dayKey) { s.careDay = dayKey; s.todayCount = 0; }
    var gain = Number(o.gain) || 25;
    var before = s.level;
    s.level = Math.max(0, Math.min(100, s.level + gain));
    s.todayCount++;
    s.lastCareAt = now;
    var over = s.level >= 100 && before >= 100;
    var stateInfo = statusOf(s);
    var line = over
      ? (kind === 'plant'
        ? '嗝……你是想淹死我好继承我的刺吗？'
        : '够了够了，再充我要炸了！')
      : (kind === 'plant'
        ? '呼——这水浇得还行，赏你一句：别摆烂。'
        : '充能完毕，火力全开。今天骂你我会更用力。');
    return { ok: true, state: s, over: over, kind: kind, status: stateInfo.key, line: line };
  }

  /* 随时间自然衰减：植物水分蒸发，动物能量消耗。衰减量由调用方按小时传入。 */
  function decay(state, amount) {
    var s = normalize(state);
    s.level = Math.max(0, Math.min(100, s.level - Math.max(0, Number(amount) || 0)));
    return s;
  }

  var PLANT_STATES = {
    dry:    { key: 'dry',    label: '缺水', hint: '蔫了吧唧，骂人有气无力', moodLine: '叶子发黄、掉刺' },
    good:   { key: 'good',   label: '水分充足', hint: '精神抖擞，毒舌有力', moodLine: '叶子发光/开花' },
    drown:  { key: 'drown',  label: '淹了', hint: '打嗝，快被淹死了', moodLine: '根部发软，垂头' },
  };
  var ANIMAL_STATES = {
    low:    { key: 'low',    label: '电量不足', hint: '趴着不动，说话懒洋洋', moodLine: '刺全竖起来' },
    good:   { key: 'good',   label: '能量充沛', hint: '活蹦乱跳，怼人火力全开', moodLine: '毛发柔顺有光泽' },
    overload: { key: 'overload', label: '过载', hint: '炸毛，随时要爆', moodLine: '浑身炸刺' },
  };

  function statusOf(state) {
    var s = normalize(state);
    var kind = kindOf(s.skin);
    if (kind === 'animal') {
      if (s.level <= 25) return ANIMAL_STATES.low;
      if (s.level >= 100) return ANIMAL_STATES.overload;
      return ANIMAL_STATES.good;
    }
    if (s.level <= 25) return PLANT_STATES.dry;
    if (s.level >= 100) return PLANT_STATES.drown;
    return PLANT_STATES.good;
  }

  /* 照料按钮文案：植物"浇水"/动物"拍一拍·充能" */
  function careLabel(skinId) {
    return kindOf(skinId) === 'animal'
      ? { verb: '拍一拍·充能', icon: '🔋', meter: '能量' }
      : { verb: '浇水', icon: '🪣', meter: '水分' };
  }

  /* 心情联动文案：根据 mood 档 + 照料状态给一句可视反馈 */
  function moodVisual(state, mood) {
    var s = normalize(state);
    var st = statusOf(s);
    var positive = /happy|smirk|fired/.test(String(mood || s.mood || ''));
    var negative = /angry|sad|disappointed|worried/.test(String(mood || s.mood || ''));
    if (positive) return st.moodLine;
    if (negative) return kindOf(s.skin) === 'plant' ? '叶子发黄、掉刺' : '刺全竖起来';
    return st.hint;
  }

  return {
    DAY: DAY,
    KIND: KIND,
    kindOf: kindOf,
    defaultState: defaultState,
    normalize: normalize,
    care: care,
    decay: decay,
    statusOf: statusOf,
    careLabel: careLabel,
    moodVisual: moodVisual,
  };
});

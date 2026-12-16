/* 阿刺情绪反应模型：三维加权评分决定"用多毒的嘴骂你"
 * 借鉴多维评分思路，但只做最朴素的加权求和——不跑任何 ML 算法。
 * 用户感知：阿刺"理解"了今天的状态；实现：三次查数 + 一次加权。
 *
 * 三维：
 *   罪恶值 guilt(0-10)   ：摆烂程度（没打卡+2，任务全空+5，连续三天拉满10）
 *   耐心值 patience(0-10)：连续良好上升、摆烂下降，初始 5
 *   时间压力 pressure(0-10)：距设定截止越近越高
 *
 * 最终毒舌强度 = guilt*0.6 + (10-patience)*0.3 + pressure*0.1
 *   > 8  豪猪狂暴模式
 *   4-8  仙人掌嘲讽模式
 *   < 4  刺猬暖心模式（很不情愿地）
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.PQEmotion = api;
})(typeof window !== 'undefined' ? window : this, function () {
  'use strict';

  function clamp(n, a, b) { return Math.max(a, Math.min(b, Number(n) || 0)); }

  /* 由今天的行为计算罪恶值。behaviors: { noCheckin, noTasks, slackDays, partial }
   * 没打卡 +2；任务全空 +5；连续摆烂三天直接拉满 10。 */
  function guiltOf(behaviors) {
    var b = behaviors || {};
    var g = 0;
    if (b.noCheckin) g += 2;
    if (b.noTasks) g += 5;
    if (b.partial) g += 1;
    if (Number(b.slackDays) >= 3) g = 10;
    return clamp(g, 0, 10);
  }

  /* 耐心值随表现变化：完成一次良好 +0.5，摆烂 -1，初始 5 */
  function nextPatience(current, good) {
    var p = clamp(current == null ? 5 : current, 0, 10);
    return clamp(p + (good ? 0.5 : -1), 0, 10);
  }

  /* 时间压力：距截止越近越高。deadlineTs 为空则按剩余天数估算。 */
  function pressureOf(deadlineTs, now) {
    if (!deadlineTs) return 5;
    var left = Number(deadlineTs) - (now || Date.now());
    if (left <= 0) return 10;
    var hours = left / 3600000;
    if (hours <= 2) return 10;
    if (hours <= 12) return 8;
    if (hours <= 24) return 6;
    if (hours <= 72) return 4;
    return 2;
  }

  /* 加权评分 → 强度 + 模式 + 台词 */
  function reaction(opts) {
    var o = opts || {};
    var guilt = clamp(o.guilt, 0, 10);
    var patience = clamp(o.patience == null ? 5 : o.patience, 0, 10);
    var pressure = clamp(o.pressure == null ? 5 : o.pressure, 0, 10);
    var score = guilt * 0.6 + (10 - patience) * 0.3 + pressure * 0.1;
    score = Math.round(score * 100) / 100;
    var mode, tag, line;
    if (score > 8) {
      mode = 'rage'; tag = '豪猪狂暴模式';
      line = '你是打算把这周的任务攒到明年再干吗？';
    } else if (score >= 4) {
      mode = 'snark'; tag = '仙人掌嘲讽模式';
      line = '哟，您老终于舍得动弹一下了？';
    } else {
      mode = 'warm'; tag = '刺猬暖心模式';
      line = '虽然你今天很废，但至少没完全放弃，算是进步吧。';
    }
    return {
      ok: true, score: score, mode: mode, tag: tag, line: line,
      dims: { guilt: guilt, patience: patience, pressure: pressure },
    };
  }

  /* 一站式：从行为/耐心/截止直接算出反应 */
  function evaluate(behaviors, patience, deadlineTs, now) {
    var guilt = guiltOf(behaviors);
    var pressure = pressureOf(deadlineTs, now);
    var r = reaction({ guilt: guilt, patience: patience, pressure: pressure });
    r.behaviors = behaviors || {};
    return r;
  }

  return {
    guiltOf: guiltOf,
    nextPatience: nextPatience,
    pressureOf: pressureOf,
    reaction: reaction,
    evaluate: evaluate,
  };
});

/* pq-legion-match.js —— 军团自动匹配（用 v5.3/v5.7 的 KNN：PQAdaptive.matchLegion）
 *
 * 口径：
 *  1. 除「军团码加入」外，提供「自动匹配」：按用户的 8 维习惯向量，在公开的军团画像库里
 *     找最像的军团（KNN，倒数加权 + 样本数倒数，与算法规格 3.9 一致），推荐加入。
 *  2. 军团画像库是内置的典型样本（每个军团若干样本向量），纯前端常量、不联网、不上传数据。
 *  3. 用户向量从本地可见统计构造（streak / 出操率 / 专注时长 / 番茄数 / 活跃时段等），
 *     不读隐私字段；数据不足时返回 lone_wolf，不硬塞。
 *  4. 匹配到的军团带 rulePack，加入后自动套用对应的军团集体规则包（考研军团→考研规则）。
 *  5. 纯逻辑无 DOM，五端同源，可单测。
 */
(function (root, factory) {
  var mod = factory();
  if (typeof module === 'object' && module.exports) module.exports = mod;
  if (root) root.PQLegionMatch = mod;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  'use strict';

  function AdaptiveLib() {
    try { if (typeof window !== 'undefined' && window.PQAdaptive) return window.PQAdaptive; } catch (e) {}
    try { return require('./core/pq-adaptive.js'); } catch (e) {}
    return null;
  }
  function clamp(n, lo, hi) { n = Number(n); if (!isFinite(n)) n = lo; return Math.min(hi, Math.max(lo, n)); }

  /* 军团画像：id / name / desc / rulePack / samples[][8]
   * 8 维顺序与 PQAdaptive.featureVector 一致：
   * [recency, frequency, progress, postpone, stagnation, sin(hourRad), cos(hourRad), 0]
   * 每个画像给 3 个样本，模拟「同类 human 的轻微差异」，让倒数加权有意义。 */
  var PROFILES = [
    {
      id: 'exam', name: '考研军团', rulePack: 'exam',
      desc: '白天图书馆、晚上刷题，进度偏紧、常延期。',
      samples: [
        [0.85, 0.80, 0.62, 0.55, 0.18, 0.50, -0.87, 0],
        [0.88, 0.76, 0.58, 0.60, 0.22, 0.34, -0.94, 0],
        [0.82, 0.84, 0.66, 0.50, 0.15, 0.60, -0.80, 0],
      ],
    },
    {
      id: 'earlybird', name: '早起军团', rulePack: 'earlybird',
      desc: '作息规律、早起打卡、很少熬夜。',
      samples: [
        [0.92, 0.88, 0.72, 0.20, 0.08, 0.97, -0.26, 0],
        [0.90, 0.85, 0.70, 0.25, 0.10, 0.91, -0.42, 0],
        [0.94, 0.90, 0.75, 0.18, 0.06, 1.00, -0.10, 0],
      ],
    },
    {
      id: 'fitness', name: '健身军团', rulePack: 'fitness',
      desc: '傍晚训练、打卡稳定、进度均衡。',
      samples: [
        [0.80, 0.78, 0.68, 0.30, 0.12, -1.00, -0.05, 0],
        [0.84, 0.74, 0.65, 0.35, 0.14, -0.94, 0.34, 0],
        [0.78, 0.82, 0.70, 0.28, 0.10, -0.97, -0.26, 0],
      ],
    },
    {
      id: 'pomodoro', name: '番茄专注军团', rulePack: 'pomodoro',
      desc: '番茄数多、碎片时间也用上、专注稳定。',
      samples: [
        [0.86, 0.92, 0.70, 0.35, 0.10, -0.50, -0.87, 0],
        [0.88, 0.90, 0.72, 0.30, 0.08, -0.34, -0.94, 0],
        [0.84, 0.94, 0.68, 0.38, 0.12, -0.66, -0.75, 0],
      ],
    },
    {
      id: 'nightrule', name: '熬夜红线军团', rulePack: 'nightrule',
      desc: '夜猫子、活跃到很晚、需要人拉一把。',
      samples: [
        [0.70, 0.65, 0.50, 0.70, 0.35, -0.26, 0.97, 0],
        [0.68, 0.62, 0.48, 0.75, 0.40, -0.42, 0.91, 0],
        [0.72, 0.68, 0.52, 0.68, 0.30, -0.10, 0.99, 0],
      ],
    },
  ];

  function profiles() {
    return PROFILES.map(function (p) {
      return { id: p.id, name: p.name, desc: p.desc, rulePack: p.rulePack, samples: p.samples.length };
    });
  }

  /* 用户统计 → 8 维习惯向量。入参 stats 都是本地可见的聚合值。
   * activeHour 是用户常见活跃小时（0-23）；缺省按 21 点（大多数用户）。 */
  function vectorFromStats(stats, now) {
    stats = stats || {};
    var nowTs = now == null ? Date.now() : now;
    var streak = clamp(stats.streak, 0, 365);
    var totalDone = clamp(stats.totalDone, 0, 100000);
    var perfectDays = clamp(stats.perfectDays, 0, 3650);
    var pomodoros = clamp(stats.pomodoros, 0, 100000);
    var todayDue = clamp(stats.todayDue, 0, 99);
    var todayDone = clamp(stats.todayDone, 0, 99);
    var postponeRate = clamp(stats.postponeRate, 0, 1);
    var lastActiveAt = clamp(stats.lastActiveAt, 0, nowTs);
    var activeHour = clamp(stats.activeHour, 0, 23);

    var recency = clamp(1 - (nowTs - lastActiveAt) / (7 * 24 * 60 * 60 * 1000), 0, 1);
    if (!stats.lastActiveAt) recency = 0.6; // 数据不足给中性值
    var frequency = clamp(Math.log1p(totalDone) / Math.log1p(600), 0, 1);
    var progress = todayDue ? clamp(todayDone / todayDue, 0, 1) : clamp(perfectDays / 30, 0, 1);
    var stagnation = clamp((nowTs - lastActiveAt) / (7 * 24 * 60 * 60 * 1000), 0, 1);
    if (!stats.lastActiveAt) stagnation = 0.2;
    var rad = 2 * Math.PI * activeHour / 24;
    return [recency, frequency, progress, postponeRate, stagnation, Math.sin(rad), Math.cos(rad), 0];
  }

  /* 自动匹配：返回 { status, legion_id, legion, confidence, rulePack, basis }
   * legion_id 用画像 id（如 exam），加入时据此创建/命名军团并套用 rulePack。 */
  function autoMatch(stats, k) {
    var A = AdaptiveLib();
    if (!A || typeof A.matchLegion !== 'function') {
      return { status: 'unavailable', legion_id: null, confidence: 0, rulePack: '', reason: '算法模块未加载' };
    }
    var x = vectorFromStats(stats);
    var samples = [];
    PROFILES.forEach(function (p) {
      p.samples.forEach(function (vec) { samples.push({ legion_id: p.id, vec: vec }); });
    });
    var res = A.matchLegion(x, samples, k);
    var prof = null;
    for (var i = 0; i < PROFILES.length; i++) if (PROFILES[i].id === res.legion_id) prof = PROFILES[i];
    return {
      status: res.status,
      legion_id: res.legion_id || null,
      legion: prof ? { id: prof.id, name: prof.name, desc: prof.desc, rulePack: prof.rulePack } : null,
      confidence: res.confidence,
      rulePack: prof ? prof.rulePack : '',
      basis: res.basis,
    };
  }

  return {
    PROFILES: PROFILES,
    profiles: profiles,
    vectorFromStats: vectorFromStats,
    autoMatch: autoMatch,
  };
});

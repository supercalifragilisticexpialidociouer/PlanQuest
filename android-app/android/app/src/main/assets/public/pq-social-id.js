/* pq-social-id.js —— 社交身份 / 简介 / 晒单颗粒度 / 结缘匹配码门禁
 *
 * 纯逻辑模块（无 DOM、无 IO、无网络），桌面 / 网页 / 安卓 / Tauri 五端同源。
 * 解决四件事：
 *   1) 每个人都有可自己设置的「社交 ID + 简介」，不依赖是否进过军团/自习房；
 *   2) ID 在军团、自习房、海报里作为「我的名字」显示；加好友用自己的 ID；
 *   3) 加好友必须先结缘（同房/同军团/契约/问答），匹配码只在结缘场景里产生；
 *   4) 好友榜除出操率外，其余数据按「高颗粒度」逐项选择是否公开。
 */
(function (root, factory) {
  var mod = factory();
  if (typeof module === 'object' && module.exports) module.exports = mod;
  else root.PQSocialId = mod;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  'use strict';

  /* ---------------- 个人 ID ---------------- */
  var ID_MIN = 2, ID_MAX = 16;
  function genId() {
    var s = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', out = '';
    for (var i = 0; i < 6; i++) out += s.charAt(Math.floor(Math.random() * s.length));
    return 'PQ-' + out;
  }
  /* ID 允许中英文、数字、_ - 空格；清洗后 2~16 字 */
  function normId(v) {
    var s = String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, ID_MAX);
    s = s.replace(/\s+/g, ' ');
    return s.length >= ID_MIN ? s : '';
  }
  function normAvatarImg(v) {
    var s = String(v == null ? '' : v);
    return s.indexOf('data:image/') === 0 && s.length <= 200000 ? s : '';
  }
  function normBio(v) {
    return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 80);
  }

  /* ---------------- 晒单字段（高颗粒度） ----------------
   * rate 是排行榜的基础指标，恒开、不可关；其余逐项可选。
   * 每个字段的 read(profile) 决定它对外展示的数值文本。 */
  var SHARE_FIELDS = [
    { key: 'rate', label: '今日出操率', always: true, read: function (s) { return num(s.rate) + '%'; } },
    { key: 'streak', label: '当前连续天数', read: function (s) { return num(s.streak) + ' 天'; } },
    { key: 'bestStreak', label: '最佳连续', read: function (s) { return num(s.bestStreak) + ' 天'; } },
    { key: 'totalDone', label: '累计完成', read: function (s) { return num(s.totalDone) + ' 件'; } },
    { key: 'points', label: '里程积分', read: function (s) { return num(s.points) + ' 分'; } },
    { key: 'focusMinutes', label: '专注时长', read: function (s) { return num(s.focusMinutes) + ' 分钟'; } },
    { key: 'pomodoros', label: '番茄钟', read: function (s) { return num(s.pomodoros) + ' 个'; } },
    { key: 'perfectDays', label: '全勤天数', read: function (s) { return num(s.perfectDays) + ' 天'; } },
    { key: 'title', label: '契约称号', read: function (s) { return String(s.title || '尚未履约'); } },
  ];
  function num(v) { var n = Number(v); return isFinite(n) ? n : 0; }
  function defaultShare() {
    var o = {};
    SHARE_FIELDS.forEach(function (f) { o[f.key] = f.always ? true : false; });
    return o;
  }
  /* 只保留合法 key；恒开字段强制为 true；未知字段丢弃 */
  function normalizeShare(s) {
    var out = defaultShare();
    if (!s || typeof s !== 'object') return out;
    SHARE_FIELDS.forEach(function (f) {
      if (f.always) out[f.key] = true;
      else if (typeof s[f.key] === 'boolean') out[f.key] = s[f.key];
    });
    return out;
  }
  /* 依据晒单开关，把一份统计对象投影成「愿意公开的数据」 */
  function visibleStats(stats, share) {
    var sh = normalizeShare(share), out = {};
    SHARE_FIELDS.forEach(function (f) { if (sh[f.key]) out[f.key] = f.read(stats || {}); });
    return out;
  }

  /* ---------------- 结缘途径与匹配码门禁 ----------------
   * 只有这四条正路算「结缘过」，才允许产生/接受匹配码。
   * 绝不凭空给陌生人发码——防微商/约炮入口。 */
  var BOND_VIAS = {
    room: '双人自习室',
    legion: '军团',
    contract: '对赌契约',
    gate: '问答申请',
    poster: '海报名片',
  };
  function isBondVia(v) { return Object.prototype.hasOwnProperty.call(BOND_VIAS, v); }
  function viaText(v) { return BOND_VIAS[v] || '软件内认识'; }

  /* 生成匹配码前的门禁检查。
   * ctx: { via, roomMate, legionMate } —— 前两者为布尔，表示确有同房/同军团关系。
   * 返回 { ok, via, reason }。 */
  function canMakeCode(ctx) {
    ctx = ctx || {};
    var via = String(ctx.via || '');
    if (via === 'room' && ctx.roomMate) return { ok: true, via: 'room', reason: '' };
    if (via === 'legion' && ctx.legionMate) return { ok: true, via: 'legion', reason: '' };
    if (via === 'contract') return { ok: true, via: 'contract', reason: '' };
    if (via === 'gate') return { ok: true, via: 'gate', reason: '' };
    /* 海报名片：本人主动公开社交 ID + 一次性码，等同于本人同意被加；仍是点对点，不搜索陌生人 */
    if (via === 'poster') return { ok: true, via: 'poster', reason: '' };
    return { ok: false, via: '', reason: '先在自习房/军团里和 TA 结缘，才能拿到匹配码' };
  }

  /* 解析粘贴进来的匹配码载荷，做合法性校验（防止伪造/自匹配） */
  function validateBond(payload, myId) {
    if (!payload || payload.k !== 'bond') return { ok: false, reason: '不是结缘匹配码' };
    var uid = normId(payload.u), code = String(payload.c || '').slice(0, 16);
    if (!uid) return { ok: false, reason: '匹配码缺少对方 ID' };
    if (!code) return { ok: false, reason: '匹配码缺少校验码' };
    if (myId && uid === normId(myId)) return { ok: false, reason: '不能和自己结缘' };
    if (!isBondVia(payload.v)) return { ok: false, reason: '这段匹配码不是从结缘场景发出的' };
    return { ok: true, uid: uid, alias: normId(payload.a) || '搭子', code: code, via: payload.v };
  }

  /* ---------------- 展示名片 ---------------- */
  function card(profile, share, stats) {
    var p = profile || {};
    return {
      id: normId(p.socialId) || normId(p.name) || genId(),
      alias: String(p.name || '我').slice(0, 12),
      bio: normBio(p.bio),
      avatar: String(p.avatar || '').slice(0, 4),
      avatarImg: normAvatarImg(p.avatarImg),
      stats: visibleStats(stats, share == null ? (p.share || defaultShare()) : share),
    };
  }

  return {
    ID_MIN: ID_MIN, ID_MAX: ID_MAX,
    genId: genId, normId: normId, normBio: normBio, normAvatarImg: normAvatarImg,
    SHARE_FIELDS: SHARE_FIELDS, defaultShare: defaultShare,
    normalizeShare: normalizeShare, visibleStats: visibleStats,
    BOND_VIAS: BOND_VIAS, isBondVia: isBondVia, viaText: viaText,
    canMakeCode: canMakeCode, validateBond: validateBond, card: card,
  };
});

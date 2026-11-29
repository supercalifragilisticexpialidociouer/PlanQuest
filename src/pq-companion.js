/* 战友调度协议：唯一活跃战友 + 派遣（临时） / 传承（永久） + 纪念馆
 * 桌面 / 网页 / 安卓同源。只做状态机与规则，不碰磁盘；持久化由调用方写进 data。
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
      active: null,        // 当前唯一活跃战友：{ uid, skin, skinName, name, since, from, memory:{...} }
      deployment: null,    // 派遣中：{ companionUid, to, startAt, endAt, report }
      museum: [],          // 纪念馆：已传承/退役的战友 [{ ...companion, reason, archivedAt }]
      pendingGift: null,   // 待处理的礼物：{ from, message, snapshot, receivedAt }
    };
  }

  function normalize(s) {
    var d = defaultState();
    var o = Object.assign({}, d, s || {});
    o.active = o.active && typeof o.active === 'object' ? o.active : null;
    o.deployment = o.deployment && typeof o.deployment === 'object' ? o.deployment : null;
    o.museum = Array.isArray(o.museum) ? o.museum.slice(-100) : [];
    o.pendingGift = o.pendingGift && typeof o.pendingGift === 'object' ? o.pendingGift : null;
    return o;
  }

  /* 激活：本机只能有一个活跃战友。传入的伙伴若已存在则拒绝（除非 force 先退役） */
  function activate(state, companion, opts) {
    var s = normalize(state);
    if (!companion || typeof companion !== 'object') return { ok: false, message: '没有可激活的战友', state: s };
    if (s.active) {
      if (!(opts && opts.replace)) return { ok: false, message: '你已有一个活跃战友。先退役现任，再迎新人。', needChoice: true, state: s };
      s = retire(s, '被替换').state;
    }
    s.active = Object.assign({
      uid: 'aci-' + Date.now().toString(36),
      skin: 'cactus', skinName: '仙人掌', name: '阿刺',
      since: Date.now(), from: '本机',
    }, companion);
    s.pendingGift = null;
    return { ok: true, state: s, message: '新战友上岗。别对它太温柔。' };
  }

  /* 退役：把当前活跃战友移入纪念馆（不删除记忆） */
  function retire(state, reason) {
    var s = normalize(state);
    if (!s.active) return { ok: false, message: '没有活跃战友可退役', state: s };
    var archived = Object.assign({}, s.active, { reason: reason || '退役', archivedAt: Date.now() });
    s.museum.push(archived);
    s.active = null;
    return { ok: true, state: s, archived: archived };
  }

  /* 派遣：临时支援，期间战友不在本机活跃位，但归属不变；到期自动回归 */
  function deploy(state, opts) {
    var s = normalize(state);
    if (!s.active) return { ok: false, message: '没有活跃战友可派遣', state: s };
    if (s.deployment) return { ok: false, message: '已有战友在外出差，别贪心', state: s };
    var o = opts || {};
    var days = Math.max(1, Math.min(30, Number(o.days) || 7));
    var now = Date.now();
    s.deployment = {
      companionUid: s.active.uid,
      to: String(o.to || '朋友'),
      startAt: now,
      endAt: now + days * DAY,
      days: days,
      report: null,
    };
    return { ok: true, state: s, message: '战友出差 ' + days + ' 天，替你盯着别人。' };
  }

  /* 派遣状态：返回 remaining / returned；到期时把战友接回并交出战报 */
  function deploymentStatus(state, now) {
    var s = normalize(state);
    if (!s.deployment) return { active: false };
    var t = now || Date.now();
    var left = Math.max(0, s.deployment.endAt - t);
    return {
      active: true,
      returned: left === 0,
      remainingMs: left,
      remainingDays: Math.ceil(left / DAY),
      to: s.deployment.to,
    };
  }

  /* 结束派遣：到期调用；战报由对方生成后传入。期间心情不受影响（出差不算搬家） */
  function finishDeploy(state, report) {
    var s = normalize(state);
    if (!s.deployment) return { ok: false, message: '没有在外的战友', state: s };
    var d = s.deployment;
    if (report) d.report = report;
    s.deployment = null;
    return { ok: true, state: s, report: d.report, message: '战友回来了，带了份战报。心情没变——它只是出差。' };
  }

  /* 传承：永久移交。本地战友消失并入馆，对方得到完整记忆，之后由对方改名/换皮 */
  function handover(state, to) {
    var s = normalize(state);
    if (!s.active) return { ok: false, message: '没有战友可传承', state: s };
    if (s.deployment) return { ok: false, message: '战友还在出差，等它回来再说', state: s };
    var r = retire(s, '传承给 ' + String(to || '朋友'));
    r.transferred = Object.assign({}, r.archived);
    r.message = '战友已移交，本机只留一段回忆。归属权归对方了。';
    return r;
  }

  /* 收到礼物：不能直接变成第二只，只能替换或拒绝 */
  function receiveGift(state, gift) {
    var s = normalize(state);
    if (!gift) return { ok: false, message: '礼物是空的', state: s };
    s.pendingGift = Object.assign({ receivedAt: Date.now() }, gift);
    return {
      ok: true, state: s, needChoice: true,
      options: ['replace', 'reject'],
      message: s.active ? '收到一只战友。现任怎么办？替换它，还是把礼物退回？' : '收到一只战友，可以激活。',
    };
  }

  function resolveGift(state, choice) {
    var s = normalize(state);
    if (!s.pendingGift) return { ok: false, message: '没有待处理的礼物', state: s };
    var gift = s.pendingGift;
    s.pendingGift = null;
    if (choice === 'reject') {
      return { ok: true, state: s, action: 'rejected', message: '礼物退回。现任保住位子。' };
    }
    if (choice === 'replace' || choice === 'accept') {
      return activate(s, gift.companion || gift.snapshot || gift, { replace: true });
    }
    s.pendingGift = gift;
    return { ok: false, message: '选替换或拒绝，别模棱两可', state: s };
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
    handover: handover,
    receiveGift: receiveGift,
    resolveGift: resolveGift,
  };
});

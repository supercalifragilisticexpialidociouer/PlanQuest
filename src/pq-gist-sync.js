/* PlanQuest · Gist 零后端同步核心（纯函数 + 注入式 HTTP）
 *
 * 定位：云同步额度用完后的备用通道。不是取代云同步，是兜底。
 *   - 私有 Gist 单文件存整份状态快照（planquest-state.json）
 *   - 快照带 rev / updatedAt / deviceId，写前重读比对 rev，冲突不静默覆盖
 *   - 敏感字段（守护密码哈希、本机设备设置）一律不上传，沿用云同步口径
 *   - Gist 内容对持 token 的人可见 → 明确只同步非敏感字段，别把密码塞进去
 *
 * 本文件不碰 DOM、不碰 fs、不发真实请求；fetch 由调用方注入，便于单测与三端复用。
 */
(function (root, factory) {
  var mod = factory();
  if (typeof module === 'object' && module.exports) module.exports = mod;
  if (root) root.PQGistSync = mod;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  'use strict';

  var API = 'https://api.github.com';
  var UA = 'PlanQuest/3.0 (gist-sync)';
  var TIMEOUT = 20000;
  var FILE = 'planquest-state.json';

  /* 与云同步一致：这些字段只留本机，绝不写进 Gist（Gist 对持 token 者可见） */
  var PRIVATE_FIELDS = ['guardian', 'guardPassword', 'guardMail', 'identity', 'sandbox', 'iconHiddenBackup'];
  var DEVICE_FIELDS = ['settings', 'fired', 'snooze', 'lastRemind', 'focusMode', 'reminderStrikes'];

  function str(v) { return String(v == null ? '' : v); }
  function num(v) { var n = Number(v); return isFinite(n) ? n : 0; }

  /* 额度耗尽识别：WorkBuddy 云服务资源点用完 / 429 / 402 / quota 关键字 */
  function isQuotaError(err) {
    if (!err) return false;
    var code = num(err.code || err.status || err.statusCode);
    if (code === 429 || code === 402 || code === 413) return true;
    var text = str(err.message || err.error || err.detail || err).toLowerCase();
    return /quota|额度|资源点|rate.?limit|exceeded|insufficient|forbidden.*limit/.test(text);
  }

  /* 组装上传快照：裁掉敏感字段，盖时间戳与设备标记 */
  function wrapState(state, opts) {
    var o = opts || {};
    var payload = {};
    Object.keys(state || {}).forEach(function (k) {
      if (PRIVATE_FIELDS.indexOf(k) < 0) payload[k] = state[k];
    });
    return {
      format: 'pq-gist-sync-v1',
      rev: num(o.rev) + 1,
      updatedAt: num(o.now || Date.now()),
      deviceId: str(o.deviceId || 'unknown'),
      state: payload,
    };
  }

  /* 落回本机时丢弃设备专属字段，避免一把锁把别的设备的设置覆盖掉 */
  function unwrapState(wrapped) {
    var s = wrapped && wrapped.state && typeof wrapped.state === 'object' ? wrapped.state : null;
    if (!s) return null;
    var out = {};
    Object.keys(s).forEach(function (k) {
      if (DEVICE_FIELDS.indexOf(k) < 0) out[k] = s[k];
    });
    return out;
  }

  function normalizeCfg(cfg) {
    var c = cfg || {};
    return {
      token: str(c.token).trim(),
      gistId: str(c.gistId || c.id).trim(),
      description: str(c.description || 'PlanQuest 同步快照').slice(0, 200),
    };
  }

  function configured(cfg) {
    var c = normalizeCfg(cfg);
    return !!(c.token && c.gistId);
  }

  function headers(token) {
    return {
      Accept: 'application/vnd.github+json',
      Authorization: 'Bearer ' + token,
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': UA,
    };
  }

  function pickFetch(injected) {
    if (typeof injected === 'function') return injected;
    if (typeof fetch === 'function') return fetch;
    throw new Error('没有可用的 fetch，请注入');
  }

  function jsonOf(resp) {
    return resp.json().catch ? resp.json() : Promise.resolve(null);
  }

  /* 读 Gist 里的状态文件。返回 {ok, rev, updatedAt, deviceId, state, raw} */
  async function pull(cfg, injectedFetch) {
    var c = normalizeCfg(cfg);
    if (!configured(c)) return { ok: false, message: 'Gist 未配置（需要 token 和 gistId）' };
    var f = pickFetch(injectedFetch);
    try {
      var r = await f(API + '/gists/' + encodeURIComponent(c.gistId), {
        headers: headers(c.token),
        signal: AbortSignal.timeout ? AbortSignal.timeout(TIMEOUT) : undefined,
      });
      if (r.status === 404) return { ok: false, missing: true, message: 'Gist 不存在或 token 无权访问' };
      if (r.status === 401) return { ok: false, auth: true, message: 'Gist token 无效或已过期' };
      if (!r.ok) return { ok: false, message: '读取 Gist 失败 HTTP ' + r.status };
      var g = await jsonOf(r);
      var file = g && g.files && g.files[FILE];
      if (!file) return { ok: false, missing: true, message: 'Gist 里还没有 ' + FILE };
      var raw = file.content || '';
      var wrapped = null;
      try { wrapped = JSON.parse(raw); } catch (e) {
        return { ok: false, message: 'Gist 快照不是合法 JSON' };
      }
      return {
        ok: true,
        rev: num(wrapped.rev),
        updatedAt: num(wrapped.updatedAt),
        deviceId: str(wrapped.deviceId),
        raw: raw,
        state: unwrapState(wrapped),
        wrapped: wrapped,
      };
    } catch (e) {
      return { ok: false, message: '网络错误：' + str((e && e.message) || e) };
    }
  }

  /* 写 Gist：更新已有文件（不删别的文件）。opts.rev 用于乐观锁校验。 */
  async function push(cfg, wrapped, injectedFetch) {
    var c = normalizeCfg(cfg);
    if (!configured(c)) return { ok: false, message: 'Gist 未配置' };
    var f = pickFetch(injectedFetch);
    var body = {
      description: c.description,
      files: {},
    };
    body.files[FILE] = { content: JSON.stringify(wrapped) };
    try {
      var r = await f(API + '/gists/' + encodeURIComponent(c.gistId), {
        method: 'PATCH',
        headers: Object.assign({ 'Content-Type': 'application/json' }, headers(c.token)),
        body: JSON.stringify(body),
        signal: AbortSignal.timeout ? AbortSignal.timeout(TIMEOUT) : undefined,
      });
      if (r.status === 404) return { ok: false, missing: true, message: 'Gist 不存在' };
      if (r.status === 401 || r.status === 403) return { ok: false, auth: true, message: 'Gist token 权限不足' };
      if (!r.ok) {
        var txt = await (r.text ? r.text() : Promise.resolve('')).catch(function () { return ''; });
        return { ok: false, message: '写入 Gist 失败 HTTP ' + r.status + (txt ? ' · ' + str(txt).slice(0, 120) : '') };
      }
      return { ok: true, rev: num(wrapped.rev), updatedAt: num(wrapped.updatedAt) };
    } catch (e) {
      return { ok: false, message: '网络错误：' + str((e && e.message) || e) };
    }
  }

  /* 创建私有 Gist（用户首次配置时用）。返回 gistId。 */
  async function create(cfg, injectedFetch) {
    var c = normalizeCfg(cfg);
    if (!c.token) return { ok: false, message: 'Gist token 未配置' };
    var f = pickFetch(injectedFetch);
    var body = {
      description: c.description,
      public: false, // 私有 Gist：不进公开列表，但仍只对持 token / 链接者可见
      files: {},
    };
    body.files[FILE] = { content: JSON.stringify(wrapState({}, { deviceId: 'init', now: Date.now() })) };
    try {
      var r = await f(API + '/gists', {
        method: 'POST',
        headers: Object.assign({ 'Content-Type': 'application/json' }, headers(c.token)),
        body: JSON.stringify(body),
        signal: AbortSignal.timeout ? AbortSignal.timeout(TIMEOUT) : undefined,
      });
      if (!r.ok) {
        var txt = await (r.text ? r.text() : Promise.resolve('')).catch(function () { return ''; });
        return { ok: false, message: '创建 Gist 失败 HTTP ' + r.status + (txt ? ' · ' + str(txt).slice(0, 120) : '') };
      }
      var g = await jsonOf(r);
      return { ok: true, gistId: str((g && g.id) || '') };
    } catch (e) {
      return { ok: false, message: '网络错误：' + str((e && e.message) || e) };
    }
  }

  /* 冲突判定：远端 rev 更大或有更新的写入时间 → 远端更权威 */
  function decide(current, remote) {
    var c = current || {};
    var r = remote || {};
    if (!r.ok) return { action: 'push', why: '远端不可读，以本机为准' };
    if (!num(c.lastRev)) return { action: 'push', why: '本机还没同步过，首次推送' };
    if (num(r.rev) > num(c.lastRev)) return { action: 'pull', why: '远端有新版本' };
    if (num(r.rev) < num(c.lastRev)) return { action: 'push', why: '本机版本更新' };
    if (num(r.updatedAt) > num(c.lastAt)) return { action: 'pull', why: '同一版本但远端更晚写入' };
    return { action: 'none', why: '已是最新' };
  }

  return {
    API: API, FILE: FILE, CODE_TTL_MS: 10 * 60 * 1000,
    PRIVATE_FIELDS: PRIVATE_FIELDS, DEVICE_FIELDS: DEVICE_FIELDS,
    isQuotaError: isQuotaError,
    wrapState: wrapState, unwrapState: unwrapState,
    normalizeCfg: normalizeCfg, configured: configured,
    pull: pull, push: push, create: create, decide: decide,
  };
});

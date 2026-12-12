/* pq-me.js —— PlanQuest 自适应数据文件 .pqme（身份证 + 大脑）
 *
 * 与 .pqplan 的切分纪律：
 *   .pqme   只管「人」：profile + learned_params + settings（参数、画像、设置）
 *   .pqplan 只管「事」：tasks + plans + history（原始事件），只存 duration_est
 *   单向依赖：.pqplan 的 history --提炼--> .pqme 的 learned_params；反向不依赖。
 *
 * 本模块纯逻辑、不碰 DOM / 网络 / 磁盘，五端同源，可 Node 单测。
 * 信封：{ format:'pqme', format_version:1, schema_version:'1.0', kind, exported_at,
 *         app_version, payload:{ profile, learned_params, settings } }
 * kind: 'user_profile'（完整）| 'params_only'（只参数+设置，不含 profile）
 */
(function (root, factory) {
  var mod = factory();
  if (typeof module === 'object' && module.exports) module.exports = mod;
  if (root) root.PQMe = mod;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  'use strict';

  var VERSION = '1.0';
  var FORMAT = 'pqme';
  var FORMAT_VERSION = 1;
  var SCHEMA_VERSION = '1.0';
  var STALE_MS = 60 * 60 * 1000; // 两文件 exported_at 差超过 1 小时提醒

  function str(v, d) { return v == null ? (d || '') : String(v); }
  function num(v, d) { var n = Number(v); return isFinite(n) ? n : (d === undefined ? 0 : d); }
  function obj(v) { return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; }
  function clone(v) { try { return JSON.parse(JSON.stringify(v)); } catch (_) { return v; } }

  /* 默认指纹：只有一个用户时也要有 user_id，否则多设备同步分不清是谁 */
  function defaultProfile() {
    return {
      user_id: '',
      display_name: '我',
      timezone: 'Asia/Shanghai',
      locale: 'zh-CN',
      created_at: '',
    };
  }

  /* 默认学习参数：结构与 v5.8 pq-scheduler / v5.7 PQAdaptive 对齐。
   * 冷启动阶段由常量驱动，样本足够后再由 history 提炼覆盖（反馈回路见 docs）。 */
  function defaultLearnedParams() {
    return {
      model_version: 'duration-calib-v1',
      alpha_type: {},        // { code:1.8, write:1.3 } 样本不足时留空 = 用默认 1.2
      sample_counts: {},     // { code:23, write:11 }
      risk_weights: {
        base_risk: 0.4,
        postpone_count: 0.3,
        dependency_timeout: 0.2,
        deadline_density: 0.1,
      },
      thresholds: { high_risk: 0.65, overload_warning: 0.8 },
    };
  }

  function defaultSettings() {
    return {
      week_start: 1,
      work_hours: { start: '09:00', end: '18:00' },
      parallel_limit: 1,
      buffer_ratio: 0.15,
    };
  }

  function defaultMe() {
    return { profile: defaultProfile(), learned_params: defaultLearnedParams(), settings: defaultSettings() };
  }

  /* 把 data 里的自适应片段规范化：
   * data.me = { profile, learned_params, settings }；老数据缺字段用默认补齐。
   * 压力开关等 UI 状态仍在 data.adaptive，不进 .pqme（那是本机瞬时状态，不是画像）。 */
  function normalize(data) {
    var d = obj(data);
    var base = defaultMe();
    var incoming = obj(d.me);
    var p = obj(incoming.profile);
    var lp = obj(incoming.learned_params);
    var st = obj(incoming.settings);
    var out = {
      profile: {
        user_id: str(p.user_id, base.profile.user_id),
        display_name: str(p.display_name, base.profile.display_name),
        timezone: str(p.timezone, base.profile.timezone),
        locale: str(p.locale, base.profile.locale),
        created_at: str(p.created_at, base.profile.created_at),
      },
      learned_params: {
        model_version: str(lp.model_version, base.learned_params.model_version),
        alpha_type: obj(lp.alpha_type),
        sample_counts: obj(lp.sample_counts),
        risk_weights: Object.assign({}, base.learned_params.risk_weights, obj(lp.risk_weights)),
        thresholds: Object.assign({}, base.learned_params.thresholds, obj(lp.thresholds)),
      },
      settings: {
        week_start: num(st.week_start, base.settings.week_start),
        work_hours: Object.assign({}, base.settings.work_hours, obj(st.work_hours)),
        parallel_limit: Math.max(1, num(st.parallel_limit, base.settings.parallel_limit)),
        buffer_ratio: Math.min(1, Math.max(0, num(st.buffer_ratio, base.settings.buffer_ratio))),
      },
    };
    return out;
  }

  /* 从现有 data 推导画像字段（不写回，导出时用）：
   * display_name 取 profile.name，created_at 取 me.profile.created_at 或当天。 */
  function profileFromData(data, nowIso) {
    var me = normalize(data);
    var d = obj(data);
    if (!me.profile.display_name || me.profile.display_name === '我') {
      var n = str(obj(d.profile).name, '');
      if (n && n !== '我') me.profile.display_name = n;
    }
    if (!me.profile.created_at) me.profile.created_at = nowIso;
    return me.profile;
  }

  /* 构建信封。kind='params_only' 时不带 profile（新设备只搬参数、不搬身份）。 */
  function build(data, opts) {
    opts = opts || {};
    var kind = opts.kind === 'params_only' ? 'params_only' : 'user_profile';
    var nowIso = opts.now || new Date().toISOString();
    var me = normalize(data);
    var payload = {
      learned_params: clone(me.learned_params),
      settings: clone(me.settings),
    };
    if (kind === 'user_profile') {
      payload.profile = profileFromData(data, nowIso);
      // profile 放在 payload 首位，便于肉眼核对「这是谁」
      payload = { profile: payload.profile, learned_params: payload.learned_params, settings: payload.settings };
    }
    return {
      format: FORMAT,
      format_version: FORMAT_VERSION,
      schema_version: SCHEMA_VERSION,
      kind: kind,
      exported_at: nowIso,
      app_version: str(opts.appVersion, '0.1.0'),
      payload: payload,
    };
  }

  /* 解析 + 校验。校验失败返回 { ok:false, message }。
   * 注意：kind 必须在白名单；未知版本直接拒绝（避免半年后新版本按旧语义解析）。 */
  function parse(text) {
    var env;
    try { env = JSON.parse(String(text || '')); }
    catch (_) { return { ok: false, message: '文件内容不是有效的 JSON' }; }
    if (!env || typeof env !== 'object') return { ok: false, message: '文件内容不是有效的 JSON' };
    if (env.format !== FORMAT) return { ok: false, message: '不是 PlanQuest 自适应数据文件（应选 .pqme）' };
    if (Number(env.format_version) !== FORMAT_VERSION) return { ok: false, message: '格式版本不支持（format_version=' + env.format_version + '）' };
    var kind = str(env.kind);
    if (kind !== 'user_profile' && kind !== 'params_only') return { ok: false, message: '文件类型不支持（kind=' + kind + '）' };
    var payload = obj(env.payload);
    if (!obj(payload.learned_params) || !obj(payload.settings)) return { ok: false, message: '文件缺少参数或设置数据' };
    if (kind === 'user_profile' && !obj(payload.profile).user_id) return { ok: false, message: '完整档案缺少 user_id' };
    return { ok: true, envelope: env, kind: kind, payload: payload, exportedAt: str(env.exported_at) };
  }

  /* 导入冲突检测（纯函数，供 UI 弹窗用）。返回 { warnings: [...], scenario }。
   * 场景 A：有本地 me.user_id 且文件有 profile.user_id → 换设备全量迁移，校验 owner 是否匹配
   * 场景 B：params_only → 只覆盖参数，任务不动
   * 场景 C：本机无 me / 用户只导任务 → 参数用本机值，需警告校准可能不同 */
  function inspectImport(parsed, data, planFileExportedAt) {
    var warnings = [];
    var localMe = normalize(data);
    var localId = localMe.profile.user_id;
    var f = parsed.envelope || {};
    var scenario = 'B';
    if (f.kind === 'params_only') {
      scenario = 'B';
      warnings.push('只导入参数与设置，任务与打卡记录不动。');
    } else {
      var fileId = str(obj(f.payload).profile && obj(f.payload.profile).user_id);
      scenario = 'A';
      if (localId && fileId && localId !== fileId) {
        warnings.push('任务档案不属于当前用户（文件 user_id=' + fileId + '，本机=' + localId + '），是否仍导入？');
      }
    }
    // 时间戳一致性：.pqme 与 .pqplan 差太久提醒（不阻止）
    var meAt = Date.parse(str(f.exported_at));
    var planAt = planFileExportedAt ? Date.parse(str(planFileExportedAt)) : NaN;
    if (isFinite(meAt) && isFinite(planAt) && Math.abs(meAt - planAt) > STALE_MS) {
      warnings.push('两个文件导出时间相差超过 1 小时，可能不同步；仍可导入。');
    }
    return { scenario: scenario, warnings: warnings, ownerMatches: scenario !== 'A' ? null : (!localId || !str(obj(f.payload).profile && obj(f.payload.profile).user_id) || localId === str(obj(f.payload.profile).user_id)) };
  }

  /* 应用到 data（只改 me 段，不碰 tasks/plans/history）。
   * mode: 'merge'（默认，只覆盖文件里出现的键）/ 'replace'（整段替换）。 */
  function apply(data, parsed, opts) {
    opts = opts || {};
    var me = normalize(data);
    var p = parsed.payload || {};
    if (parsed.kind === 'user_profile' && obj(p.profile)) {
      if (opts.mode === 'replace') me.profile = Object.assign(defaultProfile(), clone(obj(p.profile)));
      else me.profile = Object.assign(me.profile, clone(obj(p.profile)));
    }
    // params_only 也带 settings，同样应用；不带 profile
    var lp = obj(p.learned_params);
    if (Object.keys(lp).length) {
      if (opts.mode === 'replace') me.learned_params = Object.assign(defaultLearnedParams(), clone(lp));
      else me.learned_params = Object.assign(me.learned_params, clone(lp));
    }
    var st = obj(p.settings);
    if (Object.keys(st).length) {
      if (opts.mode === 'replace') me.settings = Object.assign(defaultSettings(), clone(st));
      else me.settings = Object.assign(me.settings, clone(st));
    }
    // 再规范化一遍，保证交叉字段类型正确（alpha_type 等）
    var d = obj(data);
    d.me = normalize({ me: me });
    return d;
  }

  /* 命名规范（导出文件名）。时间戳紧凑：20261212T210000 */
  function stamp(now) {
    var d = now ? new Date(now) : new Date();
    function p2(n) { return String(n).padStart(2, '0'); }
    return d.getFullYear() + p2(d.getMonth() + 1) + p2(d.getDate()) + 'T' + p2(d.getHours()) + p2(d.getMinutes()) + p2(d.getSeconds());
  }
  function fileName(kind, now) {
    var t = stamp(now);
    if (kind === 'params_only') return 'planquest-params-' + t + '.pqme';
    if (kind === 'bugreport') return 'planquest-bugreport-' + (VERSION) + '-' + t + '.pqme';
    return 'planquest-user-' + t + '.pqme';
  }

  /* bug report：只带 .pqme（参数/设置/画像），绝不带任务内容（隐私）。
   * 只保留 user_profile 信封，去掉 profile 里的 display_name 之外无敏感数据。 */
  function bugReport(data, opts) {
    opts = opts || {};
    var env = build(data, { kind: 'user_profile', now: opts.now, appVersion: opts.appVersion });
    env.kind = 'user_profile';
    env.note = 'bugreport: 仅含自适应参数与设置，不含任务/计划/打卡记录';
    return { env: env, name: fileName('bugreport', opts.now) };
  }

  return {
    VERSION: VERSION, FORMAT: FORMAT, FORMAT_VERSION: FORMAT_VERSION, SCHEMA_VERSION: SCHEMA_VERSION,
    STALE_MS: STALE_MS,
    defaultMe: defaultMe, normalize: normalize, build: build, parse: parse,
    inspectImport: inspectImport, apply: apply, fileName: fileName, stamp: stamp, bugReport: bugReport,
  };
});

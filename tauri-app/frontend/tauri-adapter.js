/* PlanQuest Tauri 适配层：把 Tauri 2 的 invoke 包装成 Electron preload 风格的 window.api。
 * 在 api-bridge.js 之前加载；检测到 Tauri 环境时接管 window.api，
 * 其余脚本（app.js / pq-core 等）无需改动即可在 Tauri 桌面版运行。
 * 注意：Tauri 版数据层在 Rust store.rs（data.json），前端 pq-core 的本地 localStorage
 * 会作为 UI 缓存；getState 以 Rust 返回为准。 */
(function () {
  'use strict';
  var invoke = null;
  try {
    if (window.__TAURI_INVOKE__) invoke = window.__TAURI_INVOKE__;
    else if (window.__TAURI__ && typeof window.__TAURI__.invoke === 'function') invoke = window.__TAURI__.invoke;
  } catch (_) {}
  if (!invoke) return; // 非 Tauri 环境：交给 Electron / web api-bridge

  window.__PQ_TAURI__ = true;

  // invoke 名 ↔ Electron IPC 名映射（下划线命令）
  var I = function (cmd, args) { return invoke(cmd, args || {}); };

  var api = {
    // 状态
    getState: function () { return I('state_get'); },
    saveState: function (data) { return I('state_save', { data: data }); },

    // 身份名片（SQLite 结构化存储）
    profileGet: function () { return I('profile_get'); },
    profileSave: function (p) { return I('profile_save', { profile: p }); },

    // 守护密码反暴力
    guardAttemptStatus: function () { return I('guard_attempt_status'); },
    guardCheckPassword: function (pw) { return I('guard_check_password', { password: pw }); },
    guardInfo: function () { return I('guard_info'); },
    guardSetup: function (info) { return I('guard_setup', {
      user: info.user || '', password: info.password || '', hint: info.hint || '', backup_email: info.backupEmail || info.backup_email || ''
    }); },
    guardSetLists: function (p) { return I('guard_set_lists', { payload: p }); },
    guardToggle: function (p) { return I('guard_toggle', { payload: p }); },

    // 计划 / 阶段任务
    savePlan: function (p) { return I('plan_save', { payload: p }); },
    stageEdit: function (p) { return I('stage_edit', { payload: p }); },

    // 各系统原生端口
    nativePortStatus: function () { return I('native_port_status'); },
    nativeListProcesses: function () { return I('native_list_processes'); },
    nativeKillSoftware: function (name) { return I('native_kill_software', { name: name }); },
    nativeKillProcess: function (pid) { return I('native_kill_process', { pid: pid }); },
    nativeSetAutostart: function (on) { return I('native_set_autostart', { enabled: on }); },
    nativeSetProcessGuard: function (on) { return I('native_set_process_guard', { enabled: on }); },
    nativeSetDirProtection: function (dir, on) { return I('native_set_dir_protection', { dir: dir, enabled: on }); },

    // 通知
    notify: function (title, body) { return I('notify', { title: title, body: body }); },

    // 平台标识（供 UI 三端文案区分）
    platform: function () { return I('native_port_status').then(function (s) { return s && s.platform; }); },
  };

  // 补齐 Tauri 未实现的方法为安全降级（避免 app.js 调用时抛错）
  var NOOP = function () { return Promise.resolve({ ok: false, message: 'Tauri 版暂未实现' }); };
  [
    'creditEvent', 'openExternal', 'aciState', 'companionState', 'companionOp', 'aciAction',
    'onDeepLink', 'updateCheck', 'updateDownload', 'updateInstall',
  ].forEach(function (k) { if (!api[k]) api[k] = NOOP; });

  // 事件订阅降级（Tauri 用 plugin-event，这里先给空实现）
  ['onState', 'onToast', 'onReminderAction'].forEach(function (k) {
    api[k] = function () { return function () {}; };
  });

  window.api = api;
})();

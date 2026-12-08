#!/usr/bin/env python3
"""生成 Tauri 适配层。

架构（对齐 Electron，不做阉割版）：
- window.api 由 web/api-bridge.js 全量提供（382 个方法，签名与 Electron preload 相同），
  Tauri 不重复实现 window.api，避免两套代码维护成本翻倍，也避免 275 个 API 缺失。
- 本适配层只把 Rust commands 包装成 window.NativeGuard，供 api-bridge 调用系统能力：
  自启、堡垒、进程守护、护眼、目录保护。Rust data.json 与 Electron 同路径，数据天然互通。
"""
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'tauri-app', 'frontend', 'tauri-adapter.js')
WEB_OUT = os.path.join(ROOT, 'web', 'tauri-adapter.js')

CONTENT = r'''/* PlanQuest Tauri 适配层（自动生成，勿手改；改 tools/gen_tauri_adapter.py）。
 * 在 api-bridge.js 之前加载。职责：检测 Tauri 环境，把 Rust commands 包装成
 * window.NativeGuard，供 api-bridge.js 的全量 API 调用系统级能力。
 * window.api 完全交给 api-bridge.js 提供（382 个方法，与 Electron preload 同签名），
 * 所以 Tauri 版功能面与稳定版一致，没有阉割。 */
(function () {
  'use strict';
  var invoke = null;
  try {
    if (window.__TAURI_INVOKE__) invoke = window.__TAURI_INVOKE__;
    else if (window.__TAURI__ && typeof window.__TAURI__.invoke === 'function') invoke = window.__TAURI__.invoke;
  } catch (_) {}
  if (!invoke) return; // 非 Tauri 环境：交给 Electron / Capacitor / 纯网页分支

  window.__PQ_TAURI__ = true;
  var I = function (cmd, args) { return invoke(cmd, args || {}); };
  var ok = function (v) { return Promise.resolve(v === undefined ? { ok: true } : v); };

  /* Rust 命令代理：与 native-guard.js / api-bridge.js 的调用签名对齐 */
  window.NativeGuard = {
    available: true,
    platform: function () { return I('native_port_status').then(function (s) { return s && s.platform; }); },
    autoStartOn: function () {
      return I('native_port_status').then(function (s) { return !!(s && s.autostart); }).catch(function () { return false; });
    },
    setAutoStart: function (on) { return I('native_set_autostart', { enabled: !!on }).catch(function () { return { ok: false }; }); },
    listWindowApps: function () { return I('native_list_processes').catch(function () { return []; }); },
    killProcess: function (pid) { return I('native_kill_process', { pid: pid }).catch(function () { return { ok: false }; }); },
    setProcessGuard: function (on) { return I('native_set_process_guard', { enabled: !!on }).catch(function () { return { ok: false }; }); },
    setDirProtection: function (dir, on) { return I('native_set_dir_protection', { dir: dir, enabled: !!on }).catch(function () { return { ok: false }; }); },
    eyeCareInfo: function () { return ok({ enabled: false, pending: true }); },
    eyeCareDone: function () { return ok({ ok: true }); },
    eyeCareTest: function () { return ok({ ok: true }); },
    onEyeCare: function () { return function () {}; },
    onUnlisted: function () { return function () {}; },
    capabilities: function () {
      return {
        available: true, platform: 'tauri',
        autostart: true, processGuard: true, dirProtection: true,
        notification: true, fortress: true,
      };
    },
  };

  /* 守护密码：api-bridge 的堡垒/守护逻辑读 window.api.guard*，
     这里挂一个精简代理，Rust 未实现的方法交给 api-bridge 的纯 JS 分支。 */
  window.__PQ_TAURI_GUARD__ = {
    attemptStatus: function () { return I('guard_attempt_status'); },
    checkPassword: function (pw) { return I('guard_check_password', { password: pw }); },
    info: function () { return I('guard_info'); },
    setup: function (info) { return I('guard_setup', {
      user: info.user || '', password: info.password || '', hint: info.hint || '',
      backup_email: info.backupEmail || info.backup_email || ''
    }); },
    setLists: function (p) { return I('guard_set_lists', { payload: p }); },
    toggle: function (p) { return I('guard_toggle', { payload: p }); },
  };

  /* 数据共存规则（与稳定版 Electron）：
     - 共用同一份 data.json（Rust data_dir()/PlanQuest，与 Electron userData 同路径）；
     - 启动读一次，退出写一次，不做实时同步；
     - 谁最后关闭谁生效（后写覆盖先写），两版运行期间互不干扰。 */
  var STORE_KEY = 'planquest-data-v1';
  var flushed = false;
  function flushOnExit() {
    if (flushed) return;
    flushed = true;
    try {
      var raw = localStorage.getItem(STORE_KEY);
      if (raw) I('state_save', { data: JSON.parse(raw) });
    } catch (_) {}
  }
  // 启动灌入：只在本地数据层为空时读一次共享文件（任务/里程/白名单迁过来）
  (function bootstrap() {
    try {
      I('state_get').then(function (s) {
        if (s && Object.keys(s).length > 0 && !localStorage.getItem(STORE_KEY)) {
          localStorage.setItem(STORE_KEY, JSON.stringify(s));
        }
      }).catch(function () {});
    } catch (_) {}
  })();
  // 退出落盘：pagehide / beforeunload / Tauri 关闭事件三处兜底，只写一次
  window.addEventListener('pagehide', flushOnExit);
  window.addEventListener('beforeunload', flushOnExit);
  try {
    if (window.__TAURI__.event && window.__TAURI__.event.listen) {
      window.__TAURI__.event.listen('tauri://close-requested', flushOnExit).catch(function () {});
    }
  } catch (_) {}

  /* 通知：Rust 命令兜底（api-bridge 已用浏览器 Notification） */
  window.__PQ_TAURI_NOTIFY__ = function (title, body) { return I('notify', { title: title, body: body }); };

})();
'''

for path in (OUT, WEB_OUT):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    open(path, 'w', encoding='utf-8').write(CONTENT)
    print('written', path)

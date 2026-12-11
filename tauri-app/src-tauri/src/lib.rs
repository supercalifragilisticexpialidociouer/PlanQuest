//! PlanQuest Tauri 后端：把 Electron preload 的 IPC 全部映射为 Tauri commands。
//! 前端 api-bridge.js 通过 Tauri 适配分支调用这里，签名与 Electron 版一致。

mod platform;
mod store;

use once_cell::sync::Lazy;
use platform::GuardStatus;
use serde_json::{json, Value};
use std::sync::Mutex;
use tauri::{Emitter, Manager};

static STORE: Lazy<Mutex<store::DataStore>> = Lazy::new(|| {
    Mutex::new(store::DataStore::load().unwrap_or_default())
});

fn data_dir() -> std::path::PathBuf {
    dirs::data_dir().unwrap_or_else(|| std::path::PathBuf::from(".")).join("PlanQuest")
}

// ---------------- 基础状态 ----------------

#[tauri::command]
fn state_get() -> Value {
    let s = STORE.lock().unwrap();
    s.public_state()
}

#[tauri::command]
fn state_save(data: Value) -> Result<(), String> {
    let mut s = STORE.lock().unwrap();
    s.replace(data);
    s.flush()
}

// ---------------- 身份名片（SQLite 结构化存储） ----------------

#[tauri::command]
fn profile_get() -> Result<Value, String> {
    let s = STORE.lock().unwrap();
    s.profile_read()
}

#[tauri::command]
fn profile_save(profile: Value) -> Result<Value, String> {
    let mut s = STORE.lock().unwrap();
    let p = s.update_profile(&profile)?;
    Ok(json!({ "ok": true, "profile": p }))
}

// ---------------- 守护密码反暴力（3 错锁 5 分钟） ----------------

#[tauri::command]
fn guard_attempt_status() -> Value {
    let mut s = STORE.lock().unwrap();
    s.pw_attempt_status()
}

#[tauri::command]
fn guard_check_password(password: String) -> Value {
    let mut s = STORE.lock().unwrap();
    s.pw_verify(&password)
}

#[tauri::command]
fn guard_info() -> Value {
    let s = STORE.lock().unwrap();
    s.guard_info()
}

#[tauri::command]
fn guard_setup(user: String, password: String, hint: String, backup_email: String) -> Value {
    let mut s = STORE.lock().unwrap();
    let r = s.guard_setup(&user, &password, &hint, &backup_email);
    let _ = s.flush();
    r
}

#[tauri::command]
fn guard_set_lists(payload: Value) -> Value {
    let mut s = STORE.lock().unwrap();
    let pw = payload.get("password").and_then(|v| v.as_str()).unwrap_or("");
    let v = s.pw_verify(pw);
    if v.get("ok") != Some(&json!(true)) { return json!({ "ok": false, "needPassword": true, "locked": v.get("locked").cloned().unwrap_or(json!(false)), "remainMs": v.get("remainMs").cloned().unwrap_or(json!(0)), "attemptsLeft": v.get("attemptsLeft").cloned().unwrap_or(json!(0)) }); }
    s.set_lists(payload.get("lists").cloned().unwrap_or(json!({})));
    let _ = s.flush();
    json!({ "ok": true, "lists": s.guard_info() })
}

#[tauri::command]
fn guard_toggle(payload: Value) -> Value {
    let mut s = STORE.lock().unwrap();
    let pw = payload.get("password").and_then(|v| v.as_str()).unwrap_or("");
    let v = s.pw_verify(pw);
    if v.get("ok") != Some(&json!(true)) { return json!({ "ok": false, "needPassword": true, "locked": v.get("locked").cloned().unwrap_or(json!(false)), "remainMs": v.get("remainMs").cloned().unwrap_or(json!(0)), "attemptsLeft": v.get("attemptsLeft").cloned().unwrap_or(json!(0)) }); }
    let on = payload.get("enabled").and_then(|v| v.as_bool()).unwrap_or(false);
    s.set_force_mode(on);
    let _ = s.flush();
    json!({ "ok": true, "enabled": on, "elevating": false })
}

// ---------------- 计划 / 阶段任务 ----------------

#[tauri::command]
fn plan_save(payload: Value) -> Value {
    let mut s = STORE.lock().unwrap();
    let is_edit = payload.get("plan").and_then(|p| p.get("id")).and_then(|v| v.as_str()).map(|id| s.has_plan(id)).unwrap_or(false);
    if is_edit {
        let pw = payload.get("password").and_then(|v| v.as_str()).unwrap_or("");
        let v = s.pw_verify(pw);
        if v.get("ok") != Some(&json!(true)) { return json!({ "ok": false, "needPassword": true, "locked": v.get("locked").cloned().unwrap_or(json!(false)), "remainMs": v.get("remainMs").cloned().unwrap_or(json!(0)), "attemptsLeft": v.get("attemptsLeft").cloned().unwrap_or(json!(0)) }); }
    }
    s.save_plan(payload.get("plan").cloned().unwrap_or(json!({})));
    let _ = s.flush();
    json!({ "ok": true })
}

#[tauri::command]
fn stage_edit(payload: Value) -> Value {
    let mut s = STORE.lock().unwrap();
    let pw = payload.get("password").and_then(|v| v.as_str()).unwrap_or("");
    let v = s.pw_verify(pw);
    if v.get("ok") != Some(&json!(true)) { return json!({ "ok": false, "needPassword": true, "locked": v.get("locked").cloned().unwrap_or(json!(false)), "remainMs": v.get("remainMs").cloned().unwrap_or(json!(0)), "attemptsLeft": v.get("attemptsLeft").cloned().unwrap_or(json!(0)) }); }
    json!({ "ok": true })
}

// ---------------- 各系统原生端口 ----------------

#[tauri::command]
fn native_port_status() -> GuardStatus {
    platform::current().status()
}

#[tauri::command]
fn native_list_processes() -> Result<Vec<platform::ProcessInfo>, String> {
    platform::current().list_processes()
}

/// 主策略：按「应用名」整软查杀（名单里配的是应用名）。
#[tauri::command]
fn native_kill_software(name: String) -> Result<bool, String> {
    platform::current().kill_software(&name)
}

/// 兜底：按 PID 结束整棵进程树。
#[tauri::command]
fn native_kill_process(pid: u32) -> Result<bool, String> {
    platform::current().kill_process(pid)
}

#[tauri::command]
fn native_set_autostart(enabled: bool) -> Result<bool, String> {
    platform::current().set_autostart(enabled)
}

#[tauri::command]
fn native_set_process_guard(enabled: bool) -> Result<bool, String> {
    platform::current().set_process_guard(enabled)
}

#[tauri::command]
fn native_set_dir_protection(dir: String, enabled: bool) -> Result<bool, String> {
    platform::current().set_dir_protection(&dir, enabled)
}

// ---------------- 通知（前端 system notification） ----------------

#[tauri::command]
fn notify(title: String, body: String) {
    // 用 tauri-plugin-notification 的 JS API 更灵活；这里保留 command 兜底
    let _ = (title, body);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec!["--autostart"]),
        ))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .invoke_handler(tauri::generate_handler![
            state_get, state_save, profile_get, profile_save,
            guard_attempt_status, guard_check_password, guard_info, guard_setup,
            guard_set_lists, guard_toggle,
            plan_save, stage_edit,
            native_port_status, native_list_processes, native_kill_software, native_kill_process,
            native_set_autostart, native_set_process_guard, native_set_dir_protection,
            notify,
        ])
        .setup(|app| {
            // 命令行参数：--autostart / --watchdog 由各平台原生端口注入
            let args: Vec<String> = std::env::args().collect();
            if args.iter().any(|a| a == "--watchdog") {
                // 守护进程模式：只巡检不显示窗口
                if let Some(w) = app.get_webview_window("main") { let _ = w.hide(); }
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("PlanQuest Tauri 启动失败");
}

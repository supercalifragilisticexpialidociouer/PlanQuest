//! 数据持久化 + 守护密码状态机。
//! 数据与 Electron/web 版同结构（data.json），密码哈希与 pq-core 双 FNV 算法一致，
//! 保证同一份用户数据在三端（Electron/网页/Tauri）之间可互通。

use serde_json::{json, Value};
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

const PW_LIMIT: u32 = 3;
const PW_LOCK_MS: u64 = 5 * 60 * 1000;

#[derive(Clone)]
pub struct DataStore {
    data: Value,
    pw_failed: u32,
    pw_lock_until: u64,
    path: PathBuf,
}

impl Default for DataStore {
    fn default() -> Self {
        Self {
            data: json!({
                "plans": [], "logs": {}, "stageTasks": [],
                "guardian": { "enabled": false, "whitelist": [], "graylist": [], "blacklist": [] },
                "settings": {}
            }),
            pw_failed: 0,
            pw_lock_until: 0,
            path: super::data_dir().join("data.json"),
        }
    }
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as u64
}

impl DataStore {
    pub fn load() -> Result<Self, String> {
        let path = super::data_dir().join("data.json");
        let mut s = Self::default();
        s.path = path.clone();
        if path.exists() {
            let txt = std::fs::read_to_string(&path).map_err(|e| e.to_string())?;
            s.data = serde_json::from_str(&txt).unwrap_or(s.data);
        }
        // 尝试状态机文件（落盘，进程重启不清零）
        let attempt_path = super::data_dir().join("guard-attempt.json");
        if attempt_path.exists() {
            if let Ok(txt) = std::fs::read_to_string(&attempt_path) {
                if let Ok(v) = serde_json::from_str::<Value>(&txt) {
                    s.pw_failed = v.get("failed").and_then(|x| x.as_u64()).unwrap_or(0) as u32;
                    s.pw_lock_until = v.get("until").and_then(|x| x.as_u64()).unwrap_or(0);
                }
            }
        }
        Ok(s)
    }

    pub fn flush(&self) -> Result<(), String> {
        if let Some(p) = self.path.parent() { std::fs::create_dir_all(p).map_err(|e| e.to_string())?; }
        std::fs::write(&self.path, serde_json::to_string_pretty(&self.data).map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string())?;
        self.flush_attempts()
    }

    fn flush_attempts(&self) -> Result<(), String> {
        let path = super::data_dir().join("guard-attempt.json");
        if let Some(p) = path.parent() { std::fs::create_dir_all(p).map_err(|e| e.to_string())?; }
        std::fs::write(path, json!({ "failed": self.pw_failed, "until": self.pw_lock_until }).to_string())
            .map_err(|e| e.to_string())
    }

    fn hash(salt: &str, pw: &str) -> String {
        let s = format!("{}\u{0001}{}", salt, pw);
        let mut h1: u64 = 0x811c9dc5;
        let mut h2: u64 = 0xc9dc5118;
        for (i, c) in s.chars().enumerate() {
            let cv = c as u64;
            h1 = (h1 ^ cv).wrapping_mul(0x01000193) & 0xffffffff;
            h2 = (h2.wrapping_add((cv + i as u64).wrapping_mul(0x85ebca6b))) & 0xffffffff;
            h2 ^= h2 >> 13;
        }
        format!("{:08x}{:08x}", h1, h2)
    }

    fn guard(&self) -> &Value { self.data.get("guardian").unwrap_or(&json!({})) }
    fn guard_mut(&mut self) -> &mut Value {
        if !self.data.get("guardian").is_some() { self.data["guardian"] = json!({}); }
        self.data.get_mut("guardian").unwrap()
    }

    fn has_password(&self) -> bool {
        let g = self.guard();
        !g.get("hash").and_then(|v| v.as_str()).unwrap_or("").is_empty()
            && !g.get("salt").and_then(|v| v.as_str()).unwrap_or("").is_empty()
    }

    pub fn public_state(&self) -> Value { self.data.clone() }

    pub fn replace(&mut self, data: Value) { self.data = data; }

    // ---------------- 密码状态机 ----------------

    fn normalize_attempts(&mut self) {
        let now = now_ms();
        if self.pw_lock_until > now { return; }
        if self.pw_lock_until > 0 && self.pw_lock_until <= now {
            self.pw_failed = 0;
            self.pw_lock_until = 0;
            let _ = self.flush_attempts();
        }
    }

    pub fn pw_attempt_status(&mut self) -> Value {
        self.normalize_attempts();
        let now = now_ms();
        if self.pw_lock_until > now {
            return json!({ "locked": true, "remainMs": self.pw_lock_until - now, "attemptsLeft": 0 });
        }
        json!({ "locked": false, "remainMs": 0, "attemptsLeft": PW_LIMIT.saturating_sub(self.pw_failed) })
    }

    pub fn pw_verify(&mut self, password: &str) -> Value {
        self.normalize_attempts();
        let now = now_ms();
        if self.pw_lock_until > now {
            return json!({ "ok": false, "locked": true, "remainMs": self.pw_lock_until - now, "attemptsLeft": 0 });
        }
        if !self.has_password() { return json!({ "ok": true }); }
        let g = self.guard();
        let salt = g.get("salt").and_then(|v| v.as_str()).unwrap_or("");
        let hash = g.get("hash").and_then(|v| v.as_str()).unwrap_or("");
        if Self::hash(salt, password) == hash {
            self.pw_failed = 0;
            self.pw_lock_until = 0;
            let _ = self.flush_attempts();
            return json!({ "ok": true });
        }
        if password.is_empty() {
            return json!({ "ok": false, "locked": false, "attemptsLeft": PW_LIMIT.saturating_sub(self.pw_failed) });
        }
        self.pw_failed += 1;
        if self.pw_failed >= PW_LIMIT {
            self.pw_lock_until = now + PW_LOCK_MS;
            self.pw_failed = PW_LIMIT;
            let _ = self.flush_attempts();
            return json!({ "ok": false, "locked": true, "remainMs": PW_LOCK_MS, "attemptsLeft": 0 });
        }
        let _ = self.flush_attempts();
        json!({ "ok": false, "locked": false, "attemptsLeft": PW_LIMIT - self.pw_failed })
    }

    pub fn guard_setup(&mut self, user: &str, password: &str, hint: &str, backup_email: &str) -> Value {
        if self.has_password() { return json!({ "ok": false, "message": "密码已设置" }); }
        if password.len() < 4 { return json!({ "ok": false, "message": "密码至少 4 位" }); }
        if hint.trim().is_empty() || backup_email.trim().is_empty() {
            return json!({ "ok": false, "message": "提示与备用邮箱必填（找回密码的救援通道）" });
        }
        let g = self.guard_mut();
        g["user"] = json!(user);
        g["salt"] = json!("pq-tauri-salt");
        g["hash"] = json!(Self::hash("pq-tauri-salt", password));
        g["hint"] = json!(hint);
        g["backupEmail"] = json!(backup_email);
        // 一次性恢复码（找回三重保险地基）
        let code = format!("PQ-{}-{}", now_ms() % 100000, (now_ms() / 7) % 100000);
        g["recoveryCodeHash"] = json!(Self::hash("recovery", &code));
        json!({ "ok": true, "recoveryCode": code, "line": "记好了。这张恢复码只显示这一次。" })
    }

    pub fn guard_info(&self) -> Value {
        let g = self.guard();
        json!({
            "hasPassword": self.has_password(),
            "enabled": g.get("enabled").and_then(|v| v.as_bool()).unwrap_or(false),
            "whitelist": g.get("whitelist").cloned().unwrap_or(json!([])),
            "graylist": g.get("graylist").cloned().unwrap_or(json!([])),
            "blacklist": g.get("blacklist").cloned().unwrap_or(json!([])),
            "isAdmin": true,
        })
    }

    pub fn set_lists(&mut self, lists: Value) {
        let g = self.guard_mut();
        for k in ["whitelist", "graylist", "blacklist"] {
            g[k] = lists.get(k).cloned().unwrap_or(json!([]));
        }
    }

    pub fn set_force_mode(&mut self, on: bool) { self.guard_mut()["enabled"] = json!(on); }

    pub fn has_plan(&self, id: &str) -> bool {
        self.data.get("plans").and_then(|v| v.as_array())
            .map(|a| a.iter().any(|p| p.get("id").and_then(|x| x.as_str()) == Some(id)))
            .unwrap_or(false)
    }

    pub fn save_plan(&mut self, plan: Value) {
        let plans = self.data["plans"].as_array_mut().unwrap();
        let id = plan.get("id").and_then(|v| v.as_str()).unwrap_or("");
        if let Some(idx) = plans.iter().position(|p| p.get("id").and_then(|x| x.as_str()) == Some(id)) {
            plans[idx] = plan;
        } else {
            plans.push(plan);
        }
    }
}

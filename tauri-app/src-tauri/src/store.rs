//! 数据持久化 + 守护密码状态机。
//! 数据与 Electron/web 版同结构（data.json），密码哈希与 pq-core 双 FNV 算法一致，
//! 保证同一份用户数据在三端（Electron/网页/Tauri）之间可互通。

use rusqlite::{params, Connection};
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

/// 纯字符串校验 YYYY-MM-DD，避免为正则再引依赖
fn regex_free_date(s: &str) -> bool {
    let b = s.as_bytes();
    if b.len() != 10 || b[4] != b'-' || b[7] != b'-' { return false; }
    if !b.iter().enumerate().all(|(i, c)| i == 4 || i == 7 || c.is_ascii_digit()) { return false; }
    let m: u32 = s[5..7].parse().unwrap_or(0);
    let d: u32 = s[8..10].parse().unwrap_or(0);
    m >= 1 && m <= 12 && d >= 1 && d <= 31
}

impl DataStore {
    pub fn load() -> Result<Self, String> {
        let path = super::data_dir().join("data.json");
        let mut s = Self::default();
        s.path = path.clone();
        // 身份名片表：建表失败不影响主流程（磁盘满/只读目录时 data.json 仍可用）
        let _ = s.ensure_profile_table();
        // 老用户升级：data.json 里已有 profile 字段则回填一次到 SQLite
        if path.exists() {
            let txt = std::fs::read_to_string(&path).map_err(|e| e.to_string())?;
            s.data = serde_json::from_str(&txt).unwrap_or(s.data);
        }
        // 回填：SQLite 里还没有名片行、但 data.json 已有身份字段时写一条
        if let Some(prof) = s.data.get("profile").cloned() {
            let has_any = prof.get("name").and_then(|v| v.as_str()).unwrap_or("") != ""
                || prof.get("gender").and_then(|v| v.as_str()).unwrap_or("") != ""
                || prof.get("birthday").and_then(|v| v.as_str()).unwrap_or("") != "";
            if has_any && s.profile_read().map(|v| v.is_null()).unwrap_or(true) {
                let _ = s.profile_save(&prof);
            }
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
        // 名片落 SQLite：把 data.profile 同步进结构化表（失败不影响 data.json）
        if let Some(prof) = self.data.get("profile").cloned() {
            let _ = self.profile_save(&prof);
        }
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

    // ---------------- 身份名片：结构化 SQLite 持久化 ----------------
    // 表与 web/renderer 的 profile 字段一一对应；只存本地，不联网。
    // 首次弹名片保存、设置里改名片都会经 flush() 到这里；前端也可用 profile_get 读取渲染。

    fn profile_db_path() -> PathBuf { super::data_dir().join("profile.sqlite3") }

    fn ensure_profile_table(&self) -> Result<(), String> {
        if let Some(p) = Self::profile_db_path().parent() { std::fs::create_dir_all(p).map_err(|e| e.to_string())?; }
        let conn = Connection::open(Self::profile_db_path()).map_err(|e| e.to_string())?;
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS profile (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                nickname TEXT NOT NULL DEFAULT '',
                gender   TEXT NOT NULL DEFAULT '保密',
                birthday TEXT NOT NULL DEFAULT '',
                province TEXT NOT NULL DEFAULT '',
                city     TEXT NOT NULL DEFAULT '',
                avatar   TEXT NOT NULL DEFAULT '',
                updated_at INTEGER NOT NULL DEFAULT 0
            );"
        ).map_err(|e| e.to_string())?;
        Ok(())
    }

    fn s(v: &Value, k: &str) -> String { v.get(k).and_then(|x| x.as_str()).unwrap_or("").to_string() }

    /// upsert 一行（固定 id=1，单人本地资料）
    pub fn profile_save(&self, prof: &Value) -> Result<(), String> {
        self.ensure_profile_table()?;
        let conn = Connection::open(Self::profile_db_path()).map_err(|e| e.to_string())?;
        let nick = Self::s(prof, "name");
        let gender = Self::s(prof, "gender");
        if gender.is_empty() { return Ok(()); }
        let gender = if ["保密", "男", "女"].contains(&gender.as_str()) { gender } else { "保密".to_string() };
        let birthday = Self::s(prof, "birthday");
        let birthday = if regex_free_date(&birthday) { birthday } else { String::new() };
        let province = Self::s(prof, "province").chars().take(20).collect::<String>();
        let city = Self::s(prof, "city").chars().take(20).collect::<String>();
        let avatar = Self::s(prof, "avatar").chars().take(12).collect::<String>();
        conn.execute(
            "INSERT INTO profile (id, nickname, gender, birthday, province, city, avatar, updated_at)
             VALUES (1, ?1, ?2, ?3, ?4, ?5, ?6, ?7)
             ON CONFLICT(id) DO UPDATE SET
               nickname=excluded.nickname, gender=excluded.gender, birthday=excluded.birthday,
               province=excluded.province, city=excluded.city, avatar=excluded.avatar,
               updated_at=excluded.updated_at",
            params![nick, gender, birthday, province, city, avatar, now_ms() as i64],
        ).map_err(|e| e.to_string())?;
        Ok(())
    }

    /// 更新内存中的 profile 字段并落 SQLite + data.json（命令层调用，避免暴露私有 data）
    pub fn update_profile(&mut self, patch: &Value) -> Result<Value, String> {
        if !self.data.is_object() { self.data = json!({}); }
        if !self.data.get("profile").is_some() { self.data["profile"] = json!({}); }
        for k in ["name", "avatar", "gender", "birthday", "province", "city"] {
            if let Some(v) = patch.get(k) {
                self.data["profile"][k] = v.clone();
            }
        }
        self.profile_save(&self.data["profile"].clone())?;
        let _ = self.flush();
        self.profile_read()
    }

    /// 读取名片；无行返回 null
    pub fn profile_read(&self) -> Result<Value, String> {
        self.ensure_profile_table()?;
        let conn = Connection::open(Self::profile_db_path()).map_err(|e| e.to_string())?;
        let mut stmt = conn.prepare(
            "SELECT nickname, gender, birthday, province, city, avatar, updated_at FROM profile WHERE id = 1"
        ).map_err(|e| e.to_string())?;
        let rows: Vec<Value> = stmt.query_map([], |row| {
            Ok(json!({
                "nickname": row.get::<_, String>(0)?,
                "gender": row.get::<_, String>(1)?,
                "birthday": row.get::<_, String>(2)?,
                "province": row.get::<_, String>(3)?,
                "city": row.get::<_, String>(4)?,
                "avatar": row.get::<_, String>(5)?,
                "updatedAt": row.get::<_, i64>(6)?,
            }))
        }).map_err(|e| e.to_string())?.filter_map(|r| r.ok()).collect();
        Ok(rows.into_iter().next().unwrap_or(Value::Null))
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

    fn guard(&self) -> &Value {
        // E0515: &json!({}) 是临时值，不能作为返回引用。用静态空对象提供 'static 引用。
        static EMPTY_GUARD: std::sync::OnceLock<Value> = std::sync::OnceLock::new();
        self.data.get("guardian").unwrap_or_else(|| EMPTY_GUARD.get_or_init(|| json!({})))
    }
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

//! macOS 原生端口：
//! - 自启动：launchd LaunchAgent plist (~/Library/LaunchAgents)
//! - 进程守护：launchd KeepAlive=true（launchd 自动拉起）
//! - 目录保护：chflags uchg（用户不可变标志）
//! - 名单拦截：ps 扫描 + kill

use super::{GuardStatus, NativePort, ProcessInfo};
use std::process::Command;

pub struct MacPort;

impl MacPort {
    pub fn new() -> Self { MacPort }

    fn run(&self, cmd: &str, args: &[&str]) -> Result<String, String> {
        let out = Command::new(cmd).args(args).output().map_err(|e| e.to_string())?;
        if out.status.success() {
            Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
        } else {
            Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
        }
    }

    fn agent_path(&self) -> String {
        let home = std::env::var("HOME").unwrap_or_else(|_| "/tmp".into());
        format!("{}/Library/LaunchAgents/com.planquest.guard.plist", home)
    }
}

impl NativePort for MacPort {
    fn platform(&self) -> &'static str { "macos" }

    fn list_processes(&self) -> Result<Vec<ProcessInfo>, String> {
        // ps 列出所有进程；窗口标题在 macOS 需要 AppleScript，这里只取进程名
        let out = self.run("ps", &["-Ao", "pid=,comm="])?;
        let list = out.lines().filter_map(|line| {
            let mut it = line.trim().split_whitespace();
            let pid = it.next()?.parse::<u32>().ok()?;
            let path = it.next()?;
            let name = std::path::Path::new(path).file_name()?.to_string_lossy().to_string();
            Some(ProcessInfo { pid, name, window_title: None })
        }).collect();
        Ok(list)
    }

    fn kill_software(&self, name: &str) -> Result<bool, String> {
        // 主策略：按「应用名」整软查杀 —— pkill -f 匹配路径/命令行，杀掉该软件全部实例
        let _ = self.run("pkill", &["-9", "-f", name]);
        Ok(true)
    }

    fn kill_process(&self, pid: u32) -> Result<bool, String> {
        // 兜底：先按进程组整树杀（负 PID = PGID），失败再退化为单 PID
        let s = pid.to_string();
        if self.run("kill", &["-9", &format!("-{}", s)]).is_err() {
            self.run("kill", &["-9", &s])?;
        }
        Ok(true)
    }

    fn set_autostart(&self, enabled: bool) -> Result<bool, String> {
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        let exe = exe.to_string_lossy().to_string();
        let path = self.agent_path();
        if enabled {
            let plist = format!(r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>com.planquest.guard</string>
  <key>ProgramArguments</key><array><string>{}</string><string>--autostart</string></array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
</dict></plist>"#, exe);
            std::fs::create_dir_all(std::path::Path::new(&path).parent().unwrap()).map_err(|e| e.to_string())?;
            std::fs::write(&path, plist).map_err(|e| e.to_string())?;
            self.run("launchctl", &["load", &path])?;
        } else {
            let _ = self.run("launchctl", &["unload", &path]);
            let _ = std::fs::remove_file(&path);
        }
        Ok(true)
    }

    fn autostart_enabled(&self) -> bool {
        std::path::Path::new(&self.agent_path()).exists()
    }

    fn set_process_guard(&self, enabled: bool) -> Result<bool, String> {
        // KeepAlive=true 让 launchd 在被杀后自动拉起；通过 plist 里的 KeepAlive 字段实现
        let path = self.agent_path();
        if std::path::Path::new(&path).exists() {
            let s = std::fs::read_to_string(&path).unwrap_or_default();
            let s = if enabled {
                s.replace("<key>KeepAlive</key><false/>", "<key>KeepAlive</key><true/>")
            } else {
                s.replace("<key>KeepAlive</key><true/>", "<key>KeepAlive</key><false/>")
            };
            std::fs::write(&path, s).map_err(|e| e.to_string())?;
            let _ = self.run("launchctl", &["unload", &path]);
            let _ = self.run("launchctl", &["load", &path]);
        }
        Ok(true)
    }

    fn set_dir_protection(&self, dir: &str, enabled: bool) -> Result<bool, String> {
        if enabled {
            self.run("chflags", &["uchg", dir])?;
        } else {
            self.run("chflags", &["nouchg", dir])?;
        }
        Ok(true)
    }

    fn status(&self) -> GuardStatus {
        GuardStatus {
            platform: "macos".into(),
            available: true,
            autostart: self.autostart_enabled(),
            protected: self.run("launchctl", &["list", "com.planquest.guard"]).is_ok(),
            detail: "launchd KeepAlive 守护 + chflags 目录保护".into(),
        }
    }
}

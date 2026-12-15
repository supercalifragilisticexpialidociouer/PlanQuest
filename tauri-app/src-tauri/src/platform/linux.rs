//! Linux 原生端口：
//! - 自启动：systemd user unit (~/.config/systemd/user/planquest.service)
//! - 进程守护：systemd Restart=always
//! - 目录保护：chattr +i（不可变标志，需 CAP_LINUX_IMMUTABLE，失败时降级提示）
//! - 名单拦截：/proc 扫描 + kill

use super::{GuardStatus, NativePort, ProcessInfo};
use std::process::Command;

pub struct LinuxPort;

impl LinuxPort {
    pub fn new() -> Self { LinuxPort }

    fn run(&self, cmd: &str, args: &[&str]) -> Result<String, String> {
        let out = Command::new(cmd).args(args).output().map_err(|e| e.to_string())?;
        if out.status.success() {
            Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
        } else {
            Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
        }
    }

    fn unit_path(&self) -> String {
        let home = std::env::var("HOME").unwrap_or_else(|_| "/tmp".into());
        format!("{}/.config/systemd/user/planquest.service", home)
    }

    fn systemd(&self, args: &[&str]) -> Result<String, String> {
        self.run("systemctl", &{
            let mut v = vec!["--user"];
            v.extend_from_slice(args);
            v
        })
    }
}

impl NativePort for LinuxPort {
    fn platform(&self) -> &'static str { "linux" }

    fn list_processes(&self) -> Result<Vec<ProcessInfo>, String> {
        let mut out = Vec::new();
        let entries = std::fs::read_dir("/proc").map_err(|e| e.to_string())?;
        for e in entries.flatten() {
            let name = e.file_name().to_string_lossy().to_string();
            let pid = match name.parse::<u32>() { Ok(p) => p, Err(_) => continue };
            let cmdline = std::fs::read_to_string(e.path().join("cmdline")).unwrap_or_default();
            let proc_name = cmdline.split('\0').next().unwrap_or("")
                .rsplit('/').next().unwrap_or("").to_string();
            if proc_name.is_empty() { continue; }
            out.push(ProcessInfo { pid, name: proc_name, window_title: None });
        }
        Ok(out)
    }

    fn kill_software(&self, name: &str) -> Result<bool, String> {
        // 主策略：按「应用名」整软查杀 —— pkill -f 匹配命令行，杀掉该软件全部实例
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
        let path = self.unit_path();
        if enabled {
            let unit = format!(r#"[Unit]
Description=PlanQuest Guard
After=graphical-session.target

[Service]
ExecStart={} --autostart
Restart=always
RestartSec=5

[Install]
WantedBy=default.target
"#, exe);
            std::fs::create_dir_all(std::path::Path::new(&path).parent().unwrap()).map_err(|e| e.to_string())?;
            std::fs::write(&path, unit).map_err(|e| e.to_string())?;
            self.systemd(&["daemon-reload"])?;
            self.systemd(&["enable", "--now", "planquest.service"])?;
        } else {
            let _ = self.systemd(&["disable", "--now", "planquest.service"]);
            let _ = std::fs::remove_file(&path);
            let _ = self.systemd(&["daemon-reload"]);
        }
        Ok(true)
    }

    fn autostart_enabled(&self) -> bool {
        self.systemd(&["is-enabled", "planquest.service"])
            .map(|s| s.contains("enabled")).unwrap_or(false)
    }

    fn set_process_guard(&self, enabled: bool) -> Result<bool, String> {
        // Restart=always 由 unit 保证；这里重启服务使配置生效
        let path = self.unit_path();
        if std::path::Path::new(&path).exists() {
            let s = std::fs::read_to_string(&path).unwrap_or_default();
            let s = if enabled {
                s.replace("Restart=no", "Restart=always").replace("Restart=on-failure", "Restart=always")
            } else {
                s.replace("Restart=always", "Restart=no")
            };
            std::fs::write(&path, s).map_err(|e| e.to_string())?;
            let _ = self.systemd(&["daemon-reload"]);
            let _ = self.systemd(&["restart", "planquest.service"]);
        }
        Ok(true)
    }

    fn set_dir_protection(&self, dir: &str, enabled: bool) -> Result<bool, String> {
        // chattr +i 需要权限，失败时返回 Err 让 UI 降级提示
        if enabled {
            self.run("chattr", &["+i", dir])?;
        } else {
            self.run("chattr", &["-i", dir])?;
        }
        Ok(true)
    }

    fn status(&self) -> GuardStatus {
        GuardStatus {
            platform: "linux".into(),
            available: true,
            autostart: self.autostart_enabled(),
            protected: self.systemd(&["is-active", "planquest.service"])
                .map(|s| s.trim() == "active").unwrap_or(false),
            detail: "systemd Restart=always 守护 + chattr 目录保护".into(),
        }
    }
}

//! Windows 原生端口：对齐原 Electron 版的系统级守护能力。
//! - 开机自启：HKCU\...\Run 注册表
//! - 进程守护：计划任务每分钟巡检 + 受保护进程标记
//! - 目录保护：icacls 拒绝写/删除权限
//! - 名单拦截：tasklist 扫描 + taskkill /F /T

use super::{GuardStatus, NativePort, ProcessInfo};
use std::process::Command;

pub struct WindowsPort;

impl WindowsPort {
    pub fn new() -> Self { WindowsPort }

    fn run_powershell(&self, script: &str) -> Result<String, String> {
        let out = Command::new("powershell.exe")
            .args(["-NoProfile", "-NonInteractive", "-Command", script])
            .output()
            .map_err(|e| e.to_string())?;
        if out.status.success() {
            Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
        } else {
            Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
        }
    }

    fn run_cmd(&self, cmd: &str, args: &[&str]) -> Result<String, String> {
        let out = Command::new(cmd).args(args).output().map_err(|e| e.to_string())?;
        Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
    }
}

impl NativePort for WindowsPort {
    fn platform(&self) -> &'static str { "windows" }

    fn list_processes(&self) -> Result<Vec<ProcessInfo>, String> {
        // PowerShell：列出有窗口的进程（名称 + PID + 窗口标题）
        let ps = r#"
Get-Process | Where-Object { $_.MainWindowTitle } | ForEach-Object {
  "$($_.ProcessName)|$($_.Id)|$($_.MainWindowTitle)"
}"#;
        let out = self.run_powershell(ps)?;
        let list = out.lines().filter_map(|line| {
            let parts: Vec<&str> = line.splitn(3, '|').collect();
            if parts.len() < 2 { return None; }
            let pid = parts[1].parse::<u32>().ok()?;
            let title = if parts.len() >= 3 { Some(parts[2].to_string()) } else { None };
            Some(ProcessInfo { pid, name: parts[0].to_string(), window_title: title })
        }).collect();
        Ok(list)
    }

    fn kill_software(&self, name: &str) -> Result<bool, String> {
        // 主策略：按「应用名」整软查杀。名单里配的是应用名，
        // /IM 一次结束该软件全部实例，/T 连同子进程整树结束。
        let img = if name.to_ascii_lowercase().ends_with(".exe") {
            name.to_string()
        } else {
            format!("{}.exe", name)
        };
        self.run_cmd("taskkill", &["/F", "/T", "/IM", &img])?;
        Ok(true)
    }

    fn kill_process(&self, pid: u32) -> Result<bool, String> {
        // 兜底：按 PID 结束，仍带 /T 结束整棵进程树
        self.run_cmd("taskkill", &["/F", "/T", "/PID", &pid.to_string()])?;
        Ok(true)
    }

    fn set_autostart(&self, enabled: bool) -> Result<bool, String> {
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        let exe = exe.to_string_lossy().replace('\\', "\\\\").replace('"', "\\\"");
        let key = r"HKCU:\Software\Microsoft\Windows\CurrentVersion\Run";
        if enabled {
            let script = format!(
                "New-ItemProperty -Path '{}' -Name 'PlanQuest' -Value '\"{}\" --autostart' -PropertyType String -Force | Out-Null",
                key, exe
            );
            self.run_powershell(&script)?;
        } else {
            let script = format!("Remove-ItemProperty -Path '{}' -Name 'PlanQuest' -ErrorAction SilentlyContinue", key);
            self.run_powershell(&script)?;
        }
        Ok(true)
    }

    fn autostart_enabled(&self) -> bool {
        let key = r"HKCU:\Software\Microsoft\Windows\CurrentVersion\Run";
        let script = format!("(Get-ItemProperty -Path '{}' -Name 'PlanQuest' -ErrorAction SilentlyContinue).PlanQuest", key);
        self.run_powershell(&script).map(|v| !v.is_empty()).unwrap_or(false)
    }

    fn set_process_guard(&self, enabled: bool) -> Result<bool, String> {
        // 计划任务：每分钟巡检主进程存活，被杀则重新拉起（对齐 Electron 版 PlanQuestWatchSvc）
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        let exe = exe.to_string_lossy().replace('\'', "''");
        let task = "PlanQuestWatchSvc";
        if enabled {
            let script = format!(
                "$a = New-ScheduledTaskAction -Execute '{exe}' -Argument '--watchdog';\n\
                 $t = New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes 1);\n\
                 Register-ScheduledTask -TaskName '{task}' -Action $a -Trigger $t -Force | Out-Null",
                exe = exe, task = task
            );
            self.run_powershell(&script)?;
        } else {
            let script = format!("Unregister-ScheduledTask -TaskName '{}' -Confirm:$false -ErrorAction SilentlyContinue", task);
            self.run_powershell(&script)?;
        }
        Ok(true)
    }

    fn set_dir_protection(&self, dir: &str, enabled: bool) -> Result<bool, String> {
        // icacls：拒绝当前用户写入/删除（撤销时恢复完全控制）
        let dir = dir.replace('"', "");
        if enabled {
            self.run_cmd("icacls", &[&dir, "/deny", "*S-1-1-0:(OI)(CI)(WD,AD,DE)"])?;
        } else {
            self.run_cmd("icacls", &[&dir, "/remove:d", "*S-1-1-0"])?;
        }
        Ok(true)
    }

    fn status(&self) -> GuardStatus {
        GuardStatus {
            platform: "windows".into(),
            available: true,
            autostart: self.autostart_enabled(),
            protected: self.run_powershell("(Get-ScheduledTask -TaskName 'PlanQuestWatchSvc' -ErrorAction SilentlyContinue).State")
                .map(|s| s.contains("Running")).unwrap_or(false),
            detail: "注册表自启 + 计划任务守护 + icacls 目录保护".into(),
        }
    }
}

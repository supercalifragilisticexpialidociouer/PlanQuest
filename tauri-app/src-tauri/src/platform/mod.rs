//! 各系统原生端口守护抽象。
//!
//! 三平台都实现同一组能力（进程守护 / 自启动 / 名单锁定 / 目录保护），
//! 但用各自系统的原生机制：
//!   - Windows: 注册表 + 计划任务 + taskkill 拦截 + Job Object
//!   - macOS:   launchd (LaunchAgent plist) + 进程信号 + 文件 ACL
//!   - Linux:   systemd user unit + /proc 扫描 + inotify
//!
//! UI 与业务层只认 NativePort 接口，不关心底层差异。

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProcessInfo {
    pub pid: u32,
    pub name: String,
    pub window_title: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GuardStatus {
    pub platform: String,
    pub available: bool,
    pub autostart: bool,
    pub protected: bool,
    pub detail: String,
}

/// 平台原生端口的统一能力接口
pub trait NativePort: Send + Sync {
    /// 平台标识：windows / macos / linux
    fn platform(&self) -> &'static str;

    /// 列举当前有窗口的进程（名单守护用）
    fn list_processes(&self) -> Result<Vec<ProcessInfo>, String>;

    /// 主策略：按「应用名」整软查杀（该软件全部实例 + 子进程树）。
    /// 名单里配的是应用名，命中后优先走这条。
    fn kill_software(&self, name: &str) -> Result<bool, String>;

    /// 兜底：按 PID 结束整棵进程树（应用名查杀失败时用）
    fn kill_process(&self, pid: u32) -> Result<bool, String>;

    /// 设置开机自启动
    fn set_autostart(&self, enabled: bool) -> Result<bool, String>;

    /// 查询开机自启动状态
    fn autostart_enabled(&self) -> bool;

    /// 进程保护：堡垒模式下防止被轻易结束
    /// Windows=受保护进程/Job Object, macOS=launchd KeepAlive, Linux=systemd Restart=always
    fn set_process_guard(&self, enabled: bool) -> Result<bool, String>;

    /// 目录保护：锁定安装目录防改名/删除
    /// Windows=ACL, macOS=chflags uchg, Linux=chattr +i
    fn set_dir_protection(&self, dir: &str, enabled: bool) -> Result<bool, String>;

    /// 综合状态（给 UI 显示）
    fn status(&self) -> GuardStatus;
}

#[cfg(target_os = "windows")]
pub mod windows;
#[cfg(target_os = "macos")]
pub mod macos;
#[cfg(target_os = "linux")]
pub mod linux;

/// 获取当前平台的原生端口实例
pub fn current() -> Box<dyn NativePort> {
    #[cfg(target_os = "windows")]
    {
        return Box::new(windows::WindowsPort::new());
    }
    #[cfg(target_os = "macos")]
    {
        return Box::new(macos::MacPort::new());
    }
    #[cfg(target_os = "linux")]
    {
        return Box::new(linux::LinuxPort::new());
    }
    #[allow(unreachable_code)]
    Box::new(NullPort)
}

/// 兜底实现（未支持的平台）：所有能力返回不可用
struct NullPort;
impl NativePort for NullPort {
    fn platform(&self) -> &'static str { "unknown" }
    fn list_processes(&self) -> Result<Vec<ProcessInfo>, String> { Ok(vec![]) }
    fn kill_software(&self, _name: &str) -> Result<bool, String> { Err("不支持的平台".into()) }
    fn kill_process(&self, _pid: u32) -> Result<bool, String> { Err("不支持的平台".into()) }
    fn set_autostart(&self, _enabled: bool) -> Result<bool, String> { Ok(false) }
    fn autostart_enabled(&self) -> bool { false }
    fn set_process_guard(&self, _enabled: bool) -> Result<bool, String> { Ok(false) }
    fn set_dir_protection(&self, _dir: &str, _enabled: bool) -> Result<bool, String> { Ok(false) }
    fn status(&self) -> GuardStatus {
        GuardStatus { platform: "unknown".into(), available: false, autostart: false, protected: false, detail: "不支持的平台".into() }
    }
}

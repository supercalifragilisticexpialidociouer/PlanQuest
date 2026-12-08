# PlanQuest Tauri 版（三端原生）

用 Tauri 2（Rust）彻底替换 Electron，前端复用 `web/`，一套代码构建 Windows / macOS / Linux 三端。

## 目录结构

```
tauri-app/
├─ frontend/              # 前端（由 tools/sync-frontend.js 从 web/ 同步）
│  └─ tauri-adapter.js    # Tauri invoke → Electron 风格 window.api 的适配层
└─ src-tauri/
   ├─ Cargo.toml           # Rust 依赖（含三平台原生库）
   ├─ tauri.conf.json      # 三端打包配置（NSIS/WiX + dmg + AppImage/deb）
   └─ src/
      ├─ lib.rs            # Tauri commands（对齐 Electron preload 全部 IPC）
      ├─ store.rs          # 数据持久化 + 守护密码状态机（3错锁5分钟）
      └─ platform/
         ├─ mod.rs         # NativePort 统一接口
         ├─ windows.rs     # 注册表自启 + 计划任务守护 + icacls 目录保护
         ├─ macos.rs       # launchd KeepAlive + chflags 目录保护
         └─ linux.rs       # systemd Restart=always + chattr 目录保护
```

## 各系统原生端口

| 能力 | Windows | macOS | Linux |
|------|---------|-------|-------|
| 开机自启 | HKCU Run 注册表 | LaunchAgent plist | systemd user unit |
| 进程守护 | 计划任务每分钟巡检 | launchd KeepAlive | systemd Restart=always |
| 名单拦截 | tasklist + taskkill /F /T | ps + kill -9 | /proc + kill -9 |
| 目录保护 | icacls 拒绝删除 | chflags uchg | chattr +i |

## 构建

前置：Rust（rustup）+ 各平台工具链。
- Windows：需 Visual Studio Build Tools（C++ workload）
- macOS：需 Xcode Command Line Tools
- Linux：需 `webkit2gtk-4.1-dev libayatana-appindicator3-dev`

```bash
cd tauri-app
npm run tauri build          # 构建当前平台
npm run tauri dev            # 开发模式
```

产物：
- Windows：`src-tauri/target/release/bundle/nsis/*.exe`、`.msi`
- macOS：`src-tauri/target/release/bundle/dmg/*.dmg`
- Linux：`src-tauri/target/release/bundle/appimage/*.AppImage`、`.deb`

## 与经典版的关系

- **前端完全一致**：`web/` 同步到 `frontend/`，三端文案由各脚本按平台自行判断。
- **数据互通**：Tauri 的 `data.json` 与原 Electron/网页版同结构，密码哈希同算法（双 FNV），可互相导入。
- **守护密码统一**：3 错锁 5 分钟、状态落盘，与 Electron/网页/安卓四端口径一致。

> 本环境（Windows 非交互）缺少 MSVC 前置依赖，Rust 工具链未装成，Tauri 源码已写全但需在有构建环境的机器上执行 `npm run tauri build`。

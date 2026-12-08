# 启用双版本云编译（需手动一步）

仿 Minecraft 双版本模式：**稳定版（Electron）+ 轻量版（Tauri）都在云端闭环**，本地只写代码、不编包。

## 为什么需要手动

GitHub 的 Personal Access Token 若只有 `repo` scope，**不允许写入 `.github/workflows/` 目录**（API 和 git push 都会被拒绝，报 404 或 `workflow scope` 错误）。
workflow 已写好在仓库里，只差在 GitHub 网页上确认一次。

## 一次手动操作（约 1 分钟）

1. 打开：<https://github.com/supercalifragilisticexpialidociouer/PlanQuest/blob/main/.github/workflows/tauri-build.yml>
   - 如果文件存在且第一行是 `name: PlanQuest 双版本云编译` → 什么都不用做，CI 已生效。
2. 如果上面 404（文件没推上去），打开：<https://github.com/supercalifragilisticexpialidociouer/PlanQuest/new/main>
   - 在文件名框填：`.github/workflows/tauri-build.yml`（路径里的 `/` 会被网页自动识别成目录）
   - 把 `tools/tauri-build.yml.template` 的全部内容粘贴进去
   - 点 **Commit new file**

## 之后怎么用

- **手动触发**：GitHub 仓库 → Actions → `PlanQuest 双版本云编译` → **Run workflow**
- **自动触发**：打 `v3.x.x` 标签推送时自动构建
- 两个 job：
  - `stable-guard` 校验稳定版 5 个资产（setup / portable / 双份便携 / APK / 助手）是否齐全
  - `build` 三平台（Windows / macOS / Linux）并行编译轻量版，产物重命名成官网链接名后上传 `v3.0.0` Release
- 官网两个下载区块（稳定版 / 轻量版 Beta）都从 Release 取文件

## 本机零依赖

所有 Rust、MSVC、WebKitGTK、Xcode CLT 都由 GitHub runner 提供。
本机不需要装 Rust、不需要装 MSVC、不需要装任何构建工具——只写代码即可。

## 本地为什么可以删 dist

`dist/` 里的 225MB setup、260MB portable、147MB APK 都是 `v3.0.0` Release 已有资产的副本。
官网下载链接全部指向 Release CDN，本地留着纯占空间。构建产物由 CI 生成后直接上传云端，本地不落地。

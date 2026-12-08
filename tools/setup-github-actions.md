# 启用 Tauri 三端自动构建（需手动一步）

## 为什么需要手动

GitHub 的 Personal Access Token 若只有 `repo` scope，**不允许写入 `.github/workflows/` 目录**（API 和 git push 都会被拒绝，报 404 或 `workflow scope` 错误）。
仓库里的 `.github/workflows/tauri-build.yml` 已经写好，只差在 GitHub 网页上确认一次。

## 一次手动操作（约 1 分钟）

1. 打开：<https://github.com/supercalifragilisticexpialidociouer/PlanQuest/blob/main/.github/workflows/tauri-build.yml>
   - 如果文件存在且内容完整 → 什么都不用做，CI 已生效。
2. 如果上面 404（文件没推上去），打开：<https://github.com/supercalifragilisticexpialidociouer/PlanQuest/new/main>
   - 在文件名框填：`.github/workflows/tauri-build.yml`
   - 把 `tools/tauri-build.yml.template` 的全部内容粘贴进去
   - 点 **Commit new file**

## 之后怎么用

- **手动触发**：GitHub 仓库 → Actions → `Tauri 三端构建` → **Run workflow**
- **自动触发**：打 `v3.x.x` 标签推送时自动构建
- 三个平台（Windows / macOS / Linux）并行出包，产物自动重命名成官网链接名并上传到 `v3.0.0` Release
- 官网轻量版区块的三个下载按钮即可开始下载

## 本机零依赖

所有 Rust、MSVC、WebKitGTK、Xcode CLT 都由 GitHub runner 提供。
本机不需要装 Rust、不需要装 MSVC、不需要装任何构建工具——只写代码即可。

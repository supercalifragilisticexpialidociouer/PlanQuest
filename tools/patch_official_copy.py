#!/usr/bin/env python3
"""把两处官网下载区文案统一为：稳定版(Electron) + 轻量版(Tauri Beta)。"""
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FILES = [
    os.path.join(ROOT, 'pub-official', 'app.js'),
    os.path.join(ROOT, 'pub-official', 'app.js'),
]
# 子目录那份若存在也一起改
ALT = os.path.join(ROOT, 'planquest', 'pub-official', 'app.js')

STABLE_OLD = '''  <div class="download-title-row">
    <h2 class="download-title">下载选项</h2>
    <button type="button" class="btn btn-ghost" id="pq-components-download">下载所选组件</button>
  </div>
  <div class="download-cards">'''

STABLE_NEW = '''  <div class="download-title-row">
    <h2 class="download-title">下载选项</h2>
    <button type="button" class="btn btn-ghost" id="pq-components-download">下载所选组件</button>
  </div>
  <div class="edition-block stable-edition">
    <h2>稳定版（Electron）<span class="pill good">推荐</span></h2>
    <p class="note">功能完整，经过充分测试，推荐大多数用户使用。大小约 150 MB。</p>
  </div>
  <div class="download-cards">'''

TAURI_OLD = '''  <section class="card tauri-card" id="tauri-download">
    <h2>🦀 新一代 Tauri 版 <span class="pill">尝鲜</span></h2>
    <p class="note">用 Rust 重写了系统守护层，体积更小、内存更省，Windows / macOS / Linux 三端原生支持。各平台守护走系统原生端口（Windows 计划任务/注册表、macOS launchd、Linux systemd）。</p>
    <div class="download-cards tauri-cards">'''

TAURI_NEW = '''  <section class="card tauri-card" id="tauri-download">
    <h2>轻量版（Tauri · Beta）<span class="pill">尝鲜</span></h2>
    <p class="note">全新架构，体积更小、启动更快，正在逐步完善中。大小约 10 MB（Windows）/ 50 MB（macOS）。Windows / macOS / Linux 三端原生支持，系统守护走各平台原生端口（Windows 计划任务/注册表、macOS launchd、Linux systemd）。</p>
    <p class="note warn">部分高级功能仍在迁移中，如有问题请反馈。追求完整功能请用上面的稳定版（Electron）。</p>
    <div class="download-cards tauri-cards">'''

WARN_OLD = '    <p class="note warn">Tauri 版正在陆续打包上传；若上面链接暂时 404，说明该平台资产还没发布，先用上面的经典版，或关注 GitHub Release。</p>'
WARN_NEW = '    <p class="note warn">轻量版正在陆续打包上传；若上面链接暂时 404，说明该平台资产还没发布，先用上面的稳定版，或关注 GitHub Release。</p>'


def patch(path):
    if not os.path.exists(path):
        return '缺失，跳过'
    s = open(path, encoding='utf-8').read()
    orig = s
    if STABLE_OLD in s:
        s = s.replace(STABLE_OLD, STABLE_NEW, 1)
    elif '稳定版（Electron）' in s:
        pass  # 已改过
    else:
        return '警告：未找到稳定版锚点'
    if TAURI_OLD in s:
        s = s.replace(TAURI_OLD, TAURI_NEW, 1)
    elif '轻量版（Tauri' in s:
        pass
    else:
        return '警告：未找到 Tauri 锚点'
    s = s.replace(WARN_OLD, WARN_NEW)
    if s != orig:
        open(path, 'w', encoding='utf-8').write(s)
        return '已更新'
    return '无变化'


for f in [FILES[0], ALT] if os.path.exists(ALT) else FILES:
    print(f, '->', patch(f))

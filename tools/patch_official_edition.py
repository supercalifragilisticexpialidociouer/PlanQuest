import os

TV = '3.1.0-snapshot.1'
TARGETS = ['pub-official/app.js', os.path.join('..', 'pub-official', 'app.js')]

for p in TARGETS:
    s = open(p, encoding='utf-8').read()

    # 1. 加 TAURI_VERSION 常量（紧跟 ISSUES_URL）
    if 'const TAURI_VERSION' not in s:
        anchor = 'const ISSUES_URL = `https://github.com/${REPO}/issues`;'
        if anchor in s:
            add = (anchor + '\n'
                   '/* 双栈版本：Electron 稳定线从 version.json 读；'
                   'Tauri 预览线独立版本，资产名用它拼接（定稿微调2） */\n'
                   "const TAURI_VERSION = '" + TV + "';")
            s = s.replace(anchor, add, 1)

    # 2. 轻量版资产名：把 ${info.version} 换成 ${TAURI_VERSION}
    for ext in ['setup.exe', 'aarch64.dmg', 'amd64.AppImage']:
        s = s.replace('PlanQuest-tauri-${info.version}-' + ext,
                      'PlanQuest-tauri-${TAURI_VERSION}-' + ext)

    # 3. 展示名：双 Edition
    s = s.replace('<h2>稳定版（Electron）<span class="pill good">推荐</span></h2>',
                  '<h2>稳定版（Electron Edition）<span class="pill good">推荐</span></h2>')
    s = s.replace('<h2>轻量版（Tauri · Beta）<span class="pill">尝鲜</span></h2>',
                  '<h2>轻量版（Tauri Edition · Snapshot）<span class="pill">预览</span></h2>')
    for plat in ['Windows', 'macOS', 'Linux']:
        s = s.replace('<h3>Tauri 版 · ' + plat + '</h3>',
                      '<h3>Tauri Edition · ' + plat + '</h3>')

    open(p, 'w', encoding='utf-8').write(s)
    print(p, '已更新')

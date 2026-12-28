# -*- coding: utf-8 -*-
"""同步本轮悬浮助手改动：C 盘源 -> C 打包副本 / E 盘源 / E 盘打包副本。"""
import os, shutil, hashlib, sys
SRC = r'C:/Users/18824/Desktop/bestirdawn'
ROOTS = [
    SRC,
    r'C:/Users/18824/Desktop/bestirdawn/dist/BestirDawn-win64/resources/app',
    r'E:/bestirdawn',
    r'E:/bestirdawn/dist/BestirDawn-win64/resources/app',
]
# (源相对路径, 目标相对路径候选列表)
SRC_FILES = [
    ('src/desktop-assistant.js', ['src/desktop-assistant.js']),
    ('src/icon-ornaments.js', ['src/icon-ornaments.js']),
    ('src/icon-shadow.js', ['src/icon-shadow.js']),
    ('src/logo-egg.js', ['src/logo-egg.js']),
    ('src/icon-egg.js', ['src/icon-egg.js']),
    ('src/icon-anchor.js', ['src/icon-anchor.js']),
    ('src/taskbar-anchor.py', ['src/taskbar-anchor.py']),
    ('src/assistant-preload.js', ['src/assistant-preload.js']),
    ('web/pq-festival-skins.js', ['src/renderer/pq-festival-skins.js', 'web/pq-festival-skins.js']),
    ('web/pq-festival-gifts.js', ['src/renderer/pq-festival-gifts.js', 'web/pq-festival-gifts.js']),
    ('web/pq-card-assets.js', ['src/renderer/pq-card-assets.js', 'web/pq-card-assets.js']),
    ('web/pq-gift-seq.js', ['src/renderer/pq-gift-seq.js', 'web/pq-gift-seq.js']),
    ('web/pq-banner-seq.js', ['src/renderer/pq-banner-seq.js', 'web/pq-banner-seq.js']),
    ('web/pq-aci-voice.js', ['src/renderer/pq-aci-voice.js', 'web/pq-aci-voice.js']),
    ('web/pq-birthday.js', ['src/renderer/pq-birthday.js', 'web/pq-birthday.js']),
    ('web/pq-birthday-ui.js', ['src/renderer/pq-birthday-ui.js', 'web/pq-birthday-ui.js']),
    ('web/pq-birthday-letter.js', ['src/renderer/pq-birthday-letter.js', 'web/pq-birthday-letter.js']),
    ('web/pq-birthday-presets.js', ['src/renderer/pq-birthday-presets.js', 'web/pq-birthday-presets.js']),
    ('web/pq-birthday-llm.js', ['src/renderer/pq-birthday-llm.js', 'web/pq-birthday-llm.js']),
    ('web/bd-name.js', ['src/renderer/bd-name.js', 'web/bd-name.js']),
    ('web/bd-app-icon.js', ['src/renderer/bd-app-icon.js', 'web/bd-app-icon.js']),
    ('web/bd-decor.html', ['src/renderer/bd-decor.html', 'web/bd-decor.html']),
    ('web/bd-decor.js', ['src/renderer/bd-decor.js', 'web/bd-decor.js']),
    ('web/fab-chat.html', ['src/renderer/fab-chat.html', 'web/fab-chat.html']),
    ('web/fab-chat.js', ['src/renderer/fab-chat.js', 'web/fab-chat.js']),
    ('web/api-bridge.js', ['src/renderer/api-bridge.js', 'web/api-bridge.js']),
    ('src/preload.js', ['src/preload.js']),
    ('src/main.js', ['src/main.js']),
    ('src/bd-eyecare.js', ['src/bd-eyecare.js']),
    ('src/icon-click-watch.js', ['src/icon-click-watch.js']),
    ('src/renderer/fab.js', ['src/renderer/fab.js', 'web/fab.js']),
    ('web/fab.html', ['src/renderer/fab.html', 'web/fab.html']),
    ('web/grab.html', ['src/renderer/grab.html', 'web/grab.html']),
    ('web/buddy3d.js', ['src/renderer/buddy3d.js', 'web/buddy3d.js']),
    ('web/pq-mileage-map.js', ['src/renderer/pq-mileage-map.js', 'web/pq-mileage-map.js']),
    ('web/bd-invite-race.js', ['src/renderer/bd-invite-race.js', 'web/bd-invite-race.js']),
    ('web/core/bd-core.js', ['src/renderer/core/bd-core.js', 'web/core/bd-core.js']),
    ('web/pq-festival.js', ['src/renderer/pq-festival.js', 'web/pq-festival.js']),
    ('web/app.js', ['src/renderer/app.js', 'web/app.js']),
    ('web/styles.css', ['src/renderer/styles.css', 'web/styles.css']),
    ('web/index.html', ['src/renderer/index.html', 'web/index.html']),
    ('web/buddy.js', ['src/renderer/buddy.js', 'web/buddy.js']),
    ('web/bd-social.js', ['src/renderer/bd-social.js', 'web/bd-social.js']),
    ('web/bd-3d-inline.js', ['src/renderer/bd-3d-inline.js', 'web/bd-3d-inline.js']),
    ('web/ala-llm.js', ['src/renderer/ala-llm.js', 'web/ala-llm.js']),
    ('src/ala-web.js', ['src/ala-web.js']),
    ('web/edge.html', ['src/renderer/edge.html', 'web/edge.html']),
    ('tools/render-3d-icon-frames.js', ['tools/render-3d-icon-frames.js']),
    ('tools/festival-render.html', ['tools/festival-render.html']),
]
def md5(p):
    return hashlib.md5(open(p, 'rb').read()).hexdigest() if os.path.isfile(p) else 'MISSING'
bad = 0
for rel, dsts in SRC_FILES:
    s = os.path.join(SRC, rel)
    if not os.path.isfile(s):
        print('NO-SRC', rel); bad += 1; continue
    for root in ROOTS:
        if not os.path.isdir(root):
            print('NO-ROOT', root); bad += 1; continue
        for d in dsts:
            t = os.path.join(root, d)
            os.makedirs(os.path.dirname(t), exist_ok=True)
            if os.path.exists(t) and os.path.samefile(s, t): continue
            shutil.copyfile(s, t)
            ok = md5(s) == md5(t)
            if not ok:
                print('MISMATCH', t); bad += 1
# 图标资源整目录同步（10 节日 + 生日，6 尺寸）
for root in ROOTS:
    d = os.path.join(root, 'assets', 'logo')
    if os.path.isdir(d):
        for sub in ('default', 'holiday', 'bases', 'heads', 'shadow-3d', 'enter', 'peek-video',
                    'styles/flat/bases', 'styles/flat/holiday'):
            src_sub = os.path.join(SRC, 'assets', 'logo', sub)
            dst_sub = os.path.join(d, sub)
            if not os.path.isdir(src_sub): continue
            os.makedirs(dst_sub, exist_ok=True)
            for fn in os.listdir(src_sub):
                if not fn.endswith('.png'): continue
                s = os.path.join(src_sub, fn); t = os.path.join(dst_sub, fn)
                if os.path.exists(t) and os.path.samefile(s, t): continue
                shutil.copyfile(s, t)
                if md5(s) != md5(t): print('MISMATCH', t); bad += 1
        s = os.path.join(SRC, 'assets', 'logo', 'manifest.json'); t = os.path.join(d, 'manifest.json')
        if not (os.path.exists(t) and os.path.samefile(s, t)):
            shutil.copyfile(s, t)
            if md5(s) != md5(t): print('MISMATCH', t); bad += 1
print('done bad=%d' % bad)

# -*- coding: utf-8 -*-
"""重新打包便携版 zip，并刷新 dist/version.json 与 dist/version.hash 的 size / sha256。

用法：python tools/repack_portable.py
"""
import hashlib
import json
import os
import shutil
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DIST = os.path.join(ROOT, 'dist')
SRC_DIR = os.path.join(DIST, 'PlanQuest-win64')
ZIP = os.path.join(DIST, 'PlanQuest-win64-portable.zip')
TMP = ZIP + '.tmp'


def sha256_of(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b''):
            h.update(chunk)
    return h.hexdigest()


# 绿色包必须是「初始状态」：源码/模型/资源可以进，任何用户数据都不行。
FORBIDDEN_DIRS = {'userdata', 'user-data', 'cache', 'caches', 'logs', 'sessions',
                  'local storage', 'components', 'crashdumps', 'code cache'}
FORBIDDEN_FILES = {'data.json', 'settings.json', 'state.json', 'user.json',
                   'profile.json', '.env', 'credentials.json', 'token.json',
                   'access_token.txt', 'assistant-sources.txt'}
FORBIDDEN_SUFFIXES = ('.pqplan', '.log', '.tmp', '.bak', '.swp', '.crash')


def assert_clean_source():
    bad = []
    for base, dirs, files in os.walk(SRC_DIR):
        dirs[:] = [d for d in dirs if d.lower() not in FORBIDDEN_DIRS]
        for name in files:
            low = name.lower()
            if low in FORBIDDEN_FILES or low.endswith(FORBIDDEN_SUFFIXES):
                bad.append(os.path.relpath(os.path.join(base, name), SRC_DIR))
    if bad:
        raise SystemExit('打包被拒绝：运行目录含用户数据/临时文件 → ' + ', '.join(bad[:20]))
    print('clean check: 无 data.json / 缓存 / 日志 / 凭据 / .pqplan，初始状态 OK')


def main():
    if not os.path.isdir(SRC_DIR):
        raise SystemExit('缺少运行目录：' + SRC_DIR)
    # 打包前先把 dist 根目录的最新三份手册同步进运行目录，避免 ZIP 里带旧手册
    for name in ['PlanQuest-完整手册.html', 'PlanQuest-完整手册.pdf',
                 'PlanQuest-快速上手.html', 'PlanQuest-快速上手.pdf',
                 'PlanQuest-更新日志.html', 'PlanQuest-更新日志.pdf']:
        src = os.path.join(DIST, name)
        dst = os.path.join(SRC_DIR, name)
        if os.path.isfile(src):
            shutil.copy2(src, dst)
    assert_clean_source()
    n = 0
    with zipfile.ZipFile(TMP, 'w', zipfile.ZIP_DEFLATED, compresslevel=6) as z:
        for base, dirs, files in os.walk(SRC_DIR):
            dirs.sort()
            for f in sorted(files):
                full = os.path.join(base, f)
                rel = os.path.relpath(full, DIST).replace('\\', '/')
                z.write(full, rel)
                n += 1
    shutil.move(TMP, ZIP)
    size = os.path.getsize(ZIP)
    sha = sha256_of(ZIP)
    print('zip entries = %d, size = %d, sha256 = %s' % (n, size, sha))
    # 备份包与主包字节一致（供下载站镜像/备用源使用）
    backup = os.path.join(DIST, 'releases', 'PlanQuest-win64-portable-backup.zip')
    os.makedirs(os.path.dirname(backup), exist_ok=True)
    shutil.copy2(ZIP, backup)

    vj = os.path.join(DIST, 'version.json')
    with open(vj, encoding='utf-8') as f:
        v = json.load(f)
    v['releasedAt'] = '2026-12-01'
    v['notes'] = (
        '认知层 v3.0：把「知道自己怎么运转」做进产品，版本号一次跨到 3.0。新增生理节律卡（体力 23 / 情绪 28 / '
        '智力 33 天正弦曲线，从中线往两边长，正值冷青负值琥珀，右侧标明日变化，只作娱乐参考、绝不影响里程）；'
        '七个小球——一天最多 7 件事，新建第 8 件时阿刺会拦一句「你脑子装得下吗」，可以硬加也可以先清旧任务，'
        '只在新建普通计划时触发；模糊任务检测——「好好学习」「努力」「早点睡」这类只有方向没有数字的标题会被追问'
        '「背 10 个单词算不算」，可改可坚持；今日全部交付后出现 30 秒复盘三问，答案只存本机、不写也不扣分；'
        '节律/七球/模糊/复盘的规则写在同一份纯函数里，桌面、网页、安卓三端同时生效；上一版的契约誓言坐标、'
        '阿刺四副面孔、里程与契约金口径、退出前契约金前置提醒、理想距离报告全部保留；data.json 新增字段全部可选，旧数据不用迁移'
    )
    v['portable']['size'] = size
    v['portable']['sha256'] = sha
    if isinstance(v.get('portableBackup'), dict):
        v['portableBackup']['size'] = size
        v['portableBackup']['sha256'] = sha
    with open(vj, 'w', encoding='utf-8') as f:
        json.dump(v, f, ensure_ascii=False, indent=2)
        f.write('\n')

    vh = os.path.join(DIST, 'version.hash')
    with open(vh, 'w', encoding='utf-8') as f:
        json.dump({'version': v['version'], 'hash': sha}, f, ensure_ascii=False)
        f.write('\n')
    print('version.json / version.hash 已刷新（version=%s）' % v['version'])


if __name__ == '__main__':
    main()

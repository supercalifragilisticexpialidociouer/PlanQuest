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
    v['notes'] = ('阿刺 → 养成页：刷新/复制文案/复制短链接、导出形象图/.pqc/.html/人格/配置、'
                  '导入文件/剪贴板、浇水充能、限时外派/一直外派、斗嘴、留言墙、反馈全部收进按钮；'
                  '软件右下角仙人掌悬浮按钮已移除，网页端保留；'
                  '导出格式改名 .pqc（PlanQuest Companion），旧 .pqpet 仍可导入；'
                  '互动快照内联软件同款 3D 阿刺，离线双击也能转着看；'
                  '新增堡垒模式：自愿开启，守护密码 + 密码提示 + 一次性恢复码 + 身份熔断（48h 等待期）+ 24h 冷静期 + 访客模式，'
                  '桌面版窗口置顶、退出需密码；'
                  '堡垒与强制模式合并为「一把钥匙」：开启堡垒直接用现有守护密码（没设过则设一次，同时管两种模式），'
                  '不再另设密码、不另发恢复码；恢复码/熔断统一走设置页「忘记守护密码」，一张码开所有的锁；'
                  '老数据（单独堡垒密码 / PQRS 恢复码）保持有效，解除后重开一次即完成合并；'
                  '老守护账户可在忘记密码页补登记提示+邮箱并当场领恢复码；'
                  '新增规则集市：积木式可视化编辑器（条件一行+动作一行，30秒搭一条，不碰JSON），50条官方模板，'
                  '冲突检测+优先级仲裁，导出导入.json，刺窝匿名分享（设置页）；堡垒开关已移到「守护」页；'
                  '新增「忘记守护密码」三重保险：密码提示（强制+输错3次显示+30分钟冷却回溯）→ 一次性恢复码 PQ-XXXX-XXXX-XXXX → 邮箱验证熔断（自配SMTP本机直发、7天等待、每日提醒、回复STOP可取消，到期清密码+永久违约记录+同步拆除堡垒）；设置页加入口与邮件通道；'
                  '重写完整手册：开篇回答「凭什么用它」对比 Forest/番茄Todo/闹钟，补齐规则集市与堡垒章节，修正PDF排版；'
                  '开机提醒独立通道（每次启动必弹，漏看免罚）；'
                  '修复阿刺浮标压住弹窗按钮无法点击的问题；'
                  '刺窝匿名留言支持匿名互联上传，不连账号不留身份；送礼入口已删除；'
                  '好友/军团/自习房可转发阿刺 pq://aci 短链接，点一下认领状态；'
                  '三维加权情绪评分决定骂人强度；本命唯一·导入即覆盖（荣誉退役+遗言）；'
                  '外派出差/驻军 + 双阿刺性格斗嘴（防重复/精选集/战报）；'
                  '接受 PK 挑战需持有挑战券；安装助手全中文 + ZIP 初始无用户数据')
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

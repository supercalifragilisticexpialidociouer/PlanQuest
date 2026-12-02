# -*- coding: utf-8 -*-
"""在桌面创建 PlanQuest / 安装助手快捷方式（图标引用 exe 内嵌图标）。

用法: python tools/make_shortcut.py
"""
import os
import sys
import win32com.client

DESKTOP = os.path.join(os.environ['USERPROFILE'], 'Desktop')
SHORTCUTS = [
    (
        os.path.join(DESKTOP, 'planquest', 'dist', 'PlanQuest-win64', 'PlanQuest.exe'),
        os.path.join(DESKTOP, 'PlanQuest.lnk'),
        'PlanQuest 计划打卡',
    ),
    (
        os.path.join(DESKTOP, 'PlanQuest-安装助手.exe'),
        os.path.join(DESKTOP, 'PlanQuest 安装助手.lnk'),
        'PlanQuest 安装助手（选版本 + 选 AI）',
    ),
]


def main():
    shell = win32com.client.Dispatch('WScript.Shell')
    ok = True
    for exe, lnk, desc in SHORTCUTS:
        if not os.path.isfile(exe):
            print('EXE 不存在，跳过:', exe)
            ok = False
            continue
        sc = shell.CreateShortCut(lnk)
        sc.TargetPath = exe
        sc.WorkingDirectory = os.path.dirname(exe)
        sc.IconLocation = f'{exe},0'  # exe 内嵌图标
        sc.Description = desc
        sc.WindowStyle = 1
        sc.Save()
        chk = shell.CreateShortCut(lnk)
        print('created:', os.path.basename(lnk))
        print('  target :', chk.TargetPath)
        print('  workdir:', chk.WorkingDirectory)
    return 0 if ok else 1


if __name__ == '__main__':
    sys.exit(main())

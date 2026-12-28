# -*- coding: utf-8 -*-
"""纯 Python ctypes + UI Automation COM 读取任务栏上 BestirDawn 按钮矩形。

不用 PowerShell Add-Type（会被安全策略拦截）。输出 JSON 数组，坐标为 DIP。
"""
import ctypes
import json
import sys
from ctypes import wintypes

u = ctypes.windll.user32
ole32 = ctypes.windll.ole32
DPI = ctypes.windll.user32


class GUID(ctypes.Structure):
    _fields_ = [('Data1', wintypes.DWORD), ('Data2', wintypes.WORD),
                ('Data3', wintypes.WORD), ('Data4', ctypes.c_ubyte * 8)]


def guid(s):
    a, b, c, d, e = s.split('-')
    return GUID(int(a, 16), int(b, 16), int(c, 16), (ctypes.c_ubyte * 8)(*bytes.fromhex(d + e)))


def vcall(obj, idx, argtypes, restype=ctypes.c_long, *args):
    vt = ctypes.cast(obj, ctypes.POINTER(ctypes.POINTER(ctypes.c_void_p))).contents
    fn = ctypes.WINFUNCTYPE(restype, ctypes.c_void_p, *argtypes)(vt[idx])
    return fn(obj, *args)


def name_of(el):
    b = ctypes.c_wchar_p()
    if vcall(el, 23, [ctypes.POINTER(ctypes.c_wchar_p)], ctypes.c_long, ctypes.byref(b)) != 0:
        return ''
    return b.value or ''


def rect_of(el):
    r = wintypes.RECT()
    if vcall(el, 43, [ctypes.POINTER(wintypes.RECT)], ctypes.c_long, ctypes.byref(r)) != 0:
        return None
    return (r.left, r.top, r.right, r.bottom)


def scale_factor():
    try:
        dc = u.GetDC(None)
        dpi = ctypes.windll.gdi32.GetDeviceCaps(dc, 88)
        u.ReleaseDC(None, dc)
        return (dpi / 96.0) if dpi > 0 else 1.0
    except Exception:
        return 1.0


def main():
    ole32.CoInitialize(None)
    p = ctypes.c_void_p()
    hr = ole32.CoCreateInstance(
        ctypes.byref(guid('ff48dba4-60ef-4201-aa87-54103eef594e')), None, 1,
        ctypes.byref(guid('30cbe57d-d9d0-452a-ab13-7ac5ac4825ee')), ctypes.byref(p))
    if hr != 0:
        print('[]')
        return
    auto = p.value
    cond = ctypes.c_void_p()
    if vcall(auto, 21, [ctypes.POINTER(ctypes.c_void_p)], ctypes.c_long, ctypes.byref(cond)) != 0:
        print('[]')
        return
    tray = u.FindWindowW('Shell_TrayWnd', None)
    root = ctypes.c_void_p()
    if vcall(auto, 6, [wintypes.HWND, ctypes.POINTER(ctypes.c_void_p)],
             ctypes.c_long, tray, ctypes.byref(root)) != 0:
        print('[]')
        return

    scale = scale_factor()
    out = []
    seen = set()

    def scan(el, depth):
        if depth > 4 or len(out) >= 4:
            return
        arr = ctypes.c_void_p()
        # 4 = TreeScope_Descendants
        if vcall(el, 6, [wintypes.DWORD, ctypes.c_void_p, ctypes.POINTER(ctypes.c_void_p)],
                 ctypes.c_long, 4, cond.value, ctypes.byref(arr)) != 0:
            return
        n = wintypes.INT()
        if vcall(arr.value, 3, [ctypes.POINTER(wintypes.INT)], ctypes.c_long, ctypes.byref(n)) != 0:
            return
        for i in range(min(n.value, 120)):
            it = ctypes.c_void_p()
            if vcall(arr.value, 4, [wintypes.INT, ctypes.POINTER(ctypes.c_void_p)],
                     ctypes.c_long, i, ctypes.byref(it)) != 0:
                continue
            nm = name_of(it.value)
            r = rect_of(it.value)
            if r and (r[2] - r[0]) > 4 and (r[3] - r[1]) > 4:
                key = (r[0], r[1], r[2], r[3])
                if nm and ('bestirdawn' in nm.lower() or '花刺' in nm) and key not in seen:
                    seen.add(key)
                    x, y, x2, y2 = [int(round(v / scale)) for v in r]
                    out.append({'kind': 'taskbar', 'name': 'BestirDawn',
                                'x': x, 'y': y, 'w': x2 - x, 'h': y2 - y,
                                'cx': (x + x2) // 2, 'cy': (y + y2) // 2})
            if depth == 0 and nm and ('运行中的应用程序' in nm or 'task' in nm.lower()):
                scan(it.value, depth + 1)

    scan(root, 0)
    print(json.dumps(out, ensure_ascii=False))


if __name__ == '__main__':
    try:
        main()
    except Exception:
        print('[]')

'use strict';
/* ============================================================================
 * 桌面图标单击监听（Windows）
 * 常驻轻量 Python(ctypes) 进程轮询左键按下，输出 DIP 坐标给主进程；
 * 主进程比对 icon-anchor 的桌面图标矩形，按一下图标就让阿刺钻出/探头。
 * 不用 PowerShell Add-Type（部分安全策略会拦 .NET 动态编译），
 * 也不拦截、不改变 Windows 原有单击选中 / 双击启动行为。
 * ========================================================================== */
const { spawn } = require('node:child_process');

const PY = String.raw`
import ctypes, time
u = ctypes.windll.user32
g = ctypes.windll.gdi32
try: u.SetProcessDPIAware()
except Exception: pass
class POINT(ctypes.Structure):
    _fields_ = [('x', ctypes.c_long), ('y', ctypes.c_long)]
try:
    lpx = g.GetDeviceCaps(u.GetDC(0), 88)
    scale = (lpx / 96.0) if lpx > 0 else 1.0
except Exception:
    scale = 1.0
prev = False
while True:
    down = (u.GetAsyncKeyState(1) & 0x8000) != 0
    if down and not prev:
        p = POINT()
        if u.GetCursorPos(ctypes.byref(p)):
            print('%d,%d' % (round(p.x / scale), round(p.y / scale)), flush=True)
    prev = down
    time.sleep(0.05)
`;

let child = null;
let buf = '';

function start(onClick) {
  if (child || process.platform !== 'win32') return false;
  try {
    const py = process.env.PYTHON || 'python.exe';
    child = spawn(py, ['-c', PY], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    if (child.stderr) child.stderr.on('data', (d) => {
      console.log('[icon-click-watch] err', String(d).trim().slice(0, 300));
    });
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      buf += chunk;
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() || '';
      for (const line of lines) {
        const m = /^\s*(-?\d+)\s*,\s*(-?\d+)\s*$/.exec(line);
        if (!m) continue;
        try { onClick(Number(m[1]), Number(m[2])); } catch (_) {}
      }
    });
    child.on('exit', (code) => { child = null; console.log('[icon-click-watch] exited', code); });
    child.on('error', (e) => { child = null; console.log('[icon-click-watch] error', e && e.message); });
    console.log('[icon-click-watch] started pid=' + child.pid);
    return true;
  } catch (_) {
    child = null;
    return false;
  }
}

function stop() {
  if (!child) return;
  try { child.kill(); } catch (_) {}
  child = null;
}

module.exports = { start, stop };

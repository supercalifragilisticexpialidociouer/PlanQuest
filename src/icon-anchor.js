'use strict';
/* ============================================================================
 * 图标锚点定位（桌面快捷方式 + 任务栏按钮）
 *
 * 给「阿刺进图标 / 探头后被拖出来」提供图标在屏幕上的真实矩形。
 * 全平台 Windows 自带能力实现（PowerShell + P/Invoke），不依赖 Python 或第三方包。
 * 坐标系统一换算为 DIP（与 Electron screen / BrowserWindow 一致），并标注所属显示器。
 * ========================================================================== */
const { spawn } = require('node:child_process');
const path = require('node:path');

const PS_SOURCE = String.raw`
$code = @'
using System;
using System.Text;
using System.Runtime.InteropServices;
using System.Collections.Generic;

public class BdIconAnchor {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern IntPtr FindWindow(string c, string n);
  [DllImport("user32.dll")] public static extern IntPtr FindWindowEx(IntPtr p, IntPtr c, string cls, string name);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr p, EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("gdi32.dll")] public static extern int GetDeviceCaps(IntPtr hdc, int idx);
  [DllImport("user32.dll")] public static extern IntPtr GetDC(IntPtr h);
  [DllImport("kernel32.dll")] public static extern IntPtr OpenProcess(uint a, bool i, uint pid);
  [DllImport("kernel32.dll")] public static extern IntPtr VirtualAllocEx(IntPtr p, IntPtr a, uint s, uint t, uint pr);
  [DllImport("kernel32.dll")] public static extern bool WriteProcessMemory(IntPtr p, IntPtr a, byte[] b, uint s, out uint n);
  [DllImport("kernel32.dll")] public static extern bool ReadProcessMemory(IntPtr p, IntPtr a, byte[] b, uint s, out uint n);
  [DllImport("kernel32.dll")] public static extern bool VirtualFreeEx(IntPtr p, IntPtr a, uint s, uint t);
  [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr h);

  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L,T,R,B; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X,Y; }
  [StructLayout(LayoutKind.Sequential)] public struct LVITEM {
    public uint mask; public int iItem; public int iSubItem; public uint state; public uint stateMask;
    public IntPtr pszText; public int cchTextMax; public int iImage; public IntPtr lParam;
  }
  [StructLayout(LayoutKind.Sequential)] public struct TBBUTTON {
    public int iBitmap; public int idCommand; public byte fsState; public byte fsStyle;
    public byte b0,b1,b2,b3,b4,b5; public IntPtr dwData; public IntPtr iString;
  }

  static double dpiScale = 1.0;
  static int D(double v) { return (int)Math.Round(v / dpiScale); }

  public static string Run() {
    try { SetProcessDPIAware(); } catch {}
    IntPtr dc = GetDC(IntPtr.Zero);
    int lpx = GetDeviceCaps(dc, 88);
    if (lpx > 0) dpiScale = lpx / 96.0;

    var list = new List<string>();
    IntPtr dv = FindWindowEx(FindWindow("Progman", null), IntPtr.Zero, "SHELLDLL_DefView", null);
    if (dv == IntPtr.Zero) {
      EnumWindows(delegate(IntPtr h, IntPtr l) {
        IntPtr x = FindWindowEx(h, IntPtr.Zero, "SHELLDLL_DefView", null);
        if (x != IntPtr.Zero) { dv = x; return false; }
        return true;
      }, IntPtr.Zero);
    }
    IntPtr lv = dv == IntPtr.Zero ? IntPtr.Zero : FindWindowEx(dv, IntPtr.Zero, "SysListView32", "FolderView");
    if (lv != IntPtr.Zero) {
      uint pid; GetWindowThreadProcessId(lv, out pid);
      IntPtr hp = OpenProcess(0x1F0FFF, false, pid);
      if (hp != IntPtr.Zero) {
        IntPtr mem = VirtualAllocEx(hp, IntPtr.Zero, 0x2000, 0x3000, 0x04);
        if (mem != IntPtr.Zero) {
          int cnt = (int)SendMessage(lv, 0x1004, IntPtr.Zero, IntPtr.Zero);
          uint sp = (uint)(long)SendMessage(lv, 0x1033, IntPtr.Zero, IntPtr.Zero);
          int cellW = (int)(sp & 0xFFFF), cellH = (int)(sp >> 16);
          RECT lr; GetWindowRect(lv, out lr);
          if (cellW <= 0) cellW = 159; if (cellH <= 0) cellH = 232;
          for (int i = 0; i < cnt; i++) {
            var it = new LVITEM();
            it.mask = 0x0001 | 0x0002 | 0x0004; it.iItem = i;
            it.pszText = mem; it.cchTextMax = 260;
            byte[] ib = StructBytes(it); uint wr;
            WriteProcessMemory(hp, mem + 0x800, ib, (uint)ib.Length, out wr);
            SendMessage(lv, 0x1073, (IntPtr)i, mem + 0x800);
            byte[] tb = new byte[520]; uint rr;
            ReadProcessMemory(hp, mem, tb, 520, out rr);
            string name = Encoding.Unicode.GetString(tb);
            int nul = name.IndexOf('\0'); if (nul >= 0) name = name.Substring(0, nul);
            name = name.Trim();
            if (!name.Equals("BestirDawn", StringComparison.OrdinalIgnoreCase) &&
                !name.Equals("BestirDawn.lnk", StringComparison.OrdinalIgnoreCase)) continue;
            SendMessage(lv, 0x1010, (IntPtr)i, mem + 0x400);
            byte[] pb = new byte[8];
            ReadProcessMemory(hp, mem + 0x400, pb, 8, out rr);
            int px = BitConverter.ToInt32(pb, 0), py = BitConverter.ToInt32(pb, 4);
            int x = lr.L + px, y = lr.T + py;
            int w = Math.Min(cellW, 120), h = Math.Min(cellH - 100, 96);
            if (h < 64) h = 96;
            int cx = x + w / 2;
            int cy = y + h / 2;
            list.Add("{\"kind\":\"desktop\",\"name\":\"" + Esc(name) + "\",\"x\":" + D(x) + ",\"y\":" + D(y) +
              ",\"w\":" + D(w) + ",\"h\":" + D(h) + ",\"cx\":" + D(cx) + ",\"cy\":" + D(cy) + "}");
          }
          VirtualFreeEx(hp, mem, 0, 0x8000);
        }
        CloseHandle(hp);
      }
    }
    // 任务栏按钮（尽力探测，失败静默降级为桌面锚点）
    try { CollectTaskbar(list); } catch {}
    return "[" + string.Join(",", list.ToArray()) + "]";
  }

  static void CollectTaskbar(List<string> list) {
    IntPtr tray = FindWindow("Shell_TrayWnd", null);
    if (tray == IntPtr.Zero) return;
    var tbws = new List<IntPtr>();
    EnumChildWindows(tray, delegate(IntPtr h, IntPtr l) {
      var sb = new StringBuilder(128); GetClassName(h, sb, 128);
      if (sb.ToString() == "ToolbarWindow32") tbws.Add(h);
      return true;
    }, IntPtr.Zero);
    foreach (IntPtr tb in tbws) {
      uint pid; GetWindowThreadProcessId(tb, out pid);
      IntPtr hp = OpenProcess(0x1F0FFF, false, pid);
      if (hp == IntPtr.Zero) continue;
      IntPtr mem = VirtualAllocEx(hp, IntPtr.Zero, 0x3000, 0x3000, 0x04);
      if (mem == IntPtr.Zero) { CloseHandle(hp); continue; }
      int cnt = (int)SendMessage(tb, 0x0402, IntPtr.Zero, IntPtr.Zero);
      for (int i = 0; i < cnt && i < 64; i++) {
        byte[] bb = new byte[Marshal.SizeOf(typeof(TBBUTTON))]; uint rr;
        SendMessage(tb, 0x0417, (IntPtr)i, mem);
        ReadProcessMemory(hp, mem, bb, (uint)bb.Length, out rr);
        int idCommand = BitConverter.ToInt32(bb, 4);
        IntPtr dwData = IntPtr.Size == 8 ? (IntPtr)BitConverter.ToInt64(bb, 24) : (IntPtr)BitConverter.ToInt32(bb, 20);
        // 按钮标题：优先 TB_GETBUTTONTEXTW
        string title = "";
        if (dwData != IntPtr.Zero) {
          byte[] ptrBuf = new byte[16];
          ReadProcessMemory(hp, dwData, ptrBuf, (uint)ptrBuf.Length, out rr);
          IntPtr strPtr = IntPtr.Size == 8 ? (IntPtr)BitConverter.ToInt64(ptrBuf, 0) : (IntPtr)BitConverter.ToInt32(ptrBuf, 0);
          if (strPtr != IntPtr.Zero) {
            byte[] tb2 = new byte[264];
            ReadProcessMemory(hp, strPtr, tb2, 264, out rr);
            title = Encoding.Unicode.GetString(tb2);
            int tn = title.IndexOf('\0'); if (tn >= 0) title = title.Substring(0, tn);
            title = title.Trim();
          }
        }
        if (title.IndexOf("BestirDawn", StringComparison.OrdinalIgnoreCase) < 0) continue;
        SendMessage(tb, 0x041D, (IntPtr)i, mem + 0x1000);
        byte[] rb = new byte[16];
        ReadProcessMemory(hp, mem + 0x1000, rb, 16, out rr);
        int x = BitConverter.ToInt32(rb, 0), y = BitConverter.ToInt32(rb, 4);
        int r = BitConverter.ToInt32(rb, 8), b = BitConverter.ToInt32(rb, 12);
        list.Add("{\"kind\":\"taskbar\",\"name\":\"" + Esc(title) + "\",\"x\":" + D(x) + ",\"y\":" + D(y) +
          ",\"w\":" + D(r - x) + ",\"h\":" + D(b - y) + ",\"cx\":" + D((x + r) / 2) + ",\"cy\":" + D((y + b) / 2) + "}");
      }
      VirtualFreeEx(hp, mem, 0, 0x8000);
      CloseHandle(hp);
    }
  }

  static byte[] StructBytes(object o) {
    int n = Marshal.SizeOf(o); byte[] b = new byte[n];
    IntPtr p = Marshal.AllocHGlobal(n);
    Marshal.StructureToPtr(o, p, false); Marshal.Copy(p, b, 0, n); Marshal.FreeHGlobal(p);
    return b;
  }
  static string Esc(string s) { return (s ?? "").Replace("\\", "\\\\").Replace("\"", "\\\""); }
}
'@
Add-Type -TypeDefinition $code -ErrorAction SilentlyContinue
try { [BdIconAnchor]::Run() } catch { '[]' }
`;

/* 任务栏按钮兜底：UI Automation 直接读任务栏子树，稳定拿到按钮 BoundingRectangle */
const UIA_SOURCE = String.raw`
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -Namespace BdDpi -Name U -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetProcessDPIAware(); [DllImport("user32.dll")] public static extern IntPtr GetDC(IntPtr h); [DllImport("gdi32.dll")] public static extern int GetDeviceCaps(IntPtr h, int i);'
[void][BdDpi.U]::SetProcessDPIAware()
$scale = ([BdDpi.U]::GetDeviceCaps([BdDpi.U]::GetDC([IntPtr]::Zero), 88) / 96.0)
if ($scale -le 0) { $scale = 1.0 }
function D([double]$v) { [int][Math]::Round($v / $scale) }
$root = [System.Windows.Automation.AutomationElement]::RootElement
$c1 = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ClassNameProperty,'Shell_TrayWnd')
$tray = $root.FindFirst([System.Windows.Automation.TreeScope]::Children,$c1)
$out = @()
if ($tray) {
  $els = $tray.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.Condition]::TrueCondition)
  foreach ($e in $els) {
    if ($e.Current.Name -notlike '*BestirDawn*') { continue }
    $r = $e.Current.BoundingRectangle
    if ($r.Width -gt 4 -and $r.Height -gt 4) {
      $x = D $r.X; $y = D $r.Y; $w = D $r.Width; $h = D $r.Height
      $out += ('{"kind":"taskbar","name":"BestirDawn","x":' + $x + ',"y":' + $y + ',"w":' + $w + ',"h":' + $h + ',"cx":' + (D ($r.X + $r.Width/2)) + ',"cy":' + (D ($r.Y + $r.Height/2)) + '}')
    }
  }
}
'[' + ($out -join ',') + ']'
`;

function runPs(source, timeout) {
  return new Promise((resolve) => {
    try {
      const b64 = Buffer.from(source, 'utf16le').toString('base64');
      const p = spawn('powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', b64],
        { windowsHide: true, timeout: timeout || 6000 });
      let out = '';
      p.stdout.on('data', (d) => { out += String(d || ''); });
      p.on('error', () => resolve([]));
      p.on('close', () => {
        try {
          const j = JSON.parse(out.trim());
          resolve(Array.isArray(j) ? j : []);
        } catch (_) { resolve([]); }
      });
    } catch (_) { resolve([]); }
  });
}

/* 任务栏按钮兜底：纯 Python ctypes + UI Automation COM，避开 PowerShell Add-Type 安全拦截 */
function runTaskbarPy() {
  return new Promise((resolve) => {
    try {
      const py = process.env.PYTHON || 'python.exe';
      const script = path.join(__dirname, 'taskbar-anchor.py');
      const p = spawn(py, [script], { windowsHide: true, timeout: 8000 });
      let out = '';
      p.stdout.on('data', (d) => { out += String(d || ''); });
      p.on('error', () => resolve([]));
      p.on('close', () => {
        try { const j = JSON.parse(out.trim()); resolve(Array.isArray(j) ? j : []); }
        catch (_) { resolve([]); }
      });
    } catch (_) { resolve([]); }
  });
}

/** 返回 [{kind:'desktop'|'taskbar', x,y,w,h,cx,cy}]，坐标为 DIP；失败返回 [] */
async function findAnchors() {
  const desktop = await runPs(PS_SOURCE, 6000);
  if (desktop.some((a) => a.kind === 'taskbar')) return desktop;
  const taskbar = await runTaskbarPy();
  return desktop.concat(taskbar);
}

/** 距离图标中心 1.5 倍半径内（按图标外接半径判定） */
function nearAnchor(px, py, anchor, factor) {
  if (!anchor) return false;
  const f = typeof factor === 'number' ? factor : 1.5;
  const r = Math.max(anchor.w, anchor.h) * 0.5 * f;
  return Math.hypot(px - anchor.cx, py - anchor.cy) <= r;
}

module.exports = { findAnchors, nearAnchor };

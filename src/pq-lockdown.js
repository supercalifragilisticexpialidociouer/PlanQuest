/* pq-lockdown.js —— 堡垒「系统锁定项」：可选禁用 任务管理器 / CMD / regedit / Ctrl+Alt+Del / 杀进程命令
 *
 * 设计原则（必须守住）：
 *  1) 全部是「可选」开关：堡垒开启时用户自己勾，不勾一项都不碰系统。
 *  2) 可恢复：应用前把每一项的原值备份到 userData，堡垒解除 / 熔断 / 开机自愈时按备份还原。
 *  3) 只写 Windows 现有策略项 / IFEO，不装驱动、不改系统文件。
 *  4) 恢复优先于一切：宁可锁定没生效，也不能出现「锁了却解不开」。
 *
 * 纯逻辑模块：只生成 PowerShell 脚本，不执行；执行在主进程，便于单测。
 */
'use strict';

(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PQLockdown = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /* 每一项：注册表位置 + 锁定值。HKCU 无需管理员；HKLM 的 CAD 需管理员，失败不影响其他项。 */
  const ITEMS = {
    taskmgr: {
      label: '任务管理器',
      hive: 'HKCU',
      path: 'Software\\Microsoft\\Windows\\CurrentVersion\\Policies\\System',
      name: 'DisableTaskMgr',
      lockValue: 1,
    },
    cmd: {
      label: 'CMD 命令提示符',
      hive: 'HKCU',
      path: 'Software\\Microsoft\\Windows\\CurrentVersion\\Policies\\System',
      name: 'DisableCMD',
      lockValue: 2, // 2 = CMD 与批处理都禁用；1 = 只禁 CMD
    },
    regedit: {
      label: '注册表编辑器 regedit',
      hive: 'HKCU',
      path: 'Software\\Microsoft\\Windows\\CurrentVersion\\Policies\\System',
      name: 'DisableRegistryTools',
      lockValue: 1,
    },
    cad: {
      label: 'Ctrl+Alt+Del 安全选项',
      hive: 'HKLM',
      path: 'SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Winlogon',
      name: 'DisableCAD',
      lockValue: 1,
    },
  };

  /* 杀进程命令（taskkill / PowerShell Stop-Process）走 IFEO 重定向到一个提示器：
     让这些命令一运行就弹出「请在软件内解除堡垒」，而不是真的杀进程。
     IFEO 项在 HKLM，需管理员；失败不影响其他项。 */
  const KILL_TOOLS = ['taskkill.exe', 'taskkill32.exe'];
  const IFEO_PATH = 'SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Image File Execution Options';

  function normalize(opts) {
    const o = opts || {};
    const out = {};
    Object.keys(ITEMS).forEach(function (k) {
      out[k] = !!o[k];
    });
    out.killcmd = !!o.killcmd;
    return out;
  }

  function hasAny(opts) {
    const n = normalize(opts);
    return Object.keys(n).some(function (k) { return n[k]; });
  }

  function q(s) {
    return "'" + String(s == null ? '' : s).replace(/'/g, "''") + "'";
  }

  function hiveRoot(hive) {
    return hive === 'HKLM' ? 'HKLM:' : 'HKCU:';
  }

  /* 生成「读取当前值」脚本，输出 JSON 给主进程备份 */
  function readScript() {
    const lines = ['$out = @{};'];
    Object.keys(ITEMS).forEach(function (k) {
      const it = ITEMS[k];
      lines.push('$k = ' + q(hiveRoot(it.hive) + '\\' + it.path) + ';');
      lines.push('$v = Get-ItemProperty -Path $k -Name ' + q(it.name) + ' -ErrorAction SilentlyContinue;');
      lines.push('if ($null -ne $v) { $out.' + k + ' = @{ existed = $true; value = [int]($v.' + it.name + ') } }');
      lines.push('else { $out.' + k + ' = @{ existed = $false; value = 0 } }');
    });
    KILL_TOOLS.forEach(function (tool) {
      lines.push('$k = ' + q('HKLM:\\' + IFEO_PATH + '\\' + tool) + ';');
      lines.push('$v = Get-ItemProperty -Path $k -Name Debugger -ErrorAction SilentlyContinue;');
      lines.push('if ($null -ne $v) { $out.kill_' + tool.replace(/\W/g, '_') + ' = @{ existed = $true; value = [string]($v.Debugger) } }');
      lines.push('else { $out.kill_' + tool.replace(/\W/g, '_') + ' = @{ existed = $false; value = "" } }');
    });
    lines.push('$out | ConvertTo-Json -Compress');
    return lines.join('\r\n');
  }

  /* 生成「应用锁定」脚本。blockerExe 是 IFEO 指向的提示器（本程序 exe + --lock-blocked 参数）。 */
  function applyScript(opts, blockerExe) {
    const n = normalize(opts);
    const lines = [];
    Object.keys(ITEMS).forEach(function (k) {
      if (!n[k]) return;
      const it = ITEMS[k];
      lines.push('try { New-Item -Path ' + q(hiveRoot(it.hive) + '\\' + it.path) + ' -Force | Out-Null; '
        + 'Set-ItemProperty -Path ' + q(hiveRoot(it.hive) + '\\' + it.path)
        + ' -Name ' + q(it.name) + ' -Value ' + it.lockValue + ' -Type DWord -Force } catch {}');
    });
    if (n.killcmd && blockerExe) {
      KILL_TOOLS.forEach(function (tool) {
        const key = q('HKLM:\\' + IFEO_PATH + '\\' + tool);
        lines.push('try { New-Item -Path ' + key + ' -Force | Out-Null; '
          + 'Set-ItemProperty -Path ' + key + ' -Name Debugger -Value '
          + q('"' + blockerExe + '" --lock-blocked') + ' -Type String -Force } catch {}');
      });
    }
    return lines.join('\r\n');
  }

  /* 生成「按备份还原」脚本。backup 是 readScript 输出的 JSON 对象。 */
  function restoreScript(backup) {
    const b = backup || {};
    const lines = [];
    Object.keys(ITEMS).forEach(function (k) {
      const it = ITEMS[k];
      const rec = b[k] || {};
      const p = q(hiveRoot(it.hive) + '\\' + it.path);
      if (rec.existed) {
        lines.push('try { Set-ItemProperty -Path ' + p + ' -Name ' + q(it.name)
          + ' -Value ' + (Number(rec.value) || 0) + ' -Type DWord -Force } catch {}');
      } else {
        lines.push('try { Remove-ItemProperty -Path ' + p + ' -Name ' + q(it.name) + ' -ErrorAction SilentlyContinue } catch {}');
      }
    });
    KILL_TOOLS.forEach(function (tool) {
      const tag = 'kill_' + tool.replace(/\W/g, '_');
      const rec = b[tag] || {};
      const key = q('HKLM:\\' + IFEO_PATH + '\\' + tool);
      if (rec.existed) {
        lines.push('try { Set-ItemProperty -Path ' + key + ' -Name Debugger -Value '
          + q(String(rec.value || '')) + ' -Type String -Force } catch {}');
      } else {
        lines.push('try { Remove-ItemProperty -Path ' + key + ' -Name Debugger -ErrorAction SilentlyContinue } catch {}');
        lines.push('try { Remove-Item -Path ' + key + ' -Force -ErrorAction SilentlyContinue } catch {}');
      }
    });
    return lines.join('\r\n');
  }

  return {
    ITEMS: ITEMS,
    KILL_TOOLS: KILL_TOOLS,
    normalize: normalize,
    hasAny: hasAny,
    readScript: readScript,
    applyScript: applyScript,
    restoreScript: restoreScript,
  };
});

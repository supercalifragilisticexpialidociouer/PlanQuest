/* pq-dirguard.js —— 安装目录保护（可选组件，安装时勾选才启用）
 *
 * 只在程序目录写一个标记文件 pq-dirguard.on 表示用户装了这个组件。
 * 主进程启动后：对安装目录做基线快照（文件清单 + 大小），之后每分钟巡检：
 *   - 文件被删 / 改名（旧名字消失、新名字出现）→ 告警 + 堡垒期记违约
 *   - 关键可执行文件被改（大小变化）→ 告警
 * 不装驱动、不锁 NTFS 权限，纯检测 + 告知，用户可随时删标记文件关闭。
 */
'use strict';

(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PQDirGuard = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const MARK = 'pq-dirguard.on';
  const BASE = 'pq-dirguard.baseline.json';
  const KEY_EXT = /\.(exe|dll|js|json|iss|ico|png|webmanifest)$/i;

  function markerPath(installDir) { return require('node:path').join(installDir, MARK); }
  function baselinePath(installDir) { return require('node:path').join(installDir, BASE); }

  function enabled(installDir, fs) {
    try { return fs.existsSync(markerPath(installDir)); } catch (_) { return false; }
  }

  /* 扫描目录：返回 { rel: size }。只收关键扩展名，跳过 node_modules 与标记文件自身。 */
  function scan(installDir, fs, path) {
    const out = {};
    function walk(dir) {
      let names = [];
      try { names = fs.readdirSync(dir); } catch (_) { return; }
      names.forEach(function (n) {
        if (n === MARK || n === BASE || n === 'node_modules' || n === '.git') return;
        const p = path.join(dir, n);
        let st = null;
        try { st = fs.statSync(p); } catch (_) { return; }
        if (st.isDirectory()) walk(p);
        else if (KEY_EXT.test(n)) out[path.relative(installDir, p).replace(/\\/g, '/')] = st.size;
      });
    }
    walk(installDir);
    return out;
  }

  function makeBaseline(installDir, fs, path) {
    const snap = scan(installDir, fs, path);
    try { fs.writeFileSync(baselinePath(installDir), JSON.stringify(snap)); } catch (_) {}
    return snap;
  }

  function loadBaseline(installDir, fs) {
    try { return JSON.parse(fs.readFileSync(baselinePath(installDir), 'utf8')) || {}; } catch (_) { return null; }
  }

  /* 对比：返回 { missing:[{name,size}], changed:[{name,from,to}], added:[name] }
     missing 且伴随 added → 高度疑似「改名」；单独 missing → 删除。 */
  function diff(before, after) {
    const missing = [], changed = [], added = [];
    Object.keys(before).forEach(function (k) {
      if (!(k in after)) missing.push({ name: k, size: before[k] });
      else if (after[k] !== before[k]) changed.push({ name: k, from: before[k], to: after[k] });
    });
    Object.keys(after).forEach(function (k) { if (!(k in before)) added.push(k); });
    return { missing: missing, changed: changed, added: added };
  }

  function reportLine(d) {
    const parts = [];
    if (d.missing.length) {
      const renamed = d.added.length > 0 && d.missing.length === d.added.length;
      parts.push((renamed ? '疑似改名/删除 ' : '文件被删 ') + d.missing.slice(0, 3).map((x) => x.name).join('、')
        + (d.missing.length > 3 ? ' 等 ' + d.missing.length + ' 项' : ''));
    }
    if (d.changed.length) {
      parts.push('文件被改 ' + d.changed.slice(0, 3).map((x) => x.name).join('、')
        + (d.changed.length > 3 ? ' 等 ' + d.changed.length + ' 项' : ''));
    }
    return parts.join('；');
  }

  return {
    MARK: MARK, BASE: BASE,
    markerPath: markerPath, baselinePath: baselinePath,
    enabled: enabled, scan: scan, makeBaseline: makeBaseline,
    loadBaseline: loadBaseline, diff: diff, reportLine: reportLine,
  };
});

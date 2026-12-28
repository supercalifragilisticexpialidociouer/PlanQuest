/* ============================================================================
 * Logo 彩蛋引擎（主进程）
 *
 * 分阶段策略（用户决策）：
 *   首版   策略零（静态基线）+ 策略六（节日静态替换）       —— stage = 'holiday'
 *   二期   策略一（固定 current.ico + 只换内容，两态）      —— stage = 'fixed'
 *   三期   策略三（4–5 帧低帧率定格，失败自动降级）         —— stage = 'frames'
 *   条件   策略四（原生动态图标接口，平台支持才走）         —— stage = 'native'
 *   禁止   策略五（自绘窗口伪装）—— 永久禁用，输入即强制回退 'holiday'
 *
 * 硬约束：
 *   - 降级链路：线上最新 → 本地缓存 → 内置资源 → 系统默认图标，逐级静默，不弹窗、不报错
 *   - 线上资源只做覆盖，不做依赖；版本比对后下载到缓存目录，下次启动生效
 *   - 节日提前 15 天预下载，到日自动切换，过期自动回滚，回滚后缓存保留
 *   - 用户手改快捷方式图标 → 不覆盖；写失败保留旧内容，连续失败 3 次停手
 *   - 低电量/低功耗 → 停动画，只显示静态帧
 *   - 多显示器不同 DPI → 按 DPI 选尺寸；便携版 → 资源放 exe 同级目录
 *   - 手动「重建图标缓存」入口，不自动做系统缓存重建
 * ========================================================================== */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const https = require('node:https');
const http = require('node:http');
const { execFile } = require('node:child_process');
const iconOrnaments = require('./icon-ornaments');
const iconShadow = require('./icon-shadow');
iconOrnaments.setIcoPacker(pngsToIco);
iconShadow.setResolver(resolvePng);

const SIZES = [16, 32, 48, 64, 128, 256];
const PNG_SIG = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
const ALLOWED_STAGES = ['static', 'holiday', 'fixed', 'frames', 'native'];
const MAX_FAILS = 3;
const PREFETCH_DAYS = 15;
const CHECK_INTERVAL_MS = 6 * 3600 * 1000;

let ctx = null;
let onChange = null;
let onFrame = null;
const state = {
  started: false,
  stage: 'holiday',
  enabled: true,
  lowPower: false,
  activeHoliday: null,
  appliedKey: '',
  currentIco: '',
  failCount: 0,
  stoppedByFails: false,
  cacheVersion: '',
  builtinVersion: '',
  remoteBase: '',
  cacheDir: '',
  iconDir: '',
  builtinDir: '',
  rootDir: '',
  stateFile: '',
  manifest: null,
  managedShortcuts: [],
  userCustomShortcuts: [],
  ornaments: [],
  iconOrnamentsOn: true,
  composedDir: '',
  bindDone: false,
  probeTimer: null,
  tickTimer: null,
  shadowTimer: null,
  shadowFrame: 0,
  probeUntil: 0,
  probeRunning: false,
  skin: 'rose',
  shadowEnabled: true,
  checkTimer: null,
  prefetching: false,
  lastCheck: 0,
  lastNotifyAt: 0,
  notifying: false,
  iconStyle: '3d',   // '3d'（立体渐变）| 'flat'（扁平），运行时切换，不刷新页面
};

function log(...a) {
  try { console.log('[logo-egg]', ...a); } catch (_) {}
}

function safeReadJson(p) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (_) { return null; }
}

function safeWriteJson(p, obj) {
  try {
    fs.mkdirSync(path.dirname(p), { recursive: true });
    const tmp = p + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), 'utf8');
    fs.renameSync(tmp, p);
    return true;
  } catch (_) { return false; }
}

function validPng(p) {
  try {
    const st = fs.statSync(p);
    if (st.size < 64) return false;
    const fd = fs.openSync(p, 'r');
    const buf = Buffer.alloc(8);
    fs.readSync(fd, buf, 0, 8, 0);
    fs.closeSync(fd);
    return buf.equals(PNG_SIG);
  } catch (_) { return false; }
}

function removeIfCorrupt(p) {
  try {
    if (!fs.existsSync(p)) return false;
    if (!validPng(p)) { fs.unlinkSync(p); return true; }
  } catch (_) {}
  return false;
}

/* 原生 Shell 图标变更通知（SHCNE_UPDATEITEM + SHCNF_PATHW）：
   只通知 current.ico 这一个文件重绘，不刷系统图标缓存、不发 SHCNE_ASSOCCHANGED 全局广播。
   Windows 桌面快捷方式没有逐帧动画接口，这是 Shell 官方的单项图标更新 API；
   托盘与任务栏窗口图标则由主进程用 Electron 原生 Tray.setImage / win.setIcon 逐帧驱动。
   用 Python ctypes 调用，避免 PowerShell Add-Type 被安全策略拦截导致动画完全不可见。 */
const SHCHANGE_PY = (p) =>
  "import ctypes,sys\n" +
  "s=ctypes.windll.shell32\n" +
  "s.SHChangeNotify.argtypes=[ctypes.c_long,ctypes.c_uint,ctypes.c_wchar_p,ctypes.c_void_p]\n" +
  "s.SHChangeNotify(0x00002000,0x0005,sys.argv[1],None)\n";
function notifyIconRefresh(force) {
  const now = Date.now();
  if (!force && (state.notifying || now - state.lastNotifyAt < 110)) return;
  if (!state.currentIco || !fs.existsSync(state.currentIco)) return;
  state.lastNotifyAt = now;
  state.notifying = true;
  try {
    const py = process.env.PYTHON || 'python.exe';
    execFile(py, ['-c', SHCHANGE_PY(), state.currentIco], { windowsHide: true, timeout: 4000 }, () => {
      state.notifying = false;
    });
  } catch (_) { state.notifying = false; }
}

/** 纯 Node 把 PNG 帧打包成多尺寸 .ico（Vista+ 支持 PNG 压缩条目） */
function pngsToIco(bySize) {
  const sizes = Object.keys(bySize).map(Number).filter((s) => SIZES.includes(s)).sort((a, b) => a - b);
  if (!sizes.length) return null;
  const header = Buffer.alloc(6 + 16 * sizes.length);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(sizes.length, 4);
  let offset = header.length;
  sizes.forEach((s, i) => {
    const buf = bySize[s];
    const e = 6 + i * 16;
    header[e] = s >= 256 ? 0 : s;
    header[e + 1] = s >= 256 ? 0 : s;
    header[e + 2] = 0;
    header[e + 3] = 0;
    header.writeUInt16LE(1, e + 4);
    header.writeUInt16LE(32, e + 6);
    header.writeUInt32LE(buf.length, e + 8);
    header.writeUInt32LE(offset, e + 12);
    offset += buf.length;
  });
  return Buffer.concat([header, ...sizes.map((s) => bySize[s])]);
}

/** 降级链：缓存（线上覆盖）→ 内置 → 系统默认 */
function resolvePng(rel) {
  if (state.iconStyle === 'flat' && /^(bases|holiday)\//.test(rel)) {
    const f = path.join(state.builtinDir, 'styles', 'flat', rel);
    if (validPng(f)) return f;
  }
  const c = path.join(state.cacheDir, rel);
  if (validPng(c)) return c;
  const b = path.join(state.builtinDir, rel);
  if (validPng(b)) return b;
  return null;
}

function buildIcoForSet(patternFn) {
  const bySize = {};
  for (const s of SIZES) {
    const p = resolvePng(patternFn(s));
    if (p) bySize[s] = fs.readFileSync(p);
  }
  let ico = pngsToIco(bySize);
  if (!ico) {
    // 最后兜底：系统默认图标，静默降级
    const fallbacks = [
      path.join(state.builtinDir, 'default', '256.png'),
      path.join(path.dirname(state.builtinDir), 'icon-app.ico'),
    ];
    for (const f of fallbacks) {
      try {
        if (f.endsWith('.ico')) return fs.readFileSync(f);
        const buf = fs.readFileSync(f);
        ico = pngsToIco({ 256: buf });
        if (ico) return ico;
      } catch (_) {}
    }
  }
  return ico;
}

function writeCurrentIco(key, patternFn) {
  if (state.stoppedByFails || !key) return false;
  const ornKey = state.iconOrnamentsOn ? state.ornaments.join(',') : '';
  const fullKey = key + '|orn:' + ornKey;
  if (fullKey === state.appliedKey && fs.existsSync(state.currentIco)) return true;
  let ico;
  try {
    if (ornKey && state.composedDir) {
      const composed = iconOrnaments.buildOrnamentIco((s) => resolvePng(patternFn(s)), state.ornaments, state.composedDir);
      ico = composed ? fs.readFileSync(composed.ico) : buildIcoForSet(patternFn);
    } else ico = buildIcoForSet(patternFn);
  } catch (_) { ico = null; }
  if (!ico) return false;
  try {
    fs.mkdirSync(path.dirname(state.currentIco), { recursive: true });
    const tmp = state.currentIco + '.tmp';
    fs.writeFileSync(tmp, ico);
    try { fs.renameSync(tmp, state.currentIco); }
    catch (_) { fs.writeFileSync(state.currentIco, ico); } // Windows 可能被 Explorer 锁住
    try { fs.unlinkSync(tmp); } catch (_) {}
    state.appliedKey = fullKey;
    state.failCount = 0;
    notifyIconRefresh();
    return true;
  } catch (_) {
    // 写失败保持旧内容；连续失败 3 次停手
    state.failCount++;
    if (state.failCount >= MAX_FAILS) {
      state.stoppedByFails = true;
      log('连续失败 3 次，停止图标替换（保留旧内容）');
      persistState();
    }
    return false;
  }
}

/* ---------- 3D 阿刺人影动态图标（皮肤对应 + 探头联动） ---------- */
function readShadowCfg() {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(ctx.app.getPath('userData'), 'assistant.json'), 'utf8')) || {};
    return j.iconShadow || {};
  } catch (_) { return {}; }
}

function shadowActive() {
  /* 常态与节日统一走同一套动态图标机制：
     idle 常闭无缝（返回原底图）、home 淡影无缝、probe 才开细缝慢慢探头。
     默认态也必须启用，否则单击桌面图标不会触发阿刺探头。 */
  return state.started && state.enabled && !state.lowPower &&
    state.shadowEnabled !== false;
}

/** 用当前皮肤对应的 3D 渲染帧合成有人态图标（门缝光 + 背景人影） */
function writeShadowIco() {
  if (state.stoppedByFails || !shadowActive()) return false;
  const disk = readShadowCfg();
  /* 探头态只由本进程实际在播的动画驱动，绝不回读 assistant.json 的 probe 回写值，
     否则 onChange→probe:true→phase=probe→onChange 不再触发，会造成门缝永久卡住。 */
  const probe = state.probeRunning || Date.now() < state.probeUntil;
  const skin = disk.skin || state.skin || 'rose';
  const frame = state.shadowFrame % iconShadow.FRAMES;
  const baseKey = state.activeHoliday || 'default';
  /* 阿刺已钻进图标（home=true）→ 显示 3D 影子；平时（home=false）→ 常闭无缝 */
  const phase = probe ? 'probe' : (disk.home ? 'home' : 'idle');
  const key = 'shadow:' + baseKey + '|' + skin + '|' + phase + '|' + (phase === 'idle' ? 0 : frame);
  if (key === state.appliedKey && fs.existsSync(state.currentIco)) return true;
  const ico = iconShadow.buildFrameIco(baseKey, skin, phase, frame, pngsToIco);
  if (!ico) return false;
  try {
    fs.mkdirSync(path.dirname(state.currentIco), { recursive: true });
    const tmp = state.currentIco + '.tmp';
    fs.writeFileSync(tmp, ico);
    try { fs.renameSync(tmp, state.currentIco); }
    catch (_) { fs.writeFileSync(state.currentIco, ico); }
    try { fs.unlinkSync(tmp); } catch (_) {}
    state.appliedKey = key;
    state.failCount = 0;
    notifyIconRefresh();
    if (phase !== state.lastPhase) {
      state.lastPhase = phase;
      try { if (onChange) onChange(state.activeHoliday, state.currentIco, phase); } catch (_) {}
    }
    return true;
  } catch (_) {
    state.failCount++;
    if (state.failCount >= MAX_FAILS) { state.stoppedByFails = true; persistState(); }
    return false;
  }
}

/** 把运行时合成的 3D 探头帧直接写进 current.ico */
function writeProbeFrameIco(baseKey, skin, frame, mode) {
  if (state.stoppedByFails) return false;
  const packer = (bySize) => {
    const sizes = Object.keys(bySize).map(Number).filter((s) => SIZES.includes(s)).sort((a, b) => a - b);
    if (!sizes.length) return null;
    const header = Buffer.alloc(6 + 16 * sizes.length);
    header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(sizes.length, 4);
    let offset = header.length;
    sizes.forEach((s, i) => {
      const buf = bySize[s], e = 6 + i * 16;
      header[e] = s >= 256 ? 0 : s; header[e + 1] = s >= 256 ? 0 : s;
      header.writeUInt16LE(1, e + 4); header.writeUInt16LE(32, e + 6);
      header.writeUInt32LE(buf.length, e + 8); header.writeUInt32LE(offset, e + 12);
      offset += buf.length;
    });
    return Buffer.concat([header, ...sizes.map((s) => bySize[s])]);
  };
  const ico = iconShadow.buildProbeFrameIco(baseKey, skin, frame, packer, baseKey, mode);
  if (!ico) return false;
  try {
    fs.mkdirSync(path.dirname(state.currentIco), { recursive: true });
    const tmp = state.currentIco + '.tmp';
    fs.writeFileSync(tmp, ico);
    try { fs.renameSync(tmp, state.currentIco); }
    catch (_) { fs.writeFileSync(state.currentIco, ico); }
    try { fs.unlinkSync(tmp); } catch (_) {}
    state.appliedKey = 'probe:' + baseKey + '|' + skin + '|' + (mode || 'peek') + '|' + frame;
    state.failCount = 0;
    notifyIconRefresh();
    /* 逐帧走原生动态图标 API：托盘 Tray.setImage / 任务栏窗口 setIcon，
       不再靠整体刷新页面或重建图标缓存切换图标。 */
    try { if (onFrame) onFrame(state.activeHoliday, state.currentIco, 'probe'); } catch (_) {}
    return true;
  } catch (_) {
    state.failCount++;
    if (state.failCount >= MAX_FAILS) { state.stoppedByFails = true; persistState(); }
    return false;
  }
}

function startShadowTimer() {
  if (state.shadowTimer) return;
  state.shadowTimer = setInterval(() => {
    if (!shadowActive() || Date.now() < state.probeUntil) return;
    const disk = readShadowCfg();
    /* 平时常闭：底图就是节日图标，无门缝无人影；探头或在家人影时才逐帧刷新 */
    if (!disk.probe && !disk.home) return;
    state.shadowFrame = (state.shadowFrame + 1) % iconShadow.FRAMES;
    writeShadowIco();
  }, 180);
  state.shadowTimer.unref?.();
}

function stopShadowTimer() {
  if (state.shadowTimer) { clearInterval(state.shadowTimer); state.shadowTimer = null; }
}

/* ---------- 日期与节日 ---------- */

function mmdd(date) {
  return String(date.getMonth() + 1).padStart(2, '0') + '-' + String(date.getDate()).padStart(2, '0');
}

function inRange(mmddStr, start, end, days) {
  if (mmddStr >= start && mmddStr <= end) return true;
  // 跨年区间（如 12-24 ~ 01-03）
  if (start > end && (mmddStr >= start || mmddStr <= end)) return true;
  if (days) {
    const [sm, sd] = start.split('-').map(Number);
    const base = new Date(new Date().getFullYear(), sm - 1, sd);
    for (let i = 1; i < days; i++) {
      const t = new Date(base.getTime() + i * 86400000);
      if (mmdd(t) === mmddStr) return true;
    }
  }
  return false;
}

function birthdayMd() {
  try { return String((ctx.getBirthday && ctx.getBirthday()) || '').slice(5, 10); } catch (_) { return ''; }
}

function activeHoliday(date) {
  const list = (state.manifest && state.manifest.holidays) || [];
  const today = mmdd(date);
  const bday = birthdayMd();
  // 生日优先
  for (const h of list) {
    if (h.dynamic === 'birthday' && bday && today === bday) return h;
  }
  for (const h of list) {
    if (h.dynamic || !h.start || !h.end) continue;
    if (inRange(today, h.start, h.end)) return h;
  }
  return null;
}

function holidayStartMd(h, date) {
  if (h.dynamic === 'birthday') return birthdayMd();
  return h.start;
}

/** 距离节日开始还有几天（0 = 今天，负数 = 已过期） */
function daysUntil(startMd, date) {
  if (!/^\d{2}-\d{2}$/.test(startMd || '')) return 999;
  const [m, d] = startMd.split('-').map(Number);
  const year = date.getFullYear();
  let target = new Date(year, m - 1, d);
  const today = new Date(year, date.getMonth(), date.getDate());
  if (target < today) target = new Date(year + 1, m - 1, d);
  return Math.round((target - today) / 86400000);
}

/* ---------- 在线更新（非阻塞，失败静默） ---------- */

function fetchText(url, redirects = 0) {
  return new Promise((resolve, reject) => {
    if (redirects > 3) return reject(new Error('too many redirects'));
    let u;
    try { u = new URL(url); } catch (_) { return reject(new Error('bad url')); }
    const mod = u.protocol === 'https:' ? https : http;
    const req = mod.get(u, {
      timeout: 8000,
      headers: { 'User-Agent': 'BestirDawn-LogoEgg/1.0' },
    }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        return resolve(fetchText(new URL(res.headers.location, u).href, redirects + 1));
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error('HTTP ' + res.statusCode)); }
      const chunks = [];
      res.on('data', (c) => {
        chunks.push(c);
        if (Buffer.concat(chunks).length > 2 * 1024 * 1024) req.destroy();
      });
      res.on('end', () => resolve(Buffer.concat(chunks)));
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

function downloadToCache(rel) {
  return fetchText(state.remoteBase + '/' + rel).then((buf) => {
    if (rel.endsWith('.png') && !(buf.length > 64 && buf.slice(0, 8).equals(PNG_SIG))) {
      throw new Error('bad png');
    }
    const dst = path.join(state.cacheDir, rel);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    const tmp = dst + '.tmp';
    fs.writeFileSync(tmp, buf);
    fs.renameSync(tmp, dst);
    return true;
  }).catch(() => false);
}

/** 扫描缓存目录，损坏文件自动删除并回落内置资源 */
function cleanCorruptCache() {
  let removed = 0;
  const walk = (dir) => {
    try {
      for (const f of fs.readdirSync(dir)) {
        const p = path.join(dir, f);
        const st = fs.statSync(p);
        if (st.isDirectory()) walk(p);
        else if (f.endsWith('.png') && removeIfCorrupt(p)) removed++;
      }
    } catch (_) {}
  };
  walk(state.cacheDir);
  return removed;
}

async function prefetchHolidays() {
  if (state.prefetching || !state.manifest || !state.remoteBase) return;
  state.prefetching = true;
  try {
    const now = new Date();
    const list = state.manifest.holidays || [];
    for (const h of list) {
      const startMd = holidayStartMd(h, now);
      const left = daysUntil(startMd, now);
      // 提前 15 天开始检查并下载；回滚后资源保留在缓存，不删除
      if (left > PREFETCH_DAYS || left < 0) continue;
      const rel = (h.path || '').replace('{size}', '256');
      if (!rel) continue;
      const cached = path.join(state.cacheDir, rel);
      if (validPng(cached)) continue;
      await downloadToCache(rel);
      // 顺带补齐该节日其余尺寸
      for (const s of SIZES) {
        if (s === 256) continue;
        const r = (h.path || '').replace('{size}', String(s));
        if (!validPng(path.join(state.cacheDir, r))) await downloadToCache(r);
      }
    }
  } finally {
    state.prefetching = false;
  }
}

async function checkRemote() {
  if (!state.remoteBase || Date.now() - state.lastCheck < CHECK_INTERVAL_MS) return;
  state.lastCheck = Date.now();
  let text;
  try { text = await fetchText(state.remoteBase + '/manifest.json', 0); } catch (_) { return; }
  let remote;
  try { remote = JSON.parse(text.toString('utf8')); } catch (_) { return; }
  if (!remote || !remote.version || remote.version === state.remoteVersion) return;
  // 下载到缓存目录，下次启动生效（本次只更新缓存，不打断当前已应用图标）
  let ok = 0;
  const rels = [];
  for (const s of SIZES) rels.push(`default/${s}.png`);
  for (const h of remote.holidays || []) {
    for (const s of SIZES) rels.push((h.path || '').replace('{size}', String(s)));
  }
  const uniq = [...new Set(rels.filter(Boolean))].slice(0, 120);
  for (const rel of uniq) {
    if (await downloadToCache(rel)) ok++;
  }
  if (ok > 0) {
    safeWriteJson(path.join(state.cacheDir, 'manifest.json'), remote);
    state.remoteVersion = remote.version;
    state.cacheVersion = remote.version;
    log('线上资源已缓存 v' + remote.version + '（' + ok + ' 个文件，下次启动生效）');
  }
  persistState();
}

/* ---------- 策略五禁用 / 策略四平台门控 ---------- */

function normalizeStage(want) {
  if (want === 'fake-window' || want === '5' || want === 'window') return 'holiday'; // 永不做
  if (want === 'native' || want === '4') {
    // 当前平台无稳定原生动态图标接口 → 静默回退首版策略
    return 'holiday';
  }
  if (want === 'frames' || want === '3') return 'frames';
  if (want === 'fixed' || want === '1') return 'fixed';
  if (want === 'static' || want === '0') return 'static';
  return 'holiday'; // 首版默认：策略零 + 策略六
}

/* ---------- 快捷方式图标（固定 current.ico，尊重用户手改） ---------- */

function lnkIconLocation(lnkPath) {
  try {
    const buf = fs.readFileSync(lnkPath);
    if (buf.length < 76 || buf.readUInt32LE(0) !== 0x0000004c) return null;
    const flags = buf.readUInt32LE(20);
    let p = 76;
    if (flags & 0x0001) p += 2 + buf.readUInt16LE(p);
    if (flags & 0x0002) p += buf.readUInt32LE(p);
    if (p > buf.length) return null;
    let icon = '';
    for (const bit of [0x0004, 0x0008, 0x0010, 0x0020, 0x0040]) {
      if (!(flags & bit)) continue;
      if (p + 2 > buf.length) return null;
      const cc = buf.readUInt16LE(p);
      if (bit === 0x0040) icon = buf.slice(p + 2, p + 2 + cc * 2).toString('utf16le');
      p += 2 + cc * 2;
    }
    return icon;
  } catch (_) { return null; }
}

function desktopLnks() {
  const out = [];
  try {
    const desk = ctx.app.getPath('desktop');
    for (const f of fs.readdirSync(desk)) {
      if (/\.lnk$/i.test(f) && /^(bestirdawn|bestirdawn)/i.test(f)) out.push(path.join(desk, f));
    }
  } catch (_) {}
  /* 任务栏固定图标也是 .lnk，同样指向 current.ico，探头动画才能在任务栏出现 */
  try {
    const pin = path.join(process.env.APPDATA || '', 'Microsoft', 'Internet Explorer', 'Quick Launch', 'User Pinned', 'TaskBar');
    for (const f of fs.readdirSync(pin)) {
      if (/\.lnk$/i.test(f) && /bestirdawn/i.test(f)) out.push(path.join(pin, f));
    }
  } catch (_) {}
  return out;
}

function normIconPath(s) {
  return String(s || '').trim().replace(/^["']|["']$/g, '').replace(/\//g, '\\')
    .replace(/%userprofile%/gi, (process.env.USERPROFILE || '').replace(/\//g, '\\'))
    .replace(/\\+/g, '\\').replace(/,0$/i, '').toLowerCase();
}
function isDefaultIconLocation(icon, exe) {
  if (!icon) return true;
  const s = String(icon);
  if (/current\.ico/i.test(s)) return true;
  if (/icon-app\.ico|assets[/\\]logo[/\\]default|ind-ico|ind-frames/i.test(s)) return true;
  const bare = s.replace(/,0$/i, '');
  if (exe && normIconPath(bare) === normIconPath(exe)) return true;
  /* Windows .lnk 的 IconLocation 允许省略 ",0"（默认索引 0）；
     旧版只认带 ,0 的形式，会把系统默认图标误判成「用户手改」而永久跳过绑定。 */
  if (/bestirdawn\.exe|electron\.exe/i.test(bare) && !/\.(ico|png|bmp)$/i.test(bare)) return true;
  return false;
}

function psEncoded(script) {
  return new Promise((resolve) => {
    try {
      const b64 = Buffer.from(script, 'utf16le').toString('base64');
      execFile('powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', b64],
        { windowsHide: true, timeout: 15000 },
        (err) => resolve(!err));
    } catch (_) { resolve(false); }
  });
}

async function rewriteLnkIcon(lnkPath, iconSpec) {
  const ps =
    `$ws = New-Object -ComObject WScript.Shell; ` +
    `$lnk = $ws.CreateShortcut('${lnkPath.replace(/'/g, "''")}'); ` +
    `$lnk.IconLocation = '${iconSpec.replace(/'/g, "''")}'; ` +
    `$lnk.Save()`;
  return psEncoded(ps);
}

async function bindShortcuts() {
  if (state.stoppedByFails || state.bindDone || state.stage === 'static' || !state.enabled) return;
  state.bindDone = true;
  const exe = (ctx.getExePath && ctx.getExePath()) || process.execPath;
  const managedIcon = state.currentIco + ',0';
  const managed = [];
  const custom = [];
  for (const lnk of desktopLnks()) {
    const icon = lnkIconLocation(lnk);
    if (icon && /current\.ico/i.test(icon)) { managed.push(lnk); continue; }
    if (!isDefaultIconLocation(icon, exe)) { custom.push(lnk); continue; } // 用户手改，尊重
    const ok = await rewriteLnkIcon(lnk, managedIcon);
    if (ok) {
      managed.push(lnk);
      state.failCount = 0;
    } else {
      state.failCount++;
      if (state.failCount >= MAX_FAILS) { state.stoppedByFails = true; break; }
    }
  }
  state.managedShortcuts = managed;
  state.userCustomShortcuts = custom;
  persistState();
  if (custom.length) log('尊重 ' + custom.length + ' 个用户自定义快捷方式图标，未覆盖');
}

/* ---------- 应用当前策略 ---------- */

function applyStaticOrHoliday() {
  const h = state.enabled && state.stage !== 'static' ? activeHoliday(new Date()) : null;
  state.activeHoliday = h ? h.id : null;
  const disk = readShadowCfg();
  /* 探头态 / 在家影子 / 平时常闭：统一走 3D 合成器（idle 直接返回原底图，无缝） */
  if (shadowActive()) {
    writeShadowIco();
    startShadowTimer();
    return;
  }
  stopShadowTimer();
  /* 非节日：恢复原图标，完全不动；节日空屋态：√ 原底图 */
  const key = h ? 'holiday:' + h.id + ':empty' : 'default';
  const pattern = h
    ? (s) => `holiday/${h.id}-empty-${s}.png`
    : (s) => `default/${s}.png`;
  writeCurrentIco(key, pattern);
  if (state.lastPhase !== 'idle') {
    state.lastPhase = 'idle';
    try { if (onChange) onChange(state.activeHoliday, getCurrentIconPng(), 'idle'); } catch (_) {}
  }
}

/** 当前生效的底色 PNG 路径（供任务栏/窗口图标复用，与快捷方式保持同一套换装） */
function getCurrentIconPng(size) {
  const s = size || 256;
  const disk = readShadowCfg();
  if (shadowActive() && disk.home !== false && state.currentIco) {
    const skin = disk.skin || state.skin || 'rose';
    const probe = state.probeRunning || Date.now() < state.probeUntil;
    const frame = state.shadowFrame % iconShadow.FRAMES;
    const phase = probe ? 'probe' : (disk.home ? 'home' : 'idle');
    const png = iconShadow.buildFramePng(state.activeHoliday || 'default', skin, phase, frame, s);
    if (png) {
      try {
        const p = path.join(state.iconDir, 'shadow-current-' + s + '.png');
        fs.writeFileSync(p, png);
        return p;
      } catch (_) {}
    }
  }
  if (state.iconOrnamentsOn && state.ornaments.length && state.composedDir) {
    const c = path.join(state.composedDir, 'ornament-' + s + '.png');
    if (validPng(c)) return c;
  }
  const h = activeHoliday(new Date());
  return resolvePng(h ? (h.path || '').replace('{size}', String(s)) : `default/${s}.png`);
}

function probeHoldActive() {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(ctx.app.getPath('userData'), 'assistant.json'), 'utf8')) || {};
    return Number(j.probeHoldUntil || 0) > Date.now();
  } catch (_) { return false; }
}

/* 随机探头在桌面图标与任务栏图标之间随机选一个（任务栏约占 1/3），
   把选中的锚点写进 assistant.json.probeAnchor，供抓取层准确覆盖探头位置。 */
function pickProbeAnchor() {
  try {
    const cfgPath = path.join(ctx.app.getPath('userData'), 'assistant.json');
    const j = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) || {};
    const list = Array.isArray(j.iconAnchors) ? j.iconAnchors : [];
    if (!list.length) return null;
    const desk = list.filter((a) => a.kind === 'desktop');
    const task = list.filter((a) => a.kind === 'taskbar');
    const pool = (desk.length && task.length && Math.random() < 0.35) ? task : (desk.length ? desk : task);
    if (!pool.length) return null;
    const a = pool[Math.floor(Math.random() * pool.length)];
    j.probeAnchor = { kind: a.kind || 'desktop', name: a.name || '' };
    fs.writeFileSync(cfgPath, JSON.stringify(j), 'utf8');
    return a;
  } catch (_) { return null; }
}

function playProbe(mode, anchor) {
  if (state.stoppedByFails || !state.enabled) return;
  /* 低功耗只抑制随机探头；单击/钻进/钻出等显式交互照常播放动画 */
  const act0 = mode === 'enter' || mode === 'exit' ? mode : 'peek';
  if (state.lowPower && act0 === 'peek') return;
  if (anchor) {
    /* 单击指定图标时把探头锚点钉在被点的那个图标上，抓取层才不会飘到别的图标 */
    try {
      const p = path.join(ctx.app.getPath('userData'), 'assistant.json');
      const j = JSON.parse(fs.readFileSync(p, 'utf8')) || {};
      j.probeAnchor = { kind: anchor.kind || 'desktop', name: anchor.name || '' };
      fs.writeFileSync(p, JSON.stringify(j), 'utf8');
    } catch (_) {}
  } else if (act0 === 'peek') pickProbeAnchor();
  if (state.probeTimer) clearTimeout(state.probeTimer);
  const act = mode === 'enter' || mode === 'exit' ? mode : 'peek';
  state.probeMode = act;
  const key = state.activeHoliday || 'default';
  /* 探头/进出：图标本体常闭不动；透明浮层按参考视频逐帧从右缘后面慢慢侧身探出/缩回，
     暖光晕即「打开门」。探头前 1.0s 静止，随后 1.7s 探出并停住；进出约 2.1s。 */
  const seq = act === 'peek'
    ? [
        { f: 1, ms: 1000 },
        { f: 12, ms: 3000 },
      ]
    : [{ f: 1, ms: 2080 }];
  function writeProbeCmd(actName) {
    try {
      const p = path.join(ctx.app.getPath('userData'), 'assistant.json');
      const d = JSON.parse(fs.readFileSync(p, 'utf8')) || {};
      d.cmd = { t: Date.now() + Math.random(), act: actName };
      fs.writeFileSync(p, JSON.stringify(d), 'utf8');
    } catch (_) {}
  }
  function finishProbe() {
    state.probeRunning = false;
    state.probeUntil = 0;
    if (act === 'peek') writeProbeCmd('probeGrabEnd');
    try { if (ctx.setProbeFlag) ctx.setProbeFlag(false); } catch (_) {}
    applyStaticOrHoliday();
  }
  state.probeRunning = true;
  state.probeUntil = Date.now() + (act === 'peek' ? 5600 : 2300);
  if (act === 'peek') writeProbeCmd('probeGrab');
  try { if (ctx.setProbeFlag) ctx.setProbeFlag(true); } catch (_) {}
  let i = 0;
  const step = () => {
    if (i >= seq.length) {
      finishProbe();
      return;
    }
    const cur = seq[i++];
    const disk = readShadowCfg();
    const skin = disk.skin || state.skin || 'rose';
    if (shadowActive()) {
      writeProbeFrameIco(key, skin, cur.f, act);
    } else {
      const old = (s) => `probe/${key}-f04-${s}.png`;
      writeCurrentIco('probe-hold', old);
    }
    if (state.lastPhase !== 'probe') {
      state.lastPhase = 'probe';
      try { if (onChange) onChange(state.activeHoliday, getCurrentIconPng(), 'probe'); } catch (_) {}
    }
    if (cur.f === 12 && act === 'peek') {
      /* 探头停住：等被发现，被指着/抓着最多延到 6s，让用户来得及把头拽出来 */
      const t0 = Date.now();
      const keep = () => {
        const el = Date.now() - t0;
        if (el < 1800 || (el < 6000 && probeHoldActive())) state.probeTimer = setTimeout(keep, 100);
        else { state.probeTimer = null; finishProbe(); }
      };
      state.probeTimer = setTimeout(keep, 1200);
      return;
    }
    state.probeTimer = setTimeout(step, cur.ms);
  };
  step();
}

function probeCooldownLeft() {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(ctx.app.getPath('userData'), 'assistant.json'), 'utf8')) || {};
    return Math.max(0, Number(j.iconCooldownUntil) - Date.now());
  } catch (_) { return 0; }
}

/* 随机探头前提：悬浮助手没显示（在家/隐藏）且主窗最小化或关闭。
   主窗可见或悬浮助手正在桌面显示时不打扰，避免凭空冒出第二个阿刺。 */
function probeEligible() {
  if (!state.enabled || state.shadowEnabled === false || state.stoppedByFails) return false;
  try {
    const j = JSON.parse(fs.readFileSync(path.join(ctx.app.getPath('userData'), 'assistant.json'), 'utf8')) || {};
    if (j.mainVisible === true) return false;
    if (j.hidden === false && j.iconInHome !== true) return false;
    if (j.iconShadow && j.iconShadow.probe === true) return false;
    return true;
  } catch (_) { return false; }
}
let probeSchedule = null;
function scheduleProbe(first) {
  if (probeSchedule) clearTimeout(probeSchedule);
  let delay = first ? 8000 : (60 * 1000 + Math.round(Math.random() * 60 * 1000));
  if (state.lowPower) delay = Math.max(delay, 120000);
  const left = probeCooldownLeft();
  if (left > delay) delay = left;
  probeSchedule = setTimeout(() => {
    probeSchedule = null;
    if (probeCooldownLeft() > 0 || !probeEligible()) { scheduleProbe(false); return; }
    try { playProbe(); } catch (_) {}
    scheduleProbe(false);
  }, delay);
  probeSchedule.unref?.();
}

function tick() {
  try {
    if (state.stage === 'frames' && state.failCount >= MAX_FAILS) {
      state.stage = 'fixed'; // 三期失败自动退回策略一
      persistState();
    }
    // 节日自动切换 / 过期自动回滚（每 60s 检查一次）
    const h = state.enabled && state.stage !== 'static' ? activeHoliday(new Date()) : null;
    const id = h ? h.id : null;
    if (id !== state.activeHoliday || !state.appliedKey) {
      applyStaticOrHoliday();
      if (state.bindDone === false) bindShortcuts();
    }
    // 提前 15 天预下载节日资源（后台，不阻塞）
    if (!state.prefetching && Date.now() - (state.lastPrefetch || 0) > 3600000) {
      state.lastPrefetch = Date.now();
      prefetchHolidays().catch(() => {});
    }
  } catch (_) { /* 任何异常都静默，绝不弹窗 */ }
}

function persistState() {
  safeWriteJson(state.stateFile, {
    version: state.cacheVersion,
    remoteVersion: state.remoteVersion,
    managedShortcuts: state.managedShortcuts,
    userCustomShortcuts: state.userCustomShortcuts,
    ornaments: state.ornaments,
    iconOrnamentsOn: state.iconOrnamentsOn,
    failCount: state.failCount,
    stoppedByFails: state.stoppedByFails,
    lastCheck: state.lastCheck,
  });
}

/* ---------- 对外接口 ---------- */

function start(options) {
  if (state.started) return status();
  ctx = options || {};
  onChange = ctx.onChange || null;
  onFrame = ctx.onFrame || null;
  const app = ctx.app;
  state.started = true;

  const appData = app.getPath('appData');
  const exeDir = path.dirname(process.execPath);
  const portable = !!app.isPackaged && (
    !!process.env.PORTABLE_EXECUTABLE_DIR ||
    !/program files|appdata[/\\]local[/\\]programs/i.test(exeDir)
  );
  // 便携版：资源放 exe 同级目录；安装版：%AppData%/BestirDawn
  state.rootDir = portable ? path.join(exeDir, 'BestirDawn-data') : path.join(appData, 'BestirDawn');
  state.cacheDir = path.join(state.rootDir, 'cache', 'logo');
  state.iconDir = portable ? path.join(exeDir, 'icons') : path.join(appData, 'BestirDawn', 'icons');
  /* 使用独立文件名，避免 Windows Explorer 对同名 .ico 的旧图标缓存顽固不刷新 */
  state.currentIco = path.join(state.iconDir, 'curren2.ico');
  state.composedDir = path.join(state.iconDir, 'ornaments');
  state.composedDir = path.join(state.iconDir, 'ornaments');
  state.stateFile = path.join(state.rootDir, 'logo-egg-state.json');

  const candidates = [
    app.isPackaged ? path.join(process.resourcesPath, 'assets', 'logo') : '',
    path.join(__dirname, '..', 'assets', 'logo'),
    path.join(exeDir, 'assets', 'logo'),
  ].filter(Boolean);
  state.builtinDir = candidates.find((d) => fs.existsSync(path.join(d, 'manifest.json'))) || candidates[0];

  state.manifest = safeReadJson(path.join(state.builtinDir, 'manifest.json')) || { version: '0', holidays: [], sizes: SIZES };
  state.builtinVersion = state.manifest.version || '0';
  const cachedManifest = safeReadJson(path.join(state.cacheDir, 'manifest.json'));
  state.cacheVersion = (cachedManifest && cachedManifest.version) || state.builtinVersion;
  // 线上/缓存 manifest 只覆盖 holiday 列表与版本号，资源仍走降级链
  if (cachedManifest && cachedManifest.version && cachedManifest.version !== state.builtinVersion) {
    /* 内置版本升级（如 1.0.0 贴纸 → 1.1.0 换底色）：淘汰旧节日缓存，避免旧贴纸覆盖新装 */
    try {
      const dir = path.join(state.cacheDir, 'holiday');
      if (fs.existsSync(dir)) for (const f of fs.readdirSync(dir)) fs.unlinkSync(path.join(dir, f));
    } catch (_) {}
    state.manifest = Object.assign({}, state.manifest, cachedManifest, {
      remoteBase: state.manifest.remoteBase,
    });
  }
  state.remoteBase = state.manifest.remoteBase || '';
  state.stage = normalizeStage(ctx.getStage && ctx.getStage());
  state.enabled = ctx.getEnabled ? !!ctx.getEnabled() : true;
  state.lowPower = ctx.getLowPower ? !!ctx.getLowPower() : false;
  state.shadowEnabled = ctx.getShadowEnabled ? !!ctx.getShadowEnabled() : true;
  state.skin = (ctx.getSkin && ctx.getSkin()) || 'rose';
  state.appliedKey = '';
  iconShadow.clearCache();

  const saved = safeReadJson(state.stateFile) || {};
  state.ornaments = iconOrnaments.normalizeOrnaments(saved.ornaments);
  state.iconOrnamentsOn = saved.iconOrnamentsOn !== false;
  state.remoteVersion = saved.remoteVersion || '';
  state.managedShortcuts = Array.isArray(saved.managedShortcuts) ? saved.managedShortcuts : [];
  state.userCustomShortcuts = Array.isArray(saved.userCustomShortcuts) ? saved.userCustomShortcuts : [];
  /* 修复旧版把「无 ,0 的默认 exe 图标」误记为自定义图标：重新逐个核验，
     确认是默认图标的就放回待绑定列表，保证节日 current.ico 真正生效。 */
  if (state.userCustomShortcuts.length) {
    const exePath = (ctx.getExePath && ctx.getExePath()) || process.execPath;
    const falseCustom = state.userCustomShortcuts.filter((lnk) =>
      isDefaultIconLocation(lnkIconLocation(lnk), exePath));
    if (falseCustom.length) {
      state.userCustomShortcuts = state.userCustomShortcuts.filter((lnk) => !falseCustom.includes(lnk));
      log('纠正 ' + falseCustom.length + ' 个被误判的默认图标快捷方式，重新绑定 current.ico');
    }
  }
  state.bindDone = false;
  state.failCount = Number(saved.failCount) || 0;
  state.stoppedByFails = !!saved.stoppedByFails;
  state.lastCheck = Number(saved.lastCheck) || 0;

  const removed = cleanCorruptCache();
  if (removed) log('清理损坏缓存 ' + removed + ' 个文件，回落内置资源');
  applyStaticOrHoliday();

  // 启动后台更新检查（不阻塞启动）+ 节日预下载
  setTimeout(() => {
    checkRemote().then(() => prefetchHolidays()).catch(() => {});
  }, 3000).unref?.();
  // 等 repairsDesktopLnks 完成后再绑定固定 current.ico
  setTimeout(() => { bindShortcuts().catch(() => {}); }, 2000).unref?.();
  state.tickTimer = setInterval(tick, 60000);
  state.tickTimer.unref?.();
  /* 桌面助手拖进/拖出图标时写 cmd.act=iconEnter/iconExit，播「伸手拉缝钻进/钻出」 */
  let lastIconCmdT = 0;
  state.iconCmdTimer = setInterval(() => {
    try {
      const j = JSON.parse(fs.readFileSync(path.join(ctx.app.getPath('userData'), 'assistant.json'), 'utf8')) || {};
      const c = j.cmd;
      if (!c || !c.t || c.t === lastIconCmdT) return;
      lastIconCmdT = c.t;
      if (c.act === 'iconEnter' || c.act === 'iconExit') playProbe(c.act === 'iconEnter' ? 'enter' : 'exit');
    } catch (_) {}
  }, 350);
  state.iconCmdTimer.unref?.();
  if (state.enabled) scheduleProbe(true);
  log('启动 stage=' + state.stage + ' enabled=' + state.enabled + ' portable=' + portable + ' 当前=' + (state.activeHoliday || 'default'));
  return status();
}

function setCfg(patch) {
  if (!patch || typeof patch !== 'object') return status();
  if ('enabled' in patch) state.enabled = !!patch.enabled;
  if ('lowPower' in patch) state.lowPower = !!patch.lowPower;
  if ('stage' in patch) state.stage = normalizeStage(patch.stage);
  if ('shadowEnabled' in patch) state.shadowEnabled = !!patch.shadowEnabled;
  if ('skin' in patch) state.skin = patch.skin || 'rose';
  if (state.started) {
    state.bindDone = false;
    state.appliedKey = '';
    applyStaticOrHoliday();
    bindShortcuts().catch(() => {});
    if (state.enabled) scheduleProbe(true);
    else if (probeSchedule) { clearTimeout(probeSchedule); probeSchedule = null; }
  }
  return status();
}

/** 节日礼物：同步已解锁图标挂件（最多同时 3 个，永久保留） */
function setOrnaments(ids, on) {
  state.ornaments = iconOrnaments.normalizeOrnaments(ids);
  if (typeof on === 'boolean') state.iconOrnamentsOn = on;
  state.appliedKey = '';
  if (state.started) {
    applyStaticOrHoliday();
    bindShortcuts().catch(() => {});
  }
  persistState();
  return status();
}

/** 手动入口：重建图标缓存（仅手动调用，不自动做） */
async function rebuildCache() {
  const removed = cleanCorruptCache();
  state.failCount = 0;
  state.stoppedByFails = false;
  state.bindDone = false;
  state.appliedKey = '';
  applyStaticOrHoliday();
  await bindShortcuts();
  // 原生单项图标变更通知，不重建系统图标缓存
  if (state.currentIco && fs.existsSync(state.currentIco)) notifyIconRefresh(true);
  return Object.assign(status(), { removed });
}

/** 手动入口：恢复默认图标（把 current.ico 写回默认，并归还我们接管的快捷方式） */
async function restoreDefault() {
  state.enabled = false;
  state.appliedKey = '';
  writeCurrentIco('default', (s) => `default/${s}.png`);
  const exe = (ctx.getExePath && ctx.getExePath()) || process.execPath;
  for (const lnk of state.managedShortcuts) {
    try { if (fs.existsSync(lnk)) await rewriteLnkIcon(lnk, exe + ',0'); } catch (_) {}
  }
  state.managedShortcuts = [];
  state.bindDone = true;
  persistState();
  return status();
}

/** 供 main.js 的 repairDesktopLnks 使用：已接管时返回固定 current.ico 路径，避免互相覆盖 */
function getShortcutIconSpec() {
  if (state.started && state.stage !== 'static' && state.enabled && fs.existsSync(state.currentIco)) {
    return state.currentIco + ',0';
  }
  return null;
}

function status() {
  return {
    stage: state.stage,
    enabled: state.enabled,
    lowPower: state.lowPower,
    activeHoliday: state.activeHoliday,
    version: state.cacheVersion,
    builtinVersion: state.builtinVersion,
    currentIco: state.currentIco,
    appliedKey: state.appliedKey,
    failCount: state.failCount,
    stoppedByFails: state.stoppedByFails,
    userCustomCount: state.userCustomShortcuts.length,
    managedCount: state.managedShortcuts.length,
    ornaments: state.ornaments.slice(),
    iconOrnamentsOn: state.iconOrnamentsOn,
    shadowEnabled: state.shadowEnabled,
    skin: state.skin,
    iconStyle: state.iconStyle,
    cacheDir: state.cacheDir,
  };
}

/** 运行时切换节日图标风格（3d / flat）：只换 current.ico 并通知 Explorer，不刷新页面 */
function setIconStyle(style) {
  const next = style === 'flat' ? 'flat' : '3d';
  if (state.iconStyle === next && state.appliedKey) return next;
  state.iconStyle = next;
  iconShadow.clearCache();
  state.appliedKey = '';
  applyStaticOrHoliday();
  notifyIconRefresh(true);
  return next;
}

module.exports = {
  start,
  setCfg,
  status,
  rebuildCache,
  restoreDefault,
  getCurrentIconPng,
  triggerProbe: playProbe,
  setIconStyle,
  getShortcutIconSpec,
  setOrnaments,
  normalizeStage,
  /** 仅供本地测试 */
  _internals: { pngsToIco, inRange, daysUntil, validPng, buildIcoForSet, activeHoliday },
};

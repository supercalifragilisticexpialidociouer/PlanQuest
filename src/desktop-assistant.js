'use strict';
/* desktop-assistant.js —— 桌面常驻阿刺悬浮助手（独立于主窗口）
 * 形态：72px 透明悬浮体 + 三项菜单（聊天 / 打开 BestirDawn / 隐藏）+ 独立聊天小窗。
 * 配置：位置 / 尺寸 / 隐藏状态写 userData/assistant.json，重启还原。
 * 主窗打开时悬浮体自动让位（合并到软件里的头标），主窗关闭/隐藏后恢复。
 * 透明穿透：非形象区域鼠标穿透；贴边半嵌入时悬停 0.2s 弹出。
 */
const fs = require('node:fs');
const path = require('node:path');
const { screen, clipboard, shell } = require('electron');
const { createSelectionBar } = require('./selection-bar');
const skinCore = require('./aci-skin');
const iconAnchor = require('./icon-anchor');
const { createIconEgg } = require('./icon-egg');

function createDesktopAssistant(opts) {
  const { app, BrowserWindow, ipcMain, globalShortcut, ROOT, openMain, getMainWindow, getFacts, getAlaCfg, localAciAction } = opts;
  const cfgPath = path.join(app.getPath('userData'), 'assistant.json');
  /* mode: follow 随主软件（内联在主进程）| resident 常驻后台（独立 AcsiHost 进程）
     autoStart: 独立开机自启，仅 resident 可开；lowPower: 待机降帧省内存
     snapEdge: 贴边半嵌入；passThrough: 空白区点击穿透 */
  const DEFAULTS = {
    x: null, y: null, size: 96, hidden: false, locked: false,
    mode: 'follow', autoStart: false, lowPower: true, snapEdge: true, passThrough: true,
    alwaysOnTop: true, autoHideFullscreen: false,
    iconEgg: true, logoProbe: true, allowPullOut: true,
    float: true, floatPeriod: 3.6, blink: true, micro: true,
    jump: true, jumpFreq: 'normal', feedback: true,
    eggTime: true, eggFestival: true, eggFreq: 'normal', eggSeason: true,
    festivalOn: true, festivalColor: true, festivalOutfit: true, festivalParticles: true,
    festivalSprint: true, festivalGifts: true, iconOrnaments: true, festivalSkins: true,
    festivalWallpaper: true, birthdayGifts: true, birthday: '', birthdayEggUnlocked: false, birthdayDecor: null,
    festSkin: '', festManualOff: false,
    lastOpenAt: 0, daysSinceLastOpen: 0, birthdayOpenAt: '', reduceMotion: false,
    selectionBar: true, selectionActions: ['search', 'translate', 'copy', 'speak', 'ask'],
    selectionDelay: 300, selectionExclude: '', selectionAuto: true, selectionClipboard: false,
    selectionTranslate: 'browser', selectionSearchUrl: '', selectionTranslateUrl: '',
    snapPrev: null,
    chatModel: '', // '' = 跟随软件设置；meituan / zhipu / qwen / custom / table
    shortcuts: { chat: 'Ctrl+Shift+A', toggle: 'Ctrl+Shift+H', selection: 'Ctrl+Shift+Q' },
    alaRuntime: null, alaRaw: null,
  };
  const cfg = Object.assign({}, DEFAULTS);
  try {
    const saved = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    Object.assign(cfg, saved || {});
    if (cfg.mode !== 'resident') cfg.mode = 'follow';
  } catch (_) {}
  const save = () => {
    try {
      /* 读-改-写：mode/autoStart 归进程管理模块管，这里只写自己管辖的显示字段，
         避免两个模块互相覆盖。 */
      let disk = {};
      try { disk = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) || {}; } catch (_) {}
      /* 只有阿刺已钻进图标（iconInHome=true）才是「在家淡影」，
         平时常闭无门缝无影；此前写成 !== false 会把常态误判成在家。 */
      const iconShadow = Object.assign({}, disk.iconShadow || {}, {
        home: !!cfg.iconInHome,
        skin: (function () { try { return assistantLook().skin; } catch (_) { return 'rose'; } })(),
      });
      const merged = Object.assign({}, disk, {
        iconShadow,
        x: cfg.x, y: cfg.y, size: cfg.size, hidden: cfg.hidden, locked: cfg.locked,
        lowPower: cfg.lowPower, snapEdge: cfg.snapEdge, passThrough: cfg.passThrough, name: companionName(),
        iconEgg: cfg.iconEgg, logoProbe: cfg.logoProbe, allowPullOut: cfg.allowPullOut,
        float: cfg.float, floatPeriod: cfg.floatPeriod, blink: cfg.blink, micro: cfg.micro,
        jump: cfg.jump, jumpFreq: cfg.jumpFreq, feedback: cfg.feedback,
        eggTime: cfg.eggTime, eggFestival: cfg.eggFestival, eggFreq: cfg.eggFreq, eggSeason: cfg.eggSeason,
        festivalOn: cfg.festivalOn, festivalColor: cfg.festivalColor, festivalOutfit: cfg.festivalOutfit,
        festivalParticles: cfg.festivalParticles, festivalSprint: cfg.festivalSprint,
        festivalGifts: cfg.festivalGifts, iconOrnaments: cfg.iconOrnaments, festivalSkins: cfg.festivalSkins,
        festivalWallpaper: cfg.festivalWallpaper, birthdayGifts: cfg.birthdayGifts, birthday: cfg.birthday,
        birthdayEggUnlocked: cfg.birthdayEggUnlocked, birthdayDecor: cfg.birthdayDecor,
        lastOpenAt: cfg.lastOpenAt, daysSinceLastOpen: cfg.daysSinceLastOpen,
        birthdayOpenAt: cfg.birthdayOpenAt || (typeof HOST_BOOT_AT !== 'undefined' && Date.now() - HOST_BOOT_AT < 15000 ? (disk.birthdayOpenAt || '') : ''), reduceMotion: cfg.reduceMotion,
        chatModel: cfg.chatModel, shortcuts: cfg.shortcuts,
        selectionBar: cfg.selectionBar, selectionActions: cfg.selectionActions,
        selectionDelay: cfg.selectionDelay, selectionExclude: cfg.selectionExclude,
        selectionAuto: cfg.selectionAuto, selectionClipboard: cfg.selectionClipboard,
        selectionTranslate: cfg.selectionTranslate, selectionSearchUrl: cfg.selectionSearchUrl,
        selectionTranslateUrl: cfg.selectionTranslateUrl, snapPrev: cfg.snapPrev,
      });
      fs.writeFileSync(cfgPath, JSON.stringify(merged), 'utf8');
    } catch (_) {}
  };

  /* 真实「多久没来」：按自然日算，同一天反复开关不重复计 */
  function markOpenDay() {
    const now = Date.now(), prev = Number(cfg.lastOpenAt) || 0;
    const d0 = new Date(prev || now), d1 = new Date(now);
    const day0 = new Date(d0.getFullYear(), d0.getMonth(), d0.getDate());
    const day1 = new Date(d1.getFullYear(), d1.getMonth(), d1.getDate());
    cfg.daysSinceLastOpen = prev ? Math.max(0, Math.round((day1 - day0) / 86400000)) : 0;
    cfg.lastOpenAt = now;
    /* 打开瞬间若正是生日，记下月日：23:50 打开跨过零点仍算当天；非生日留空，次日重新打开恢复平常 */
    const mdNow = String(d1.getMonth() + 1).padStart(2, '0') + '-' + String(d1.getDate()).padStart(2, '0');
    const bdNow = String(cfg.birthday || '').slice(-5);
    let openIsBday = false;
    if (/^\d{2}-\d{2}$/.test(bdNow)) {
      const [bm, bd2] = bdNow.split('-').map(Number);
      const obs = (bm === 2 && bd2 === 29 && new Date(d1.getFullYear(), 1, 29).getMonth() !== 1) ? '02-28' : bdNow;
      openIsBday = mdNow === obs;
    }
    cfg.birthdayOpenAt = openIsBday ? mdNow : '';
    save();
  }
  markOpenDay();
  const HOST_BOOT_AT = Date.now();
  /* 独立助手可能比主进程先启动：主进程随后把 birthday 同步过来时，
     若仍处于启动窗口且当天确为生日，补锁存打开瞬间，避免生日现场不触发。 */
  function maybeLockBirthdayOpen() {
    if (cfg.birthdayOpenAt || Date.now() - HOST_BOOT_AT > 15000) return;
    const bd = String(cfg.birthday || '').slice(-5);
    if (!/^\d{2}-\d{2}$/.test(bd)) return;
    const now = new Date();
    const md = String(now.getMonth() + 1).padStart(2, '0') + '-' + String(now.getDate()).padStart(2, '0');
    const [bm, bd2] = bd.split('-').map(Number);
    const obs = (bm === 2 && bd2 === 29 && new Date(now.getFullYear(), 1, 29).getMonth() !== 1) ? '02-28' : bd;
    if (md !== obs) return;
    cfg.birthdayOpenAt = md;
    save();
    try { pushSeason(); } catch (_) {}
    try { syncDecor(); } catch (_) {}
  }

  let fab = null, chat = null, merged = false, chatLocked = false, chatReady = false, peekBase = null;
  let fabReady = false, fabPendingShow = false;
  let alaCfg = null, dragTimer = null, dragTrail = [];
  const ALL_SHORTCUTS = ['Ctrl+Shift+A', 'Ctrl+Shift+H', 'Ctrl+Shift+Q', 'Ctrl+Shift+S',
    'Ctrl+Alt+A', 'Ctrl+Alt+H', 'Ctrl+Alt+Q', 'Alt+Shift+A', 'Alt+Shift+H', 'F8', 'F9', 'F10', 'F11'];
  const REGISTERED_SHORTCUTS = new Set();

  /* 开发副本 ROOT=项目根（页面在 web/），打包副本 ROOT=resources/app（页面在 src/renderer/） */
  function page(name) {
    const list = [
      path.join(ROOT, 'web', name),
      path.join(ROOT, 'src', 'renderer', name),
      path.join(ROOT, 'renderer', name),
      path.join(__dirname, 'renderer', name),
    ];
    return list.find((p) => fs.existsSync(p)) || list[0];
  }
  function preloadPath() {
    const list = [path.join(ROOT, 'src', 'assistant-preload.js'), path.join(__dirname, 'assistant-preload.js')];
    return list.find((p) => fs.existsSync(p)) || list[0];
  }

  function displayWorkArea() {
    const ref = (getMainWindow && getMainWindow()) || fab;
    return screen.getDisplayMatching(ref ? ref.getBounds() : { x: 0, y: 0, width: 200, height: 200 }).workArea;
  }
  function defaultPos() {
    const wa = displayWorkArea();
    return clampPos(wa.x + wa.width - cfg.size - 24, wa.y + wa.height - cfg.size - 24);
  }
  /* 位置持久化后可能因分辨率 / DPI 变化跑到屏幕外，所有入口统一夹回可见区 */
  function clampPos(x, y) {
    const wa = displayWorkArea();
    const minX = Math.round(wa.x - cfg.size * 0.4), maxX = Math.round(wa.x + wa.width - cfg.size * 0.6);
    const minY = Math.round(wa.y - cfg.size * 0.4), maxY = Math.round(wa.y + wa.height - cfg.size * 0.6);
    return {
      x: Math.max(minX, Math.min(maxX, Math.round(x))),
      y: Math.max(minY, Math.min(maxY, Math.round(y))),
    };
  }
  function assistantLook() {
    /* 跟随软件里的阿刺皮肤与心情，悬浮体直接用同一套 3D 建模 */
    try {
      const f = path.join(app.getPath('userData'), 'data.json');
      const j = JSON.parse(fs.readFileSync(f, 'utf8'));
      return { skin: (j.aci && j.aci.identity && j.aci.identity.skin) || 'rose', mood: (j.aci && j.aci.mood) || 'idle' };
    } catch (_) { return { skin: 'rose', mood: 'idle' }; }
  }
  /* 透明窗穿透：绝不再用 BrowserWindow.setShape。
     Windows 上 setShape 会同时裁剪"可见像素"，无论内切圆还是圆角矩形，
     都会把 3D 角色头顶/身体切出一道弧，表现为「隐形圆挡住一截」。
     改为整窗不裁剪 + 全局鼠标命中检测动态切换 ignoreMouseEvents：
     角色区域可点可拖，四角空白依然穿透，画面零裁切。 */
  /* 命中状态缓存：只有真正变化时才调用 setIgnoreMouseEvents，
     杜绝每帧无谓切换透明窗命中属性导致的拖动闪动。 */
  const hitIgnored = new WeakMap();
  function setWinIgnore(w, ignore) {
    if (hitIgnored.get(w) === ignore) return;
    hitIgnored.set(w, ignore);
    try { ignore ? w.setIgnoreMouseEvents(true, { forward: true }) : w.setIgnoreMouseEvents(false); } catch (_) {}
  }
  function applyFabShape() {
    if (!fab || fab.isDestroyed()) return;
    try { fab.setShape(null); } catch (_) {}
    setWinIgnore(fab, cfg.passThrough !== false);
    syncHitTest(true);
  }
  let hitTestAt = 0;
  function syncHitTest(force) {
    const now = Date.now();
    if (!force && now - hitTestAt < 60) return;
    hitTestAt = now;
    let p = null;
    try { p = screen.getCursorScreenPoint(); } catch (_) { return; }
    for (const w of [fab, edgeWin]) {
      if (!w || w.isDestroyed() || !w.isVisible()) continue;
      const b = w.getBounds();
      if (cfg.passThrough === false || dragging || (w === fab && (dragTimer || menuWin && !menuWin.isDestroyed() && menuWin.isVisible()))) {
        setWinIgnore(w, false);
        continue;
      }
      /* 角色占满整个可见圆：可见范围内都吃鼠标，绝不闪避光标；只有四角透明区穿透。
         edgeWin 同时有「收起态 30px 小头标」与「展开态整圆」，两者都要吃鼠标，
         否则收起态的小头像会被穿透，表现成拖不动也点不动。 */
      let near;
      if (w === edgeWin) {
        const n = cfg.size, rev = Math.round(n * 0.25), side = edgeSide || 'R';
        let fx = b.x + n / 2, fy = b.y + n / 2;
        let sx = b.x + n / 2, sy = b.y + n / 2;
        const sm = EDGE_SMALL_BOX;
        if (side === 'L') { fx = b.x + rev + n / 2; sx = b.x + rev + sm / 2; }
        else if (side === 'R') { fx = b.x + rev + n / 2; sx = b.x + b.width - sm / 2; }
        else if (side === 'T') { fy = b.y + rev + n / 2; sy = b.y + rev + sm / 2; }
        else if (side === 'B') { fy = b.y + rev + n / 2; sy = b.y + b.height - sm / 2; }
        const inFull = Math.hypot(p.x - fx, p.y - fy) <= n * 0.5;
        const inSmall = Math.hypot(p.x - sx, p.y - sy) <= sm * 0.5 + 4;
        near = inFull || inSmall;
      } else if (decorActive) {
        /* 合体窗口：阿刺圆 + 同窗横幅/蛋糕都吃鼠标，其余空白处穿透 */
        const L = decorLayout();
        const inAci = Math.hypot(p.x - (b.x + L.aciX + L.size / 2), p.y - (b.y + L.aciY + L.size / 2)) <= L.size * 0.5;
        const inBanner = p.x >= b.x + L.banner.x && p.x <= b.x + L.banner.x + L.banner.w &&
          p.y >= b.y + L.banner.y && p.y <= b.y + L.banner.y + L.banner.h;
        const inCake = p.x >= b.x + L.cake.x && p.x <= b.x + L.cake.x + L.cake.w &&
          p.y >= b.y + L.cake.y && p.y <= b.y + L.cake.y + L.cake.h;
        near = inAci || inBanner || inCake;
      } else {
        const cx = b.x + b.width / 2, cy = b.y + b.height / 2;
        const rx = cfg.size * 0.5, ry = cfg.size * 0.5;
        const dx = (p.x - cx) / rx, dy = (p.y - cy) / ry;
        near = (dx * dx + dy * dy) <= 1;
      }
      setWinIgnore(w, !near);
    }
  }
  function createFab() {
    if (fab && !fab.isDestroyed()) return fab;
    const pos = (typeof cfg.x === 'number' && typeof cfg.y === 'number')
      ? clampPos(cfg.x, cfg.y) : defaultPos();
    const look = assistantLook();
    fab = new BrowserWindow({
      x: pos.x, y: pos.y, width: cfg.size, height: cfg.size,
      transparent: true, frame: false, resizable: false, movable: false,
      skipTaskbar: true, alwaysOnTop: true, hasShadow: false, focusable: false,
      backgroundColor: '#00000000',
      webPreferences: { preload: preloadPath(), contextIsolation: true, nodeIntegration: false },
    });
    fab.setAlwaysOnTop(true, 'floating');
    applyFabShape();

    fabReady = false; fabPendingShow = false;
    /* 兜底：隐藏窗口在部分 Windows 环境下不跑 requestAnimationFrame，
       fabReady 永远不来会让最小化恢复后的悬浮体卡在隐藏态。 */
    const created = fab;
    setTimeout(() => {
      if (fabPendingShow && fab === created && !created.isDestroyed() && !cfg.hidden && !merged && !fullscreenHidden && !created.isVisible()) {
        try { created.showInactive(); } catch (_) {}
        fabPendingShow = false;
      }
    }, 160);
    fab.loadFile(page('fab.html'), { query: { skin: look.skin, mood: look.mood, size: cfg.size } });
    fab.webContents.once('did-finish-load', () => {
      try {
        pushDecorState();
        if (decorActive) fab.webContents.send('assistant:decorShow', { show: true, layout: decorLayout() });
      } catch (_) {}
    });
    fab.on('closed', () => { fab = null; peekBase = null; fabReady = false; fabPendingShow = false; });
    return fab;
  }
  /* 高分屏/透明窗偶发被系统撑大尺寸：强制保持 cfg.size 正方形，
     防止 #body 内角色下半溢出窗口边缘被裁平。 */
  let fabBoundsGuard = 0;
  function ensureFabBounds(force) {
    if (!fab || fab.isDestroyed() || !fab.isVisible() || dragging) return;
    const now = Date.now();
    if (!force && now - fabBoundsGuard < 500) return;
    fabBoundsGuard = now;
    const want = decorActive ? windowBoundsForAci(aciOrigin()) : null;
    const b = fab.getBounds();
    if (want) {
      if (b.width !== want.width || b.height !== want.height || b.x !== want.x || b.y !== want.y) {
        try { fab.setBounds(want); } catch (_) {}
      }
    } else if (b.width !== cfg.size || b.height !== cfg.size) {
      try { fab.setBounds({ x: b.x, y: b.y, width: cfg.size, height: cfg.size }); } catch (_) {}
    }
  }
  function applyAlwaysOnTop() {
    const on = cfg.alwaysOnTop !== false;
    [fab, chat, menuWin, restoreWin].forEach((w) => {
      if (w && !w.isDestroyed()) {
        try { w.setAlwaysOnTop(on, 'floating'); } catch (_) {}
      }
    });
  }
  function showFab() {
    if (cfg.hidden || merged || fullscreenHidden) return;
    /* 贴边态禁止常驻窗重现：两套 3D 透明窗叠加会渲染成上下分裂的错位形象 */
    if (edgeWin && !edgeWin.isDestroyed() && edgeWin.isVisible()) {
      if (fab && !fab.isDestroyed()) { try { fab.hide(); } catch (_) {} }
      return;
    }
    const w = createFab();
    fabPendingShow = true;
    if (fabReady && !w.isVisible()) w.showInactive();
    try { w.setAlwaysOnTop(cfg.alwaysOnTop !== false, 'floating'); } catch (_) {}
    try { if (edgeWin && !edgeWin.isDestroyed()) edgeWin.setAlwaysOnTop(cfg.alwaysOnTop !== false, 'floating'); } catch (_) {}
    hideRestore();
    ensureFabBounds(true);
    try { syncDecor(); } catch (_) {}
  }
  function hideFab() {
    if (fab && !fab.isDestroyed()) fab.hide();
  }
  function showFabOrEdge() {
    showFab();
    if (cfg.hidden || merged || fullscreenHidden || cfg.snapEdge === false) return;
    const sd = snappedEdge();
    if (sd && !(edgeWin && !edgeWin.isDestroyed())) {
      const b = fab && !fab.isDestroyed() ? fab.getBounds() : null;
      showEdge(sd, b ? b.x + b.width / 2 : 0, b ? b.y + b.height / 2 : 0);
    }
  }
  /* ===== 六状态机（隐藏 > 拖拽 > 展开 > 贴边 > 悬停 > 常驻）与动效引擎 ===== */
  let edgeWin = null, edgeSide = null, edgeExpanded = false, edgeProgress = 0, edgeAnim = null,
      edgeHoverTimer = null, edgeLeaveTimer = null, edgeAnchorX = 0, edgeAnchorY = 0;
  let hovered = false, dragging = false, sliding = false, lastInteract = Date.now();
  let hoverScale = 1, hoverFrom = 1, hoverTarget = 1, hoverT0 = 0, hoverDur = 150, floatFreeze = 0;
  let animTimer = null, animOrigin = Date.now(), animTick = 0, lastPointer = { x: 0, y: 0 };
  let microAt = Date.now() + 12000, microUntil = 0, microDx = 0;
  /* 大动作互斥：摇一摇优先于跳一跳；大动作期间暂停浮动/微动，眨眼与表情不受影响 */
  let bigMotionUntil = 0, jumpNextAt = 0, jumpTimer = null, lastIdleMs = -1, idleProc = null, idleBuf = '';
  const EDGE_REVEAL_RATIO = 0.38;
  const EDGE_SMALL_BOX = 48;
  const EDGE_SMALL_AV = 44;
  const EDGE_FULL_RATIO = 0.88;
  function emitMotion(kind, amp, glow, count) {
    const nowM = Date.now();
    if (nowM < eggUntil) return;   /* 彩蛋期间不叠大动作 */
    if (cfg.feedback === false && kind === 'shake') return;
    if (cfg.jump === false && kind === 'jump') return;
    const dur = kind === 'jump' ? ((count === 2 ? 760 : 400)) : 440;
    bigMotionUntil = Date.now() + dur;
    /* 跳一跳期间不叠摇，摇一摇立即中断并推迟跳 */
    if (kind === 'shake') jumpNextAt = Math.max(jumpNextAt, bigMotionUntil + 2000);
    const msg = { kind: kind, amp: amp || 3, glow: !!glow, count: count || 1,
      height: Math.round(4 + Math.random() * 2) };
    [fab, edgeWin].forEach((w) => {
      if (w && !w.isDestroyed()) { try { w.webContents.send('assistant:motion', msg); } catch (_) {} }
    });
  }
  function nextJumpDelay() {
    /* 偏态分布：用两个均匀数的和偏左，避免固定周期；贴边态频率减半 */
    const f = cfg.jumpFreq || 'normal';
    const lo = f === 'quiet' ? 60 : f === 'active' ? 15 : 30;
    const hi = f === 'quiet' ? 90 : f === 'active' ? 25 : 45;
    const u = (Math.random() + Math.random()) / 2;
    let ms = (lo + (hi - lo) * u) * 1000;
    if (isSnapped()) ms *= 2;
    return ms;
  }
  function startJumpWatch() {
    if (jumpTimer) return;
    jumpTimer = setInterval(() => {
      if (cfg.jump === false || Date.now() < bigMotionUntil) return;
      if (!jumpNextAt) jumpNextAt = Date.now() + nextJumpDelay();
      if (Date.now() < jumpNextAt) return;
      if (canJump()) {
        const twice = Math.random() < 0.28; /* 连跳最多 2 次，绝不 3 次 */
        emitMotion('jump', 0, false, twice ? 2 : 1);
      }
      jumpNextAt = Date.now() + nextJumpDelay();
    }, 250);
  }
  function startIdleWatch() {
    /* Windows GetLastInputInfo：判断用户离开 >5min 与正在输入（打字时不跳） */
    if (process.platform !== 'win32' || idleProc) return;
    try {
      const { spawn } = require('node:child_process');
      /* 纯 Python ctypes 调 GetLastInputInfo：不用 PowerShell Add-Type（安全策略会拦截），
         否则 lastIdleMs 永远是 -1，跳一跳与闲时彩蛋会全部失效。 */
      const py = process.env.PYTHON || 'python.exe';
      const code =
        'import ctypes,time\n' +
        'class LII(ctypes.Structure):\n' +
        '    _fields_=[("cbSize",ctypes.c_uint),("dwTime",ctypes.c_uint)]\n' +
        'u=ctypes.windll.user32\n' +
        'k=ctypes.windll.kernel32\n' +
        'while True:\n' +
        '    i=LII(); i.cbSize=ctypes.sizeof(LII)\n' +
        '    ms = (k.GetTickCount() - i.dwTime) if u.GetLastInputInfo(ctypes.byref(i)) else 0\n' +
        '    print(ms & 0xffffffff, flush=True)\n' +
        '    time.sleep(2.5)\n';
      idleProc = spawn(py, ['-c', code], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
      idleProc.stdout.on('data', (buf) => {
        idleBuf += String(buf || '');
        const lines = idleBuf.split(/\r?\n/); idleBuf = lines.pop() || '';
        lines.forEach((ln) => { const n = Number(String(ln).trim()); if (isFinite(n) && n >= 0) lastIdleMs = n; });
      });
      idleProc.on('exit', () => { idleProc = null; });
    } catch (_) {}
  }
  /* ===== 彩蛋调度（桌面助手）=====
     三条硬约束：1) 不改状态表达（表演层只动骨架、不碰 status* 与状态环）
                 2) 可打断且不排队（markInteract 立即 stopEgg，忙时直接丢弃）
                 3) 不叠加（eggUntil 单实例，且与跳一跳/摇一摇互斥） */
  let eggUntil = 0, eggKind = '', eggWatchTimer = null;
  let eggYawnAt = 0, eggSwayAt = 0, eggLookOutAt = 0;
  let eggStretchDay = '', eggFestivalDay = '', eggLookAwayDay = '';
  let eggDoneAt = [], eggSeasonKey = '', eggSneezeAt = 0, eggSneezeDay = '', eggSneezeN = 0, eggFanAt = 0;
  function seasonOf(d) {
    const m = d.getMonth() + 1;
    return (m === 12 || m <= 2) ? 'winter' : ((m >= 6 && m <= 8) ? 'summer' : 'none');
  }
  /* 节日（与 pq-festival.js 同一张表）：只取 3 天内要到的节日，用于阿刺换装 */
  var FEST_SOLAR = { national: [10, 1], christmas: [12, 25] };
  var FEST_LUNAR = { spring: ['2026-02-17', '2027-02-06', '2028-01-26', '2029-02-13', '2030-02-03', '2031-01-23', '2032-02-11'], midautumn: ['2026-09-25', '2027-09-15', '2028-10-03', '2029-09-22', '2030-09-12', '2031-10-01', '2032-09-19'] };
  function festivalNear(d) {
    var today = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    var best = null;
    Object.keys(FEST_SOLAR).forEach(function (id) {
      var md = FEST_SOLAR[id];
      var t = new Date(today.getFullYear(), md[0] - 1, md[1]);
      if (t < today) t = new Date(today.getFullYear() + 1, md[0] - 1, md[1]);
      var du = Math.round((t - today) / 86400000);
      if (!best || du < best.days) best = { id: id, days: du };
    });
    Object.keys(FEST_LUNAR).forEach(function (id) {
      for (var i = 0; i < FEST_LUNAR[id].length; i++) {
        var p = FEST_LUNAR[id][i].split('-');
        var t = new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
        if (t < today) continue;
        var du = Math.round((t - today) / 86400000);
        if (!best || du < best.days) best = { id: id, days: du };
        break;
      }
    });
    return best;
  }
  function pushSeason() {
    const now = new Date();
    const s = seasonOf(now);
    /* 用户主动选择的节日变种皮肤优先，关掉节日氛围也不冻结；关掉限定皮肤总开关才停用 */
    let fest = (cfg.festivalSkins !== false) ? (cfg.festSkin || '') : '';
    /* 生日当天阿刺穿生日装（小皇冠 + 彩带），比节日更私人 */
    const bd = String(cfg.birthday || '').slice(-5);
    if (cfg.birthdayGifts !== false && bd && /^\d{2}-\d{2}$/.test(bd)) {
      const md = String(now.getMonth() + 1).padStart(2, '0') + '-' + String(now.getDate()).padStart(2, '0');
      const [bm, bd2] = bd.split('-').map(Number);
      const obs = (bm === 2 && bd2 === 29 && new Date(now.getFullYear(), 1, 29).getMonth() !== 1) ? '02-28' : bd;
      if (md === obs) fest = 'birthday';
    }
    if (!fest && !cfg.festManualOff && cfg.festivalOn !== false && cfg.festivalOutfit !== false) {
      const fn = festivalNear(now);
      if (fn && fn.days <= 3) fest = fn.id;   /* 节前 3 天起自动换装 */
    }
    const msg = { season: s, on: cfg.eggSeason !== false, festival: fest };
    [fab, edgeWin].forEach((w) => {
      if (w && !w.isDestroyed()) { try { w.webContents.send('assistant:season', msg); } catch (_) {} }
    });
    try { syncDecor(); } catch (_) {}
  }

  /* 桌面生日现场：阿刺原位换装 ＋ 横幅/小蛋糕都画在阿刺同一个透明置顶窗口里，
     不单独开窗（避免多个置顶窗打架），窗口只占阿刺周围一小块，不覆盖全屏。
     收起：隐藏整个窗口即可，现场跟着消失；全屏独占应用下不强行抢置顶。
     不自动展开、不自动归位；生日过后收起、不补发。 */
  var decorActive = false;
  let decorDragTimer = null, decorDragBase = null;
  const DECOR = { bannerW: 214, bannerH: 62, cake: 56, gap: 8, pad: 8 };
  function birthdayToday() {
    const bd = String(cfg.birthday || '').slice(-5);
    if (cfg.birthdayGifts === false || !/^\d{2}-\d{2}$/.test(bd)) return false;
    const now = new Date();
    const md = String(now.getMonth() + 1).padStart(2, '0') + '-' + String(now.getDate()).padStart(2, '0');
    const [bm, bd2] = bd.split('-').map(Number);
    const obs = (bm === 2 && bd2 === 29 && new Date(now.getFullYear(), 1, 29).getMonth() !== 1) ? '02-28' : bd;
    return md === obs || (cfg.birthdayOpenAt === md);   /* 跨零点按打开瞬间算当天 */
  }
  function decorState() {
    const d = cfg.birthdayDecor || {};
    return { bannerCollapsed: !!d.bannerCollapsed, cakeSide: d.cakeSide || 'right' };
  }
  function saveDecor(patch) {
    cfg.birthdayDecor = Object.assign({}, cfg.birthdayDecor || {}, patch);
    save();
    pushDecorState();
    try { syncDecor(); } catch (_) {}
  }
  function pushDecorState() {
    if (fab && !fab.isDestroyed()) {
      try { fab.webContents.send('assistant:decorState', decorState()); } catch (_) {}
    }
  }
  function decorLayout() {
    const size = cfg.size;
    const width = Math.max(DECOR.bannerW + DECOR.pad * 2, size + DECOR.pad * 2);
    const aciX = Math.round((width - size) / 2);
    const aciY = DECOR.bannerH + DECOR.gap;
    const height = aciY + size + DECOR.gap + DECOR.cake + DECOR.pad;
    const folded = !!((cfg.birthdayDecor || {}).bannerCollapsed);
    const banner = folded
      ? { x: aciX + size - 22, y: aciY - 26, w: 22, h: 22 }
      : { x: Math.round((width - DECOR.bannerW) / 2), y: 0, w: DECOR.bannerW, h: DECOR.bannerH };
    const left = ((cfg.birthdayDecor || {}).cakeSide === 'left');
    const cake = { x: left ? DECOR.pad : width - DECOR.cake - DECOR.pad,
      y: height - DECOR.cake - DECOR.pad, w: DECOR.cake, h: DECOR.cake };
    return { width, height, size, aciX, aciY, banner, cake };
  }
  function windowBoundsForAci(ax, ay) {
    if (!decorActive) return { x: Math.round(ax), y: Math.round(ay), width: cfg.size, height: cfg.size };
    const L = decorLayout(), wa = displayWorkArea();
    /* 同窗横幅挂在阿刺上方：助手若贴边半嵌入，窗口会被带出屏幕，
       因此把整块现场窗口夹在工作区内，保证横幅与蛋糕完整可见。 */
    return {
      x: Math.max(wa.x + 4, Math.min(Math.round(ax - L.aciX), wa.x + wa.width - L.width - 4)),
      y: Math.max(wa.y + 4, Math.min(Math.round(ay - L.aciY), wa.y + wa.height - L.height - 4)),
      width: L.width, height: L.height,
    };
  }
  function aciOrigin() {
    if (!fab || fab.isDestroyed()) return { x: cfg.x, y: cfg.y };
    if (!decorActive) return { x: fab.getBounds().x, y: fab.getBounds().y };
    const L = decorLayout(), b = fab.getBounds();
    return { x: b.x + L.aciX, y: b.y + L.aciY };
  }
  function syncDecor() {
    const show = birthdayToday() && !cfg.hidden && !merged && !fullscreenHidden
      && !(edgeWin && !edgeWin.isDestroyed() && edgeWin.isVisible());
    if (!show) { closeDecor(); return; }
    decorActive = true;
    const L = decorLayout(), o = aciOrigin(), b = windowBoundsForAci(o.x, o.y);
    if (fab && !fab.isDestroyed()) {
      const cur = fab.getBounds();
      if (cur.width !== b.width || cur.height !== b.height || cur.x !== b.x || cur.y !== b.y) {
        try { fab.setBounds(b); } catch (_) {}
      }
      try { fab.webContents.send('assistant:decorShow', { show: true, layout: L }); } catch (_) {}
      pushDecorState();
    }
    syncHitTest(true);
  }
  function closeDecor() {
    if (decorDragTimer) { clearInterval(decorDragTimer); decorDragTimer = null; }
    decorDragBase = null;
    if (!decorActive) return;
    const o = aciOrigin();
    decorActive = false;
    if (fab && !fab.isDestroyed()) {
      try { fab.webContents.send('assistant:decorShow', { show: false, layout: null }); } catch (_) {}
      try { fab.setBounds({ x: o.x, y: o.y, width: cfg.size, height: cfg.size }); } catch (_) {}
    }
    syncHitTest(true);
  }
  /* 拖动蛋糕 = 拖动整个同窗现场（阿刺与现场一起移动，不拆成两个置顶窗） */
  function startDecorDrag(ox, oy) {
    if (!fab || fab.isDestroyed()) return;
    const start = screen.getCursorScreenPoint(), b0 = fab.getBounds();
    const grabX = typeof ox === 'number' ? ox : b0.width / 2;
    const grabY = typeof oy === 'number' ? oy : b0.height / 2;
    const wa = displayWorkArea();
    if (decorDragTimer) clearInterval(decorDragTimer);
    decorDragBase = { x: b0.x, y: b0.y };
    decorDragTimer = setInterval(() => {
      if (!fab || fab.isDestroyed()) { clearInterval(decorDragTimer); decorDragTimer = null; return; }
      const p = screen.getCursorScreenPoint();
      const nx = Math.max(wa.x + 4, Math.min(Math.round(start.x - grabX + (p.x - start.x)), wa.x + wa.width - b0.width - 4));
      const ny = Math.max(wa.y + 4, Math.min(Math.round(start.y - grabY + (p.y - start.y)), wa.y + wa.height - b0.height - 4));
      if (nx !== fab.getBounds().x || ny !== fab.getBounds().y) fab.setPosition(nx, ny);
    }, 16);
  }
  function endDecorDrag() {
    if (!decorDragTimer) return;
    clearInterval(decorDragTimer); decorDragTimer = null;
    const o = aciOrigin(), cp = clampPos(o.x, o.y);
    cfg.x = cp.x; cfg.y = cp.y; decorDragBase = null;
    save();
    syncDecor();
  }
  const EGG_DUR = {
    yawn: 800, stretch: 600, lookOut: 2000, petalShake: 700, streakBubble: 1100,
    lookAway: 1600, idleSway: 1400, flingWobble: 900, ribbon: 8000, bubbles: 2400,
    sneeze: 500, fan: 700, sweat: 900,
    bow: 2200, mooncake: 2400, waveflag: 2400, giftlift: 2400, birthdaySong: 8000,
  };
  /* 阿刺送礼 3200ms 微交互：全屏/隐藏/拖拽时延迟到空闲，期间抑制其他角色动效 */
  let giftSeqActive = false, giftSeqUntil = 0, giftSeqPending = null, giftSeqTimer = null;
  function sendFabBoth(channel, payload) {
    [fab, edgeWin].forEach((w) => {
      if (w && !w.isDestroyed()) { try { w.webContents.send(channel, payload); } catch (_) {} }
    });
  }
  let birthdaySongOn = false;
  function hostCmdWrite(action, payload) {
    try {
      const disk = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) || {};
      disk.hostCmd = { t: Date.now() + Math.random(), action, payload: payload || null };
      fs.writeFileSync(cfgPath, JSON.stringify(disk), 'utf8');
    } catch (_) {}
  }
  function tryGiftSeq() {
    if (!giftSeqPending || giftSeqActive) return;
    if (cfg.hidden || merged || fullscreenHidden || dragging) {
      clearTimeout(giftSeqTimer);
      giftSeqTimer = setTimeout(tryGiftSeq, 1500);
      return;
    }
    clearTimeout(giftSeqTimer);
    const m = giftSeqPending; giftSeqPending = null;
    giftSeqActive = true; giftSeqUntil = Date.now() + 3800;
    giftSeqCurrent = m;
    stopEgg();
    bigMotionUntil = Math.max(bigMotionUntil, giftSeqUntil);
    hostCmdWrite('__giftSeqStarted', m);
    sendFabBoth('assistant:giftSeq', m);
  }
  function startGiftSeq(m) {
    giftSeqPending = m || { prop: 'gift', festival: '' };
    tryGiftSeq();
  }
  function startBirthdaySeq() {
    giftSeqPending = { prop: 'cake', festival: 'birthday', birthday: true,
      solution: 1.28, bubble: '今天你最大。' };  /* 3200 / 1.28 = 2500ms */
    /* 生日：只在用户点气泡或阿刺后才触发，不主动弹 */
    tryGiftSeq();
  }
  function giftSeqFinished() {
    giftSeqActive = false; giftSeqUntil = 0;
    const m = giftSeqCurrent; giftSeqCurrent = null;
    hostCmdWrite('__giftSeqDone', m);
  }
  function emitEgg(kind, opt) {
    const o = opt || {};
    if (giftSeqActive) return false;
    if (o.time && cfg.eggTime === false) return false;
    if (o.festival && cfg.eggFestival === false) return false;
    if (o.season && cfg.eggSeason === false) return false;
    const now = Date.now();
    if (now < eggUntil) return false;           /* 不叠加、不排队 */
    if (!o.force && now < bigMotionUntil) return false;
    if (!o.force && (cfg.hidden || merged || fullscreenHidden)) return false;
    const dur = EGG_DUR[kind] || 1000;
    eggKind = kind;
    eggUntil = o.hold ? now + 60000 : now + dur;
    bigMotionUntil = Math.max(bigMotionUntil, now + dur);
    const msg = { kind: kind, opt: o, dur: dur };
    [fab, edgeWin].forEach((w) => {
      if (w && !w.isDestroyed()) { try { w.webContents.send('assistant:egg', msg); } catch (_) {} }
    });
    return true;
  }
  function stopEgg() {
    if (!eggKind && !eggUntil) return;
    eggKind = ''; eggUntil = 0;
    [fab, edgeWin].forEach((w) => {
      if (w && !w.isDestroyed()) { try { w.webContents.send('assistant:eggStop'); } catch (_) {} }
    });
  }
  function eggIdleMs() {
    const now = Date.now();
    return lastIdleMs >= 0 ? (now - lastIdleMs) : (now - lastInteract);
  }
  function eggDay() {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function eggIsBirthday() {
    try {
      const d = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
      const b = String((d.profile && d.profile.birthday) || '');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(b)) return false;
      const now = new Date();
      return Number(b.slice(5, 7)) === now.getMonth() + 1 && Number(b.slice(8, 10)) === now.getDate();
    } catch (_) { return false; }
  }
  function eggMainStale() {
    try {
      const st = fs.statSync(dataPath);
      return (Date.now() - st.mtimeMs) > 3 * 86400000;
    } catch (_) { return false; }
  }
  function startEggWatch() {
    if (eggWatchTimer) return;
    const tick = () => {
      const now = Date.now(), d = new Date(), h = d.getHours(), mi = d.getMinutes(), day = eggDay();
      const slow = cfg.eggFreq === 'low';
      const quiet = eggIdleMs() > 8000;
      /* 贴边态与悬停态同样允许彩蛋：彩蛋只在 3D 骨架内表演，不改窗口几何 */
      const active = !cfg.hidden && !merged && !fullscreenHidden && !dragging;
      const season = seasonOf(d);
      if (season !== eggSeasonKey) { eggSeasonKey = season; pushSeason(); }
      if (cfg.eggSeason !== false && active) {
        /* 冬季：进入冷天或随机低频打喷嚏，一天 2–3 次；围巾常驻、打喷嚏时抖一下 */
        if (season === 'winter') {
          if (eggSneezeDay !== day) { eggSneezeDay = day; eggSneezeN = 0; eggSneezeAt = now + 60000 + Math.random() * 180000; }
          const sneezeMax = 2 + (day.charCodeAt(day.length - 1) % 2);
          if (eggSneezeN < sneezeMax && quiet && now >= eggSneezeAt) {
            if (emitEgg('sneeze', { season: true })) {
              eggSneezeN++; eggSneezeAt = now + 4 * 3600000 + Math.random() * 4 * 3600000;
            }
          }
        }
        /* 夏季：用户长时间不动或天热时扇扇子，每 5–8 分钟一次；擦汗由连续完成任务触发 */
        if (season === 'summer' && eggIdleMs() > 8000 && now >= eggFanAt) {
          if (emitEgg('fan', { season: true })) eggFanAt = now + (slow ? 480000 + Math.random() * 240000 : 300000 + Math.random() * 180000);
        }
      }
      if (cfg.eggTime !== false && active) {
        /* 深夜 23:00–2:00 打哈欠：每 3–5 分钟（少档 6–10 分钟），无输入才打 */
        if ((h >= 23 || h < 2) && quiet && now >= eggYawnAt) {
          if (emitEgg('yawn', { time: true })) {
            eggYawnAt = now + (slow ? 360000 + Math.random() * 240000 : 180000 + Math.random() * 120000);
          }
        }
        /* 清晨 6:00–9:00 伸懒腰：一天一次，首次唤醒时 */
        if (h >= 6 && h < 9 && eggStretchDay !== day && quiet) {
          if (emitEgg('stretch', { time: true })) eggStretchDay = day;
        }
        /* 午间 12:00–14:00 打盹：10 分钟无操作才进入，一动就醒 */
        if (h >= 12 && h < 14 && eggIdleMs() > 600000 && eggKind !== 'doze') {
          emitEgg('doze', { time: true, hold: true });
        }
        /* 傍晚 17:00–19:00 看向窗外：2s 后回正 */
        if (h >= 17 && h < 19 && quiet && now >= eggLookOutAt) {
          if (emitEgg('lookOut', { time: true, dir: Math.random() < 0.5 ? -1 : 1 })) {
            eggLookOutAt = now + (slow ? 3600000 : 2400000 + Math.random() * 1200000);
          }
        }
        /* 用户长时间不动：原地小幅摇摆，绝不挪位置 */
        if (eggIdleMs() > 300000 && !(h >= 12 && h < 14) && now >= eggSwayAt) {
          if (emitEgg('idleSway', {})) {
            eggSwayAt = now + (slow ? 720000 + Math.random() * 480000 : 300000 + Math.random() * 180000);
          }
        }
        /* 很久没打开主软件（data.json 超过 3 天未更新）：偏头看一眼，不弹提示，一天一次 */
        if (eggLookAwayDay !== day && eggMainStale()) {
          if (emitEgg('lookAway', {})) eggLookAwayDay = day;
        }
      }
      /* 节日彩蛋：生日彩带 / 零点泡泡；默认当天只出现一次，可单独关 */
      if (cfg.eggFestival !== false && active && eggFestivalDay !== day) {
        if (eggIsBirthday()) {
          if (emitEgg('ribbon', { festival: true })) eggFestivalDay = day;
        } else if ((d.getMonth() + 1 === 12 && d.getDate() === 31 && h === 23 && mi >= 59) ||
                   (d.getMonth() + 1 === 1 && d.getDate() === 1 && h === 0 && mi === 0)) {
          if (emitEgg('bubbles', { festival: true })) eggFestivalDay = day;
        }
      }
    };
    tick();
    eggWatchTimer = setInterval(tick, 30000);
  }
  function canJump() {
    if (cfg.jump === false || cfg.hidden || merged || fullscreenHidden) return false;
    if (dragging || hovered) return false;
    const st = currentState();
    if (st !== 'normal' && st !== 'edge') return false;
    if (lastIdleMs > 300000) return false;          /* 离开 >5min 停止 */
    if (lastIdleMs >= 0 && lastIdleMs < 1200) return false;  /* 正在打字/操作，不分散注意 */
    if (Date.now() - lastInteract < 1200) return false;
    if (Date.now() < bigMotionUntil) return false;  /* 摇一摇期间跳过推迟到摇完 */
    return true;
  }

  function currentState() {
    if (cfg.hidden || merged || fullscreenHidden) return 'hidden';
    if (dragging) return 'drag';
    if ((menuWin && !menuWin.isDestroyed() && menuWin.isVisible()) ||
        (chat && !chat.isDestroyed() && chat.isVisible())) return 'expand';
    if (isSnapped()) return 'edge';
    if (hovered) return 'hover';
    return 'normal';
  }
  function markInteract() { lastInteract = Date.now(); stopEgg(); }
  function pushState() {
    const st = currentState();
    [fab, edgeWin].forEach((w) => {
      if (w && !w.isDestroyed()) { try { w.webContents.send('assistant:state-changed', st); } catch (_) {} }
    });
  }
  function ringStatusOf(o) {
    if (!o.total) return 'empty';
    if (o.broken) return 'broken';
    if (o.done >= o.total) return o.streak >= 2 ? 'streak' : 'complete';
    return 'progress';
  }
  function ringColorOf() {
    try { const s = skinCore.get(assistantLook().skin); if (s && s.theme && s.theme.accent) return s.theme.accent; } catch (_) {}
    return '#e0507e';
  }
  let lastRingStatus = null, lastRingStreak = 0;
  function pushRing() {
    const o = overview();
    const st = ringStatusOf(o);
    const payload = {
      done: o.done, total: o.total, streak: o.streak, broken: o.broken,
      status: st, progress: o.total ? Math.max(0, Math.min(1, o.done / o.total)) : 0,
      color: ringColorOf(),
    };
    if (fab && !fab.isDestroyed()) {
      try { fab.webContents.send('assistant:ring', payload); } catch (_) {}
    }
    /* 行为彩蛋：连续完成多个任务抖花瓣；连胜达成花心亮 + 小气泡破掉 */
    const nowR = Date.now();
    if (lastRingStatus !== null && (st === 'complete' || st === 'streak') &&
        lastRingStatus !== 'complete' && lastRingStatus !== 'streak') {
      eggDoneAt.push(nowR); eggDoneAt = eggDoneAt.filter((t) => nowR - t < 300000);
      if (cfg.eggSeason !== false && seasonOf(new Date()) === 'summer') emitEgg('sweat', { season: true, force: true });
      else if (eggDoneAt.length >= 2) emitEgg('petalShake', {});
      else emitEgg('streakBubble', {});
    } else if (st === 'streak' && lastRingStreak < 2 && o.streak >= 2) {
      emitEgg('streakBubble', {});
    }
    /* 摇一摇（事件反馈）：任务完成中档 ±4°；连胜达成大档 ±6° + 发光 */
    if (lastRingStatus !== null && cfg.feedback !== false) {
      if ((st === 'complete' || st === 'streak') && lastRingStatus !== 'complete' && lastRingStatus !== 'streak') {
        emitMotion('shake', st === 'streak' ? 6 : 4, st === 'streak');
      } else if (st === 'streak' && lastRingStreak < 2 && o.streak >= 2) {
        emitMotion('shake', 6, true);
      }
    }
    lastRingStatus = st; lastRingStreak = o.streak;
  }
  function setHover(on) {
    markInteract();
    if (!!on === hovered) return;
    const st = currentState();
    if (st === 'hidden' || st === 'drag' || st === 'expand') {
      if (!on && st !== 'drag') { hovered = false; pushState(); }
      return;
    }
    hovered = !!on;
    /* 悬停放大在 3D 骨架内完成：不动窗口尺寸、不重设 setShape，杜绝切换闪烁 */
    [fab, edgeWin].forEach((w) => {
      if (w && !w.isDestroyed()) { try { w.webContents.send('assistant:hover', { on: hovered }); } catch (_) {} }
    });
    hoverScale = 1; hoverFrom = 1; hoverTarget = 1;
    animOrigin = Date.now(); floatFreeze = 0;
    pushState();
  }
  function startAnim() {
    if (animTimer) return;
    animTimer = setInterval(() => {
      syncHitTest();
      ensureFabBounds();
      const st = currentState();
      if (st === 'hidden' || dragging || sliding || !fab || fab.isDestroyed() || !fab.isVisible() || isSnapped()) return;
      const big = Date.now() < bigMotionUntil;
      const idle = Date.now() - lastInteract > 30000;
      /* 浮动、悬停放大、微动全部在 3D 骨架内完成；主进程绝不动窗口几何，
         避免透明 WebGL 窗口反复 setBounds/setShape 引发闪烁与残影。 */
      let mx = 0;
      if (!big && (cfg.float === false || idle) && cfg.micro !== false && st === 'normal') {
        if (Date.now() > microAt) {
          microAt = Date.now() + 10000 + Math.round(Math.random() * 5000);
          microUntil = microAt + 350; microDx = Math.random() < 0.5 ? -1 : 1;
        }
        if (Date.now() < microUntil) mx = microDx;
      }
      if (fab && !fab.isDestroyed()) {
        try { fab.webContents.send('assistant:micro', { dx: mx * 0.025 }); } catch (_) {}
      }
    }, 33);
  }
  function edgePayload() {
    const o = overview(), look = assistantLook();
    const ringState = ringStatusOf(o);
    return {
      edge: edgeSide || 'R', expanded: edgeExpanded, progress: edgeProgress,
      theme: o.theme, done: o.done, total: o.total, streak: o.streak, broken: o.broken,
      ringState: ringState, ringColor: ringColorOf(),
      statusProgress: o.total ? Math.max(0, Math.min(1, o.done / o.total)) : 0,
      skin: look.skin, mood: look.mood,
      size: cfg.size, rev: Math.round(cfg.size * EDGE_REVEAL_RATIO),
      sm: EDGE_SMALL_BOX, smAv: EDGE_SMALL_AV, fullRatio: EDGE_FULL_RATIO,
    };
  }
  function pushEdge() {
    if (edgeWin && !edgeWin.isDestroyed()) {
      try { edgeWin.webContents.send('edge:state', edgePayload()); } catch (_) {}
    }
    pushState();
  }
  /* 贴边半圆：贴边侧直角，外侧圆弧，露 直径×0.25；悬停 0.2s 滑出完整圆形头标（无文字） */
  function edgeBounds(side) {
    const wa = displayWorkArea(), s = side || edgeSide || 'R', n = cfg.size;
    const rev = Math.round(n * EDGE_REVEAL_RATIO);
    /* 内缩 8px：角色整体留在工作区内，绝不被屏幕边缘/任务栏裁掉身体 */
    const pad = 8;
    if (s === 'L' || s === 'R') {
      const x = s === 'L' ? wa.x + pad - rev : wa.x + wa.width - n - rev - pad;
      const y = Math.max(wa.y + pad, Math.min(wa.y + wa.height - n - pad, Math.round(edgeAnchorY - n / 2)));
      return { x: Math.round(x), y, width: n + rev, height: n };
    }
    const y = s === 'T' ? wa.y + pad - rev : wa.y + wa.height - n - rev - pad;
    const x = Math.max(wa.x + pad, Math.min(wa.x + wa.width - n - pad, Math.round(edgeAnchorX - n / 2)));
    return { x, y: Math.round(y), width: n, height: n + rev };
  }
  /* 贴边态不再用 setShape 裁半圆：Windows 会连可见像素一起裁，
     造成角色身体被隐形圆遮住。窗口本身已半嵌在屏幕外，屏幕外自然不可见。 */
  function edgeAnimate(to) {
    if (edgeAnim) { clearInterval(edgeAnim); edgeAnim = null; }
    const dur = to ? 200 : 250, t0 = Date.now(), from = edgeProgress;
    edgeAnim = setInterval(() => {
      if (!edgeWin || edgeWin.isDestroyed()) { clearInterval(edgeAnim); edgeAnim = null; return; }
      const k = Math.min(1, (Date.now() - t0) / dur);
      const e = to ? (1 - Math.pow(1 - k, 3)) : (k * k * k); /* 滑出 ease-out / 收回 ease-in */
      edgeProgress = from + (to - from) * e;
      syncHitTest(true);
      if (k >= 1) { clearInterval(edgeAnim); edgeAnim = null; edgeExpanded = !!to; pushEdge(); }
    }, 50);
  }
  /* 贴边态不自动吸附鼠标：悬停不滑出、不放大、不改形状；单击才出菜单 */
  function edgeEnter() { markInteract(); }
  function edgeLeave() {}
  /* 自动吸附不做任何预览引导：靠近边缘只在松手时直接吸附，
     避免额外全屏透明窗口造成闪烁与渲染进程崩溃。 */
  function hideSnapPreview() {}
  function nearestEdgeWithin(nx, ny, threshold) {
    const wa = displayWorkArea(), n = cfg.size;
    const dL = nx - wa.x, dR = (wa.x + wa.width) - (nx + n);
    const dT = ny - wa.y, dB = (wa.y + wa.height) - (ny + n);
    const list = [['L', dL], ['R', dR], ['T', dT], ['B', dB]];
    list.sort((a, b) => a[1] - b[1]);
    const best = list[0];
    return best[1] < threshold ? { side: best[0], dist: Math.max(0, best[1]) } : null;
  }
  function showEdge(side, anchorX, anchorY) {
    const b0 = (fab && !fab.isDestroyed()) ? fab.getBounds() : null;
    edgeSide = side || snappedEdge() || 'R';
    edgeAnchorX = typeof anchorX === 'number' ? anchorX : (b0 ? b0.x + b0.width / 2 : 0);
    edgeAnchorY = typeof anchorY === 'number' ? anchorY : (b0 ? b0.y + b0.height / 2 : 0);
    edgeExpanded = false; edgeProgress = 0;
    if (edgeHoverTimer) { clearTimeout(edgeHoverTimer); edgeHoverTimer = null; }
    if (edgeLeaveTimer) { clearTimeout(edgeLeaveTimer); edgeLeaveTimer = null; }
    if (edgeAnim) { clearInterval(edgeAnim); edgeAnim = null; }
    closeMenu(); selectionBar.close(); hideSnapPreview(); hideFab(); hideRestore();
    /* 异步兜底：防止启动/合并竞态下常驻窗被重新 show 形成双窗重叠 */
    setTimeout(() => {
      if (edgeWin && !edgeWin.isDestroyed() && fab && !fab.isDestroyed()) {
        try { fab.hide(); } catch (_) {}
      }
    }, 300);
    const b = edgeBounds();
    if (!edgeWin || edgeWin.isDestroyed()) {
      edgeWin = new BrowserWindow(Object.assign(b, {
        transparent: true, frame: false, resizable: false, movable: false,
        skipTaskbar: true, alwaysOnTop: true, hasShadow: false, focusable: false,
        backgroundColor: '#00000000',
        webPreferences: { preload: preloadPath(), contextIsolation: true, nodeIntegration: false },
      }));
      edgeWin.setAlwaysOnTop(true, 'floating');
      edgeWin.setIgnoreMouseEvents(true, { forward: true });
      edgeWin.webContents.once('did-finish-load', () => {
        if (edgeWin && !edgeWin.isDestroyed()) {
          try { edgeWin.showInactive(); } catch (_) {}
          try { pushSeason(); } catch (_) {}
          pushEdge();
        }
      });
      setTimeout(() => {
        if (edgeWin && !edgeWin.isDestroyed() && !edgeWin.isVisible()) {
          try { edgeWin.showInactive(); } catch (_) {}
        }
      }, 220);
      const look = assistantLook();
      edgeWin.loadFile(page('edge.html'), { query: { skin: look.skin, mood: look.mood } });
      edgeWin.on('closed', () => { edgeWin = null; });
    } else edgeWin.setBounds(b);
    try { edgeWin.setShape(null); } catch (_) {}
    syncHitTest(true);
    pushEdge();
    emitMotion('shake', 2, false);  /* 贴边吸附成功：小档 ±2° */
  }
  function hideEdge() {
    if (edgeHoverTimer) { clearTimeout(edgeHoverTimer); edgeHoverTimer = null; }
    if (edgeLeaveTimer) { clearTimeout(edgeLeaveTimer); edgeLeaveTimer = null; }
    if (edgeAnim) { clearInterval(edgeAnim); edgeAnim = null; }
    edgeExpanded = false; edgeProgress = 0;
    hideSnapPreview();
    if (edgeWin && !edgeWin.isDestroyed()) edgeWin.destroy();
    edgeWin = null;
    pushState();
  }
  function anchorBounds() {
    if (edgeWin && !edgeWin.isDestroyed()) return edgeWin.getBounds();
    if (fab && !fab.isDestroyed()) {
      if (decorActive) {
        const L = decorLayout(), b = fab.getBounds();
        return { x: b.x + L.aciX, y: b.y + L.aciY, width: L.size, height: L.size };
      }
      return fab.getBounds();
    }
    return null;
  }
  function setPassThrough(on) {
    cfg.passThrough = !!on; save();
    applyFabShape();
    [fab, chat].forEach((w) => { if (w && !w.isDestroyed()) w.webContents.send('assistant:cfg', passThroughPayload()); });
  }
  function passThroughPayload() {
    return { lowPower: !!cfg.lowPower, snapEdge: cfg.snapEdge !== false, passThrough: cfg.passThrough !== false,
      blink: cfg.blink !== false, float: cfg.float !== false, floatPeriod: Number(cfg.floatPeriod) || 3.6,
      size: cfg.size, micro: cfg.micro !== false,
      jump: cfg.jump !== false, jumpFreq: cfg.jumpFreq || 'normal', feedback: cfg.feedback !== false,
      eggTime: cfg.eggTime !== false, eggFestival: cfg.eggFestival !== false,
      eggFreq: cfg.eggFreq === 'low' ? 'low' : 'normal', eggSeason: cfg.eggSeason !== false,
      festivalOn: cfg.festivalOn !== false, festivalColor: cfg.festivalColor !== false,
      festivalOutfit: cfg.festivalOutfit !== false, festivalParticles: cfg.festivalParticles !== false,
      festivalSprint: cfg.festivalSprint !== false, festivalGifts: cfg.festivalGifts !== false,
      iconOrnaments: cfg.iconOrnaments !== false, festivalSkins: cfg.festivalSkins !== false,
      festivalWallpaper: cfg.festivalWallpaper !== false, birthdayGifts: cfg.birthdayGifts !== false,
      birthday: cfg.birthday || '', birthdayEggUnlocked: !!cfg.birthdayEggUnlocked, reduceMotion: !!cfg.reduceMotion,
      festSkin: cfg.festSkin || '', festManualOff: !!cfg.festManualOff, name: companionName() };
  }
  /* 半嵌入贴边判定：LEFT/RIGHT 半个身子在屏外，TOP/BOTTOM 同理 */
  function snappedEdge() {
    if (edgeWin && !edgeWin.isDestroyed()) return edgeSide;
    if (!fab || fab.isDestroyed()) return null;
    const b = fab.getBounds(), wa = displayWorkArea();
    if (b.x <= wa.x + 20 && b.x + b.width > wa.x + 8) return 'L';
    if (b.x + b.width >= wa.x + wa.width - 20 && b.x < wa.x + wa.width - 8) return 'R';
    if (b.y <= wa.y + 20 && b.y + b.height > wa.y + 8) return 'T';
    if (b.y + b.height >= wa.y + wa.height - 20 && b.y < wa.y + wa.height - 8) return 'B';
    return null;
  }
  function isSnapped() { return !!(edgeWin && !edgeWin.isDestroyed()) || !!snappedEdge(); }
  function peek() {}
  function unpeek() {}

  /* 独立菜单栏：不扩悬浮窗、不抢焦点（focusable:false + showInactive），
     彻底消除悬停扩窗/缩窗导致的闪烁与菜单裁切。 */
  let menuWin = null, menuGrace = null;
  function overview() {
    try {
      const d = JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'data.json'), 'utf8'));
      const key = (dt) => dt.getFullYear() + '-' + String(dt.getMonth() + 1).padStart(2, '0') + '-' + String(dt.getDate()).padStart(2, '0');
      const due = (d.plans || []).filter((p) => p && !p.temp && p.enabled && (p.days || []).includes(new Date().getDay()));
      const today = key(new Date());
      const done = Object.values((d.log && d.log[today]) || {}).filter((v) => v && v.status === 'done').length;
      let streak = 0; const cur = new Date();
      if (done === 0) cur.setDate(cur.getDate() - 1);
      for (let i = 0; i < 400; i++) {
        const k = key(cur);
        const dd = (d.plans || []).filter((p) => p && !p.temp && p.enabled && (p.days || []).includes(cur.getDay()));
        const c = Object.values((d.log && d.log[k]) || {}).filter((v) => v && v.status === 'done').length;
        if (!dd.length) { cur.setDate(cur.getDate() - 1); continue; }
        if (c > 0) { streak++; cur.setDate(cur.getDate() - 1); } else break;
      }
      /* 主题与强调色跟随主软件，聊天窗/菜单栏不另起一套配色 */
      const st = d.settings || {};
      let theme = st.theme || 'dark';
      if (theme === 'system') {
        theme = 'dark'; // 主进程无 matchMedia，跟随系统时按深色呈现
      } else if (theme === 'auto') {
        theme = (new Date().getHours() >= 18 || new Date().getHours() < 6) ? 'dark' : 'light';
      }
      let broken = false;
      try {
        const y = new Date(); y.setDate(y.getDate() - 1);
        const yk = key(y);
        const ydue = (d.plans || []).filter((p) => p && !p.temp && p.enabled && (p.days || []).includes(y.getDay()));
        const ydone = Object.values((d.log && d.log[yk]) || {}).filter((v) => v && v.status === 'done').length;
        broken = ydue.length > 0 && ydone === 0 && streak === 0;
      } catch (_) {}
      return {
        done: done, total: due.length, streak: streak, broken: broken,
        chatOpen: !!(chat && !chat.isDestroyed() && chat.isVisible()),
        mileage: Number(d.profile && d.profile.points) || 0,
        theme: theme === 'light' ? 'light' : 'dark',
        accent: st.accent || 'teal',
        snapped: isSnapped(),
      };
    } catch (_) { return { done: 0, total: 0, streak: 0, mileage: 0, theme: 'dark', accent: 'teal', snapped: false }; }
  }
  const dataPath = path.join(app.getPath('userData'), 'data.json');
  let cachedCompanionName = '阿刺';
  function companionName() {
    try {
      const d = JSON.parse(fs.readFileSync(dataPath, 'utf8')) || {};
      const n = d.aci && d.aci.identity && d.aci.identity.name;
      if (n) cachedCompanionName = String(n).trim().slice(0, 8) || '阿刺';
    } catch (_) {}
    return cachedCompanionName;
  }
  function broadcastName() {
    const n = companionName();
    [fab, chat, menuWin, edgeWin, restoreWin].forEach((w) => {
      if (w && !w.isDestroyed()) {
        try { w.webContents.send('assistant:name', n); } catch (_) {}
      }
    });
  }
  let dataWatch = null, dataWatchBusy = false, lastSyncTick = 0;
  function syncPayload() {
    let d = {};
    try { d = JSON.parse(fs.readFileSync(dataPath, 'utf8')) || {}; } catch (_) {}
    const st = d.settings || {};
    let theme = st.theme || 'dark';
    if (theme === 'system') theme = 'dark';
    else if (theme === 'auto') theme = (new Date().getHours() >= 18 || new Date().getHours() < 6) ? 'dark' : 'light';
    return {
      theme: theme === 'light' ? 'light' : 'dark',
      accent: st.accent || 'teal',
      mood: (d.aci && d.aci.mood) || 'idle',
      skin: (d.aci && d.aci.identity && d.aci.identity.skin) || 'rose',
      profile: d.profile || {},
      aci: d.aci || {},
      synced: !!merged,
      mainVisible: !!merged,
      overview: overview(),
    };
  }
  /* 一份会话数据，多处渲染：悬浮聊天窗与主软件聊天页共用 assistant-chat.json */
  const chatFile = path.join(app.getPath('userData'), 'assistant-chat.json');
  let chatWatch = null;
  function chatLoad() {
    try {
      const j = JSON.parse(fs.readFileSync(chatFile, 'utf8')) || {};
      return {
        messages: Array.isArray(j.messages) ? j.messages : [],
        draft: String(j.draft || ''), readAt: Number(j.readAt) || 0, rev: Number(j.rev) || 0,
      };
    } catch (_) { return { messages: [], draft: '', readAt: 0, rev: 0 }; }
  }
  function chatBroadcast() {
    const s = chatLoad();
    if (chat && !chat.isDestroyed()) { try { chat.webContents.send('assistant:chat-update', s); } catch (_) {} }
  }
  function chatSave(patch) {
    const cur = chatLoad();
    const next = Object.assign({}, cur, patch || {}, { rev: (cur.rev || 0) + 1 });
    if (Array.isArray(next.messages)) {
      const seen = new Set(), out = [];
      next.messages.slice(-200).forEach((m) => {
        if (!m || !m.text) return;
        const id = String(m.id || ('m-' + (m.ts || Date.now()) + '-' + out.length));
        if (seen.has(id)) return;
        seen.add(id);
        out.push(Object.assign({}, m, { id, ts: Number(m.ts) || Date.now() }));
      });
      out.sort((a, b) => (a.ts - b.ts) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      next.messages = out.slice(-200);
    }
    try { fs.writeFileSync(chatFile, JSON.stringify(next), 'utf8'); } catch (_) {}
    chatBroadcast();
    return next;
  }
  function startChatWatch() {
    if (chatWatch) return;
    try { chatWatch = fs.watch(chatFile, () => chatBroadcast()); } catch (_) {}
  }
  function pushSync() {
    const payload = syncPayload();
    /* 皮肤 / 心情 / 主题 / 菜单状态同步到所有渲染层，包括常驻悬浮体与贴边态 */
    [chat, fab, edgeWin].forEach((w) => {
      if (w && !w.isDestroyed()) { try { w.webContents.send('assistant:sync', payload); } catch (_) {} }
    });
    pushRing();
    pushEdge();
  }
  function startDataWatch() {
    try {
      if (dataWatch) return;
      dataWatch = fs.watch(dataPath, () => {
        if (dataWatchBusy) return;
        dataWatchBusy = true;
        setTimeout(() => { dataWatchBusy = false; pushSync(); broadcastName(); try { pushSeason(); } catch (_) {} }, 160);
      });
      /* fs.watch 在部分磁盘上会漏事件：按 mtime 兜底轮询，保证改名/换皮肤实时同步到悬浮体与贴边态 */
      let lastMtime = 0;
      try { lastMtime = fs.statSync(dataPath).mtimeMs; } catch (_) {}
      setInterval(() => {
        let m = 0;
        try { m = fs.statSync(dataPath).mtimeMs; } catch (_) { return; }
        if (m === lastMtime) return;
        lastMtime = m;
        pushSync(); broadcastName(); try { pushSeason(); } catch (_) {}
      }, 2000);
    } catch (_) {}
  }
  async function aciActionProxy(action, payload) {
    let disk = {};
    try { disk = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) || {}; } catch (_) {}
    /* 主软件打开时（合并态或主窗可见），交给主软件执行并等待回执，自动同步 */
    if (disk.mainVisible || merged) {
      const t = Date.now() + Math.random();
      const p = Object.assign({}, disk, { hostCmd: { t, action, payload: payload || {} } });
      fs.writeFileSync(cfgPath, JSON.stringify(p), 'utf8');
      for (let i = 0; i < 40; i++) {
        await new Promise((r) => setTimeout(r, 120));
        let rep;
        try { rep = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) || {}; } catch (_) { continue; }
        if (rep.hostReply && rep.hostReply.t === t) return rep.hostReply.r || { ok: false };
      }
      return { ok: false, message: '主软件没响应，稍后再试' };
    }
    if (typeof localAciAction === 'function') {
      try { return await localAciAction(action, payload || {}); }
      catch (e) { return { ok: false, message: String(e && e.message || e) }; }
    }
    return { ok: false, message: '当前模式暂不支持该操作' };
  }
  function menuBounds() {
    const wa = displayWorkArea();
    const w = 236, h = 290;
    const b = anchorBounds()
      || { x: wa.x + wa.width - cfg.size - 24, y: wa.y + wa.height - cfg.size - 24, width: cfg.size, height: cfg.size };
    let x = b.x + b.width + 2;
    if (x + w > wa.x + wa.width - 8) x = b.x - w - 2;
    x = Math.max(wa.x + 8, Math.min(wa.x + wa.width - w - 8, Math.round(x)));
    let y = Math.round(b.y + b.height / 2 - h / 2);
    y = Math.max(wa.y + 8, Math.min(wa.y + wa.height - h - 8, y));
    return { x: x, y: y, width: w, height: h };
  }
  function menuSize(h) {
    if (!menuWin || menuWin.isDestroyed()) return;
    const want = Math.max(180, Math.min(420, Math.round(Number(h) || 290)));
    const b = menuWin.getBounds(), wa = displayWorkArea();
    let y = Math.min(b.y, wa.y + wa.height - want - 8);
    y = Math.max(wa.y + 8, Math.round(y));
    menuWin.setBounds({ x: b.x, y: y, width: b.width, height: want });
  }
  function closeMenu() {
    if (menuGrace) { clearTimeout(menuGrace); menuGrace = null; }
    if (menuWin && !menuWin.isDestroyed()) menuWin.destroy();
    menuWin = null;
  }
  function cursorOnDisplay(p) {
    try {
      return screen.getAllDisplays().some((d) => {
        const b = d.bounds;
        return p.x >= b.x && p.x <= b.x + b.width && p.y >= b.y && p.y <= b.y + b.height;
      });
    } catch (_) { return true; }
  }
  function menuLeave() {
    if (menuGrace) clearTimeout(menuGrace);
    /* 菜单不再「一离开就没」：留足阅读时间；悬浮体与菜单之间的走廊算安全区；
       熄屏/休眠唤醒后光标可能落到屏幕外，此时绝不收起。 */
    menuGrace = setTimeout(() => {
      if (!menuWin || menuWin.isDestroyed()) return;
      const p = screen.getCursorScreenPoint();
      if (!cursorOnDisplay(p)) return;
      const mb = menuWin.getBounds();
      const fb = fab && !fab.isDestroyed() ? fab.getBounds() : null;
      const pad = 18;
      const inside = (b) => b && p.x >= b.x - pad && p.x <= b.x + b.width + pad && p.y >= b.y - pad && p.y <= b.y + b.height + pad;
      const corridor = fb && p.x >= Math.min(fb.x, mb.x) - pad && p.x <= Math.max(fb.x + fb.width, mb.x + mb.width) + pad &&
        p.y >= Math.min(fb.y, mb.y) - pad && p.y <= Math.max(fb.y + fb.height, mb.y + mb.height) + pad;
      if (inside(mb) || inside(fb) || corridor) return;
      closeMenu();
    }, 8000);
  }
  function menuEnter() {
    if (menuGrace) { clearTimeout(menuGrace); menuGrace = null; }
  }
  function openMenu() {
    closeMenu();
    menuWin = new BrowserWindow(Object.assign(menuBounds(), {
      transparent: true, frame: false, resizable: false, movable: false,
      skipTaskbar: true, alwaysOnTop: true, hasShadow: false, focusable: false,
      backgroundColor: '#00000000',
      webPreferences: { preload: preloadPath(), contextIsolation: true, nodeIntegration: false },
    }));
    menuWin.setAlwaysOnTop(true, 'floating');
    menuWin.setIgnoreMouseEvents(false);
    const sendOverview = () => {
      if (menuWin && !menuWin.isDestroyed()) menuWin.webContents.send('assistant:overview', overview());
      const showClose = !!(chat && !chat.isDestroyed() && chat.isVisible());
      if (menuWin && !menuWin.isDestroyed()) menuWin.webContents.send('assistant:chat-open', showClose);
    };
    menuWin.webContents.once('did-finish-load', sendOverview);
    menuWin.loadFile(page('menu.html'));
    menuWin.showInactive();
    setTimeout(sendOverview, 160);
  }
  /* 隐藏后留一个极小的恢复条，避免「藏起来就找不回来了」 */
  let restoreWin = null;
  function hideRestore() {
    if (restoreWin && !restoreWin.isDestroyed()) restoreWin.destroy();
    restoreWin = null;
  }
  function showRestore() {
    if (merged || fullscreenHidden || restoreWin) return;
    const b = anchorBounds() || { x: waX(), y: waY() };
    const wa = displayWorkArea();
    let x = Math.max(wa.x + 8, Math.min(wa.x + wa.width - 92, Math.round(b.x)));
    let y = Math.max(wa.y + 8, Math.min(wa.y + wa.height - 32, Math.round(b.y)));
    restoreWin = new BrowserWindow({
      x, y, width: 84, height: 28, frame: false, transparent: true, resizable: false,
      movable: false, skipTaskbar: true, alwaysOnTop: cfg.alwaysOnTop !== false,
      focusable: false, backgroundColor: '#00000000',
      webPreferences: { preload: preloadPath(), contextIsolation: true, nodeIntegration: false },
    });
    restoreWin.setAlwaysOnTop(cfg.alwaysOnTop !== false, 'floating');
    restoreWin.loadFile(page('restore.html'));
  }
  function waX() { const wa = displayWorkArea(); return wa.x + wa.width - 120; }
  function waY() { const wa = displayWorkArea(); return wa.y + wa.height - 100; }
  function menuAction(act) {
    closeMenu();
    if (act === 'close') return;
    if (act === '__context') { openMenu(); return; }
    if (act === 'chat') openChat();
    else if (act === 'detail' || act === 'stats') {
      /* 跳转主软件对应位置：查看详情→今日任务列表，连胜 / 里程→统计页 */
      const view = act === 'stats' ? 'stats' : 'today';
      const anchor = act === 'stats' ? '' : 'task-pool';
      if (openMain) openMain({ view, anchor });
      return;
    }
    else if (act === 'closeChat') { closeChat(); }
    else if (act === 'main') { if (openMain) openMain(); }
    else if (act === 'snap') { if (isSnapped()) restoreFromEdge(); else snapToEdge(); }
    else if (act === 'hide') setHidden(true);
    else if (act === 'quit') {
      cfg.hidden = true; save();
      iconEgg.destroy(); closeGrabWin();
      closeMenu(); closeChat(); hideFab(); hideRestore(); hideEdge();
      try { if (opts.onQuit) opts.onQuit(); } catch (_) {}
    }
  }
  let fullscreenHidden = false, fsProc = null, watchdog = null, foregroundProc = '';
  /* 常驻 PowerShell 一条进程同时盯：全屏状态、前台程序名、UIA 选区（零副作用）。
     事件驱动，只开一条，不额外拉起进程。 */
  function startDesktopWatch() {
    if (fsProc) return;
    try {
      const { spawn } = require('node:child_process');
      const script = "$sig='[DllImport(\"user32.dll\")] public static extern IntPtr GetForegroundWindow(); " +
        "[DllImport(\"user32.dll\")] public static extern bool GetWindowRect(IntPtr h, out System.Drawing.Rectangle r); " +
        "[DllImport(\"user32.dll\")] public static extern int GetWindowLong(IntPtr h, int nIndex); " +
        "[DllImport(\"user32.dll\")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);'; " +
        "Add-Type -MemberDefinition $sig -Name W -Namespace P -ReferencedAssemblies System.Drawing; " +
        "$last=''; while($true){ $h=[P.W]::GetForegroundWindow(); $r=New-Object System.Drawing.Rectangle; " +
        "[void][P.W]::GetWindowRect($h,[ref]$r); $s=[System.Windows.Forms.Screen]::FromHandle($h); " +
        "$b=if($s){$s.Bounds}else{[System.Windows.Forms.Screen]::PrimaryScreen.Bounds}; " +
        "$st=[P.W]::GetWindowLong($h,-16); " +
        "$fs=($r.Width -ge $b.Width -and $r.Height -ge $b.Height -and (($st -band 0x00C00000) -eq 0)); " +
        "$pid0=0; [void][P.W]::GetWindowThreadProcessId($h,[ref]$pid0); " +
        "$proc=try{(Get-Process -Id $pid0 -ErrorAction Stop).ProcessName}catch{''}; " +
        "$t=''; try{ $el=[System.Windows.Automation.AutomationElement]::FocusedElement; " +
        "$p=$el.GetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern); " +
        "$sa=$p.GetSelection(); if($sa.Length -gt 0){$t=$sa[0].GetText(-1)} }catch{}; " +
        "$b64=if($t){[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($t))}else{''}; " +
        "$line=('FS|' + $(if($fs){'1'}else{'0'}) + '|' + $proc + '|' + $b64); " +
        "if($line -ne $last){$last=$line; Write-Output $line}; Start-Sleep -Milliseconds 600 }";
      fsProc = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
        'Add-Type -AssemblyName System.Windows.Forms,UIAutomationClient,UIAutomationTypes; ' + script],
        { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
      let buf = '';
      fsProc.stdout.on('data', (chunk) => {
        buf += String(chunk);
        const lines = buf.split(/\r?\n/);
        buf = lines.pop() || '';
        lines.forEach((ln) => {
          const parts = String(ln || '').trim().split('|');
          if (parts[0] !== 'FS') return;
          const on = parts[1] === '1', proc = parts[2] || '';
          let sel = '';
          try { sel = Buffer.from(parts[3] || '', 'base64').toString('utf8'); } catch (_) {}
          if (proc !== foregroundProc) {
            foregroundProc = proc;
            if (selectionBar) selectionBar.close();
          }
          const c = getSelectionCfg();
          const wantHide = cfg.autoHideFullscreen !== false && on;
          if (wantHide !== fullscreenHidden) {
            fullscreenHidden = wantHide;
            if (wantHide) { hideFab(); if (chat && !chat.isDestroyed()) chat.hide(); closeMenu(); hideEdge(); }
            else if (!cfg.hidden && !merged) showFabOrEdge();
          }
          if (on || cfg.hidden || merged) { if (selectionBar) selectionBar.close(); return; }
          if (c.auto) selectionBar && selectionBar.onSelection(sel, proc);
        });
      });
      fsProc.on('exit', () => { fsProc = null; });
    } catch (_) {}
  }
  function getSelectionCfg() {
    let disk = {};
    try { disk = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) || {}; } catch (_) {}
    return Object.assign({}, cfg, disk);
  }
  /* 划词工具条：与悬浮菜单完全独立，按选区有无切换 */
  const selectionBar = createSelectionBar({
    app, BrowserWindow, ipcMain, screen, clipboard, shell, page, preloadPath,
    getCfg: getSelectionCfg,
    saveCfg: save,
    isAvailable: () => !cfg.hidden && !merged && !fullscreenHidden && getSelectionCfg().selectionBar !== false,
    getForegroundProc: () => foregroundProc,
    setForegroundProc: (p) => { foregroundProc = p || foregroundProc; },
    getFabBounds: () => anchorBounds(),
    openChatWithText: (text) => {
      openChat();
      const w = createChat();
      const push = () => { try { w.webContents.send('assistant:ask-selection', String(text || '')); } catch (_) {} };
      w.webContents.once('did-finish-load', push);
      setTimeout(push, 220);
    },
  });
  function startFocusWatchdog() {
    if (watchdog) return;
    watchdog = setInterval(() => {
      try {
        /* 万一意外聚焦，立刻还焦点给底层窗口 */
        if (fab && !fab.isDestroyed() && fab.isFocused()) fab.blur();
        /* 穿透开关看门狗：形状被系统清掉时补回，防止透明窗吃掉点击 */
        if (cfg.passThrough !== false && fab && !fab.isDestroyed() && fab.getShape()) applyFabShape();
        syncHitTest(true);
        /* 主窗显隐合并态兜底：fs.watch 偶发丢事件时也能在 2s 内自愈 */
        try {
          const disk = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) || {};
          if ('mainVisible' in disk && !!disk.mainVisible !== merged) {
            if (disk.mainVisible) merge(); else unmerge();
          }
          if (!cfg.hidden && !merged && !fullscreenHidden && !(edgeWin && !edgeWin.isDestroyed()) && fab && !fab.isDestroyed() && !fab.isVisible()) {
            showFab();
          }
        } catch (_) {}
      } catch (_) {}
    }, 2000);
  }

  function chatBounds() {
    const wa = displayWorkArea();
    const w = 344, h = 458;
    let x = wa.x + wa.width - w - 16;
    let y = wa.y + wa.height - h - 100;
    const b = anchorBounds();
    if (b) {
      /* 贴身：悬浮体在右半屏 → 聊天窗放左侧，反之放右侧 */
      const rightHalf = (b.x + b.width / 2) >= (wa.x + wa.width / 2);
      x = rightHalf ? b.x - w - 10 : b.x + b.width + 10;
      y = b.y + cfg.size - h;
      x = Math.max(wa.x + 8, Math.min(wa.x + wa.width - w - 8, Math.round(x)));
      y = Math.max(wa.y + 8, Math.min(wa.y + wa.height - h - 8, Math.round(y)));
    }
    return { x: Math.round(x), y: Math.round(y), width: w, height: h };
  }
  function createChat() {
    if (chat && !chat.isDestroyed()) { chat.show(); chat.focus(); return chat; }
    chatLocked = false; chatReady = false;
    const look = assistantLook();
    chat = new BrowserWindow(Object.assign(chatBounds(), {
      minWidth: 320, minHeight: 420, maxWidth: 360, maxHeight: 480,
      frame: false, transparent: false, backgroundColor: '#171a2e', alwaysOnTop: true,
      skipTaskbar: true, resizable: true,
      webPreferences: { preload: preloadPath(), contextIsolation: true, nodeIntegration: false },
    }));
    chat.setAlwaysOnTop(true, 'floating');
    chat.loadFile(page('fab-chat.html'), { query: { skin: look.skin, mood: look.mood } });
    chat.webContents.once('did-finish-load', () => { chatReady = true; pushSync(); });
    chat.webContents.on('render-process-gone', () => { chat = null; chatReady = false; });
    chat.webContents.on('did-fail-load', () => { try { chat.destroy(); } catch (_) {} chat = null; });
    startDataWatch(); startChatWatch();
    /* 聊天窗是持续存在的容器，不是浮层：失焦/点外部/点阿刺都不关 */
    chat.on('closed', () => { chat = null; chatLocked = false; chatReady = false; pushState(); });
    selectionBar.close();
    return chat;
  }
  function openChat() {
    selectionBar.close();
    if (cfg.hidden) setHidden(false);
    const w = createChat();
    if (!w.isVisible()) w.show();
    w.focus();
    w.webContents.once('did-finish-load', () => w.webContents.send('assistant:focus-input'));
    w.webContents.send('assistant:focus-input');
  }
  /* 缩回头标（切换入口时用，不销毁、不丢上下文） */
  function hideChat() {
    if (chat && !chat.isDestroyed()) chat.hide();
    pushState();
  }
  function closeChat() {
    if (chat && !chat.isDestroyed()) chat.close();
    pushState();
  }
  function setHidden(v) {
    closeMenu(); selectionBar.close(); if (v) hideEdge();
    cfg.hidden = !!v; save();
    if (cfg.hidden) { hideFab(); closeChat(); showRestore(); }
    else showFabOrEdge();
    try { syncDecor(); } catch (_) {}
  }
  function reveal() { cfg.hidden = false; merged = false; save(); hideRestore(); showFabOrEdge(); try { syncDecor(); } catch (_) {} }
  function merge() {
    closeMenu(); selectionBar.close(); hideEdge();
    merged = true; hideFab(); closeChat(); pushSync();
    try { syncDecor(); } catch (_) {}
  }
  function unmerge() {
    merged = false; showFabOrEdge(); pushSync();
    try { syncDecor(); } catch (_) {}
  }
  function setSize(n) {
    cfg.size = [72, 96, 112].indexOf(Number(n)) >= 0 ? Number(n) : 96;
    save();
    if (fab && !fab.isDestroyed()) fab.setBounds(windowBoundsForAci(cfg.x, cfg.y));
    if (restoreWin && !restoreWin.isDestroyed()) restoreWin.setPosition(fab ? fab.getBounds().x : restoreWin.getBounds().x, fab ? fab.getBounds().y : restoreWin.getBounds().y);
    if (fab) fab.webContents.send('assistant:size', cfg.size);
    try { syncDecor(); } catch (_) {}
    hoverScale = 1; hoverFrom = 1; hoverTarget = 1;
    if (edgeWin && !edgeWin.isDestroyed()) { edgeWin.setBounds(edgeBounds()); try { edgeWin.setShape(null); } catch (_) {} syncHitTest(true); pushEdge(); }
    pushRing();
  }
  function nearestEdge(b) {
    const wa = displayWorkArea();
    const dl = Math.abs(b.x - wa.x), dr = Math.abs(wa.x + wa.width - (b.x + b.width));
    const dt = Math.abs(b.y - wa.y), db = Math.abs(wa.y + wa.height - (b.y + b.height));
    const m = Math.min(dl * 0.6, dr * 0.6, dt, db);
    if (m === dl * 0.6) return 'L';
    if (m === dr * 0.6) return 'R';
    if (m === dt) return 'T';
    return 'B';
  }
  function snapToEdge(side) {
    const b = anchorBounds();
    if (!b) return;
    if (!isSnapped()) cfg.snapPrev = { x: b.x, y: b.y };
    showEdge(side || nearestEdge(b), b.x + b.width / 2, b.y + b.height / 2);
    save();
  }
  function restoreFromEdge() {
    const p = cfg.snapPrev || defaultPos();
    const pos = clampPos(p.x, p.y);
    hideEdge();
    showFab();
    cfg.x = pos.x; cfg.y = pos.y; cfg.snapPrev = null; save();
    fab.setBounds(windowBoundsForAci(pos.x, pos.y));
    try { syncDecor(); } catch (_) {}
  }

  /* 小窗聊天：与软件内阿刺共用电台配置，可单独切换模型；模型不可用时回落本地角色台词 */
  const MODEL_LIST = [
    { id: '', label: '跟随软件设置' },
    { id: 'meituan', label: 'LongCat（美团长猫）' },
    { id: 'zhipu', label: 'GLM-4.7-Flash（智谱）' },
    { id: 'qwen', label: 'Qwen3-4B（本机 Ollama）' },
    { id: 'custom', label: '自定义模型' },
    { id: 'table', label: '极速模式（只答本机数据）' },
  ];
  function effectiveAla() {
    const raw = cfg.alaRaw || {};
    const runtime = cfg.alaRuntime || alaCfg || null;
    const mode = cfg.chatModel || (raw && raw.mode) || (runtime && runtime.mode) || '';
    const base = Object.assign({}, raw, runtime || {});
    const LC = { endpoint: 'https://api.longcat.chat/openai', model: 'LongCat-Flash-Chat' };
    const ZP = { endpoint: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4.7-flash' };
    if (mode === 'table') return Object.assign({}, base, { mode: 'table', enabled: false });
    if (mode === 'meituan') return Object.assign({}, base, {
      mode: 'meituan', kind: 'openai', endpoint: String(base.meituanEndpoint || LC.endpoint),
      model: String(base.meituanModel || LC.model), apiKey: String(base.meituanKey || ''),
      enabled: base.enabled !== false && !!base.meituanKey,
    });
    if (mode === 'zhipu') return Object.assign({}, base, {
      mode: 'zhipu', kind: 'openai', endpoint: String(base.zhipuEndpoint || ZP.endpoint),
      model: String(base.zhipuModel || ZP.model), apiKey: String(base.zhipuKey || ''),
      enabled: base.enabled !== false && !!base.zhipuKey,
    });
    if (mode === 'custom') return Object.assign({}, base, {
      mode: 'custom', kind: base.kind === 'openai' ? 'openai' : 'ollama', enabled: base.enabled !== false,
    });
    if (mode === 'qwen') return Object.assign({}, base, {
      mode: 'qwen', kind: 'ollama', endpoint: String(base.endpoint || 'http://127.0.0.1:11434'),
      model: String(base.model || 'qwen3:4b'), enabled: base.enabled !== false,
    });
    return runtime || Object.assign({}, base, { enabled: false });
  }
  function modelsPayload() {
    const eff = effectiveAla();
    return {
      mode: cfg.chatModel || ((cfg.alaRaw && cfg.alaRaw.mode) || (eff && eff.mode) || ''),
      model: eff && eff.model ? eff.model : '',
      enabled: !!(eff && eff.enabled),
      list: MODEL_LIST,
      raw: Object.assign({}, cfg.alaRaw || {}, cfg.alaRuntime || {}),
    };
  }
  function setChatModel(mode) {
    const valid = MODEL_LIST.some((m) => m.id === mode);
    cfg.chatModel = valid ? String(mode) : '';
    save();
    [fab, chat].forEach((w) => { if (w && !w.isDestroyed()) w.webContents.send('assistant:models', modelsPayload()); });
    return modelsPayload();
  }
  function localReply(s) {
    if (/你好|嗨|在吗/.test(s)) return '（抬了抬头）在。有事说事。';
    if (/(?:改名|以后叫你)/.test(s)) return '名字的事，去软件里跟我说。这儿我记不住。';
    if (/任务|计划|打卡/.test(s)) return '今天的账，软件里算得清。我在这儿只陪你说话。';
    return '（瞥了一眼）' + s.slice(0, 18) + '……这句我记下了，进软件里再细说。';
  }
  async function chatReply(text) {
    const s = String(text || '').trim();
    if (!s) return { text: '' };
    const c = effectiveAla();
    if (c && c.enabled !== false) {
      try {
        const alaLLM = require('./ala-llm');
        const cfgLLM = alaLLM.cfgOf(c);
        if (cfgLLM.enabled) {
          const facts = (getFacts && getFacts()) || '';
          const messages = [
            { role: 'system', content: alaLLM.SYSTEM + '\n【本机真实资料】\n' + facts },
            { role: 'user', content: s },
          ];
          const r = await alaLLM.ask(cfgLLM, messages, alaLLM.nodeTransport(), { maxChars: 240 });
          if (r && r.text) return { text: String(r.text).trim(), model: r.model };
        }
      } catch (_) {}
    }
    return { text: localReply(s), model: '极速模式' };
  }

  /* 常驻后台独立进程：主进程通过设置页写 assistant.json，这里 watch 到变化后应用。
     显示字段（hidden/size/低功耗/贴边/穿透）直接同步；一次性命令放 cmd 字段。 */
  let watcher = null, watchBusy = false, watchPending = false;
  const ownedChannels = [];
  function handle(channel, fn) {
    try { ipcMain.removeHandler(channel); } catch (_) {}
    ipcMain.handle(channel, fn);
    ownedChannels.push(channel);
  }
  function startWatch() {
    try {
      if (watcher) return;
      function scanCfg() {
          watchBusy = true;
          setTimeout(() => {
          watchBusy = false;
          if (watchPending) { watchPending = false; setTimeout(scanCfg, 0); }
          let disk;
          try { disk = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) || {}; } catch (_) { return; }
          /* 显示字段同步 */
          if ('size' in disk && disk.size !== cfg.size) setSize(disk.size);
          const lowChanged = 'lowPower' in disk && disk.lowPower !== cfg.lowPower;
          const snapChanged = 'snapEdge' in disk && disk.snapEdge !== cfg.snapEdge;
          const passChanged = 'passThrough' in disk && disk.passThrough !== cfg.passThrough;
          if (lowChanged) cfg.lowPower = !!disk.lowPower;
          if (snapChanged) cfg.snapEdge = !!disk.snapEdge;
          if (passChanged) cfg.passThrough = !!disk.passThrough;
          if (lowChanged || snapChanged || passChanged) {
            applyFabShape();
            [fab, chat, edgeWin].forEach((w) => { if (w && !w.isDestroyed()) w.webContents.send('assistant:cfg', passThroughPayload()); });
          }
          ['iconEgg', 'logoProbe', 'allowPullOut'].forEach((k) => {
            if (k in disk && !!disk[k] !== !!cfg[k]) cfg[k] = !!disk[k];
          });
          if ('hidden' in disk && !!disk.hidden !== !!cfg.hidden) setHidden(!!disk.hidden);
          if ('alaRuntime' in disk) cfg.alaRuntime = disk.alaRuntime || null;
          if ('festSkin' in disk && (disk.festSkin !== cfg.festSkin || ('festManualOff' in disk && !!disk.festManualOff !== !!cfg.festManualOff))) {
            cfg.festSkin = disk.festSkin || '';
            cfg.festManualOff = !!disk.festManualOff;
            pushSeason();
          }
          var festKeys = ['festivalOn', 'festivalColor', 'festivalOutfit', 'festivalParticles',
            'festivalSprint', 'festivalGifts', 'iconOrnaments', 'festivalSkins', 'festivalWallpaper', 'birthdayGifts', 'reduceMotion'];
          if ('birthday' in disk && disk.birthday !== cfg.birthday) { cfg.birthday = disk.birthday || ''; maybeLockBirthdayOpen(); pushSeason(); try { syncDecor(); } catch (_) {} }
          if ('birthdayEggUnlocked' in disk) cfg.birthdayEggUnlocked = !!disk.birthdayEggUnlocked;
          var festChanged = false;
          festKeys.forEach(function (k) {
            if (k in disk && !!disk[k] !== !!cfg[k]) { cfg[k] = !!disk[k]; festChanged = true; }
          });
          if (festChanged) pushSeason();
          if ('alaRaw' in disk) cfg.alaRaw = disk.alaRaw || null;
          if ('chatModel' in disk && disk.chatModel !== cfg.chatModel) cfg.chatModel = disk.chatModel || '';
          if ('shortcuts' in disk && disk.shortcuts) {
            const ns = Object.assign({}, cfg.shortcuts || {}, disk.shortcuts);
            if (ns.chat !== (cfg.shortcuts || {}).chat || ns.toggle !== (cfg.shortcuts || {}).toggle ||
                ns.selection !== (cfg.shortcuts || {}).selection) {
              cfg.shortcuts = {
                chat: String(ns.chat || ''), toggle: String(ns.toggle || ''),
                selection: String(ns.selection || 'Ctrl+Shift+Q'),
              };
              registerShortcuts();
            }
          }
          if ('autoHideFullscreen' in disk) {
            cfg.autoHideFullscreen = !!disk.autoHideFullscreen;
            if (!cfg.autoHideFullscreen && fullscreenHidden) {
              fullscreenHidden = false;
              if (!cfg.hidden && !merged) showFabOrEdge();
            }
          }
          ['selectionBar', 'selectionAuto', 'selectionClipboard', 'float', 'blink', 'micro',
            'jump', 'feedback', 'eggTime', 'eggFestival'].forEach((k) => { if (k in disk) cfg[k] = !!disk[k]; });
          if ('eggFreq' in disk) cfg.eggFreq = disk.eggFreq === 'low' ? 'low' : 'normal';
          if ('floatPeriod' in disk) cfg.floatPeriod = Math.max(3, Math.min(5, Number(disk.floatPeriod) || 3.6));
          if ('jumpFreq' in disk) cfg.jumpFreq = ['quiet', 'normal', 'active'].indexOf(disk.jumpFreq) >= 0 ? disk.jumpFreq : 'normal';
          jumpNextAt = Date.now() + nextJumpDelay();
          if ('selectionActions' in disk && Array.isArray(disk.selectionActions)) cfg.selectionActions = disk.selectionActions;
          if ('selectionDelay' in disk) cfg.selectionDelay = Number(disk.selectionDelay) || 300;
          ['selectionExclude', 'selectionTranslate', 'selectionSearchUrl', 'selectionTranslateUrl'].forEach((k) => {
            if (k in disk) cfg[k] = String(disk[k] || '');
          });
          [fab, chat].forEach((w) => { if (w && !w.isDestroyed()) w.webContents.send('assistant:models', modelsPayload()); });
          if ('syncTick' in disk && disk.syncTick !== lastSyncTick) { lastSyncTick = disk.syncTick; pushSync(); }
          if ('mainVisible' in disk) pushSync();
          /* 主窗口显示/隐藏：独立进程据此合并进软件头标，避免桌面上两个阿刺 */
          if ('mainVisible' in disk && !!disk.mainVisible !== merged) {
            if (disk.mainVisible) merge(); else unmerge();
          }
          /* 一次性命令：主进程写 cmd:{t,act} */
          try {
            const cmd = disk.cmd;
            if (cmd && cmd.t && cmd.t !== lastCmdT) {
              lastCmdT = cmd.t;
              if (cmd.act === 'chatReply') {
                chatReply(cmd.text).then((r) => acsiCfgWrite({ cmdReply: { t: cmd.t, r: r } }))
                  .catch(() => acsiCfgWrite({ cmdReply: { t: cmd.t, r: { text: '（瞥了一眼）这句我收到了，进软件里再细说。' } } }));
              }
              else if (cmd.act === 'openChat') openChat();
              else if (cmd.act === 'hideChat') hideChat();
              else if (cmd.act === 'closeChat') closeChat();
              else if (cmd.act === 'reveal') reveal();
              else if (cmd.act === 'comeOut') iconEgg.comeOut();
              else if (cmd.act === 'probeGrab') showGrabWin(null, 'peek');
              else if (cmd.act === 'iconEnter') showGrabWin(null, 'enter');
              else if (cmd.act === 'iconExit') showGrabWin(null, 'exit');
              else if (cmd.act === 'probeGrabEnd') { if (!grabActive) closeGrabWin(); }
              else if (cmd.act === 'festEgg') emitEgg(({ spring: 'bow', midautumn: 'mooncake', national: 'waveflag', christmas: 'giftlift', birthday: 'birthdaySong' })[cmd.festival] || 'giftlift', { festival: true, force: true });
              else if (cmd.act === 'giftSeq') startGiftSeq({ prop: cmd.prop || 'gift', festival: cmd.festival || '' });
              else if (cmd.act === 'birthdayGift') startBirthdaySeq();
              else if (cmd.act === 'hide') setHidden(true);
            }
          } catch (_) {}
        }, 120);
      }
      watcher = fs.watch(cfgPath, () => {
        if (watchBusy) { watchPending = true; return; }
        scanCfg();
      });
    } catch (_) {}
  }
  /* 「阿刺进图标」彩蛋：拖到软件图标旁低速放过去 → 接近发亮 → 从边缘钻入 → 在家 → 出来 */
  const iconEgg = createIconEgg({
    screen,
    getFab: () => fab,
    getCfg: () => cfg,
    saveCfg: save,
    showFab,
    hideFab,
    emitGlow: (on, a, ms) => {
      if (on) emitMotion('shake', 2, true);
      [fab, edgeWin].forEach((w) => {
        if (w && !w.isDestroyed()) { try { w.webContents.send('assistant:iconGlow', { on: !!on, ms: ms || 300 }); } catch (_) {} }
      });
    },
    onComeOut: () => { dragging = false; showFab(); pushState(); try { syncDecor(); } catch (_) {} },
  });

  /* 「探头后被拖出来」：探头期间在图标探出部分覆盖透明抓取层（+4px 容差、抓手光标），
     抓住后 <30px 弹回，≥30px 带阻尼被抽出来，落到桌面成为正常悬浮助手。 */
  let grabWin = null, grabBase = null, grabVec = { x: 0, y: 0 }, grabAnchor = null, grabActive = false, grabHoldAt = 0;
  /* 让 Logo 探头的「在家」保持时间可被本进程续期：探头期间探头被指着/抓着时不缩回去 */
  function setProbeHold(ms) {
    const now = Date.now();
    if (ms > 0 && now - grabHoldAt < 120) return;
    grabHoldAt = now;
    try {
      let disk = {};
      try { disk = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) || {}; } catch (_) {}
      disk.probeHoldUntil = ms > 0 ? now + ms : 0;
      fs.writeFileSync(cfgPath, JSON.stringify(disk), 'utf8');
    } catch (_) {}
  }
  function closeGrabWin() {
    if (grabWin && !grabWin.isDestroyed()) grabWin.destroy();
    grabWin = null; grabBase = null; grabVec = { x: 0, y: 0 }; grabAnchor = null; grabActive = false;
  }
  function showGrabWin(anchor, phase) {
    if (cfg.allowPullOut === false || cfg.iconEgg === false) return;
    const ph = phase || 'peek';
    let a = anchor || null;
    if (!a) {
      const list = iconEgg.getAnchors() || [];
      let want = null;
      try {
        const j = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) || {};
        want = j.probeAnchor || null;
      } catch (_) {}
      /* 优先匹配随机探头选中的桌面/任务栏锚点；找不到再退回桌面图标 */
      if (want) {
        a = list.find((x) => x.kind === want.kind && (!want.name || x.name === want.name)) || null;
      }
      if (!a) a = list.find((x) => x.kind === 'desktop') || list[0];
    }
    if (!a) {
      /* 锚点可能还没扫过：强制扫一次再挂抓取层 */
      Promise.resolve(iconEgg.scan(true)).then((list) => {
        let a2 = list && list.find((x) => x.kind === 'desktop');
        if (!a2 && list) a2 = list[0];
        if (a2 && !grabWin) showGrabWin(a2, ph);
      }).catch(() => {});
      return;
    }
    closeGrabWin();
    grabAnchor = a;
    /* 与参考视频逐帧对齐：图标右缘 x≈99.3%、顶部 y≈34.2%，
       浮层宽≈31.6% 图标宽、高≈84.6% 图标高；阿刺从图标右缘后面慢慢侧身探出。
       全程不画门缝、不在图标内叠头；暖光晕即「打开门」的视觉。 */
    const peekDir = path.join(ROOT, 'assets', 'logo', 'peek-video');
    const hasVideo = fs.existsSync(path.join(peekDir, 'f000.png'));
    const mmdd = (() => { const d = new Date(); return String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); })();
    const xmas = (mmdd >= '12-24' || mmdd <= '01-03');
    let disk = {};
    try { disk = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) || {}; } catch (_) {}
    const skin = (disk.iconShadow && disk.iconShadow.skin) || 'rose';
    const useVideo = hasVideo && skin === 'rose' && xmas;
    /* 桌面图标 UIA 锚点常比实际图标方框略小偏上；按实测比例校正，
       让浮层左缘精确贴合图标右边缘，阿刺像从图标后面探出来。 */
    const deskFix = a.kind === 'desktop';
    const ix = a.x + (deskFix ? -2 : 0), iy = a.y + (deskFix ? 14 : 0);
    const iw = a.w * (deskFix ? 1.18 : 1), ih = a.h * (deskFix ? 1.45 : 1);
    const vw = Math.max(20, Math.round(iw * 0.3158));
    const vh = Math.max(40, Math.round(ih * 0.8459));
    grabBase = {
      x: Math.round(ix + iw * 0.9932),
      y: Math.round(iy + ih * 0.3421),
    };
    /* 任务栏贴底时避免浮层超出屏幕下沿 */
    const disp = screen.getDisplayMatching({ x: grabBase.x, y: grabBase.y, width: vw, height: vh }).workArea;
    grabBase.y = Math.min(grabBase.y, disp.y + disp.height - vh);
    const headRel = 'heads/' + skin + '-' + (xmas ? 'christmas' : 'none') + '-head-256.png';
    const headPath = path.join(ROOT, 'assets', 'logo', headRel);
    const query = {
      base: peekDir.replace(/\\/g, '/'),
      mode: useVideo ? 'video' : 'head',
      phase: ph,
      count: 50,
      head: 'file:///' + headPath.replace(/\\/g, '/'),
    };
    grabWin = new BrowserWindow({
      x: grabBase.x, y: grabBase.y, width: vw, height: vh,
      transparent: true, frame: false, resizable: false, movable: false,
      skipTaskbar: true, alwaysOnTop: true, hasShadow: false, focusable: true,
      backgroundColor: '#00000000',
      webPreferences: { preload: preloadPath(), contextIsolation: true, nodeIntegration: false },
    });
    grabWin.setAlwaysOnTop(true, 'floating');
    grabWin.on('closed', () => { grabWin = null; grabActive = false; });
    grabWin.loadFile(page('grab.html'), { query });
  }
  function grabStart() { grabActive = true; grabVec = { x: 0, y: 0 }; setProbeHold(6000); }
  function grabMove(dx, dy) {
    grabVec = { x: dx, y: dy };
    setProbeHold(6000);
    if (Math.hypot(dx, dy) >= 30 && grabWin && !grabWin.isDestroyed() && grabBase) {
      try { grabWin.setPosition(Math.round(grabBase.x + dx * 0.72), Math.round(grabBase.y + dy * 0.72)); } catch (_) {}
    }
  }
  function grabEnd() {
    const dist = Math.hypot(grabVec.x, grabVec.y);
    const b = grabWin && !grabWin.isDestroyed() ? grabWin.getBounds() : null;
    closeGrabWin();
    if (dist < 30 || !b) {
      /* <30px：弹回图标，探头再停留一小会儿后缩回去 */
      setProbeHold(700);
      return;
    }
    /* ≥30px：阿刺被抽出来了，图标立即收回、恢复常态；进入 10s 冷却 */
    setProbeHold(0);
    cfg.hidden = false; cfg.iconInHome = false;
    const pos = clampPos(b.x, b.y);
    cfg.x = pos.x; cfg.y = pos.y;
    save();
    showFab();
    if (fab && !fab.isDestroyed()) { try { fab.setBounds({ x: pos.x, y: pos.y, width: cfg.size, height: cfg.size }); } catch (_) {} }
    try {
      let disk = {};
      try { disk = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) || {}; } catch (_) {}
      disk.iconCooldownUntil = Date.now() + 10000;
      fs.writeFileSync(cfgPath, JSON.stringify(disk), 'utf8');
    } catch (_) {}
    /* 拽出来后保持悬浮助手形态，图标回到常闭无缝（不再 10 秒后自动回“在家”态） */
    markInteract(); animOrigin = Date.now();
    pushState();
  }

  let lastCmdT = 0;

  function register() {
    handle('assistant:state', () => Object.assign({}, cfg, {
      merged, name: companionName(), hoursSinceLastActivity: (Date.now() - lastInteract) / 3600000,
    }));
    handle('assistant:cfg', (_e, c) => { alaCfg = c || null; return true; });
    handle('assistant:setSize', (_e, n) => { setSize(n); return cfg.size; });
    handle('assistant:move', (_e, dx, dy) => {
      if (!fab || fab.isDestroyed()) return;
      if (peekBase) peekBase = null;
      const b = fab.getBounds();
      cfg.x = Math.round(b.x + dx); cfg.y = Math.round(b.y + dy);
      if (b.width === cfg.size && b.height === cfg.size) fab.setPosition(cfg.x, cfg.y);
      else fab.setBounds({ x: cfg.x, y: cfg.y, width: cfg.size, height: cfg.size });
      save();
    });
    /* 主进程全局拖拽：渲染层窗口只有 72px，鼠标一出窗口就收不到 document 的
       mousemove/mouseup。改由主进程用屏幕坐标持续追踪，松手才停，真正跟手不丢。 */
    function invokeDragStart(ox, oy, fromEdge) {
      closeMenu(); selectionBar.close();
      hideEdge();
      if (!fab || fab.isDestroyed()) showFab();
      if (!fab || fab.isDestroyed()) return false;
      if (peekBase) peekBase = null;
      dragging = true; hovered = false; hoverScale = 1; hoverFrom = 1; hoverTarget = 1;
      markInteract(); hideSnapPreview(); pushState();
      emitMotion('shake', 2, false);  /* 拖动开始：小档 ±2° */
      /* 贴边态拖出时 edgeWin 已销毁，其渲染层收不到 pointerup；
         让常驻窗挂上全局松手兜底，杜绝 dragEnd 丢失导致助手一直黏着鼠标。 */
      if (fromEdge && fab && !fab.isDestroyed()) {
        try { fab.webContents.send('assistant:dragArm'); } catch (_) {}
      }
      const start = screen.getCursorScreenPoint();
      const b0 = fab.getBounds();
      const grabX = (typeof ox === 'number' ? ox : cfg.size / 2);
      const grabY = (typeof oy === 'number' ? oy : cfg.size / 2);
      dragTrail = [];
      let last = { x: b0.x, y: b0.y }, lastMoveAt = Date.now();
      let lastCursor = start, lastCursorMoveAt = Date.now();
      let dragEdge = fromEdge ? null : (cfg.snapEdge !== false ? snappedEdge() : null);
      let pullingOut = !!fromEdge;
      let iconTickAt = Date.now(), iconLastCursor = start;
      iconEgg.scan();
      if (dragTimer) clearInterval(dragTimer);
      dragTimer = setInterval(() => {
        if (!fab || fab.isDestroyed()) { clearInterval(dragTimer); dragTimer = null; return; }
        const p = screen.getCursorScreenPoint();
        if (p.x !== lastCursor.x || p.y !== lastCursor.y) {
          lastCursor = { x: p.x, y: p.y };
          lastCursorMoveAt = Date.now();
        }
        /* 兜底自愈：鼠标已静止（按键必已松开）却没收到 dragEnd，主动收尾，
           防止助手永远跟随光标、再也拖不动。 */
        if (Date.now() - lastCursorMoveAt > 1200) {
          clearInterval(dragTimer); dragTimer = null;
          finishDrag();
          return;
        }
        let nx = Math.round(start.x - grabX + (p.x - start.x));
        let ny = Math.round(start.y - grabY + (p.y - start.y));
        const cp0 = clampPos(nx, ny);
        nx = cp0.x; ny = cp0.y;
        /* 「阿刺进图标」：低速、中心进入图标 1.5 倍半径才触发；甩过不算 */
        const nowT = Date.now();
        const spd = Math.hypot(p.x - iconLastCursor.x, p.y - iconLastCursor.y) / Math.max(1, nowT - iconTickAt);
        iconTickAt = nowT; iconLastCursor = p;
        iconEgg.setPos({ x: nx, y: ny });
        iconEgg.dragTick(p, { x: nx + cfg.size / 2, y: ny + cfg.size / 2 }, spd);
        if (cfg.snapEdge !== false) {
          const wa = displayWorkArea();
          const dL = nx - wa.x, dR = (wa.x + wa.width) - (nx + cfg.size);
          const dT = ny - wa.y, dB = (wa.y + wa.height) - (ny + cfg.size);
          const near = nearestEdgeWithin(nx, ny, 80);
          if (pullingOut) {
            if (Math.min(dL, dR, dT, dB) > 40) pullingOut = false;
            else { nx = last.x; ny = last.y; return; }
          }
          dragEdge = near ? near.side : null;
          if (near && !cfg.snapPrev) cfg.snapPrev = { x: nx, y: ny };
        }
        dragTrail.push({ x: p.x, y: p.y, t: Date.now() });
        while (dragTrail.length && Date.now() - dragTrail[0].t > 220) dragTrail.shift();
        if (nx !== last.x || ny !== last.y) {
          last = { x: nx, y: ny };
          try { fab.setPosition(nx, ny); } catch (_) {}
        }
      }, 16);
      return true;
    }
    handle('assistant:dragStart', (_e, ox, oy) => invokeDragStart(ox, oy, false));
    handle('edge:dragStart', () => {
      const eb = edgeWin && !edgeWin.isDestroyed() ? edgeWin.getBounds() : null;
      if (!eb) return false;
      const side = edgeSide || 'R';
      const rev = Math.round(cfg.size * EDGE_REVEAL_RATIO);
      const fx = (side === 'L' || side === 'R') ? eb.x + rev : eb.x;
      const fy = (side === 'T' || side === 'B') ? eb.y + rev : eb.y;
      const p0 = screen.getCursorScreenPoint();
      const grabX = p0.x - fx, grabY = p0.y - fy;
      hideEdge(); showFab();
      fab.setBounds({ x: fx, y: fy, width: cfg.size, height: cfg.size });
      edgeSide = side;
      return invokeDragStart(grabX, grabY, true);
    });
    handle('edge:enter', () => { edgeEnter(); return true; });
    handle('edge:leave', () => { edgeLeave(); return true; });
    function finishDrag() {
      if (!dragging) {
        if (dragTimer) { clearInterval(dragTimer); dragTimer = null; }
        return true;
      }
      if (dragTimer) { clearInterval(dragTimer); dragTimer = null; }
      hideSnapPreview();
      /* 松手时若正处于「接近/钻入」阶段，走进图标动画而不是常规吸附 */
      if (iconEgg.getPhase() === 'approach' || iconEgg.getPhase() === 'enter') {
        dragging = false;
        if (iconEgg.enter()) { pushState(); return true; }
      }
      let flung = false;
      if (dragTrail.length >= 2) {
        const a = dragTrail[0], b = dragTrail[dragTrail.length - 1];
        const dtF = Math.max(1, b.t - a.t);
        flung = Math.hypot(b.x - a.x, b.y - a.y) / dtF > 1.0;
      }
      dragTrail = [];
      markInteract(); animOrigin = Date.now();
      if (flung) emitEgg('flingWobble', { force: true });  /* 快速甩：惯性晃两下 */
      else emitMotion('shake', 2, false);  /* 拖动结束：小档 ±2° */
      hoverScale = 1; hoverFrom = 1; hoverTarget = 1;
      if (fab && !fab.isDestroyed()) {
        const o = aciOrigin();
        const cp = clampPos(o.x, o.y);
        cfg.x = cp.x; cfg.y = cp.y;
        fab.setBounds(windowBoundsForAci(cp.x, cp.y));
        const near = cfg.snapEdge !== false ? nearestEdgeWithin(cp.x, cp.y, 80) : null;
        const side = near ? near.side : snappedEdge();
        if (side && cfg.snapEdge !== false) {
          if (!cfg.snapPrev) cfg.snapPrev = { x: cp.x, y: cp.y };
          dragging = false;
          showEdge(side, cp.x + cfg.size / 2, cp.y + cfg.size / 2);
        } else {
          cfg.snapPrev = null;
          dragging = false;
          showFab();
        }
        save();
      } else dragging = false;
      pushState();
      try { syncDecor(); } catch (_) {}
      return true;
    }
    handle('assistant:dragEnd', finishDrag);
    handle('assistant:hoverEnter', () => { setHover(true); return true; });
    handle('assistant:hoverLeave', () => { setHover(false); return true; });
    handle('assistant:snapEdge', () => { snapToEdge(); return true; });
    handle('assistant:comeOut', () => iconEgg.comeOut());
    handle('assistant:grabHover', (_e, on) => { if (!grabActive) setProbeHold(on ? 6000 : 0); return true; });
    handle('assistant:grabStart', () => { grabStart(); return true; });
    handle('assistant:grabMove', (_e, dx, dy) => { grabMove(dx, dy); return true; });
    handle('assistant:grabEnd', () => { grabEnd(); return true; });
    handle('assistant:iconAnchors', () => iconEgg.getAnchors());
    handle('assistant:quit', () => { menuAction('quit'); return true; });
    handle('assistant:passThrough', (_e, on) => { setPassThrough(on); return true; });
    /* 菜单已拆成独立窗口，悬浮体永不变形/不移动；旧 IPC 保留空操作兼容 */
    handle('assistant:menuOpen', () => true);
    handle('assistant:openMenu', () => {
      if (menuWin && !menuWin.isDestroyed() && menuWin.isVisible()) closeMenu();
      else openMenu();
      return true;
    });
    handle('assistant:closeMenu', () => { closeMenu(); return true; });
    handle('assistant:menuEnter', () => { menuEnter(); return true; });
    handle('assistant:menuLeave', () => { menuLeave(); return true; });
    handle('assistant:menuSize', (_e, h) => { menuSize(h); return true; });
    handle('assistant:menuAction', (_e, act) => { menuAction(act); return true; });
    handle('assistant:overview', () => overview());
    handle('assistant:sync', () => syncPayload());
    handle('assistant:aciAction', (_e, action, payload) => aciActionProxy(action, payload));
    /* 本地语音识别模型（Vosk 42MB）走 preload 读盘，不走 file:// fetch */
    handle('vendor:read', (_e, rel) => {
      try {
        const base = path.join(__dirname, 'renderer');
        const abs = path.resolve(base, String(rel || '').replace(/^[\\/]+/, ''));
        if (!abs.startsWith(base)) return null;
        return fs.readFileSync(abs);
      } catch (_) { return null; }
    });
    handle('assistant:setModelCfg', (_e, patch) => {
      const p = patch || {};
      const mode = String(p.mode || '');
      cfg.chatModel = MODEL_LIST.some((m) => m.id === mode) ? mode : '';
      const raw = Object.assign({}, cfg.alaRaw || {});
      ['meituanKey', 'meituanEndpoint', 'meituanModel', 'zhipuKey', 'zhipuEndpoint',
        'zhipuModel', 'endpoint', 'model', 'apiKey', 'kind', 'enabled'].forEach((k) => {
        if (k in p) raw[k] = p[k];
      });
      raw.mode = mode;
      cfg.alaRaw = raw;
      save();
      /* 通知主软件同步一次（打开软件后两端模型口径一致） */
      try {
        const disk = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) || {};
        disk.chatModel = cfg.chatModel;
        disk.alaRaw = raw;
        disk.syncTick = Date.now();
        fs.writeFileSync(cfgPath, JSON.stringify(disk), 'utf8');
      } catch (_) {}
      [fab, chat].forEach((w) => { if (w && !w.isDestroyed()) w.webContents.send('assistant:models', modelsPayload()); });
      return modelsPayload();
    });
    handle('assistant:egg', () => true);
    handle('assistant:eggStop', () => true);
    handle('assistant:giftSeqStart', () => true);
    handle('assistant:giftDeliver', () => {
      hostCmdWrite('__giftDeliver', giftSeqCurrent || {});
      return true;
    });
    handle('assistant:giftSeqDone', () => { giftSeqFinished(); return true; });
    handle('assistant:giftSkip', () => { sendFabBoth('assistant:giftSkip'); return true; });
    handle('assistant:birthdayGift', () => { startBirthdaySeq(); return true; });
    handle('assistant:birthdayHeadTap', () => {
      /* 点阿刺的头：生日歌彩蛋（领取后解锁，当年有效，再点一次停） */
      if (cfg.birthdayEggUnlocked !== true) return false;
      if (!giftSeqActive) {
        birthdaySongOn = !birthdaySongOn;
        sendFabBoth('assistant:birthdaySong', { stop: !birthdaySongOn });
      }
      return birthdaySongOn;
    });
    handle('assistant:decorAction', (_e, act, payload) => {
      const p = payload || {};
      if (act === 'fold') saveDecor({ bannerCollapsed: true });       /* 收进阿刺那里，不关闭 */
      else if (act === 'unfold') saveDecor({ bannerCollapsed: false }); /* 仅手动展开，不自动展开 */
      else if (act === 'corner') {
        const side = ((cfg.birthdayDecor || {}).cakeSide === 'left') ? 'right' : 'left';
        saveDecor({ cakeSide: side, cakePos: null, cakeCorner: null });
      } else if (act === 'dragStart') startDecorDrag(p.x, p.y);
      else if (act === 'dragEnd') endDecorDrag();
      else if (act === 'cakeTap') {
        /* 蛋糕可点可不点：点一下才走送礼，不主动推 */
        hostCmdWrite('__birthdayCakeTap', {});
      }
      return true;
    });
    handle('assistant:peek', () => true);
    handle('assistant:unpeek', () => true);
    handle('assistant:hide', () => { setHidden(true); return true; });
    handle('assistant:show', () => { setHidden(false); return true; });
    handle('assistant:reveal', () => { reveal(); return true; });
    handle('assistant:fabReady', () => {
      fabReady = true;
      if (fabPendingShow && fab && !fab.isDestroyed() && !cfg.hidden && !merged && !fullscreenHidden && !fab.isVisible()) {
        fab.showInactive();
        fabPendingShow = false;
      }
      /* 窗口 3D 首帧就绪后补推季节/配置/状态，避免冷启动消息丢失导致彩蛋道具不出现 */
      ensureFabBounds(true);
      try { pushSeason(); } catch (_) {}
      try { if (fab && !fab.isDestroyed()) fab.webContents.send('assistant:cfg', passThroughPayload()); } catch (_) {}
      try { pushState(); } catch (_) {}
      return true;
    });
    handle('assistant:openChat', () => { hideSnapPreview(); openChat(); return true; });
    handle('assistant:closeChat', () => { closeChat(); return true; });
    handle('assistant:hideChat', () => { hideChat(); return true; });
    handle('assistant:openMain', (_e, arg) => {
      hideChat();
      if (opts.openMain) opts.openMain(arg || {});
      return true;
    });
    handle('assistant:lock', (_e, v) => { chatLocked = !!v; return chatLocked; });
    handle('assistant:openMain', () => { if (openMain) openMain(); return true; });
    handle('assistant:motionEnd', () => { bigMotionUntil = 0; return true; });
    handle('assistant:miss', () => { emitMotion('shake', 2, false); return true; });
    handle('assistant:status', (_e, status) => {
      if (status === 'notify' && cfg.feedback !== false) emitMotion('shake', 2, false);
      [fab, chat].forEach((w) => { if (w && !w.isDestroyed()) w.webContents.send('assistant:status', status); });
      return true;
    });
    handle('assistant:chatSend', async (_e, text) => chatReply(text));
    handle('assistant:chatLoad', () => chatLoad());
    handle('assistant:chatSave', (_e, patch) => chatSave(patch));
    handle('assistant:models', () => modelsPayload());
    handle('assistant:setModel', (_e, mode) => setChatModel(mode));
    handle('assistant:alaCfg', (_e, c) => { alaCfg = c || null; return true; });
    handle('assistant:setCfg', (_e, patch) => {
      if (patch && typeof patch === 'object') {
        if ('alwaysOnTop' in patch) cfg.alwaysOnTop = !!patch.alwaysOnTop;
        if ('autoHideFullscreen' in patch) {
          cfg.autoHideFullscreen = !!patch.autoHideFullscreen;
          if (!cfg.autoHideFullscreen) {
            fullscreenHidden = false;
            if (!cfg.hidden && !merged) showFab();
          }
        }
        applyAlwaysOnTop();
      }
      if (patch && typeof patch === 'object') {
        if ('lowPower' in patch) cfg.lowPower = !!patch.lowPower;
        if ('snapEdge' in patch) cfg.snapEdge = !!patch.snapEdge;
        if ('passThrough' in patch) cfg.passThrough = !!patch.passThrough;
        ['float', 'blink', 'micro', 'jump', 'feedback', 'eggTime', 'eggFestival', 'eggSeason',
         'festivalOn', 'festivalColor', 'festivalOutfit', 'festivalParticles',
         'festivalSprint', 'festivalGifts', 'iconOrnaments', 'festivalSkins',
         'festivalWallpaper', 'birthdayGifts', 'reduceMotion'].forEach((k) => { if (k in patch) cfg[k] = !!patch[k]; });
        if ('birthday' in patch) { cfg.birthday = patch.birthday || ''; maybeLockBirthdayOpen(); try { syncDecor(); } catch (_) {} }
        if ('birthdayEggUnlocked' in patch) cfg.birthdayEggUnlocked = !!patch.birthdayEggUnlocked;
        if (['eggSeason', 'festivalOn', 'festivalOutfit', 'festivalSkins', 'birthday'].some((k) => k in patch)) pushSeason();
        if ('floatPeriod' in patch) cfg.floatPeriod = Math.max(3, Math.min(5, Number(patch.floatPeriod) || 3.6));
        if ('jumpFreq' in patch) cfg.jumpFreq = ['quiet', 'normal', 'active'].indexOf(patch.jumpFreq) >= 0 ? patch.jumpFreq : 'normal';
        jumpNextAt = Date.now() + nextJumpDelay();
        if ('float' in patch || 'floatPeriod' in patch || 'blink' in patch) animOrigin = Date.now();
        if (patch.shortcuts && typeof patch.shortcuts === 'object') {
          const sc = Object.assign({}, cfg.shortcuts || {}, patch.shortcuts);
          cfg.shortcuts = {
            chat: String(sc.chat || ''), toggle: String(sc.toggle || ''),
            selection: String(sc.selection || 'Ctrl+Shift+Q'),
          };
          registerShortcuts();
        }
        ['selectionBar', 'selectionAuto', 'selectionClipboard'].forEach((k) => { if (k in patch) cfg[k] = !!patch[k]; });
        if ('selectionActions' in patch && Array.isArray(patch.selectionActions)) cfg.selectionActions = patch.selectionActions;
        if ('selectionDelay' in patch) cfg.selectionDelay = Math.max(200, Math.min(1000, Number(patch.selectionDelay) || 300));
        ['selectionExclude', 'selectionTranslate', 'selectionSearchUrl', 'selectionTranslateUrl'].forEach((k) => {
          if (k in patch) cfg[k] = String(patch[k] || '');
        });
        if (cfg.selectionBar === false || cfg.selectionAuto === false) selectionBar.close();
        save();
        applyFabShape();
        [fab, chat].forEach((w) => { if (w && !w.isDestroyed()) w.webContents.send('assistant:cfg', passThroughPayload()); });
      }
      return Object.assign({}, cfg, { merged });
    });

    registerShortcuts();
  }

  function registerShortcuts() {
    const clear = () => {
      try { ALL_SHORTCUTS.forEach((k) => globalShortcut.unregister(k)); } catch (_) {}
      try { REGISTERED_SHORTCUTS.forEach((k) => globalShortcut.unregister(k)); } catch (_) {}
      REGISTERED_SHORTCUTS.clear();
    };
    clear();
    const sc = cfg.shortcuts || { chat: 'Ctrl+Shift+A', toggle: 'Ctrl+Shift+H', selection: 'Ctrl+Shift+Q' };
    const reg = (acc, fn) => {
      if (!acc) return;
      try {
        if (globalShortcut.register(acc, fn)) REGISTERED_SHORTCUTS.add(acc);
      } catch (_) {}
    };
    reg(sc.chat, () => {
      if (chat && !chat.isDestroyed() && chat.isVisible()) { closeChat(); return; }
      if (cfg.hidden) setHidden(false);
      openChat();
    });
    reg(sc.toggle, () => setHidden(!cfg.hidden));
    reg(sc.selection, () => selectionBar.hotkey());
  }

  return {
    start() {
      /* 独立进程单实例锁：杜绝两个 --acsi-host 同时建窗、抢同一份 assistant.json */
      if (process.argv.includes('--acsi-host')) {
        try {
          const lockPath = path.join(app.getPath('userData'), 'acsi-host.lock');
          let owner = 0;
          try { owner = Number(fs.readFileSync(lockPath, 'utf8')) || 0; } catch (_) {}
          let ownerAlive = false;
          if (owner && owner !== process.pid) {
            try {
              const { spawnSync } = require('node:child_process');
              const r = spawnSync('tasklist', ['/FI', 'PID eq ' + owner, '/NH'],
                { windowsHide: true, timeout: 5000, encoding: 'utf8' });
              ownerAlive = /BestirDawn\.exe/i.test(r.stdout || '');
            } catch (_) {}
          }
          if (ownerAlive) {
            console.log('[AcsiHost] 已有实例 pid=' + owner + '，本进程退出');
            setTimeout(() => app.exit(0), 30);
            return;
          }
          fs.writeFileSync(lockPath, String(process.pid), 'utf8');
          const clearLock = () => {
            try {
              if (Number(fs.readFileSync(lockPath, 'utf8')) === process.pid) fs.unlinkSync(lockPath);
            } catch (_) {}
          };
          app.on('before-quit', clearLock);
          process.on('exit', clearLock);
        } catch (_) {}
      }
      register(); startWatch();
      selectionBar.register();
      startIdleWatch(); startEggWatch(); pushSeason();
      /* 把桌面 + 任务栏图标锚点落盘，供随机探头选择与抓取层定位 */
      const refreshIconAnchors = () => {
        Promise.resolve(iconEgg.scan(true)).then((list) => {
          try {
            const p = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) || {};
            p.iconAnchors = (list || []).map((a) => ({
              kind: a.kind, name: a.name, x: a.x, y: a.y, w: a.w, h: a.h, cx: a.cx, cy: a.cy,
            }));
            fs.writeFileSync(cfgPath, JSON.stringify(p), 'utf8');
          } catch (_) {}
        }).catch(() => {});
      };
      refreshIconAnchors();
      setInterval(refreshIconAnchors, 15000).unref?.();
      startDesktopWatch();
      startFocusWatchdog();
      startAnim(); startDataWatch(); broadcastName(); pushRing();
      try {
        const { spawn } = require('node:child_process');
        spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
          '$p = Get-Process -Id ' + process.pid + ' -ErrorAction SilentlyContinue; if ($p) { $p.PriorityClass = "BelowNormal" }'],
          { windowsHide: true, stdio: 'ignore' });
      } catch (_) {}
      /* 内存看门狗：独立助手长时间运行后 GPU/渲染进程可能累积到 3~5GB。
         每 60s 统计总工作集，超过 2.4GB 且距上次重启 ≥10min 才自重启；
         避免主软件同时打开时总内存短暂越线导致每 60s 反复重启、悬浮体/浮动/彩蛋/动画被反复打断。 */
      if (process.argv.includes('--acsi-host')) {
        let memBusy = false, lastRestartAt = 0;
        setInterval(() => {
          if (memBusy) return;
          memBusy = true;
          /* 异步统计，绝不 spawnSync 阻塞主进程事件循环（否则拖拽会卡死约 1 秒） */
          try {
            const { spawn } = require('node:child_process');
            const ps = "Get-Process BestirDawn -ErrorAction SilentlyContinue | Measure-Object -Property WorkingSet64 -Sum | ForEach-Object { [math]::Round($_.Sum / 1MB) }";
            const r = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps],
              { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
            let out = '';
            r.stdout.on('data', (c) => { out += c.toString(); });
            r.on('close', () => {
              memBusy = false;
              const totalMb = Number(String(out || '').trim()) || 0;
              if (totalMb > 2400 && Date.now() - lastRestartAt > 600000) {
                lastRestartAt = Date.now();
                console.log('[AcsiHost] 内存看门狗触发：总工作集 ' + totalMb + 'MB，重启独立助手释放');
                const env = Object.assign({}, process.env);
                delete env.ELECTRON_RUN_AS_NODE;
                const args = app.isPackaged ? ['--acsi-host'] : [path.join(__dirname, 'main.js'), '--acsi-host'];
                setTimeout(() => {
                  const c = spawn(process.execPath, args, { detached: true, stdio: 'ignore', windowsHide: true, env });
                  c.unref();
                  app.exit(0);
                }, 1500);
              }
            });
            r.on('error', () => { memBusy = false; });
          } catch (_) { memBusy = false; }
        }, 60000).unref?.();
      }
      /* 独立进程启动时若主窗已开，直接合并进软件头标，不在桌面重复显示；
         同时把已存在的 cmd 标记为已消费，避免旧 reveal 命令冲掉合并态。 */
      let disk = {};
      try { disk = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) || {}; } catch (_) {}
      if (disk.cmd && disk.cmd.t) lastCmdT = disk.cmd.t;
      /* 合并态以落盘的 mainVisible 为准：主进程拉起独立助手时可能仍处于隐藏启动窗口阶段，
         BD_MAIN_VISIBLE=1 会让独立助手一开机就误判"主窗已开"而永久隐藏，桌面看不到助手。 */
      if ('mainVisible' in disk) merged = !!disk.mainVisible;
      else if (process.env.BD_MAIN_VISIBLE === '1') merged = true;
      /* 陈旧 mainVisible 兜底：上次会话异常退出残留 mainVisible=true 时，开机自启的独立助手
         会以为主窗还开着而合并隐藏。只有确实存在主程序进程时才允许合并。 */
      if (merged && process.argv.includes('--acsi-host')) {
        let mainAlive = true;
        try {
          const { spawnSync } = require('node:child_process');
          const ps = "Get-CimInstance Win32_Process -Filter \"Name='BestirDawn.exe'\" | Where-Object { $_.CommandLine -notlike '*--acsi-host*' -and $_.CommandLine -notlike '*--type=*' } | ForEach-Object { $_.ProcessId }";
          const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps],
            { windowsHide: true, timeout: 6000, encoding: 'utf8' });
          const pids = String(r.stdout || '').split(/\s+/).map((x) => Number(x)).filter((n) => n > 0 && n !== process.pid);
          mainAlive = pids.length > 0;
        } catch (_) {}
        if (!mainAlive) {
          merged = false;
          try {
            const p = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) || {};
            p.mainVisible = false;
            fs.writeFileSync(cfgPath, JSON.stringify(p), 'utf8');
          } catch (_) {}
        }
      }
      if (!cfg.alaRuntime && disk.alaRuntime) cfg.alaRuntime = disk.alaRuntime;
      if (!cfg.alaRaw && disk.alaRaw) cfg.alaRaw = disk.alaRaw;
      if (!cfg.hidden && !merged) showFabOrEdge();
    },
    show: showFab, hide: hideFab, setHidden, merge, unmerge, openChat, closeChat,
    reveal,
    look: assistantLook,
    setAlaCfg: (c) => { alaCfg = c || null; },
    isHidden: () => cfg.hidden,
    isMerged: () => merged,
    destroy() {
      try { if (fsProc) { fsProc.kill(); fsProc = null; } } catch (_) {}
      try { if (watchdog) { clearInterval(watchdog); watchdog = null; } } catch (_) {}
      hideRestore();
      try { if (watcher) { watcher.close(); watcher = null; } } catch (_) {}
      try { if (dataWatch) { dataWatch.close(); dataWatch = null; } } catch (_) {}
      /* 让位给独立进程/主进程兜底 handler：移除自己注册的 IPC，避免旧实例吞掉设置页调用 */
      ownedChannels.forEach((ch) => { try { ipcMain.removeHandler(ch); } catch (_) {} });
      try { ALL_SHORTCUTS.forEach((k) => globalShortcut.unregister(k)); } catch (_) {}
      try { REGISTERED_SHORTCUTS.forEach((k) => globalShortcut.unregister(k)); REGISTERED_SHORTCUTS.clear(); } catch (_) {}
      try { if (animTimer) { clearInterval(animTimer); animTimer = null; } } catch (_) {}
      hideEdge();
      closeMenu();
      if (chat && !chat.isDestroyed()) chat.destroy();
      if (fab && !fab.isDestroyed()) fab.destroy();
    },
  };
}

module.exports = { createDesktopAssistant };

'use strict';
/* ============================================================================
 * 「阿刺进图标」彩蛋状态机
 *
 * 拖到软件图标旁（1.5 倍半径 + 低速）→ 接近发亮 300ms → 从边缘没入 500ms
 * → 完全隐藏（在家，8–15s 低调暗示）→ 双击图标启动 / 再次唤醒时从原边缘出来 500ms。
 *
 * 主体是悬浮助手窗口本身，不依赖动态图标，降级时依然成立。
 * ========================================================================== */
const iconAnchor = require('./icon-anchor');

const APPROACH_MS = 300;
const ENTER_MS = 500;
const OUT_MS = 500;
const COOLDOWN_MS = 10000;

function createIconEgg(opts) {
  const { screen, getFab, getCfg, saveCfg, showFab, hideFab, emitGlow, onComeOut } = opts;
  let anchors = [];
  let lastScan = 0;
  let phase = '';          // '' | 'approach' | 'enter' | 'in' | 'out'
  let phaseAt = 0;
  let activeAnchor = null;
  let enterSide = 'R';
  let cooldownUntil = 0;
  let animTimer = null;
  let homeTimer = null;
  let lastPos = null;

  async function scan(force) {
    const now = Date.now();
    if (!force && now - lastScan < 2000) return anchors;
    lastScan = now;
    anchors = await iconAnchor.findAnchors();
    return anchors;
  }
  function getAnchors() { return anchors; }

  function bestAnchor(px, py) {
    for (const a of anchors) {
      if (iconAnchor.nearAnchor(px, py, a, 1.5)) return a;
    }
    return null;
  }
  function sideOf(cx, cy, a) {
    const dx = cx - a.cx, dy = cy - a.cy;
    return Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? 'R' : 'L') : (dy >= 0 ? 'B' : 'T');
  }
  function edgePoint(a, side) {
    if (side === 'L') return { x: a.x, y: a.cy };
    if (side === 'R') return { x: a.x + a.w, y: a.cy };
    if (side === 'T') return { x: a.cx, y: a.y };
    return { x: a.cx, y: a.y + a.h };
  }
  function stopAnim() {
    if (animTimer) { clearInterval(animTimer); animTimer = null; }
  }
  function stopHome() {
    if (homeTimer) { clearTimeout(homeTimer); homeTimer = null; }
  }

  /** 拖拽每帧调用：speed = 像素/毫秒；返回 true 表示已接管本次拖拽 */
  function dragTick(cursor, center, speed) {
    const cfg = getCfg();
    if (cfg.iconEgg === false || Date.now() < cooldownUntil || phase === 'in' || phase === 'out') return false;
    if (!anchors.length) { scan(); return false; }
    if (speed > 1.15) {
      if (phase === 'approach') cancel();   // 甩过不算
      return false;
    }
    const a = bestAnchor(center.x, center.y);
    if (!a) {
      if (phase === 'approach') cancel();
      return false;
    }
    if (!phase) {
      phase = 'approach';
      phaseAt = Date.now();
      activeAnchor = a;
      enterSide = sideOf(center.x, center.y, a);
      try { emitGlow && emitGlow(true, a); } catch (_) {}
      return false;
    }
    if (phase === 'approach' && Date.now() - phaseAt >= APPROACH_MS) {
      phase = 'enter';
      phaseAt = Date.now();
      return true;   // 通知调用方本次松手应进入图标而不是常规吸附
    }
    return phase === 'enter';
  }

  /** 松手时启动 500ms 钻入动画；完成后悬浮助手彻底隐藏 */
  function enter() {
    if (phase !== 'approach' && phase !== 'enter') return false;
    const a = activeAnchor || bestAnchor(lastPos ? lastPos.x : 0, lastPos ? lastPos.y : 0);
    if (!a) { cancel(); return false; }
    stopAnim();
    phase = 'enter';
    phaseAt = Date.now();
    const fab = getFab();
    const start = fab && !fab.isDestroyed() ? fab.getBounds() : null;
    const ep = edgePoint(a, enterSide);
    const cfg = getCfg();
    const small = 12;
    const t0 = Date.now();
    /* 钻入一开始就通知图标播「伸手拉缝 → 侧身钻进」，与悬浮体收缩同步，
       不要等 500ms 人消失后才播，否则用户根本看不到进去的动画。 */
    try {
      cfg.cmd = { t: Date.now() + Math.random(), act: 'iconEnter' };
      saveCfg();
    } catch (_) {}
    animTimer = setInterval(() => {
      const k = Math.min(1, (Date.now() - t0) / ENTER_MS);
      const e = k * k * k; // ease-in：向边缘收缩没入
      const w = fab && !fab.isDestroyed() ? fab : getFab();
      if (w && !w.isDestroyed() && start) {
        const s = Math.max(small, Math.round(start.width + (small - start.width) * e));
        const cx = start.x + start.width / 2 + (ep.x - (start.x + start.width / 2)) * e;
        const cy = start.y + start.height / 2 + (ep.y - (start.y + start.height / 2)) * e;
        try { w.setBounds({ x: Math.round(cx - s / 2), y: Math.round(cy - s / 2), width: s, height: s }); } catch (_) {}
      }
      if (k >= 1) {
        stopAnim();
        phase = 'in';
        try { emitGlow && emitGlow(false, a); } catch (_) {}
        hideFab();
        const c = getCfg();
        c.hidden = true;
        c.iconInHome = true;
        c.iconEnterSide = enterSide;
        saveCfg();
        scheduleHome();
      }
    }, 40);
    return true;
  }

  /** 在家：每 8–15 秒一次低调暗示（极低概率光晕，不做图标变形/夸张抖动） */
  function scheduleHome() {
    stopHome();
    const delay = 8000 + Math.round(Math.random() * 7000);
    homeTimer = setTimeout(() => {
      homeTimer = null;
      if (phase !== 'in') return;
      if (Math.random() < 0.25) {
        try { emitGlow && emitGlow(true, activeAnchor, 220); } catch (_) {}
      }
      scheduleHome();
    }, delay);
    homeTimer.unref?.();
  }

  /** 出来：从进入的边缘冒出，500ms 落到桌面成为正常悬浮助手 */
  function comeOut() {
    if (phase !== 'in') return false;
    stopHome(); stopAnim();
    const cfg = getCfg();
    cfg.hidden = false;
    cfg.iconInHome = false;
    cfg.cmd = { t: Date.now() + Math.random(), act: 'iconExit' };
    saveCfg();
    cooldownUntil = Date.now() + COOLDOWN_MS;
    const a = activeAnchor;
    const ep = a ? edgePoint(a, cfg.iconEnterSide || enterSide) : null;
    const fab = getFab();
    const target = (typeof cfg.x === 'number' && typeof cfg.y === 'number')
      ? { x: cfg.x, y: cfg.y }
      : { x: screen.getDisplayMatching({ x: ep ? ep.x : 0, y: ep ? ep.y : 0, width: 100, height: 100 }).workArea.width - cfg.size - 24,
          y: screen.getDisplayMatching({ x: ep ? ep.x : 0, y: ep ? ep.y : 0, width: 100, height: 100 }).workArea.height - cfg.size - 24 };
    showFab();
    const w = getFab();
    const small = 12;
    const t0 = Date.now();
    phase = 'out';
    if (w && !w.isDestroyed() && ep) {
      try { w.setBounds({ x: Math.round(ep.x - small / 2), y: Math.round(ep.y - small / 2), width: small, height: small }); } catch (_) {}
    }
    animTimer = setInterval(() => {
      const k = Math.min(1, (Date.now() - t0) / OUT_MS);
      const e = 1 - Math.pow(1 - k, 3); // ease-out：被光拉长着冒出来
      if (w && !w.isDestroyed()) {
        const s = Math.max(small, Math.round(small + (cfg.size - small) * e));
        const cx = (ep ? ep.x : target.x + cfg.size / 2) + (target.x + cfg.size / 2 - (ep ? ep.x : target.x + cfg.size / 2)) * e;
        const cy = (ep ? ep.y : target.y + cfg.size / 2) + (target.y + cfg.size / 2 - (ep ? ep.y : target.y + cfg.size / 2)) * e;
        try { w.setBounds({ x: Math.round(cx - s / 2), y: Math.round(cy - s / 2), width: s, height: s }); } catch (_) {}
      }
      if (k >= 1) {
        stopAnim();
        phase = '';
        /* 出来后就是桌面悬浮助手，图标恢复常闭无缝；只在冷却期内不重复触发进/出 */
        if (homeTimer) clearTimeout(homeTimer);
        homeTimer = null;
        if (onComeOut) { try { onComeOut(); } catch (_) {} }
      }
    }, 40);
    return true;
  }

  function cancel() {
    stopAnim();
    if (emitGlow) { try { emitGlow(false, activeAnchor); } catch (_) {} }
    phase = '';
    activeAnchor = null;
  }
  function setPos(p) { lastPos = p; }
  function isInHome() { return phase === 'in'; }
  function getPhase() { return phase; }
  function destroy() { stopAnim(); stopHome(); }

  return { scan, getAnchors, dragTick, enter, comeOut, cancel, setPos, isInHome, getPhase, destroy };
}

module.exports = { createIconEgg };

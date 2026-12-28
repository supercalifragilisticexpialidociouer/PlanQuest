'use strict';
/* ============================================================================
 * 图标「阿刺人影 / 门缝探头」动态合成器（纯 Node，零第三方依赖）
 *
 * 底图 = 节日氛围 AI 扁平底图 + 白 √（assets/logo/bases/{key}-{size}.png）
 * 人影 = 当前皮肤对应的 3D 模型渲染帧（assets/logo/shadow-3d/{skin}-{state}-fNN-256.png）
 * 探头 = 当前皮肤对应的 3D 大眼头（assets/logo/heads/{skin}-head-256.png）
 * 有人态：门缝透暖光 + 3D 阿刺人影映在软件背景上
 * 探头态：门缝从中间鼓开（≤25%），阿刺侧身探头，只有头，头外无框
 * ========================================================================== */
const fs = require('node:fs');
const iconOrnaments = require('./icon-ornaments');

const SIZES = [16, 32, 48, 64, 128, 256];
const FRAMES = 6;
const PROBE_FRAMES = 12;
const cache = new Map();
let resolveFn = null;

const THEMES = {
  newyear:    { light: [228, 244, 255, 230], shadow: [26, 56, 106] },
  spring:     { light: [255, 226, 150, 240], shadow: [104, 22, 16] },
  lantern:    { light: [255, 220, 150, 235], shadow: [104, 32, 42] },
  qingming:   { light: [235, 252, 240, 225], shadow: [28, 86, 58] },
  dragonboat: { light: [224, 248, 240, 230], shadow: [12, 62, 74] },
  qixi:       { light: [250, 228, 255, 230], shadow: [66, 40, 106] },
  midautumn:  { light: [255, 232, 166, 235], shadow: [38, 52, 100] },
  chongyang:  { light: [255, 230, 164, 235], shadow: [96, 52, 22] },
  national:   { light: [255, 226, 156, 235], shadow: [108, 14, 18] },
  christmas:  { light: [228, 244, 255, 235], shadow: [4, 20, 14] },
  birthday:   { light: [255, 234, 176, 235], shadow: [124, 56, 92] },
  default:    { light: [230, 248, 255, 235], shadow: [12, 42, 72] },
};

const SLIT_X = 0.72, SLIT_Y0 = 0.40, SLIT_Y1 = 0.88;

function setResolver(fn) { resolveFn = fn; }

function blend(buf, w, h, x, y, r, g, b, a) {
  if (a <= 0 || x < 0 || y < 0 || x >= w || y >= h) return;
  const i = (y * w + x) * 4;
  const na = Math.min(1, a / 255), oa = buf[i + 3] / 255;
  const outA = na + oa * (1 - na);
  if (outA <= 0) return;
  buf[i] = Math.round((r * na + buf[i] * oa * (1 - na)) / outA);
  buf[i + 1] = Math.round((g * na + buf[i + 1] * oa * (1 - na)) / outA);
  buf[i + 2] = Math.round((b * na + buf[i + 2] * oa * (1 - na)) / outA);
  buf[i + 3] = Math.round(outA * 255);
}

function sampleBilinear(img, u, v) {
  if (u < 0 || u >= 1 || v < 0 || v >= 1) return null;
  const sx = Math.min(img.w - 1, Math.max(0, u * (img.w - 1)));
  const sy = Math.min(img.h - 1, Math.max(0, v * (img.h - 1)));
  const x0 = Math.floor(sx), y0 = Math.floor(sy);
  const x1 = Math.min(img.w - 1, x0 + 1), y1 = Math.min(img.h - 1, y0 + 1);
  const fx = sx - x0, fy = sy - y0;
  const out = [0, 0, 0, 0];
  for (let c = 0; c < 4; c++) {
    const at = (x, y) => img.data[(y * img.w + x) * 4 + c];
    out[c] = (at(x0, y0) * (1 - fx) + at(x1, y0) * fx) * (1 - fy) +
             (at(x0, y1) * (1 - fx) + at(x1, y1) * fx) * fy;
  }
  return out;
}

/** 双线性采样 3D 人影 alpha；flipX 水平镜像，lean 让投影向门缝光反方向倾斜 */
function sampleAlpha(img, u, v, lean) {
  if (u < 0 || u >= 1 || v < 0 || v >= 1) return 0;
  const sx = Math.min(img.w - 1, Math.max(0, (1 - (u + lean * (v - 0.5))) * (img.w - 1)));
  const sy = Math.min(img.h - 1, Math.max(0, v * (img.h - 1)));
  const x0 = Math.floor(sx), y0 = Math.floor(sy);
  const x1 = Math.min(img.w - 1, x0 + 1), y1 = Math.min(img.h - 1, y0 + 1);
  const fx = sx - x0, fy = sy - y0;
  const a = (x, y) => img.data[(y * img.w + x) * 4 + 3];
  return (a(x0, y0) * (1 - fx) + a(x1, y0) * fx) * (1 - fy) +
         (a(x0, y1) * (1 - fx) + a(x1, y1) * fx) * fy;
}

function slitHalfWidth(y, y0, y1, bulge, size) {
  const t = (y - y0) / (y1 - y0);
  if (t < 0 || t > 1) return 0;
  /* 始终是一条细缝：鼓开时中心最宽也只到图标宽 ~4%，绝不变成大口子 */
  return Math.max(0.45, size * 0.006 * bulge) * Math.pow(Math.sin(Math.PI * t), 2.0);
}

/** 常态常闭：idle 直接返回原底图，绝不出现门缝/人影；
 *  home（阿刺已钻进图标）：不开门缝，只在背景透出一点暖光与 3D 阿刺的模糊影子；
 *  probe（探头/钻入）：细门缝 + 透光人影 + 侧身探头。 */
function compose(baseBuf, shadowImg, theme, size, state) {
  if (state !== 'probe' && state !== 'home') return baseBuf;
  const img = iconOrnaments.decodePng(baseBuf);
  if (!img || img.w !== size || img.h !== size) return baseBuf;
  const th = THEMES[theme] || THEMES.default;
  const [lr, lg, lb, la] = th.light;
  const [sr, sg, sb] = th.shadow;
  const x0 = size * SLIT_X, y0 = size * SLIT_Y0, y1 = size * SLIT_Y1;
  const half = Math.max(0.55, size * 0.004);
  const fanW = size * 0.34;
  const sw = size * 0.35, sh = size * 0.37;
  const sx0 = x0 - size * 0.10 - sw, sy0 = y1 - sh + size * 0.03;
  const isHome = state === 'home';
  /* 平时/在家常闭：绝不画门缝或缝光；只有 probe 阶段才开门缝 */
  if (!isHome) {
    for (let y = Math.max(0, Math.floor(y0 - size * 0.02)); y <= Math.min(size - 1, Math.ceil(y1 + size * 0.02)); y++) {
      for (let x = Math.max(0, Math.floor(x0 - fanW)); x <= Math.min(size - 1, Math.ceil(x0 + size * 0.03)); x++) {
        if (x >= x0 - half && x <= x0 + half && y >= y0 && y <= y1) {
          blend(img.data, size, size, x, y, lr, lg, lb, la);
          continue;
        }
        const dx = Math.abs(x - x0);
        const bloom = dx < size * 0.025 && y >= y0 - size * 0.02 && y <= y1 + size * 0.02
          ? 70 * Math.max(0, 1 - dx / (size * 0.025)) : 0;
        let fan = 0;
        if (x >= x0 - fanW && x <= x0 && y >= y0 && y <= y1) {
          const ky = Math.min(1, (y - y0) / (size * 0.10), (y1 - y) / (size * 0.06));
          fan = 24 * Math.max(0, 1 - (x0 - x) / fanW) * Math.max(0, ky);
        }
        const a = Math.max(bloom, fan);
        if (a > 0) blend(img.data, size, size, x, y, lr, lg, lb, a);
      }
    }
  }
  if (shadowImg) {
    /* 在家：影子小一圈、靠门缝一侧、半透明剪影，不压住白 √ 与节日字 */
    const hsw = isHome ? sw * 0.68 : sw;
    const hsh = isHome ? sh * 0.68 : sh;
    const hsx = isHome ? x0 - size * 0.06 - hsw : sx0;
    const hsy = isHome ? y1 - hsh + size * 0.02 : sy0;
    for (let y = Math.max(0, Math.floor(hsy)); y <= Math.min(size - 1, Math.ceil(hsy + hsh)); y++) {
      for (let x = Math.max(0, Math.floor(hsx)); x <= Math.min(size - 1, Math.ceil(hsx + hsw)); x++) {
        const u = (x - hsx) / hsw, v = (y - hsy) / hsh;
        const a = sampleAlpha(shadowImg, u, v, -0.14);
        if (a > 1) {
          /* 在家：模糊深色剪影（无五官），配合门缝微光暗示「屋里有人」 */
          /* 在家：淡淡的模糊剪影（无五官），不压住白 √ 与节日字 */
          if (isHome) blend(img.data, size, size, x, y, sr, sg, sb, Math.min(255, a * 0.18));
          else blend(img.data, size, size, x, y, sr, sg, sb, a * 0.24);
        }
      }
    }
  }
  return iconOrnaments.encodePng(img.w, img.h, img.data);
}

/** 探头态：顶缝 → 侧身出头 → 停住。阿刺在缝之上，头外没有任何框。 */
function composeProbe(baseBuf, headImg, theme, size, frame, shadowImg) {
  const img = iconOrnaments.decodePng(baseBuf);
  if (!img || img.w !== size || img.h !== size) return baseBuf;
  const th = THEMES[theme] || THEMES.default;
  const [lr, lg, lb, la] = th.light;
  const [sr, sg, sb] = th.shadow;
  const x0 = size * SLIT_X, y0 = size * SLIT_Y0, y1 = size * SLIT_Y1;
  const bulge = frame <= 4 ? frame / 4.0 : 1.0;
  /* 头从第 4 帧起用 8 帧慢慢自然伸出（缓入缓出），不一下子弹出 */
  const pr = frame <= 4 ? 0 : Math.min(1, (frame - 4) / 8.0);
  const hp = pr * pr * (3 - 2 * pr);
  const bright = 1 + 0.35 * bulge;

  /* ① 细门缝：始终是一条窄缝，透出一点暖光，不做包住头的亮框或黑条 */
  for (let y = Math.max(0, Math.floor(y0)); y <= Math.min(size - 1, Math.ceil(y1)); y++) {
    const hw = slitHalfWidth(y, y0, y1, bulge, size);
    for (let x = Math.max(0, Math.floor(x0 - hw - 1)); x <= Math.min(size - 1, Math.ceil(x0 + hw + 1)); x++) {
      const inSlit = Math.abs(x - x0) <= hw;
      if (inSlit) {
        blend(img.data, size, size, x, y, lr, lg, lb, Math.min(255, la * bright));
      } else if (hp === 0 && Math.abs(x - x0) <= hw + size * 0.018) {
        const a = 55 * Math.max(0, 1 - (Math.abs(x - x0) - hw) / (size * 0.018));
        blend(img.data, size, size, x, y, lr, lg, lb, a);
      }
    }
  }
  /* 出头前：人影仍在门缝左侧背景里；出头后头遮住门缝，人影退去 */
  if (hp === 0 && shadowImg) {
    const sw = size * 0.35, sh = size * 0.37;
    const sx0 = x0 - size * 0.10 - sw, sy0 = y1 - sh + size * 0.03;
    for (let y = Math.max(0, Math.floor(sy0)); y <= Math.min(size - 1, Math.ceil(sy0 + sh)); y++) {
      for (let x = Math.max(0, Math.floor(sx0)); x <= Math.min(size - 1, Math.ceil(sx0 + sw)); x++) {
        const a = sampleAlpha(shadowImg, (x - sx0) / sw, (y - sy0) / sh, -0.14);
        if (a > 1) blend(img.data, size, size, x, y, sr, sg, sb, a * 0.20);
      }
    }
  }
  /* ② 侧身探头：头从门缝右侧被裁着慢慢滑出，下巴搭缝口、呆毛翘出、眼睛偷看；
     左侧超出门缝的部分不画（像还藏在门后），绝不拉长/压扁、绝不套外框。 */
  if (headImg && hp > 0) {
    const scale = (0.52 + 0.48 * hp) * size * 0.145;
    const h = Math.max(2, Math.round(scale * 2));
    /* 严格保持 3D 头裁剪框的原始宽高比，绝不拉长/压扁 */
    const w = Math.max(2, Math.round(h * (headImg.w / headImg.h)));
    const angle = -(12 - 2 * hp) * Math.PI / 180;
    const ca = Math.cos(angle), sa = Math.sin(angle);
    /* 从缝边慢慢向右滑出：hp=0 时几乎全在门后，hp=1 时露出整张脸、左侧仍贴着缝 */
    const cx = x0 - w * 0.20 + w * 0.54 * hp;
    const cy = size * 0.58 + size * 0.025 * (1 - hp);
    const dark = 0.35 * (1 - hp);           // 刚出缝时略暗 → 出来后恢复颜色
    const box = Math.ceil(Math.max(w, h) * 0.85);
    for (let dy = -box; dy <= box; dy++) {
      for (let dx = -box; dx <= box; dx++) {
        // 反向旋转，等比采样 3D 头
        const rx = dx * ca + dy * sa;
        const ry = -dx * sa + dy * ca;
        const u = 0.5 + rx / w;
        const v = 0.5 + ry / h;
        const c = sampleBilinear(headImg, u, v);
        if (!c || c[3] < 8) continue;
        const px = Math.round(cx + dx), py = Math.round(cy + dy);
        /* 门缝左侧仍在屋里，不画；随滑出自然露出，无突然弹出 */
        if (px < x0 - size * 0.005 || px >= size || py < 0 || py >= size) continue;
        blend(img.data, size, size, px, py,
          Math.round(c[0] * (1 - dark)), Math.round(c[1] * (1 - dark)), Math.round(c[2] * (1 - dark)),
          Math.round(c[3] * Math.min(1, 0.35 + hp * 1.1)));
      }
    }
  }
  return iconOrnaments.encodePng(img.w, img.h, img.data);
}

/** 取指定皮肤/状态的 3D 人影 alpha 图（裁剪头+呆毛+肩，不含花盆） */
function shadowAlpha(skin, state, frame) {
  /* 在家态复用 idle 3D 人影资源；渲染资源按 f01..f06 命名，外部帧号从 0 开始 */
  const st = state === 'home' ? 'idle' : state;
  const f = ((Number(frame) || 0) % FRAMES + FRAMES) % FRAMES + 1;
  const rel = 'shadow-3d/' + skin + '-' + st + '-f' + String(f).padStart(2, '0') + '.png';
  const p = resolveFn && resolveFn(rel);
  if (!p) return null;
  const img = iconOrnaments.decodePng(fs.readFileSync(p));
  if (!img) return null;
  const x0 = 65, y0 = 50, w = 130, h = 96;
  const out = { w, h, data: Buffer.alloc(w * h * 4) };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const si = ((y + y0) * img.w + (x + x0)) * 4;
      const di = (y * w + x) * 4;
      out.data[di] = img.data[si]; out.data[di + 1] = img.data[si + 1];
      out.data[di + 2] = img.data[si + 2]; out.data[di + 3] = img.data[si + 3];
    }
  }
  return out;
}

/** 取指定皮肤/节日的真实 3D 侧身帧（同一张帧的手臂区域也用于「伸手拉缝」） */
function skinBody(skin, fest) {
  const candidates = [];
  if (fest && fest !== 'none') candidates.push('enter/' + skin + '-' + fest + '-body-256.png');
  candidates.push('enter/' + skin + '-none-body-256.png');
  for (const rel of candidates) {
    const p = resolveFn && resolveFn(rel);
    if (!p) continue;
    try {
      const img = iconOrnaments.decodePng(fs.readFileSync(p));
      if (img && img.w === 256 && img.h === 256) return img;
    } catch (_) {}
  }
  return null;
}

/** 进出动画的门缝：被手拉开的一条窄缝，比探头缝略宽但始终是一条缝 */
function actionSlitHalfWidth(y, y0, y1, bulge, size) {
  const t = (y - y0) / (y1 - y0);
  if (t < 0 || t > 1) return 0;
  return Math.max(0.6, size * 0.019 * bulge) * Math.pow(Math.sin(Math.PI * t), 1.5);
}

function drawActionSlit(img, size, x0, y0, y1, bulge, th) {
  const [lr, lg, lb, la] = th.light;
  for (let y = Math.max(0, Math.floor(y0)); y <= Math.min(size - 1, Math.ceil(y1)); y++) {
    const hw = actionSlitHalfWidth(y, y0, y1, bulge, size);
    for (let x = Math.max(0, Math.floor(x0 - hw - 2)); x <= Math.min(size - 1, Math.ceil(x0 + hw + 2)); x++) {
      const d = Math.abs(x - x0);
      if (d <= hw) blend(img.data, size, size, x, y, lr, lg, lb, Math.min(255, la * (0.55 + 0.25 * bulge)));
      else if (d <= hw + size * 0.016) {
        blend(img.data, size, size, x, y, lr, lg, lb, 30 * bulge * (1 - (d - hw) / (size * 0.016)));
      }
    }
  }
}

/** 画 3D 伸手：从真实 3D 侧身帧裁出臂/手区域，等比不拉长 */
function draw3dHand(img, size, bodyImg, x, y, hs, alpha) {
  const u0 = 0.46, v0 = 0.13, u1 = 0.92, v1 = 0.62;
  const w = Math.max(2, Math.round(hs * (u1 - u0) / (v1 - v0)));
  const h = Math.max(2, Math.round(hs));
  for (let dy = 0; dy < h; dy++) {
    for (let dx = 0; dx < w; dx++) {
      const u = u0 + (dx + 0.5) / w * (u1 - u0);
      const v = v0 + (dy + 0.5) / h * (v1 - v0);
      const c = sampleBilinear(bodyImg, u, v);
      if (!c || c[3] < 8) continue;
      blend(img.data, size, size, Math.round(x + dx), Math.round(y + dy),
        c[0], c[1], c[2], Math.round(c[3] * alpha));
    }
  }
}

/** 画 3D 侧身身体：px < clipX 的部分被图标墙面吃掉，像从缝里钻过 */
function draw3dBody(img, size, bodyImg, cx, cy, bs, clipX, alpha) {
  const x0 = Math.round(cx - bs / 2), y0 = Math.round(cy - bs / 2);
  for (let dy = 0; dy < bs; dy++) {
    for (let dx = 0; dx < bs; dx++) {
      const px = x0 + dx, py = y0 + dy;
      if (px < clipX || px < 0 || px >= size || py < 0 || py >= size) continue;
      const c = sampleBilinear(bodyImg, (dx + 0.5) / bs, (dy + 0.5) / bs);
      if (!c || c[3] < 8) continue;
      blend(img.data, size, size, px, py, c[0], c[1], c[2], Math.round(c[3] * alpha));
    }
  }
}

/** 进/出软件图标：3D 阿刺伸出手在图标上拉开一条缝 → 侧身钻进 / 钻出。
 *  mode='enter'：手从右侧伸来拉缝，身体从右向左被门缝吃掉（呆毛最后消失）；
 *  mode='exit' ：手先把缝拉开，身体从左向右从缝里钻出。全程等比、无外框。 */
function composeAction(baseBuf, bodyImg, theme, size, frame, mode, shadowImg) {
  const img = iconOrnaments.decodePng(baseBuf);
  if (!img || img.w !== size || img.h !== size) return baseBuf;
  const th = THEMES[theme] || THEMES.default;
  const [sr, sg, sb] = th.shadow;
  const x0 = size * SLIT_X, y0 = size * SLIT_Y0, y1 = size * SLIT_Y1;
  const f = Math.max(1, Math.min(12, Number(frame) || 1));
  /* 1..4 伸手拉缝，4..9 钻入/钻出，10..12 缝合上 */
  const pull = f <= 4 ? f / 4 : (f <= 9 ? 1 : Math.max(0, (12 - f) / 3));
  const p = Math.max(0, Math.min(1, (f - 4) / 6));
  const hp = p * p * (3 - 2 * p);
  if (pull > 0.02) drawActionSlit(img, size, x0, y0, y1, pull, th);
  /* 在家淡影：钻进收尾 / 钻出之前透出一点，不压白 √ */
  if (shadowImg && ((mode === 'enter' && f >= 10) || (mode === 'exit' && f <= 3))) {
    const hsw = size * 0.35 * 0.68, hsh = size * 0.37 * 0.68;
    const hsx = x0 - size * 0.06 - hsw, hsy = y1 - hsh + size * 0.02;
    for (let y = Math.max(0, Math.floor(hsy)); y <= Math.min(size - 1, Math.ceil(hsy + hsh)); y++) {
      for (let x = Math.max(0, Math.floor(hsx)); x <= Math.min(size - 1, Math.ceil(hsx + hsw)); x++) {
        const a = sampleAlpha(shadowImg, (x - hsx) / hsw, (y - hsy) / hsh, -0.14);
        if (a > 1) blend(img.data, size, size, x, y, sr, sg, sb, Math.min(255, a * 0.18));
      }
    }
  }
  if (bodyImg) {
    const bs = size * 0.66, handH = size * 0.30, clipX = x0 - size * 0.012;
    /* 手：拉缝阶段可见，指节扣住缝边往外拽 */
    if (pull > 0.05 && f <= 7) {
      const hx = x0 + size * (0.004 + 0.04 * pull);
      const hy = size * (0.44 + 0.02 * (1 - pull));
      draw3dHand(img, size, bodyImg, hx - handH * 0.18, hy, handH, Math.min(1, pull * 1.7));
    }
    /* 身体：从缝口侧身钻进/钻出，严格等比，被门缝裁切；
       进：向左被墙完全吃掉，呆毛/脸最后消失；出：向右钻出，尾帧交接给桌面悬浮助手 */
    if (f >= 4 && f <= 11) {
      const travel = size * 0.36;
      const cx = mode === 'enter'
        ? x0 + travel * (1 - hp) - size * 0.36 * hp
        : x0 - travel * (1 - hp) + size * 0.025 * hp;
      const cy = size * 0.62;
      let a = Math.min(1, 0.5 + hp * 0.7);
      if (mode === 'exit' && f >= 10) a *= Math.max(0, (12 - f) / 2.5);
      if (mode === 'enter' && f >= 10) a *= Math.max(0, (12 - f) / 2.5);
      draw3dBody(img, size, bodyImg, cx, cy, bs, clipX, a);
    }
  }
  return iconOrnaments.encodePng(img.w, img.h, img.data);
}

function skinHead(skin, fest) {
  const candidates = [];
  if (fest && fest !== 'none') candidates.push('heads/' + skin + '-' + fest + '-head-256.png');
  candidates.push('heads/' + skin + '-none-head-256.png');
  candidates.push('heads/' + skin + '-head-256.png');
  for (const rel of candidates) {
    const p = resolveFn && resolveFn(rel);
    if (!p) continue;
    try {
      const img = iconOrnaments.decodePng(fs.readFileSync(p));
      if (!img) continue;
      /* 只裁头 + 呆毛/帽子 + 肩（不含花盆和腿），不同本命建模共用同一取景框 */
      const x0 = 68, y0 = 44, w = 120, h = 102;
      const out = { w, h, data: Buffer.alloc(w * h * 4) };
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const si = ((y + y0) * img.w + (x + x0)) * 4, di = (y * w + x) * 4;
        out.data[di] = img.data[si]; out.data[di + 1] = img.data[si + 1];
        out.data[di + 2] = img.data[si + 2]; out.data[di + 3] = img.data[si + 3];
      }
      return out;
    } catch (_) {}
  }
  return null;
}

function buildFramePng(baseKey, skin, state, frame, size) {
  const s = size || 256;
  const shadow = shadowAlpha(skin, state, frame);
  const base = resolveFn && resolveFn('bases/' + baseKey + '-' + s + '.png');
  if (!base) return null;
  try { return compose(fs.readFileSync(base), shadow, baseKey, s, state); } catch (_) { return null; }
}

function buildFrameIco(baseKey, skin, state, frame, packer) {
  const ck = 'idle:' + baseKey + '|' + skin + '|' + state + '|' + frame;
  if (cache.has(ck)) return cache.get(ck);
  const shadow = shadowAlpha(skin, state, frame);
  const bySize = {};
  for (const s of SIZES) {
    const base = resolveFn && resolveFn('bases/' + baseKey + '-' + s + '.png');
    if (!base) continue;
    try { bySize[s] = compose(fs.readFileSync(base), shadow, baseKey, s, state); } catch (_) {}
  }
  const ico = packer ? packer(bySize) : null;
  if (ico && cache.size > 240) cache.clear();
  if (ico) cache.set(ck, ico);
  return ico;
}

function buildProbeFrameIco(baseKey, skin, frame, packer, fest, mode) {
  const act = mode === 'enter' || mode === 'exit' ? mode : 'peek';
  const ck = 'probe:' + baseKey + '|' + skin + '|' + act + '|' + frame;
  if (cache.has(ck)) return cache.get(ck);
  /* 参考视频同款探头/进出：图标本体始终常闭无缝（不画门缝、不在图标内画头）；
     阿刺由桌面透明浮层从图标右缘后面慢慢侧身探出/缩回，暖光晕即「打开门」，与视频逐帧一致。 */
  {
    const bySize = {};
    for (const s of SIZES) {
      const base = resolveFn && resolveFn('bases/' + baseKey + '-' + s + '.png');
      if (base) { try { bySize[s] = fs.readFileSync(base); } catch (_) {} }
    }
    const ico = packer ? packer(bySize) : null;
    if (ico && cache.size > 240) cache.clear();
    if (ico) cache.set(ck, ico);
    return ico;
  }
  const head = act === 'peek' ? skinHead(skin, fest || baseKey) : null;
  const body = act === 'peek' ? null : skinBody(skin, fest || baseKey);
  const shadow = shadowAlpha(skin, 'idle', 0);
  const bySize = {};
  for (const s of SIZES) {
    const base = resolveFn && resolveFn('bases/' + baseKey + '-' + s + '.png');
    if (!base) continue;
    try {
      bySize[s] = act === 'peek'
        ? composeProbe(fs.readFileSync(base), head, baseKey, s, frame, shadow)
        : composeAction(fs.readFileSync(base), body, baseKey, s, frame, act, shadow);
    } catch (_) {}
  }
  const ico = packer ? packer(bySize) : null;
  if (ico && cache.size > 240) cache.clear();
  if (ico) cache.set(ck, ico);
  return ico;
}

function clearCache() { cache.clear(); }

module.exports = {
  SIZES, FRAMES, PROBE_FRAMES, THEMES,
  setResolver, shadowAlpha, skinHead, skinBody, compose, composeProbe, composeAction,
  buildFramePng, buildFrameIco, buildProbeFrameIco, clearCache,
};

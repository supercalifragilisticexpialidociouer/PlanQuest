/* ============================================================================
 * 图标挂件合成器（纯 Node，零第三方图像依赖）
 *
 * 把用户已解锁的节日图标挂件（最多同时 3 个）画到软件图标角落，
 * 与 Logo 彩蛋共用同一套 current.ico 链路；节日过后永久保留，随时可关。
 * 32px 下每个挂件直径 ≥ 8px，白描边保证与任意底色明度差 ≥ 30%。
 * ========================================================================== */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const SIZES = [16, 32, 48, 64, 128, 256];
const PNG_SIG = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
const VALID_IDS = ['spring', 'lantern', 'qingming', 'dragonboat', 'qixi',
  'midautumn', 'chongyang', 'national', 'christmas', 'newyear'];

const BADGE = {
  spring:     { bg: '#d9342b', fg: '#ffe08a', glyph: 'envelope' },
  lantern:    { bg: '#e26a3c', fg: '#ffe6a8', glyph: 'lantern' },
  qingming:   { bg: '#5d9e7a', fg: '#f2f8ef', glyph: 'kite' },
  dragonboat: { bg: '#3f8f86', fg: '#ffe3a0', glyph: 'boat' },
  qixi:       { bg: '#9272c6', fg: '#f8efff', glyph: 'star4' },
  midautumn:  { bg: '#d9a441', fg: '#fff4d2', glyph: 'moon' },
  chongyang:  { bg: '#c4813a', fg: '#fff3dc', glyph: 'flower' },
  national:   { bg: '#d7261e', fg: '#ffe070', glyph: 'star5' },
  christmas:  { bg: '#266b4c', fg: '#f3fff6', glyph: 'gift' },
  newyear:    { bg: '#487bb5', fg: '#ffe49a', glyph: 'snow' },
};

/* ---------- 极简 PNG 编解码（8-bit RGBA/RGB，非隔行） ---------- */
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}
function encodePng(w, h, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    rgba.copy ? rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4)
      : Buffer.from(rgba.buffer, rgba.byteOffset + y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1);
  }
  return Buffer.concat([PNG_SIG, chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 6 })), chunk('IEND', Buffer.alloc(0))]);
}
function decodePng(buf) {
  if (!buf || buf.length < 30 || !buf.subarray(0, 8).equals(PNG_SIG)) return null;
  let p = 8, w = 0, h = 0, depth = 0, color = 0, interlace = 0;
  const idats = [];
  while (p + 8 <= buf.length) {
    const len = buf.readUInt32BE(p);
    const type = buf.toString('ascii', p + 4, p + 8);
    const data = buf.subarray(p + 8, p + 8 + len);
    if (type === 'IHDR') {
      w = data.readUInt32BE(0); h = data.readUInt32BE(4);
      depth = data[8]; color = data[9]; interlace = data[12];
    } else if (type === 'IDAT') idats.push(data);
    else if (type === 'IEND') break;
    p += 12 + len;
  }
  if (!w || !h || depth !== 8 || interlace !== 0 || (color !== 6 && color !== 2)) return null;
  const bpp = color === 6 ? 4 : 3;
  const raw = zlib.inflateSync(Buffer.concat(idats));
  const stride = w * bpp;
  const out = Buffer.alloc(w * h * 4);
  const prev = Buffer.alloc(stride), line = Buffer.alloc(stride);
  for (let y = 0; y < h; y++) {
    const off = y * (stride + 1);
    const filter = raw[off];
    for (let i = 0; i < stride; i++) {
      const x = raw[off + 1 + i];
      const a = i >= bpp ? line[i - bpp] : 0;
      const b = prev[i];
      const c = i >= bpp ? prev[i - bpp] : 0;
      let v = x;
      if (filter === 1) v = x + a;
      else if (filter === 2) v = x + b;
      else if (filter === 3) v = x + ((a + b) >> 1);
      else if (filter === 4) {
        const pp = a + b - c, pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c);
        v = x + (pa <= pb && pa <= pc ? a : (pb <= pc ? b : c));
      }
      line[i] = v & 0xff;
    }
    for (let x = 0; x < w; x++) {
      const si = x * bpp, di = (y * w + x) * 4;
      out[di] = line[si]; out[di + 1] = line[si + 1]; out[di + 2] = line[si + 2];
      out[di + 3] = bpp === 4 ? line[si + 3] : 255;
    }
    line.copy(prev);
  }
  return { w, h, data: out };
}
function hex(s) { return [parseInt(s.slice(1, 3), 16), parseInt(s.slice(3, 5), 16), parseInt(s.slice(5, 7), 16)]; }
function blend(buf, w, h, x, y, r, g, b, a) {
  if (x < 0 || y < 0 || x >= w || y >= h || a <= 0) return;
  const i = (y * w + x) * 4;
  const na = a / 255, oa = buf[i + 3] / 255;
  const outA = na + oa * (1 - na);
  if (outA <= 0) return;
  buf[i] = Math.round((r * na + buf[i] * oa * (1 - na)) / outA);
  buf[i + 1] = Math.round((g * na + buf[i + 1] * oa * (1 - na)) / outA);
  buf[i + 2] = Math.round((b * na + buf[i + 2] * oa * (1 - na)) / outA);
  buf[i + 3] = Math.round(outA * 255);
}

/* ---------- 挂件绘制：圆底 + 白描边 + 几何符号 ---------- */
function drawGlyph(buf, w, h, cx, cy, r, glyph, col) {
  const [gr, gg, gb] = hex(col);
  const aa = Math.max(0.7, r * 0.14);
  const inStar5 = (dx, dy, R) => {
    const ang = Math.atan2(dy, dx) + Math.PI / 2;
    const k = Math.abs(((ang / (Math.PI / 5)) % 2 + 2) % 2 - 1);
    const edge = R * (0.48 + 0.52 * (1 - k));
    return Math.hypot(dx, dy) <= edge;
  };
  for (let y = Math.max(0, Math.floor(cy - r)); y <= Math.min(h - 1, Math.ceil(cy + r)); y++) {
    for (let x = Math.max(0, Math.floor(cx - r)); x <= Math.min(w - 1, Math.ceil(cx + r)); x++) {
      const dx = x + 0.5 - cx, dy = y + 0.5 - cy, d = Math.hypot(dx, dy);
      if (d > r + aa) continue;
      let hit = false;
      if (glyph === 'envelope') {
        hit = Math.abs(dx) <= r * 0.68 && Math.abs(dy) <= r * 0.46 &&
          Math.abs(dy - (Math.abs(dx) * 0.62 - r * 0.26)) > r * 0.09;
      } else if (glyph === 'lantern') {
        hit = (Math.abs(dx) <= r * 0.40 && Math.abs(dy) <= r * 0.56) || (Math.abs(dx) <= r * 0.12 && dy > r * 0.56 && dy < r * 0.9);
      } else if (glyph === 'kite') {
        hit = Math.abs(dx) + Math.abs(dy) <= r * 0.72;
      } else if (glyph === 'boat') {
        hit = dy > r * 0.05 && dy < r * 0.6 && Math.abs(dx) <= r * 0.78 - Math.abs(dy - r * 0.05) * 0.7;
      } else if (glyph === 'star4') {
        hit = Math.pow(Math.abs(dx), 0.6) + Math.pow(Math.abs(dy), 0.6) <= Math.pow(r * 0.72, 0.6);
      } else if (glyph === 'moon') {
        hit = d <= r * 0.62 && Math.hypot(dx - r * 0.24, dy + r * 0.12) > r * 0.44;
      } else if (glyph === 'flower') {
        hit = d <= r * 0.24 || (d <= r * 0.68 && Math.abs(Math.sin(Math.atan2(dy, dx) * 4)) > 0.45);
      } else if (glyph === 'star5') {
        hit = inStar5(dx, dy, r * 0.85);
      } else if (glyph === 'gift') {
        hit = (Math.abs(dx) <= r * 0.62 && Math.abs(dy) <= r * 0.46 &&
          Math.abs(dx) > r * 0.12 && Math.abs(dy - r * 0.06) > r * 0.10) ||
          (Math.abs(dx) <= r * 0.68 && dy >= -r * 0.62 && dy <= -r * 0.42);
      } else if (glyph === 'snow') {
        hit = (Math.abs(dx) <= r * 0.12 && Math.abs(dy) <= r * 0.72) ||
          (Math.abs(dy) <= r * 0.12 && Math.abs(dx) <= r * 0.72) ||
          (Math.abs(Math.abs(dx) - Math.abs(dy)) <= r * 0.12 && d <= r * 0.68);
      }
      if (hit) blend(buf, w, h, x, y, gr, gg, gb, Math.max(0, Math.min(1, (r + aa - d) / aa)) * 255);
    }
  }
}
function drawBadge(img, size, id, idx) {
  const spec = BADGE[id];
  if (!spec) return;
  const [br, bg, bb] = hex(spec.bg);
  const r = size * 0.135;
  const cx = size - r * (idx === 1 ? 3.05 : 1.22);
  const cy = size - r * (idx === 2 ? 3.05 : 1.22);
  const border = Math.max(0.8, size / 96);
  const aa = Math.max(0.6, size / 180);
  for (let y = Math.max(0, Math.floor(cy - r - border - 1)); y <= Math.min(img.h - 1, Math.ceil(cy + r + border + 1)); y++) {
    for (let x = Math.max(0, Math.floor(cx - r - border - 1)); x <= Math.min(img.w - 1, Math.ceil(cx + r + border + 1)); x++) {
      const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
      if (d > r + border + aa) continue;
      if (d > r) {
        blend(img.data, img.w, img.h, x, y, 255, 255, 255,
          Math.max(0, Math.min(1, (r + border + aa - d) / aa)) * 255);
      } else {
        blend(img.data, img.w, img.h, x, y, br, bg, bb,
          Math.max(0, Math.min(1, (r + aa - d) / aa)) * 255);
      }
    }
  }
  drawGlyph(img.data, img.w, img.h, cx, cy, r * 0.86, spec.glyph, spec.fg);
}

function compose(basePngBuf, size, ornaments) {
  const img = decodePng(basePngBuf);
  if (!img || img.w !== size || img.h !== size) return null;
  const list = (ornaments || []).filter((id) => VALID_IDS.includes(id)).slice(0, 3);
  if (size < 32 || !list.length) return basePngBuf;
  list.forEach((id, i) => drawBadge(img, size, id, i));
  return encodePng(img.w, img.h, img.data);
}

function normalizeOrnaments(list) {
  const out = [];
  (Array.isArray(list) ? list : []).forEach((id) => {
    if (VALID_IDS.includes(id) && !out.includes(id)) out.push(id);
  });
  return out.slice(0, 3);
}

/** 合成并写出 ornament.ico；返回 { ico, png256, ornaments } */
function buildOrnamentIco(basePngFn, ornaments, outDir) {
  const list = normalizeOrnaments(ornaments);
  if (!list.length) return null;
  const bySize = {};
  fs.mkdirSync(outDir, { recursive: true });
  for (const s of SIZES) {
    const base = basePngFn(s);
    if (!base || !fs.existsSync(base)) continue;
    try {
      const out = compose(fs.readFileSync(base), s, list);
      if (!out) continue;
      bySize[s] = out;
      if (s === 256) fs.writeFileSync(path.join(outDir, 'ornament-256.png'), out);
    } catch (_) {}
  }
  if (pngsToIco) {
    const ico = pngsToIco(bySize);
    if (ico) {
      const icoPath = path.join(outDir, 'ornament.ico');
      try { fs.writeFileSync(icoPath, ico); } catch (_) {}
      return { ico: icoPath, png256: path.join(outDir, 'ornament-256.png'), ornaments: list };
    }
  }
  return null;
}

/* 由 logo-egg 注入打包器，避免循环依赖 */
let pngsToIco = null;
function setIcoPacker(fn) { pngsToIco = fn; }

module.exports = { SIZES, VALID_IDS, BADGE, decodePng, encodePng, compose, normalizeOrnaments, buildOrnamentIco, setIcoPacker };

/* pq-timeline.js —— 阶段面板时间线（横轴天 / 纵轴 24 小时）
 *
 * 渲染口径（用户定稿）：
 *  1. 类剪辑软件网格 + 矩形：横轴 = 天，纵轴 = 0~24 小时，任务画成矩形块。
 *  2. **Canvas 绘制主体**，交互（hover / click）用坐标反查命中 —— 绝不逐条 div 摆，
 *     避免「7 天 × 每天几十个计划」时 DOM 过多导致滚动卡顿。
 *  3. 五端统一用 Web 技术（Canvas）渲染：Web/PWA、Android WebView、Electron renderer、
 *     Tauri 前端都是 WebView，不开原生分支。
 *  4. 本模块只做纯几何 + 绘制指令 + 命中反查（无 DOM 依赖，可单测）；真正的 <canvas>
 *     元素与事件由 pq-stage-ui.js 挂载。
 */
(function (root, factory) {
  var mod = factory();
  if (typeof module === 'object' && module.exports) module.exports = mod;
  if (root) root.PQTimeline = mod;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  'use strict';

  var HOURS = 24;
  var DAY_MIN = 1440;
  var LABEL_W = 56;   // 左侧小时标签宽
  var HEADER_H = 34;  // 顶部日期表头高

  function num(v, d) { var n = Number(v); return isFinite(n) ? n : (d || 0); }
  function clamp(n, lo, hi) { return Math.min(hi, Math.max(lo, n)); }
  function hmToMin(hm, fallback) {
    var m = /^(\d{1,2}):(\d{2})$/.exec(String(hm || ''));
    if (!m) return fallback;
    var h = +m[1], mm = +m[2];
    if (h > 23 || mm > 59) return fallback;
    return h * 60 + mm;
  }
  function minToHm(min) {
    min = ((Math.round(min) % DAY_MIN) + DAY_MIN) % DAY_MIN;
    return String(Math.floor(min / 60)).padStart(2, '0') + ':' + String(min % 60).padStart(2, '0');
  }

  /* 布局参数：给定 canvas 宽高与天数，算出每日列宽、每小时行高。 */
  function layout(width, height, dayCount) {
    var colW = (width - LABEL_W) / Math.max(1, dayCount);
    var hourH = (height - HEADER_H) / HOURS;
    return { labelW: LABEL_W, headerH: HEADER_H, colW: colW, hourH: hourH, dayCount: dayCount, width: width, height: height };
  }

  /* 把任务列表归一成可绘制的块：{ id, title, dayIndex, startMin, endMin, color, kind, raw }
   * - 阶段任务：startDate~endDate 区间在可见天里逐天展开；time 开始，endTime 结束（缺省 +60min）。
   * - 每日任务：按 days 星期投影到可见天；time 开始，durationMin 结束（缺省 +60min）。 */
  function buildBlocks(days, tasks, opts) {
    opts = opts || {};
    var byId = {};
    days.forEach(function (d, i) { byId[d.key] = i; });
    var blocks = [];
    (tasks || []).forEach(function (t) {
      if (!t) return;
      var kind = t.kind || (t.startDate ? 'stage' : 'daily');
      var startMin = hmToMin(t.time, 9 * 60);
      var endMin = hmToMin(t.endTime || t.end, startMin + 60);
      if (endMin <= startMin) endMin = Math.min(DAY_MIN, startMin + 60);
      var color = t.color || (kind === 'stage' ? '#6f61c9' : '#17cda8');
      if (kind === 'stage') {
        var a = t.startDate || t.date;
        var z = t.endDate || a;
        Object.keys(byId).forEach(function (k) {
          if (k >= a && k <= z) {
            blocks.push({ id: t.id, title: t.title, dayIndex: byId[k], startMin: startMin, endMin: endMin, color: color, kind: kind, raw: t });
          }
        });
      } else if (t.date) {
        /* 当日投影出来的每日任务：已经过滤过星期，只落在它自己的那一天。 */
        var di = byId[t.date];
        if (di >= 0) blocks.push({ id: t.id, title: t.title, dayIndex: di, startMin: startMin, endMin: endMin, color: color, kind: kind, raw: t });
      } else {
        (t.days || []).forEach(function (dow) {
          days.forEach(function (d, i) {
            if (d.dow === dow) {
              blocks.push({ id: t.id, title: t.title, dayIndex: i, startMin: startMin, endMin: endMin, color: color, kind: kind, raw: t });
            }
          });
        });
      }
    });
    return blocks.filter(function (b) { return b.dayIndex >= 0 && b.dayIndex < days.length; });
  }

  /* 块 → 像素矩形（含层级：重叠块错开 x，避免互相盖住看不清） */
  function blockRects(blocks, L) {
    var byCell = {};
    var out = [];
    blocks.forEach(function (b) {
      var cellKey = b.dayIndex + ':' + Math.floor(b.startMin / 60);
      var slot = byCell[cellKey] || 0;
      byCell[cellKey] = slot + 1;
      var x = L.labelW + b.dayIndex * L.colW + 2 + slot * 4;
      var y = L.headerH + (b.startMin / 60) * L.hourH;
      var w = Math.max(10, L.colW - 6 - slot * 4);
      var h = Math.max(8, ((b.endMin - b.startMin) / 60) * L.hourH - 2);
      out.push(Object.assign({}, b, { x: x, y: y, w: w, h: h, slot: slot }));
    });
    return out;
  }

  /* 命中反查：点 (x,y) 落在哪个块（后画的优先）。 */
  function hitTest(rects, x, y) {
    for (var i = rects.length - 1; i >= 0; i--) {
      var r = rects[i];
      if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) return r;
    }
    return null;
  }

  /* 表头文字按列宽自适应：窄列只留日期数字，宽列才带星期，避免挤成一团。 */
  function dayHeaderText(d, colW) {
    var dom = d.dom != null ? String(d.dom) : (d.key ? String(Number(d.key.slice(8, 10))) : '');
    var wk = d.dow != null ? '日一二三四五六'[d.dow] : '';
    if (colW >= 58) return dom + '日 ' + wk;
    if (colW >= 38) return dom + ' ' + wk;
    if (colW >= 22) return dom;
    return '';
  }

  /* 绘制：给 canvas 2d ctx + 布局 + 天 + 矩形块。纯绘制，不改状态。 */
  function draw(ctx, L, days, rects, hoverId, theme) {
    theme = theme || {};
    var bg = theme.bg || '#12141a', grid = theme.grid || 'rgba(255,255,255,.07)',
      text = theme.text || '#c9ced8', text2 = theme.text2 || '#7b8494',
      todayBg = theme.todayBg || 'rgba(111,97,201,.12)';
    var W = L.width, H = L.height;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
    // 顶部表头：字号与文案随列宽自适应，绝不重叠
    var headFont = Math.max(9, Math.min(11, Math.floor(L.colW / 4)));
    ctx.font = headFont + 'px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textBaseline = 'middle';
    days.forEach(function (d, i) {
      var x = L.labelW + i * L.colW;
      if (d.isToday) { ctx.fillStyle = todayBg; ctx.fillRect(x, 0, L.colW, H - L.headerH); }
      ctx.fillStyle = d.isToday ? '#9b8cf5' : text;
      ctx.textAlign = 'center';
      var ht = dayHeaderText(d, L.colW);
      if (ht) ctx.fillText(ht, x + L.colW / 2, L.headerH / 2, L.colW - 3);
    });
    ctx.strokeStyle = grid; ctx.lineWidth = 1;
    // 竖线（天）
    ctx.beginPath();
    for (var d = 0; d <= days.length; d++) {
      var x = L.labelW + d * L.colW + 0.5;
      ctx.moveTo(x, L.headerH); ctx.lineTo(x, H);
    }
    ctx.stroke();
    // 横线（小时）+ 左侧刻度
    ctx.beginPath();
    for (var h = 0; h <= HOURS; h++) {
      var y = L.headerH + h * L.hourH + 0.5;
      ctx.moveTo(0, y); ctx.lineTo(W, y);
    }
    ctx.stroke();
    ctx.textAlign = 'right'; ctx.fillStyle = text2;
    for (var hh = 0; hh < HOURS; hh += 2) {
      ctx.fillText(String(hh).padStart(2, '0') + ':00', L.labelW - 6, L.headerH + hh * L.hourH + L.hourH / 2);
    }
    // 矩形块
    rects.forEach(function (r) {
      ctx.fillStyle = r.color;
      var alpha = r.raw && r.raw.status === 'done' ? 0.35 : 0.85;
      ctx.globalAlpha = alpha;
      ctx.fillRect(r.x, r.y, r.w, r.h);
      ctx.globalAlpha = 1;
      ctx.strokeStyle = r.id === hoverId ? '#fff' : 'rgba(255,255,255,.35)';
      ctx.lineWidth = r.id === hoverId ? 2 : 1;
      ctx.strokeRect(r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1);
      // 块内文字（够宽才画）
      if (r.w > 46 && r.h > 16) {
        ctx.fillStyle = '#fff'; ctx.textAlign = 'left'; ctx.font = '10px system-ui';
        ctx.save();
        ctx.beginPath(); ctx.rect(r.x + 3, r.y, r.w - 6, r.h); ctx.clip();
        ctx.fillText(minToHm(r.startMin) + ' ' + r.title, r.x + 5, r.y + Math.min(10, r.h / 2));
        ctx.restore();
      }
    });
  }

  return {
    HOURS: HOURS, DAY_MIN: DAY_MIN, LABEL_W: LABEL_W, HEADER_H: HEADER_H,
    hmToMin: hmToMin, minToHm: minToHm,
    layout: layout, buildBlocks: buildBlocks, blockRects: blockRects,
    hitTest: hitTest, draw: draw,
  };
});

'use strict';

let currentPlanId = null;
let isTest = false;

function el(id) {
  return document.getElementById(id);
}

function hexBg(hex, a = 0.22) {
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return `linear-gradient(135deg, rgba(${r},${g},${b},${a}), rgba(${r},${g},${b},${a / 2}))`;
}

/* 扁平化图形图标：和主界面同一套线性几何口径（描边 1.5 / 平头 / 尖角），
   不再把 Emoji 表情包画进提醒卡片。旧数据里的 Emoji 经 LEGACY 映射到同类图形。 */
var ICON_PATHS = {
  book: '<path d="M4 3h16v18H6a2 2 0 0 1-2-2z"/><path d="M8 3v18"/><path d="M11 8.5h6M11 12.5h6"/>',
  code: '<path d="M8 7L3 12l5 5M16 7l5 5-5 5M13.5 4l-3 16"/>',
  run: '<rect x="11.1" y="2.4" width="3.2" height="3.2" rx=".4"/><path d="M12.8 5.6l-.5 5.4"/><path d="M12.3 11l3.6 4.3-.7 5.4"/><path d="M12.3 11l-3.3 4.4-2.7 4.5"/><path d="M12.4 7.9l4.3 1.6M12.4 7.9L8.5 6.5"/>',
  write: '<path d="M4 20l4.2-.9L19 8.3 15.7 5 4.9 15.8z"/><path d="M14.5 6.2l3.3 3.3M4 20l1.2-4.3"/>',
  music: '<path d="M6 14l3 3-3 3-3-3z"/><path d="M17 11l3 3-3 3-3-3z"/><path d="M9 17V5l11-2v12"/>',
  clean: '<path d="M20 3.5L11.6 11.9"/><path d="M11.6 11.9l6.5 6.5-3.5 3.5L8.1 15.4z"/><path d="M10 19.9l-2.2 2.2M12.6 22.4l-2.2 2.2"/>',
  call: '<path d="M4 4h5l2 5-2.6 1.6a11.4 11.4 0 0 0 5 5L15 13l5 2v5h-2A16 16 0 0 1 2 4z"/>',
  idea: '<path d="M12 2.8l5.6 5.6v3.9L12 17.9l-5.6-5.6V8.4z"/><path d="M9.4 19.6h5.2M10.4 22.2h3.2"/>',
  water: '<path d="M5.6 5.6h12.8l-1.7 14.2H7.3z"/><path d="M6.7 11.2h10.6"/>',
  focus: '<rect x="5" y="6.5" width="14" height="14.5" rx="1.6"/><path d="M9 6.5V3h6v3.5"/><path d="M12 11.5v4l3 2"/>',
  goal: '<path d="M12 2.5l9.5 9.5-9.5 9.5L2.5 12z"/><path d="M12 8.2l3.8 3.8-3.8 3.8-3.8-3.8z"/>',
  dot: '<path d="M12 2.5l9.5 9.5-9.5 9.5L2.5 12z"/><path d="M8.6 12l2.4 2.4 4.4-4.6"/>',
};
var LEGACY_ICON = {
  '📖':'book','📚':'book','💻':'code','🖥️':'code','🖥':'code','✍️':'write','✍':'write',
  '🏃':'run','💪':'run','🧘':'focus','🍅':'focus','💧':'water','🎸':'music','🎵':'music',
  '🧹':'clean','📞':'call','💡':'idea','🎯':'goal','🌵':'focus','✅':'goal','⏳':'focus',
};
function flatIconSvg(key) {
  var k = ICON_PATHS[key] ? key : (LEGACY_ICON[key] || 'dot');
  return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="butt" stroke-linejoin="miter" aria-hidden="true">' + ICON_PATHS[k] + '</svg>';
}

/* 弹窗文案：开机后提醒不显示固定时间（它按「本次启动」触发，没有到点时间点） */
function reminderMeta(payload) {
  const p = (payload && payload.plan) || {};
  const test = !!(payload && payload.test);
  const boot = !!(payload && payload.boot) || p.when === 'boot';
  const chips = boot ? ['开机后提醒'] : [`提醒时间 ${p.time || '--:--'}`];
  if (!test) chips.push(`完成 +${p.points || 20} 积分`);
  if (test) chips.push('试一试弹窗效果');
  return {
    cap: test ? '测试提醒（不会记入打卡）' : (boot ? '开机后提醒 · 该打卡了' : '到点提醒 · 该打卡了'),
    chips,
  };
}

function render(payload) {
  const p = (payload && payload.plan) || {};
  currentPlanId = p.id;
  isTest = !!(payload && payload.test);
  const meta = reminderMeta(payload);

  /* 扁平图形，不用 Emoji 表情包（🧘🧘‍♀️ 等旧图标统一映射成线性几何图） */
  el('r-ico').innerHTML = flatIconSvg(p.icon || 'goal');
  el('r-ico').style.color = colorHex(p.color);
  el('r-ico').style.background = hexBg(colorHex(p.color));
  el('r-cap').textContent = meta.cap;
  el('r-title').textContent = p.title || '计划提醒';
  el('r-desc').textContent = p.desc || '';

  el('r-meta').innerHTML = meta.chips
    .map((c, i) => `<span class="chip ${i === 1 ? 'gain' : i === 0 ? 'accent' : ''}">${c}</span>`)
    .join('');

  el('r-later').textContent = '稍后';
}

function colorHex(name) {
  return (
    {
      mint: '#17cda8',
      indigo: '#7c6cff',
      coral: '#ff6b81',
      amber: '#ffb454',
      violet: '#a855f7',
      sky: '#38bdf8',
    }[name] || '#7c6cff'
  );
}

function chime() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const notes = [660, 880, 1100];
    notes.forEach((f, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'sine';
      o.frequency.value = f;
      g.gain.setValueAtTime(0, ctx.currentTime + i * 0.16);
      g.gain.linearRampToValueAtTime(0.14, ctx.currentTime + i * 0.16 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + i * 0.16 + 0.4);
      o.connect(g).connect(ctx.destination);
      o.start(ctx.currentTime + i * 0.16);
      o.stop(ctx.currentTime + i * 0.16 + 0.45);
    });
  } catch (_) {}
}

async function act(action) {
  if (!currentPlanId) return;
  const res = await api.reminderAction({ planId: currentPlanId, action, test: isTest });
  const result = res && res.result;
  // 需密码确认的计划：主进程已记为「待验证」，窗口正常关闭，稍后在主界面验证
  if (action === 'done' && result && result.pending) {
    window.close();
    return;
  }
  window.close();
}

if (typeof document !== 'undefined') {
  el('r-done').onclick = () => act('done');
  el('r-later').onclick = () => act('snooze');
  el('r-skip').onclick = () => act('skip');
}

if (typeof module !== 'undefined' && module.exports) module.exports = { reminderMeta };

if (typeof api !== 'undefined' && api && typeof api.onReminder === 'function') {
  api.onReminder((payload) => {
    render(payload);
    chime();
  });
}

if (typeof document !== 'undefined') {
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') act('done');
    if (e.key === 'Escape') act('skip');
  });
}

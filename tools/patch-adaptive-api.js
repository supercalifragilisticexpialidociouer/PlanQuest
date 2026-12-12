/* 幂等补丁：api-bridge 暴露 v5.7 算法接口（四端） */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const FILES = [
  'web/api-bridge.js', 'tauri-app/frontend/api-bridge.js',
  'src/renderer/api-bridge.js', 'android-app/www/api-bridge.js',
];
const BLOCK = `    /* ---- v5.7 自适应算法 / 压力表 ---- */
    pressureTask: async (task) => {
      const s = await snapshot();
      const st = (typeof window !== 'undefined' && window.PQPressure) || null;
      if (!st) return { show: false };
      if (st.isOff(s)) return { show: false, off: true };
      return st.taskSignal(task, s, Date.now());
    },
    pressureLoad: async () => {
      const s = await snapshot();
      const st = (typeof window !== 'undefined' && window.PQPressure) || null;
      if (!st || st.isOff(s)) return { show: false };
      return st.loadSignal(s, Date.now());
    },
    pressureMaybePrompt: async () => {
      const s = await snapshot();
      const st = (typeof window !== 'undefined' && window.PQPressure) || null;
      if (!st || st.isOff(s)) return { show: false };
      return st.shouldPrompt(s, Date.now());
    },
    pressureSetEnabled: async (on) => {
      /* 就地关闭：写 core 的 data.adaptive，随 saveNow 落盘；不进 updateSettings 的白名单 */
      try {
        data.adaptive = data.adaptive || {};
        data.adaptive.pressureEnabled = !!on;
        saveNow();
        refresh();
        return { ok: true, pressureEnabled: !!on };
      } catch (e) { return { ok: false, reason: String(e && e.message || e) }; }
    },
    adaptiveLevel: async () => {
      const A = (typeof window !== 'undefined' && window.PQAdaptive) || null;
      return A ? { level: A.currentLevel(), version: A.CONST.TARGET_VERSION } : { level: 'normal' };
    },
    adaptiveRecompute: async () => {
      const A = (typeof window !== 'undefined' && window.PQAdaptive) || null;
      if (!A) return { ok: false };
      const rec = await A.userLoadRisk(Date.now(), {});
      const s = await snapshot();
      const ad = (s && s.adaptive) || {};
      const r = await A.applyLoadLevel(rec, { now: Date.now(), pending: ad.pending });
      return { ok: true, risk: rec, levelChange: r };
    },
    adaptivePlan: async (tasks, ctx) => {
      const st = (typeof window !== 'undefined' && window.PQPressure) || null;
      return st ? st.planToday(tasks || [], ctx || {}) : { tasks: [], g: 0 };
    },
    adaptiveUndo: async (table, id) => {
      const A = (typeof window !== 'undefined' && window.PQAdaptive) || null;
      if (!A) return { ok: false };
      try { return await A.revert(table, id); } catch (e) { return { ok: false, reason: String(e && e.message || e) }; }
    },
`;

for (const f of FILES) {
  const p = path.join(ROOT, f);
  if (!fs.existsSync(p)) { console.log('MISS'.padEnd(10), f); continue; }
  let s = fs.readFileSync(p, 'utf8');
  if (s.includes('pressureTask: async')) { console.log('NOOP'.padEnd(10), f); continue; }
  const anchor = '  const api = {\n';
  if (!s.includes(anchor)) { console.log('ANCHOR_FAIL'.padEnd(10), f); continue; }
  s = s.replace(anchor, anchor + BLOCK);
  fs.writeFileSync(p, s, 'utf8');
  console.log('OK'.padEnd(10), f);
}

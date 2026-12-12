/* 幂等补丁：把 v5.7 自适应算法接入 pq-core 运行时
 * 目标四端 core/pq-core.js（web / tauri / renderer / android）。
 * 做四件事：
 *  1) defaultData 加 adaptive 设置块
 *  2) normalize 补齐
 *  3) saveNow 节流采集行为事件（PQPressure.observe）
 *  4) 初始化区 initAdaptive()：attach + migrate + 日级 recompute
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const CORES = [
  'web/core/pq-core.js',
  'tauri-app/frontend/core/pq-core.js',
  'src/renderer/core/pq-core.js',
  'android-app/www/core/pq-core.js',
];

function patchCore(file) {
  const p = path.join(ROOT, file);
  if (!fs.existsSync(p)) return { file, result: 'MISS' };
  let s = fs.readFileSync(p, 'utf8');
  let n = 0;

  // 1) defaultData: 在 guardPassword 行后加 adaptive 块
  const anchor1 = "    /* 守护密码找回三重保险（提示 / 恢复码 / 邮箱熔断） */\n    guardPassword: {},";
  const add1 = "    /* 守护密码找回三重保险（提示 / 恢复码 / 邮箱熔断） */\n    guardPassword: {},\n"
    + "    /* v5.7 自适应算法：压力表面板开关（就地可关）+ 预警去重 + 滞回计数 */\n"
    + "    adaptive: { pressureEnabled: true, lastPromptDay: '', pending: { up: 0, down: 0 }, lastComputeDay: '', level: 'normal' },";
  if (s.includes('adaptive: { pressureEnabled')) { /* already */ }
  else if (s.includes(anchor1)) { s = s.replace(anchor1, add1); n++; }
  else return { file, result: 'ANCHOR1_FAIL' };

  // 2) normalize: 在 guardPassword normalize 后补
  const anchor2 = "  out.guardPassword = (typeof window !== 'undefined' && window.PQGuardRecovery)\n    ? window.PQGuardRecovery.ensure(d?.guardPassword) : (d?.guardPassword || {});";
  const add2 = anchor2 + "\n"
    + "  const adBase = base.adaptive || { pressureEnabled: true, lastPromptDay: '', pending: { up: 0, down: 0 }, lastComputeDay: '', level: 'normal' };\n"
    + "  out.adaptive = { ...adBase, ...(d?.adaptive && typeof d.adaptive === 'object' ? d.adaptive : {}) };\n"
    + "  out.adaptive.pending = { ...adBase.pending, ...((d?.adaptive && d.adaptive.pending) || {}) };";
  if (s.includes('out.adaptive = { ...adBase')) { /* already */ }
  else if (s.includes(anchor2)) { s = s.replace(anchor2, add2); n++; }
  else return { file, result: 'ANCHOR2_FAIL' };

  // 2b) state() 暴露 adaptive 给 UI
  const anchor2b = "    dailyOverrides: data.dailyOverrides || {},";
  const add2b = anchor2b + "\n    adaptive: data.adaptive || { pressureEnabled: true, level: 'normal' },";
  if (s.includes('adaptive: data.adaptive')) { /* already */ }
  else if (s.includes(anchor2b)) { s = s.replace(anchor2b, add2b); n++; }
  else return { file, result: 'ANCHOR2B_FAIL' };

  // 2c) 隐私导出 meta 清理 adaptive（算法评价数据不外泄）
  const anchor2c = "'stageTasks', 'stageEscalation', 'dailyOverrides']) delete out[k];";
  const add2c = "'stageTasks', 'stageEscalation', 'dailyOverrides', 'adaptive']) delete out[k];";
  if (s.includes("'dailyOverrides', 'adaptive']")) { /* already */ }
  else if (s.includes(anchor2c)) { s = s.replace(anchor2c, add2c); n++; }
  else return { file, result: 'ANCHOR2C_FAIL' };

  // 3) saveNow 节流采集（每 60s 最多一次，异步不阻塞）
  const anchor3 = "function saveNow() {\n  try { localStorage.setItem(STORE_KEY, JSON.stringify(data)); } catch (e) { console.error('[store] 保存失败', e); }";
  const add3 = "let _adaptiveObserveAt = 0;\n"
    + "function saveNow() {\n  try { localStorage.setItem(STORE_KEY, JSON.stringify(data)); } catch (e) { console.error('[store] 保存失败', e); }\n"
    + "  /* v5.7：行为事件采集（节流，失败静默，不阻塞主流程） */\n"
    + "  try { if (window.PQPressure && data && Date.now() - _adaptiveObserveAt > 60000) { _adaptiveObserveAt = Date.now(); window.PQPressure.observe(data, Date.now()).catch(() => {}); } } catch (e) {}";
  if (s.includes('function _adaptiveObserveAt') || s.includes('let _adaptiveObserveAt')) { /* already */ }
  else if (s.includes(anchor3)) { s = s.replace(anchor3, add3); n++; }
  else return { file, result: 'ANCHOR3_FAIL' };

  // 4) 初始化区注入 initAdaptive
  const anchor4 = "setInterval(function () { try { rulesTick(); } catch (e) {} }, 60 * 1000);\nsetTimeout(reminderTick, 3000);";
  const add4 = "setInterval(function () { try { rulesTick(); } catch (e) {} }, 60 * 1000);\n"
    + "setTimeout(reminderTick, 3000);\n"
    + "/* v5.7 自适应算法初始化：后端 + 迁移 + 日级重算（静默期冻结由算法内部判定） */\n"
    + "function initAdaptive() {\n"
    + "  try {\n"
    + "    if (!window.PQPressure || !window.PQAdaptive) return;\n"
    + "    window.PQPressure.attach();\n"
    + "    var A = window.PQAdaptive;\n"
    + "    var ver = A.PQData.currentVersion();\n"
    + "    if (ver < A.CONST.TARGET_VERSION) A.PQData.migrate(ver, A.CONST.TARGET_VERSION).catch(function () {});\n"
    + "    var today = new Date().toISOString().slice(0, 10);\n"
    + "    if (data.adaptive && data.adaptive.lastComputeDay !== today) {\n"
    + "      Promise.resolve(window.PQPressure.observe(data, Date.now()))\n"
    + "        .then(function () { return A.userLoadRisk(Date.now(), {}); })\n"
    + "        .then(function (rec) { return A.applyLoadLevel(rec, { now: Date.now(), pending: data.adaptive.pending }); })\n"
    + "        .then(function (r) {\n"
    + "          if (r && r.pending) data.adaptive.pending = r.pending;\n"
    + "          if (r && r.level) data.adaptive.level = r.level;\n"
    + "          data.adaptive.lastComputeDay = today;\n"
    + "          saveNow();\n"
    + "        })\n"
    + "        .catch(function () { data.adaptive.lastComputeDay = today; });\n"
    + "    }\n"
    + "  } catch (e) {}\n"
    + "}\n"
    + "setTimeout(initAdaptive, 4000);";
  if (s.includes('function initAdaptive()')) { /* already */ }
  else if (s.includes(anchor4)) { s = s.replace(anchor4, add4); n++; }
  else return { file, result: 'ANCHOR4_FAIL' };

  if (n > 0 || s.includes('function initAdaptive()')) {
    fs.writeFileSync(p, s, 'utf8');
  }
  return { file, result: n > 0 ? ('OK +' + n) : 'NOOP' };
}

const out = CORES.map(patchCore);
out.forEach((r) => console.log(r.result.padEnd(16), r.file));

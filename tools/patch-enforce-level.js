/* 给四端 pq-core 注入「违规处置等级 enforceLevel」数据流。
 * L1 提醒 / L2 遮挡 / L3 回桌面 / L4 加摩擦（全端同一口径）。
 * 幂等：检测到已注入就跳过。 */
'use strict';
const fs = require('node:fs');

const FILES = [
  'web/core/pq-core.js',
  'android-app/www/core/pq-core.js',
  'tauri-app/frontend/core/pq-core.js',
];

const MARK = 'enforceLevel';

function patch(file) {
  let s = fs.readFileSync(file, 'utf8');
  if (s.includes(MARK)) { console.log('SKIP(already)', file); return; }
  let n = 0;
  const rep = (from, to) => {
    if (!s.includes(from)) { console.error('  MISS:', file, '::', from.slice(0, 60)); return; }
    s = s.split(from).join(to); n++;
  };

  // 1) 默认结构
  rep(
    "guardian: { user: '', salt: '', hash: '', whitelist: [], graylist: [], blacklist: [], enabled: false, allowUntil: 0 },",
    "guardian: { user: '', salt: '', hash: '', whitelist: [], graylist: [], blacklist: [], enabled: false, allowUntil: 0, enforceLevel: 3 },"
  );
  // 2) normalize 读取 (出现 2 次：默认 + loadData 归一化)
  rep(
    "blacklist: data.guardian.blacklist || [],",
    "blacklist: data.guardian.blacklist || [],\n      enforceLevel: Math.min(4, Math.max(1, Number(data.guardian.enforceLevel) || 3)),"
  );
  // 3) publicInfo 暴露
  rep(
    "      blacklist: data.guardian.blacklist || [],\n      strikeLimit: 5, strikeDeduct: 15,",
    "      blacklist: data.guardian.blacklist || [],\n      enforceLevel: data.guardian.enforceLevel || 3,\n      strikeLimit: 5, strikeDeduct: 15,"
  );
  // 4) guardSetLists 里同步给原生（安卓 L3/L4 镜像）
  rep(
    "if (window.NativeGuard) window.NativeGuard.setLists({ whitelist: data.guardian.whitelist, graylist: data.guardian.graylist, blacklist: data.guardian.blacklist });\n  return { ok: true, lists: guardian.publicInfo() };",
    "if (window.NativeGuard) {\n    window.NativeGuard.setLists({ whitelist: data.guardian.whitelist, graylist: data.guardian.graylist, blacklist: data.guardian.blacklist });\n    if (typeof window.NativeGuard.setEnforceLevel === 'function') window.NativeGuard.setEnforceLevel(data.guardian.enforceLevel || 3);\n  }\n  return { ok: true, lists: guardian.publicInfo() };"
  );
  // 5) 新增设置函数（放在 guardSetLists 之后）
  rep(
    "async function guardToggle({ enabled, password }) {",
    "/* 违规处置等级 L1~L4：L1 提醒 / L2 遮挡 / L3 回桌面 / L4 加摩擦（需 DeviceAdmin 授权） */\nfunction guardSetEnforceLevel({ level, password }) {\n  if (guardian.hasPassword() && !guardian.verify(password)) return { ok: false, needPassword: true };\n  const lv = Math.min(4, Math.max(1, Number(level) || 3));\n  data.guardian.enforceLevel = lv;\n  saveNow();\n  if (window.NativeGuard && typeof window.NativeGuard.setEnforceLevel === 'function') window.NativeGuard.setEnforceLevel(lv);\n  return { ok: true, level: lv, info: guardian.publicInfo() };\n}\n\nasync function guardToggle({ enabled, password }) {"
  );

  fs.writeFileSync(file, s, 'utf8');
  console.log('PATCHED', file, '(' + n + ' edits)');
}

FILES.forEach(patch);

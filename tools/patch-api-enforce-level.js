/* 三端 api-bridge 暴露违规处置等级接口（幂等） */
'use strict';
const fs = require('node:fs');
const FILES = ['web/api-bridge.js', 'android-app/www/api-bridge.js', 'tauri-app/frontend/api-bridge.js'];
const NEEDLE = "    guardSetLists: (p) => guardSetLists(p || {}),";
const ADD = NEEDLE + "\n" +
  "    /* 违规处置等级 L1~L4：L1 提醒 / L2 遮挡 / L3 回桌面 / L4 加摩擦 */\n" +
  "    guardSetEnforceLevel: (p) => (typeof guardSetEnforceLevel === 'function' ? guardSetEnforceLevel(p || {}) : { ok: false }),\n" +
  "    guardEnforceInfo: async () => (window.NativeGuard && typeof window.NativeGuard.enforceInfo === 'function'\n" +
  "      ? await window.NativeGuard.enforceInfo() : { level: (guardian.publicInfo().enforceLevel || 3), deviceAdmin: false }),";

for (const f of FILES) {
  let s = fs.readFileSync(f, 'utf8');
  if (s.includes('guardSetEnforceLevel:')) { console.log('SKIP', f); continue; }
  if (!s.includes(NEEDLE)) { console.error('MISS', f); continue; }
  s = s.replace(NEEDLE, ADD);
  fs.writeFileSync(f, s, 'utf8');
  console.log('PATCHED', f);
}

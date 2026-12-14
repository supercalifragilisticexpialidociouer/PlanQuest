/* 幂等补丁：【我的】认知档案五屏 UI + 两份问卷 + 事件绑定 + VIEWS 注册。 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const dirs = ['web', 'tauri-app/frontend', 'src/renderer', 'android-app/www'];

const MARK = '/* ===== 【我的】认知档案（镜子，不是表单）五屏 ===== */';
const BLOCK = fs.readFileSync(path.join(__dirname, 'mirror-ui.snippet.txt'), 'utf8');

const VIEWS_OLD = "const VIEWS = { today: renderToday, plans: renderPlans, stage: renderStage, goals: renderGoals, study: renderStudy, legion: renderLegion, friends: renderFriends, guard: renderGuard, stats: renderStats, settings: renderSettings };";
const VIEWS_NEW = "const VIEWS = { today: renderToday, plans: renderPlans, stage: renderStage, goals: renderGoals, study: renderStudy, legion: renderLegion, friends: renderFriends, guard: renderGuard, stats: renderStats, me: renderMe, settings: renderSettings };";

let changed = 0;
for (const d of dirs) {
  const p = path.join(ROOT, d, 'app.js');
  if (!fs.existsSync(p)) { console.log('MISS', p); continue; }
  let s = fs.readFileSync(p, 'utf8');
  if (s.includes(MARK)) { console.log('SKIP', d); continue; }
  // 插到 renderSettings 之前
  const anchor = 'function renderSettings() {';
  if (!s.includes(anchor)) { console.log('ANCHOR-NOT-FOUND', d); continue; }
  s = s.replace(anchor, BLOCK + '\n' + anchor);
  if (s.includes(VIEWS_OLD)) s = s.replace(VIEWS_OLD, VIEWS_NEW);
  else console.log('WARN VIEWS anchor not found', d);
  // 入场问卷钩子：保存第一个计划成功后触发
  const hookAnchor = '    mask.remove();\n    // 七球计数 / 复盘条要跟着刷新';
  if (s.includes(hookAnchor)) {
    s = s.replace(hookAnchor, '    mask.remove();\n    setTimeout(() => { try { maybeOnboardingQuiz(); } catch (_) {} }, 300);\n    // 七球计数 / 复盘条要跟着刷新');
  } else console.log('WARN onboard hook not found', d);
  fs.writeFileSync(p, s);
  changed++;
  console.log('PATCHED', d);
}
console.log('app.js patched:', changed);

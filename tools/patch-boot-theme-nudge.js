#!/usr/bin/env node
/* 幂等补丁：
 * 1) boot() 早期步骤容错：state 一定可用、applyTheme 一定执行、render 一定跑，
 *    防止 shopInit/getState 抛错导致整页文字变黑（data-theme 丢失）+ 事件不绑定。
 * 2) :root 兜底文字变量：即使 data-theme 缺失也不回退成黑字。
 * 3) nudge-banner 覆盖规则保留清晰边框（"昨天的任务没做完"提示没框问题）。
 * 作用范围：五端 app.js + styles.css（web / tauri / renderer / android）。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const DIRS = ['web', 'tauri-app/frontend', 'src/renderer', 'android-app/www'];

let changed = 0;

/* ---------- 1&3. app.js ---------- */
const OLD_BOOT = `async function boot() {
  await api.shopInit(); // 首次使用预置默认商城商品
  state = await api.getState();
  await refreshIdentity();
  await refreshCognition();
  render();`;
const NEW_BOOT = `async function boot() {
  /* 容错：任一步抛错都不能让整页停摆——否则 applyTheme/render 不执行，
     文字回退黑色（data-theme 缺失）+ 按钮事件没绑定，看起来像"页面坏了"。
     先兜底主题与 state，再逐步 try，最后无论如何都 render 一次。 */
  try { applyTheme(); } catch (_) {}
  try { await api.shopInit(); } catch (_) { /* 商城预置失败不影响主流程 */ }
  try { state = await api.getState(); } catch (_) { if (!state) state = {}; }
  try { applyTheme(); } catch (_) {}
  try { await refreshIdentity(); } catch (_) {}
  try { await refreshCognition(); } catch (_) {}
  try { render(); } catch (_) {};`;

for (const d of DIRS) {
  const p = path.join(ROOT, d, 'app.js');
  if (!fs.existsSync(p)) continue;
  let s = fs.readFileSync(p, 'utf8');
  const before = s;
  if (s.includes(OLD_BOOT)) {
    s = s.replace(OLD_BOOT, NEW_BOOT);
  } else if (!s.includes("容错：任一步抛错都不能让整页停摆")) {
    console.error('BOOT PATTERN NOT FOUND in', p);
  }
  if (s !== before) { fs.writeFileSync(p, s); changed++; console.log('patched boot:', d); }
}

/* ---------- 2&3. styles.css ---------- */
const ROOT_VARS_OLD = `:root {
  --radius: 16px;
  --font: 'Segoe UI', 'Microsoft YaHei', 'PingFang SC', system-ui, sans-serif;
}`;
const ROOT_VARS_NEW = `:root {
  --radius: 16px;
  --font: 'Segoe UI', 'Microsoft YaHei', 'PingFang SC', system-ui, sans-serif;
  /* 兜底文字色：data-theme 缺失时不能回退成黑字（深底上等于文字消失）。
     [data-theme] 里的定义会覆盖这些默认值。 */
  --text: #f2f1ff;
  --text-2: #c3c7ea;
  --text-3: #9aa0cc;
  --border: rgba(255, 255, 255, 0.09);
  --panel-solid: #171a2e;
  --amber: #ffb454;
  --accent: #2dd4bf;
}`;
const NUDGE_OLD = `.nudge-banner{background:rgba(178,59,46,.08);border:1px solid rgba(178,59,46,.28);border-left:3px solid #b23b2e;color:#c0392b;font-size:13px}`;
const NUDGE_NEW = `.nudge-banner{padding:10px 16px;border-radius:12px;background:rgba(178,59,46,.12);border:1px solid rgba(255,120,100,.5);border-left:3px solid #e0523f;color:#ff8f7a;font-size:13px;margin-bottom:16px}`;
const NUDGE_WEEK_OLD = `.nudge-banner.weekend-banner{background:rgba(178,59,46,.08);border-left-color:#b23b2e;color:#c0392b}`;
const NUDGE_WEEK_NEW = `.nudge-banner.weekend-banner{background:rgba(178,59,46,.12);border-left-color:#e0523f;color:#ff8f7a}`;

for (const d of DIRS) {
  const p = path.join(ROOT, d, 'styles.css');
  if (!fs.existsSync(p)) continue;
  let s = fs.readFileSync(p, 'utf8');
  const before = s;
  if (s.includes(ROOT_VARS_OLD) && !s.includes('兜底文字色')) s = s.replace(ROOT_VARS_OLD, ROOT_VARS_NEW);
  if (s.includes(NUDGE_OLD)) s = s.replace(NUDGE_OLD, NUDGE_NEW);
  if (s.includes(NUDGE_WEEK_OLD)) s = s.replace(NUDGE_WEEK_OLD, NUDGE_WEEK_NEW);
  if (s !== before) { fs.writeFileSync(p, s); changed++; console.log('patched styles:', d); }
}

console.log('done, changes:', changed);

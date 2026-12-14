#!/usr/bin/env node
/* 幂等补丁：军团入团门槛接入（团长设门槛，随邀请链接带给申请人，本地自证）
 * 作用：web / tauri / renderer / android 的 legion.js + app.js + index.html
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const DIRS = ['web', 'tauri-app/frontend', 'src/renderer', 'android-app/www'];
let changed = 0;

function edit(p, fn) {
  if (!fs.existsSync(p)) return;
  const before = fs.readFileSync(p, 'utf8');
  const after = fn(before);
  if (after !== before) { fs.writeFileSync(p, after); changed++; console.log('patched', p); }
}

for (const d of DIRS) {
  /* ---------- legion.js ---------- */
  edit(path.join(ROOT, d, 'legion.js'), (s) => {
    // DEF 加 gate
    if (s.includes("customRules: [], // 团长可选的自定义集体规则") && !s.includes('gate: null, // 入团门槛')) {
      s = s.replace(
        "customRules: [], // 团长可选的自定义集体规则（走 PQRules 白名单清洗）",
        "customRules: [], // 团长可选的自定义集体规则（走 PQRules 白名单清洗）\n    gate: null, // 入团门槛：{enabled,minAttendance,requirePlan,windowDays}，仅团长可改"
      );
    }
    // META_KEYS 加 gate
    if (s.includes("'rulePack', 'customRules']") && !s.includes("'rulePack', 'customRules', 'gate'")) {
      s = s.replace("'rulePack', 'customRules']", "'rulePack', 'customRules', 'gate']");
    }
    // info() 暴露 gate
    if (s.includes("customRules: Array.isArray(st.customRules) ? st.customRules : [],") && !s.includes('gate: st.gate || null,')) {
      s = s.replace(
        "customRules: Array.isArray(st.customRules) ? st.customRules : [],",
        "customRules: Array.isArray(st.customRules) ? st.customRules : [],\n      gate: st.gate || null,"
      );
    }
    // setGate 函数 + 导出
    if (!s.includes('function setGate(')) {
      const marker = '  /* 模糊措辞：只给档位与措辞，不出现百分比、不点名 */';
      const fn = `  /* 入团门槛：只有团长能改；用 PQLegionGate 纯逻辑清洗后落盘，随元数据同步。 */
  function setGate(cfg) {
    if (st.role !== 'host') return { ok: false, reason: '只有团长能设入团门槛' };
    const G = window.PQLegionGate;
    const gate = G && typeof G.normalize === 'function' ? G.normalize(cfg) : {
      enabled: !!(cfg && cfg.enabled),
      minAttendance: Math.max(0, Math.min(100, Math.round(Number(cfg && cfg.minAttendance) || 0))),
      requirePlan: !!(cfg && cfg.requirePlan),
      windowDays: Math.max(7, Math.min(180, Math.round(Number(cfg && cfg.windowDays) || 30))),
    };
    st.gate = gate;
    save();
    notify();
    return { ok: true, gate: st.gate };
  }

`;
      if (s.includes(marker)) s = s.replace(marker, fn + marker);
      // 导出
      if (s.includes('    setRulePack,')) s = s.replace('    setRulePack,', '    setRulePack,\n    setGate,');
    }
    return s;
  });

  /* ---------- app.js ---------- */
  edit(path.join(ROOT, d, 'app.js'), (s) => {
    // 链接构造带 gate（两处）
    s = s.split("lib.buildLink('legion', { net: 'p2p', code: L.code, invite: r.text })").join(
      "lib.buildLink('legion', { net: 'p2p', code: L.code, invite: r.text, gate: L.gate || null })"
    );
    s = s.split("lib.buildLink('legion', { net: 'lan', ip: L.ip, port: L.port, code: L.code })").join(
      "lib.buildLink('legion', { net: 'lan', ip: L.ip, port: L.port, code: L.code, gate: L.gate || null })"
    );
    // joinLegionFromLink 校验门槛（在确认不是自己军团之后、真正 join 之前）
    const joinAnchor = `  if (link.net === 'p2p') {
    if (!link.invite) return toast('链接里没有邀请码', '让团长重新转发一次', true);`;
    if (s.includes(joinAnchor) && !s.includes('入团门槛校验')) {
      const gateCheck = `  /* 入团门槛校验：团长随链接带来的规则，申请人本地自证（不上传打卡明细）。
        出操率从本机 log 近 N 天算，计划从本机计划列表证。 */
  if (link.gate && window.PQLegionGate && PQLegionGate.isEnabled(link.gate)) {
    const G = PQLegionGate;
    const stt = (typeof state !== 'undefined' && state) || {};
    const gateR = G.check({
      log: stt.log || {},
      plans: stt.plans || stt.todayPlans || [],
    }, link.gate);
    if (!gateR.ok) {
      toast('没达到入团门槛', gateR.reasons.join('；'), true);
      return false;
    }
  }
`;
      s = s.replace(joinAnchor, gateCheck + joinAnchor);
    }
    // 军团页加入门槛面板：在 bindLegionPanel 里调用
    if (s.includes('function bindLegionPanel(L) {') && !s.includes('bindLegionGate(L)')) {
      s = s.replace(
        'function bindLegionPanel(L) {\n  refreshGov();\n  bindLegionRules(L);',
        'function bindLegionPanel(L) {\n  refreshGov();\n  bindLegionRules(L);\n  bindLegionGate(L);'
      );
    }
    // 门槛面板 HTML + 绑定：插在 lgRulesPanelHTML 之前
    if (!s.includes('function lgGatePanelHTML()')) {
      const anchor = 'function lgRulesPanelHTML() {';
      const panel = `/* 军团入团门槛：团长设「出操率 ≥ X%」/「必须提交过计划」，随邀请链接带给申请人。 */
function lgGatePanelHTML() {
  const G = window.PQLegionGate;
  if (!G) return '';
  const L = window.PQLegion ? PQLegion.info() : {};
  const isHost = L.role === 'host';
  const g = G.normalize(L.gate || G.DEFAULTS);
  const desc = G.describe(L.gate);
  return '<div class="panel lg-gate-panel">' +
    '<h3>入团门槛 <span class="sd">· 团长设置，新成员加入时自证</span></h3>' +
    '<div class="set-row"><div class="set-info"><div class="st">当前门槛</div>' +
    '<div class="sd">' + esc(desc) + '。门槛随邀请链接发出，申请人本机核对出操率与计划，不上传隐私明细。</div></div>' +
    (isHost
      ? '<span class="lg-chip">' + esc(desc) + '</span>'
      : '<span class="lg-chip">' + esc(desc) + '</span>') +
    '</div>' +
    (isHost
      ? '<div class="set-row"><div class="set-info"><div class="st">出操率要求（%）</div>' +
        '<div class="sd">近 N 天里有打卡的天数占比。0 表示不设这项。</div></div>' +
        '<input class="input" id="lg-gate-att" type="number" min="0" max="100" style="max-width:90px" value="' + g.minAttendance + '" /></div>' +
        '<div class="set-row"><div class="set-info"><div class="st">统计窗口（天）</div>' +
        '<div class="sd">出操率按多少天统计，7~180 天。</div></div>' +
        '<input class="input" id="lg-gate-days" type="number" min="7" max="180" style="max-width:90px" value="' + g.windowDays + '" /></div>' +
        '<div class="set-row"><div class="set-info"><div class="st">必须提交过计划</div>' +
        '<div class="sd">打开后，没有任何计划记录的人不能加入。</div></div>' +
        '<div class="switch ' + (g.requirePlan ? 'on' : '') + '" id="lg-gate-plan"></div></div>' +
        '<div class="set-row"><div class="set-info"><div class="st">启用门槛</div>' +
        '<div class="sd">关闭后新成员随时可加入，已有设置保留。</div></div>' +
        '<div class="switch ' + (g.enabled ? 'on' : '') + '" id="lg-gate-on"></div></div>' +
        '<div class="lg-actions"><button class="btn small" id="lg-gate-save">保存入团门槛</button></div>'
      : '') +
    '</div>';
}
function bindLegionGate(L) {
  const save = $('#lg-gate-save');
  if (!save) return; // 非团长
  const toggle = (el) => { if (el) el.onclick = () => el.classList.toggle('on'); };
  toggle($('#lg-gate-plan'));
  toggle($('#lg-gate-on'));
  save.onclick = () => {
    const G = window.PQLegionGate;
    const cfg = {
      enabled: !!($('#lg-gate-on') && $('#lg-gate-on').classList.contains('on')),
      minAttendance: Number(($('#lg-gate-att') || {}).value) || 0,
      windowDays: Number(($('#lg-gate-days') || {}).value) || 30,
      requirePlan: !!($('#lg-gate-plan') && $('#lg-gate-plan').classList.contains('on')),
    };
    const r = PQLegion.setGate(cfg);
    if (!r || !r.ok) return toast('没存成', (r && r.reason) || '', true);
    toast('入团门槛已保存', G ? G.describe(r.gate) : '');
    render(false);
  };
}

`;
      if (s.includes(anchor)) s = s.replace(anchor, panel + anchor);
    }
    // 军团页渲染处插入门槛面板（在 lgRulesPanelHTML() 调用附近）
    s = s.split('${lgRulesPanelHTML()}').join('${lgRulesPanelHTML()}\n    ${lgGatePanelHTML()}');
    s = s.split('lgRulesPanelHTML() +').join('lgRulesPanelHTML() + lgGatePanelHTML() +');
    return s;
  });

  /* ---------- index.html 注入脚本 ---------- */
  edit(path.join(ROOT, d, 'index.html'), (s) => {
    if (!s.includes('legion-gate.js') && s.includes('legion.js')) {
      // 在完整的 <script ... legion.js> 标签之前插入，避免把 `<script defer ` 前缀截断
      s = s.replace(
        /(\s*<script[^>]*\bsrc="[^"]*legion\.js"[^>]*><\/script>)/,
        '\n  <script defer src="legion-gate.js"></script>$1'
      );
    }
    // 修复旧版本本补丁可能产生的破损结构
    const BAD = '  <script defer <script defer src="legion-gate.js"></script>\n  src="legion.js"></script>';
    const GOOD = '  <script defer src="legion-gate.js"></script>\n  <script defer src="legion.js"></script>';
    if (s.includes(BAD)) s = s.replace(BAD, GOOD);
    return s;
  });
}

console.log('done, changes:', changed);

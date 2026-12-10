/* 今日页与顶栏打磨（用户连续反馈）：
 *  1) 顶栏只留 [新建][导入][导出]，其余收进「更多」；粘贴链接从顶栏移除，
 *     改为「新建任务」流程里的一种方式（新建计划弹窗加「粘贴链接导入」按钮）；链接图标不用 emoji。
 *  2) 提示条去黄底 → 暗红/铁红左竖线 + 浅字，文案保留毒舌。
 *  3) 数据区精简：圆环 + 0/3，右侧只留「还差 3 件 · 累计 231」。
 *  4) 任务区：「今日三件事」高亮为核心卡片；下方其他任务；新增任务池（每天最多取 7 件，阿刺建议）。
 *  5) 官网功能卡「守护名单」→「三名单信用制（白 / 灰 / 黑）」。
 * 五端同源 + 官网两目录。幂等。 */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const ENDS = ['planquest/web', 'planquest-web', 'planquest/src/renderer',
  'planquest/android-app/www', 'planquest/tauri-app/frontend'];
let changed = 0;

/* ---------- 顶栏：只留 新建/导入/导出 ---------- */
const BTNS_OLD = `const PLAN_FILE_BTNS = [
  { act: 'new', ico: '＋', label: '新建', title: '新建空白计划文件（.pqplan）' },
  { act: 'import', ico: '↓', label: '导入', title: '导入计划文件（.pqplan），可选合并或覆盖' },
  { act: 'export', ico: '↑', label: '导出', title: '导出计划文件（.pqplan），备份到指定位置' },
  { act: 'pastelink', ico: 'link', label: '粘贴链接', title: '粘贴别人发来的「在planquest中打开…」文本链接，预览后导入' },
];`;
const BTNS_NEW = `const PLAN_FILE_BTNS = [
  { act: 'new', ico: '＋', label: '新建', title: '新建空白计划文件（.pqplan）' },
  { act: 'import', ico: '↓', label: '导入', title: '导入计划文件（.pqplan），可选合并或覆盖' },
  { act: 'export', ico: '↑', label: '导出', title: '导出计划文件（.pqplan），备份到指定位置' },
];`;

for (const dir of ENDS) {
  const appPath = path.join(ROOT, dir, 'app.js');
  if (!fs.existsSync(appPath)) continue;
  let s = fs.readFileSync(appPath, 'utf8');
  const before = s;

  // 1) 顶栏按钮收敛
  if (s.includes(BTNS_OLD)) s = s.replace(BTNS_OLD, BTNS_NEW);

  // 2) 新建计划弹窗：footer 前加「粘贴链接导入」方式（图标用 SVG uiIcon，不用 emoji）
  if (!s.includes('f-pastelink')) {
    s = s.replace(
      '      <div class="form-foot">\n        <button class="btn ghost" id="f-cancel">取消</button>',
      '      ${contract || plan ? \'\' : \'<div class="form-row"><label class="form-label">或者 · 从链接创建</label>\' +\n' +
      '        \'<button type="button" class="btn ghost small" id="f-pastelink" style="display:inline-flex">\' + uiIcon(\'link\') + \' 粘贴链接导入</button>\' +\n' +
      '        \'<div class="form-hint">别人发来的「在planquest中打开…」整段文字，粘进来预览后导入；也支持契约 / 阶段任务链接。</div></div>\'}\n' +
      '      <div class="form-foot">\n        <button class="btn ghost" id="f-cancel">取消</button>'
    );
    // 绑定：关掉新建弹窗再走粘贴流程
    s = s.replace(
      "  $('#modal-root').appendChild(mask);\n\n  const pick = (sel, attr) => {",
      "  $('#modal-root').appendChild(mask);\n" +
      "  const fp = mask.querySelector('#f-pastelink');\n" +
      "  if (fp) fp.onclick = () => { mask.remove(); planFilePasteLink(); };\n\n" +
      "  const pick = (sel, attr) => {"
    );
  }

  // 3) 数据区精简：hero-line / hero-sub → 一行「还差X件 · 累计X」
  if (s.includes('<div class="hero-line">今日 <b>${done}/${total}</b>')) {
    s = s.replace(
      '<div class="hero-line">今日 <b>${done}/${total}</b>，${total - done > 0 ? `还差 <b>${total - done}</b> 件` : \'全部完成\'}</div>',
      '<div class="hero-line">${total - done > 0 ? `还差 <b>${total - done}</b> 件` : \'全部完成\'}</div>'
    );
    s = s.replace(
      '<div class="hero-sub">连续 <b>${state.profile.streak}</b> 天 · 今日里程 +<b>${state.todayPoints}</b> · 累计 <b>${state.profile.points}</b></div>',
      '<div class="hero-sub">还差 <b>${total - done}</b> 件 · 累计 <b>${state.profile.points}</b></div>'
    );
  }

  // 4) 提示条毒舌文案 + 铁红（class 已在 CSS 改）
  s = s.replace(
    '<div class="nudge-banner">别让昨天的努力白费 今天有 ${missedCount} 项已错过，去补卡吧</div>',
    '<div class="nudge-banner">昨天那 ${missedCount} 件你没做完，我没忘。现在去补，还来得及。</div>'
  );
  s = s.replace(
    "'<div class=\"nudge-banner weekend-banner\">限时挑战 · 周末双倍：今天打卡的里程（含连续加成）翻倍</div>'",
    "'<div class=\"nudge-banner weekend-banner\">周末双倍：今天拼一点，里程翻倍——别又说下周再说。</div>'"
  );

  // 5) 「今日三件事」标题加核心副标题 + 任务池（插在 mit-panel 之后、其他任务之前）
  if (!s.includes('pq-task-pool')) {
    s = s.replace(
      '<div class="section-head"><div class="section-title">今日三件事</div></div>\n      <div class="panel mit-panel" id="mit-panel"></div>',
      '<div class="section-head"><div class="section-title">今日三件事 <span class="section-sub"> · 今天的核心，先干掉它们</span></div></div>\n' +
      '      <div class="panel mit-panel" id="mit-panel"></div>\n' +
      '      <div class="pq-task-pool" id="task-pool"></div>'
    );
    // 「普通任务」改「其他任务」
    s = s.replace(
      '<div class="section-head"><div class="section-title">普通任务</div></div>${normalHtml}',
      '<div class="section-head"><div class="section-title">其他任务</div></div>${normalHtml}'
    );
  }

  // 6) 任务池渲染调用 + 函数（纯 localStorage，每天最多取 7 件）
  if (!s.includes('function renderTaskPool')) {
    s = s.replace('  bindTodayActions();\n  bindCogReview();', '  renderTaskPool();\n  bindTodayActions();\n  bindCogReview();');
    const fn = [
      '',
      '/* 任务池：一天做不完的先存着；阿刺建议每天最多取 7 件，别贪多。纯本地，不上传。 */',
      'function renderTaskPool() {',
      '  const box = document.getElementById(\'task-pool\');',
      '  if (!box) return;',
      '  const KEY = \'pq.taskpool.v1\';',
      '  const todayKey = (() => { const d = new Date(); return d.getFullYear() + \'-\' + String(d.getMonth() + 1).padStart(2, \'0\') + \'-\' + String(d.getDate()).padStart(2, \'0\'); })();',
      '  let items = [];',
      '  try { items = JSON.parse(localStorage.getItem(KEY) || \'[]\'); } catch (_) {}',
      '  let takenToday = (() => { try { return Number(localStorage.getItem(KEY + \'.taken.\' + todayKey) || 0); } catch (_) { return 0; } })();',
      '  const render = () => {',
      '    box.innerHTML = \'<div class="tph"><b>任务池</b><span>阿刺建议：每天最多取 7 件 · 今天已取 \' + takenToday + \'/7</span></div>\' +',
      '      \'<div class="tp-add"><input class="input" id="tp-input" maxlength="40" placeholder="今天做不完的，先扔这儿" />\' +',
      '      \'<button class="btn small" id="tp-add">＋ 存入</button></div>\' +',
      '      (items.length ? \'<ul class="tp-list">\' + items.map((it, i) => \'<li><span class="tp-txt">\' + esc(it.text) + \'</span>\' +',
      '        \'<button class="tp-take" data-take="\' + i + \'" \' + (takenToday >= 7 ? \'disabled title="今天取够 7 件了，明天再说"\' : \'\') + \'>取出</button>\' +',
      '        \'<button class="tp-del" data-tpdel="\' + i + \'" title="丢弃">×</button></li>\').join(\'\') + \'</ul>\' :',
      '        \'<div class="tp-empty">空的。别把任务池当垃圾桶——存进来的，迟早要做。</div>\');',
      '    const inp = box.querySelector(\'#tp-input\');',
      '    box.querySelector(\'#tp-add\').onclick = () => {',
      '      const v = (inp.value || \'\').trim(); if (!v) return;',
      '      items.push({ text: v, at: Date.now() });',
      '      try { localStorage.setItem(KEY, JSON.stringify(items)); } catch (_) {}',
      '      render();',
      '    };',
      '    inp.onkeydown = (e) => { if (e.key === \'Enter\') box.querySelector(\'#tp-add\').click(); };',
      '    box.querySelectorAll(\'[data-take]\').forEach((b) => {',
      '      b.onclick = async () => {',
      '        const i = Number(b.dataset.take); const it = items[i]; if (!it) return;',
      '        if (takenToday >= 7) return toast(\'今天取够 7 件了\', \'阿刺：贪多嚼不烂，明天再取\', true);',
      '        if (typeof openPlanForm === \'function\') {',
      '          items.splice(i, 1);',
      '          takenToday += 1;',
      '          try { localStorage.setItem(KEY, JSON.stringify(items)); localStorage.setItem(KEY + \'.taken.\' + todayKey, String(takenToday)); } catch (_) {}',
      '          openPlanForm();',
      '          setTimeout(() => { const t = document.querySelector(\'#f-title\'); if (t) t.value = it.text; }, 30);',
      '          render();',
      '        }',
      '      };',
      '    });',
      '    box.querySelectorAll(\'[data-tpdel]\').forEach((b) => {',
      '      b.onclick = () => { items.splice(Number(b.dataset.tpdel), 1);',
      '        try { localStorage.setItem(KEY, JSON.stringify(items)); } catch (_) {} render(); };',
      '    });',
      '  };',
      '  render();',
      '}',
      '',
    ].join('\n');
    // 插在 renderMits 函数定义之前
    s = s.replace('function renderMits() {', fn + 'function renderMits() {');
  }

  if (s !== before) {
    fs.writeFileSync(appPath, s, 'utf8');
    console.log('PATCHED app ' + dir);
    changed++;
  } else {
    console.log('SKIP app ' + dir);
  }
}

/* ---------- CSS：提示条铁红 + 三件事高亮 + 任务池 + 顶栏 ---------- */
const CSS = [
  '',
  '/* ===== 顶栏减法 + 提示条铁红 + 今日三件事高亮 + 任务池 ===== */',
  /* 提示条：去黄底，暗红/铁红左竖线 + 浅字 */
  '.nudge-banner{background:rgba(178,59,46,.08);border:1px solid rgba(178,59,46,.28);border-left:3px solid #b23b2e;color:#c0392b;font-size:13px}',
  '.nudge-banner.weekend-banner{background:rgba(178,59,46,.08);border-left-color:#b23b2e;color:#c0392b}',
  /* 数据区：右侧只留一行 */
  '.hero-core .hero-line{font-size:13.5px;color:var(--text-3)}',
  '.hero-core .hero-sub{font-size:13px;color:var(--text-3)}',
  /* 今日三件事：核心高亮卡 */
  '.section-title .section-sub{font-weight:400;color:var(--text-3);font-size:12px}',
  '#mit-panel{border:1px solid var(--accent);box-shadow:0 6px 22px rgba(16,20,28,.07)}',
  '.mit-item{padding:11px 4px;font-size:14px}',
  '.mit-text{font-weight:600}',
  /* 任务池：装不下的一天最多取 7 件 */
  '.pq-task-pool{margin:16px 0;border:1px dashed var(--border);border-radius:12px;padding:14px 16px;background:var(--panel)}',
  '.pq-task-pool .tph{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:10px}',
  '.pq-task-pool .tph b{font-size:14px}',
  '.pq-task-pool .tph span{font-size:11.5px;color:var(--text-3)}',
  '.pq-task-pool .tp-add{display:flex;gap:8px}',
  '.pq-task-pool .tp-add .input{flex:1;min-width:0}',
  '.pq-task-pool .tp-list{list-style:none;margin:10px 0 0;padding:0;max-height:180px;overflow:auto}',
  '.pq-task-pool .tp-list li{display:flex;align-items:center;gap:8px;padding:7px 2px;border-bottom:1px solid var(--border);font-size:13px}',
  '.pq-task-pool .tp-list li:last-child{border-bottom:0}',
  '.pq-task-pool .tp-list .tp-txt{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
  '.pq-task-pool .tp-list .tp-take{font-size:11.5px;color:var(--accent);border:1px solid var(--border);border-radius:8px;padding:3px 9px;background:transparent;cursor:pointer}',
  '.pq-task-pool .tp-list .tp-take:hover{border-color:var(--accent)}',
  '.pq-task-pool .tp-list .tp-del{border:0;background:transparent;color:var(--text-3);cursor:pointer;font-size:14px}',
  '.pq-task-pool .tp-empty{font-size:12px;color:var(--text-3)}',
  '',
].join('\n');

for (const dir of ENDS) {
  const cssPath = path.join(ROOT, dir, 'styles.css');
  if (!fs.existsSync(cssPath)) continue;
  let cs = fs.readFileSync(cssPath, 'utf8');
  if (!cs.includes('顶栏减法 + 提示条铁红')) {
    fs.writeFileSync(cssPath, cs + '\n' + CSS + '\n', 'utf8');
    console.log('PATCHED css ' + dir);
    changed++;
  }
}

/* ---------- 官网文案：守护名单 → 三名单信用制 ---------- */
for (const dir of ['pub-official', 'planquest/pub-official']) {
  const p = path.join(ROOT, dir, 'app.js');
  if (!fs.existsSync(p)) continue;
  let s = fs.readFileSync(p, 'utf8');
  if (s.includes('守护名单</b><span>黑 / 灰 / 白三级名单')) {
    s = s.replace(
      '守护名单</b><span>黑 / 灰 / 白三级名单 + 守护密码；白名单任何模式都放行，计划时段内该挡的挡。',
      '三名单信用制</b><span>白 / 灰 / 黑三级名单 + 守护密码；白名单任何模式都放行，里程扣成负则灰升黑、放行全禁用。'
    );
    fs.writeFileSync(p, s, 'utf8');
    console.log('PATCHED site ' + dir);
    changed++;
  }
}

console.log('TOTAL changes = ' + changed);

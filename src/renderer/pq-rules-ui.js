/* pq-rules-ui.js —— 规则集市可视化编辑器（积木式 UI），三端同源
 *
 * 设计红线（用户冷水一）：30 秒配一条，绝不填 JSON。
 *   · 条件一行：选类型下拉 + 该类型对应的参数控件（时间用 time input，星期用按钮组）
 *   · 动作一行：选类型下拉 + 参数（语气下拉 + 文案输入 + 间隔）
 *   · 优先级/冷却折叠在「高级」里，默认填好
 *   · 保存前调 rulesConflicts() 检测重叠，弹出确认才保存
 *   · 模板一键启用（50 条打底）、导出/导入 .json、刺窝云分享
 * 所有文案渲染走 esc()。所有输入经 rulesEngine.cleanRule 白名单清洗后落库。
 */
(function (root) {
  'use strict';

  const $ = (sel, ctx) => (ctx || document).querySelector(sel);
  const $$ = (sel, ctx) => Array.prototype.slice.call((ctx || document).querySelectorAll(sel));
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const api = () => (typeof window !== 'undefined' ? window.api : null);

  /* 条件类型 → 中文标签 + 参数控件生成（积木的"条件积木"） */
  const COND = {
    afterTime: { label: '⏰ 在这个时间之后', params: (p) => `<label>时刻 <input type="time" data-c="time" value="${esc(p.time || '22:00')}"></label>` },
    beforeTime: { label: '⏰ 在这个时间之前', params: (p) => `<label>时刻 <input type="time" data-c="time" value="${esc(p.time || '07:00')}"></label>` },
    timeWindow: { label: '🌗 在某个时段内', params: (p) => `<label>从 <input type="time" data-c="start" value="${esc(p.start || '21:00')}"></label><label>到 <input type="time" data-c="end" value="${esc(p.end || '23:00')}"></label>` },
    incomplete: { label: '📋 今日任务还没做完', params: (p) => `<label>在 <input type="time" data-c="by" value="${esc(p.by || '')}"> 之后检查（留空=随时）</label><label>还剩 ≥ <input type="number" min="1" max="50" data-c="threshold" value="${p.threshold || 1}"> 项</label>` },
    allDone: { label: '🎉 今日任务全部完成', params: () => '<span class="ru-hint">一项不剩时才触发</span>' },
    streak: { label: '🔥 连续打卡', params: (p) => `<label>≥ <input type="number" min="1" max="365" data-c="days" value="${p.days || 7}"> 天</label><label><select data-c="mode"><option value="reach" ${p.mode !== 'lost' ? 'selected' : ''}>达成天数</option><option value="lost" ${p.mode === 'lost' ? 'selected' : ''}>刚断签</option></select></label>` },
    weekday: { label: '📅 在星期几', params: (p) => `<div class="ru-days">${['日', '一', '二', '三', '四', '五', '六'].map((d, i) => `<button type="button" class="ru-day ${(p.days || [1, 2, 3, 4, 5]).includes(i) ? 'sel' : ''}" data-day="${i}">${d}</button>`).join('')}</div>` },
    pomodoro: { label: '🍅 今日番茄数', params: (p) => `<label>≥ <input type="number" min="0" max="99" data-c="min" value="${p.min || 0}"></label><label>≤ <input type="number" min="0" max="99" data-c="max" value="${(p.max == null ? 99 : p.max)}"></label>` },
    pointsBelow: { label: '📉 今日积分低于', params: (p) => `<label><input type="number" min="1" max="999" data-c="points" value="${p.points || 30}"> 分</label>` },
    pointsAbove: { label: '📈 今日积分达到', params: (p) => `<label><input type="number" min="1" max="999" data-c="points" value="${p.points || 80}"> 分</label>` },
  };
  /* 动作类型 → 中文标签 + 参数控件（积木的"动作积木"） */
  const ACT = {
    nudge: { label: '💢 每隔一段时间弹窗催促', params: (p) => `<label>语气 <select data-a="tone">${['暴躁', '温柔', '损友', '教官', '傲娇'].map((t) => `<option ${p.tone === t ? 'selected' : ''}>${t}</option>`).join('')}</select></label><label>间隔 <input type="number" min="5" max="240" data-a="intervalMin" value="${p.intervalMin || 30}"> 分钟</label><input class="ru-msg" type="text" maxlength="160" data-a="message" placeholder="阿刺要说的话…" value="${esc(p.message || '')}">` },
    speak: { label: '💬 让阿刺说一句话', params: (p) => `<label>语气 <select data-a="tone">${['暴躁', '温柔', '损友', '教官', '傲娇'].map((t) => `<option ${p.tone === t ? 'selected' : ''}>${t}</option>`).join('')}</select></label><input class="ru-msg" type="text" maxlength="160" data-a="message" placeholder="阿刺要说的话…" value="${esc(p.message || '')}">` },
    praise: { label: '🌟 表扬我一句', params: (p) => `<input class="ru-msg" type="text" maxlength="160" data-a="message" placeholder="阿刺的表扬…" value="${esc(p.message || '')}">` },
    mood: { label: '😠 切换阿刺的心情', params: (p) => `<label>心情 <select data-a="mood">${['idle', 'happy', 'disappointed', 'angry', 'sad'].map((m) => `<option value="${m}" ${p.mood === m ? 'selected' : ''}>${m}</option>`).join('')}</select></label>` },
    log: { label: '📝 只记一笔档案（不打扰）', params: (p) => `<input class="ru-msg" type="text" maxlength="120" data-a="text" placeholder="档案内容…" value="${esc(p.text || '')}">` },
  };

  let rulesData = null;
  let view = 'my'; // my | templates
  let editingId = null;

  function html() {
    return `<div class="panel rules-panel" id="rules-panel">
      <h3>🧩 规则集市 <span class="ru-sub">配一条规则，让阿刺按你的节奏反应</span></h3>
      <div class="ru-tabs">
        <button class="ru-tab ${view === 'my' ? 'sel' : ''}" data-ruview="my">我的规则</button>
        <button class="ru-tab ${view === 'templates' ? 'sel' : ''}" data-ruview="templates">模板库（50）</button>
      </div>
      <div id="ru-body"></div>
    </div>`;
  }

  async function refresh() {
    const a = api();
    if (!a || typeof a.rulesList !== 'function') return;
    rulesData = await a.rulesList();
    render();
  }

  function render() {
    const body = $('#ru-body');
    if (!body || !rulesData) return;
    if (editingId !== null) { renderEditor(body); return; }
    if (view === 'templates') renderTemplates(body); else renderMine(body);
  }

  function renderMine(body) {
    const list = rulesData.list || [];
    const a = list.map((r) => `<div class="ru-card ${r.enabled ? '' : 'off'}">
      <div class="ru-card-h">
        <span class="ru-name">${esc(r.name)}</span>
        <span class="ru-card-act">
          <button class="ru-mini" data-ru="toggle" data-id="${esc(r.id)}">${r.enabled ? '暂停' : '启用'}</button>
          <button class="ru-mini" data-ru="edit" data-id="${esc(r.id)}">改</button>
          <button class="ru-mini del" data-ru="del" data-id="${esc(r.id)}">删</button>
        </span>
      </div>
      <div class="ru-card-d">${esc(r.desc || condText(r.condition) + ' → ' + actText(r.action))}</div>
      <div class="ru-card-tags">${(r.tags || []).map((t) => `<span>${esc(t)}</span>`).join('')}<span>P${r.priority}</span></div>
    </div>`).join('');
    body.innerHTML = `
      <div class="ru-toolbar">
        <button class="btn small" id="ru-new">＋ 搭一条新规则</button>
        <button class="btn small ghost" id="ru-import">导入规则包</button>
        <button class="btn small ghost" id="ru-export">导出我的规则</button>
        <button class="btn small ghost" id="ru-share">分享到刺窝</button>
        <label class="ru-switch"><input type="checkbox" id="ru-enabled" ${rulesData.enabled ? 'checked' : ''}> 总开关</label>
      </div>
      <div class="ru-list">${a || '<div class="ru-empty">还没有规则。去「模板库」一键启用几条，或自己搭一条。</div>'}</div>
      <div class="ru-archive"><b>最近触发</b>${(rulesData.archive || []).slice(-8).reverse().map((x) => `<div>${esc(x.line)}</div>`).join('') || '<div>（暂无）</div>'}</div>`;
    $('#ru-new', body).onclick = () => openEditor(null);
    $('#ru-import', body).onclick = importPack;
    $('#ru-export', body).onclick = exportPack;
    $('#ru-share', body).onclick = shareToCommunity;
    $('#ru-enabled', body).onchange = async (e) => { await api().rulesSetEnabled(e.target.checked); await refresh(); };
    $$('[data-ru]', body).forEach((btn) => {
      btn.onclick = async () => {
        const id = btn.getAttribute('data-id'), act = btn.getAttribute('data-ru');
        if (act === 'toggle') { await api().rulesToggle(id); await refresh(); }
        else if (act === 'edit') openEditor(rulesData.list.find((r) => r.id === id));
        else if (act === 'del') { if (confirm('删掉这条规则？')) { await api().rulesDelete(id); await refresh(); } }
      };
    });
  }

  function renderTemplates(body) {
    const cats = {};
    (rulesData.templates || []).forEach((t) => {
      const cat = (t.tags || [])[0] || '其他';
      (cats[cat] = cats[cat] || []).push(t);
    });
    const html = Object.keys(cats).map((cat) => `<div class="ru-cat"><h4>${esc(cat)}</h4><div class="ru-tpl-grid">${cats[cat].map((t) => `<div class="ru-tpl">
      <div class="ru-tpl-n">${esc(t.name)}</div>
      <div class="ru-tpl-d">${esc(t.desc)}</div>
      <button class="btn small" data-tpl="${esc(t.id)}">一键启用</button>
    </div>`).join('')}</div></div>`).join('');
    body.innerHTML = `<div class="ru-toolbar"><span class="ru-hint">官方 50 条打底，点一下就用。启用后可在「我的规则」里改。</span></div>${html}`;
    $$('[data-tpl]', body).forEach((btn) => {
      btn.onclick = async () => {
        const t = rulesData.templates.find((x) => x.id === btn.getAttribute('data-tpl'));
        if (!t) return;
        /* 模板 → 用户规则：换 id、去 builtin、原样清洗 */
        const copy = Object.assign({}, t, { id: undefined, builtin: false, enabled: true });
        const conf = await api().rulesConflicts(copy);
        if (conf.length && !confirm(`与已启用规则重叠 ${conf.length} 条：\n${conf.slice(0, 3).map((c) => '· ' + c.withRule.name + '（' + c.overlapLabel + '）').join('\n')}\n仍要启用？`)) return;
        await api().rulesSave(copy);
        await refresh();
        view = 'my'; render();
      };
    });
  }

  function condText(c) {
    if (!c) return '';
    const label = COND[c.type] ? COND[c.type].label : c.type;
    const p = c.params || {};
    if (c.type === 'afterTime' || c.type === 'beforeTime') return label + ' ' + p.time;
    if (c.type === 'timeWindow') return label + ' ' + p.start + '-' + p.end;
    return label;
  }
  function actText(a) {
    if (!a) return '';
    return ACT[a.type] ? ACT[a.type].label : a.type;
  }

  /* 积木编辑器：条件一行 + 动作一行 + 高级折叠 */
  function openEditor(rule) {
    editingId = rule ? rule.id : '__new__';
    render();
  }

  function renderEditor(body) {
    const r = rulesData.list.find((x) => x.id === editingId);
    const draft = r || {
      name: '', desc: '',
      condition: { type: 'afterTime', params: { time: '22:00' } },
      action: { type: 'speak', params: { message: '', tone: '损友' } },
      priority: 50, cooldownMin: 30, tags: [],
    };
    const condOptions = Object.keys(COND).map((k) => `<option value="${k}" ${draft.condition.type === k ? 'selected' : ''}>${COND[k].label}</option>`).join('');
    const actOptions = Object.keys(ACT).map((k) => `<option value="${k}" ${draft.action.type === k ? 'selected' : ''}>${ACT[k].label}</option>`).join('');
    body.innerHTML = `<div class="ru-editor">
      <div class="ru-editor-head"><h4>${r ? '改规则' : '搭一条新规则'}</h4><button class="ru-mini" id="ru-ed-back">← 返回</button></div>
      <label class="ru-field">规则名 <input type="text" id="ru-ed-name" maxlength="40" value="${esc(draft.name)}" placeholder="例：晚上10点暴躁催促"></label>
      <label class="ru-field">说明（可选） <input type="text" id="ru-ed-desc" maxlength="120" value="${esc(draft.desc)}" placeholder="一句话说清这条规则干什么"></label>
      <div class="ru-block"><div class="ru-block-t">① 什么时候触发（条件）</div>
        <select id="ru-cond-type" class="ru-select">${condOptions}</select>
        <div id="ru-cond-params" class="ru-params">${COND[draft.condition.type].params(draft.condition.params || {})}</div>
      </div>
      <div class="ru-block"><div class="ru-block-t">② 阿刺做什么（动作）</div>
        <select id="ru-act-type" class="ru-select">${actOptions}</select>
        <div id="ru-act-params" class="ru-params">${ACT[draft.action.type].params(draft.action.params || {})}</div>
      </div>
      <details class="ru-adv"><summary>高级：优先级 / 冷却 / 标签</summary>
        <label class="ru-field">优先级（1-100，越大越先说话） <input type="number" id="ru-ed-prio" min="1" max="100" value="${draft.priority}"></label>
        <label class="ru-field">冷却（分钟，触发后多久再允许） <input type="number" id="ru-ed-cool" min="1" max="720" value="${draft.cooldownMin}"></label>
        <label class="ru-field">标签（逗号分隔） <input type="text" id="ru-ed-tags" maxlength="80" value="${esc((draft.tags || []).join(','))}" placeholder="熬夜,催促"></label>
      </details>
      <p class="ru-err" id="ru-ed-err"></p>
      <div class="ru-ed-btns"><button class="btn" id="ru-ed-save">保存规则</button></div>
    </div>`;
    $('#ru-ed-back', body).onclick = () => { editingId = null; render(); };
    $('#ru-cond-type', body).onchange = (e) => {
      const type = e.target.value;
      const defaultParams = { afterTime: { time: '22:00' }, beforeTime: { time: '07:00' }, timeWindow: { start: '21:00', end: '23:00' }, incomplete: { by: '', threshold: 1 }, allDone: {}, streak: { days: 7, mode: 'reach' }, weekday: { days: [1, 2, 3, 4, 5] }, pomodoro: { min: 0, max: 99 }, pointsBelow: { points: 30 }, pointsAbove: { points: 80 } };
      $('#ru-cond-params', body).innerHTML = COND[type].params(defaultParams[type] || {});
      wireDays($('#ru-cond-params', body));
    };
    $('#ru-act-type', body).onchange = (e) => {
      const type = e.target.value;
      const defaultParams = { nudge: { tone: '暴躁', intervalMin: 30, message: '' }, speak: { tone: '损友', message: '' }, praise: { message: '' }, mood: { mood: 'idle' }, log: { text: '' } };
      $('#ru-act-params', body).innerHTML = ACT[type].params(defaultParams[type] || {});
    };
    wireDays($('#ru-cond-params', body));
    $('#ru-ed-save', body).onclick = saveEditor;
  }

  function wireDays(scope) {
    $$('.ru-day', scope).forEach((b) => {
      b.onclick = () => b.classList.toggle('sel');
    });
  }

  function readCondition(scope) {
    const type = $('#ru-cond-type', scope).value;
    const p = {};
    $$('[data-c]', scope).forEach((el) => {
      const k = el.getAttribute('data-c');
      if (k === 'by') p.by = el.value;
      else if (el.type === 'number') p[k] = Number(el.value);
      else if (k === 'days') p.days = $$('.ru-day.sel', scope).map((b) => Number(b.getAttribute('data-day')));
      else if (k === 'mode') p.mode = el.value;
      else p[k] = el.value;
    });
    if (type === 'weekday') p.days = $$('.ru-day.sel', scope).map((b) => Number(b.getAttribute('data-day')));
    return { type: type, params: p };
  }

  function readAction(scope) {
    const type = $('#ru-act-type', scope).value;
    const p = {};
    $$('[data-a]', scope).forEach((el) => {
      const k = el.getAttribute('data-a');
      p[k] = el.type === 'number' ? Number(el.value) : el.value;
    });
    return { type: type, params: p };
  }

  async function saveEditor() {
    const body = $('#ru-body');
    const err = $('#ru-ed-err', body);
    const name = $('#ru-ed-name', body).value.trim();
    if (!name) { err.textContent = '给规则起个名字。'; return; }
    const draft = {
      id: editingId !== '__new__' ? editingId : undefined,
      name: name,
      desc: $('#ru-ed-desc', body).value.trim(),
      condition: readCondition(body),
      action: readAction(body),
      priority: Number($('#ru-ed-prio', body).value) || 50,
      cooldownMin: Number($('#ru-ed-cool', body).value) || 30,
      tags: $('#ru-ed-tags', body).value.split(/[,，]/).map((s) => s.trim()).filter(Boolean),
      enabled: true,
    };
    /* 保存前冲突检测：重叠时段 + 谁优先 */
    const conflicts = await api().rulesConflicts(draft);
    if (conflicts.length) {
      const lines = conflicts.slice(0, 4).map((c) => `· ${c.withRule.name}（${c.overlapLabel}）`).join('\n');
      if (!confirm(`这条规则和已启用的 ${conflicts.length} 条规则在时段上重叠：\n${lines}\n\n同一时间阿刺只能说一句，优先级高的先说。仍要保存？`)) return;
    }
    const r = await api().rulesSave(draft);
    if (!r.ok) { err.textContent = r.reason || '保存失败：条件或动作不完整。'; return; }
    editingId = null;
    await refresh();
  }

  async function importPack() {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,application/json';
    input.onchange = async () => {
      const file = input.files && input.files[0];
      if (!file) return;
      try {
        const raw = await file.text();
        const r = await api().rulesImport(raw);
        alert(r.ok ? `导入了 ${r.added} 条规则（${(r.meta && r.meta.name) || '未命名包'}）。` : ('导入失败：' + r.reason));
        if (r.ok) await refresh();
      } catch (e) { alert('读取文件失败：' + e.message); }
    };
    input.click();
  }

  async function exportPack() {
    const pack = await api().rulesExport({ name: '我的规则包', desc: '从阿刺规则集市导出', author: '刺友' });
    download(JSON.stringify(pack, null, 2), 'planquest-rules.json', 'application/json');
  }

  function download(text, name, type) {
    try {
      const blob = new Blob([text], { type: type || 'application/octet-stream' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    } catch (_) {}
  }

  /* 分享到刺窝：走云规则表（若可用），否则导出文件 */
  async function shareToCommunity() {
    const cloud = root.PQCloudRules;
    if (!cloud || !cloud.available || !cloud.available()) {
      alert('当前环境没有联网规则市场（本地/未配置）。请用「导出我的规则」把 JSON 发给刺友。');
      return;
    }
    const name = prompt('给规则包起个名字（分享到刺窝）：', '我的规则包');
    if (!name) return;
    const pack = await api().rulesExport({ name: name, desc: '', author: '刺友' });
    const r = await cloud.share({ name: name, desc: '', author: '刺友', pack: pack });
    alert(r.ok ? '已匿名分享到刺窝规则市场。' : ('分享失败：' + r.message));
  }

  function bind() {
    $$('[data-ruview]').forEach((btn) => {
      btn.onclick = () => { view = btn.getAttribute('data-ruview'); editingId = null; refresh(); };
    });
    refresh();
  }

  root.PQRulesUI = { html: html, bind: bind, refresh: refresh };
})(typeof window !== 'undefined' ? window : globalThis);

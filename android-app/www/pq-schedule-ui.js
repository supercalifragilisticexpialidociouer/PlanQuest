/* pq-schedule-ui.js —— 智能排表 v5.8 的可视化入口
 *
 * 职责：把「今日未完成的普通计划」喂给 api.planDraft（v5.8 引擎），
 *       把返回的草案 / 缺口 / 三个谈判方案渲染成可点卡片。
 *       只做提议，落地要经过用户点头；需要守护密码时走 askPassword。
 * 纯 UI，依赖宿主提供：state / api / esc / toast / askPassword / confirmDialog / openPlanForm。
 * 五端同源：Web / 桌面 / Tauri / 安卓 / PWA 共用同一份。
 */
(function (root) {
  'use strict';

  function host() {
    return (typeof window !== 'undefined' && window.__pqScheduleHost) ? window.__pqScheduleHost : null;
  }

  /* 相对分钟：以今天 00:00 为原点，把 HH:MM 换成分钟数 */
  function todayOrigin() {
    const d = new Date();
    return Math.floor(new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() / 60000);
  }
  function hhmmToMin(s, origin) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || ''));
    if (!m) return origin + 9 * 60; // 默认 9 点
    return origin + Number(m[1]) * 60 + Number(m[2]);
  }
  function minToHHMM(min) {
    const m = ((Math.round(min) % 1440) + 1440) % 1440;
    return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
  }

  /* 把 state.plans 里今天该做的、未完成的普通计划映射成 scheduler 任务 */
  function collectTasks(state, origin) {
    const d = new Date();
    const wd = d.getDay();
    const plans = (state && state.plans) || [];
    return plans
      .filter((p) => p && !p.contract && p.enabled !== false && (p.days || []).includes(wd))
      .map((p) => {
        const dur = Math.max(5, Math.min(240, Number(p.durationMin) || 30));
        return {
          id: String(p.id),
          title: p.title || '未命名',
          duration: dur,
          estimate_hours: dur / 60,
          deadline: hhmmToMin(p.time, origin) + dur,
          stars: Math.max(1, Math.min(5, Math.round((Number(p.points) || 20) / 20))),
          priority: Number(p.points) || 20,
          progress: p.status === 'done' ? 1 : 0,
          postponeCount: Number(p.postponeCount) || 0,
        };
      });
  }

  function fmtHours(h) {
    if (h == null || !isFinite(h)) return '—';
    return (Math.round(h * 10) / 10) + ' 小时';
  }

  function renderDraft(draft, origin, esc) {
    if (!draft || !draft.length) return '<div class="sd">这一版没排出可执行的时间点。</div>';
    return '<div class="pq-sched-list">' + draft.map((x) => {
      const s = minToHHMM(x.start - origin), e = minToHHMM(x.end - origin);
      return '<div class="pq-sched-row"><span class="pq-sched-time">' + esc(s) + '–' + esc(e) + '</span>'
        + '<span class="pq-sched-title">' + esc(x.title || x.id) + '</span>'
        + '<span class="pq-sched-why" title="' + esc(x.why || '') + '">' + esc(x.why || '按优先级排入') + '</span></div>';
    }).join('') + '</div>';
  }

  function renderOptions(out, esc) {
    const opts = out.options || [];
    if (!opts.length) return '';
    return '<div class="pq-sched-opts">' + opts.map((o) => {
      const label = { A: '砍低优先级', B: '延后截止', C: '加时段' }[o.id] || o.action;
      return '<div class="pq-sched-opt"><div class="pq-sched-opt-h"><b>' + esc(o.id) + ' · ' + esc(label) + '</b>'
        + '<span class="pq-sched-opt-cost">' + esc(o.cost || '') + '</span></div>'
        + '<div class="pq-sched-opt-detail">' + esc(o.detail || '') + '</div>'
        + '<div class="pq-sched-opt-effect">' + esc(o.effect || '') + '</div></div>';
    }).join('') + '</div>';
  }

  /* 打开排期面板 */
  async function open() {
    const H = host();
    if (!H) { try { window.alert('排期面板未就绪'); } catch (_) {} return; }
    const { state, esc, toast, askPassword, confirmDialog } = H;
    /* 桌面端 window.api 只读，planDraft 从 window.PQBridge 回退 */
    const B = (typeof window !== 'undefined' && window.PQBridge) || null;
    const api = Object.assign({}, H.api);
    ['planDraft', 'savePlan', 'deletePlan', 'getState'].forEach((k) => {
      if (typeof api[k] !== 'function' && B && typeof B[k] === 'function') api[k] = B[k].bind(B);
    });

    if (typeof api.planDraft !== 'function') {
      toast('当前端不支持智能排期', '排期引擎未加载。', true);
      return;
    }

    const origin = todayOrigin();
    const tasks = collectTasks(state, origin);
    const mask = document.createElement('div');
    mask.className = 'modal-mask';
    mask.id = 'pq-sched-mask';
    mask.innerHTML = '<div class="modal pq-sched-modal"><div class="pq-sched-head">'
      + '<h3>智能排期 · 今天</h3><button class="pq-sched-x" title="关闭">×</button></div>'
      + '<div class="pq-sched-body"><div class="sd">正在算…</div></div></div>';
    (document.getElementById('modal-root') || document.body).appendChild(mask);
    const body = mask.querySelector('.pq-sched-body');
    mask.querySelector('.pq-sched-x').onclick = () => mask.remove();
    mask.onclick = (e) => { if (e.target === mask) mask.remove(); };

    if (!tasks.length) {
      body.innerHTML = '<div class="empty" style="padding:20px"><p>今天没有可排的普通计划。</p><p class="sd">先去「计划」里加一条，或看看是不是都勾完了。</p></div>';
      return;
    }

    /* 时段：今天 09:00–18:00，并行 1；都来自真实规则，不臆造 */
    let out;
    try {
      out = await api.planDraft(tasks, {
        origin: origin,
        window: { start: origin + 9 * 60, end: origin + 18 * 60 },
        parallelism: 1,
        defaultDeadline: origin + 18 * 60,
      });
    } catch (e) {
      body.innerHTML = '<div class="sd">排期失败：' + esc(String(e && e.message || e)) + '</div>';
      return;
    }
    if (!out || out.ok === false) {
      body.innerHTML = '<div class="sd">' + esc((out && out.reason) || '排期引擎没给出结果') + '</div>';
      return;
    }

    const feasible = out.verdict !== 'infeasible';
    const gap = out.gap;
    const head = feasible
      ? '<div class="pq-sched-verdict ok">排得下 · ' + (out.draft || []).length + ' / ' + tasks.length + ' 项</div>'
      : '<div class="pq-sched-verdict no">排不下 · 需要谈判</div>';
    const gapHtml = gap
      ? '<div class="pq-sched-gap">' + esc(out.insight || '') + '</div>'
      : '';
    const dropHtml = (out.dropped || []).length
      ? '<div class="pq-sched-dropped">没排进去：' + (out.dropped || []).map((x) => esc(x.title || x.id || x.taskId)).join('、') + '</div>'
      : '';

    body.innerHTML = head + gapHtml
      + '<div class="pq-sched-sec">按建议时间排布</div>'
      + renderDraft(out.draft, origin, esc)
      + dropHtml
      + (!feasible ? ('<div class="pq-sched-sec">三个可以谈的方案</div>' + renderOptions(out, esc)) : '')
      + '<div class="pq-sched-actions">'
      + (feasible ? '<button class="btn primary" id="pq-sched-apply">按这个时间重排</button>' : '')
      + '<button class="btn ghost" id="pq-sched-close">先不改</button></div>';

    const closeBtn = body.querySelector('#pq-sched-close');
    if (closeBtn) closeBtn.onclick = () => mask.remove();

    /* 落地：只改时间，逐条 savePlan；守护密码按需验证。砍任务方案由用户明确点选才执行。 */
    const applyBtn = body.querySelector('#pq-sched-apply');
    if (applyBtn) applyBtn.onclick = async () => {
      const yes = await confirmDialog('按建议时间重排？', '会把上面这些计划的提醒时间改成排期建议的时间。改计划要走守护验证（如果设了密码）。');
      if (!yes) return;
      let changed = 0, failed = 0, pw = null;
      for (const x of (out.draft || [])) {
        const plan = (state.plans || []).find((p) => String(p.id) === String(x.id));
        if (!plan) { failed++; continue; }
        const patch = { ...plan, time: minToHHMM(x.start), password: pw };
        let r = await api.savePlan(patch);
        if (r && r.needPassword) {
          const input = await askPassword('重排计划需要验证守护密码');
          if (!input) return toast('已取消重排', '', true);
          pw = input.password != null ? input.password : input;
          r = await api.savePlan({ ...patch, password: pw });
        }
        if (r && r.ok) changed++; else failed++;
      }
      mask.remove();
      try { await H.refresh(); } catch (_) {}
      toast('重排完成', '成功 ' + changed + ' 项' + (failed ? ' · 跳过 ' + failed + ' 项' : ''), failed > 0);
    };
  }

  function injectStyles() {
    if (document.getElementById('pq-sched-style')) return;
    const s = document.createElement('style');
    s.id = 'pq-sched-style';
    s.textContent = ''
      + '.pq-sched-modal{max-width:620px}'
      + '.pq-sched-head{display:flex;align-items:center;justify-content:space-between;margin-bottom:10px}'
      + '.pq-sched-head h3{margin:0;font-size:17px}'
      + '.pq-sched-x{cursor:pointer;border:0;background:none;color:var(--text-3);font-size:20px;line-height:1}'
      + '.pq-sched-verdict{padding:9px 12px;border-radius:10px;font-size:13px;margin-bottom:10px}'
      + '.pq-sched-verdict.ok{background:rgba(45,212,191,.12);color:#0d9488;border:1px solid rgba(45,212,191,.4)}'
      + '.pq-sched-verdict.no{background:rgba(232,131,58,.12);color:#b45309;border:1px solid rgba(232,131,58,.4)}'
      + '.pq-sched-gap{font-size:12.5px;color:var(--text-2);background:rgba(127,127,127,.08);padding:9px 11px;border-radius:9px;margin-bottom:10px}'
      + '.pq-sched-sec{font-size:12px;font-weight:600;color:var(--text-3);margin:12px 0 6px;letter-spacing:.3px}'
      + '.pq-sched-list{display:flex;flex-direction:column;gap:5px}'
      + '.pq-sched-row{display:flex;gap:9px;align-items:center;font-size:13px;padding:6px 8px;border-radius:8px;background:rgba(127,127,127,.06)}'
      + '.pq-sched-time{flex:0 0 auto;font-variant-numeric:tabular-nums;color:#0d9488;font-weight:600}'
      + '.pq-sched-title{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}'
      + '.pq-sched-why{flex:0 1 38%;font-size:11.5px;color:var(--text-3);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}'
      + '.pq-sched-dropped{font-size:12px;color:#b45309;margin-top:8px}'
      + '.pq-sched-opts{display:flex;flex-direction:column;gap:8px}'
      + '.pq-sched-opt{border:1px solid var(--line,#e5e8f2);border-radius:10px;padding:9px 11px}'
      + '.pq-sched-opt-h{display:flex;justify-content:space-between;gap:8px;font-size:13px}'
      + '.pq-sched-opt-cost{font-size:11.5px;color:#b45309}'
      + '.pq-sched-opt-detail{font-size:12px;color:var(--text-2);margin-top:3px}'
      + '.pq-sched-opt-effect{font-size:11.5px;color:var(--text-3);margin-top:2px}'
      + '.pq-sched-actions{display:flex;gap:8px;justify-content:flex-end;margin-top:14px}';
    document.head.appendChild(s);
  }

  function install(hostObj) {
    window.__pqScheduleHost = hostObj;
    injectStyles();
    return { open: open, collectTasks: collectTasks };
  }

  root.PQScheduleUI = { install: install, open: open };
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));

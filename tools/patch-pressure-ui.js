/* 幂等补丁：压力表 UI（四端 app.js）
 *  位置二：任务编辑弹窗内显示「这个任务的压力」（任务级，非常驻）
 *  位置三：每分钟一次预警灯（backend 按天去重，命中才弹，走 PQAlly 卡片）
 *  就地关闭：压力条旁「不想看这个」→ api.pressureSetEnabled(false)
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const FILES = ['web/app.js', 'tauri-app/frontend/app.js', 'src/renderer/app.js', 'android-app/www/app.js'];

/* --- 1) 表单标题下插入压力条容器（仅编辑已有任务时显示） --- */
const A1 = "      <h2>${contract ? `新建契约任务${contractProj ? ` · ${esc(contractProj.title)}` : ''}` : plan ? '编辑计划' : '新建计划'}</h2>${contract ? '<div class=\"form-hint\" style=\"margin-bottom:6px;color:var(--amber)\">契约任务：创建不扣里程，设置和普通计划一样；出现在「今日」带金边。一旦创建就不可修改、不可停用，到期前也不可删除——想清楚再点保存。</div>' : ''}";
const B1 = A1 + "\n      ${plan && !contract ? '<div id=\"plan-pressure\" class=\"plan-pressure\" aria-live=\"polite\"></div>' : ''}";

/* --- 2) 挂载后异步渲染压力条 --- */
const A2 = "  $('#modal-root').appendChild(mask);\n  const fp = mask.querySelector('#f-pastelink');";
const B2 = `  $('#modal-root').appendChild(mask);
  /* v5.7 压力表（位置二）：任务级、非常驻、可就地关。加载失败静默。 */
  if (plan && !contract) {
    (async () => {
      try {
        if (typeof api.pressureTask !== 'function') return;
        const sig = await api.pressureTask(plan);
        const box = mask.querySelector('#plan-pressure');
        if (!box) return;
        if (sig && sig.off) { box.style.display = 'none'; return; }
        if (!sig || !sig.show) { box.style.display = 'none'; return; }
        renderPressureGauge(box, sig, plan);
        bindPressureGauge(box, sig, plan, mask);
      } catch (e) {}
    })();
  }
  const fp = mask.querySelector('#f-pastelink');`;

/* --- 3) 每分钟定时器里加一次位置三预警 --- */
const A3 = "  setInterval(() => {\n    if (currentView === 'today' && !document.hidden) api.getState().then((s) => ((state = s), renderToday(), updateSideCard()));\n  }, 60000);";
const B3 = `  setInterval(() => {
    if (currentView === 'today' && !document.hidden) api.getState().then((s) => ((state = s), renderToday(), updateSideCard()));
  }, 60000);
  /* v5.7 压力表（位置三）：只在特定时刻弹一次预警灯，按天去重，可就地关 */
  setInterval(() => {
    if (document.hidden || currentView !== 'today') return;
    if (typeof api.pressureMaybePrompt !== 'function') return;
    api.pressureMaybePrompt().then((r) => {
      if (!r || !r.show || !r.signal) return;
      const sig = r.signal;
      if (window.PQAlly && typeof window.PQAlly.card === 'function') {
        window.PQAlly.card('warn', {
          title: sig.number,
          body: sig.human,
          mood: sig.level === 'critical' ? 'worried' : 'nagging',
        });
      } else if (typeof toast === 'function') {
        toast(sig.number, sig.human, false);
      }
      /* 记录已亮过，避免重复弹（后端按天去重也会兜底） */
      if (state && state.adaptive) state.adaptive.lastPromptDay = r.day;
    }).catch(() => {});
  }, 90 * 1000);`;

/* --- 4) 追加渲染/绑定函数（放在 patch 目标文件末尾的合适位置：renderSettings 之前） --- */
const HELPERS = `
/* ===== v5.7 压力表 UI 辅助（位置二：任务级，非常驻，可就地关） ===== */
function renderPressureGauge(box, sig, plan) {
  const tone = sig.level === 'critical' ? 'crit' : sig.level === 'strained' ? 'high' : 'mid';
  const acts = (sig.actions || []).map((a) =>
    '<button type="button" class="pg-act" data-pgact="' + a.id + '">' + esc(a.label) + '</button>').join('');
  box.className = 'plan-pressure pg-' + tone;
  box.innerHTML =
    '<div class="pg-head"><span class="pg-dot"></span><span class="pg-label">这个任务的压力</span>' +
    '<button type="button" class="pg-off" title="关掉后不再显示这类压力提示">不想看这个</button></div>' +
    '<div class="pg-body"><div class="pg-num">' + esc(sig.number) + '</div>' +
    '<div class="pg-human">' + esc(sig.human) + '</div>' +
    (acts ? '<div class="pg-acts">' + acts + '</div>' : '') + '</div>';
}
function bindPressureGauge(box, sig, plan, mask) {
  const off = box.querySelector('.pg-off');
  if (off) off.onclick = async () => {
    try { if (typeof api.pressureSetEnabled === 'function') await api.pressureSetEnabled(false); } catch (e) {}
    box.style.display = 'none';
    if (typeof toast === 'function') toast('关掉了', '这类压力提示以后都不再出现；想恢复去设置页。', false);
  };
  box.querySelectorAll('[data-pgact]').forEach((b) => {
    b.onclick = () => {
      const id = b.getAttribute('data-pgact');
      const help = (window.PQPressure && window.PQPressure.ACTION_HELP && window.PQPressure.ACTION_HELP[id]) || '';
      if (id === 'now' && typeof toast === 'function') {
        toast('就十分钟', help || '现在做十分钟，做不下去再停。', false);
      } else if (typeof toast === 'function') {
        toast('这么办', help || '按你的节奏来，别硬扛。', false);
      }
      /* 动作只给人话指引，不偷偷改任务数据——用户保有决定权 */
    };
  });
}

`;

function patch(file) {
  const p = path.join(ROOT, file);
  if (!fs.existsSync(p)) { console.log('MISS'.padEnd(12), file); return; }
  let s = fs.readFileSync(p, 'utf8');
  let n = 0;
  if (!s.includes('id=\\"plan-pressure\\"') && !s.includes("id=\"plan-pressure\"") && s.includes(A1)) { s = s.replace(A1, B1); n++; }
  if (!s.includes('v5.7 压力表（位置二）') && s.includes(A2)) { s = s.replace(A2, B2); n++; }
  if (!s.includes('v5.7 压力表（位置三）') && s.includes(A3)) { s = s.replace(A3, B3); n++; }
  if (!s.includes('function renderPressureGauge') && s.includes('function renderSettings()')) {
    s = s.replace('function renderSettings()', HELPERS + '\nfunction renderSettings()'); n++;
  }
  fs.writeFileSync(p, s, 'utf8');
  console.log(('OK+' + n).padEnd(12), file);
}

FILES.forEach(patch);

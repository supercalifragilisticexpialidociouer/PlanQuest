/* 幂等补丁：压力表样式 + 设置页恢复开关（四端） */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const DIRS = ['web', 'tauri-app/frontend', 'src/renderer', 'android-app/www'];

const CSS = `
/* ===== v5.7 压力表（任务级、非常驻、可就地关） ===== */
.plan-pressure{margin:2px 0 12px;border:1px solid var(--line,rgba(255,255,255,.12));border-left:3px solid var(--amber,#d89a3a);border-radius:10px;background:rgba(216,154,58,.05);padding:10px 12px;font-size:12.5px}
.plan-pressure.pg-high{border-left-color:#e0674c;background:rgba(224,103,76,.06)}
.plan-pressure.pg-crit{border-left-color:#c0443a;background:rgba(192,68,58,.07)}
.pg-head{display:flex;align-items:center;gap:7px;margin-bottom:6px}
.pg-dot{width:7px;height:7px;border-radius:50%;background:var(--amber,#d89a3a);flex:none}
.pg-high .pg-dot{background:#e0674c}.pg-crit .pg-dot{background:#c0443a}
.pg-label{font-weight:600;color:var(--text);font-size:12px}
.pg-off{margin-left:auto;background:none;border:none;color:var(--text-3);font-size:11px;cursor:pointer;font-family:inherit;padding:2px 4px;text-decoration:underline;text-underline-offset:2px}
.pg-off:hover{color:var(--text)}
.pg-body .pg-num{font-weight:700;color:var(--text);font-size:13px;margin-bottom:3px}
.pg-body .pg-human{color:var(--text-2,#b9b9b9);line-height:1.6;overflow-wrap:anywhere}
.pg-acts{display:flex;flex-wrap:wrap;gap:7px;margin-top:8px}
.pg-act{background:rgba(255,255,255,.04);border:1px solid var(--line,rgba(255,255,255,.12));border-radius:7px;padding:5px 10px;color:var(--text);font-size:11.5px;cursor:pointer;font-family:inherit}
.pg-act:hover{border-color:var(--accent-2,#7c6cff);background:rgba(124,108,255,.08)}
`;

/* 设置页：外观块主题行后加压力提示恢复开关（用自适应设置，不进 settings 白名单） */
const A_SET = `        <select class="select" data-setval="theme">
          <option value="dark" \${s.theme === 'dark' ? 'selected' : ''}>深色</option>
          <option value="light" \${s.theme === 'light' ? 'selected' : ''}>浅色</option>
        </select>
      </div>
    </div>\${renderShopPanel()}`;
const B_SET = `        <select class="select" data-setval="theme">
          <option value="dark" \${s.theme === 'dark' ? 'selected' : ''}>深色</option>
          <option value="light" \${s.theme === 'light' ? 'selected' : ''}>浅色</option>
        </select>
      </div>
      <div class="set-row">
        <div class="set-info">
          <div class="st">压力提示</div>
          <div class="sd">任务里的压力提示只在工作量明显异常时出现，不会常驻、不显示百分比、也不会评价你这个人。关掉后 everywhere 都不再出现；想恢复在这里打开。</div>
        </div>
        <div class="switch \${(state.adaptive && state.adaptive.pressureEnabled !== false) ? 'on' : ''}" data-pg-set="pressure"></div>
      </div>
    </div>\${renderShopPanel()}`;

/* 绑定：在通用 data-set 绑定块之后插入 data-pg-set 绑定 */
const A_BIND = "  $$('[data-set]').forEach((el) => {";
const B_BIND = `  $$('[data-pg-set]').forEach((el) => {
    el.onclick = async () => {
      const on = !el.classList.contains('on');
      try { if (typeof api.pressureSetEnabled === 'function') await api.pressureSetEnabled(on); } catch (e) {}
      el.classList.toggle('on', on);
      if (typeof toast === 'function') toast(on ? '压力提示已开' : '压力提示已关', on ? '只在异常时提醒，不会打扰。' : '以后不再出现这类提示。', false);
    };
  });
  $$('[data-set]').forEach((el) => {`;

for (const d of DIRS) {
  // CSS
  const cp = path.join(ROOT, d, 'styles.css');
  if (fs.existsSync(cp)) {
    let c = fs.readFileSync(cp, 'utf8');
    if (!c.includes('.plan-pressure{')) { c += '\n' + CSS; fs.writeFileSync(cp, c, 'utf8'); }
  }
  // app.js
  const ap = path.join(ROOT, d, 'app.js');
  let s = fs.readFileSync(ap, 'utf8');
  let n = 0;
  if (!s.includes('data-pg-set="pressure"') && s.includes(A_SET)) { s = s.replace(A_SET, B_SET); n++; }
  if (!s.includes("data-pg-set]')") && s.includes(A_BIND)) { s = s.replace(A_BIND, B_BIND); n++; }
  fs.writeFileSync(ap, s, 'utf8');
  console.log(('OK+' + n).padEnd(10), d);
}

/* 幂等补丁：需求3 军团自动匹配（KNN）
 *  A) 未加入面板：「用军团码加入」旁加「自动匹配」按钮 + 结果容器；
 *  B) bindLegionIntro：绑定自动匹配 → 展示推荐 → 「按推荐加入」直接本地建团并套用规则包。
 * 四端 app.js 同源。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const TARGETS = ['web/app.js', 'tauri-app/frontend/app.js', 'src/renderer/app.js', 'android-app/www/app.js'];

function patchApp(file) {
  let s = fs.readFileSync(file, 'utf8');
  const before = s;
  let n = 0;

  // A) 未加入面板加自动匹配按钮 + 容器
  const aOld = `          <button class="btn" id="lg-create-lan" \${disabled}>创建军团</button>
          <button class="btn ghost" id="lg-join-lan" \${disabled}>用军团码加入</button>
        </div>`;
  const aNew = `          <button class="btn" id="lg-create-lan" \${disabled}>创建军团</button>
          <button class="btn ghost" id="lg-join-lan" \${disabled}>用军团码加入</button>
          <button class="btn ghost" id="lg-auto-match" \${disabled}>自动匹配军团</button>
        </div>
        <div id="lg-match-result"></div>`;
  if (s.includes(aOld)) { s = s.replace(aOld, aNew); n++; }

  // B) 新增绑定 + 渲染函数（插在 bindLegionIntro 之前）
  const anchor = `function bindLegionIntro() {`;
  const fn = `/* 军团自动匹配：用 v5.3 KNN（PQAdaptive.matchLegion）按习惯向量推荐军团。
   数据全在本地：从 profile / 统计构造向量，画像库是内置常量，不联网不上传。 */
function legionMatchStats() {
  const p = (state && state.profile) || {};
  const now = Date.now();
  let activeHour = Number(p.activeHour);
  if (!isFinite(activeHour) || activeHour < 0 || activeHour > 23) activeHour = 21;
  return {
    streak: p.streak || 0,
    totalDone: p.totalDone || 0,
    perfectDays: p.perfectDays || 0,
    pomodoros: p.pomodoros || 0,
    todayDue: (state && state.todayPlans || []).length,
    todayDone: (state && state.todayPlans || []).filter((x) => x.status === 'done').length,
    postponeRate: Number(p.postponeRate) || 0,
    lastActiveAt: p.lastActiveAt || p.lastCheckinAt || now - 3600e3,
    activeHour,
  };
}
function renderLegionMatchResult(r) {
  const box = $('#lg-match-result');
  if (!box) return;
  if (!r || r.status === 'unavailable' || !r.legion) {
    box.innerHTML = '<div class="lg-match-none">' + esc((r && r.reason) || '数据还不够，先用军团码加入吧。') + '</div>';
    return;
  }
  const tag = r.status === 'confirmed' ? '很匹配' : r.status === 'observing' ? '有点像' : '仅供参考';
  box.innerHTML = '<div class="lg-match-card">' +
    '<div class="lg-match-h">KNN 推荐 · ' + esc(tag) + '（把握 ' + Math.round((r.confidence || 0) * 100) + '%）</div>' +
    '<div class="lg-match-name">' + esc(r.legion.name) + '</div>' +
    '<div class="lg-match-desc">' + esc(r.legion.desc) + '</div>' +
    '<div class="lg-actions"><button class="btn small" id="lg-match-join">按推荐加入</button>' +
    '<button class="btn small ghost" id="lg-match-other">看看其他军团</button></div>' +
    '<div class="lg-note">按你的习惯向量在内置军团画像库里匹配出来的，数据不上传；加入后自动套用「' + esc(r.legion.rulePack ? (window.PQLegionRules && PQLegionRules.getPack(r.legion.rulePack) || {}).name || r.legion.rulePack : '默认') + '」集体规则。</div>' +
    '</div>';
  const join = box.querySelector('#lg-match-join');
  if (join) join.onclick = async () => {
    const alias = (state && state.profile && state.profile.name) || '';
    const res = await PQLegion.create({ net: 'lan', alias: alias, autoPack: r.rulePack });
    if (res && res.ok) {
      if (res.rulePack && PQLegion.setRulePack) {
        try { PQLegion.setRulePack({ packId: res.rulePack, customRules: [] }); } catch (_) {}
      }
      toast('已按推荐建团', r.legion.name + ' · 军团码见同步面板');
      render(false);
    } else {
      toast('没建成', (res && res.message) || '', true);
    }
  };
  const other = box.querySelector('#lg-match-other');
  if (other) other.onclick = () => {
    const M = window.PQLegionMatch;
    if (!M) return;
    box.innerHTML = '<div class="lg-match-list">' + M.profiles().map((p) =>
      '<div class="lg-rule-line"><b>' + esc(p.name) + '</b><span>' + esc(p.desc) + '</span></div>').join('') + '</div>';
  };
}
function bindLegionIntro() {`;
  if (!s.includes('function renderLegionMatchResult(') && s.includes(anchor)) {
    s = s.replace(anchor, fn); n++;
  }

  // C) 绑定自动匹配按钮（bindLegionIntro 用 on(id, fn) 封装）
  const cAnchor = `  on('lg-create-lan', () => {`;
  const cNew = `  on('lg-auto-match', () => {
    const M = window.PQLegionMatch;
    if (!M) return toast('匹配模块没加载', '', true);
    const r = M.autoMatch(legionMatchStats());
    renderLegionMatchResult(r);
  });

  on('lg-create-lan', () => {`;
  if (s.includes(cAnchor) && !s.includes("on('lg-auto-match'")) { s = s.replace(cAnchor, cNew); n++; }

  if (s !== before) fs.writeFileSync(file, s, 'utf8');
  return n;
}

let total = 0;
for (const rel of TARGETS) {
  const f = path.join(ROOT, rel);
  if (!fs.existsSync(f)) { console.log('SKIP ' + rel); continue; }
  const n = patchApp(f);
  total += n;
  console.log((n ? 'PATCHED ' + n : 'NOCHANGE') + '  ' + rel);
}
console.log('total edits:', total);

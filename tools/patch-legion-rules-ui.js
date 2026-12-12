/* 幂等补丁：需求2 军团集体规则
 *  A) 已加入面板：在「团内治理」后插入「集体规则」区块（选包 + 预览 + 团长保存）；
 *  B) bindLegionPanel：绑定集体规则选择与保存。
 * 四端 app.js 同源。可重复运行。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const TARGETS = ['web/app.js', 'tauri-app/frontend/app.js', 'src/renderer/app.js', 'android-app/www/app.js'];

function packPanelHTML() {
  return `    ${'${lgRulesPanelHTML()}'}
`;
}

function patchApp(file) {
  let s = fs.readFileSync(file, 'utf8');
  const before = s;
  let n = 0;

  // A) 在团内治理面板后插入集体规则区块
  const aOld = `    <div class="panel" id="lg-gov">
      <h3>团内治理</h3>
      <div class="sd">正在读成员目录…</div>
    </div>${'${lgChatHTML()}'}`;
  const aNew = `    <div class="panel" id="lg-gov">
      <h3>团内治理</h3>
      <div class="sd">正在读成员目录…</div>
    </div>${'${lgRulesPanelHTML()}'}${'${lgChatHTML()}'}`;
  if (s.includes(aOld)) { s = s.replace(aOld, aNew); n++; }

  // B) 在 bindLegionPanel 开头插入集体规则绑定调用
  const bOld = `function bindLegionPanel(L) {
  refreshGov();
  const sel = $('#lg-interval');`;
  const bNew = `function bindLegionPanel(L) {
  refreshGov();
  bindLegionRules(L);
  const sel = $('#lg-interval');`;
  if (s.includes(bOld) && !s.includes('  bindLegionRules(L);')) { s = s.replace(bOld, bNew); n++; }

  // C) 新增 lgRulesPanelHTML + bindLegionRules（插在 bindLegionPanel 之前）
  const anchor = `function bindLegionPanel(L) {`;
  const fn = `/* 军团集体规则：像规则集市一样选包，团长选一个包全团共用。
   规则本体走 PQLegionRules（标准 PQRules 规则），不执行用户代码。 */
function lgRulesPanelHTML() {
  const LR = window.PQLegionRules;
  if (!LR) return '';
  const L = window.PQLegion ? PQLegion.info() : {};
  const packs = LR.list();
  const cur = L.rulePack || '';
  const opts = ['<option value="">不启用（各管各的）</option>'].concat(
    packs.map((p) => '<option value="' + esc(p.id) + '"' + (p.id === cur ? ' selected' : '') + '>' + esc(p.name) + '</option>')
  ).join('');
  const isHost = L.role === 'host';
  const preview = cur ? LR.preview(cur) : [];
  const previewHTML = preview.length
    ? '<div class="lg-rules-preview">' + preview.map((r) => '<div class="lg-rule-line"><b>' + esc(r.name) + '</b><span>' + esc(r.message) + '</span></div>').join('') + '</div>'
    : '';
  const pack = cur ? LR.getPack(cur) : null;
  return '<div class="panel lg-rules-panel">' +
    '<h3>军团集体规则 <span class="sd">· 规则集市式，选一个包全团共用</span></h3>' +
    '<div class="set-row"><div class="set-info"><div class="st">规则包</div>' +
    '<div class="sd">' + (pack ? esc(pack.desc) : '像规则集市那样挑一套；启用后阿刺按同一套规则盯全团。') + '</div></div>' +
    (isHost
      ? '<select class="select" id="lg-rule-pack">' + opts + '</select>'
      : '<span class="lg-chip">' + (pack ? esc(pack.name) : '团长尚未设置') + '</span>') +
    '</div>' +
    previewHTML +
    (isHost ? '<div class="lg-actions"><button class="btn small" id="lg-rule-save">保存集体规则</button></div>' : '') +
    '<div class="lg-note">集体规则只调阿刺说什么、什么时候催，不碰名单 / 守护等级 / 强制模式。成员随军团同步收到规则包；个人关掉规则集市则都不打扰。</div>' +
    '</div>';
}
function bindLegionRules(L) {
  const sel = $('#lg-rule-pack');
  if (!sel) return; // 非团长或未加载模块
  const previewBox = $('.lg-rules-preview');
  const refreshPreview = () => {
    const LR = window.PQLegionRules;
    if (!LR || !previewBox) return;
    const pv = sel.value ? LR.preview(sel.value) : [];
    previewBox.innerHTML = pv.map((r) => '<div class="lg-rule-line"><b>' + esc(r.name) + '</b><span>' + esc(r.message) + '</span></div>').join('');
  };
  sel.onchange = refreshPreview;
  const save = $('#lg-rule-save');
  if (save) save.onclick = async () => {
    const r = PQLegion.setRulePack({ packId: sel.value, customRules: [] });
    if (!r.ok) return toast('没存成', r.message || '', true);
    const pack = window.PQLegionRules && sel.value ? PQLegionRules.getPack(sel.value) : null;
    toast('集体规则已保存', pack ? pack.name + ' · 全团共用' : '已关闭');
    render(false);
  };
}

function bindLegionPanel(L) {`;
  if (!s.includes('function lgRulesPanelHTML()') && s.includes(anchor)) {
    s = s.replace(anchor, fn); n++;
  }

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

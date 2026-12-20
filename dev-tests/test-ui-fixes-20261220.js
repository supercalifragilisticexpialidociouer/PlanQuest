/* 2026-12-20 UI 修复回归测试
 * 覆盖：阿刺全屏/重答、快照模型名、网页端 aci PK、外派 .pqc、设置页分组
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert');
const ROOT = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

let pass = 0, fail = 0;
function t(name, fn) {
  try { fn(); pass++; console.log('  PASS', name); }
  catch (e) { fail++; console.log('  FAIL', name, '-', e.message); }
}

console.log('== 阿刺面板（buddy.js）==');
const buddy = read('web/buddy.js');
t('全屏按钮 #pqb-full 存在', () => assert.ok(buddy.includes('id="pqb-full"')));
t('全屏 CSS 类 .full 存在', () => assert.ok(buddy.includes('#pqb-panel.full')));
t('全屏切换逻辑存在', () => assert.ok(buddy.includes("classList.toggle('full')")));
t('失望模式走模型（canAskModel + alaLLMAsk）', () => {
  const i = buddy.indexOf('if (canAskModel()) {', buddy.indexOf('aciDisappointed'));
  assert.ok(i > 0, '失望分支未走模型');
  assert.ok(buddy.slice(i, i + 400).includes('alaLLMAsk'), '未调用模型');
});
t('所有 bud 回复带 q（lastUserText 兜底）', () => {
  assert.ok(buddy.includes('var lastUserText'));
  assert.ok(buddy.includes("who === 'me') lastUserText = body"));
  assert.ok(buddy.includes(': (lastUserText || null)'));
});
t('重答仍在工具条', () => assert.ok(buddy.includes("btn('重答'")));

console.log('== 快照页模型名（pq-social.js）==');
const social = read('web/pq-social.js');
t('模型名输入框 #mdl 存在', () => assert.ok(social.includes('id="mdl"')));
t('pq_snap_model 读写齐全', () => assert.equal((social.match(/pq_snap_model/g) || []).length >= 3, true));
t('send 不再硬编码单一模型名', () => assert.ok(social.includes('model:model||"deepseek-chat"')));
t('接口错误暴露而非静默回退', () => assert.ok(social.includes('接口没回正经内容') && social.includes('接口调用失败')));
t('自动补 /v1/chat/completions', () => assert.ok(social.includes('/v1/chat/completions')));

console.log('== 网页端 aci（api-bridge.js + pq-aci-core.js）==');
const bridge = read('web/api-bridge.js');
const core = read('web/core/pq-aci-core.js');
t('aci-core UMD 挂 window.PQAciCore', () => assert.ok(core.includes('window.PQAciCore =')));
t('aci-core 不再裸 require aci-skin/perk', () => {
  assert.ok(!core.includes("const skinCore = require('./aci-skin');"));
  assert.ok(core.includes('window.PQSkin'));
});
t('api-bridge aciState 本地实现', () => assert.ok(bridge.includes('aciState: async () =>')));
t('aciAction 支持 createChallenge', () => assert.ok(bridge.includes("case 'createChallenge':")));
t('aciAction 支持自习房/军团（venue 由 payload 透传）', () => {
  assert.ok(bridge.includes('Object.assign({'));
  assert.ok(core.includes("venue = ['local', 'room', 'legion']"));
});
t('PK 链接应战已接网页端', () => assert.ok(bridge.includes("case 'acceptPkInvite':")));
t('index.html 引入 pq-aci-core', () => assert.ok(read('web/index.html').includes('core/pq-aci-core.js')));

console.log('== 外派 .pqc（pq-social.js + app.js）==');
const app = read('web/app.js');
t('dispatchPet 导出函数存在', () => assert.ok(social.includes('async function dispatchPet')));
t('dispatchPet 写入 header.dispatch', () => assert.ok(social.includes('header.dispatch = {')));
t('dispatchPet 已导出到 API', () => assert.ok(social.includes('dispatchPet: dispatchPet')));
t('导入识别 header.dispatch', () => assert.ok(app.includes('r.header && r.header.dispatch')));
t('外派走 receiveVisitor 而非覆盖本命', () => assert.ok(app.includes("companionOp('receiveVisitor'")));
t('外派按钮 UI 存在', () => assert.ok(app.includes('id="aci-export-dispatch"')));

console.log('== 设置页分组（app.js）==');
t('applySettingsNav 函数存在', () => assert.ok(app.includes('function applySettingsNav()')));
t('renderSettings 调用 applySettingsNav', () => {
  const i = app.indexOf('applySettingsNav();');
  assert.ok(i > 0);
});
t('左侧导航与折叠样式存在', () => {
  const css = read('web/styles.css');
  assert.ok(css.includes('#settings-nav') && css.includes('.sp-panel.collapsed'));
});

console.log('\n结果: ' + pass + ' 通过, ' + fail + ' 失败');
process.exit(fail ? 1 : 0);

'use strict';
/* 弹窗文案单测：开机后提醒不能显示固定提醒时间 */
const assert = require('node:assert');
const { reminderMeta } = require('../src/renderer/reminder.js');

let pass = 0, fail = 0;
function t(name, fn) {
  try { fn(); console.log('  PASS ' + name); pass++; }
  catch (e) { console.log('  FAIL ' + name + ' :: ' + (e && e.message)); fail++; }
}

console.log('== 提醒弹窗文案 ==');

t('boot 标记：不显示计划里的时间', () => {
  const m = reminderMeta({ boot: true, plan: { id: 'p1', when: 'boot', time: '09:00', points: 20 } });
  assert.equal(m.chips[0], '🚀 开机后提醒');
  assert.ok(!m.chips.join(' ').includes('09:00'));
  assert.match(m.cap, /开机后提醒/);
});

t('仅计划 when=boot：同样不显示时间', () => {
  const m = reminderMeta({ plan: { id: 'p1', when: 'boot', time: '23:30', points: 20 } });
  assert.ok(!m.chips.join(' ').includes('23:30'));
  assert.equal(m.chips[0], '🚀 开机后提醒');
});

t('普通定时计划仍显示时间', () => {
  const m = reminderMeta({ plan: { id: 'p2', when: 'time', time: '18:45', points: 20 } });
  assert.match(m.chips[0], /18:45/);
  assert.match(m.cap, /到点提醒/);
});

t('测试提醒也继承开机语义，且不显示时间', () => {
  const m = reminderMeta({ test: true, boot: true, plan: { id: 'p3', when: 'boot', time: '07:10' } });
  assert.ok(!m.chips.join(' ').includes('07:10'));
  assert.ok(m.chips.includes('试一试弹窗效果'));
  assert.match(m.cap, /测试提醒/);
});

console.log('\n结果：' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);

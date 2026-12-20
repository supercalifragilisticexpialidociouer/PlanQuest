'use strict';
/* 护眼模式回归：节奏换算、重启后排程、以及「页面/视频别再从打包里漏掉」。
 * 运行：node dev-tests/test-eyecare.js */
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const E = require('../src/pq-eyecare');

let pass = 0;
let fail = 0;
function t(name, fn) {
  try {
    fn();
    pass++;
    console.log('  ✓ ' + name);
  } catch (e) {
    fail++;
    console.log('  ✗ ' + name + ' → ' + (e && e.message));
  }
}

console.log('护眼模式');

t('节奏只认 30/45/60，其它值回落 45', () => {
  assert.strictEqual(E.normPlan(30), 30);
  assert.strictEqual(E.normPlan('60'), 60);
  assert.strictEqual(E.normPlan(31), 45);
  assert.strictEqual(E.normPlan(undefined), 45);
  assert.strictEqual(E.normPlan(0), 45);
});

t('休息时长 10/15/20 分钟', () => {
  assert.strictEqual(E.restMin(30), 10);
  assert.strictEqual(E.restMin(45), 15);
  assert.strictEqual(E.restMin(60), 20);
  assert.strictEqual(E.restMs(60), 20 * 60000);
});

t('工作间隔按分钟换算，允许测试用环境覆盖', () => {
  assert.strictEqual(E.intervalMs(30), 30 * 60000);
  assert.strictEqual(E.intervalMs(45, 6000), 6000);
  assert.strictEqual(E.restMs(45, 3000), 3000);
});

t('首次排程 = 现在 + 一整轮', () => {
  const now = 1_700_000_000_000;
  const r = E.nextDue(0, now, 45 * 60000);
  assert.strictEqual(r.dueAt, now + 45 * 60000);
  assert.strictEqual(r.overdue, false);
});

t('重启后沿用落盘时间点，不白等一整轮', () => {
  const now = 1_700_000_000_000;
  const prev = now + 12 * 60000;
  const r = E.nextDue(prev, now, 45 * 60000);
  assert.strictEqual(r.dueAt, prev);
  assert.strictEqual(r.overdue, false);
});

t('错过时间点 → 90 秒宽限，标记 overdue', () => {
  const now = 1_700_000_000_000;
  const prev = now - 3 * 3600 * 1000;
  const r = E.nextDue(prev, now, 45 * 60000);
  assert.strictEqual(r.dueAt, now + E.OVERDUE_GRACE_MS);
  assert.strictEqual(r.overdue, true);
});

t('时钟回拨/人为改大也最多等一整轮', () => {
  const now = 1_700_000_000_000;
  const r = E.nextDue(now + 90 * 24 * 3600 * 1000, now, 45 * 60000);
  assert.strictEqual(r.dueAt, now + 45 * 60000);
  assert.strictEqual(r.overdue, false);
});

t('护眼页面与视频都在源码里（防止再从打包漏掉）', () => {
  const root = path.join(__dirname, '..', 'src', 'renderer');
  for (const f of ['eyecare.html', 'eyecare.js']) {
    assert.ok(fs.existsSync(path.join(root, f)), '缺 ' + f);
  }
  const html = fs.readFileSync(path.join(root, 'eyecare.html'), 'utf8');
  assert.ok(/assets\/eyecare\.mp4/.test(html), 'eyecare.html 没引用视频');
  assert.ok(fs.existsSync(path.join(root, 'assets', 'eyecare.mp4')), '缺 assets/eyecare.mp4');
});

t('主进程在启动时会接回护眼定时器，并有预览入口', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.js'), 'utf8');
  assert.ok(/startEyeCareTimer\(\);/.test(main), '启动处没有 startEyeCareTimer()');
  assert.ok(/eyecare:test/.test(main), '缺 eyecare:test 预览入口');
  assert.ok(/eyeCareNextAt/.test(main), '缺落盘的下一次时间点');
});

console.log('\n结果：' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);

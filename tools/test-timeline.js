/* 时间线回归：同一任务跨天连成一条、滚轮偏移后的命中仍正确。 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');
const src = fs.readFileSync(path.resolve(__dirname, '../web/pq-timeline.js'), 'utf8');
const sandbox = { module: { exports: {} } };
sandbox.exports = sandbox.module.exports;
vm.createContext(sandbox);
new vm.Script(src, { filename: 'pq-timeline.js' }).runInContext(sandbox);
const TL = sandbox.module.exports;

const days = [];
for (let i = 0; i < 7; i++) {
  const key = '2026-12-' + String(13 + i).padStart(2, '0');
  days.push({ key, dom: 13 + i, dow: new Date(key + 'T00:00:00').getDay(), isToday: false });
}
const keys = days.map(d => d.key);

// 每日循环计划（按 weeks 投影）算一整个任务：连续 7 天只画 1 块
let blocks = TL.buildBlocks(days, [{ id: 'p1', title: '背单词', kind: 'daily', time: '08:00', days: [0, 1, 2, 3, 4, 5, 6] }]);
assert.strictEqual(blocks.length, 1, '循环计划应合并为 1 块');
assert.strictEqual(blocks[0].spanDays, 7, '应连续覆盖 7 天');
assert.strictEqual(JSON.stringify(blocks[0].dayKeys), JSON.stringify(keys));

// 当日视图里逐日展开的每日任务，同一个 id 也要连成一块
const perDay = keys.map(k => ({ id: 'p2', title: '跑步', kind: 'daily', date: k, pqDate: k, time: '18:00', status: 'todo' }));
blocks = TL.buildBlocks(days, perDay);
assert.strictEqual(blocks.length, 1, '逐日投影的同一每日任务应合并');
assert.strictEqual(blocks[0].spanDays, 7);

// 阶段任务跨 4 天：一块连条
blocks = TL.buildBlocks(days, [{ id: 's1', title: '写论文', kind: 'stage', startDate: keys[1], endDate: keys[4], time: '09:00', endTime: '11:00' }]);
assert.strictEqual(blocks.length, 1);
assert.strictEqual(blocks[0].dayIndex, 1);
assert.strictEqual(blocks[0].spanDays, 4);

// 断开的日子拆两块；当天改了时间也拆块（当日覆盖仍有独立语义）
blocks = TL.buildBlocks(days, [
  { id: 'p3', title: '练琴', kind: 'daily', date: keys[0], time: '08:00' },
  { id: 'p3', title: '练琴', kind: 'daily', date: keys[1], time: '08:00' },
  { id: 'p3', title: '练琴', kind: 'daily', date: keys[3], time: '08:00' },
  { id: 'p3', title: '练琴', kind: 'daily', date: keys[4], time: '08:00' },
  { id: 'p3', title: '练琴', kind: 'daily', date: keys[5], time: '10:00' },
]);
assert.strictEqual(blocks.length, 3, '断档与改时间应拆成 3 块');
assert.strictEqual(JSON.stringify(blocks.map(b => b.spanDays)), '[2,2,1]');

// 固定列宽 + 滚动偏移：像素矩形跨天连通，命中反查仍拿到同一任务
const L = TL.layout(520, 300, days.length, { colW: TL.MIN_COL_W, offsetX: TL.MIN_COL_W });
const rects = TL.blockRects(TL.buildBlocks(days, [{ id: 'p1', title: '背单词', kind: 'daily', time: '08:00', days: [0, 1, 2, 3, 4, 5, 6] }]), L);
assert.strictEqual(rects.length, 1);
assert.ok(rects[0].w > 6 * TL.MIN_COL_W, '跨天色块宽度应覆盖多天');
const hit = TL.hitTest(rects, 120, L.headerH + 8 * L.hourH + 2);
assert.ok(hit && hit.id === 'p1', '滚动后点击色块仍应命中整条任务');

// 绘制层用假 ctx 跑一遍，确保滚动偏移下无异常
const calls = [];
const ctx = new Proxy({}, { get: (_, k) => (...a) => { calls.push(k); }, set: () => true });
TL.draw(ctx, L, days, rects, '', null);
assert.ok(calls.includes('fillRect') && calls.includes('fillText'));

console.log('timeline tests passed: connected blocks / scroll offset / hit test / draw');

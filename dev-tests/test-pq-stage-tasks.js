/* 阶段任务核心规则单测：node dev-tests/test-pq-stage-tasks.js */
'use strict';
const T = require('../src/pq-stage-tasks.js');
let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ok  ' + name); }
  else { fail++; console.log('  FAIL ' + name + (extra ? ' -> ' + JSON.stringify(extra) : '')); }
}
function eq(name, a, b) { ok(name + ' (' + JSON.stringify(a) + ')', a === b, { got: a, want: b }); }

console.log('\n[1] 日期工具');
eq('dateKey 规范', T.dateKeyOf('2026/12/5'), '2026-12-05');
eq('dateKey 中文', T.dateKeyOf('2026年12月5日'.replace(/[年月]/g, '-').replace('日', '')), '2026-12-05');
ok('parse YYYY-MM-DD', T.parseDateInput('2026-12-05').ok);
ok('parse YYYY年MM月DD日', T.parseDateInput('2026年12月5日').ok);
ok('parse 非法月份拒绝', !T.parseDateInput('2026-13-01').ok);
ok('parse 不存在的日期拒绝', !T.parseDateInput('2026-02-30').ok);
ok('parse 乱输入拒绝', !T.parseDateInput('明天').ok);
eq('shiftDate 跨月', T.shiftDate('2026-12-31', 1), '2027-01-01');
eq('rangeKeys 一周', T.rangeKeys('2026-12-01', '2026-12-07').length, 7);
eq('rangeKeys 倒序', T.rangeKeys('2026-12-07', '2026-12-01')[0], '2026-12-01');
eq('weekdayOf', T.weekdayOf('2026-12-05'), '星期六');
ok('isFuture 未来', T.isFuture('2026-12-06', '2026-12-05'));
ok('isFuture 今天不算', !T.isFuture('2026-12-05', '2026-12-05'));

console.log('\n[2] 白名单检测（共用守护模式列表）');
const WL = ['微信', 'WeChat.exe', 'bilibili'];
eq('直接命中', T.detectWhitelist('打开微信摸鱼', WL).length, 1);
eq('大小写与 exe 归一', T.detectWhitelist('wechat', WL).length, 1);
eq('中文夹在句中', T.detectWhitelist('先写报告再看 bilibili', WL)[0], 'bilibili');
eq('无命中', T.detectWhitelist('认真写代码', WL).length, 0);
eq('重复词条只算一次', T.detectWhitelist('微信 微信 微信', WL).length, 1);
eq('编辑新增词条', T.newWhitelistHits('写代码', '写代码+微信', WL).length, 1);
eq('编辑未新增不收费', T.newWhitelistHits('用微信', '用微信写代码', WL).length, 0);

console.log('\n[3] 创建 / 编辑 / 收费规则');
const c1 = T.createTask({ title: '写周报', desc: '认真写', date: '2026-12-05' }, WL);
eq('创建不含白名单免费', c1.deduction, 0);
eq('创建 reward 默认', c1.task.reward, 10);
const c2 = T.createTask({ title: '摸鱼', desc: '打开微信', date: '2026-12-05' }, WL);
eq('创建含白名单扣 10', c2.deduction, 10);
eq('创建记录 spent', c2.task.spent, 10);
const e1 = T.editTask(c1.task, { desc: '认真写完' }, WL);
eq('编辑未新增免费', e1.deduction, 0);
ok('编辑仍需守护密码', e1.needPassword === true);
const e2 = T.editTask(c1.task, { desc: '认真写，顺手微信' }, WL);
eq('编辑新增白名单扣 10', e2.deduction, 10);
eq('编辑累计 spent', e2.task.spent, 10);
eq('编辑无 id 拒绝', T.editTask(null, {}, WL).ok, false);
eq('标题截断 50 字', T.normalize({ title: 'x'.repeat(80) }).title.length, 50);
eq('描述截断 200 字', T.normalize({ desc: 'y'.repeat(300) }).desc.length, 200);

console.log('\n[4] 删除 / 清空 / 完成 / 免费项');
eq('删单个任务扣 10', T.deleteTask(c1.task).deduction, 10);
const many = [c1.task, c2.task, c1.task, c2.task, c1.task];
eq('清空 5 个扣 50', T.clearTasks(many).deduction, 50);
eq('清空空集合不扣', T.clearTasks([]).deduction, 0);
const comp = T.completeTask(c1.task);
ok('标记完成免费并到账', comp.deduction === 0 && comp.earned === 10);
eq('重复完成拒绝', T.completeTask({ status: 'done' }).ok, false);
eq('复制免费', T.copyTask(c1.task, WL).deduction, 0);
eq('拖拽免费', T.moveTask(c1.task, '2026-12-06').deduction, 0);
eq('拖拽后日期改变', T.moveTask(c1.task, '2026-12-06').task.date, '2026-12-06');
eq('筛选排序免费', T.COST.filter, 0);
eq('跳转免费', T.COST.navigate, 0);

console.log('\n[5] 分组 / 热力图 / 收支统计');
const tasks = [
  T.normalize({ title: 'a', date: '2026-12-05', status: 'done', spent: 10, reward: 20 }),
  T.normalize({ title: 'b', date: '2026-12-05', status: 'todo', spent: 0 }),
  T.normalize({ title: 'c', date: '2026-12-06', status: 'done', spent: 0, reward: 10 }),
];
eq('分组 12-05 两个', T.groupByDate(tasks)['2026-12-05'].length, 2);
eq('热力等级 0 白', T.heatLevel(0), 0);
eq('热力等级 1-3 浅', T.heatLevel(3), 1);
eq('热力等级 4-7 中', T.heatLevel(4), 2);
eq('热力等级 8+ 深', T.heatLevel(8), 3);
const s = T.dateStats(tasks, '2026-12-05');
eq('当日任务数', s.total, 2);
eq('当日消耗', s.spent, 10);
eq('当日收入', s.earned, 20);
eq('当日净里程', s.net, 10);
eq('筛选状态', T.filterTasks(tasks, { status: 'done' }).length, 2);
eq('筛选日期范围', T.filterTasks(tasks, { from: '2026-12-06', to: '2026-12-06' }).length, 1);
eq('筛选含白名单', T.filterTasks(tasks.map(t => Object.assign({}, t, { whitelistHits: ['微信'] })), { whitelistOnly: true }).length, 3);

console.log('\n[6] 里程联动（负 → 灰升黑 + 强制关；正 → 黑降灰）');
let m = T.mileageTransition(5, 10, 0);
eq('扣成负数后里程', m.after, -5);
ok('触发升级', m.mode === 'escalate' && m.wentNegative === true);
m = T.mileageTransition(-5, 0, 10);
eq('赚回正数后里程', m.after, 5);
ok('触发降级', m.mode === 'restore' && m.recovered === true);
m = T.mileageTransition(-5, 10, 0);
ok('持续为负 stay', m.mode === 'stay' && m.stillNegative === true);
m = T.mileageTransition(5, 3, 2);
ok('正常不联动', m.mode === 'ok' && !m.wentNegative && !m.recovered);

console.log('\n[7] 清空确认文案');
const cf = T.clearConfirmText(many, '2026年12月5日', 5);
ok('文案含任务数', cf.text.indexOf('5 个任务') !== -1);
ok('文案含扣费', cf.text.indexOf('50 里程') !== -1);
ok('里程不足提示', cf.insufficient && cf.text.indexOf('可扣成负数') !== -1);
const cf2 = T.clearConfirmText([c1.task], '今天', 100);
ok('里程充足无赊账提示', !cf2.insufficient);

console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);

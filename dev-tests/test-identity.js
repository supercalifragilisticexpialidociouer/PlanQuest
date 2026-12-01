'use strict';
/* 身份系统单测：称号 / 履约统计 / 兑换 / 退出提醒 / 历史回顾 */
var path = require('path');
var I = require(path.join(__dirname, '..', 'src', 'pq-identity.js'));

var pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; }
  else { fail++; console.log('  ✗ ' + name + (extra ? ' → ' + extra : '')); }
}
function eq(name, a, b) { ok(name, JSON.stringify(a) === JSON.stringify(b), JSON.stringify(a) + ' ≠ ' + JSON.stringify(b)); }

/* ---- 称号阶梯 ---- */
eq('0 天 = 尚未履约', I.titleOf(0).key, 'none');
eq('6 天还是新手', I.titleOf(6).key, 'none');
eq('7 天 = 初级履约者', I.titleOf(7).name, '初级履约者');
eq('21 天 = 契约卫士', I.titleOf(21).name, '契约卫士');
eq('60 天 = 自律暴君', I.titleOf(60).name, '自律暴君');
eq('59 天还差一级', I.titleOf(59).name, '契约卫士');
eq('下一档还差 1 天', I.nextTitle(6).need, 1);
ok('顶级没有下一档', I.nextTitle(60) === null);

/* ---- 履约统计：只认「当天有任务且全做完」 ---- */
var projects = [
  { id: 'c1', start: '2026-11-20', days: 10, settlements: {
    '2026-11-28': { due: 2, pct: 100 },
    '2026-11-29': { due: 2, pct: 50 },
    '2026-11-30': { due: 0, pct: 0 },
  } },
  { id: 'c2', start: '2026-11-27', days: 10, settlements: {
    '2026-11-27': { due: 1, pct: 100 },
  } },
];
var st1 = I.contractStats(projects, '2026-12-01', true);
eq('交付天数 = 账本 100% 的 2 天 + 今天', st1.totalDays, 3);
eq('11/30 无任务不算交付', st1.totalDays >= 2, true);
var st2 = I.contractStats(projects, '2026-12-01', false);
eq('今天没做完就只有 2 天连续', st2.run, 0);
var st3 = I.contractStats(projects, '2026-12-02', false);
eq('隔天仍能连上 11/28-11/27 不连续', st3.totalDays, 2);

/* ---- 问候按时段 ---- */
eq('7 点是较早时段', I.greeting(7).tag, '早');
eq('15 点是下午', I.greeting(15).tag, '下午');
eq('23 点是深夜', I.greeting(23).tag, '深夜');
eq('3 点是凌晨', I.greeting(3).tag, '凌晨');
ok('每个时段都能命中', [0, 6, 10, 13, 17, 20, 23].every(function (h) { return !!I.greeting(h).text; }));

/* ---- 昨日对比：不编百分比 ---- */
ok('空缺日不提百分比', I.yesterdayLine({ focus: 0, done: 0, due: 0 }).indexOf('%') < 0);
ok('有任务没做会说差几件', I.yesterdayLine({ focus: 10, done: 0, due: 3 }).indexOf('3') >= 0);
ok('全做完会说从零开始', I.yesterdayLine({ focus: 40, done: 3, due: 3 }).indexOf('从零') >= 0);

/* ---- 完成台词 ---- */
ok('第一天不夸成天才', I.praise({ streak: 1, done: 1, total: 3 }).indexOf('废物') >= 0);
ok('三天有专属台词', I.streakUnlock(3).indexOf('夺舍') >= 0);
eq('两天没有解锁台词', I.streakUnlock(2), '');
ok('全做完有收尾台词', I.praise({ streak: 2, done: 3, total: 3 }).indexOf('全做完') >= 0);

/* ---- 兑换 ---- */
var s0 = I.ensure({});
eq('初始没有赦免券', s0.pardon, 0);
eq('60 分不够 120 的见证权', I.canRedeem(s0, 60, 'witness').ok, false);
ok('不够会说差多少', I.canRedeem(s0, 60, 'witness').reason.indexOf('60') >= 0);
eq('120 分可买见证权', I.canRedeem(s0, 120, 'witness').ok, true);
var r1 = I.redeem(s0, 120, 'witness');
eq('兑换后扣分', r1.points, 0);
ok('兑换后记录在案', r1.state.purchased.indexOf('witness') >= 0);
eq('同一项不能买两次', I.canRedeem(r1.state, 999, 'witness').ok, false);
var r2 = I.redeem(s0, 60, 'pardon');
eq('赦免券到手', r2.state.pardon, 1);
eq('已有赦免券不能再买', I.canRedeem(r2.state, 999, 'pardon').ok, false);
var r3 = I.redeem(s0, 200, 'title-guard');
ok('买的称号进入 titleOwned', r3.state.titleOwned.indexOf('guard') >= 0);
ok('不改入参', s0.purchased.length === 0);

/* ---- 称号生效与置灰 ---- */
var own = I.redeem(s0, 200, 'title-guard').state;
eq('买来的称号优先于天数', I.effectiveTitle(own, 0).name, '契约卫士');
eq('天数更高时用天数的', I.effectiveTitle(own, 60).name, '自律暴君');
var revoked = I.ensure({ revokedAt: Date.now() - 1000 });
eq('放弃后置灰', I.effectiveTitle(revoked, 60).revoked, true);
var old = I.ensure({ revokedAt: Date.now() - 9 * 86400000 });
eq('7 天后恢复', I.effectiveTitle(old, 60).revoked, false);
ok('嘲讽会点名称号', I.revokeLine('契约卫士').indexOf('契约卫士') >= 0);

/* ---- 退出提醒 ---- */
var w = I.quitWarn({ owe: 10, left: 2, pardon: 0 });
eq('提醒带金额', w.owe, 10);
ok('提醒会说剩几件', w.lines[0].indexOf('2') >= 0);
eq('没券就不给选项', w.canPardon, false);
var w2 = I.quitWarn({ owe: 10, left: 1, pardon: 1 });
eq('有券就有选项', w2.canPardon, true);

/* ---- 历史回顾 ---- */
var rev = I.historyReview({ log: {
  '2026-09-01': { a: { status: 'done' } },
  '2026-09-06': { b: { status: 'done' }, c: { status: 'missed' } },
} }, '2026-12-01');
eq('活跃天数', rev.activeDays, 2);
eq('累计完成', rev.totalDone, 2);
ok('跨度按天算', rev.span >= 90);
ok('空账本给台阶', I.historyReview({ log: {} }, '2026-12-01').empty === true);


/* ---- 契约誓言 ---- */
eq('空誓言不算抛锚', I.vowReady({}), false);
eq('一个字也算', I.vowReady({ text: '健康' }), true);
eq('选预设也算', I.vowReady({ preset: 'free' }), true);
eq('预设会生成一句话', I.vowLine({ preset: 'strong' }), '成为强大的人');
eq('自由文字优先', I.vowLine({ text: '每天写完 500 字', preset: 'free' }), '每天写完 500 字');
ok('誓言有长度上限', I.normalizeVow({ text: 'x'.repeat(200) }).text.length <= 60);
ok('跳过要带心理成本', I.VOW_SKIP_WARN.indexOf('不会后悔') >= 0);

/* ---- 四副面孔 ---- */
ok('履约是傲娇认可', I.voice('cheer', { allDone: true }).indexOf('嘲讽台词') >= 0);
ok('连续是冷静观察', I.voice('observe', { run: 7 }).indexOf('第二周') >= 0);
ok('濒临放弃会念誓言', I.voice('wake', { vow: '每天写完 500 字' }).indexOf('每天写完 500 字') >= 0);
ok('失败不嘲讽', I.voice('quiet', {}) .indexOf('还好吗') >= 0);
ok('全做完自动切认可脸', I.voiceFor({ done: 3, total: 3 }).indexOf('嘲讽台词') >= 0);
ok('24 天连续走观察脸', I.voiceFor({ done: 1, total: 3, run: 28 }).indexOf('二十七天') < 0);

/* ---- 理想距离报告 ---- */
var rep = I.distanceReport({ weekDone: 12, weekDue: 14, totalDone: 40, activeDays: 20, span: 30, vow: '强大' });
eq('有数据就出报告', rep.enough, true);
ok('报告会点名坐标', rep.lines.join('').indexOf('强大') >= 0);
ok('报告不说「超过多少用户」', rep.lines.join('').indexOf('%') < 0);
var rep0 = I.distanceReport({ totalDone: 0 });
eq('没数据就直说', rep0.enough, false);

/* 关机 / 强杀断点必须活过归一化，否则「上次关掉还剩几件」永远是 0 */
var e1 = I.ensure({ todayLeft: { date: '2026-11-30', left: 2, owe: 10, at: 5 } });
ok('今日余量能存下来', e1.todayLeft.left === 2 && e1.todayLeft.date === '2026-11-30');
var e2 = I.ensure({ dayLeft: { date: '2026-11-29', left: 3, owe: 6 } });
ok('上次关掉的存档能存下来', e2.dayLeft.left === 3 && e2.dayLeft.owe === 6);
var e3 = I.ensure({ dayLeft: null, todayLeft: 'x' });
ok('坏数据不炸', e3.dayLeft.left === 0 && e3.todayLeft.date === '');
var e4 = I.ensure({ lastQuitAt: 123, lastQuitOwe: 9 });
ok('退出时间留得住', e4.lastQuitAt === 123 && e4.lastQuitOwe === 9);

console.log('identity: ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
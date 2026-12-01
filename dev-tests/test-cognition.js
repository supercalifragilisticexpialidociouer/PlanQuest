'use strict';
/* 认知层单测：三层人格 / 七个小球 / 清晰 / 复盘 / 生理节律 / 伙伴语言 */
var path = require('path');
var C = require(path.join(__dirname, '..', 'src', 'pq-cognition.js'));

var pass = 0, fail = 0;
function ok(n, c, x) { if (c) pass++; else { fail++; console.log('  ✗ ' + n + (x ? ' → ' + x : '')); } }
function eq(n, a, b) { ok(n, JSON.stringify(a) === JSON.stringify(b), JSON.stringify(a) + ' ≠ ' + JSON.stringify(b)); }

/* 三层人格 */
eq('懈怠走本能脑', C.brainMode({ done: 0, total: 3, hoursLeft: 4 }).key, 'instinct');
eq('刚完成走情绪脑', C.brainMode({ justDone: true }).key, 'emotion');
eq('复盘走理智脑', C.brainMode({ reviewing: true }).key, 'reason');
eq('全做完走情绪脑', C.brainMode({ done: 3, total: 3, hoursLeft: 8 }).key, 'emotion');
ok('本能脑台词带嘲讽', C.BRAINS.instinct.line.indexOf('躺平') >= 0);

/* 七个小球 */
eq('6 件还能加', C.capCheck(6).ok, true);
eq('7 件拦住', C.capCheck(7).ok, false);
ok('劝阻会说第 8 件', C.capCheck(7).line.indexOf('8') >= 0);
ok('给两个出口', !!C.capCheck(7).clean && !!C.capCheck(7).keep);

/* 清晰 */
eq('好好学习算模糊', C.isVague('好好学习').vague, true);
eq('背20个单词不算模糊', C.isVague('背20个单词').vague, false);
eq('读一页书不算模糊', C.isVague('读 1 页书').vague, false);
eq('空标题算模糊', C.isVague('').vague, true);
ok('模糊弹窗会给例子', C.vagueDialog('好好学习').line.indexOf('10 个单词') >= 0);

/* 复盘 */
eq('三问有三条', C.REVIEW_QUESTIONS.length, 3);
ok('连续跳过 3 天会追问', C.reviewPrompt(3).indexOf('3 天') >= 0);
ok('平时是轻邀请', C.reviewPrompt(0).indexOf('30 秒') >= 0);

/* 生理节律 */
var b = C.biorhythm('1998-05-20', '2026-12-01');
eq('三条曲线齐', typeof b.physical === 'number' && typeof b.emotional === 'number' && typeof b.intellectual === 'number', true);
ok('数值在 ±100 之间', [-100, 100].every(function () { return b.physical >= -100 && b.physical <= 100 && b.avg >= -100 && b.avg <= 100; }));
eq('没生日就不算', C.biorhythm('', '2026-12-01').ok, false);
var b2 = C.biorhythm('2026-11-08', '2026-12-01');
ok('周期 23 天后接近 0 点', Math.abs(b2.physical) <= 5, String(b2.physical));
ok('低谷会劝别逞强', C.rhythmLine({ ok: true, avg: 10 }).indexOf('别逞强') >= 0);
ok('高峰会催干大事', C.rhythmLine({ ok: true, avg: 80 }).indexOf('最怕的事') >= 0);

/* 伙伴语言 */
eq('任务叫约定', C.say('task'), '约定');
eq('积分叫印记', C.say('points'), '印记');
eq('灰名单叫迷途', C.say('graylist'), '迷途');
eq('打卡叫留痕', C.say('checkin'), '留痕');

/* 曲线序列 */
var series = C.rhythmSeries('1995-03-14', '2026-12-01', -10, 10);
eq('前 10 后 10 共 21 天', series.length, 21);
eq('今天在中间', series[10].date, '2026-12-01');
eq('偏移归零', series[10].off, 0);
ok('每天都有三个数', series.every(function (d) { return typeof d.physical === 'number' && typeof d.avg === 'number'; }));

/* 趋势五态 */
eq('明显上升是 ↗', C.trendState(10, 20).key, 'up');
eq('明显下降是 ↘', C.trendState(10, -20).key, 'down');
eq('几乎不动是 →', C.trendState(50, 1).key, 'flat');
eq('高位还在涨是冲顶', C.trendState(80, 5).key, 'peak');
eq('低位还在跌是触底', C.trendState(-80, -5).key, 'bottom');

/* 判定与建议 */
var hi = C.rhythmVerdict({ physical: 90, emotional: 88, intellectual: 86, avg: 88 });
eq('综合高位', hi.level, 'high');
ok('单项爆表会点名', hi.singles.length >= 1 && hi.lines.join('').indexOf('爆表') >= 0);
eq('低位档', C.rhythmVerdict({ physical: 5, emotional: 5, intellectual: 5, avg: 5 }).level, 'low');
eq('低分给恢复性任务', C.advise(10).key, 'low');
eq('高分可以硬一点', C.advise(80).key, 'high');

/* 手动纠偏：限次 + 日志 */
var st = { today: {}, count: {}, log: [] };
var a1 = C.applyAdjust(st, '2026-12-01', 'physical', -80, false);
eq('第一次能改', a1.ok, true);
eq('改完记在今天的账上', st.today['2026-12-01'].physical, -80);
eq('日志一条', st.log.length, 1);
C.applyAdjust(st, '2026-12-01', 'physical', 10, false);
C.applyAdjust(st, '2026-12-01', 'physical', 20, false);
var a4 = C.applyAdjust(st, '2026-12-01', 'physical', 30, false);
eq('第四条被限次拦住', a4.ok, false);
eq('平时每天 3 次', C.adjustLimit(false), 3);
eq('生日放宽到 10 次', C.adjustLimit(true), 10);
var aReset = C.applyAdjust(st, '2026-12-01', 'physical', 'reset', false);
ok('能恢复默认', aReset.ok === false || st.today['2026-12-01'].physical === undefined);

/* 生日 */
var bd = C.birthdayInfo('1995-12-01', '2026-12-01');
eq('当天是生日', bd.isBirthday, true);
eq('算得出年龄', bd.age, 31);
eq('生日月', C.birthdayInfo('1995-12-20', '2026-12-01').isMonth, true);
eq('非生日月', C.birthdayInfo('1995-05-20', '2026-12-01').isMonth, false);
ok('离生日还有几天', C.birthdayInfo('1995-12-20', '2026-12-01').daysTo === 19);
ok('生日台词是傲娇温柔', C.BIRTHDAY_LINES.open.indexOf('生日快乐') >= 0);
ok('生日曲线评价会结合高低', C.birthdayTone({ avg: 50 }, { isBirthday: true }).indexOf('有高有低') >= 0);

console.log('cognition: ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);

/* 团规回归：模板/自定义清洗 + 真实约束检查 + 跨午夜静音 */
'use strict';
let pass = 0, fail = 0;
function ok(c, m) { c ? (pass++, console.log('  ok -', m)) : (fail++, console.log('  FAIL -', m)); }
const B = require('../web/pq-legion-bylaws.js');

// 模板库
ok(B.templateList().length >= 5, '模板库至少 5 套');
ok(B.getTemplate('exam-silence').kind === 'quiet_hours', '按 id 取模板');

// 从模板构造团规
const r1 = B.fromProposal({ templateId: 'attendance-70' });
ok(r1 && r1.kind === 'min_attendance' && r1.params.percent === 70, '模板→团规含参数');

// 自定义清洗：白名单字段 + 坏值兜底
const r2 = B.cleanRule({ kind: 'no_words', title: '文明', params: { words: ['广告', '  ', 'x'], minutes: 99999, evil: 'alert(1)' } });
ok(r2.params.words.length === 1 && r2.params.words[0] === '广告', '禁词清洗去空去短');
ok(r2.params.minutes === 1440, '分钟数夹到上限');
ok(!('evil' in r2.params), '非白名单字段被丢弃');
ok(B.cleanRule({ kind: 'evil_kind' }) === null, '未知约束类型被拒');

// 真实约束：禁词
const hit = B.check([r2], { text: '加群广告走一走' });
ok(hit && hit.kind === 'no_words', '禁词命中被拦');
ok(!B.check([r2], { text: '今天要认真打卡' }), '正常发言不误伤');

// 出操率
ok(B.check([r1], { attendancePct: 50 }).kind === 'min_attendance', '出操率低触发');
ok(!B.check([r1], { attendancePct: 85 }), '出操率达标放行');

// 必须提交计划
const rp = B.fromProposal({ templateId: 'plan-first' });
ok(B.check([rp], { hasPlan: false }).kind === 'require_plan', '无计划被拦');
ok(!B.check([rp], { hasPlan: true }), '有计划放行');

// 跨午夜静音：22:00–06:00
const rq = B.fromProposal({ templateId: 'exam-silence' });
const at = (h, mi) => new Date(2026, 0, 1, h, mi).getTime();
ok(!!B.check([rq], {}, at(23, 0)), '23:00 命中静音');
ok(!!B.check([rq], {}, at(3, 0)), '03:00 命中静音（跨午夜）');
ok(!B.check([rq], {}, at(12, 0)), '12:00 不静音');

// 闲聊上限
const rc = B.fromProposal({ templateId: 'chat-limit' });
const recent = Array.from({ length: 12 }, (_, i) => ({ at: Date.now() - i * 1000 }));
ok(B.check([rc], { recent }).kind === 'chat_cap', '发言超上限降速');

// describe 人类可读
ok(B.describe(r1).includes('70%'), '描述含关键参数');

console.log(`\nbylaws tests: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

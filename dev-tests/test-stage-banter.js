/* 阶段任务阿刺台词单测：node dev-tests/test-stage-banter.js */
'use strict';
const B = require('../src/renderer/pq-stage-banter.js');
let pass = 0, fail = 0;
function ok(name, cond, extra) { if (cond) { pass++; console.log('  ok  ' + name); } else { fail++; console.log('  FAIL ' + name + (extra ? ' -> ' + JSON.stringify(extra) : '')); } }

console.log('\n[1] 五模块场景台词齐全');
const scenes = [
  'enter', 'beforeDelete', 'deleted', 'completed', 'milesInsufficient', 'dragged',
  'hoverEmpty', 'hoverTasks', 'hoverDebt', 'today', 'next', 'prev',
  'openSingle', 'openMulti', 'beforeClear', 'cleared', 'clearNoMoney', 'addTask', 'addWhitelist',
  'enterEdit', 'passwordRight', 'passwordWrong', 'editNoNew', 'editNewWl', 'created', 'createdWl', 'cancelEdit',
  'gotoPrev', 'gotoNext', 'gotoToday', 'invalidDate', 'futureDate', 'viewMode',
  'milesNegative', 'milesRecovered', 'idle', 'milesEarned', 'firstWl', 'changeWl',
  'deleteToDebt', 'passwordThrice', 'clearMany', 'manyWlTasks',
];
scenes.forEach((s) => ok('台词存在: ' + s, Array.isArray(B.LINES[s]) && B.LINES[s].length > 0));

console.log('\n[2] say 返回卡片结构');
let r = B.say('enter');
ok('返回 kind/title/body/mood', r && r.kind && r.title && r.body && r.mood, r);
ok('mood 合理', ['calm', 'happy', 'fired', 'worried'].includes(r.mood), r.mood);
ok('未知场景返回 null', B.say('__unknown__') === null);

console.log('\n[3] 变量替换 [X]/[Y]');
r = B.say('hoverTasks', { count: 7, spent: 30 });
ok('[X] 替换为任务数', r.body.indexOf('7') !== -1, r.body);
ok('[Y] 替换为里程', r.body.indexOf('30') !== -1, r.body);
r = B.say('milesEarned', { earned: 25 });
ok('里程到账替换', r.body.indexOf('25') !== -1, r.body);

console.log('\n[4] 组合场景覆盖');
r = B.say('deleted', { points: -5 });
ok('删除致负 → 负翁台词', r.scene === 'deleteToDebt' && r.body.indexOf('负翁') !== -1, r);
r = B.say('cleared', { count: 8, deducted: 80 });
ok('批量清空 → 烧钱台词', r.scene === 'clearMany' && r.body.indexOf('80') !== -1, r);
r = B.say('cleared', { points: -3, insufficient: true });
ok('清空赊账 → 赊账台词', r.scene === 'clearNoMoney', r);
r = B.say('created', { hits: ['微信'] });
ok('含白名单创建 → 收费台词', r.scene === 'createdWl', r);
r = B.say('editSaved', { added: ['微信'] });
ok('编辑新增白名单 → 收费台词', r.scene === 'editNewWl', r);
r = B.say('passwordWrong');
ok('密码错 → worried 语气', r.mood === 'worried', r.mood);
r = B.say('milesNegative');
ok('里程负 → fired 语气 + warn 卡', r.mood === 'fired' && r.kind === 'warn', r);

console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);

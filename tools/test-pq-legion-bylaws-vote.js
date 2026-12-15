/* 团规投票立法/废除语义回归：团长不能独断，须过法定数；通过才写入，废除也投票 */
'use strict';
let pass=0,fail=0;
function ok(c,m){c?(pass++,console.log('  ok -',m)):(fail++,console.log('  FAIL -',m));}
const G=require('../web/legion-gov.js');
const B=require('../web/pq-legion-bylaws.js');

// 投票类型已注册
ok(!!G.TYPES.bylaw && !!G.TYPES.bylawRepeal, '立规/废除投票类型已注册');

// 团长发起仍需走 canStart（和其他投票一样受发起人门槛约束，不是直接生效）
const gstate={votes:[],daily:{},bans:{},roles:{}};
const gate=G.canStart(gstate,{uid:'host',tier:3,type:'bylaw',isHost:true,now:Date.now()});
ok(gate.ok, '团长可以发起立规投票（但仍只是发起）');

// 构造一条立规提案，用 legion-gov.newVote 带走 bylaw 字段
const rule=B.fromProposal({templateId:'exam-silence'});
rule.id='bl-1';
const vote=G.newVote({type:'bylaw',by:'host',bylaw:rule,question:'立团规：考研静音令',now:1000});
ok(vote.type==='bylaw' && vote.bylaw && vote.bylaw.kind==='quiet_hours','投票携带团规规则体');

// 模拟 5 人军团：团长发起不能自投，另外 4 人投 3 赞成 1 反对
G.cast(vote,'u2','yes',2000); G.cast(vote,'u3','yes',2000); G.cast(vote,'u4','yes',2000); G.cast(vote,'u5','no',2000);
const t=G.settle(vote,5, 1000+10*60e3+1);
ok(t.status==='pass', '全团过半同意 → 投票通过（3/4 赞成，60%+）');

// 未通过场景：参与不足不生效
const vote2=G.newVote({type:'bylaw',by:'host',bylaw:rule,now:1000});
G.cast(vote2,'u2','yes',2000);
const t2=G.settle(vote2,5, 1000+10*60e3+1);
ok(t2.status!=='pass', '仅 1 人参与 → 不通过（团长不能独断）');

// 废除提案同样是一个投票类型，携带目标 id
const repeal=G.newVote({type:'bylawRepeal',by:'host',repealId:'bl-1',question:'废除考研静音令',now:1000});
ok(repeal.type==='bylawRepeal' && repeal.repealId==='bl-1','废除也是独立投票并带目标 id');

// 通过的团规可被约束引擎真实执行
ok(B.check([rule],{},new Date(2026,0,1,23,0).getTime())!==null, '通过的团规真实约束发言（静音时段命中）');

console.log(`\nbylaws-vote tests: ${pass} passed, ${fail} failed`);
process.exit(fail?1:0);

/* 小黑屋可恢复回归：累犯阈值 10 + 24h 冷静期自动恢复 + 承诺提前恢复 */
'use strict';
let pass = 0, fail = 0;
function ok(c, m) { c ? (pass++, console.log('  ok -', m)) : (fail++, console.log('  FAIL -', m)); }
const store = {};
global.localStorage = {
  getItem: (k) => (k in store ? store[k] : null),
  setItem: (k, v) => { store[k] = String(v); },
  removeItem: (k) => { delete store[k]; },
};
const M = require('../web/chat-mod.js');

// 1. 阈值：第 9 次禁言不进屋，第 10 次进屋
for (let i = 0; i < 9; i++) M.mute('u1', 3, '刷屏');
ok(!M.isBlackboxed('u1'), '被禁言 9 次未进小黑屋');
M.mute('u1', 3, '刷屏');
ok(M.isBlackboxed('u1'), '被禁言 10 次进入小黑屋');

// 2. 冷静期未满仍在黑屋
ok(M.blackboxLeft('u1') > 0, '冷静期剩余时间 > 0');
ok(M.isBlackboxed('u1'), '冷静期内仍在黑屋');

// 3. 冷静期满自动恢复（用未来时间模拟 24h 后）
ok(M.isBlackboxed('u1', Date.now() + 24 * 3600e3 + 1000) === false, '满 24h 自动恢复');
ok(!M.isBlackboxed('u1'), '自动恢复后不在黑屋');

// 4. 承诺提前恢复：重新进屋后承诺恢复，计数归零
M.mute('u1', 3, '骂人');
// 自动恢复把 count 归零了，需要再攒 10 次
for (let i = 0; i < 9; i++) M.mute('u1', 3, '刷屏');
ok(M.isBlackboxed('u1'), '再次攒够 10 次重进黑屋');
const r = M.restoreBlackbox('u1');
ok(r.ok && !M.isBlackboxed('u1'), '承诺恢复后立即离开黑屋');
const raw = JSON.parse(store['pq-chat-mod-v1']);
ok(raw.mutes.u1.count === 0, '承诺恢复把禁言计数归零（给一次改过机会）');

// 5. clearMute 仍可全清
M.mute('u1', 3, '刷屏');
for (let i = 0; i < 9; i++) M.mute('u1', 3, '刷屏');
ok(M.isBlackboxed('u1'), '再次进屋');
M.clearMute('u1');
const raw2 = JSON.parse(store['pq-chat-mod-v1']);
ok(!M.isBlackboxed('u1') && !raw2.mutes.u1, 'clearMute 全清黑屋与禁言');

console.log(`\nblackbox tests: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

/* .pqc 灵魂层回归：四层记忆深度 / persona_version 对账 / 变味警告 */
'use strict';
const assert = require('assert');
const M = require('../web/core/pq-pet-memory.js');

/* 四层深度 */
assert.strictEqual(M.depthLabel(M.defaultMemory()), '浅');
const onlyName = M.normalize({ user_traits: ['开发者'] });
assert.strictEqual(M.depth(onlyName), 0, '只有 user_traits = 浅');
assert.strictEqual(M.depthLabel(onlyName), '浅');
const pref = M.normalize({ user_traits: ['开发者'], known_decisions: [{ topic: '毒舌', decision: '保持' }] });
assert.strictEqual(M.depth(pref), 1, 'user_traits + known_decisions = 中');
assert.strictEqual(M.depthLabel(pref), '中');
const deep = M.normalize({ open_questions: [{ topic: '.pqplan', question: '笔误待确认' }], known_decisions: [{ topic: 'x', decision: 'y' }] });
assert.strictEqual(M.depth(deep), 2, 'open_questions + known_decisions = 深');
assert.strictEqual(M.depthLabel(deep), '深');
const personaFull = M.normalize({
  user_traits: ['开发者'], known_decisions: [{ topic: 'x', decision: 'y' }],
  persona: { voiceHint: '开口毒舌', moodRules: { idle: 50 }, roastIntensity: 0.8 },
});
assert.strictEqual(M.depth(personaFull), 3, 'persona 全套 = 极深');
assert.strictEqual(M.depthLabel(personaFull), '极深');

/* 版本对账：缺版本 / 版本不符 / 一致 / strict 拒绝 */
const unknown = M.reconcile({}, M.PERSONA_VERSION);
assert.strictEqual(unknown.status, 'unknown');
assert.ok(unknown.ok && unknown.message.includes('味道可能变了'));
const mismatch = M.reconcile({ persona_version: 'persona-v0' }, M.PERSONA_VERSION);
assert.strictEqual(mismatch.status, 'mismatch');
assert.ok(mismatch.message.includes('persona-v0') && mismatch.message.includes('变味'));
assert.strictEqual(M.reconcile({ persona_version: 'persona-v0' }, M.PERSONA_VERSION, { strict: true }).ok, false, 'strict 拒绝');
const match = M.reconcile({ persona_version: M.PERSONA_VERSION }, M.PERSONA_VERSION);
assert.strictEqual(match.status, 'match');
assert.ok(match.ok);

/* 同数据不同解释：roastIntensity 0.8 语义由版本绑定 */
const tpl = M.normalize({ persona: { roastIntensity: 0.8 } });
assert.strictEqual(tpl.persona.roastIntensity, 0.8);
assert.strictEqual(tpl.persona_version, M.PERSONA_VERSION);

/* fromSnapshot 推导四层 */
const derived = M.fromSnapshot({ skinName: '仙人掌', streak: 12 }, { profile: { name: '开发者本人' } }, {
  traits: ['开发者'],
  openQuestions: [],
  roastIntensity: 0.9,
  voiceHint: '毒舌',
  moodRules: { idle: 50 },
});
assert.ok(derived.user_traits.includes('开发者本人'));
assert.ok(derived.user_traits.includes('开发者'));
assert.strictEqual(derived.persona.roastIntensity, 0.9);

/* 规范化过滤脏数据 */
const dirty = M.normalize({ user_traits: ['', '  A  ', null, 42], known_decisions: [null, { topic: 't' }] });
assert.deepStrictEqual(dirty.user_traits, ['A']);
assert.strictEqual(dirty.known_decisions.length, 1);

console.log('pq-pet-memory tests passed: 四层深度 / 版本对账 / 变味警告 / 快照推导');

'use strict';
/* Passkey/WebAuthn 核心单测：不弹系统验证窗、不发真实验签，全部注入假实现 */
const assert = require('node:assert');
const P = require('../src/pq-passkey');
const Flow = require('../src/pq-passkey-flow');

let pass = 0, fail = 0;
function t(name, fn) {
  return Promise.resolve().then(fn)
    .then(() => { console.log('  PASS ' + name); pass++; })
    .catch((e) => { console.log('  FAIL ' + name + ' :: ' + (e && e.message)); fail++; });
}

const CH = Buffer.alloc(32, 9);
const deps = { randomBytes: (n) => Buffer.alloc(n, 7) };

(async () => {
  console.log('== Passkey / WebAuthn 核心 ==');

  await t('注册参数强制平台认证器 + 本人验证', () => {
    const o = P.registrationOptions(CH, Buffer.alloc(16, 1), 'me', deps);
    assert.equal(o.rp.id, P.RP_ID);
    assert.equal(o.authenticatorSelection.authenticatorAttachment, 'platform');
    assert.equal(o.authenticatorSelection.userVerification, 'required');
    assert.equal(o.attestation, 'none');
    assert.ok(o.pubKeyCredParams.some((p) => p.alg === -7));
    assert.equal(o._challengeB64, P.b64url(CH));
  });

  await t('认证参数只允许指定凭证 + 本人验证', () => {
    const o = P.authenticationOptions(CH, P.b64url(Buffer.from('cred-1')), deps);
    assert.equal(o.rpId, P.RP_ID);
    assert.equal(o.userVerification, 'required');
    assert.equal(o.allowCredentials.length, 1);
    assert.equal(o.allowCredentials[0].id.toString(), 'cred-1');
  });

  await t('原生 JSON 转换：Buffer → base64url，challenge 不丢', () => {
    const o = P.registrationOptions(CH, Buffer.alloc(16, 2), 'me', deps);
    const j = P.toNativeJSON(o);
    assert.equal(typeof j.user.id, 'string');
    assert.equal(typeof j.challenge, 'string');
    assert.equal(j.challenge, P.b64url(CH));
    assert.equal(j._challengeB64, undefined, '内部字段不应传给原生层');
    assert.equal(j.authenticatorSelection.userVerification, 'required');
  });

  await t('原生模块可用性检测（真实环境）', () => {
    console.log('      platformAuthenticator=' + P.capabilities().platformAuthenticator);
    assert.equal(typeof P.isAvailable(), 'boolean');
  });

  await t('createCredential：注入假原生模块，取消时返回 ok:false', async () => {
    const fake = {
      createCredential: async () => ({ ok: false, error: { code: 'cancelled' } }),
    };
    const r = await P.createCredential(fake, Buffer.from([1, 2, 3, 4]), P.registrationOptions(CH, Buffer.alloc(16), 'me', deps));
    assert.equal(r.ok, false);
    assert.equal(r.error.code, 'cancelled');
  });

  await t('getCredential：注入假原生模块，返回断言', async () => {
    const fake = {
      getCredential: async () => ({ ok: true, assertion: { id: 'abc', signature: 'sig' } }),
    };
    const r = await P.getCredential(fake, Buffer.from([1, 2, 3, 4]), P.authenticationOptions(CH, P.b64url(Buffer.from('c')), deps));
    assert.equal(r.ok, true);
    assert.equal(r.assertion.id, 'abc');
  });

  await t('验签参数：强制 RP ID / origin / userVerification', async () => {
    let got = null;
    const fakeServer = {};
    const dep = {
      verifyRegistration: async (args) => { got = args; return { verified: true }; },
    };
    const r = await P.verifyRegistration(fakeServer, { resp: 1 }, 'challenge-b64', dep);
    assert.equal(r.verified, true);
    assert.equal(got.expectedRPID, P.RP_ID);
    assert.equal(got.expectedOrigin, 'https://' + P.RP_ID);
    assert.equal(got.requireUserVerification, true);
    assert.equal(got.expectedChallenge, 'challenge-b64');
  });

  await t('认证验签参数：带已注册凭证', async () => {
    let got = null;
    const dep = {
      verifyAuthentication: async (args) => { got = args; return { verified: true, newCounter: 5 }; },
    };
    const cred = { id: 'cred-1', publicKey: Buffer.alloc(32), counter: 4 };
    const r = await P.verifyAuthentication({}, { resp: 1 }, 'ch', cred, dep);
    assert.equal(r.verified, true);
    assert.equal(got.credential, cred);
    assert.equal(got.requireUserVerification, true);
  });

  console.log('== Passkey 注册 / 解锁流程（注入假原生 + 假验签） ==');

  const CH32 = Buffer.alloc(32, 9);
  const win = Buffer.alloc(8, 1);
  const base = { randomBytes: (n) => Buffer.alloc(n, 9), now: () => 1700000000000, windowHandle: win };

  await t('注册完整流程：原生 JSON 字符串信封 → 验签 → 可写库凭据', async () => {
    let opts = null, verifyArgs = null;
    const native = {
      createCredential: async (_h, json) => {
        opts = JSON.parse(json);
        return JSON.stringify({ ok: true, credential: { id: 'c', response: { clientDataJSON: 'x', attestationObject: 'y' } } });
      },
    };
    const store = Flow.createStore(base);
    const deps = {
      ...base, native, store, vault: {},
      verifyRegistration: async (a) => { verifyArgs = a; return {
        verified: true,
        registrationInfo: {
          credential: { id: 'cred-1', publicKey: Buffer.from('pk'), counter: 7, transports: ['internal'] },
          credentialBackedUp: true,
        },
      }; },
    };
    const r = await Flow.register(deps);
    assert.equal(r.ok, true, r.reason);
    assert.equal(r.passkey.id, 'cred-1');
    assert.equal(Buffer.from(r.passkey.publicKey, 'base64').toString(), 'pk');
    assert.equal(r.passkey.counter, 7);
    assert.equal(r.passkey.backedUp, true);
    assert.equal(opts.authenticatorSelection.authenticatorAttachment, 'platform');
    assert.equal(opts.authenticatorSelection.userVerification, 'required');
    assert.equal(verifyArgs.expectedChallenge, P.b64url(CH32));
    assert.equal(store.size, 0, 'challenge 用完必须销毁');
  });

  await t('用户取消：映射明确文案且不留 challenge', async () => {
    const native = { createCredential: async () => JSON.stringify({ ok: false, error: { code: 'cancelled' } }) };
    const store = Flow.createStore(base);
    const deps = { ...base, native, store, vault: {}, verifyRegistration: async () => { throw new Error('不应验签'); } };
    const r = await Flow.register(deps);
    assert.equal(r.ok, false);
    assert.equal(r.code, 'cancelled');
    assert.match(r.reason, /取消/);
    assert.equal(store.size, 0);
  });

  await t('验签失败 / 被拒：不写入凭据', async () => {
    const native = { createCredential: async () => JSON.stringify({ ok: true, credential: { id: 'c' } }) };
    const deps = { ...base, native, vault: {}, verifyRegistration: async () => ({ verified: false }) };
    const r = await Flow.register(deps);
    assert.equal(r.ok, false);
    assert.equal(r.code, 'not_verified');
    assert.equal(r.passkey, undefined);
  });

  await t('解锁完整流程：断言验签通过 → 返回新计数器', async () => {
    let opts = null, verifyArgs = null;
    const native = {
      getCredential: async (_h, json) => {
        opts = JSON.parse(json);
        return JSON.stringify({ ok: true, credential: { id: 'cred-1', response: { clientDataJSON: 'x', authenticatorData: 'y', signature: 'z' } } });
      },
    };
    const store = Flow.createStore(base);
    const vault = { passkey: {
      id: P.b64url(Buffer.from('cred-1')),
      publicKey: Buffer.from('pk').toString('base64'),
      counter: 6,
      transports: ['internal'],
    } };
    const deps = {
      ...base, native, store, vault,
      verifyAuthentication: async (a) => { verifyArgs = a; return { verified: true, authenticationInfo: { newCounter: 8 } }; },
    };
    const r = await Flow.unlock(deps);
    assert.equal(r.ok, true, r.reason);
    assert.equal(r.counter, 8);
    assert.equal(opts.allowCredentials.length, 1);
    assert.equal(opts.userVerification, 'required');
    assert.equal(verifyArgs.expectedChallenge, P.b64url(CH32));
    assert.equal(verifyArgs.credential.id, vault.passkey.id);
    assert.equal(Buffer.compare(verifyArgs.credential.publicKey, Buffer.from('pk')), 0);
    assert.equal(store.size, 0);
  });

  await t('未绑定 Passkey 时拒绝解锁', async () => {
    const r = await Flow.unlock({ ...base, vault: {} });
    assert.equal(r.ok, false);
    assert.equal(r.code, 'not_registered');
  });

  await t('断言验签不通过时拒绝解锁', async () => {
    const native = { getCredential: async () => JSON.stringify({ ok: true, credential: { id: 'c' } }) };
    const vault = { passkey: { id: 'abc', publicKey: Buffer.from('pk').toString('base64'), counter: 0 } };
    const deps = { ...base, native, vault, verifyAuthentication: async () => ({ verified: false }) };
    const r = await Flow.unlock(deps);
    assert.equal(r.ok, false);
    assert.equal(r.code, 'not_verified');
  });

  await t('原生返回值解析：支持 JSON 字符串与对象，非法值明确失败', () => {
    const good = { ok: true, credential: { id: 'x' } };
    assert.deepEqual(P.parseEnvelope(JSON.stringify(good)), { ok: true, payload: good });
    assert.deepEqual(P.parseEnvelope(good), { ok: true, payload: good });
    assert.equal(P.parseEnvelope('{bad').ok, false);
    assert.equal(P.parseEnvelope(null).ok, false);
  });

  await t('challenge 一次性且过期作废（防重放）', () => {
    const store = Flow.createStore(base);
    store.issue('register', 'tok');
    assert.equal(store.consume('register', 'tok'), true);
    assert.equal(store.consume('register', 'tok'), false, '同一 challenge 不能复用');
    let t = 1000;
    const timed = Flow.createStore({ now: () => t, ttl: 10 });
    timed.issue('auth', 'old');
    t = 2000;
    assert.equal(timed.consume('auth', 'old'), false, '超时 challenge 必须作废');
  });

  console.log('\n结果：' + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})();

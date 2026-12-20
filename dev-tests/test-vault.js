'use strict';
/* 本地加密 vault 单测：真实 argon2id + AES-256-GCM，降低 KDF 参数加速 */
const assert = require('node:assert');
const V = require('../src/pq-vault');
// 不注入 argon2 → pq-vault 自动用纯 JS @noble/hashes argon2id（生产同款路径）

const FAST = { memoryCost: 1024, timeCost: 2, parallelism: 1, hashLength: 32 };
const deps = { argon2Params: FAST, randomBytes: undefined, now: () => T0 };
const T0 = 1700000000000;

let pass = 0, fail = 0;
function t(name, fn) {
  return Promise.resolve().then(fn)
    .then(() => { console.log('  PASS ' + name); pass++; })
    .catch((e) => { console.log('  FAIL ' + name + ' :: ' + (e && e.message)); fail++; });
}

function fakeKeychain() {
  const store = {};
  return {
    encryptString: (s) => Buffer.from('kc:' + s),
    decryptString: (b) => String(b.toString()).replace(/^kc:/, ''),
  };
}

(async () => {
  console.log('== 本地加密 vault（零知识）==');

  await t('AES-256-GCM 加解密往返', () => {
    const kek = Buffer.alloc(32, 7);
    const sealed = V.seal('hello 世界', kek, deps);
    assert.equal(V.open(sealed, kek), 'hello 世界');
    assert.ok(sealed.iv && sealed.tag && sealed.data);
  });

  await t('篡改密文 / 错密钥 → 解密抛错', () => {
    const kek = Buffer.alloc(32, 7);
    const sealed = V.seal('secret', kek, deps);
    sealed.tag = Buffer.alloc(16, 0).toString('base64');
    assert.throws(() => V.open(sealed, kek));
    assert.throws(() => V.open(V.seal('x', kek, deps), Buffer.alloc(32, 8)));
  });

  await t('创建 vault：生成 10 张恢复码 + TOTP 密钥 + KEK 封套', async () => {
    const r = await V.createVault({ profile: { points: 100 }, plans: [] }, 'StrongPass123', { ...deps, safeStorage: fakeKeychain() });
    assert.equal(r.vault.v, V.VAULT_VERSION);
    assert.equal(r.recoveryCodes.length, 10);
    assert.match(r.recoveryCodes[0], /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
    assert.ok(r.vault.recovery.kekWrap, '必须有换机 KEK 封套');
    assert.equal(r.vault.recovery.codes.length, 10);
    assert.equal(r.vault.wrappedKEK.method, 'os-keychain');
    assert.ok(r.vault.totp.secret.length >= 32);
  });

  await t('主密码正确解锁，错误密码失败', async () => {
    const r = await V.createVault({ profile: { points: 42 } }, 'StrongPass123', deps);
    const ok = await V.unlockWithPassword(r.vault, 'StrongPass123', deps);
    assert.equal(ok.data.profile.points, 42);
    let failed = false;
    try { await V.unlockWithPassword(r.vault, 'wrong', deps); } catch (_) { failed = true; }
    assert.equal(failed, true, '错密码必须解不开');
  });

  await t('OS Keychain 包裹的 KEK 可本机免密解锁', async () => {
    const kc = fakeKeychain();
    const r = await V.createVault({ plans: [1, 2, 3] }, 'pw', { ...deps, safeStorage: kc });
    const ok = await V.unlockWithOS(r.vault, { ...deps, safeStorage: kc });
    assert.equal(ok.data.plans.length, 3);
  });

  await t('恢复码命中即销毁，二次使用失败', async () => {
    const r = await V.createVault({}, 'pw', deps);
    const code = r.recoveryCodes[1];
    const first = await V.useRecoveryCode(r.vault, code, deps);
    assert.equal(first.ok, true);
    assert.equal(r.vault.recovery.codes[first.index], null, '用掉置 null');
    const again = await V.useRecoveryCode(r.vault, code, deps);
    assert.equal(again.ok, false, '不能二次使用');
  });

  await t('错误恢复码拒绝', async () => {
    const r = await V.createVault({}, 'pw', deps);
    const bad = await V.useRecoveryCode(r.vault, 'AAAA-AAAA-AAAA', deps);
    assert.equal(bad.ok, false);
  });

  await t('TOTP：RFC 6238 已知向量校验', () => {
    // RFC 6238 测试密钥 base32("12345678901234567890")
    const secret = V.base32Encode(Buffer.from('12345678901234567890'));
    assert.equal(V.totpAt(secret, Math.floor(59 / 30), 8), '94287082');
    assert.equal(V.totpAt(secret, Math.floor(1111111109 / 30), 8), '07081804');
    assert.equal(V.totpAt(secret, Math.floor(1111111111 / 30), 8), '14050471');
  });

  await t('TOTP：当前码 + 前后 30 秒窗口通过，错码拒绝', async () => {
    const r = await V.createVault({}, 'pw', deps);
    const secret = r.vault.totp.secret;
    const code = V.totpNow(secret, deps);
    assert.match(code, /^\d{6}$/);
    assert.equal(V.verifyTOTP(secret, code, deps).ok, true);
    assert.equal(V.verifyTOTP(secret, code, { ...deps, now: () => T0 + 30000 }).ok, true);
    assert.equal(V.verifyTOTP(secret, '000000', deps).ok, code === '000000' ? true : false);
    assert.equal(V.verifyTOTP(secret, 'abc', deps).ok, false);
  });

  await t('换机重建：恢复码 + TOTP + 新主密码 → 数据完整迁移', async () => {
    const orig = await V.createVault({ profile: { points: 777 }, plans: [{ id: 'p1' }] }, 'oldPw', deps);
    const code = V.totpNow(orig.vault.totp.secret, deps);
    const rebuilt = await V.rekeyWithRecovery(orig.vault, orig.recoveryCodes[0], code, 'newPw', deps);
    assert.equal(rebuilt.ok, true);
    assert.equal(rebuilt.data.profile.points, 777);
    // 新 vault 用新主密码可开
    const opened = await V.unlockWithPassword(rebuilt.vault, 'newPw', deps);
    assert.equal(opened.data.profile.points, 777);
    // 旧主密码开不了新 vault
    let failed = false;
    try { await V.unlockWithPassword(rebuilt.vault, 'oldPw', deps); } catch (_) { failed = true; }
    assert.equal(failed, true);
  });

  await t('换机：TOTP 错 → 拒绝；恢复码错 → 拒绝', async () => {
    const orig = await V.createVault({ x: 1 }, 'pw', deps);
    const r1 = await V.rekeyWithRecovery(orig.vault, orig.recoveryCodes[0], '000000', 'np', deps);
    assert.equal(r1.ok, false);
    assert.match(r1.reason, /TOTP/);
    const code = V.totpNow(orig.vault.totp.secret, deps);
    const r2 = await V.rekeyWithRecovery(orig.vault, 'ZZZZ-ZZZZ-ZZZZ', code, 'np', deps);
    assert.equal(r2.ok, false);
  });

  console.log('\n结果：' + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})();

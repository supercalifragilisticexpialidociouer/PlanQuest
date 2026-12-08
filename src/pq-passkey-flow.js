/* PlanQuest · Passkey 注册 / 解锁流程编排（可注入依赖，便于单测）
 *
 * 只做三件事：
 *   1. 生成一次性 challenge（内存、短 TTL、用过即销毁）
 *   2. 调原生平台认证器（Windows Hello / Touch ID），强制 platform + userVerification
 *   3. 用 @simplewebauthn/server 验签，绝不信任原生返回的"成功"信封
 *
 * 不碰文件、不碰 Electron、不碰 DOM；主进程 main.js 负责把结果写进 vault。
 */
'use strict';

const P = require('./pq-passkey');

const DEFAULT_TTL = 5 * 60 * 1000; // 系统弹窗可能要等用户按指纹，给 5 分钟

function nowOf(deps) {
  return deps && typeof deps.now === 'function' ? Number(deps.now()) || 0 : Date.now();
}

function createStore(deps) {
  const map = new Map();
  const ttl = (deps && Number(deps.ttl) > 0) ? Number(deps.ttl) : DEFAULT_TTL;
  function issue(kind, token) {
    const at = nowOf(deps);
    for (const [k, v] of map) if (at - v.at > ttl) map.delete(k);
    map.set(token, { kind, at });
    return token;
  }
  function consume(kind, token) {
    const v = map.get(token);
    if (!v) return false;
    map.delete(token); // 无论成功失败都作废，杜绝重放
    return v.kind === kind && (nowOf(deps) - v.at) <= ttl;
  }
  return { issue, consume, get size() { return map.size; }, _map: map };
}

function err(message, code) {
  return { ok: false, reason: message, code: code || 'failed' };
}

/* 注册：返回可直接写进 vault.passkey 的凭据（publicKey 为 base64 的 COSE 字节） */
async function register(deps) {
  const d = deps || {};
  const store = d.store || createStore(d);
  if (!d.vault) return err('还没有加密库，先设置主密码', 'no_vault');
  if (!d.windowHandle) return err('没有可用的窗口句柄', 'no_window');

  const challenge = P.randomChallenge(d);
  const opts = P.registrationOptions(challenge, d.userId, d.userName || 'planquest-user', d);
  store.issue('register', opts._challengeB64);

  const created = await P.createCredential(d.native, d.windowHandle, opts);
  if (!created.ok) {
    store.consume('register', opts._challengeB64);
    return err(nativeMessage(created.error), created.error && created.error.code);
  }

  let verified;
  try {
    verified = await P.verifyRegistration(d.server, created.credential, opts._challengeB64, d);
  } catch (e) {
    store.consume('register', opts._challengeB64);
    return err('验签失败：' + String((e && e.message) || e), 'verify');
  }
  store.consume('register', opts._challengeB64);
  if (!verified.verified) return err('平台认证器验签没通过', 'not_verified');

  const info = verified.registrationInfo || {};
  const cred = info.credential || {};
  if (!cred.id || !cred.publicKey) return err('验签结果缺少凭据字段', 'bad_credential');
  return {
    ok: true,
    passkey: {
      id: String(cred.id),
      publicKey: Buffer.from(cred.publicKey).toString('base64'),
      counter: Number(cred.counter) || 0,
      transports: Array.isArray(cred.transports) ? cred.transports.map(String) : [],
      rpId: P.RP_ID,
      name: String(d.userName || 'planquest-user'),
      createdAt: nowOf(d),
      backedUp: !!info.credentialBackedUp,
    },
  };
}

/* 解锁：只验证断言，不负责解 KEK（主进程验签通过后才能解封 OS Keychain 里的 KEK） */
async function unlock(deps) {
  const d = deps || {};
  const store = d.store || createStore(d);
  const passkey = d.vault && d.vault.passkey;
  if (!passkey || !passkey.id || !passkey.publicKey) return err('这台设备还没绑定 Passkey', 'not_registered');
  if (!d.windowHandle) return err('没有可用的窗口句柄', 'no_window');

  const challenge = P.randomChallenge(d);
  const opts = P.authenticationOptions(challenge, passkey.id, d);
  store.issue('auth', opts._challengeB64);

  const got = await P.getCredential(d.native, d.windowHandle, opts);
  if (!got.ok) {
    store.consume('auth', opts._challengeB64);
    return err(nativeMessage(got.error), got.error && got.error.code);
  }

  const credential = {
    id: String(passkey.id),
    publicKey: Buffer.from(String(passkey.publicKey), 'base64'),
    counter: Number(passkey.counter) || 0,
    transports: Array.isArray(passkey.transports) ? passkey.transports.map(String) : [],
  };
  let verified;
  try {
    verified = await P.verifyAuthentication(d.server, got.assertion, opts._challengeB64, credential, d);
  } catch (e) {
    store.consume('auth', opts._challengeB64);
    return err('验签失败：' + String((e && e.message) || e), 'verify');
  }
  store.consume('auth', opts._challengeB64);
  if (!verified.verified) return err('平台认证器验签没通过', 'not_verified');
  return { ok: true, counter: Number((verified.authenticationInfo || {}).newCounter) || 0 };
}

function nativeMessage(error) {
  const m = (error && error.message) || '';
  const code = error && error.code;
  if (code === 'cancelled') return '你取消了 Windows Hello 验证';
  if (code === 'not_supported') return '这台设备没有可用的平台认证器';
  if (code === 'invalid_rp') return '本机验证配置不被系统接受';
  if (code === 'timeout') return '验证超时，请重试';
  return m ? ('本机验证失败：' + m) : '本机验证失败';
}

module.exports = { DEFAULT_TTL, createStore, register, unlock, nativeMessage };

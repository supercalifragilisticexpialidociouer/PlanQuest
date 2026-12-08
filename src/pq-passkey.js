/* PlanQuest · Passkey / WebAuthn 本地认证（主验证方式）
 *
 * Electron 里 navigator.credentials 在 file:// 下拿不到合法 RP origin，
 * 所以用 @clerk/electron-passkeys 走原生平台认证器（Windows Hello / Touch ID），
 * 它自带预编译二进制，无需 HTTPS 回环，也无需把生物数据交给应用（私钥在安全芯片）。
 *
 * 注册参数强制：authenticatorAttachment: 'platform' + userVerification: 'required'
 *   → 必须本人生物 / 系统 PIN，不接受 USB Key 兜底、不接受"轻触即过"。
 *
 * 验签用 @simplewebauthn/server（CBOR/COSE/签名全包办），RP ID 固定本地域。
 * 本模块把「原生调用」和「验签」都通过 deps 注入，便于单测。
 */
'use strict';

const crypto = require('node:crypto');

const RP_ID = 'planquest.local';
const RP_NAME = 'PlanQuest';
const CHALLENGE_BYTES = 32;
const USER_VERIFICATION = 'required';

function str(v) { return String(v == null ? '' : v); }
function b64url(buf) { return Buffer.from(buf).toString('base64url'); }
function fromB64url(s) { return Buffer.from(str(s), 'base64url'); }
function randomChallenge(deps) {
  const rnd = deps && deps.randomBytes;
  const b = typeof rnd === 'function' ? rnd(CHALLENGE_BYTES) : crypto.randomBytes(CHALLENGE_BYTES);
  return Buffer.from(b);
}

function isAvailable(native) {
  const n = native || (() => { try { return require('@clerk/electron-passkeys'); } catch (_) { return null; } })();
  if (!n || typeof n.isAvailable !== 'function') return false;
  try { return !!n.isAvailable(); } catch (_) { return false; }
}

function capabilities(native) {
  const n = native || (() => { try { return require('@clerk/electron-passkeys'); } catch (_) { return null; } })();
  if (!n || typeof n.capabilities !== 'function') return { platformAuthenticator: false, securityKeys: false };
  try { return n.capabilities() || {}; } catch (_) { return {}; }
}

/* 注册选项：严格平台认证器 + 本人验证 */
function registrationOptions(challenge, userId, userName, deps) {
  const ch = challenge || randomChallenge(deps);
  return {
    rp: { id: RP_ID, name: RP_NAME },
    user: {
      id: Buffer.from(userId || crypto.randomBytes(16)),
      name: str(userName || 'planquest-user'),
      displayName: str(userName || 'PlanQuest 用户'),
    },
    challenge: Buffer.from(ch),
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
    authenticatorSelection: {
      authenticatorAttachment: 'platform',  // 只要设备自带认证器
      userVerification: USER_VERIFICATION,  // 必须本人生物 / PIN
      residentKey: 'preferred',
    },
    timeout: 60000,
    attestation: 'none', // 不收集设备序列号，保护隐私
    _challengeB64: b64url(ch),
  };
}

/* 认证选项：只允许已注册的凭证，强制本人验证 */
function authenticationOptions(challenge, credentialId, deps) {
  const ch = challenge || randomChallenge(deps);
  return {
    rpId: RP_ID,
    challenge: Buffer.from(ch),
    allowCredentials: [{ type: 'public-key', id: fromB64url(credentialId) }],
    userVerification: USER_VERIFICATION,
    timeout: 60000,
    _challengeB64: b64url(ch),
  };
}

/* 把选项转成 @clerk/electron-passkeys 要的 JSON（二进制字段 base64url） */
function toNativeJSON(opts) {
  const o = { ...opts };
  if (o.user && Buffer.isBuffer(o.user.id)) o.user.id = b64url(o.user.id);
  if (Buffer.isBuffer(o.challenge)) o.challenge = b64url(o.challenge);
  if (Array.isArray(o.allowCredentials)) {
    o.allowCredentials = o.allowCredentials.map((c) => ({
      ...c, id: Buffer.isBuffer(c.id) ? b64url(c.id) : c.id,
    }));
  }
  delete o._challengeB64;
  return o;
}

/* 原生模块返回的是 JSON 字符串（Rust napi 侧 serde_json::json!.to_string()），
 * 单测注入的假模块可能直接给对象 —— 两种都吃，避免把整个信封串当成 credential。 */
function parseEnvelope(raw) {
  if (raw == null) return { ok: false, error: { message: '原生 passkey 没有返回任何内容' } };
  let r = raw;
  if (typeof r === 'string') {
    try { r = JSON.parse(r); } catch (_) { return { ok: false, error: { message: '原生 passkey 返回值不是合法 JSON' } }; }
  }
  if (!r || typeof r !== 'object') return { ok: false, error: { message: '原生 passkey 返回值格式不对' } };
  if (r.ok === false) return { ok: false, error: r.error || { message: '操作被取消或失败' } };
  return { ok: true, payload: r };
}

/* 调原生创建凭证（windowHandle 由主进程 BrowserWindow.getNativeWindowHandle() 提供） */
async function createCredential(native, windowHandle, opts) {
  const n = native || require('@clerk/electron-passkeys');
  if (!n || typeof n.createCredential !== 'function') return { ok: false, error: { message: '原生 passkey 模块不可用' } };
  const raw = await n.createCredential(Buffer.from(windowHandle), JSON.stringify(toNativeJSON(opts)));
  const env = parseEnvelope(raw);
  if (!env.ok) return env;
  return { ok: true, credential: env.payload.credential || env.payload.assertion || env.payload };
}

/* 调原生取断言 */
async function getCredential(native, windowHandle, opts) {
  const n = native || require('@clerk/electron-passkeys');
  if (!n || typeof n.getCredential !== 'function') return { ok: false, error: { message: '原生 passkey 模块不可用' } };
  const raw = await n.getCredential(Buffer.from(windowHandle), JSON.stringify(toNativeJSON(opts)));
  const env = parseEnvelope(raw);
  if (!env.ok) return env;
  return { ok: true, assertion: env.payload.assertion || env.payload.credential || env.payload };
}

/* 验签：注入 @simplewebauthn/server 的验证函数。expectedChallenge 用 b64url 形式。 */
async function verifyRegistration(server, response, expectedChallenge, deps) {
  const s = server || require('@simplewebauthn/server');
  const verify = deps && deps.verifyRegistration ? deps.verifyRegistration : s.verifyRegistrationResponse;
  return verify({
    response,
    expectedChallenge: expectedChallenge,
    expectedOrigin: 'https://' + RP_ID,
    expectedRPID: RP_ID,
    requireUserVerification: true,
  });
}

async function verifyAuthentication(server, response, expectedChallenge, credential, deps) {
  const s = server || require('@simplewebauthn/server');
  const verify = deps && deps.verifyAuthentication ? deps.verifyAuthentication : s.verifyAuthenticationResponse;
  return verify({
    response,
    expectedChallenge: expectedChallenge,
    expectedOrigin: 'https://' + RP_ID,
    expectedRPID: RP_ID,
    requireUserVerification: true,
    credential: credential, // { id: base64url, publicKey: Uint8Array, counter, transports }
  });
}

module.exports = {
  RP_ID, RP_NAME, CHALLENGE_BYTES, USER_VERIFICATION,
  b64url, fromB64url, randomChallenge, parseEnvelope,
  isAvailable, capabilities,
  registrationOptions, authenticationOptions, toNativeJSON,
  createCredential, getCredential,
  verifyRegistration, verifyAuthentication,
};

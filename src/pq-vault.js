/* PlanQuest · 本地加密 vault（零知识）
 *
 * 整份 data.json 用 AES-256-GCM 加密，密钥 KEK 由主密码经 Argon2id 派生。
 * KEK 由 OS Keychain / Credential Manager（Electron safeStorage）包裹后落盘，
 * 解锁仍需 WebAuthn 平台认证器或主密码 —— keychain 只是让「同一台设备」免重复派生。
 *
 * 找回（不靠任何通信通道）：
 *   本机：主密码 / WebAuthn(userVerification) → 解 KEK → 解密
 *   换机：恢复码(1/10) + TOTP 当前码 → 重建 KEK → 重新注册 Passkey
 *   都没有：数据本来就在本机加密，丢了解不开（特性，不是 bug）
 *
 * 本文件不读文件、不碰 DOM、不依赖 Electron；所有外部能力（argon2、safeStorage、随机源、时钟）
 * 都通过 deps 注入，便于单测与三端复用。
 */
'use strict';

const crypto = require('node:crypto');

/* Argon2id 默认用纯 JS 实现（@noble/hashes），避免原生模块在 Electron 里要 Visual Studio 编译。
 * 单测可注入原生 argon2 适配器（hash/verify 接口），生产走纯 JS。 */
function jsArgon2() {
  const { argon2id } = require('@noble/hashes/argon2');
  return {
    argon2id: 2,
    /* 返回 raw 32 字节；与原生 argon2.hash(raw:true) 行为一致 */
    hash: async (pw, opts) => {
      const key = argon2id(Buffer.from(String(pw), 'utf8'), opts.salt, {
        t: opts.timeCost, m: opts.memoryCost, p: opts.parallelism, dkLen: opts.hashLength || 32,
      });
      return Buffer.from(key);
    },
  };
}

const VAULT_VERSION = 1;
const ARGON2_PARAMS = Object.freeze({ memoryCost: 65536, timeCost: 3, parallelism: 1, hashLength: 32 });
const RECOVERY_COUNT = 10;
const TOTP_DIGITS = 6;
const TOTP_PERIOD = 30;
const TOTP_WINDOW = 1;    // 允许前后各 1 个时间窗（±30 秒）
const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 去掉易混淆 0/O/1/I

function str(v) { return String(v == null ? '' : v); }
function num(v) { const n = Number(v); return isFinite(n) ? n : 0; }
function randomBytes(n, deps) {
  const rnd = deps && deps.randomBytes;
  const b = typeof rnd === 'function' ? rnd(n) : crypto.randomBytes(n);
  return Buffer.from(b);
}
function nowOf(deps) {
  return typeof deps === 'object' && typeof deps.now === 'function' ? num(deps.now()) : Date.now();
}

/* ---------- Argon2id 派生 KEK ---------- */
async function deriveKEK(password, salt, deps) {
  const argon2 = deps && deps.argon2 ? deps.argon2 : jsArgon2();
  const params = (deps && deps.argon2Params) || ARGON2_PARAMS;
  const hash = await argon2.hash(str(password), {
    type: argon2.argon2id,
    salt: Buffer.from(salt),
    memoryCost: params.memoryCost,
    timeCost: params.timeCost,
    parallelism: params.parallelism,
    hashLength: params.hashLength,
    raw: true,
  });
  return Buffer.from(hash);
}

/* ---------- AES-256-GCM 加解密 ---------- */
function seal(plainText, kek, deps) {
  const iv = randomBytes(12, deps);
  const cipher = crypto.createCipheriv('aes-256-gcm', kek, iv);
  const enc = Buffer.concat([cipher.update(Buffer.from(str(plainText), 'utf8')), cipher.final()]);
  return { iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: enc.toString('base64') };
}

function open(sealed, kek) {
  if (!sealed || !sealed.iv || !sealed.tag || !sealed.data) throw new Error('vault 密文格式不对');
  const iv = Buffer.from(sealed.iv, 'base64');
  const tag = Buffer.from(sealed.tag, 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', kek, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(Buffer.from(sealed.data, 'base64')), decipher.final()]).toString('utf8');
}

/* ---------- KEK 的 OS Keychain 包裹 ---------- */
function wrapKEK(kek, deps) {
  const ss = deps && deps.safeStorage;
  if (!ss) return { wrapped: '', method: 'none' }; // 无 keychain：每次都输主密码
  const wrapped = ss.encryptString(kek.toString('base64'));
  const buf = Buffer.isBuffer(wrapped) ? wrapped : Buffer.from(String(wrapped), 'base64');
  return { wrapped: buf.toString('base64'), method: 'os-keychain' };
}

function unwrapKEK(vault, deps) {
  const w = vault && vault.wrappedKEK;
  if (!w || !w.wrapped) return null;
  const ss = deps && deps.safeStorage;
  if (!ss || w.method !== 'os-keychain') return null;
  const raw = ss.decryptString(Buffer.from(w.wrapped, 'base64'));
  return Buffer.from(String(raw), 'base64');
}

/* ---------- 一次性恢复码 ---------- */
function genRecoveryCodes(deps, count) {
  const n = num(count) || RECOVERY_COUNT;
  const codes = [];
  for (let i = 0; i < n; i++) {
    let s = '';
    const b = randomBytes(12, deps);
    for (let j = 0; j < 12; j++) s += RECOVERY_ALPHABET[b[j] % RECOVERY_ALPHABET.length];
    codes.push(s.slice(0, 4) + '-' + s.slice(4, 8) + '-' + s.slice(8, 12));
  }
  return codes;
}

async function hashRecoveryCode(code, salt, deps) {
  const argon2 = deps && deps.argon2 ? deps.argon2 : jsArgon2();
  const params = (deps && deps.argon2Params) || ARGON2_PARAMS;
  const h = await argon2.hash(str(code).replace(/[^A-Z0-9]/gi, '').toUpperCase(), {
    type: argon2.argon2id, salt: Buffer.from(salt),
    memoryCost: params.memoryCost, timeCost: params.timeCost,
    parallelism: params.parallelism, hashLength: 32, raw: true,
  });
  return Buffer.from(h).toString('base64');
}

/* 用掉一张：命中则置 null（销毁），返回 {ok, index} */
async function useRecoveryCode(vault, code, deps) {
  const salt = Buffer.from((vault && vault.recovery && vault.recovery.salt) || '', 'base64');
  if (!salt.length) return { ok: false, reason: 'vault 没有恢复码盐' };
  const target = await hashRecoveryCode(code, salt, deps);
  const list = (vault.recovery && Array.isArray(vault.recovery.codes)) ? vault.recovery.codes : [];
  const a = Buffer.from(target, 'base64');
  for (let i = 0; i < list.length; i++) {
    const h = list[i];
    if (!h) continue;
    const b = Buffer.from(h, 'base64');
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      list[i] = null; // 用掉即销毁
      return { ok: true, index: i };
    }
  }
  return { ok: false, reason: '恢复码不对' };
}

/* ---------- TOTP（RFC 6238）---------- */
function base32Decode(s) {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '', out = Buffer.alloc(0);
  const clean = str(s).toUpperCase().replace(/=+$/, '').replace(/[^A-Z2-7]/g, '');
  for (const ch of clean) {
    const v = A.indexOf(ch);
    if (v < 0) continue;
    bits += v.toString(2).padStart(5, '0');
    while (bits.length >= 8) {
      const byte = parseInt(bits.slice(0, 8), 2);
      out = Buffer.concat([out, Buffer.from([byte])]);
      bits = bits.slice(8);
    }
  }
  return out;
}

function base32Encode(buf) {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '', out = '';
  for (const b of buf) bits += b.toString(2).padStart(8, '0');
  for (let i = 0; i < bits.length; i += 5) {
    out += A[parseInt(bits.slice(i, i + 5).padEnd(5, '0'), 2)];
  }
  return out;
}

function totpAt(secret, counter, digits) {
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  buf.writeUInt32BE(counter >>> 0, 4);
  const hmac = crypto.createHmac('sha1', base32Decode(secret)).update(buf).digest();
  const off = hmac[hmac.length - 1] & 0x0f;
  const code = (hmac.readUInt32BE(off) & 0x7fffffff) % Math.pow(10, digits || TOTP_DIGITS);
  return String(code).padStart(digits || TOTP_DIGITS, '0');
}

function totpNow(secret, deps) {
  const counter = Math.floor(nowOf(deps) / 1000 / TOTP_PERIOD);
  return totpAt(secret, counter, TOTP_DIGITS);
}

function verifyTOTP(secret, code, deps) {
  const target = str(code).trim();
  if (!/^\d{6}$/.test(target)) return { ok: false };
  const counter = Math.floor(nowOf(deps) / 1000 / TOTP_PERIOD);
  for (let d = -TOTP_WINDOW; d <= TOTP_WINDOW; d++) {
    if (totpAt(secret, counter + d, TOTP_DIGITS) === target) return { ok: true, drift: d };
  }
  return { ok: false };
}

function genTOTPSecret(deps) {
  return base32Encode(randomBytes(20, deps));
}

/* ---------- 顶层：创建 / 解锁 / 换机重建 ---------- */
async function createVault(plainData, password, deps) {
  const salt = randomBytes(16, deps);
  const kek = await deriveKEK(password, salt, deps);
  const recoverySalt = randomBytes(16, deps);
  const codes = genRecoveryCodes(deps, RECOVERY_COUNT);
  const codeHashes = [];
  for (const c of codes) codeHashes.push(await hashRecoveryCode(c, recoverySalt, deps));
  const wrapped = wrapKEK(kek, deps);
  /* 第一张恢复码额外派生一份 KEK 封套：换机时凭恢复码+TOTP 就能取出 KEK 解密，
   * 这是「整份数据加密」还能换机找回的关键。用掉这张后封套随即作废。 */
  const recoveryKEK = await deriveKEK(codes[0], recoverySalt, deps);
  const recoveryWrap = seal(kek.toString('base64'), recoveryKEK, deps);
  const vault = {
    v: VAULT_VERSION,
    kdf: { alg: 'argon2id', salt: salt.toString('base64'), ...((deps && deps.argon2Params) || ARGON2_PARAMS) },
    wrappedKEK: wrapped,
    enc: seal(typeof plainData === 'string' ? plainData : JSON.stringify(plainData || {}), kek, deps),
    recovery: { salt: recoverySalt.toString('base64'), codes: codeHashes, kekWrap: recoveryWrap },
    totp: { secret: genTOTPSecret(deps), period: TOTP_PERIOD, digits: TOTP_DIGITS },
    passkey: null,
    createdAt: nowOf(deps),
  };
  return { vault, recoveryCodes: codes, totpSecret: vault.totp.secret, kek };
}

async function unlockWithPassword(vault, password, deps) {
  const salt = Buffer.from((vault && vault.kdf && vault.kdf.salt) || '', 'base64');
  if (!salt.length) throw new Error('vault 缺少 KDF 盐');
  const kek = await deriveKEK(password, salt, deps);
  const json = open(vault.enc, kek);
  return { kek, data: JSON.parse(json) };
}

async function unlockWithOS(vault, deps) {
  const kek = unwrapKEK(vault, deps);
  if (!kek) throw new Error('本机没有可用的 KEK 包裹，请用主密码或恢复码');
  const json = open(vault.enc, kek);
  return { kek, data: JSON.parse(json) };
}

/* 换机重建：验 TOTP + 恢复码封套取出 KEK → 解密 → 用新主密码重新加密。
 * 只有「第一张恢复码」带 KEK 封套，且用掉即销毁，所以换机机会只有一次。 */
async function rekeyWithRecovery(vault, recoveryCode, totpCode, newPassword, deps) {
  if (!verifyTOTP(vault.totp.secret, totpCode, deps).ok) return { ok: false, reason: 'TOTP 验证码不对' };
  const salt = Buffer.from((vault.recovery && vault.recovery.salt) || '', 'base64');
  const wrap = vault.recovery && vault.recovery.kekWrap;
  if (!wrap) return { ok: false, reason: '这份 vault 没有换机封套' };
  /* 第一张恢复码开的是 KEK 封套；其余恢复码只能在本机解锁后使用 */
  const recoveryKEK = await deriveKEK(recoveryCode, salt, deps);
  let kekB64;
  try { kekB64 = open(wrap, recoveryKEK); } catch (_) {
    return { ok: false, reason: '恢复码不对，或这张码不带换机封套' };
  }
  const kek = Buffer.from(kekB64, 'base64');
  let data;
  try { data = JSON.parse(open(vault.enc, kek)); } catch (_) {
    return { ok: false, reason: '解密失败，vault 可能已损坏' };
  }
  /* 用掉第一张码：从 codes 里删掉它的哈希 */
  const target = await hashRecoveryCode(recoveryCode, salt, deps);
  const codes = vault.recovery.codes || [];
  const idx = codes.findIndex((h) => h && h === target);
  if (idx >= 0) codes[idx] = null;
  const fresh = await createVault(data, newPassword, deps);
  return { ok: true, vault: fresh.vault, recoveryCodes: fresh.recoveryCodes, totpSecret: fresh.totpSecret, data };
}

module.exports = {
  VAULT_VERSION, ARGON2_PARAMS, RECOVERY_COUNT, TOTP_DIGITS, TOTP_PERIOD,
  deriveKEK, seal, open, wrapKEK, unwrapKEK,
  genRecoveryCodes, hashRecoveryCode, useRecoveryCode,
  base32Encode, base32Decode, totpAt, totpNow, verifyTOTP, genTOTPSecret,
  createVault, unlockWithPassword, unlockWithOS, rekeyWithRecovery,
};

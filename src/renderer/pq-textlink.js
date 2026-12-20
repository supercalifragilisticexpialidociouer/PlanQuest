/* pq-textlink.js —— 「在planquest中打开XXXX」纯文本链接（五端 UMD 同源）
 *
 * 目标：把「计划 / 海报 / 名片 / 匹配码」打包成一段可以在微信里直接发的纯文本，
 * 对方复制后回到 PlanQuest，在任何输入框粘贴都能被识别、预览、导入。
 *
 * 版本化（2026-12-12 起，避免以后加字段变成破坏性变更）：
 *   旧：在planquest中打开PQ1:<base64url(JSON)>       —— 无 ver 字段，按 v1 解码
 *   新：在planquest中打开PQ2:<base64url(JSON)>       —— 载荷里带 ver:2，按 v2 解码
 *   解析时先读标签，再读载荷 ver，按版本分派不同解码函数；未知版本一律拒绝，
 *   绝不把新版本数据塞进旧解码器。旧 PQ1 链接永久按 v1 路径解析。
 *   注意：`v` 字段在历史载荷里被 poster-card / account 当作卡片版本、被 bond
 *   当作认识途径，因此链路版本字段另起 `ver`，避免污染旧字段语义。
 *
 * 载荷结构：{ ver:2, k:'plan'|'poster'|..., ... }
 *   plan   : { ps:[<计划对象>] }        普通 / 契约 / 阶段计划都走这里
 *   poster : { s:<摘要>, d:<日期> }
 *   bond   : { u,a,c,v }                v 仍是「认识途径」，不是链路版本
 *   poster-card / account : 自带 v:1 卡片版本，链路版本仍是 ver
 *
 * 隐私：只装用户主动点「复制链接」的那一份内容；不夹带守护名单、
 * 密码、里程明细、房间/军团码。海报沿用 PQShare 的勾选口径。
 */
(function (root, factory) {
  var mod = factory();
  if (typeof module === 'object' && module.exports) module.exports = mod;
  if (root) root.PQTextLink = mod;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  'use strict';

  var PREFIX = '在planquest中打开';
  var VERSION = 2;
  var TAG_V1 = 'PQ1:';
  var TAG = 'PQ2:';
  var RE = /在planquest中打开\s*(PQ[12]:[A-Za-z0-9_\-]+)/g;

  /* ---------- UTF-8 base64url（不依赖 btoa 的中文安全实现） ---------- */
  function utf8Bytes(str) {
    var s = String(str), out = [], i, c;
    for (i = 0; i < s.length; i++) {
      c = s.charCodeAt(i);
      if (c < 0x80) out.push(c);
      else if (c < 0x800) { out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f)); }
      else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
        var c2 = s.charCodeAt(++i);
        if (c2 >= 0xdc00 && c2 <= 0xdfff) {
          var cp = 0x10000 + ((c - 0xd800) << 10) + (c2 - 0xdc00);
          out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
        } else out.push(0xef, 0xbf, 0xbd);
      } else if (c >= 0xd800 && c <= 0xdfff) out.push(0xef, 0xbf, 0xbd);
      else out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
    }
    return out;
  }
  function bytesUtf8(bytes) {
    var out = '', i;
    for (i = 0; i < bytes.length;) {
      var b = bytes[i++];
      if (b < 0x80) out += String.fromCharCode(b);
      else if (b < 0xe0) out += String.fromCharCode(((b & 0x1f) << 6) | (bytes[i++] & 0x3f));
      else if (b < 0xf0) out += String.fromCharCode(((b & 0x0f) << 12) | ((bytes[i++] & 0x3f) << 6) | (bytes[i++] & 0x3f));
      else {
        var cp = ((b & 0x07) << 18) | ((bytes[i++] & 0x3f) << 12) | ((bytes[i++] & 0x3f) << 6) | (bytes[i++] & 0x3f);
        cp -= 0x10000;
        out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
      }
    }
    return out;
  }
  var B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  function b64encode(bytes) {
    var out = '', i;
    for (i = 0; i < bytes.length; i += 3) {
      var a = bytes[i], b = bytes[i + 1], c = bytes[i + 2];
      out += B64.charAt(a >> 2);
      out += B64.charAt(((a & 3) << 4) | ((b == null ? 0 : b) >> 4));
      out += b == null ? '=' : B64.charAt(((b & 15) << 2) | ((c == null ? 0 : c) >> 6));
      out += c == null ? '=' : B64.charAt(c & 63);
    }
    return out;
  }
  function b64decode(str) {
    var s = String(str).replace(/=/g, ''), out = [], i, n = s.length;
    for (i = 0; i < n; i += 4) {
      var a = B64.indexOf(s.charAt(i));
      var b = i + 1 < n ? B64.indexOf(s.charAt(i + 1)) : -1;
      var c = i + 2 < n ? B64.indexOf(s.charAt(i + 2)) : -1;
      var d = i + 3 < n ? B64.indexOf(s.charAt(i + 3)) : -1;
      if (a < 0 || b < 0) break;
      out.push(((a << 2) | (b >> 4)) & 255);
      if (c >= 0) out.push(((b << 4) | (c >> 2)) & 255);
      if (d >= 0) out.push(((c << 6) | d) & 255);
    }
    return out;
  }

  function cleanForWire(obj, ver) {
    var out = {};
    Object.keys(obj || {}).forEach(function (k) {
      if (k.charAt(0) === '_' || k === 'ver') return;
      out[k] = obj[k];
    });
    if (ver !== 1) out.ver = ver;
    return out;
  }
  function encodePayload(obj, ver) {
    var v = Number(ver) || VERSION;
    var wire = cleanForWire(obj, v);
    var json = JSON.stringify(wire);
    var b64 = b64encode(utf8Bytes(json)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    return PREFIX + (v === 1 ? TAG_V1 : TAG) + b64;
  }

  /* ---------- 版本分派：新版本永远走新解码函数 ---------- */
  function decodeV1(obj) {
    var out = {};
    Object.keys(obj || {}).forEach(function (k) { out[k] = obj[k]; });
    out._ver = 1;
    return out;
  }
  function decodeV2(obj) {
    /* v2 字段布局与 v1 相同，但链路版本显式落在 ver 上。
       以后布局变化只改这里，v1 路径永久保持原样。 */
    var out = {};
    Object.keys(obj || {}).forEach(function (k) { out[k] = obj[k]; });
    out.ver = VERSION;
    out._ver = VERSION;
    return out;
  }
  function decodeByVersion(obj, ver) {
    if (ver === 1) return decodeV1(obj);
    if (ver === 2) return decodeV2(obj);
    return null; // 未知版本：拒绝，避免用旧解码器误读新数据
  }
  function versionOf(payload) {
    if (!payload || typeof payload !== 'object') return 0;
    if (payload._ver) return Number(payload._ver) || 0;
    if (payload.ver) return Number(payload.ver) || 0;
    return 1; // 历史 PQ1 载荷没有 ver
  }
  function decodeToken(token) {
    try {
      if (typeof token !== 'string') return null;
      var tag = token.indexOf(TAG_V1) === 0 ? TAG_V1 : (token.indexOf(TAG) === 0 ? TAG : '');
      if (!tag) return null;
      var b64 = token.slice(tag.length).replace(/-/g, '+').replace(/_/g, '/');
      while (b64.length % 4) b64 += '=';
      var obj = JSON.parse(bytesUtf8(b64decode(b64)));
      if (!obj || typeof obj !== 'object' || !obj.k) return null;
      var ver = Number(obj.ver) || (tag === TAG_V1 ? 1 : VERSION);
      if (tag === TAG_V1 && obj.ver && Number(obj.ver) !== 1) return null;
      if (tag === TAG && !obj.ver) ver = 1; // 容错：早期 PQ2 草稿
      return decodeByVersion(obj, ver);
    } catch (e) { return null; }
  }

  /* ---------- 生成（全部产出 v2 链接） ---------- */
  function planLink(plans) {
    var arr = Array.isArray(plans) ? plans : [plans];
    return encodePayload({ k: 'plan', ps: arr });
  }
  function bondLink(info) {
    info = info || {};
    return encodePayload({ k: 'bond', u: String(info.uid || '').slice(0, 40),
      a: String(info.alias || '搭子').slice(0, 12), c: String(info.code || '').slice(0, 16),
      v: String(info.via || 'room').slice(0, 12) });
  }
  function posterLink(info) {
    return encodePayload({ k: 'poster', t: String((info || {}).title || 'PlanQuest 打卡海报').slice(0, 60),
      d: String((info || {}).date || ''), s: String((info || {}).summary || '').slice(0, 600) });
  }
  function posterCardLink(info) {
    info = info || {};
    var room = info.room || null;
    return encodePayload({
      k: 'poster-card', v: 1,
      a: String(info.alias || '').slice(0, 16),
      sid: String(info.socialId || '').slice(0, 16),
      av: String(info.avatar || '').slice(0, 4),
      n: String(info.narrative || '').slice(0, 120),
      ns: String(info.narrativeSub || '').slice(0, 80),
      m: (Array.isArray(info.metrics) ? info.metrics : []).slice(0, 8).map(function (x) {
        return [String((x && x.label) || '').slice(0, 16), String((x && x.value) || '').slice(0, 20)];
      }),
      p: (Array.isArray(info.plans) ? info.plans : []).slice(0, 8).map(function (x) {
        return [String((x && x.title) || '').slice(0, 40), !!(x && x.done)];
      }),
      d: String(info.date || '').slice(0, 16),
      r: room ? { ip: String(room.ip || '').slice(0, 40), port: Number(room.port) || 48765,
        code: String(room.code || '').slice(0, 8) } : null,
      c: String(info.code || '').slice(0, 12),
      exp: Number(info.exp) || 0
    });
  }
  function accountLink(info) {
    info = info || {};
    return encodePayload({
      k: 'account', v: 1,
      u: String(info.uid || info.socialId || '').slice(0, 16),
      a: String(info.alias || '').slice(0, 16),
      av: String(info.avatar || '').slice(0, 4),
      c: String(info.code || '').slice(0, 12),
      bio: String(info.bio || '').slice(0, 60),
      exp: Number(info.exp) || 0
    });
  }
  function accountQrToken(info) {
    info = info || {};
    return encodePayload({ k: 'a', u: String(info.uid || info.socialId || '').slice(0, 16),
      c: String(info.code || '').slice(0, 12) });
  }
  function addUrl(info) {
    info = info || {};
    var base = 'https://planquest-pwa-v2.app.workbuddy.host/?sharecode=HSCOLDEJ5A';
    try { if (root && root.PQShare && root.PQShare.url) base = root.PQShare.url; } catch (e) {}
    var u = String(info.uid || info.socialId || '').slice(0, 16);
    var c = String(info.code || '').slice(0, 12);
    return base + (base.indexOf('?') < 0 ? '?' : '&') + 'pqadd=' + encodeURIComponent(u) + '.' + encodeURIComponent(c) + '&pv=' + VERSION;
  }
  function findAdd(text) {
    var s = String(text || '');
    var m = /[?&]pqadd=([^&#\s]+)/.exec(s);
    if (!m) return null;
    var raw = '';
    try { raw = decodeURIComponent(m[1]); } catch (e) { raw = m[1]; }
    var dot = raw.indexOf('.');
    var uid = dot > 0 ? raw.slice(0, dot) : raw;
    var code = dot > 0 ? raw.slice(dot + 1) : '';
    if (!uid) return null;
    var pv = /[?&]pv=(\d+)/.exec(s);
    return { uid: uid, code: code, version: pv ? (Number(pv[1]) || 1) : 1 };
  }

  /* ---------- 解析 ---------- */
  function findFirst(text) {
    var s = String(text || '');
    RE.lastIndex = 0;
    var m = RE.exec(s);
    if (!m) return null;
    var obj = decodeToken(m[1]);
    if (!obj) return null;
    return { token: m[1], index: m.index, length: m[0].length, payload: obj, version: obj._ver };
  }
  function findAll(text) {
    var s = String(text || ''), out = [], m;
    RE.lastIndex = 0;
    while ((m = RE.exec(s))) {
      var obj = decodeToken(m[1]);
      if (obj) out.push({ token: m[1], index: m.index, length: m[0].length, payload: obj, version: obj._ver });
    }
    return out;
  }
  function isLink(text) { return !!findFirst(text); }

  /* ---------- 摘要（按版本分派，给预览弹窗用） ---------- */
  function describeV1(payload) {
    if (!payload) return null;
    if (payload.k === 'plan') {
      var ps = Array.isArray(payload.ps) ? payload.ps : [];
      return { kind: 'plan', count: ps.length, titles: ps.map(function (p) { return String((p && p.title) || '未命名计划').slice(0, 30); }) };
    }
    if (payload.k === 'bond') {
      return { kind: 'bond', uid: String(payload.u || ''), alias: String(payload.a || '搭子'),
        code: String(payload.c || ''), via: String(payload.v || 'room') };
    }
    if (payload.k === 'poster') {
      return { kind: 'poster', title: String(payload.t || 'PlanQuest 海报').slice(0, 60), date: String(payload.d || ''), summary: String(payload.s || '') };
    }
    if (payload.k === 'poster-card') {
      return { kind: 'poster-card', alias: String(payload.a || ''), socialId: String(payload.sid || ''),
        avatar: String(payload.av || ''), narrative: String(payload.n || ''), narrativeSub: String(payload.ns || ''),
        metrics: Array.isArray(payload.m) ? payload.m : [], plans: Array.isArray(payload.p) ? payload.p : [],
        date: String(payload.d || ''), room: payload.r || null, code: String(payload.c || ''), exp: Number(payload.exp) || 0 };
    }
    if (payload.k === 'account' || payload.k === 'a') {
      return { kind: 'account', uid: String(payload.u || ''), alias: String(payload.a || ''),
        avatar: String(payload.av || ''), code: String(payload.c || ''), bio: String(payload.bio || ''),
        exp: Number(payload.exp) || 0 };
    }
    return null;
  }
  function describeV2(payload) {
    /* v2 与 v1 字段兼容；版本化入口保留，后续字段改名只在这里迁移。 */
    var d = describeV1(payload);
    if (d) d.version = 2;
    return d;
  }
  function describe(payload) {
    var ver = versionOf(payload);
    if (ver === 1) return describeV1(payload);
    if (ver === 2) return describeV2(payload);
    return null;
  }

  return {
    PREFIX: PREFIX, TAG: TAG, TAG_V1: TAG_V1, VERSION: VERSION, RE: RE,
    planLink: planLink, posterLink: posterLink, posterCardLink: posterCardLink,
    bondLink: bondLink, accountLink: accountLink, accountQrToken: accountQrToken,
    addUrl: addUrl, findAdd: findAdd,
    findFirst: findFirst, findAll: findAll, isLink: isLink,
    decodeToken: decodeToken, describe: describe, versionOf: versionOf,
    encodePayload: encodePayload,
  };
});

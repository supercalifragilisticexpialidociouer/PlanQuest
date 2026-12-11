/* pq-textlink.js —— 「在planquest中打开XXXX」纯文本链接（三端 UMD 同源）
 *
 * 目标：把「计划 / 海报」打包成一段可以在微信里直接发的纯文本，
 * 对方复制后回到 PlanQuest，在任何输入框粘贴都能被识别、预览、导入。
 *
 * 格式（全部可读、不依赖网络、不含账号）：
 *   在planquest中打开PQ1:<base64url(JSON)>
 * 其中 PQ1 是载荷版本；base64url 用 UTF-8 字节，去掉 = 号并替换 +/ 为 -_。
 * 载荷结构：{ k: 'plan'|'poster', t: <标题>, ... }
 *   plan   : { p: <单个计划对象> }  或 { ps: [<计划对象>] }
 *   poster : { s: <海报文字摘要>, d: <日期>, ... }
 *
 * 隐私：只装用户主动点「复制链接」的那一份内容；不夹带守护名单、
 * 密码、里程明细、房间/军团码。海报沿用 PQShare 的勾选口径，本模块
 * 只接收已经过滤好的展示字段。
 */
(function (root, factory) {
  var mod = factory();
  if (typeof module === 'object' && module.exports) module.exports = mod;
  if (root) root.PQTextLink = mod;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  'use strict';

  var PREFIX = '在planquest中打开';
  var TAG = 'PQ1:';
  var RE = /在planquest中打开\s*(PQ1:[A-Za-z0-9_\-]+)/g;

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
    /* 先去掉 padding 再按 4 字节一组解；每组末尾缺几位就少输出几个字节，
       不能补全成长度 4，否则会在 JSON 后面拼出 \0 导致 JSON.parse 失败。 */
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
  function encodePayload(obj) {
    var json = JSON.stringify(obj);
    var b64 = b64encode(utf8Bytes(json)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    return PREFIX + TAG + b64;
  }
  function decodeToken(token) {
    try {
      if (typeof token !== 'string' || token.indexOf(TAG) !== 0) return null;
      var b64 = token.slice(TAG.length).replace(/-/g, '+').replace(/_/g, '/');
      while (b64.length % 4) b64 += '=';
      var obj = JSON.parse(bytesUtf8(b64decode(b64)));
      if (!obj || typeof obj !== 'object' || !obj.k) return null;
      return obj;
    } catch (e) { return null; }
  }

  /* ---------- 生成 ---------- */
  function planLink(plans) {
    var arr = Array.isArray(plans) ? plans : [plans];
    return encodePayload({ k: 'plan', ps: arr });
  }
  /* 结缘匹配码：把「我的 uid + 昵称 + 一次性码 + 认识途径(默认自习室)」打包成文本链接。
     码本身是点对点发给信任的人的（和发计划链接一样），不是搜索陌生人。 */
  function bondLink(info) {
    info = info || {};
    return encodePayload({ k: 'bond', u: String(info.uid || '').slice(0, 40),
      a: String(info.alias || '搭子').slice(0, 12), c: String(info.code || '').slice(0, 16),
      v: String(info.via || 'room').slice(0, 12) });
  }
  function posterLink(info) {
    return encodePayload({ k: 'poster', t: String(info.title || 'PlanQuest 打卡海报').slice(0, 60),
      d: String(info.date || ''), s: String(info.summary || '').slice(0, 600) });
  }
  /* 打卡海报「卡」：把已经渲染好的海报数据整包带走。
     对方粘贴回 App → 原样渲染出这张海报，并拿到加入自习房 / 加好友所需字段。
     只带对方主动勾选并画进图片的内容，不夹带任何没出现在海报上的私隐。 */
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
  /* 账号名片：分享自己的账号。对方扫码 / 粘贴后直接发起加好友（via=poster）。 */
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

  /* 二维码专用紧凑账号码：只带 uid + 一次性码，保证塞得进 v4 二维码（<80 字节） */
  function accountQrToken(info) {
    info = info || {};
    return encodePayload({ k: 'a', u: String(info.uid || info.socialId || '').slice(0, 16),
      c: String(info.code || '').slice(0, 12) });
  }
  /* 扫码用短链：二维码容量有限，只带 uid + code，扫开网页即弹加好友卡片。
     不带昵称、不带房间码 —— 那些走文本链接（粘贴回 App）即可。 */
  function addUrl(info) {
    info = info || {};
    var base = 'https://planquest-pwa.app.workbuddy.host';
    try { if (root && root.PQShare && root.PQShare.url) base = root.PQShare.url; } catch (e) {}
    var u = String(info.uid || info.socialId || '').slice(0, 16);
    var c = String(info.code || '').slice(0, 12);
    return base + '/?pqadd=' + encodeURIComponent(u) + '.' + encodeURIComponent(c);
  }
  /* 解析扫码链接 /?pqadd=UID.CODE */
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
    return { uid: uid, code: code };
  }

  /* ---------- 解析 ---------- */
  function findFirst(text) {
    var s = String(text || '');
    RE.lastIndex = 0;
    var m = RE.exec(s);
    if (!m) return null;
    var obj = decodeToken(m[1]);
    if (!obj) return null;
    return { token: m[1], index: m.index, length: m[0].length, payload: obj };
  }
  function findAll(text) {
    var s = String(text || ''), out = [], m;
    RE.lastIndex = 0;
    while ((m = RE.exec(s))) {
      var obj = decodeToken(m[1]);
      if (obj) out.push({ token: m[1], index: m.index, length: m[0].length, payload: obj });
    }
    return out;
  }
  function isLink(text) { return !!findFirst(text); }

  /* ---------- 摘要（给预览弹窗用） ---------- */
  function describe(payload) {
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

  return {
    PREFIX: PREFIX, TAG: TAG, RE: RE,
    planLink: planLink, posterLink: posterLink, posterCardLink: posterCardLink,
    bondLink: bondLink, accountLink: accountLink, accountQrToken: accountQrToken,
    addUrl: addUrl, findAdd: findAdd,
    findFirst: findFirst, findAll: findAll, isLink: isLink,
    decodeToken: decodeToken, describe: describe,
    encodePayload: encodePayload,
  };
});

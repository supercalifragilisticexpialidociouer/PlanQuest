/* PlanQuest Companion 文件 .pqc —— 二进制 + JSON 混合格式（桌面 / 网页 / 安卓同源）
 * 布局：PQC(3B) | version(uint32 LE) | headerLen(uint32 LE) | JSON头 | 压缩Payload | PQC_END(7B)
 * 旧版 .pqpet（PQPET / PQPET_END）仍可导入；新导出一律 .pqc。
 * 页面不展示实现细节；这里只管打包 / 解包 / 校验。
 */
(function (root, factory) {
  'use strict';
  var api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.PQPet = api;
})(typeof window !== 'undefined' ? window : this, function (root) {
  'use strict';

  var MAGIC = 'PQC';
  var FOOTER = 'PQC_END';
  var OLD_MAGIC = 'PQPET';
  var OLD_FOOTER = 'PQPET_END';
  var VERSION = 1;
  var enc = new TextEncoder();
  var dec = new TextDecoder();

  /* ---------------- 纯 JS SHA-256（不依赖安全上下文，三端一致） ---------------- */
  var K = new Uint32Array([
    0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
    0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
    0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
    0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
    0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
    0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
    0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
    0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2,
  ]);
  function rotr(x, n) { return (x >>> n) | (x << (32 - n)); }
  function sha256Hex(bytes) {
    var h = new Uint32Array([0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19]);
    var len = bytes.length;
    var bitLenHi = Math.floor(len / 0x20000000);
    var bitLenLo = (len << 3) >>> 0;
    var pad = len + 9;
    pad = Math.ceil(pad / 64) * 64;
    var msg = new Uint8Array(pad);
    msg.set(bytes); msg[len] = 0x80;
    var dv = new DataView(msg.buffer);
    dv.setUint32(pad - 8, bitLenHi, false);
    dv.setUint32(pad - 4, bitLenLo, false);
    var w = new Uint32Array(64);
    for (var i = 0; i < pad; i += 64) {
      for (var t = 0; t < 16; t++) w[t] = dv.getUint32(i + t * 4, false);
      for (var j = 16; j < 64; j++) {
        var s0 = rotr(w[j-15],7) ^ rotr(w[j-15],18) ^ (w[j-15] >>> 3);
        var s1 = rotr(w[j-2],17) ^ rotr(w[j-2],19) ^ (w[j-2] >>> 10);
        w[j] = (w[j-16] + s0 + w[j-7] + s1) >>> 0;
      }
      var a=h[0],b=h[1],c=h[2],d=h[3],e=h[4],f=h[5],g=h[6],hh=h[7];
      for (var k = 0; k < 64; k++) {
        var S1 = rotr(e,6) ^ rotr(e,11) ^ rotr(e,25);
        var ch = (e & f) ^ ((~e) & g);
        var t1 = (hh + S1 + ch + K[k] + w[k]) >>> 0;
        var S0 = rotr(a,2) ^ rotr(a,13) ^ rotr(a,22);
        var maj = (a & b) ^ (a & c) ^ (b & c);
        var t2 = (S0 + maj) >>> 0;
        hh=g; g=f; f=e; e=(d+t1)>>>0; d=c; c=b; b=a; a=(t1+t2)>>>0;
      }
      h[0]=(h[0]+a)>>>0; h[1]=(h[1]+b)>>>0; h[2]=(h[2]+c)>>>0; h[3]=(h[3]+d)>>>0;
      h[4]=(h[4]+e)>>>0; h[5]=(h[5]+f)>>>0; h[6]=(h[6]+g)>>>0; h[7]=(h[7]+hh)>>>0;
    }
    var out = '';
    for (var q = 0; q < 8; q++) out += h[q].toString(16).padStart(8, '0');
    return out;
  }

  /* ---------------- gzip 压缩（不支持时原样存放，头部标注） ---------------- */
  function hasGzip() { return typeof root.CompressionStream === 'function' && typeof root.DecompressionStream === 'function' && typeof root.Response === 'function' && typeof root.Blob === 'function'; }
  async function gzipBytes(u8) {
    if (!hasGzip()) return u8;
    try {
      var cs = new root.CompressionStream('gzip');
      var ab = await new root.Response(new root.Blob([u8]).stream().pipeThrough(cs)).arrayBuffer();
      return new Uint8Array(ab);
    } catch (e) { return u8; }
  }
  async function gunzipBytes(u8) {
    if (!hasGzip()) return u8;
    try {
      var ds = new root.DecompressionStream('gzip');
      var ab = await new root.Response(new root.Blob([u8]).stream().pipeThrough(ds)).arrayBuffer();
      return new Uint8Array(ab);
    } catch (e) { return u8; }
  }

  function stripSig(header) {
    var h = {};
    Object.keys(header).forEach(function (k) { if (k !== 'signature') h[k] = header[k]; });
    return h;
  }
  function concatBytes(a, b) {
    var out = new Uint8Array(a.length + b.length); out.set(a); out.set(b, a.length); return out;
  }

  /* 打包：header(明文JSON) + payload(压缩) + 签名 */
  async function pack(header, payload) {
    var h = Object.assign({}, header || {});
    var payloadBytes = enc.encode(JSON.stringify(payload == null ? {} : payload));
    var compressed = await gzipBytes(payloadBytes);
    h.compression = hasGzip() ? 'gzip' : 'none';
    h.packedAt = h.packedAt || new Date().toISOString();
    h.signature = { type: 'sha256', value: sha256Hex(concatBytes(enc.encode(JSON.stringify(stripSig(h))), compressed)) };
    var headerBytes = enc.encode(JSON.stringify(h));
    var total = MAGIC.length + 4 + 4 + headerBytes.length + compressed.length + FOOTER.length;
    var buf = new Uint8Array(total);
    var dv = new DataView(buf.buffer);
    var off = 0;
    for (var i = 0; i < MAGIC.length; i++) buf[off++] = MAGIC.charCodeAt(i);
    dv.setUint32(off, VERSION, true); off += 4;
    dv.setUint32(off, headerBytes.length, true); off += 4;
    buf.set(headerBytes, off); off += headerBytes.length;
    buf.set(compressed, off); off += compressed.length;
    for (var f = 0; f < FOOTER.length; f++) buf[off++] = FOOTER.charCodeAt(f);
    return buf;
  }

  /* 解包：校验 magic / 尾 / 版本 / 长度 / 签名 */
  async function unpack(buf) {
    var u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    var dec8 = function (s, o) { var r = ''; for (var i = 0; i < s; i++) r += String.fromCharCode(u8[o + i]); return r; };
    var magicLen = MAGIC.length, footer = FOOTER;
    if (u8.length >= OLD_MAGIC.length && dec8(OLD_MAGIC.length, 0) === OLD_MAGIC) { magicLen = OLD_MAGIC.length; footer = OLD_FOOTER; }
    else if (u8.length < MAGIC.length || dec8(MAGIC.length, 0) !== MAGIC) return { ok: false, error: '文件头不对，这不是 .pqc' };
    if (u8.length < magicLen + 8 + footer.length) return { ok: false, error: '文件太短，不像 PlanQuest Companion 文件' };
    var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    var off = magicLen;
    var version = dv.getUint32(off, true); off += 4;
    var headerLen = dv.getUint32(off, true); off += 4;
    if (version !== VERSION) return { ok: false, error: '格式版本不支持（v' + version + '）' };
    if (headerLen < 2 || off + headerLen + footer.length > u8.length) return { ok: false, error: '文件头长度异常，可能被截断' };
    if (dec8(footer.length, u8.length - footer.length) !== footer) return { ok: false, error: '缺少文件尾，文件被截断或改坏了' };
    var headerBytes = u8.slice(off, off + headerLen);
    var compressed = u8.slice(off + headerLen, u8.length - footer.length);
    var header;
    try { header = JSON.parse(dec.decode(headerBytes)); }
    catch (e) { return { ok: false, error: '文件头不是有效 JSON' }; }
    var expected = header.signature && header.signature.value;
    var actual = sha256Hex(concatBytes(enc.encode(JSON.stringify(stripSig(header))), compressed));
    var verify = !!expected && expected === actual;
    var payloadBytes = header.compression === 'gzip' ? await gunzipBytes(compressed) : compressed;
    var payload;
    try { payload = JSON.parse(dec.decode(payloadBytes)); }
    catch (e) { return { ok: false, error: '状态数据解不开，文件可能损坏', header: header, verify: verify }; }
    return { ok: true, version: version, header: header, payload: payload, verify: verify };
  }

  function download(bytes, filename) {
    try {
      var blob = new Blob([bytes], { type: 'application/octet-stream' });
      var url = URL.createObjectURL(blob);
      var a = root.document.createElement('a');
      a.href = url; a.download = filename || 'PlanQuest.pqc';
      root.document.body.appendChild(a); a.click(); root.document.body.removeChild(a);
      setTimeout(function () { try { URL.revokeObjectURL(url); } catch (e) {} }, 4000);
      return Promise.resolve(true);
    } catch (e) { return Promise.resolve(false); }
  }

  return { MAGIC: MAGIC, FOOTER: FOOTER, VERSION: VERSION, sha256Hex: sha256Hex, pack: pack, unpack: unpack, download: download };
});

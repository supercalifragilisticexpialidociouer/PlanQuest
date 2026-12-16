/* 刺窝匿名留言墙：不连账号、不留身份。
 * 留言默认存本机；在刺窝站点上会自动匿名上传到公共留言表，跨设备可见。
 * 上传内容只有：板块、正文、压缩后的图片、随机 nonce。没有昵称、账号、设备号、IP。
 */
(function (root, factory) {
  'use strict';
  var api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.PQGuestbook = api;
})(typeof window !== 'undefined' ? window : this, function (root) {
  'use strict';

  var KEY = 'planquest.guestbook.v1';
  var KEY_HIDDEN = 'planquest.guestbook.hidden.v1';
  var BOARDS = ['挨扎日记', '驯刺补遗', '发疯现场', '刺窝公告', '晒晒阿刺', '计划分享'];

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function arr(key) {
    try {
      var a = JSON.parse((root.localStorage && root.localStorage.getItem(key)) || '[]');
      return Array.isArray(a) ? a : [];
    } catch (e) { return []; }
  }
  function hidden() { return arr(KEY_HIDDEN); }
  function read() {
    var gone = hidden();
    return arr(KEY).filter(function (p) {
      return p && gone.indexOf(p.id) < 0 && !(p.cloudId && gone.indexOf(p.cloudId) >= 0);
    });
  }
  function write(list) {
    try { root.localStorage.setItem(KEY, JSON.stringify(list.slice(0, 500))); } catch (e) {}
  }
  function ago(ts) {
    var h = Math.floor((Date.now() - Number(ts || 0)) / 3600000);
    if (!isFinite(h) || h < 1) return '刚刚';
    if (h < 24) return h + ' 小时前';
    return Math.floor(h / 24) + ' 天前';
  }
  function nonce(prefix) {
    return (prefix || 'g') + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  /* 留言：纯文本 + 可选图片 dataURL；不带任何账号 / 设备 / 版本信息 */
  function post(board, text, images) {
    var list = read();
    var id = nonce('g');
    var item = {
      id: id,
      nonce: id,
      cloudId: null,
      synced: false,
      board: BOARDS.indexOf(board) >= 0 ? board : '挨扎日记',
      text: String(text || '').slice(0, 2000),
      images: Array.isArray(images) ? images.slice(0, 3) : [],
      ts: Date.now(),
      replies: [],
    };
    if (!item.text && !item.images.length) return { ok: false, message: '空的留言发不出去，写点东西。' };
    list.unshift(item);
    write(list);
    return { ok: true, item: item, message: '留言已投进刺窝。匿名，骂完就跑。' };
  }

  function firstOf(list, fn) {
    for (var i = 0; i < list.length; i++) if (fn(list[i])) return list[i];
    return null;
  }

  /* 云端行 → 本机留言。用 nonce 对齐，避免同一条在本地和云端各显示一次。 */
  function mergeCloud(payload) {
    var list = read();
    var byNonce = {};
    list.forEach(function (p) { byNonce[p.nonce || p.id] = p; });
    var added = 0;
    (payload && payload.posts || []).forEach(function (row) {
      if (!row) return;
      var cloudId = 'c' + row.id;
      var n = String(row.nonce || cloudId);
      var ts = Date.parse(row.created_at) || Date.now();
      var hit = byNonce[n];
      if (hit) {
        hit.synced = true;
        hit.cloudId = cloudId;
        if (!hit.ts || ts > hit.ts) hit.ts = ts;
        return;
      }
      var item = {
        id: cloudId,
        cloudId: cloudId,
        nonce: n,
        synced: true,
        board: BOARDS.indexOf(row.board) >= 0 ? row.board : '挨扎日记',
        text: String(row.text || '').slice(0, 2000),
        images: Array.isArray(row.images) ? row.images.slice(0, 3) : [],
        ts: ts,
        replies: [],
      };
      list.push(item);
      byNonce[n] = item;
      added++;
    });
    (payload && payload.replies || []).forEach(function (row) {
      if (!row) return;
      var pid = 'c' + row.post_id;
      var owner = firstOf(list, function (p) { return p.id === pid || p.cloudId === pid; });
      if (!owner) return;
      owner.replies = owner.replies || [];
      var rn = 'r' + row.id;
      if (firstOf(owner.replies, function (r) { return r.nonce === rn; })) return;
      owner.replies.push({ id: rn, nonce: rn, text: String(row.text || '').slice(0, 500), ts: Date.parse(row.created_at) || Date.now() });
    });
    list.sort(function (a, b) { return (b.ts || 0) - (a.ts || 0); });
    write(list);
    return added;
  }

  /* 图片压到 900px / JPEG 0.7，最多 3 张，避免把云端撑爆 */
  function shrink(src) {
    return new Promise(function (resolve) {
      try {
        var im = new Image();
        im.onload = function () {
          try {
            var w = Math.min(900, im.naturalWidth || im.width || 900);
            var scale = w / (im.naturalWidth || im.width || w);
            var h = Math.max(1, Math.round((im.naturalHeight || im.height || w) * scale));
            var cv = document.createElement('canvas');
            cv.width = w; cv.height = h;
            cv.getContext('2d').drawImage(im, 0, 0, w, h);
            var out = cv.toDataURL('image/jpeg', 0.7);
            if (out.length > 240000) out = cv.toDataURL('image/jpeg', 0.5);
            resolve(out);
          } catch (e) { resolve(String(src || '')); }
        };
        im.onerror = function () { resolve(String(src || '')); };
        im.src = String(src || '');
      } catch (e) { resolve(String(src || '')); }
    });
  }
  async function shrinkAll(images) {
    var out = [];
    for (var i = 0; i < Math.min(3, (images || []).length); i++) out.push(await shrink(images[i]));
    return out;
  }

  function cloudApi() {
    return root.PQCloudGuestbook && root.PQCloudGuestbook.available ? root.PQCloudGuestbook : null;
  }

  /* 先落本机，再尝试匿名上传；上传失败也保留本机留言，并如实提示 */
  async function postAsync(board, text, images) {
    var local = post(board, text, images);
    if (!local.ok) return local;
    var C = cloudApi();
    if (!C) return Object.assign({}, local, { cloud: false, message: local.message + '（这台设备没连上匿名互联，只存本机）' });
    try {
      var small = await shrinkAll(local.item.images);
      var r = await C.post(local.item.board, local.item.text, small, local.item.nonce);
      if (!r.ok || !r.row) return Object.assign({}, local, { cloud: false, message: local.message + ' 上传没成功：' + (r.message || '稍后再试') });
      mergeCloud({ posts: [r.row], replies: [] });
      return { ok: true, cloud: true, item: local.item, message: '留言已匿名上传，刺友跨设备也能看到。' };
    } catch (e) {
      return Object.assign({}, local, { cloud: false, message: local.message + ' 上传没成功，先留在本机。' });
    }
  }

  function reply(id, text) {
    var list = read();
    var found = firstOf(list, function (p) { return p.id === id; });
    if (!found) return { ok: false, message: '这条留言不在了' };
    var rn = nonce('r');
    found.replies = found.replies || [];
    found.replies.push({ id: rn, nonce: rn, text: String(text || '').slice(0, 500), ts: Date.now() });
    write(list);
    return { ok: true, message: '回了一句。匿名刺友会看到的。' };
  }

  async function replyAsync(id, text) {
    var local = reply(id, text);
    if (!local.ok) return local;
    var item = firstOf(read(), function (p) { return p.id === id; });
    var C = cloudApi();
    if (!item || !item.cloudId || !C) return Object.assign({}, local, { cloud: false });
    try {
      var pid = String(item.cloudId).replace(/^c/, '');
      var rn = nonce('r');
      var r = await C.reply(pid, text, rn);
      /* 云端回复带自己的 nonce；本机那条改成同一个，避免下次 pull 重复 */
      if (r && r.ok && r.row) {
        var list = read();
        var cur = firstOf(list, function (p) { return p.id === id; });
        if (cur) {
          var mine = firstOf(cur.replies || [], function (x) { return x.nonce === rn; });
          if (mine) mine.nonce = 'r' + r.row.id;
          write(list);
          mergeCloud({ posts: [], replies: [r.row] });
        }
        return { ok: true, cloud: true, message: '匿名回复已上传。' };
      }
      return Object.assign({}, local, { cloud: false, message: local.message + ' 上传没成功，只留在本机。' });
    } catch (e) {
      return Object.assign({}, local, { cloud: false, message: local.message + ' 上传没成功，只留在本机。' });
    }
  }

  function remove(id) {
    var list = read();
    var item = firstOf(list, function (p) { return p.id === id; });
    var gone = hidden();
    if (item) {
      if (gone.indexOf(item.id) < 0) gone.push(item.id);
      if (item.cloudId && gone.indexOf(item.cloudId) < 0) gone.push(item.cloudId);
      try { root.localStorage.setItem(KEY_HIDDEN, JSON.stringify(gone.slice(-500))); } catch (e) {}
    }
    write(list.filter(function (x) { return x.id !== id; }));
    return { ok: true, message: '本机已删；已上传的那条匿名留言别人那边还在。' };
  }

  async function sync() {
    var C = cloudApi();
    if (!C) return { ok: false, message: '匿名互联没连上，留言只存本机。' };
    var r = await C.pull();
    if (!r.ok) return r;
    var added = mergeCloud(r);
    return { ok: true, added: added, message: added ? '刺窝新到 ' + added + ' 条匿名留言。' : '刺窝已是最新。' };
  }

  function exportText() {
    return JSON.stringify({ kind: 'planquest-guestbook', exportedAt: new Date().toISOString(), posts: read() }, null, 2);
  }

  function importText(text) {
    var data;
    try { data = JSON.parse(String(text || '')); }
    catch (e) { return { ok: false, message: '这不是刺窝留言文件' }; }
    var incoming = Array.isArray(data) ? data : (data && data.posts);
    if (!Array.isArray(incoming)) return { ok: false, message: '文件里没有留言' };
    var list = read();
    var seen = {};
    list.forEach(function (x) { seen[x.nonce || x.id] = true; });
    var added = 0;
    incoming.forEach(function (p) {
      if (!p || !p.id || seen[p.nonce || p.id]) return;
      var n = String(p.nonce || p.id).slice(0, 80);
      list.push({
        id: String(p.id).slice(0, 40),
        nonce: n,
        cloudId: p.cloudId ? String(p.cloudId).slice(0, 40) : null,
        synced: !!p.synced,
        board: BOARDS.indexOf(p.board) >= 0 ? p.board : '挨扎日记',
        text: String(p.text || '').slice(0, 2000),
        images: Array.isArray(p.images) ? p.images.slice(0, 3) : [],
        ts: Number(p.ts) || Date.now(),
        replies: Array.isArray(p.replies) ? p.replies.slice(0, 50) : [],
      });
      seen[n] = true; added++;
    });
    list.sort(function (a, b) { return (b.ts || 0) - (a.ts || 0); });
    write(list);
    return { ok: true, added: added, message: '导入 ' + added + ' 条留言。刺窝热闹了点。' };
  }

  function itemHtml(p) {
    var imgs = (p.images || []).map(function (src) {
      return '<img class="gb-img" src="' + String(src).replace(/"/g, '&quot;') + '" alt="附图">';
    }).join('');
    var replies = (p.replies || []).map(function (r) {
      return '<div class="gb-reply">↳ ' + esc(r.text) + ' <span>' + ago(r.ts) + '</span></div>';
    }).join('');
    var where = p.synced ? '<span style="color:#7bd6a8">匿名互联</span>' : '<span style="opacity:.7">本机</span>';
    return '<div class="gb-item" data-id="' + esc(p.id) + '">'
      + '<div class="gb-meta"><span class="gb-board">' + esc(p.board) + '</span><span>' + where + ' · 匿名刺友 · ' + ago(p.ts) + '</span></div>'
      + '<div class="gb-text">' + esc(p.text) + '</div>'
      + (imgs ? '<div class="gb-imgs">' + imgs + '</div>' : '')
      + '<div class="gb-actions"><button type="button" class="gb-reply-btn">回复</button><button type="button" class="gb-del-btn">删</button></div>'
      + '<div class="gb-replies">' + replies + '</div>'
      + '<div class="gb-reply-box" hidden><input type="text" placeholder="匿名回一句……" maxlength="500"><button type="button" class="btn btn-ghost">发送</button></div>'
      + '</div>';
  }

  function mount(opts) {
    var box = root.document.getElementById('pq-guestbook-list');
    if (!box) return;
    var boardSel = root.document.getElementById('pq-guestbook-board');
    var textEl = root.document.getElementById('pq-guestbook-text');
    var sendBtn = root.document.getElementById('pq-guestbook-send');
    var exportBtn = root.document.getElementById('pq-guestbook-export');
    var importInput = root.document.getElementById('pq-guestbook-import');
    var syncBtn = root.document.getElementById('pq-guestbook-sync');

    function paint() {
      var list = read();
      var filter = boardSel && boardSel.value ? boardSel.value : '';
      var shown = filter ? list.filter(function (p) { return p.board === filter; }) : list;
      if (!shown.length) {
        box.innerHTML = '<div class="empty">还没人留言。要么你是第一个，要么大家都在忙着摆烂。</div>';
        return;
      }
      box.innerHTML = shown.slice(0, 80).map(itemHtml).join('');
      box.querySelectorAll('.gb-item').forEach(function (el) {
        var id = el.getAttribute('data-id');
        var replyBtn = el.querySelector('.gb-reply-btn');
        var delBtn = el.querySelector('.gb-del-btn');
        var replyBox = el.querySelector('.gb-reply-box');
        if (replyBtn) replyBtn.addEventListener('click', function () { replyBox.hidden = !replyBox.hidden; });
        if (delBtn) delBtn.addEventListener('click', function () {
          var r = remove(id);
          if (opts && opts.onMsg) opts.onMsg(r.message);
          paint();
        });
        var inp = el.querySelector('.gb-reply-box input');
        var ok = el.querySelector('.gb-reply-box button');
        if (ok) ok.addEventListener('click', async function () {
          if (!inp.value.trim()) return;
          var r = await replyAsync(id, inp.value.trim());
          if (opts && opts.onMsg && r.message) opts.onMsg(r.message);
          inp.value = ''; paint();
        });
      });
    }

    if (sendBtn) sendBtn.addEventListener('click', async function () {
      var board = boardSel ? boardSel.value : '挨扎日记';
      var r = await postAsync(board, textEl ? textEl.value : '', (opts && opts.images && opts.images()) || []);
      if (r.ok && textEl) textEl.value = '';
      if (r.ok && opts && opts.onPosted) opts.onPosted();
      if (opts && opts.onMsg) opts.onMsg(r.message);
      paint();
    });
    if (syncBtn) syncBtn.addEventListener('click', async function () {
      var r = await sync();
      if (opts && opts.onMsg) opts.onMsg(r.message);
      paint();
    });
    if (boardSel) boardSel.addEventListener('change', paint);
    if (exportBtn) exportBtn.addEventListener('click', function () {
      try {
        var blob = new Blob([exportText()], { type: 'application/json' });
        var url = URL.createObjectURL(blob);
        var a = root.document.createElement('a');
        a.href = url; a.download = '刺窝留言-' + new Date().toISOString().slice(0, 10) + '.json';
        root.document.body.appendChild(a); a.click(); root.document.body.removeChild(a);
        setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
        if (opts && opts.onMsg) opts.onMsg('留言导出好了，发给朋友就能互相扎。');
      } catch (e) { if (opts && opts.onMsg) opts.onMsg('导出失败，换个浏览器试试。'); }
    });
    if (importInput) importInput.addEventListener('change', function () {
      var f = importInput.files && importInput.files[0];
      if (!f) return;
      var reader = new FileReader();
      reader.onload = function () {
        var r = importText(String(reader.result));
        if (opts && opts.onMsg) opts.onMsg(r.message);
        paint();
      };
      reader.readAsText(f);
      importInput.value = '';
    });
    paint();
    sync().then(function (r) {
      if (opts && opts.onMsg && r.ok && r.added) opts.onMsg(r.message);
      paint();
    });
    if (root.setInterval) setInterval(function () { sync().then(paint); }, 60000);
  }

  return {
    BOARDS: BOARDS,
    read: read,
    post: post,
    postAsync: postAsync,
    sync: sync,
    reply: reply,
    replyAsync: replyAsync,
    remove: remove,
    exportText: exportText,
    importText: importText,
    mount: mount,
  };
});

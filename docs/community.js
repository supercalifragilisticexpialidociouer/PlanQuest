/* 刺窝页交互：晒状态卡片 + 分区直达（用户只看到“发帖”，看不到技术细节） */
(function () {
  'use strict';
  var S = window.PQSocial;
  if (!S) return;
  var webLink = document.getElementById('top-community-web');
  if (webLink && location.protocol === 'file:') webLink.href = '../web/index.html';

  var input = document.getElementById('pq-share-input');
  var preview = document.getElementById('pq-share-preview');
  var hint = document.getElementById('pq-share-hint');
  var current = null;

  function say(text) { if (hint) hint.textContent = text || ''; }

  function paint(snap) {
    if (!preview) return;
    current = snap;
    preview.innerHTML = '';
    var box = document.createElement('div');
    box.className = 'pq-social-card';
    var title = document.createElement('b');
    title.textContent = snap.skinEmoji + ' ' + snap.skinName + ' · ' + snap.name;
    var meta = document.createElement('div');
    meta.textContent = '心情：' + ({ idle: '发呆', happy: '得意', angry: '炸毛', smirk: '冷笑', sideeye: '冷眼旁观', disappointed: '失望' }[snap.mood] || snap.mood)
      + ' ｜ 🔥 ' + snap.streak + ' 天 ｜ Lv.' + snap.level + ' ｜ 积分 ' + snap.points;
    var line = document.createElement('div');
    line.className = 'pq-soc-line';
    line.textContent = '“' + (snap.line || '别得瑟，阿刺看着呢。') + '”';
    var foot = document.createElement('div');
    foot.style.cssText = 'font-size:12px;color:#a99cc4;margin-top:14px';
    foot.textContent = snap.date + ' · 带刺、记仇、偶尔背锅';
    box.appendChild(title); box.appendChild(meta); box.appendChild(line); box.appendChild(foot);
    preview.appendChild(box);
  }

  /* ---------------- 晒状态输入框：粘贴 / 选择图片 ---------------- */
  var imgInput = document.getElementById('pq-share-image');
  var imgStrip = document.getElementById('pq-share-imgs');
  var imgHint = document.getElementById('pq-share-img-hint');
  var images = [];

  function paintImages() {
    if (!imgStrip) return;
    imgStrip.innerHTML = '';
    images.forEach(function (src, i) {
      var box = document.createElement('div');
      box.className = 'img-thumb';
      var im = document.createElement('img');
      im.src = src; im.alt = '附图 ' + (i + 1);
      var del = document.createElement('button');
      del.type = 'button'; del.textContent = '×'; del.setAttribute('aria-label', '移除图片');
      del.addEventListener('click', function () { images.splice(i, 1); paintImages(); });
      box.appendChild(im); box.appendChild(del);
      imgStrip.appendChild(box);
    });
    if (imgHint) imgHint.textContent = images.length ? ('已加 ' + images.length + ' 张图，发帖时会一起贴到刺窝') : '支持直接粘贴截图（Ctrl+V）';
  }
  function addImageFile(file) {
    if (!file || !/^image\//.test(file.type)) return;
    if (images.length >= 9) { if (imgHint) imgHint.textContent = '最多 9 张，再多阿刺也看不过来。'; return; }
    var reader = new FileReader();
    reader.onload = function () { images.push(String(reader.result)); paintImages(); };
    reader.readAsDataURL(file);
  }
  if (imgInput) imgInput.addEventListener('change', function () {
    Array.prototype.forEach.call(imgInput.files || [], addImageFile);
    imgInput.value = '';
  });
  if (input) input.addEventListener('paste', function (e) {
    var items = (e.clipboardData && e.clipboardData.items) || [];
    for (var i = 0; i < items.length; i++) {
      if (items[i].type && items[i].type.indexOf('image/') === 0) {
        var f = items[i].getAsFile();
        if (f) { e.preventDefault(); addImageFile(f); }
      }
    }
  });

  var renderBtn = document.getElementById('pq-share-render');
  if (renderBtn && input) {
    renderBtn.addEventListener('click', function () {
      var r = S.parseShareText(input.value);
      if (!r.ok) { say(r.message); return; }
      current = r.data;
      paint(current);
      say(r.message + ' 想发就直接点「带卡片去发帖」。');
    });
  }

  var copyBtn = document.getElementById('pq-share-copy');
  if (copyBtn) {
    copyBtn.addEventListener('click', function () {
      var text = input && input.value.trim() ? input.value.trim() : (current ? S.shareText(current) : '');
      S.copyText(text).then(function () { say('文案复制好了。去刺窝贴，阿刺不看小作文。'); });
    });
  }

  var postBtn = document.getElementById('pq-share-post');
  if (postBtn) {
    postBtn.addEventListener('click', function () {
      var body = input && input.value.trim() ? input.value.trim() : (current ? S.shareText(current) : '');
      /* 匿名留言墙：不连账号、不跳转 GitHub。文案与图片灌进留言板，用户自己投。 */
      var gbText = document.getElementById('pq-guestbook-text');
      var gbBoard = document.getElementById('pq-guestbook-board');
      if (gbText) gbText.value = body;
      if (gbBoard) gbBoard.value = '晒晒阿刺';
      if (images.length && window.__pqGbInject) window.__pqGbInject(images.slice());
      var wall = document.getElementById('guestbook');
      if (wall) wall.scrollIntoView({ behavior: 'smooth', block: 'start' });
      if (hint) hint.textContent = '文案和截图已经搬进匿名留言墙，骂完自己点「投进刺窝」。不连账号，放心。';
    });
  }

  document.querySelectorAll('[data-board]').forEach(function (a) {
    var board = a.getAttribute('data-board') || '刺窝';
    var category = a.getAttribute('data-category') || 'General';
    a.href = '#guestbook';
    a.textContent = (category === 'Announcements' ? '看匿名公告 →' : '去这个区匿名留言 →');
    a.addEventListener('click', function () {
      var sel = document.getElementById('pq-guestbook-board');
      if (sel) {
        var opt = Array.prototype.find.call(sel.options, function (o) { return o.value === board; });
        if (opt) sel.value = board;
      }
    });
  });

  S.snapshot().then(function (snap) {
    if (input && !input.value.trim()) input.value = S.shareText(snap);
    paint(snap);
    say('已经在网页版 / 手机里同步过状态的话，文案会自动填好。');
  }).catch(function () { say('状态还没准备好，先贴文案也行。'); });

  /* ---------------- 匿名留言墙：不连账号，匿名互联上传 ---------------- */
  (function mountGuestbook() {
    var G = window.PQGuestbook;
    var textEl = document.getElementById('pq-guestbook-text');
    var imgInput = document.getElementById('pq-guestbook-image');
    var imgStrip = document.getElementById('pq-guestbook-imgs');
    var hint = document.getElementById('pq-share-hint');
    var imgs = [];
    function paintImgs() {
      if (!imgStrip) return;
      imgStrip.innerHTML = '';
      imgs.forEach(function (src, i) {
        var box = document.createElement('div');
        box.className = 'img-thumb';
        var im = document.createElement('img'); im.src = src; im.alt = '图' + (i + 1);
        var del = document.createElement('button'); del.type = 'button'; del.textContent = '×';
        del.addEventListener('click', function () { imgs.splice(i, 1); paintImgs(); });
        box.appendChild(im); box.appendChild(del); imgStrip.appendChild(box);
      });
    }
    function addImg(file) {
      if (!file || !/^image\//.test(file.type)) return;
      if (imgs.length >= 3) return;
      var fr = new FileReader();
      fr.onload = function () { imgs.push(String(fr.result)); paintImgs(); };
      fr.readAsDataURL(file);
    }
    /* 供晒状态区把图片搬进留言墙（不连账号，图片压缩后匿名上传） */
    window.__pqGbInject = function (srcs) {
      (srcs || []).forEach(function (s) { if (imgs.length < 3) imgs.push(s); });
      paintImgs();
    };
    if (imgInput) imgInput.addEventListener('change', function () {
      Array.prototype.forEach.call(imgInput.files || [], addImg); imgInput.value = '';
    });
    if (textEl) textEl.addEventListener('paste', function (e) {
      var items = (e.clipboardData && e.clipboardData.items) || [];
      for (var i = 0; i < items.length; i++) {
        if (items[i].type && items[i].type.indexOf('image/') === 0) {
          var f = items[i].getAsFile(); if (f) { e.preventDefault(); addImg(f); }
        }
      }
    });
    if (!G) return;
    G.mount({
      images: function () { return imgs.slice(); },
      onPosted: function () { imgs = []; paintImgs(); },
      onMsg: function (m) { if (hint) hint.textContent = m; }
    });
  })();

  /* ---------------- 帖子流：搜帖 / 排序 / 点赞（数据全在 GitHub） ---------------- */
  var FEED_API = 'https://api.github.com/repos/supercalifragilisticexpialidociouer/PlanQuest/discussions?per_page=100';
  var CACHE_KEY = 'planquest.community.feed.v1';
  var CACHE_TTL = 10 * 60 * 1000; // 10 分钟
  var grid = document.getElementById('pq-feed-grid');
  var search = document.getElementById('pq-feed-search');
  var posts = [];
  var sortBy = 'time';

  function readCache() {
    try {
      var c = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null');
      if (c && Array.isArray(c.posts) && Date.now() - (c.at || 0) < CACHE_TTL) return c.posts;
    } catch (e) {}
    return null;
  }
  function writeCache(list) {
    try { localStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), posts: list })); } catch (e) {}
  }
  function likeCount(p) {
    return (p.reactions && p.reactions.total_count) || 0;
  }
  function reactionBreakdown(p) {
    var r = p.reactions || {};
    var parts = [];
    if (r['+1']) parts.push('👍' + r['+1']);
    if (r.heart) parts.push('❤️' + r.heart);
    if (r.rocket) parts.push('🚀' + r.rocket);
    return parts.join(' ');
  }

  function excerpt(text) {
    var t = String(text || '').replace(/```[\s\S]*?```/g, ' ').replace(/[#>*_`~\[\]()]/g, ' ').replace(/\s+/g, ' ').trim();
    return t.length > 128 ? t.slice(0, 128) + '…' : t;
  }

  function emptyFeed(text) {
    if (!grid) return;
    grid.innerHTML = '';
    var e = document.createElement('div');
    e.className = 'empty';
    e.textContent = text;
    grid.appendChild(e);
  }

  function renderFeed() {
    if (!grid) return;
    var q = (search && search.value || '').trim().toLowerCase();
    var list = posts.filter(function (p) {
      if (!q) return true;
      return [p.title, p.body, p.user && p.user.login, p.category && p.category.name]
        .join(' ').toLowerCase().indexOf(q) >= 0;
    });
    list.sort(function (a, b) {
      if (sortBy === 'likes') return likeCount(b) - likeCount(a);
      if (sortBy === 'comments') return (b.comments || 0) - (a.comments || 0);
      return new Date(b.created_at || 0) - new Date(a.created_at || 0);
    });
    if (!list.length) { emptyFeed(posts.length ? '没搜到。换个词，别拿“啊啊啊”搜。' : '帖子还没来，刺窝塌了吗？去发第一帖。'); return; }

    grid.innerHTML = '';
    list.forEach(function (p) {
      var card = document.createElement('article');
      card.className = 'feed-card';
      var cat = document.createElement('span');
      cat.className = 'feed-cat';
      cat.textContent = (p.category && p.category.name) || '刺窝';
      var title = document.createElement('a');
      title.className = 'feed-title';
      title.href = p.html_url;
      title.target = '_blank';
      title.rel = 'noopener';
      title.textContent = p.title;
      var body = document.createElement('p');
      body.textContent = excerpt(p.body) || '这人一个字都没写，胆子挺大。';
      var foot = document.createElement('div');
      foot.className = 'feed-foot';
      var meta = document.createElement('span');
      meta.textContent = '@' + ((p.user && p.user.login) || '匿名刺友') + ' · ' + String(p.created_at || '').slice(0, 10);
      var actions = document.createElement('span');
      actions.className = 'feed-actions';
      var like = document.createElement('a');
      like.className = 'feed-like';
      like.href = p.html_url;
      like.target = '_blank';
      like.rel = 'noopener';
      like.textContent = '👍 ' + likeCount(p);
      var bd = reactionBreakdown(p);
      if (bd) like.title = 'Reactions：' + bd + '（点进去用 GitHub 号点一个）';
      var comment = document.createElement('a');
      comment.href = p.html_url;
      comment.target = '_blank';
      comment.rel = 'noopener';
      comment.textContent = '💬 ' + (p.comments || 0);
      actions.appendChild(like); actions.appendChild(comment);
      foot.appendChild(meta); foot.appendChild(actions);
      card.appendChild(cat); card.appendChild(title); card.appendChild(body); card.appendChild(foot);
      grid.appendChild(card);
    });
  }

  function loadFeed() {
    fetch(FEED_API, { headers: { Accept: 'application/vnd.github+json' } })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (data) {
        posts = Array.isArray(data) ? data : [];
        writeCache(posts);
        renderFeed();
        mountPlans(posts);
      })
      .catch(function () {
        var cached = readCache();
        if (cached && cached.length) {
          posts = cached;
          renderFeed();
        } else {
          emptyFeed('帖子暂时读不到，去 GitHub 刺窝看也一样。');
        }
      });
  }

  function mountPlans(list) {
    if (!window.PQPlans) return;
    var marked = (list || []).filter(function (p) {
      return !!(window.PQPlans.metaOf(p.body) || (p.body && /\.pqplan/.test(p.body)));
    });
    window.PQPlans.mount({ posts: marked });
  }
  function mountCached() {
    var cachedFeed = readCache();
    if (cachedFeed && cachedFeed.length) { posts = cachedFeed; renderFeed(); mountPlans(cachedFeed); }
    else mountPlans([]);
  }
  mountCached();
  loadFeed();

  if (search) search.addEventListener('input', renderFeed);
  document.querySelectorAll('[data-sort]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      sortBy = btn.dataset.sort;
      document.querySelectorAll('[data-sort]').forEach(function (b) { b.classList.toggle('active', b === btn); });
      renderFeed();
    });
  });
})();

/* 刺窝匿名互联：把匿名留言送到公共留言表，跨设备都能看到。
 * 不接账号、不读身份、不写 owner_id；数据库只开放匿名 SELECT / INSERT。
 * 只有从云服务同一个域名打开时才启用，本地 file:// 或别的站点自动退回本机留言。 */
(function (root) {
  'use strict';

  var cfg = root.PQ_CLOUD_GUESTBOOK_CONFIG || null;
  var cloud = null;
  var tried = false;

  function originOk() {
    if (!cfg || !cfg.endpoint) return false;
    try {
      var u = new URL(cfg.endpoint);
      var loc = root.location || {};
      return loc.protocol === 'https:' && loc.hostname === u.hostname;
    } catch (e) { return false; }
  }

  function client() {
    if (tried) return cloud;
    tried = true;
    if (!originOk() || !root.WorkBuddyCloud || !root.WorkBuddyCloud.createWorkBuddyCloud) return null;
    try {
      cloud = root.WorkBuddyCloud.createWorkBuddyCloud({
        endpoint: cfg.endpoint,
        oauthRelayBaseUrl: cfg.oauthRelayBaseUrl,
        publishableKey: cfg.publishableKey,
      });
    } catch (e) { cloud = null; }
    return cloud;
  }

  function available() {
    return !!client();
  }

  function fail(e) {
    return { ok: false, message: (e && e.message) || '联网失败，先存本机。' };
  }

  /* 拉全量：200 条留言 + 对应回复。留言墙本来就小，不分页。 */
  async function pull() {
    var c = client();
    if (!c) return { ok: false, message: '当前站点没开匿名互联，留言只存本机。' };
    try {
      var one = await c.database.from('guestbook_posts')
        .select('id,board,text,images,nonce,created_at')
        .order('created_at', { ascending: false })
        .limit(200);
      if (one.error) return fail(one.error);
      var posts = one.data || [];
      var replies = [];
      var ids = posts.map(function (p) { return p.id; });
      if (ids.length) {
        var two = await c.database.from('guestbook_replies')
          .select('id,post_id,text,nonce,created_at')
          .in('post_id', ids)
          .order('created_at', { ascending: true })
          .limit(1000);
        if (two.error) return fail(two.error);
        replies = two.data || [];
      }
      return { ok: true, posts: posts, replies: replies };
    } catch (e) { return fail(e); }
  }

  async function post(board, text, images, nonce) {
    var c = client();
    if (!c) return { ok: false, message: '当前站点没开匿名互联，留言只存本机。' };
    try {
      var row = {
        board: String(board || '挨扎日记').slice(0, 24),
        text: String(text || '').slice(0, 2000),
        images: Array.isArray(images) ? images.slice(0, 3) : [],
        nonce: String(nonce || '').slice(0, 80),
      };
      var r = await c.database.from('guestbook_posts').insert(row).select();
      if (r.error) return fail(r.error);
      return { ok: true, row: (r.data && r.data[0]) || row, message: '留言已匿名上传，刺友跨设备也能看到。' };
    } catch (e) { return fail(e); }
  }

  async function reply(postId, text, nonce) {
    var c = client();
    if (!c) return { ok: false, message: '当前站点没开匿名互联，回复只存本机。' };
    try {
      var row = {
        post_id: Number(postId) || 0,
        text: String(text || '').slice(0, 500),
        nonce: String(nonce || '').slice(0, 80),
      };
      var r = await c.database.from('guestbook_replies').insert(row).select();
      if (r.error) return fail(r.error);
      return { ok: true, row: (r.data && r.data[0]) || row, message: '匿名回复已上传。' };
    } catch (e) { return fail(e); }
  }

  root.PQCloudGuestbook = {
    available: available,
    pull: pull,
    post: post,
    reply: reply,
  };
})(typeof window !== 'undefined' ? window : this);

/* 刺窝规则集市：把规则包匿名上传到公共规则表，跨设备都能下载。
 * 不接账号、不读身份、不写 owner_id；数据库只开放匿名 SELECT / INSERT。
 * 只有从云服务同一个域名打开时才启用，本地 file:// 或别的站点自动退回本机。 */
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

  function available() { return !!client(); }
  function fail(e) { return { ok: false, message: (e && e.message) || '联网失败，先存本机。' }; }

  /* 拉全量：200 条规则包 */
  async function pull() {
    var c = client();
    if (!c) return { ok: false, message: '当前站点没开匿名互联，规则只能本机用。' };
    try {
      var r = await c.database.from('rule_shares')
        .select('id,name,category,rules,tagline,nonce,created_at')
        .order('created_at', { ascending: false })
        .limit(200);
      if (r.error) return fail(r.error);
      return { ok: true, shares: r.data || [] };
    } catch (e) { return fail(e); }
  }

  /* 匿名分享：name/category/tagline/rules/nonce，不写任何身份字段 */
  async function share(p) {
    var c = client();
    if (!c) return { ok: false, message: '当前站点没开匿名互联。' };
    p = p || {};
    try {
      var row = {
        name: String(p.name || '未命名规则包').slice(0, 40),
        category: String(p.category || '综合').slice(0, 16),
        tagline: String(p.tagline || '').slice(0, 160),
        rules: Array.isArray(p.rules) ? p.rules.slice(0, 100) : [],
        nonce: String(p.nonce || '').slice(0, 80),
      };
      if (!row.rules.length) return { ok: false, message: '规则包是空的。' };
      var r = await c.database.from('rule_shares').insert(row).select();
      if (r.error) return fail(r.error);
      return { ok: true, row: (r.data && r.data[0]) || row, message: '规则包已匿名上传到刺窝。' };
    } catch (e) { return fail(e); }
  }

  root.PQCloudRules = { available: available, pull: pull, share: share };
})(typeof window !== 'undefined' ? window : globalThis);

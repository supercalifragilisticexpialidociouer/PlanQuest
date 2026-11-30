/* 刺窝规则集市交互：匿名上传 / 列表 / 下载导入 JSON，不连账号 */
(function () {
  'use strict';
  var cloud = window.PQCloudRules;
  var listEl = document.getElementById('pq-rule-list');
  if (!listEl) return;

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]; }); }

  function download(text, name) {
    try {
      var blob = new Blob([text], { type: 'application/json' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
    } catch (e) {}
  }

  async function load() {
    if (!cloud || !cloud.available()) {
      listEl.innerHTML = '<div class="empty">当前环境没开匿名互联。软件「设置 → 🧩 规则集市」里仍可导出/导入规则文件。</div>';
      return;
    }
    var r = await cloud.pull();
    if (!r.ok || !r.shares.length) {
      listEl.innerHTML = '<div class="empty">' + esc(r.message || '还没人分享规则包。第一个分享的，是你。') + '</div>';
      return;
    }
    listEl.innerHTML = r.shares.map(function (s) {
      var rules = Array.isArray(s.rules) ? s.rules : [];
      var tags = {};
      rules.forEach(function (x) { (x.tags || []).forEach(function (t) { tags[t] = 1; }); });
      return '<div class="rule-share-card" style="border:1px solid var(--line);border-radius:12px;padding:12px;margin-bottom:10px">' +
        '<div style="font-weight:700;font-size:14px">' + esc(s.name) + '</div>' +
        '<div style="font-size:11px;color:var(--muted);margin:4px 0">[' + esc(s.category) + '] · ' + rules.length + ' 条规则 · ' + esc(String(s.created_at || '').slice(0, 10)) + '</div>' +
        '<div style="font-size:12px;line-height:1.6;margin-bottom:8px">' + esc(s.tagline || '') + '</div>' +
        '<div style="font-size:11px;color:var(--muted)">' + Object.keys(tags).slice(0, 6).map(function (t) { return esc(t); }).join(' · ') + '</div>' +
        '<button class="btn btn-ghost" data-dl="' + s.id + '" style="margin-top:8px">下载规则包</button>' +
        '</div>';
    }).join('');
    var byId = {};
    r.shares.forEach(function (s) { byId[s.id] = s; });
    Array.prototype.forEach.call(listEl.querySelectorAll('[data-dl]'), function (btn) {
      btn.onclick = function () {
        var s = byId[btn.getAttribute('data-dl')];
        if (!s) return;
        /* 下载成 PQRULES 文件，软件里一键导入 */
        var pack = {
          magic: 'PQRULES', version: 1,
          name: s.name, desc: s.tagline || '', author: '刺友',
          exportedAt: String(s.created_at || '').slice(0, 10),
          rules: (Array.isArray(s.rules) ? s.rules : []).map(function (x) {
            if (!x || !x.condition || !x.action) return null;
            /* 清掉模板的 id，导入时软件会重生成 */
            var c = Object.assign({}, x); delete c.id; delete c.builtin;
            return c;
          }).filter(Boolean),
        };
        download(JSON.stringify(pack, null, 2), 'planquest-rules-' + s.id + '.json');
      };
    });
  }

  var refreshBtn = document.getElementById('pq-rule-refresh');
  if (refreshBtn) refreshBtn.onclick = load;

  var shareBtn = document.getElementById('pq-rule-share');
  if (shareBtn) shareBtn.onclick = async function () {
    var nameEl = document.getElementById('pq-rule-name');
    var catEl = document.getElementById('pq-rule-cat');
    var tagEl = document.getElementById('pq-rule-tagline');
    var fileEl = document.getElementById('pq-rule-import');
    var name = (nameEl && nameEl.value.trim()) || '';
    if (!name) { alert('先给规则包起个名字。'); return; }
    /* 优先用导入的文件，没导入就用官方模板库里挑的（这里让用户选文件分享） */
    var file = fileEl && fileEl.files && fileEl.files[0];
    var rules = [];
    if (file) {
      try {
        var raw = await file.text();
        var pack = JSON.parse(raw);
        rules = Array.isArray(pack.rules) ? pack.rules : [];
        if (pack.magic && pack.magic !== 'PQRULES') throw new Error('不是规则包');
      } catch (e) { alert('规则文件读不出来：' + e.message); return; }
    } else {
      alert('先在软件「设置 → 🧩 规则集市」里导出规则 JSON，再用「从文件导入」选它，然后点分享。');
      return;
    }
    if (!cloud || !cloud.available()) { alert('当前环境没开匿名互联。'); return; }
    var r = await cloud.share({
      name: name, category: (catEl && catEl.value) || '综合',
      tagline: (tagEl && tagEl.value.trim()) || '', rules: rules,
      nonce: String(Date.now()),
    });
    alert(r.ok ? '已匿名分享到刺窝规则集市。' : ('分享失败：' + r.message));
    if (r.ok) { load(); if (nameEl) nameEl.value = ''; if (tagEl) tagEl.value = ''; if (fileEl) fileEl.value = ''; }
  };

  load();
})();

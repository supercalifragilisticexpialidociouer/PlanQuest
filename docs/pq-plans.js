/* 刺窝 · 计划文件展示（小红书风格）：分享卡片 / 详情 / 排行榜 / 导入联动
 * 数据源：GitHub Discussions（带 pqplan 标记的帖子）+ 内置精选示例兜底。
 * 页面只渲染用户看得见的东西，不展示实现细节。
 */
(function (root, factory) {
  'use strict';
  var api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.PQPlans = api;
})(typeof window !== 'undefined' ? window : this, function (root) {
  'use strict';

  var REPO = 'https://github.com/supercalifragilisticexpialidociouer/PlanQuest';
  var DISCUSSIONS = REPO + '/discussions';

  /* 精选示例：无网络 / 无帖子时也能看见刺窝长什么样 */
  var FEATURED = [
    {
      id: 'morning', title: '晨间仪式', skin: '仙人掌', emoji: '🌵', tags: ['早起党', '30天不断'],
      quote: '我的晨间仪式：6点起床 + 冥想 + 跑步', file: 'morning-routine.pqplan',
      tasks: ['06:00 起床', '06:15 冥想 15 分钟', '06:30 跑步 3 公里', '07:00 洗澡', '07:30 早餐'],
      days: 30, downloads: 128, imports: 34, rating: 4.2, author: '🦔 豪猪用户', ago: '2h ago', likes: 67, comments: 23,
    },
    {
      id: 'pomodoro', title: '番茄工作法', skin: '通用', emoji: '🍅', tags: ['专注', '入门友好'],
      quote: '25分钟一轮，泪流满面也别停', file: 'pomodoro.pqplan',
      tasks: ['25 分钟专注', '5 分钟休息', '每 4 轮长休 15 分钟'],
      days: 21, downloads: 96, imports: 28, rating: 4.5, author: '🌵 仙人掌用户', ago: '1d ago', likes: 51, comments: 17,
    },
    {
      id: 'kaoyan', title: '考研冲刺', skin: '豪猪', emoji: '🐗', tags: ['硬核', '日均12h'],
      quote: '不想上岸就别点开，没人哄你', file: 'kaoyan-sprint.pqplan',
      tasks: ['06:30 英语单词', '09:00 数学真题', '14:00 专业课', '19:00 政治', '22:30 复盘'],
      days: 90, downloads: 72, imports: 19, rating: 3.8, author: '🐗 豪猪用户', ago: '2d ago', likes: 44, comments: 31,
    },
    {
      id: 'fitness', title: '减肥打卡', skin: '玫瑰', emoji: '🌹', tags: ['玫瑰友好', '循序渐进'],
      quote: '管住嘴这种话我不说，自己看着办', file: 'fitness.pqplan',
      tasks: ['晨起称重', '晚饭七分饱', '睡前拉伸 10 分钟'],
      days: 60, downloads: 58, imports: 15, rating: 4.0, author: '🌹 玫瑰用户', ago: '3d ago', likes: 33, comments: 12,
    },
    {
      id: 'reading', title: '读书计划', skin: '刺猬', emoji: '🦔', tags: ['刺猬养成', '每天30页'],
      quote: '书买了不读，等于给闲鱼 employs', file: 'reading.pqplan',
      tasks: ['每天读 30 页', '写 100 字笔记', '周末复盘一次'],
      days: 45, downloads: 43, imports: 11, rating: 4.7, author: '🦔 刺猬用户', ago: '5d ago', likes: 29, comments: 9,
    },
  ];

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function stars(r) {
    var full = Math.round(r || 0);
    return '⭐'.repeat(Math.max(0, Math.min(5, full))) + '☆'.repeat(Math.max(0, 5 - full));
  }
  function ageOf(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    var h = Math.floor((Date.now() - d.getTime()) / 3600000);
    if (h < 1) return '刚刚';
    if (h < 24) return h + 'h ago';
    return Math.floor(h / 24) + 'd ago';
  }
  function metaOf(body) {
    var m = String(body || '').match(/<!--\s*PQPLAN:(\{[\s\S]*?\})\s*-->/);
    if (m) { try { return JSON.parse(m[1]); } catch (e) {} }
    var f = String(body || '').match(/\.pqplan/);
    return f ? { title: '计划分享', quote: '一个不愿透露姓名的刺友分享的计划' } : null;
  }
  function fromDiscussion(p) {
    var meta = metaOf(p.body) || {};
    var r = p.reactions || {};
    return {
      id: 'd' + p.number, title: meta.title || p.title, skin: meta.skin || '通用', emoji: meta.emoji || '📋',
      tags: meta.tags || [], quote: meta.quote || (String(p.body || '').slice(0, 80)),
      file: meta.file || '', tasks: meta.tasks || [], days: meta.days || 30,
      downloads: meta.downloads || 0, imports: meta.imports || 0, rating: meta.rating || 0,
      author: '@' + ((p.user && p.user.login) || '刺友'), ago: ageOf(p.created_at),
      likes: (r.total_count || 0), comments: p.comments || 0,
      url: p.html_url, number: p.number,
    };
  }

  function cardHtml(p) {
    var tags = (p.tags || []).map(function (t) { return '<span class="plan-tag">' + esc(t) + '</span>'; }).join('');
    var file = p.file ? '<div class="plan-file">📎 计划文件：' + esc(p.file) + '</div>' : '';
    var nums = '<div class="plan-nums">📅 ' + esc(p.tasks ? p.tasks.length : 0) + ' 个任务 · 📆 ' + esc(p.days) + ' 天周期 · 📥 ' + esc(p.downloads) + ' 次下载</div>';
    var foot = '<div class="plan-foot"><span>' + esc(p.author) + ' · ' + esc(p.ago) + '</span>'
      + '<span>💬 ' + esc(p.comments) + ' &nbsp; 👍 ' + esc(p.likes) + ' &nbsp; 🔄 导入 ' + esc(p.imports) + ' 次</span></div>';
    return '<article class="plan-card">'
      + '<div class="plan-head"><span class="plan-emoji">' + esc(p.emoji) + '</span><b>📋 计划分享</b></div>'
      + '<div class="plan-tags">' + tags + '</div>'
      + '<div class="plan-quote">「' + esc(p.quote) + '」</div>'
      + file + nums + foot
      + '<button type="button" class="btn btn-ghost plan-detail-btn" data-plan="' + esc(p.id) + '">看详情 / 导入</button>'
      + '</article>';
  }

  function boardHtml(list) {
    var rows = list.slice().sort(function (a, b) { return (b.downloads || 0) - (a.downloads || 0); }).slice(0, 5);
    return '<table class="plan-board"><thead><tr><th>#</th><th>计划名称</th><th>下载次数</th><th>评分</th></tr></thead><tbody>'
      + rows.map(function (p, i) {
        return '<tr><td>' + (i + 1) + '</td><td><button type="button" class="plan-link" data-plan="' + esc(p.id) + '">' + esc(p.title) + '（' + esc(p.skin) + '适配）</button></td>'
          + '<td>' + esc(p.downloads) + '</td><td>⭐' + esc(p.rating) + '</td></tr>';
      }).join('')
      + '</tbody></table>';
  }

  var byId = {};
  function index(list) { list.forEach(function (p) { byId[p.id] = p; }); }

  function detailHtml(p) {
    var tasks = (p.tasks || []).map(function (t) { return '<li>☑ ' + esc(t) + '</li>'; }).join('') || '<li>这人没写任务，胆子挺大。</li>';
    return '<div class="plan-detail">'
      + '<a href="#" class="plan-back">← 返回刺窝</a>'
      + '<h2>' + esc(p.emoji) + ' ' + esc(p.title) + '</h2>'
      + '<p class="note">作者：' + esc(p.author) + '</p>'
      + '<div class="plan-meta-grid">'
      + '<div>皮肤适配：<b>' + esc(p.skin) + '（推荐）</b></div>'
      + '<div>周期：<b>' + esc(p.days) + ' 天</b></div>'
      + '<div>任务数：<b>' + esc(p.tasks ? p.tasks.length : 0) + '</b></div>'
      + '<div>下载次数：<b>' + esc(p.downloads) + '</b></div>'
      + '<div>平均评分：<b>' + stars(p.rating) + ' (' + esc(p.rating) + '/5)</b></div>'
      + '</div>'
      + '<h3>计划预览</h3><ul class="plan-tasks">' + tasks + '</ul>'
      + '<div class="btn-row"><button type="button" class="btn btn-primary" id="pq-plan-import">导入到我的 PlanQuest</button>'
      + (p.url ? '<a class="btn btn-ghost" href="' + esc(p.url) + '" target="_blank" rel="noopener">去原帖看讨论</a>' : '') + '</div>'
      + '<h3>评论</h3><div class="plan-comments">'
      + (p.url ? '<p class="note">原帖下面就是评论区，去那儿说。这里不养僵尸评论。</p><a class="btn btn-ghost" href="' + esc(p.url) + '" target="_blank" rel="noopener">去评论区 →</a>'
        : '<p class="note">还没人评论。第一个来扎的，是你。</p>')
      + '</div></div>';
  }

  function exportPlanFile(p) {
    var env = {
      magic: 'PLANQUEST-PLAN', format: 1, app: 'PlanQuest', version: '2.9.11',
      exportedAt: new Date().toISOString(), from: 'PlanQuest 刺窝 · ' + p.author,
      data: { plans: [{ id: 'shared-' + p.id, title: p.title, days: p.days, tasks: p.tasks || [] }] },
    };
    env.checksum = requireSha(JSON.stringify(env.data));
    var name = p.file || (p.title + '.pqplan');
    try {
      var blob = new Blob([JSON.stringify(env, null, 2)], { type: 'application/json' });
      var url = URL.createObjectURL(blob);
      var a = root.document.createElement('a');
      a.href = url; a.download = name;
      root.document.body.appendChild(a); a.click(); root.document.body.removeChild(a);
      setTimeout(function () { try { URL.revokeObjectURL(url); } catch (e) {} }, 4000);
      return true;
    } catch (e) { return false; }
  }
  function requireSha(s) {
    /* 校验和只用于完整性提示；社区分享文件本身不参与本地覆盖账本 */
    try { return (root.PQPet && root.PQPet.sha256Hex(new TextEncoder().encode(s))) || ''; } catch (e) { return ''; }
  }

  function mount(opts) {
    var grid = root.document.getElementById('pq-plan-grid');
    var board = root.document.getElementById('pq-plan-board');
    var detailBox = root.document.getElementById('pq-plan-detail');
    if (!grid) return;
    var list = (opts && opts.posts || []).map(fromDiscussion);
    list = list.concat(FEATURED);
    index(list);
    grid.innerHTML = list.slice(0, 9).map(cardHtml).join('');
    if (board) board.innerHTML = boardHtml(list);

    function openDetail(id) {
      var p = byId[id];
      if (!p || !detailBox) return;
      detailBox.innerHTML = detailHtml(p);
      detailBox.hidden = false;
      detailBox.scrollIntoView({ behavior: 'smooth', block: 'start' });
      var back = detailBox.querySelector('.plan-back');
      if (back) back.addEventListener('click', function (e) { e.preventDefault(); detailBox.hidden = true; });
      var imp = detailBox.querySelector('#pq-plan-import');
      if (imp) imp.addEventListener('click', function () {
        var ok = exportPlanFile(p);
        imp.textContent = ok ? '已下载，双击导入即可' : '导出失败，换个浏览器试试';
      });
    }
    root.document.addEventListener('click', function (e) {
      var t = e.target.closest && e.target.closest('[data-plan]');
      if (t) openDetail(t.getAttribute('data-plan'));
    });
  }

  return { FEATURED: FEATURED, mount: mount, fromDiscussion: fromDiscussion, metaOf: metaOf, DISCUSSIONS: DISCUSSIONS };
});

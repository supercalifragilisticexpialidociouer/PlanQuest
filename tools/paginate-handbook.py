# -*- coding: utf-8 -*-
"""把 PlanQuest-完整手册.html 改成分页浏览：一页一章，翻页导航。
- 封面 hero 始终在第 1 页上方
- 14 个 h2 章节各自成为一页
- 顶部页码条 + 底部上一页/下一页
- 悬浮目录点击自动跳到对应页
- 打印时展开全部页
"""
import re, sys, io

P = 'dist/PlanQuest-完整手册.html'
s = io.open(P, encoding='utf-8').read()

if 'class="pq-page"' in s:
    print('ALREADY PAGINATED, skip'); sys.exit(0)

# ---------- 1. 把每个 <section> 提取为若干"页" ----------
# 结构：<section> [<h2>…</h2> 内容] … </section>
start = s.index('<section>')
end = s.rindex('</section>') + len('</section>')
prefix, body, suffix = s[:start], s[start:end], s[end:]

sections = re.findall(r'<section>(.*?)</section>', body, flags=re.S)

pages = []  # list of (title_text, inner_html)
for sec in sections:
    parts = re.split(r'(?=<h2\b)', sec)
    for ch in parts[1:]:
        hm = re.match(r'(<h2\b[^>]*>.*?</h2>)', ch, re.S)
        if not hm:
            continue
        h2 = hm.group(1)
        title = re.sub(r'<[^>]+>', '', h2).strip()
        title = re.sub(r'^\d+\s*', '', title)
        inner = ch[hm.end():]  # 该章正文（h2 之后）
        pages.append((title, h2, inner))

print('章节页数:', len(pages))
assert len(pages) == 14, '章节数异常: %d' % len(pages)

# ---------- 2. 生成分页 HTML ----------
page_html = []
for i, (title, h2, inner) in enumerate(pages, 1):
    page_html.append(
        '<section class="pq-page" data-page="%d" id="page-%d">%s%s</section>' % (i, i, h2, inner)
    )

nav_top = '''
  <nav class="pq-pager" id="pq-pager-top" aria-label="章节分页">
    <button type="button" class="pq-nav" data-act="prev" title="上一章">‹ 上一章</button>
    <div class="pq-dots" id="pq-dots"></div>
    <button type="button" class="pq-nav" data-act="next" title="下一章">下一章 ›</button>
    <span class="pq-count" id="pq-count"></span>
  </nav>
'''
nav_bottom = '''
  <nav class="pq-pager pq-pager-bottom" aria-label="章节分页">
    <button type="button" class="pq-nav" data-act="prev">‹ 上一章</button>
    <span class="pq-now" id="pq-now"></span>
    <button type="button" class="pq-nav" data-act="next">下一章 ›</button>
  </nav>
'''

body_new = nav_top + ''.join(page_html) + nav_bottom
s = prefix + body_new + suffix

# ---------- 3. 注入分页样式 ----------
css = u'''  /* ---------- 分页 ---------- */
  .pq-page{display:none}
  .pq-page.active{display:block;animation:pq-fade .22s ease}
  @keyframes pq-fade{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}
  .pq-pager{display:flex;align-items:center;justify-content:center;gap:12px;flex-wrap:wrap;
    margin:20px 0 26px;padding:12px 16px;background:var(--card);border:1px solid var(--line);
    border-radius:16px;box-shadow:var(--shadow-sm);position:relative;z-index:3}
  .pq-pager-bottom{margin-top:38px}
  .pq-nav{cursor:pointer;font:inherit;font-size:13.5px;font-weight:700;color:var(--brand);
    background:var(--soft-brand);border:1px solid transparent;border-radius:99px;padding:8px 16px;
    transition:all .15s}
  .pq-nav:hover:not(:disabled){background:var(--brand);color:#fff;transform:translateY(-1px)}
  .pq-nav:disabled{opacity:.38;cursor:not-allowed}
  .pq-dots{display:flex;flex-wrap:wrap;gap:6px;justify-content:center;flex:1}
  .pq-dot{cursor:pointer;width:30px;height:30px;border-radius:9px;border:1px solid var(--line);
    background:#fff;color:var(--ink2);font-size:12.5px;font-weight:700;transition:all .15s}
  .pq-dot:hover{border-color:var(--brand);color:var(--brand)}
  .pq-dot.cur{background:var(--brand);color:#fff;border-color:var(--brand);box-shadow:0 4px 12px rgba(91,77,224,.35)}
  .pq-count,.pq-now{font-size:12.5px;color:var(--ink3);font-weight:700;white-space:nowrap}
  .pq-page>h2{margin-top:4px}
  @media(max-width:700px){.pq-nav{padding:7px 12px;font-size:12.5px}.pq-dot{width:26px;height:26px;font-size:11.5px}}

'''
anchor = '  @media print{'
assert s.count(anchor) == 1
s = s.replace(anchor, css + anchor, 1)

# 打印时所有页都显示 + 隐藏分页控件
s = s.replace('    .toc,.top-btn,.doc-nav{display:none !important}',
              '    .toc,.top-btn,.doc-nav,.pq-pager{display:none !important}\n'
              '    .pq-page{display:block !important;page-break-before:always}\n'
              '    .pq-page:first-of-type{page-break-before:auto}', 1)

# ---------- 4. 注入分页脚本 ----------
js = u'''
<script>
/* 分页浏览：一页一章 */
(function () {
  try {
    var pages = Array.prototype.slice.call(document.querySelectorAll('.pq-page'));
    if (!pages.length) return;
    var total = pages.length;
    var cur = 1;
    var dots = document.getElementById('pq-dots');
    var count = document.getElementById('pq-count');
    var now = document.getElementById('pq-now');

    // 生成页码
    pages.forEach(function (_, i) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'pq-dot'; b.textContent = String(i + 1);
      b.setAttribute('data-page', String(i + 1));
      b.addEventListener('click', function () { go(i + 1); });
      dots.appendChild(b);
    });

    function label(n) {
      var h = pages[n - 1].querySelector('h2');
      return h ? h.textContent.replace(/^\\s*\\d+\\s*/, '').trim() : ('第 ' + n + ' 章');
    }
    function updateNav() {
      Array.prototype.forEach.call(dots.children, function (b, i) {
        b.classList.toggle('cur', i + 1 === cur);
      });
      count.textContent = cur + ' / ' + total;
      now.textContent = '第 ' + cur + ' 章 · ' + label(cur);
      var navs = document.querySelectorAll('.pq-nav');
      navs.forEach(function (b) {
        var act = b.getAttribute('data-act');
        b.disabled = (act === 'prev' && cur === 1) || (act === 'next' && cur === total);
      });
    }
    function go(n, noScroll) {
      n = Math.max(1, Math.min(total, n));
      cur = n;
      pages.forEach(function (p, i) { p.classList.toggle('active', i + 1 === n); });
      updateNav();
      if (history.replaceState) history.replaceState(null, '', '#page-' + n);
      if (!noScroll) window.scrollTo({ top: 0, behavior: 'smooth' });
    }
    Array.prototype.forEach.call(document.querySelectorAll('.pq-nav'), function (b) {
      b.addEventListener('click', function () {
        go(cur + (b.getAttribute('data-act') === 'next' ? 1 : -1));
      });
    });
    // 悬浮目录点击 -> 跳到对应章
    function bindToc() {
      var toc = document.querySelector('.toc');
      if (!toc) return;
      Array.prototype.forEach.call(toc.querySelectorAll('a[href^="#"]'), function (a) {
        a.addEventListener('click', function (e) {
          var id = a.getAttribute('href').slice(1);
          var t = document.getElementById(id);
          if (!t) return;
          var p = t.closest('.pq-page');
          if (p) { e.preventDefault(); go(parseInt(p.getAttribute('data-page'), 10)); }
        });
      });
    }
    // 原脚本异步生成 toc，稍后绑定
    setTimeout(bindToc, 0);
    document.addEventListener('keydown', function (e) {
      if (e.target && /INPUT|TEXTAREA/.test(e.target.tagName)) return;
      if (e.key === 'ArrowRight') go(cur + 1);
      else if (e.key === 'ArrowLeft') go(cur - 1);
    });
    // URL #page-N
    var m = /^#page-(\\d+)$/.exec(location.hash || '');
    go(m ? parseInt(m[1], 10) : 1, true);
  } catch (_) {}
})();
</script>
'''
assert s.count('</body>') == 1
s = s.replace('</body>', js + '</body>', 1)

io.open(P, 'w', encoding='utf-8', newline='').write(s)
print('DONE 分页改造已写入', P)

/* 官网视觉重做：从「浅灰文艺 + 亮紫」改为「有质感的冷峻黑白灰」。
 * 用户要点：
 *  - 背景调冷（#fafafa 微冷灰）、紫色降饱和（只在 hover/强调透一点）；
 *  - 卡片加细边框/层次，别和背景糊一起；
 *  - 大标题留白、字重张力、正文放宽；
 *  - 按钮加大内边距加字重成视觉终点，次按钮弱化；
 *  - 卡片 hover 微位移 + 边框变深（像被扎一下）；
 *  - 下载按钮旁补平台标签小字 + 「仅存本地」信任标识；
 *  - 修掉 feature-grid/product-shot 用了 --panel/--border/--text 变量但官网没定义的 bug。
 * 两个官网目录同源：pub-official / planquest/pub-official。幂等。 */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const DIRS = ['pub-official', 'planquest/pub-official'];

/* 替换 :root 变量块：冷灰底 + 近黑墨色 + 低饱和紫（仅强调） */
const ROOT_OLD = `:root{
  --bg:#f7f5f2;
  --surface:#fffdfa;
  --surface-2:#f0ede8;
  --ink:#24211f;
  --ink-soft:#6a625b;
  --line:#e4ded6;
  --accent:#6d4aff;
  --accent-soft:#efeaff;
  --accent-ink:#5134cc;
  --thorn:#c2410c;
  --thorn-soft:#fff1e8;
  --ok:#0f766e;
  --shadow:0 18px 50px rgba(38,30,22,.09);
  --radius:18px;
}`;
const ROOT_NEW = `:root{
  /* 冷峻中性色：微冷灰底 + 近黑墨色，去掉小红书式的暖米灰 */
  --bg:#fafafa;
  --surface:#ffffff;
  --surface-2:#f4f5f7;
  --ink:#14161a;
  --ink-soft:#555b66;
  --line:#e3e6ea;
  /* 紫色降饱和、压暗，只做强调；主色是黑白强对比 */
  --accent:#4b3f8f;
  --accent-soft:#eeecf6;
  --accent-ink:#3a2f73;
  --thorn:#b23b2e;
  --thorn-soft:#fbeceb;
  --ok:#1c7a5b;
  --shadow:0 10px 30px rgba(16,20,28,.05);
  --radius:12px;
  /* 兼容之前重做时误用的变量别名（feature-grid / product-shot 等） */
  --panel:#ffffff;
  --panel-solid:#ffffff;
  --border:#e3e6ea;
  --text:#14161a;
  --text-3:#555b66;
}`;

/* 顶部/按钮/卡片的质感微调，追加到样式表末尾覆盖 */
const VISUAL_CSS = [
  '',
  '/* ===== 冷峻质感微调（后置于原样式，覆盖默认） ===== */',
  '#app{padding-top:56px}',
  '.hero{padding:56px 0 38px;max-width:860px}',
  'h1{letter-spacing:-.045em;margin-bottom:26px;font-weight:800}',
  '.hero .lead{line-height:1.85;letter-spacing:.01em;font-size:17.5px}',
  /* 主按钮：黑白强对比，加大内边距和字重，成为视觉终点 */
  '.btn-primary,.hero-actions .btn-primary{background:#14161a;color:#fff;border-color:#14161a;padding:15px 26px;font-size:15.5px;font-weight:800;letter-spacing:.01em}',
  '.btn-primary:hover,.hero-actions .btn-primary:hover{background:#000;filter:none;transform:translateY(-2px)}',
  /* 只在强调处透一点低饱和紫 */
  '.btn-primary .btn-sub{color:#c9c4e6}',
  '.btn-ghost{border-color:var(--line);font-weight:600}',
  '.btn-ghost:hover{border-color:var(--ink-soft);color:var(--ink)}',
  '.eyebrow{background:#14161a;color:#fff;letter-spacing:.16em}',
  /* 卡片：细边框 + 轻背景，和背景拉开层级，别糊在一起 */
  '.card{border:1px solid var(--line);background:var(--surface);box-shadow:var(--shadow)}',
  '.feature,.proof{border:1px solid var(--line);background:var(--surface);border-radius:10px;padding:14px 16px;transition:transform .16s ease,border-color .16s ease,box-shadow .16s ease}',
  '.feature:hover,.proof:hover{transform:translateY(-2px);border-color:var(--ink-soft);box-shadow:0 6px 18px rgba(16,20,28,.08)}',
  '.feature b,.proof b{font-weight:800;letter-spacing:-.01em}',
  /* 产品截图：细边框 + 轻微立体 */
  '.product-shot{border:1px solid var(--line);box-shadow:0 8px 28px rgba(16,20,28,.08)}',
  /* 顶栏：冷白 + 细分隔 */
  '.topbar{background:rgba(250,250,250,.92);border-bottom:1px solid var(--line)}',
  '.main-nav a.active,.main-nav a:hover{border-bottom-color:var(--ink)}',
  '.web-link{background:#14161a;color:#fff}',
  '.web-link:hover{background:#000;color:#fff}',
  /* 下载页通道按钮：主色改黑白 */
  '.channel-tabs button.active{background:#14161a;border-color:#14161a;color:#fff}',
  '.platform-tabs button.active{background:#14161a;color:#fff;box-shadow:none}',
  /* 平台小字 + 仅存本地标识（HTML 里新增的元素） */
  '.dl-trust{display:flex;flex-wrap:wrap;gap:10px;margin-top:12px;font-size:11px;letter-spacing:.02em;color:var(--ink-soft)}',
  '.dl-trust .chip{border:1px solid var(--line);border-radius:999px;padding:4px 10px;background:var(--surface-2)}',
  '.dl-trust .chip b{color:var(--ink);font-weight:800}',
  '.privacy-note{display:inline-flex;align-items:center;gap:6px;font-size:11.5px;color:var(--ok)}',
  '.privacy-note .dot{width:6px;height:6px;border-radius:50%;background:var(--ok)}',
  /* 页脚改冷黑 */
  '.footer{background:#111318;color:#a9afbb}',
  '.footer-bottom{border-top:1px solid #262a32}',
  '',
].join('\n');

let changed = 0;
for (const rel of DIRS) {
  const cssPath = path.join(ROOT, rel, 'styles.css');
  if (fs.existsSync(cssPath)) {
    let cs = fs.readFileSync(cssPath, 'utf8');
    if (cs.includes('--bg:#f7f5f2')) {
      cs = cs.replace(ROOT_OLD, ROOT_NEW);
      cs = cs + '\n' + VISUAL_CSS + '\n';
      fs.writeFileSync(cssPath, cs, 'utf8');
      console.log('PATCHED css ' + rel);
      changed++;
    } else if (!cs.includes('冷峻质感微调')) {
      // 变量块已被改但缺微调：只追加
      cs = cs + '\n' + VISUAL_CSS + '\n';
      fs.writeFileSync(cssPath, cs, 'utf8');
      console.log('APPEND css ' + rel);
      changed++;
    } else {
      console.log('SKIP css ' + rel);
    }
  }

  const appPath = path.join(ROOT, rel, 'app.js');
  if (fs.existsSync(appPath)) {
    let s = fs.readFileSync(appPath, 'utf8');
    if (!s.includes('dl-trust')) {
      // 首页主按钮下加平台小字 + 仅存本地
      const heroAnchor = '<a class="btn btn-ghost" href="#/guide">先看阿刺使用指南</a>\n    </div>\n  </section>';
      const heroNew = '<a class="btn btn-ghost" href="#/guide">先看阿刺使用指南</a>\n    </div>\n' +
        '    <div class="dl-trust">\n' +
        '      <span class="chip"><b>Tauri Beta</b> · Win / macOS / Linux</span>\n' +
        '      <span class="chip"><b>Electron 稳定版</b> · Win / macOS / Linux</span>\n' +
        '      <span class="privacy-note"><span class="dot"></span>仅存本地，不上传</span>\n' +
        '    </div>\n  </section>';
      if (s.includes(heroAnchor)) { s = s.replace(heroAnchor, heroNew); console.log('PATCHED home trust ' + rel); changed++; }
      else console.log('  WARN home anchor ' + rel);
    } else {
      console.log('SKIP app ' + rel);
    }
  }
}
console.log('TOTAL changes = ' + changed);

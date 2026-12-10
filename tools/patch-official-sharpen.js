/* 官网首页再打磨（按用户"依然青涩"的批评）：
 *  1) 首屏做减法：一个标签(免费·开源·本地) + 主下载按钮 + 次按钮弱化成字链 +
 *     版本信息合并成按钮下一行小字 + 隐私绿字缩小紧贴；砍掉两个版本 chip。
 *  2) 功能区 2 大 3 小：堡垒/里程放大(铁红边框 + 角标)，其余三个正常。
 *  3) 人设微点缀：主标题旁一个极小阿刺毒舌气泡；功能区呼应"阿刺会盯着，也会嘴你"。
 *  4) 截图标题"长什么样"→"实际界面"，强调视觉重心。
 * 两目录同源：pub-official / planquest/pub-official。幂等。 */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const DIRS = ['pub-official', 'planquest/pub-official'];

const OLD_START = 'function homeView() {';
const OLD_END = '  </section>`;\n}';

/* 新首页：从 function homeView 到结尾整块替换 */
const NEW_HOME = `function homeView() {
  return \`
  <section class="hero">
    <span class="eyebrow">免费 · 开源 · 本地</span>
    <h1>把计划写下来，<br>让阿刺盯着你做完。<span class="aci-jab">别光看，写下来。</span></h1>
    <p class="lead">写下今天要做的事，没做完按规则扣里程；里程变负，守护名单自动升级。它嘴毒，但账算得清楚。</p>
    <div class="hero-actions btn-row">
      <a class="btn btn-primary" href="#/download">下载 v3.0.0</a>
      <a class="hero-link" href="#/guide">先看阿刺使用指南 →</a>
    </div>
    <div class="dl-line">
      <span>支持 Win / macOS / Linux（Tauri Beta）· 安卓 / 网页版</span>
      <span class="privacy-note"><span class="dot"></span>仅存本地，不上传，阿刺不卖数据</span>
    </div>
  </section>

  <section class="card section" id="what-it-does">
    <h2>它能干嘛</h2>
    <p class="note">每一项都是现在就能用的功能，不是路线图。阿刺会盯着，也会嘴你。</p>
    <div class="feature-grid">
      <div class="feature big fortress"><span class="feature-tag">最狠</span><b>堡垒模式</b><span>自愿开启后界面转铁红，没有「关掉」按钮——先去把今天的活干完。</span></div>
      <div class="feature big mileage"><span class="feature-tag">最疼</span><b>里程引擎</b><span>做完计划加里程，乱改计划扣里程；里程为负时灰名单升黑名单、放行项全禁用。</span></div>
      <div class="feature"><b>阶段任务</b><span>把一次性的活钉在日历上，颜色越深任务越多；删任务要扣里程，所以别乱删。</span></div>
      <div class="feature"><b>守护名单</b><span>黑 / 灰 / 白三级名单 + 守护密码；白名单任何模式都放行，计划时段内该挡的挡。</span></div>
      <div class="feature"><b>多人场景</b><span>双人自习房、军团频道、好友私聊、结缘契约——有人一起盯，比一个人硬扛好使。</span></div>
    </div>
  </section>

  <section class="card section" id="screenshot">
    <h2>实际界面</h2>
    <p class="note">这是 v3.0.0 的真实主界面：左侧导航，中间今日任务与里程，右上角是阿刺在盯着你。</p>
    <img class="product-shot" src="product-shot.png" alt="PlanQuest 3.0 主界面：今日任务、里程与导航" />
  </section>

  <section class="card section" id="proof">
    <h2>凭什么信</h2>
    <div class="proof-grid">
      <div class="proof"><b>开源可查</b><span>代码在 GitHub，协议 Apache-2.0，自己翻、自己编译都行。</span></div>
      <div class="proof"><b>校验值公开</b><span>每个安装包都有 SHA256，下载完先比对再运行。</span></div>
      <div class="proof"><b>不用注册</b><span>数据默认存本机，登录不是使用前提；要同步才连服务。</span></div>
      <div class="proof"><b>三端同码</b><span>桌面 / 网页 / 安卓共用一套规则代码，.pqplan 文件到处能开。</span></div>
    </div>
    <div class="btn-row" style="margin-top:12px">
      <a class="btn btn-ghost" href="\${RELEASES_URL}" target="_blank" rel="noopener">去看源码和更新记录</a>
      <a class="btn btn-ghost" href="#/download">直接下载</a>
    </div>
  </section>

  <section class="card section" id="companion-entry">
    <h2>阿刺是谁</h2>
    <p>默认搭档是仙人掌「阿刺」——嘴硬心软，骂你最凶但也最靠得住。想换脾气？装好之后在「阿刺设置」里挑，玫瑰 / 刺猬 / 板栗 / 豪猪都在那儿，不用下载前先做选择题。</p>
    <p class="note">人设只是外壳，真正干活的是上面的规则：里程、名单、守护、阶段任务。</p>
  </section>

  <section class="card section" id="community-entry">
    <h2>去刺窝（吐槽 / 求援）</h2>
    <p>阿刺的窝建在 GitHub，不用注册新账号，拿你常用的 GitHub 号就能发帖。用坏了、规则看不懂、想要新功能，都去那儿说。</p>
    <div class="btn-row">
      <a class="btn btn-primary" href="community.html">去刺窝告状</a>
      <a class="btn btn-ghost" href="community.html#boards">进窝看攻略</a>
    </div>
  </section>\`;
}`;

/* 新增样式：首屏减法 + 2 大 3 小 + 阿刺气泡 */
const SHARPEN_CSS = [
  '',
  '/* ===== 首页打磨：首屏减法 + 功能分主次 + 阿刺微毒舌 ===== */',
  '.hero{position:relative}',
  '.aci-jab{display:inline-block;position:relative;margin-left:14px;padding:5px 12px;font-size:13px;font-weight:600;color:var(--ink);background:var(--surface);border:1px solid var(--line);border-radius:10px 10px 10px 2px;letter-spacing:0;vertical-align:middle;box-shadow:0 4px 14px rgba(16,20,28,.05)}',
  '.aci-jab:before{content:"阿刺：";color:var(--thorn);font-weight:800;margin-right:4px}',
  '.hero-actions{align-items:center}',
  '.hero-link{font-size:14px;font-weight:600;color:var(--ink-soft);border-bottom:1px solid var(--line);padding-bottom:2px;transition:color .15s,border-color .15s}',
  '.hero-link:hover{color:var(--ink);border-color:var(--ink)}',
  '.dl-line{display:flex;flex-wrap:wrap;align-items:center;gap:8px 16px;margin-top:14px;font-size:11.5px;color:var(--ink-soft)}',
  '.dl-line .privacy-note{font-size:11px}',
  /* 2 大 3 小：堡垒/里程放大，铁红/墨色暗示 */
  '.feature-grid{grid-template-columns:repeat(3,minmax(0,1fr))}',
  '.feature.big{grid-column:span 1;padding:20px 20px;position:relative;min-height:132px}',
  '.feature.big b{font-size:17px}',
  '.feature.big span:not(.feature-tag){font-size:13px}',
  '.feature.fortress{border-left:3px solid var(--thorn);background:linear-gradient(180deg,#fff,#fdf6f5)}',
  '.feature.mileage{border-left:3px solid var(--ink);background:linear-gradient(180deg,#fff,#f5f6f8)}',
  '.feature-tag{position:absolute;top:12px;right:12px;font-size:10px;font-weight:800;letter-spacing:.08em;color:#fff;background:var(--thorn);border-radius:999px;padding:2px 8px}',
  '.feature.mileage .feature-tag{background:var(--ink)}',
  '@media(max-width:860px){.feature-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.feature.big{grid-column:span 2}}',
  '.product-shot{box-shadow:0 12px 34px rgba(16,20,28,.10)}',
  '',
].join('\n');

let changed = 0;
for (const rel of DIRS) {
  const appPath = path.join(ROOT, rel, 'app.js');
  if (fs.existsSync(appPath)) {
    let s = fs.readFileSync(appPath, 'utf8');
    if (!s.includes('aci-jab')) {
      const a = s.indexOf(OLD_START);
      const b = s.indexOf(OLD_END, a);
      if (a >= 0 && b >= 0) {
        // OLD_END 只到第一个 </section>`;\n}，但 homeView 末尾才是我们要的；找 homeView 结束：下一个 function downloadView
        const endFn = s.indexOf('\nfunction downloadView()', a);
        const full = s.slice(a, endFn);
        s = s.slice(0, a) + NEW_HOME + '\n\n' + s.slice(endFn + 1);
        fs.writeFileSync(appPath, s, 'utf8');
        console.log('PATCHED app ' + rel + ' (old block ' + full.length + ' chars)');
        changed++;
      } else {
        console.log('  WARN home block not found ' + rel);
      }
    } else {
      console.log('SKIP app ' + rel);
    }
  }

}
// CSS 追加
for (const rel of DIRS) {
  const cssPath = path.join(ROOT, rel, 'styles.css');
  if (!fs.existsSync(cssPath)) continue;
  let cs = fs.readFileSync(cssPath, 'utf8');
  if (!cs.includes('首页打磨：首屏减法')) {
    fs.writeFileSync(cssPath, cs + '\n' + SHARPEN_CSS + '\n', 'utf8');
    console.log('PATCHED css ' + rel);
    changed++;
  }
}
console.log('TOTAL changes = ' + changed);

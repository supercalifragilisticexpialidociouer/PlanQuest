/* PlanQuest 下载站：静态前端 + GitHub Release 后端 */
'use strict';

const REPO = 'supercalifragilisticexpialidociouer/PlanQuest';
const API_LATEST = `https://api.github.com/repos/${REPO}/releases/latest`;
const RELEASES_URL = `https://github.com/${REPO}/releases`;
/* 国内网络到 github.com 常超时；下载按钮走加速通道，字节与原资产一致。
   镜像会抽风，所以给两个：主通道 gh-proxy.com，备用 ghproxy.net。 */
const MIRROR_BASES = [
  `https://gh-proxy.com/https://github.com/${REPO}/releases/download/`,
  `https://ghproxy.net/https://github.com/${REPO}/releases/download/`,
];
/* Gitee 国内源优先：单附件上限 100 MB，大文件走合并页自动拼回原文件 */
const GITEE_MERGE = 'gitee-merge.html';
/* 安装助手只有 2 MB，Gitee 上单独存了原始文件名，直接下即可（不走分卷合并） */
const GITEE_ASSISTANT = 'https://gitee.com/supercalifragilisticexpialidociouer/PlanQuest/releases/download/v3.0.0/PlanQuest-install-assistant.exe';
const GITEE_RELEASE = 'https://gitee.com/supercalifragilisticexpialidociouer/PlanQuest/releases/tag/v3.0.0';
const ISSUES_URL = `https://github.com/${REPO}/issues`;
/* 双栈版本：Electron 稳定线从 version.json 读；Tauri 预览线独立版本，资产名用它拼接（定稿微调2） */
const TAURI_VERSION = '3.1.0-snapshot.1';
const SOURCE_URL = `https://github.com/${REPO}`;
const REPO_URL_FOR_COMMUNITY = `${SOURCE_URL}/discussions`;
const MAIL = 'zirc0656@agent.qq.com';
/* 网页版单独部署在 planquest-pwa（含本地模型，体积大不适合与官网同包）；本地预览走 ../web/ */
const WEB_APP_URL = location.protocol === 'file:'
  ? '../web/index.html'
  : 'https://planquest-pwa-v2.app.workbuddy.host/?sharecode=HSCOLDEJ5A';

const state = {
  version: '3.0.0',
  channel: 'stable',
  releaseUrl: RELEASES_URL,
  assets: new Map(),
  online: false,
  manifest: null,
  releases: [],
  archiveVersion: null,
  selectedComponents: new Set(),
};

const app = document.getElementById('app');

/* ---------------- 数据层：仓库 Release ---------------- */
/* 离线也有一张能用的清单：所有数字来自 dist/version.json 的构建结果 */
function fallbackManifest() {
  const v = state.version;
  return {
    version: v, channel: 'stable', releasedAt: '2026-12-01',
    notes: '认知层 v3.0：把「知道自己怎么运转」做进产品，版本号一次跨到 3.0。新增生理节律卡（体力 23 / 情绪 28 / 智力 33 天正弦曲线，从中线往两边长，正值冷青负值琥珀，右侧标明日变化，只作娱乐参考、绝不影响里程）；七个小球——一天最多 7 件事，新建第 8 件时阿刺会拦一句「你脑子装得下吗」，可以硬加也可以先清旧任务，只在新建普通计划时触发；模糊任务检测——「好好学习」「努力」「早点睡」这类只有方向没有数字的标题会被追问「背 10 个单词算不算」，可改可坚持；今日全部交付后出现 30 秒复盘三问，答案只存本机、不写也不扣分；节律/七球/模糊/复盘的规则写在同一份纯函数里，桌面、网页、安卓三端同时生效；上一版的契约誓言坐标、阿刺四副面孔、里程与契约金口径、退出前契约金前置提醒、理想距离报告全部保留；data.json 新增字段全部可选，旧数据不用迁移',
    installer: { size: 235791639, sha256: '5dae8694e1f32e7a0d85bcf88ab63fe0ac2925693c761a9dcea4ae14eb414f21' },
    assistant: { size: 2126033, sha256: '7b8a49d33e2045816371cba5ad1e83d10103111617a05e466fe2aa48acf928dc' },
    portable: { size: 272111583, sha256: '0055f0db103ccbc69488cdce6bd7eb0d292490a912b128b4e9adc34e91391867' },
    portableBackup: { size: 272111583, sha256: '0055f0db103ccbc69488cdce6bd7eb0d292490a912b128b4e9adc34e91391867' },
    android: { file: 'PlanQuest-3.0.0-android.apk', size: 154146262, sha256: '5dd25313f9ae689b1a58580bc2765084607964b60c535798e719c307745af199', versionName: '3.0.0', minSdk: 24 },
    components: [
      { id: 'ollama', name: 'Ollama 绿色版 + Qwen2.5 3B', size: 1618522644, official: 'https://github.com/ollama/ollama/releases/download/v0.40.17/ollama-windows-amd64.zip', note: '本地 AI 推理，无独显 CPU 推理较慢（几十秒）' },
      { id: 'melotts', name: 'MeloTTS 本地语音合成', size: null, official: 'https://github.com/myshell-ai/MeloTTS/archive/refs/heads/main.zip', note: '仅源码包，需自备 Python 3.10 环境，当前版本不支持一键运行' },
    ],
    policy: { defaultSelected: [] },
  };
}

async function loadRelease() {
  state.manifest = fallbackManifest();
  try {
    const res = await fetch(API_LATEST, { headers: { Accept: 'application/vnd.github+json' } });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    state.version = String(data.tag_name || '').replace(/^v/, '') || state.version;
    state.releaseUrl = data.html_url || RELEASES_URL;
    state.assets = new Map((data.assets || []).map((a) => [a.name, a.browser_download_url]));
    state.online = true;
    const mfUrl = assetUrl('version.json');
    if (mfUrl) {
      const mf = await fetch(mfUrl).then((r) => (r.ok ? r.json() : null)).catch(() => null);
      if (mf && mf.version && mf.notes) state.manifest = mf;
    }
  } catch (err) {
    state.online = false;
    console.warn('[PlanQuest] Release 接口不可用，使用内置版本信息：', err.message);
  }
  try {
    const list = await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=30`, {
      headers: { Accept: 'application/vnd.github+json' },
    }).then((r) => (r.ok ? r.json() : [])).catch(() => []);
    state.releases = Array.isArray(list) ? list : [];
  } catch (e) {}
}

function assetUrl(name) {
  return state.assets.get(name) || null;
}

function fallbackUrl(name) {
  const exact = `${RELEASES_URL}/download/v${state.version}/${name}`;
  return exact;
}

function downloadTarget(name) {
  return assetUrl(name) || fallbackUrl(name);
}

function hasAsset(name) {
  return state.online ? state.assets.has(name) : true;
}

/* ---------------- 版本通道 / 下载数据 ---------------- */
function fmtSize(bytes) {
  const n = Number(bytes) || 0;
  if (!n) return '待发布';
  return n >= 1024 * 1024 * 1024
    ? (n / 1024 / 1024 / 1024).toFixed(2) + ' GB'
    : (n / 1024 / 1024).toFixed(1) + ' MB';
}

function assetOf(info, name) {
  const exact = info.assets && info.assets.get(name);
  if (exact) return exact;
  return `${RELEASES_URL}/download/v${info.version}/${encodeURIComponent(name)}`;
}

/* 加速通道只换域名，不换文件；页面底部仍保留 GitHub 原始直链供校验 */
function mirrorOf(info, name, idx) {
  const base = MIRROR_BASES[idx || 0];
  return `${base}v${info.version || state.version}/${encodeURIComponent(name)}`;
}

/* 卡片底下的「换通道 / 直链」小字：主通道挂了还有第二条路 */
function altLinks(info, name) {
  return `<span class="mirror">打不开？` +
    `<a href="${mirrorOf(info, name, 1)}">备用通道</a> · ` +
    `<a href="${assetOf(info, name)}">GitHub 直链</a></span>`;
}

function releaseInfo() {
  const base = state.manifest || fallbackManifest();
  let version = state.version;
  let releasedAt = base.releasedAt || '';
  let notes = base.notes || '';
  let assets = state.assets || new Map();
  if (state.channel === 'archive') {
    const rel = state.releases.find((r) => String(r.tag_name || '').replace(/^v/, '') === state.archiveVersion) || state.releases[0];
    if (rel) {
      version = String(rel.tag_name || '').replace(/^v/, '') || version;
      releasedAt = String(rel.published_at || '').slice(0, 10) || releasedAt;
      notes = String(rel.body || '这版挺老的，阿刺当年还没这么毒。').slice(0, 800);
      assets = new Map((rel.assets || []).map((a) => [a.name, a.browser_download_url]));
    }
  } else if (state.channel === 'beta') {
    const rel = state.releases.find((r) => r.prerelease);
    if (rel) {
      version = String(rel.tag_name || '').replace(/^v/, '') || version;
      releasedAt = String(rel.published_at || '').slice(0, 10) || releasedAt;
      notes = String(rel.body || '测试版，阿刺可能不稳定，扎得更疼。').slice(0, 800);
      assets = new Map((rel.assets || []).map((a) => [a.name, a.browser_download_url]));
    } else {
      notes = '阿刺还在憋大招，预览版暂时没放出来。等不及就用稳定版，被扎也别抱怨。';
    }
  }
  return {
    version, releasedAt, channel: state.channel, notes, assets,
    installer: base.installer || {}, assistant: base.assistant || {},
    portable: base.portable || {}, portableBackup: base.portableBackup || {},
    android: base.android || {},
    components: base.components || [], policy: base.policy || { defaultSelected: [] },
  };
}

/* ---------------- 智能下载：按访问设备自动挑下载方式 ---------------- */
/* 规则：UA 猜系统 → 首页/下载页顶部置顶推荐；用户手动切换后记在本机，下次沿用。
   安装包体积很大，走 Gitee / 加速通道；轻量资源直接躺在官网根目录，点开即下。 */
const PQ_DEVICE_KEY = 'pq-download-device';
function detectDevice() {
  // UA 优先，navigator.platform 仅作兜底（部分 WebView / 测试环境二者会不一致）。
  const ua = String(navigator.userAgent || '').toLowerCase();
  const pf = String(navigator.platform || '').toLowerCase();
  if (/android/.test(ua)) return 'android';
  if (/iphone|ipad|ipod/.test(ua)) return 'ios';
  if (/windows|win32|win64/.test(ua)) return 'windows';
  if (/cros/.test(ua)) return 'linux';
  if (/macintosh|mac os x|macintel/.test(ua)) return 'macos';
  if (/linux|x11/.test(ua)) return 'linux';
  // 到这里 UA 没给出信号，再看 platform。
  if (/ipad|iphone|ipod/.test(pf)) return 'ios';
  if (/mac/.test(pf)) return 'macos';
  if (/win/.test(pf)) return 'windows';
  if (/linux|x11/.test(pf)) return 'linux';
  return 'windows';
}
function currentDevice() {
  if (state.siteDevice) return state.siteDevice;
  try { const v = localStorage.getItem(PQ_DEVICE_KEY); if (v) return v; } catch (_) {}
  return detectDevice();
}
/* 加速直链生成器：gh-proxy 带 CORS、支持 Range，已对真实资产验证 206。
   只拼 Release 里真实存在的资产名，杜绝 404。 */
function accUrl(tag, name) {
  return `https://gh-proxy.com/https://github.com/${REPO}/releases/download/${tag}/${encodeURIComponent(name)}`;
}
function androidFile(info, v) {
  return (info.android && info.android.file) || `PlanQuest-${v}-android.apk`;
}
function devicePlan(device, info) {
  const v = info.version || state.version;
  /* 只指向 Release 里真实存在的资产。之前 mac/Linux/Tauri 的链接指向从未上传的包，
     点了就是 404——这次按实际资产表重写，加速通道用 gh-proxy（带 CORS，Range 正常）。 */
  const acc = accUrl;
  const stable = (name) => acc(`v${v}`, name);
  const tauri = (name) => acc(`v${TAURI_VERSION}`, name);
  const plans = {
    windows: {
      label: 'Windows',
      title: '检测到你在用 Windows，阿刺把最合适的挑出来了',
      primary: { label: '下载安装助手（新手推荐）', href: GITEE_ASSISTANT },
      note: '全中文向导，自动下载主程序，无需管理员权限。想要离线包或便携版，点右边（加速通道）。',
      secondary: [
        { label: '安装包 exe', href: stable(`PlanQuest-${v}-setup.exe`) },
        { label: '便携版 ZIP', href: stable('PlanQuest-win64-portable.zip') },
        { label: 'Tauri 轻量版', href: tauri(`PlanQuest-tauri-${TAURI_VERSION}-setup.exe`) },
      ],
    },
    macos: {
      label: 'macOS',
      title: '检测到你在用 macOS，Apple Silicon 原生版已经备好',
      primary: { label: '下载 macOS 原生版（Apple Silicon · DMG）', href: tauri(`PlanQuest-tauri-${TAURI_VERSION}-aarch64.dmg`) },
      note: 'M1/M2/M3 直接装（约 8 MB）。首次打开若提示「无法验证开发者」，去 系统设置 → 隐私与安全性 点「仍要打开」——没交 Apple 公证费才会这样，不是报毒。Intel 机先用网页版。',
      secondary: [
        { label: '网页版（免安装）', href: WEB_APP_URL, external: true },
      ],
    },
    linux: {
      label: 'Linux',
      title: '检测到你在用 Linux，Tauri 轻量版能直接跑',
      primary: { label: '下载 Tauri 轻量版 AppImage', href: tauri(`PlanQuest-tauri-${TAURI_VERSION}-amd64.AppImage`) },
      note: 'chmod +x 后运行。Electron 稳定线的 Linux 包还没上传 Release（旧链接 404），当前提供 Tauri 版；也可以直接用网页版。',
      secondary: [
        { label: '网页版（免安装）', href: WEB_APP_URL, external: true },
        { label: 'Tauri Windows 版', href: tauri(`PlanQuest-tauri-${TAURI_VERSION}-setup.exe`) },
      ],
    },
    android: {
      label: '安卓',
      title: '检测到你在用安卓，APK 直接装',
      primary: { label: '下载安卓 APK（加速通道）', href: stable(androidFile(info, v)) },
      note: '提示风险是阿刺在扎你，不是毒。微信 / QQ 内置浏览器不让装，点「…」→「在浏览器打开」再下。走 gh-proxy 加速，与 GitHub 原文件逐字节一致。',
      secondary: [
        { label: '备用加速', href: `https://ghproxy.net/https://github.com/${REPO}/releases/download/v${v}/${encodeURIComponent(androidFile(info, v))}` },
        { label: '网页版（免安装）', href: WEB_APP_URL, external: true },
      ],
    },
    ios: {
      label: 'iPhone / iPad',
      title: 'iPhone 上直接用网页版，阿刺照样盯着你',
      primary: { label: '打开网页版（加到主屏幕当 App）', href: WEB_APP_URL, external: true },
      note: 'iOS 不上架商店，也不需要——网页版能加到主屏幕，全屏运行、断网能撑一会儿。',
      secondary: [],
    },
  };
  return plans[device] || plans.windows;
}
function smartDownloadCard() {
  const info = releaseInfo();
  const device = currentDevice();
  const plan = devicePlan(device, info);
  const chips = [['windows', 'Windows'], ['macos', 'macOS'], ['linux', 'Linux'], ['android', '安卓'], ['ios', 'iPhone']]
    .map(([id, label]) => `<button type="button" class="pq-smart-chip${id === device ? ' active' : ''}" data-pq-device="${id}" aria-pressed="${id === device}">${label}</button>`)
    .join('');
  const sec = plan.secondary.map((s) => `<a class="btn btn-ghost" href="${s.href}"${s.external ? ' target="_blank" rel="noopener"' : ''}>${s.label}</a>`).join('');
  return `
  <section class="pq-smart" id="pq-smart" aria-label="智能下载">
    <div class="pq-smart-head">
      <span class="pq-smart-tag">智能识别 · 已为你切到 ${plan.label}</span>
      <div class="pq-smart-chips" role="group" aria-label="手动切换下载平台">${chips}</div>
    </div>
    <h2 class="pq-smart-title">${plan.title}</h2>
    <p class="pq-smart-desc">${plan.note}</p>
    <div class="pq-smart-actions">
      <a class="btn btn-primary pq-smart-main" href="${plan.primary.href}"${plan.primary.external ? ' target="_blank" rel="noopener"' : ''}>${plan.primary.label} →</a>
      ${sec}
    </div>
    <div class="pq-smart-foot">
      <span><b>仓库</b> <a href="${SOURCE_URL}" target="_blank" rel="noopener">GitHub 源码</a> · <a href="${GITEE_RELEASE}" target="_blank" rel="noopener">Gitee 镜像</a> · <a href="${RELEASES_URL}" target="_blank" rel="noopener">全部版本</a></span>
      <span><b>官网直链</b> <a href="version.json">version.json</a> · <a href="使用说明.txt">使用说明</a> · <a href="PlanQuest-完整手册.pdf">完整手册 PDF</a> · <a href="PlanQuest-快速上手.pdf">快速上手 PDF</a></span>
    </div>
  </section>`;
}
function bindSmartDownload() {
  document.querySelectorAll('[data-pq-device]').forEach((btn) => {
    btn.addEventListener('click', () => {
      try { localStorage.setItem(PQ_DEVICE_KEY, btn.dataset.pqDevice); } catch (_) {}
      state.siteDevice = btn.dataset.pqDevice;
      route();
    });
  });
}

/* ---------------- 视图 ---------------- */
function navHtml(active) {
  return `
  <nav class="main-nav" aria-label="主导航">
    ${[['home', '首页'], ['download', '下载'], ['guide', '阿刺使用指南']]
      .map(([id, label]) => `<a href="#/${id}" class="${active === id ? 'active' : ''}">${label}</a>`)
      .join('')}
    <a href="community.html" title="刺窝：进来挨扎，出去变强。阿刺不陪你玩虚的。">刺窝</a>
  </nav>`;
}

function homeView() {
  return `
  <section class="hero">
    <span class="eyebrow">免费 · 开源 · 本地</span>
    <h1>把计划写下来，<br>让阿刺盯着你做完。<span class="aci-jab">别光看，写下来。</span></h1>
    <p class="lead">写下今天要做的事，没做完按规则扣里程；里程变负，守护名单自动升级。它嘴毒，但账算得清楚。</p>
    <div class="hero-actions btn-row">
      <a class="btn btn-primary" href="#/download">下载 v3.0.0（智能选版）</a>
      <a class="hero-link" href="#/guide">先看阿刺使用指南 →</a>
    </div>
    <div class="dl-line">
      <span>支持 Win / macOS / Linux（Tauri Beta）· 安卓 / 网页版</span>
      <span class="privacy-note"><span class="dot"></span>仅存本地，不上传，阿刺不卖数据</span>
    </div>
  </section>

  ${smartDownloadCard()}

  <section class="card section" id="what-it-does">
    <h2>它能干嘛</h2>
    <p class="note">每一项都是现在就能用的功能，不是路线图。阿刺会盯着，也会嘴你。</p>
    <div class="feature-grid">
      <div class="feature big fortress"><span class="feature-tag">最狠</span><b>堡垒模式</b><span>自愿开启后界面转铁红，没有「关掉」按钮——先去把今天的活干完。</span></div>
      <div class="feature big mileage"><span class="feature-tag">最疼</span><b>里程引擎</b><span>做完计划加里程，乱改计划扣里程；里程为负时灰名单升黑名单、放行项全禁用。</span></div>
      <div class="feature"><b>阶段任务</b><span>把一次性的活钉在日历上，颜色越深任务越多；删任务要扣里程，所以别乱删。</span></div>
      <div class="feature"><b>三名单信用制</b><span>白 / 灰 / 黑三级名单 + 守护密码；白名单任何模式都放行，里程扣成负则灰升黑、放行全禁用。</span></div>
      <div class="feature"><b>自适应负荷</b><span>按近期放弃率、延期频次、活跃度合成负荷风险，分四档调任务量与堡垒节奏；连着两天达标才升档，休假期间冻结，回来不背刺。每次调整可查、可撤。它只动任务编排，不碰 L1-L4 与名单。</span></div>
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
      <a class="btn btn-ghost" href="${RELEASES_URL}" target="_blank" rel="noopener">去看源码和更新记录</a>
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
  </section>`;
}

function downloadView() {
  return `
  <section class="hero" style="padding-bottom:12px">
    <span class="eyebrow">下载中心</span>
    <h1>选你的系统，下载就能用</h1>
    <p class="lead">已自动识别你的设备并把最合适的下载放在最上面。要换平台点卡片上的按钮，下面还有全部版本和校验值。</p>
  </section>
  ${smartDownloadCard()}
  <div id="pq-download-root"></div>`;
}

function downloadRootHtml() {
  const info = releaseInfo();
  const channels = [
    ['stable', '稳定版（Stable）'],
    ['beta', '预览版（Beta）'],
    ['archive', '历史版本（Archive）'],
  ].map(([id, label]) => `<button type="button" data-channel="${id}" class="${state.channel === id ? 'active' : ''}" aria-pressed="${state.channel === id}">${state.channel === id ? '✓ ' : ''}${label}</button>`).join('');

  const channelNote = state.channel === 'beta'
    ? '阿刺可能不稳定，扎得更疼。'
    : state.channel === 'archive' ? '老版本，怀旧可以，出问题别找阿刺哭。' : '默认就是它，稳。';

  const archiveList = state.channel === 'archive' && state.releases.length
    ? `<div class="archive-list">${state.releases.slice(0, 12).map((r) => {
      const v = String(r.tag_name || '').replace(/^v/, '');
      return `<button type="button" data-archive-version="${v}" class="${v === info.version ? 'active' : ''}">v${v}</button>`;
    }).join('')}</div>` : '';

  const setupName = `PlanQuest-${info.version}-setup.exe`;
  const status = state.online
    ? `<span class="status">● 已连上仓库，阿刺自己会盯更新</span>`
    : `<span class="status off">● 仓库暂时没连上，先显示本地记住的版本</span>`;

  const components = (info.components || []).map((c) => `
    <label class="component-row">
      <input type="checkbox" data-component="${c.id}">
      <span><strong>${c.name}</strong> <em>${fmtSize(c.size)}</em><br><small>${c.note || ''}</small></span>
    </label>`).join('');

  const hashes = [
    ['安装助手', (info.assistant || {}).sha256],
    ['安装包', (info.installer || {}).sha256],
    ['便携版', (info.portable || {}).sha256],
    ['安卓 APK', (info.android || {}).sha256],
  ].filter((x) => x[1]).map(([label, sha]) => `<div class="hash-row"><b>${label}</b><code>${sha}</code></div>`).join('');

  const android = info.android || {};
  const apkName = android.file || `PlanQuest-${info.version}-android.apk`;
  const apkUrl = mirrorOf(info, apkName, 1); // 备用通道用 ghproxy.net，与主按钮 gh-proxy 异构
  const apkDirect = android.url
    || `${RELEASES_URL}/download/v${info.version}/${encodeURIComponent(apkName)}`;
  const apkMeta = [
    android.size ? fmtSize(android.size) : '',
    android.versionName ? `v${String(android.versionName).replace(/^v/, '')}` : '',
    android.minSdk ? `Android ${android.minSdk}+` : '',
  ].filter(Boolean).join(' · ');

  return `
  <div class="channel-tabs" role="tablist" aria-label="版本通道">${channels}</div>
  <p class="channel-note">${channelNote}</p>
  ${archiveList}
  <section class="card version-card">
    <div class="version-head">
      <div><h2>PlanQuest v${info.version}（${state.channel === 'stable' ? '稳定版' : state.channel === 'beta' ? '预览版' : '历史版本'}）</h2>
      <p class="note">发布日期：${info.releasedAt || '未记录'}</p></div>
      ${status}
    </div>
    <div class="notes-box"><b>更新内容</b><ul>${String(info.notes || '').split(/[；;]/).map((x) => `<li>${x.trim()}</li>`).join('')}</ul></div>
  </section>

  <div class="download-title-row">
    <h2 class="download-title">下载选项</h2>
    <button type="button" class="btn btn-ghost" id="pq-components-download">下载所选组件</button>
  </div>
  <div class="edition-block stable-edition">
    <h2>稳定版（Electron Edition）· Windows <span class="pill good">推荐</span></h2>
    <p class="note">Windows x64 · v${info.version} · 功能完整，推荐大多数用户使用。</p>
  </div>
  <div class="download-cards">
    <div class="download-option">
      <span class="pill">新手推荐</span><h3>下载安装助手</h3>
      <p>PlanQuest-install-assistant.exe · ${fmtSize((info.assistant || {}).size)}</p>
      <p class="note">全中文向导，自动下载主程序，无需管理员权限。</p>
      <p class="note warn">Chrome / Edge 会弹「通常不会下载」，点条上的「…」→ 保留 即可，见下方说明。</p>
      <a class="btn btn-primary" href="${GITEE_ASSISTANT}">Gitee 下载</a>
      <a class="btn btn-ghost" href="${mirrorOf(info, 'PlanQuest-install-assistant.exe')}">加速直链</a>
      ${altLinks(info, 'PlanQuest-install-assistant.exe')}
    </div>
    <div class="download-option">
      <span class="pill">离线部署</span><h3>下载安装包</h3>
      <p>${setupName} · ${fmtSize((info.installer || {}).size)}</p>
      <p class="note">解包即用，适合离线安装或重复部署。</p>
      <p class="note warn">同样的拦截：点「…」→ 保留；双击后弹蓝框就点「更多信息」→「仍要运行」。</p>
      <a class="btn btn-primary" href="${accUrl(`v${info.version}`, setupName)}">加速下载</a>
      <a class="btn btn-ghost" href="${assetOf(info, setupName)}">GitHub 直链</a>
      ${altLinks(info, setupName)}
    </div>
    <div class="download-option">
      <span class="pill">绿色携带</span><h3>下载便携版</h3>
      <p>PlanQuest-win64-portable.zip · ${fmtSize((info.portable || {}).size)}</p>
      <p class="note">解压即用，数据存 %APPDATA%，换目录自动沿用。</p>
      <p class="note good">ZIP 不触发浏览器的「通常不会下载」，被拦到烦就走这条。</p>
      <a class="btn btn-primary" href="${accUrl(`v${info.version}`, 'PlanQuest-win64-portable.zip')}">加速下载</a>
      <a class="btn btn-ghost" href="${assetOf(info, 'PlanQuest-win64-portable.zip')}">GitHub 直链</a>
      ${altLinks(info, 'PlanQuest-win64-portable.zip')}
      <a class="mirror" href="${assetOf(info, 'PlanQuest-win64-portable-backup.zip')}">便携版备用镜像（双源冗余，SHA256 一致）</a>
    </div>
  </div>
  <section class="card" id="electron-other-os">
    <h2>macOS / Linux <span class="pill">看这里</span></h2>
    <p class="note">Release 里真正有的包才摆出来。macOS（Apple Silicon）与 Linux 都有 Tauri 原生版，功能一致、走加速通道。</p>
    <div class="download-cards">
      <div class="download-option">
        <span class="pill">macOS</span><h3>macOS（Apple Silicon）· Tauri DMG</h3>
        <p>PlanQuest-tauri-${TAURI_VERSION}-aarch64.dmg · 约 8 MB</p>
        <p class="note">M1/M2/M3 直接装。首次打开被拦：系统设置 → 隐私与安全性 → 仍要打开（没交 Apple 公证费，不是报毒）。Intel 机请用网页版。</p>
        <a class="btn btn-primary" href="${accUrl(`v${TAURI_VERSION}`, `PlanQuest-tauri-${TAURI_VERSION}-aarch64.dmg`)}">下载 DMG</a>
        <a class="mirror" href="${WEB_APP_URL}" target="_blank" rel="noopener">或用网页版</a>
      </div>
      <div class="download-option">
        <span class="pill">Linux</span><h3>Linux x64 · Tauri AppImage</h3>
        <p>PlanQuest-tauri-${TAURI_VERSION}-amd64.AppImage · 约 16 MB</p>
        <p class="note">下载后 <code>chmod +x</code> 即可运行。走加速通道，与 GitHub 原文件逐字节一致。</p>
        <a class="btn btn-primary" href="${accUrl(`v${TAURI_VERSION}`, `PlanQuest-tauri-${TAURI_VERSION}-amd64.AppImage`)}">下载 AppImage</a>
        <a class="mirror" href="${WEB_APP_URL}" target="_blank" rel="noopener">或用网页版</a>
      </div>
    </div>
  </section>
  <section class="card tauri-card" id="tauri-download">
    <h2>轻量版（Tauri Edition · Snapshot）<span class="pill">预览</span></h2>
    <p class="note">全新架构，体积更小、启动更快。当前 Release 里真实有 Windows（约 7 MB）、macOS（Apple Silicon，约 8 MB）与 Linux AppImage（约 16 MB）三个包。系统守护走各平台原生端口。</p>
    <p class="note">注：此版本基于 Tauri 重构，功能与稳定版基本一致。如遇到任何问题，请通过 <a href="${ISSUES_URL}" target="_blank" rel="noopener">Issue / 反馈渠道</a> 告知。</p>
    <div class="download-cards tauri-cards">
      <div class="download-option">
        <span class="pill">Windows</span><h3>Tauri Edition · Windows</h3>
        <p>PlanQuest-tauri-${TAURI_VERSION}-setup.exe · 约 7 MB</p>
        <p class="note">原生端口：计划任务守护 + 注册表自启 + ACL 目录保护。</p>
        <a class="btn btn-ghost" href="${accUrl(`v${TAURI_VERSION}`, `PlanQuest-tauri-${TAURI_VERSION}-setup.exe`)}">下载</a>
        <a class="mirror" href="${RELEASES_URL}/download/v${TAURI_VERSION}/PlanQuest-tauri-${TAURI_VERSION}-setup.exe">GitHub 直链</a>
      </div>
      <div class="download-option">
        <span class="pill">macOS</span><h3>Tauri Edition · macOS（Apple Silicon）</h3>
        <p>PlanQuest-tauri-${TAURI_VERSION}-aarch64.dmg · 约 8 MB</p>
        <p class="note">原生端口：launchd KeepAlive 守护 + chflags 目录保护。首次打开被拦去「隐私与安全性」点仍要打开。</p>
        <a class="btn btn-ghost" href="${accUrl(`v${TAURI_VERSION}`, `PlanQuest-tauri-${TAURI_VERSION}-aarch64.dmg`)}">下载 DMG</a>
        <a class="mirror" href="${RELEASES_URL}/download/v${TAURI_VERSION}/PlanQuest-tauri-${TAURI_VERSION}-aarch64.dmg">GitHub 直链</a>
      </div>
      <div class="download-option">
        <span class="pill">Linux</span><h3>Tauri Edition · Linux</h3>
        <p>PlanQuest-tauri-${TAURI_VERSION}-amd64.AppImage · 约 16 MB</p>
        <p class="note">原生端口：systemd Restart=always 守护 + chattr 目录保护。</p>
        <a class="btn btn-ghost" href="${accUrl(`v${TAURI_VERSION}`, `PlanQuest-tauri-${TAURI_VERSION}-amd64.AppImage`)}">下载</a>
      </div>
    </div>
  </section>

  <section class="card trust-card" id="browser-warning">
    <h2>浏览器说「通常不会下载」？没毒，是没交保护费</h2>
    <p class="note">Chrome / Edge 对<b>没有数字签名</b>的软件默认这句提示，新域名 + 下载量少更容易触发。文件与 GitHub Release 逐字节一致，SHA256 就在下面，信不过可以先核对再运行。</p>
    <ol class="trust-steps">
      <li><b>还没删：</b>点下载条右边 <code>…</code>（或「显示全部」）→ 选 <b>保留</b>。</li>
      <li><b>手快点了删除：</b>打开 <code>chrome://downloads</code>（Edge 是 <code>edge://downloads</code>），在这条记录上点 <b>保留危险文件</b> → <b>仍然保留</b>。</li>
      <li><b>双击又弹「Windows 已保护你的电脑」：</b>点 <b>更多信息</b> → <b>仍要运行</b>。这是 SmartScreen 的常识提示，不是报毒。</li>
    </ol>
    <p class="note good">不想跟浏览器打架：改下上面的「便携版」ZIP，解压双击 <code>PlanQuest.exe</code> 就能用，不触发下载拦截。</p>
    <p class="note">想彻底消掉提示只能给 exe 买代码签名证书（每年几百到几千），个人项目暂时没这预算，所以请认准本页 + SHA256，别从别处下。</p>
  </section>

  <p class="note good"><b>下载源顺序：加速通道（gh-proxy，首选）→ 备用加速（ghproxy.net）→ GitHub 原始地址。</b>三个源指向同一个文件、逐字节一致，SHA256 见下方。加速通道支持断点续传；打不开就换备用，都不行用 GitHub 直链。<a href="${RELEASES_URL}" target="_blank" rel="noopener">去 GitHub Release 核对</a></p>

  <details class="components-box">
    <summary>可选组件（勾选后一并下载，默认一个都不选）</summary>
    ${components || '<p class="note">这个版本没有可选组件。</p>'}
    <p class="note" id="pq-components-msg"></p>
  </details>

  <section class="card compare-card">
    <h2>选哪个？别纠结太久</h2>
    <table class="compare-table">
      <thead><tr><th>特性</th><th>安装助手</th><th>安装包</th><th>便携版</th></tr></thead>
      <tbody>
        <tr><td>适合人群</td><td>新手 / 怕麻烦</td><td>批量部署 / 离线</td><td>U 盘携带 / 绿色党</td></tr>
        <tr><td>是否需要管理员</td><td>不需要</td><td>不需要</td><td>不需要</td></tr>
        <tr><td>下载大小</td><td>${fmtSize((info.assistant || {}).size)}</td><td>${fmtSize((info.installer || {}).size)}</td><td>${fmtSize((info.portable || {}).size)}</td></tr>
        <tr><td>是否写注册表</td><td>否</td><td>否</td><td>否</td></tr>
        <tr><td>数据目录</td><td>%APPDATA%</td><td>%APPDATA%</td><td>%APPDATA%（换目录沿用）</td></tr>
        <tr><td>自动更新</td><td>通过安装助手</td><td>手动</td><td>手动</td></tr>
      </tbody>
    </table>
  </section>

  <section class="card mobile-card">
    <div><h2>手机党别走错</h2>
      <p class="note">安卓 APK 直装，提示风险那是阿刺在扎你。不想装？直接开网页版，同一只阿刺盯着你。</p>
      <p class="note">${apkName}${apkMeta ? ` · ${apkMeta}` : ''}</p>
      <p class="note good">v3.0 安卓版已接原生：精确闹钟 + 通知按钮、系统 TTS、剪贴板、文件选择器、分享、震动、APK 自更新、手机开自习房。</p>
      <p class="note warn">手机上下不动？多半是两件事：① 微信 / QQ 内置浏览器不让装 APK——点右上角「…」→「在浏览器打开」再下；② 网络不顺——主按钮走 gh-proxy 加速通道（约 147 MB，与 GitHub 原文件逐字节一致），不行再点备用通道。</p>
      <div class="btn-row">
        <a class="btn btn-primary" href="${accUrl(`v${info.version}`, apkName)}">加速下载 APK</a>
        <a class="btn btn-ghost" href="${apkUrl}">备用通道</a>
        <a class="btn btn-ghost" href="${mirrorOf(info, apkName, 1)}">备用通道</a>
        <a class="btn btn-ghost" href="${WEB_APP_URL}" target="_blank" rel="noopener">打开网页版（免安装）</a>
      </div>
      <span class="mirror">都不通？<a href="${apkDirect}">GitHub 直链</a></span>
    </div>
    <img class="qr" alt="扫码打开网页版" src="https://api.qrserver.com/v1/create-qr-code/?size=180x180&data=${encodeURIComponent(new URL(WEB_APP_URL, location.href).href)}">
  </section>

  <section class="card hash-card">
    <h2>文件校验</h2>
    <p class="note">下载完怀疑文件坏了？先比对下面的 SHA256，别让阿刺替你背锅。</p>
    ${hashes || '<p class="note">这个版本还没留下校验值。</p>'}
  </section>

  <div class="helper-links">
    <a href="${REPO_URL_FOR_COMMUNITY}" target="_blank" rel="noopener">去刺窝告状（吐槽 / 求援）</a>
    <a href="community.html">进窝看攻略</a>
    <a href="${RELEASES_URL}" target="_blank" rel="noopener">全部历史版本</a>
    <a href="#/guide#faq">阿刺不理我怎么办？</a>
  </div>
  <div class="download-msg" id="pq-download-msg"></div>`;
}

function renderDownload() {
  const root = document.getElementById('pq-download-root');
  if (!root) return;
  root.innerHTML = downloadRootHtml();
  root.querySelectorAll('[data-channel]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.channel = btn.dataset.channel;
      renderDownload();
    });
  });
  root.querySelectorAll('[data-archive-version]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.archiveVersion = btn.dataset.archiveVersion;
      renderDownload();
    });
  });
  root.querySelectorAll('[data-component]').forEach((box) => {
    box.checked = state.selectedComponents.has(box.dataset.component);
    box.addEventListener('change', () => {
      if (box.checked) state.selectedComponents.add(box.dataset.component);
      else state.selectedComponents.delete(box.dataset.component);
    });
  });
  const compBtn = root.querySelector('#pq-components-download');
  if (compBtn) compBtn.addEventListener('click', () => {
    const info = releaseInfo();
    const chosen = (info.components || []).filter((c) => state.selectedComponents.has(c.id));
    const msg = root.querySelector('#pq-components-msg');
    if (!chosen.length) { msg.textContent = '一个都没勾，阿刺冷笑：那你点它干嘛？'; return; }
    chosen.forEach((c) => window.open(c.official || c.url || '#', '_blank', 'noopener'));
    msg.textContent = '选中的组件官网页面已打开，下载前记得看说明。';
  });
}

function guideView() {
  return `
  <section class="hero" style="padding-bottom:10px">
    <span class="eyebrow">阿刺使用指南</span>
    <h1>三步走，俩坑</h1>
    <p class="lead">别把阿刺当宠物，它不懂事，但它有用。</p>
  </section>
  <section class="card">
    <h2 id="usage">使用说明</h2>
    <div class="steps">
      <div class="step"><h3>创建你的第一个计划</h3>
        <p>打开 PlanQuest（网页版或客户端），点击「新建计划」。</p>
        <p>给计划起个名字，比如“今晚写完报告”。设定截止时间，保存为 .pqplan 文件。</p>
        <p>文件存哪都行——本地、网盘、U 盘、手机，全平台同步认账。</p>
      </div>
      <div class="step"><h3>让阿刺上岗</h3>
        <p>首次启动会让你从五种皮肤里选一个搭档。这个选择不可更改（重装也没用，数据在本地），选之前想清楚。选完之后，阿刺开始记录，并根据表现调整心情。</p>
      </div>
      <div class="step"><h3>日常怎么用</h3>
        <p>每天打开看一眼今天的计划。网页版随时开，安卓版锁屏也逃不掉。</p>
        <p>完成了就勾掉，阿刺记你一功。没完成也别删文件——删了它会更生气，连击直接断。</p>
        <p>连续打卡积累连击，阿刺态度慢慢变好（豪猪除外，它很难搞）。</p>
      </div>
    </div>
    <div class="pitfall"><strong>坑一：新建空白文件会覆盖原计划</strong><br>如果你在已有计划位置新建空 .pqplan，原计划被清空且无法恢复。这不是 Bug，是对“随手乱建文件”的惩罚。（阿刺可能扣你积分，别试。）</div>
    <div class="pitfall"><strong>坑二：顶罪不是你能求来的</strong><br>阿刺偶尔替你扛一次扣分，但：不能主动请求、不能规定时间、无法预测。它有自己判断和次数限制。所以，别指望它，靠自己。</div>
  </section>
  <section class="card section" id="stage-tasks">
    <h2 id="stage">阶段任务：一次性的活，绑死具体日期</h2>
    <p class="note">「阶段任务」和「计划」是两套东西：计划按星期重复、到点弹窗催你打卡；阶段任务是一次性的，绑定具体日期，有「待办 / 进行中 / 已完成」状态。从侧栏「阶段」进。这里的「里程」就是积分，同一个数字，可以扣成负数。</p>
    <div class="steps">
      <div class="step"><h3>模块一 · 阶段任务面板</h3>
        <p>左侧按日期分组列卡片，每张显示标题、描述、状态、所属日期、里程消耗。点卡片编辑；右键可标记完成 / 删除 / 复制；拖拽卡片到别的日期组就是改日期；顶部可按日期范围、状态、是否含白名单软件筛选。</p>
      </div>
      <div class="step"><h3>模块二 · 日历热度图</h3>
        <p>右上角日历用颜色深浅表示当天任务数：白 0 个、浅绿 1-3 个、中绿 4-7 个、深绿 8 个以上。鼠标悬停看当天任务总数、总消耗、总收入、净里程；净里程为负的日子边框标红。点日期开弹窗，左右箭头翻月，还有「今日」按钮。</p>
      </div>
      <div class="step"><h3>模块三 · 单日 / 多日弹窗</h3>
        <p>点日期开单日弹窗；按住 Shift 或 Ctrl 连点多个日期开多日弹窗。顶部显示日期范围和里程收支，中部按日期列任务，底部可添加任务、清空、关闭。清空会二次确认，写明「共 N 个任务，将扣除 N×10 里程，当前里程：X」；里程不够也能清，会扣成负数。</p>
      </div>
      <div class="step"><h3>模块四 · 编辑任务</h3>
        <p>字段：标题（必填，50 字内）、描述（200 字内）、所属日期、状态、标签。提交时检测描述里有没有白名单软件名（和守护模式共用同一份白名单）。改任何已存在的任务都要先输守护密码，一个字不改也得输。</p>
      </div>
      <div class="step"><h3>模块五 · 跳转导航</h3>
        <p>左右箭头翻月 / 周，「今日」回到当月并高亮今天；日期框支持 YYYY-MM-DD 或 YYYY年M月D日，回车跳转，非法日期提示「请输入有效日期」，未来日期也能跳。可切周 / 月视图。</p>
      </div>
    </div>
    <h3 style="margin-top:22px">里程扣费：只有三项收费，其余全免费</h3>
    <table class="compare-table">
      <thead><tr><th>操作</th><th>费用</th></tr></thead>
      <tbody>
        <tr><td>删除单个任务</td><td>−10 里程</td></tr>
        <tr><td>清空单日 / 多日</td><td>每个任务 −10（共 N×10）</td></tr>
        <tr><td>创建任务，描述含白名单词条</td><td>−10 里程</td></tr>
        <tr><td>编辑任务，「新增」白名单词条</td><td>−10 里程（同一批新增只收一次）</td></tr>
        <tr><td>创建 / 编辑，不含白名单词条</td><td>免费（编辑仍需守护密码）</td></tr>
        <tr><td>标记完成 / 复制 / 拖拽改日期</td><td>免费</td></tr>
        <tr><td>筛选 / 排序 / 跳转 / 开关弹窗</td><td>免费</td></tr>
        <tr><td>完成任务</td><td>按任务奖励里程入账（默认 +10）</td></tr>
      </tbody>
    </table>
    <div class="pitfall"><strong>里程扣成负数，灰名单自动升黑名单</strong><br>任一操作把里程扣成负数（比如删任务删到负债），守护模式的灰名单自动升级为黑名单，强制模式始终关闭。把里程挣回正数后，黑名单自动降回灰名单。白名单在「守护」页统一管理，改完即时生效，任务检测和进程监控一起变。</div>
  </section>
  <section class="card section faq" id="faq">
    <h2>常见问题（阿刺版）</h2>
    <details><summary>Q：浏览器说「通常不会下载」，是不是有病毒？</summary><p>A：没毒，是没买代码签名证书。Chrome / Edge 对无签名 exe 一律这句提示，下载量少的域名更容易撞上。点下载条上的「…」→ 保留就行；已经删了就去 <code>chrome://downloads</code> 点「保留危险文件」；双击再弹蓝框就点「更多信息」→「仍要运行」。怕麻烦直接下便携版 ZIP，不触发拦截。</p></details>
    <details><summary>Q：皮肤选错了能换吗？</summary><p>A：不能。重装也没用。数据在本地，删了重来才会重置，你舍得断连击吗？</p></details>
    <details><summary>Q：阿刺为什么不理我？</summary><p>A：看它心情。有的天生冷淡（比如豪猪），有的要养熟。多打卡，少摆烂，别问废话。</p></details>
    <details><summary>Q：.pqplan 文件能同步吗？网页版和安卓能打通吗？</summary><p>A：能。文件就是普通本地文件，网盘 / U 盘 / 手机全平台认账。阿刺跟文件走，你换设备它照样记你黑账。</p></details>
    <details><summary>Q：网页版能离线吗？安卓为啥没上架商店？</summary><p>A：网页版支持 PWA，断网能撑一会儿；安卓没上架，APK 直装，提示风险是阿刺在扎你，真没毒。</p></details>
    <details><summary>Q：安卓版和电脑版差多少？</summary><p>A：差得不多。v3.0 起手机上的提醒、朗读、剪贴板、文件导入导出、分享、震动、自习房、AI 盯学都走安卓原生接口，规则与电脑版同一份代码。真正没做的只有三样：屏幕共享（要 MediaProjection 授权）、跨网络异地联机、语音识别。手机还多四条系统限制：杀不掉别的 App（只能遮挡拦截）、后台可能被厂商省电清掉、精确闹钟与通知要手动授权、不随包带本地大模型。</p></details>
    <details><summary>Q：刺窝分类名咋是中文？能改不？</summary><p>A：我们顺手给你汉化了，看着不费劲。你非想改？那是你 GitHub 仓库的事，阿刺不管（建议别折腾，用着顺手就行）。</p></details>
    <details><summary>Q：支持哪些系统？收费吗？</summary><p>A：网页版（现代浏览器）、Windows、安卓。免费、开源、不注册。</p></details>
  </section>`;
}

function aboutView() {
  return `
  <section class="hero">
    <span class="eyebrow">关于</span>
    <h1>开源，免费，不伺候</h1>
    <p class="lead">PlanQuest 以开源协议发布，源码、更新日志与问题反馈全在 GitHub。没有账号体系，没有云端绑架，.pqplan 文件在哪，阿刺跟到哪。</p>
    <div class="btn-row">
      <a class="btn btn-primary" href="${SOURCE_URL}" target="_blank" rel="noopener">看源码</a>
      <a class="btn btn-ghost" href="${ISSUES_URL}" target="_blank" rel="noopener">提 Issue</a>
      <a class="btn btn-warn" href="mailto:${MAIL}">联系阿刺饲养员</a>
    </div>
  </section>
  <section class="card">
    <h3>开源协议</h3>
    <p class="muted">项目仓库内 LICENSE 文件为权威声明。想改阿刺的脾气？提 PR，别在群里喊。</p>
  </section>`;
}

/* ---------------- 路由与事件 ---------------- */
/* Beta 反馈圆点：官网下载页右下角被动入口，不弹窗、不推送。
   hover 显示提示，点击开 Issue；只在下载页出现。 */
function ensureBetaBadge(show) {
  let dot = document.getElementById('pq-beta-badge');
  if (!dot) {
    dot = document.createElement('a');
    dot.id = 'pq-beta-badge';
    dot.className = 'pq-beta-badge';
    dot.href = ISSUES_URL;
    dot.target = '_blank';
    dot.rel = 'noopener';
    dot.title = 'Beta 版本 · 点击反馈';
    dot.textContent = '?';
    (document.body || document.documentElement).appendChild(dot);
  }
  dot.style.display = show ? 'flex' : 'none';
}

function route() {
  const raw = location.hash.replace(/^#\/?/, '') || 'home';
  const [name, anchor] = raw.split('#');
  const page = ['home', 'download', 'guide', 'about'].includes(name) ? name : 'home';
  document.querySelector('.topbar .main-nav').outerHTML = navHtml(page);
  app.innerHTML = ({ home: homeView, download: downloadView, guide: guideView, about: aboutView })[page]();
  ensureBetaBadge(page === 'download');
  document.title = `PlanQuest · ${{ home: '带刺、记仇、偶尔背锅', download: '下载', guide: '阿刺使用指南', about: '关于' }[page]}`;

  bindSmartDownload();
  if (page === 'download') renderDownload();
  if (raw.startsWith('community')) { location.href = 'community.html'; return; }
  if (anchor) {
    requestAnimationFrame(() => document.getElementById(anchor)?.scrollIntoView({ behavior: 'smooth' }));
  }
}

document.getElementById('top-web-link').href = WEB_APP_URL;
window.addEventListener('hashchange', route);

loadRelease().then(route);
route();

/* PWA：注册极简离线缓存 */
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

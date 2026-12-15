/* PlanQuest 下载站：静态前端 + GitHub Release 后端 */
'use strict';

const REPO = 'supercalifragilisticexpialidociouer/PlanQuest';
const API_LATEST = `https://api.github.com/repos/${REPO}/releases/latest`;
const RELEASES_URL = `https://github.com/${REPO}/releases`;
/* Gitee 国内直连优先：助手 2 MB 单文件直下；其余大文件走分卷合并页 */
const GITEE_MERGE = 'gitee-merge.html';
const GITEE_ASSISTANT = 'https://gitee.com/supercalifragilisticexpialidociouer/PlanQuest/releases/download/v3.0.0/PlanQuest-install-assistant.exe';
/* 国内网络到 github.com 常超时；下载按钮走加速通道，字节与原资产一致。
   镜像会抽风，所以给两个：主通道 gh-proxy.com，备用 ghproxy.net。 */
const MIRROR_BASES = [
  `https://gh-proxy.com/https://github.com/${REPO}/releases/download/`,
  `https://ghproxy.net/https://github.com/${REPO}/releases/download/`,
];
const ISSUES_URL = `https://github.com/${REPO}/issues`;
const SOURCE_URL = `https://github.com/${REPO}`;
const REPO_URL_FOR_COMMUNITY = `${SOURCE_URL}/discussions`;
const MAIL = 'zirc0656@agent.qq.com';
/* 网页版与下载站同域：网页版就在 web/ 下，打开即同源共享状态 */
const WEB_APP_URL = location.protocol === 'file:' ? '../web/index.html' : 'web/index.html';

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
    version: v, channel: 'stable', releasedAt: '2026-12-02',
    notes: '认知层 v3.0：生理节律三条曲线、七个小球、模糊任务追问、今日复盘三问；契约誓言坐标、阿刺四副面孔、里程与契约金口径全部保留；旧数据不用迁移。',
    installer: { size: 234891163, sha256: 'd81ebad0db00ee3abdd6a1cdc7b1b86f15ffdec088c237e4f9de33bf61523736' },
    assistant: { size: 2125412, sha256: 'ffa1edb70e2ccccbe224464b92afecba5356362707b5fe12cf4d44934a45de11' },
    portable: { size: 271316089, sha256: '0dfb15c82ca4b4184ee62a24e49bf253d511b485b514fe331a0d00e9203b17d2' },
    portableBackup: { size: 271316089, sha256: '0dfb15c82ca4b4184ee62a24e49bf253d511b485b514fe331a0d00e9203b17d2' },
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
    components: base.components || [], policy: base.policy || { defaultSelected: [] },
  };
}

/* ---------------- 视图 ---------------- */
function navHtml(active) {
  return `
  <nav class="main-nav" aria-label="主导航">
    ${[['home', '首页'], ['download', '下载'], ['guide', '驯刺手册']]
      .map(([id, label]) => `<a href="#/${id}" class="${active === id ? 'active' : ''}">${label}</a>`)
      .join('')}
    <a href="community.html" title="刺窝：进来挨扎，出去变强。阿刺不陪你玩虚的。">刺窝</a>
  </nav>`;
}

function homeView() {
  const skins = [
    ['仙人掌', '嘴硬心软，骂你最凶但也最靠得住'],
    ['玫瑰', '优雅刻薄，记仇也记好，你对它好它就对你笑'],
    ['刺猬', '熟了才黏人，前期冷后期热，像只慢慢翻过来的小动物'],
    ['板栗', '不爱绕弯子，帮你可以，但会记账，说到做到'],
    ['豪猪', '生人勿近，不哄不惯不服就干，想赢得它的尊重？先证明你自己'],
  ];
  return `
  <section class="hero">
    <span class="eyebrow">带刺、记仇、偶尔背锅</span>
    <h1>别找鼓励机器了，<br>这儿只有阿刺。</h1>
    <p class="lead">PlanQuest 不是又一个待办清单。它是一个会跟你较劲、会骂你、偶尔还会替你背锅的自律搭子。</p>
    <div class="hero-actions btn-row">
      <a class="btn btn-primary" href="#/download">下载，领你的战友 →</a>
      <a class="btn btn-ghost" href="#/guide">先看驯刺手册</a>
    </div>
  </section>
  <section class="intro-block">
    <h2>还没决定要不要下？先听阿刺说两句</h2>
    <p>PlanQuest 不是又一个待办清单。</p>
    <p>它是一个会跟你较劲、会骂你、偶尔还会替你背锅的自律搭子。你打开它，不是为了看到一个温顺的鼓励机器——你看到的是一只带刺的小东西，叫阿刺。它不会哄你说“加油你可以的”，它会盯着你今天到底干了什么。你偷懒，它记着；你摆烂，它冷嘲热讽；你真扛不住了，它有时候会一声不吭帮你顶一次——但你求它没用，它什么时候心软，它自己说了算。</p>
    <h3 style="margin-top:26px">开局你可以从五种带刺的家伙里挑一个当搭档</h3>
    <div class="skin-list">${skins.map(([n, d]) => `<div class="skin">${n}<small>${d}</small></div>`).join('')}</div>
    <p>它们的脾气完全不同。选定之后不能换——所以挑的时候，想清楚你想要个什么样的搭子。</p>
    <h3 style="margin-top:26px">它怎么管你？很简单。</h3>
    <p>你写下计划，它盯着你执行。你完成，它心情好一点；你糊弄，它记你一笔。连续打卡会积累连击，阿刺对你的态度会慢慢变好。计划写崩了、文件被误删了？它可能替你扛一次扣分——也可能冷眼看着你自食其果。这套东西不讲道理，但它会让你真的动起来。</p>
    <p><strong>免费、开源、不用注册。</strong>全平台打通（网页 / Win / 安卓），.pqplan 文件在哪，阿刺跟到哪。下载，认领你的战友，然后开始服役（别指望它哄你）。</p>
  </section>
  <section class="card section" id="community-entry">
    <h2>去刺窝（吐槽 / 求援）</h2>
    <p>阿刺的窝建在 GitHub，不用注册新账号，拿你常用的 GitHub 号就能骂（发帖）。分类名我们偷偷汉化了，但窝的地址没变，老刺友直接进，新刺友别迷路。</p>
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
    <h1>选一个姿势，让阿刺扎你</h1>
    <p class="lead">版本可以换，皮肤选了就别反悔。别指望它聪明到识别你的系统——自己挑。</p>
  </section>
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
  ].filter((x) => x[1]).map(([label, sha]) => `<div class="hash-row"><b>${label}</b><code>${sha}</code></div>`).join('');

  const apkUrl = assetOf(info, 'PlanQuest.apk');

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
  <div class="download-cards">
    <div class="download-option">
      <span class="pill">新手推荐</span><h3>下载安装助手</h3>
      <p>PlanQuest-install-assistant.exe · ${fmtSize((info.assistant || {}).size)}</p>
      <p class="note">全中文向导，自动下载主程序，无需管理员权限。</p>
      <a class="btn btn-primary" href="${GITEE_ASSISTANT}">Gitee 下载</a>
      <a class="btn btn-ghost" href="${mirrorOf(info, 'PlanQuest-install-assistant.exe')}">加速直链</a>
      ${altLinks(info, 'PlanQuest-install-assistant.exe')}
    </div>
    <div class="download-option">
      <span class="pill">离线部署</span><h3>下载安装包</h3>
      <p>${setupName} · ${fmtSize((info.installer || {}).size)}</p>
      <p class="note">解包即用，适合离线安装或重复部署。</p>
      <a class="btn btn-primary" href="${GITEE_MERGE}?file=setup">Gitee 下载</a>
      <a class="btn btn-ghost" href="${mirrorOf(info, setupName)}">加速直链</a>
      ${altLinks(info, setupName)}
    </div>
    <div class="download-option">
      <span class="pill">绿色携带</span><h3>下载便携版</h3>
      <p>PlanQuest-win64-portable.zip · ${fmtSize((info.portable || {}).size)}</p>
      <p class="note">解压即用，数据存 %APPDATA%，换目录自动沿用。</p>
      <a class="btn btn-primary" href="${GITEE_MERGE}?file=portable">Gitee 下载</a>
      <a class="btn btn-ghost" href="${mirrorOf(info, 'PlanQuest-win64-portable.zip')}">加速直链</a>
      ${altLinks(info, 'PlanQuest-win64-portable.zip')}
      <a class="mirror" href="${assetOf(info, 'PlanQuest-win64-portable-backup.zip')}">便携版备用镜像（双源冗余，SHA256 一致）</a>
    </div>
  </div>
  <p class="note">下载按钮走 Gitee 国内直连（大文件自动抓齐分卷并合成原文件），加速通道兜底，文件与 GitHub Release 逐字节一致；想从原始地址下载，点上面的「查看发布页」。</p>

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
        <tr><td>是否需要管理员</td><td>❌ 不需要</td><td>❌ 不需要</td><td>❌ 不需要</td></tr>
        <tr><td>下载大小</td><td>${fmtSize((info.assistant || {}).size)}</td><td>${fmtSize((info.installer || {}).size)}</td><td>${fmtSize((info.portable || {}).size)}</td></tr>
        <tr><td>是否写注册表</td><td>❌</td><td>❌</td><td>❌</td></tr>
        <tr><td>数据目录</td><td>%APPDATA%</td><td>%APPDATA%</td><td>%APPDATA%（换目录沿用）</td></tr>
        <tr><td>自动更新</td><td>通过安装助手</td><td>手动</td><td>手动</td></tr>
      </tbody>
    </table>
  </section>

  <section class="card mobile-card">
    <div><h2>手机党别走错</h2>
      <p class="note">安卓 APK 直装，提示风险那是阿刺在扎你。不想装？直接开网页版，同一只阿刺盯着你。</p>
      <div class="btn-row">
        <a class="btn btn-primary" href="${apkUrl}">下载 APK</a>
        <a class="btn btn-ghost" href="${WEB_APP_URL}" target="_blank" rel="noopener">打开网页版（免安装）</a>
      </div>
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
    <span class="eyebrow">驯刺手册</span>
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
    <div class="pitfall"><strong>坑一：新建空白文件会覆盖原计划</strong><br>如果你在已有计划位置新建空 .pqplan，原计划被清空且无法恢复。这不是 Bug，是对“随手乱建文件”的惩罚。（阿刺可能扣你里程，别试。）</div>
    <div class="pitfall"><strong>⚠️ 坑二：顶罪不是你能求来的</strong><br>阿刺偶尔替你扛一次扣分，但：不能主动请求、不能规定时间、无法预测。它有自己判断和次数限制。所以，别指望它，靠自己。</div>
  </section>
  <section class="card section faq" id="faq">
    <h2>常见问题（阿刺版）</h2>
    <details><summary>Q：皮肤选错了能换吗？</summary><p>A：不能。重装也没用。数据在本地，删了重来才会重置，你舍得断连击吗？</p></details>
    <details><summary>Q：阿刺为什么不理我？</summary><p>A：看它心情。有的天生冷淡（比如豪猪），有的要养熟。多打卡，少摆烂，别问废话。</p></details>
    <details><summary>Q：.pqplan 文件能同步吗？网页版和安卓能打通吗？</summary><p>A：能。文件就是普通本地文件，网盘 / U 盘 / 手机全平台认账。阿刺跟文件走，你换设备它照样记你黑账。</p></details>
    <details><summary>Q：网页版能离线吗？安卓为啥没上架商店？</summary><p>A：网页版支持 PWA，断网能撑一会儿；安卓没上架，APK 直装，提示风险是阿刺在扎你，真没毒。</p></details>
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
function route() {
  const raw = location.hash.replace(/^#\/?/, '') || 'home';
  const [name, anchor] = raw.split('#');
  const page = ['home', 'download', 'guide', 'about'].includes(name) ? name : 'home';
  document.querySelector('.topbar .main-nav').outerHTML = navHtml(page);
  app.innerHTML = ({ home: homeView, download: downloadView, guide: guideView, about: aboutView })[page]();
  document.title = `PlanQuest · ${{ home: '带刺、记仇、偶尔背锅', download: '下载', guide: '驯刺手册', about: '关于' }[page]}`;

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

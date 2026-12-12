/* 幂等补丁：把「发图片 / 复制链接」合成一个统一「分享」入口。
 *  web/app.js 已手工改好，这里把同一组改动打到其余四端与镜像的 app.js，并同步 styles.css。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const WEB = path.join(ROOT, 'web');
const THEME_SRC = path.join(WEB, 'styles.css');

const TARGETS = [
  path.join(ROOT, 'tauri-app/frontend'),
  path.join(ROOT, 'src/renderer'),
  path.join(ROOT, 'android-app/www'),
  'C:/Users/18824/Desktop/planquest/web',
  'C:/Users/18824/Desktop/planquest/src/renderer',
  'C:/Users/18824/Desktop/planquest/dist/PlanQuest-win64/resources/app/src/renderer',
  'C:/Users/18824/Desktop/planquest/android-app/www',
  'E:/planquest/web',
  'E:/planquest/src/renderer',
  'E:/planquest/tauri-app/frontend',
  'E:/planquest/android-app/www',
  'E:/planquest/dist/PlanQuest-win64/resources/app/src/renderer',
];

const CHOOSER = `
/* 统一分享入口：图片 / 链接二选一，避免两个并列按钮让用户困惑 */
function openShareChooser(plans, title) {
  const arr = Array.isArray(plans) ? plans : [plans];
  if (!arr.length) return toast('没有可分享的计划', '', true);
  const mask = document.createElement('div');
  mask.className = 'modal-mask';
  mask.innerHTML = \`
    <div class="modal" style="width:420px">
      <h2>分享\${title ? ' · ' + esc(title) : ''}</h2>
      <p class="form-hint">选一种方式发给朋友：图片适合晒进度，链接适合让对方粘贴后直接导入计划。</p>
      <div class="pq-share-choice">
        <button type="button" class="pq-share-opt" data-share-way="image">
          <b>发图片</b><span>生成打卡海报，公开哪些字段由你逐项勾选</span>
        </button>
        <button type="button" class="pq-share-opt" data-share-way="link">
          <b>复制链接</b><span>生成文本链接，对方粘贴到 PlanQuest 即可预览导入</span>
        </button>
      </div>
      <div class="form-foot"><button class="btn ghost" data-share-way="cancel">取消</button></div>
    </div>\`;
  $('#modal-root').appendChild(mask);
  mask.addEventListener('click', async (e) => {
    const way = e.target.closest('[data-share-way]')?.dataset.shareWay;
    if (!way) return;
    mask.remove();
    if (way === 'image') { openSharePanel(arr); return; }
    if (way !== 'link') return;
    const link = window.PQTextLink ? PQTextLink.planLink(arr) : '';
    if (!link) return toast('链接生成失败', '', true);
    try {
      await api.clipboardWrite(link);
      toast('链接已复制', '发到微信，对方粘贴即可预览导入', false);
    } catch (_) { showTextLinkDialog(link, \`\${arr.length} 项计划\`); }
  });
}

`;

const PAIRS = [
  {
    a: `/* 预览并导入一个文本链接载荷 */`,
    b: CHOOSER + `/* 预览并导入一个文本链接载荷 */`,
    add: true,
  },
  {
    a: `data-planlink="\${p.id}" title="复制链接（发微信，对方粘贴即可导入）"`,
    b: `data-shareplan="\${p.id}" title="分享（发图片或复制链接）"`,
  },
  {
    a: `<button class="btn ghost small" id="copy-plan-links" title="可复制全部 / 普通 / 契约 / 阶段，或勾选部分">\${uiIcon('link')} 复制链接</button>`,
    b: `<button class="btn ghost small" id="share-plan-links" title="选发图片或复制链接，可勾选全部 / 普通 / 契约 / 阶段计划">\${uiIcon('link')} 分享</button>`,
  },
  {
    a: `  $('#copy-plan-links') && ($('#copy-plan-links').onclick = copyPlansLinks);`,
    b: `  $('#share-plan-links') && ($('#share-plan-links').onclick = async () => {
    const picked = await pickPlansDialog('分享计划 · 选择计划', 'link');
    if (picked) openShareChooser(pickedToPlans(picked), \`\${picked.length} 项计划\`);
  });`,
  },
  {
    a: `  $$('[data-planlink]').forEach((el) => {
    el.onclick = async () => {
      const p = state.plans.find((x) => x.id === el.dataset.planlink);
      if (!p || !window.PQTextLink) return;
      const link = PQTextLink.planLink([p]);
      try {
        await api.clipboardWrite(link);
        toast('链接已复制', '发到微信，对方在 PlanQuest 里粘贴即可看到并导入', false);
      } catch (_) {
        showTextLinkDialog(link, p.title);
      }
    };
  });`,
    b: `  $$('[data-shareplan]').forEach((el) => {
    el.onclick = () => {
      const p = state.plans.find((x) => x.id === el.dataset.shareplan);
      if (p) openShareChooser([p], p.title);
    };
  });`,
  },
  {
    a: `id="open-share">生成分享海报</button>`,
    b: `id="open-share">分享</button>`,
  },
  {
    a: `  if (shareBtn) shareBtn.onclick = openSharePanel;`,
    b: `  if (shareBtn) shareBtn.onclick = () => openShareChooser(state.todayPlans || [], '今日进度');`,
  },
  {
    a: `  if (shareSetBtn) shareSetBtn.onclick = () => openSharePanel();`,
    b: `  if (shareSetBtn) shareSetBtn.onclick = () => openShareChooser(state.todayPlans || [], '今日进度');`,
  },
  {
    a: `function openSharePanel() {
  if (!window.PQShare) {
    toast('分享模块未加载', '', true);
    return;
  }
  const plans = (state.todayPlans || []).map((p) => ({ title: p.title, done: p.status === 'done' }));`,
    b: `function openSharePanel(plansOverride) {
  if (!window.PQShare) {
    toast('分享模块未加载', '', true);
    return;
  }
  const src = (Array.isArray(plansOverride) && plansOverride.length) ? plansOverride : (state.todayPlans || []);
  const plans = src.map((p) => ({ title: p.title, done: p.status === 'done' }));`,
  },
];

function patchApp(file) {
  if (!fs.existsSync(file)) return 'MISS';
  const raw = fs.readFileSync(file, 'utf8');
  const crlf = raw.indexOf('\r\n') >= 0;
  let s = raw.replace(/\r\n/g, '\n');
  let n = 0;
  for (const p of PAIRS) {
    if (p.add) {
      if (s.indexOf('function openShareChooser(') < 0 && s.indexOf(p.a) >= 0) { s = s.replace(p.a, p.b); n++; }
      continue;
    }
    if (s.indexOf(p.a) >= 0) { s = s.replace(p.a, p.b); n++; }
  }
  const out = crlf ? s.replace(/\n/g, '\r\n') : s;
  if (out !== raw) fs.writeFileSync(file, out, 'utf8');
  return n;
}

for (const dir of TARGETS) {
  if (!fs.existsSync(dir)) { console.log('SKIP', dir); continue; }
  fs.copyFileSync(THEME_SRC, path.join(dir, 'styles.css'));
  console.log(dir.padEnd(76), 'app edits:', patchApp(path.join(dir, 'app.js')), 'styles:OK');
}
console.log('done');

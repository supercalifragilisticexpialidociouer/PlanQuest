/* 幂等补丁：需求1
 *  A) 首启名片 showProfileStep：values 加 socialId；绑定「换一个 ID」与 ID reaction；
 *  B) 学习页 renderStudy 的简版「我的社交身份」块 → 名片摘要 + 「修改名片和 ID」按钮；
 *  C) 新增 openCardEditor()：弹窗里就地编辑 头像 / 昵称 / ID / 简介，复用 api.profileUpdate。
 * 五端 app.js 同源（web / tauri / renderer / android）。可重复运行。
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const TARGETS = [
  'web/app.js',
  'tauri-app/frontend/app.js',
  'src/renderer/app.js',
  'android-app/www/app.js',
];

function patchApp(file) {
  let s = fs.readFileSync(file, 'utf8');
  const before = s;
  let n = 0;

  // A1) values() 加 socialId
  const a1old = `      city: (mask.querySelector('#pq-setup-city') || {}).value || '',
    };
  }`;
  const a1new = `      city: (mask.querySelector('#pq-setup-city') || {}).value || '',
      socialId: (mask.querySelector('#pq-setup-sid') || {}).value || '',
    };
  }`;
  if (s.includes(a1old) && !s.includes("socialId: (mask.querySelector('#pq-setup-sid')")) {
    s = s.replace(a1old, a1new); n++;
  }

  // A2) 在 paintPreview 定义前插入 ID 换一个 + reaction（绑在 citySel 之后、paintPreview() 首次调用之前）
  const a2old = `  if (citySel) citySel.onchange = paintPreview;
  paintPreview();
}`;
  const a2new = `  if (citySel) citySel.onchange = paintPreview;
  /* 首启 ID：换一个随机 + 输入时阿刺 reaction（填完点保存才真正落库） */
  const sidEl = mask.querySelector('#pq-setup-sid');
  const reroll = mask.querySelector('#pq-setup-sid-reroll');
  if (reroll && sidEl) reroll.onclick = () => {
    sidEl.value = SET.genSocialId ? SET.genSocialId() : ('PQ-' + Math.random().toString(36).slice(2, 8).toUpperCase());
    paintPreview();
    try { showGreetCard({ tag: '阿刺', text: SET.getAciReaction('socialId', sidEl.value, values()).text }); } catch (_) {}
  };
  if (sidEl) sidEl.addEventListener('input', () => {
    paintPreview();
    clearTimeout(sidEl.__pqReactT);
    sidEl.__pqReactT = setTimeout(() => {
      try { showGreetCard({ tag: '阿刺', text: SET.getAciReaction('socialId', sidEl.value, values()).text }); } catch (_) {}
    }, 700);
  });
  paintPreview();
}`;
  if (s.includes(a2old) && !s.includes("sidEl.__pqReactT")) {
    s = s.replace(a2old, a2new); n++;
  }

  // B) 学习页简版社交身份块 → 名片摘要 + 修改按钮
  const bOld = `      <div class="pq-social-id">
        <div class="pq-sid-title">我的社交身份 <span class="sd">· 军团 / 自习房 / 海报里显示这个名字，加好友也用它</span></div>
        <div class="pq-sid-row">
          <label>ID</label>
          <input class="input" id="pq-sid-id" maxlength="16" value="\${esc(p.socialId || '')}" placeholder="2~16 字，可自己设置" />
          <label>简介</label>
          <input class="input" id="pq-sid-bio" maxlength="80" value="\${esc(p.bio || '')}" placeholder="一句话介绍自己（选填）" />
        </div>
        <div class="pq-sid-note">ID 就是你的社交名片；不填会自动生成一个。别人要和你在自习房/军团结缘后才能拿到你的匹配码。</div>
      </div>`;
  const bNew = `      <div class="pq-social-id pq-mycard-brief">
        <div class="pq-sid-title">我的名片和 ID <span class="sd">· 军团 / 自习房 / 海报里显示它，加好友也用它</span></div>
        <div class="pq-mycard-line">
          <span class="pq-mycard-avatar">\${esc(p.avatarImg ? '图' : (p.avatar || '我'))}</span>
          <span class="pq-mycard-name">\${esc(p.name || '我')}</span>
          <span class="pq-mycard-id">\${esc(p.socialId || '未设置')}</span>
          <button type="button" class="btn small" id="pq-mycard-edit">修改名片和 ID</button>
        </div>
        <div class="pq-sid-note">\${p.bio ? esc(p.bio) : '一句话简介还没填，点右边补上。'} 首启填名片时就要定 ID；想改随时点「修改名片和 ID」。</div>
      </div>`;
  if (s.includes(bOld)) {
    s = s.replace(bOld, bNew); n++;
  }

  // C1) #id-save 逻辑里去掉不存在的 #pq-sid-id/#pq-sid-bio（块已被替换），避免读 null
  const c1old = `    const patch = {
      name: $('#id-name').value.trim() || '我',
      avatar: $('#avatar-row .sel')?.dataset.v || '',
      bio: $('#pq-sid-bio') ? $('#pq-sid-bio').value.trim() : '',
    };
    const sid = $('#pq-sid-id') ? $('#pq-sid-id').value.trim() : '';
    if (sid) patch.socialId = sid;`;
  const c1new = `    const patch = {
      name: $('#id-name').value.trim() || '我',
      avatar: $('#avatar-row .sel')?.dataset.v || '',
    };`;
  if (s.includes(c1old)) { s = s.replace(c1old, c1new); n++; }

  // C2) 绑定「修改名片和 ID」按钮（放在 #id-save 绑定之后）
  const c2old = `  $$('#avatar-row .emoji-opt').forEach((b) => {
    b.onclick = () => {
      $$('#avatar-row .sel').forEach((x) => x.classList.remove('sel'));`;
  const c2new = `  $('#pq-mycard-edit') && ($('#pq-mycard-edit').onclick = () => openCardEditor());
  $$('#avatar-row .emoji-opt').forEach((b) => {
    b.onclick = () => {
      $$('#avatar-row .sel').forEach((x) => x.classList.remove('sel'));`;
  if (s.includes(c2old) && !s.includes("$('#pq-mycard-edit') &&")) { s = s.replace(c2old, c2new); n++; }

  // C3) 新增 openCardEditor 函数（插在 showQuitWarn 之前，全局可调用）
  const anchor = `/* 退出前置：算清账再让你走 */`;
  const fn = `/* 修改名片和 ID：弹窗就地编辑 头像 / 昵称 / ID / 简介，保存走 api.profileUpdate。
   与好友区那套卡片编辑器字段一致，但独立绑定，避免依赖 #view 的渲染上下文。 */
function openCardEditor() {
  const p = (state && state.profile) || {};
  const SID = window.PQSocialId;
  const presets = (typeof AVATARS !== 'undefined' && AVATARS) || ['我', '刺', '韧', '锐', '静', '野', '稳', '光', '风', '山', '海', '星'];
  const mask = document.createElement('div');
  mask.className = 'modal-mask';
  let draftImg = p.avatarImg || '';
  mask.innerHTML = '<div class="modal" style="width:460px"><h3>修改名片和 ID</h3>' +
    '<div class="pq-card-edit-avatar" id="pq-ce-avatar">' + (draftImg ? '<img src="' + esc(draftImg) + '" alt="头像" />' : esc(p.avatar || '我')) + '</div>' +
    '<div class="pq-card-edit-faces" id="pq-ce-faces">' + presets.map((a) =>
      '<button type="button" class="pq-scard-face' + (!draftImg && a === (p.avatar || '我') ? ' sel' : '') + '" data-v="' + esc(a) + '">' + esc(a) + '</button>').join('') +
    '<label class="pq-scard-face upload" title="上传自定义头像（自动压缩，只存本机）">＋<input type="file" id="pq-ce-file" accept="image/*" hidden /></label></div>' +
    '<div class="pq-card-edit-fields">' +
    '<label>昵称 <input class="input" id="pq-ce-name" maxlength="12" value="' + esc(p.name || '我') + '" /></label>' +
    '<label>ID <input class="input" id="pq-ce-id" maxlength="16" value="' + esc(p.socialId || '') + '" placeholder="2~16 字" /></div>' +
    '<label class="pq-card-edit-bio">简介 <input class="input" id="pq-ce-bio" maxlength="80" value="' + esc(p.bio || '') + '" placeholder="一句话介绍自己（选填）" /></label>' +
    '<div class="btn-row" style="margin-top:12px;justify-content:flex-end"><button class="btn ghost" id="pq-ce-cancel">取消</button><button class="btn" id="pq-ce-save">保存</button></div>' +
    '<div class="sd" style="margin-top:8px">ID 是别人加你 / 军团 / 海报里看到的名字；图片压到 96×96 只存本机，不上传。</div></div>';
  $('#modal-root').appendChild(mask);
  const av = mask.querySelector('#pq-ce-avatar');
  mask.querySelectorAll('#pq-ce-faces .pq-scard-face[data-v]').forEach((b) => {
    b.onclick = () => {
      mask.querySelectorAll('#pq-ce-faces .pq-scard-face').forEach((x) => x.classList.remove('sel'));
      b.classList.add('sel'); draftImg = '';
      if (av) av.textContent = b.dataset.v;
    };
  });
  const file = mask.querySelector('#pq-ce-file');
  if (file) file.onchange = () => {
    const f = file.files && file.files[0];
    if (!f || !/^image\\//.test(f.type)) return toast('这张不是图片', '', true);
    const rd = new FileReader();
    rd.onload = () => {
      const im = new Image();
      im.onload = () => {
        const c = document.createElement('canvas'); c.width = c.height = 96;
        const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 96, 96);
        const side = Math.min(im.width, im.height);
        g.drawImage(im, (im.width - side) / 2, (im.height - side) / 2, side, side, 0, 0, 96, 96);
        draftImg = c.toDataURL('image/jpeg', 0.72);
        if (av) av.innerHTML = '<img src="' + draftImg + '" alt="头像" />';
        mask.querySelectorAll('#pq-ce-faces .pq-scard-face').forEach((x) => x.classList.remove('sel'));
      };
      im.src = rd.result;
    };
    rd.readAsDataURL(f);
  };
  mask.querySelector('#pq-ce-cancel').onclick = () => mask.remove();
  mask.addEventListener('click', (e) => { if (e.target === mask) mask.remove(); });
  mask.querySelector('#pq-ce-save').onclick = async () => {
    const patch = {
      name: mask.querySelector('#pq-ce-name').value.trim() || '我',
      bio: mask.querySelector('#pq-ce-bio').value.trim(),
    };
    const sid = SID && SID.normId ? SID.normId(mask.querySelector('#pq-ce-id').value) : mask.querySelector('#pq-ce-id').value.trim();
    if (sid) patch.socialId = sid;
    const faceSel = mask.querySelector('#pq-ce-faces .pq-scard-face.sel[data-v]');
    if (faceSel && !draftImg) patch.avatar = faceSel.dataset.v;
    if (draftImg) patch.avatarImg = draftImg;
    const r = await api.profileUpdate(patch);
    if (r && r.ok === false) return toast('没存成', r.message || '', true);
    if (state && state.profile) {
      state.profile.name = patch.name;
      state.profile.bio = patch.bio;
      if (patch.socialId) state.profile.socialId = patch.socialId;
      if (patch.avatar) state.profile.avatar = patch.avatar;
      if (patch.avatarImg) state.profile.avatarImg = patch.avatarImg;
    }
    mask.remove();
    toast('名片和 ID 已保存', '军团 / 自习房 / 海报里现在显示它');
    try { render(false); } catch (_) {}
  };
}

/* 退出前置：算清账再让你走 */`;
  if (!s.includes('function openCardEditor()') && s.includes(anchor)) {
    s = s.replace(anchor, fn); n++;
  }

  if (s !== before) fs.writeFileSync(file, s, 'utf8');
  return n;
}

let total = 0;
for (const rel of TARGETS) {
  const f = path.join(ROOT, rel);
  if (!fs.existsSync(f)) { console.log('SKIP (missing) ' + rel); continue; }
  const n = patchApp(f);
  total += n;
  console.log((n ? 'PATCHED ' + n : 'NOCHANGE') + '  ' + rel);
}
console.log('total edits:', total);

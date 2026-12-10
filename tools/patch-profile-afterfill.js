/* 名片交互修正：不是「阿刺看着你填」逐项冒泡，而是「填完后阿刺发消息」。
 *  - 去掉填写过程中的逐项反应气泡（nickname/gender/birthday/region 的 say 调用）；
 *  - 气泡区改静态提示；
 *  修订边界：从 function showProfileStep 到 function maybeStartGuide 之前。
 * 五端同源。幂等。 */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const ENDS = ['planquest/web', 'planquest-web', 'planquest/src/renderer',
  'planquest/android-app/www', 'planquest/tauri-app/frontend'];
let changed = 0;

const START = 'function showProfileStep(SET, done) {';
const END = 'function maybeStartGuide(delay = 700) {';

const NEW_FN = `function showProfileStep(SET, done) {
  const maskHost = $('#modal-root') || document.body;
  maskHost.insertAdjacentHTML('beforeend', SET.html(state && state.profile));
  const mask = maskHost.querySelector('.pq-setup-mask');
  if (!mask) { done(); return; }
  function values() {
    return {
      nickname: (mask.querySelector('#pq-setup-nick') || {}).value || '',
      gender: (mask.querySelector('.pq-setup-gender.sel') || { dataset: {} }).dataset.g || '保密',
      birthday: (mask.querySelector('#pq-setup-birth') || {}).value || '',
      province: (mask.querySelector('#pq-setup-prov') || {}).value || '',
      city: (mask.querySelector('#pq-setup-city') || {}).value || '',
    };
  }
  /* 预览卡实时算（头像/欢迎语/标签），但阿刺不边填边说话——填完再发消息 */
  function paintPreview() {
    const pv = SET.getAciPreview(values());
    const av = mask.querySelector('#pq-ac-avatar'); if (av) av.innerHTML = pv.avatarSvg;
    const we = mask.querySelector('#pq-ac-welcome'); if (we) we.textContent = pv.welcome;
    const tg = mask.querySelector('#pq-ac-tags');
    if (tg) tg.innerHTML = pv.tags.map((t) => '<span class="pq-ac-tag">' + esc(t) + '</span>').join('');
  }
  const finish = async (save) => {
    const v = values();
    if (save) {
      const patch = SET.toProfilePatch(v);
      try {
        const r = await api.profileUpdate(patch);
        if (r && r.ok === false) toast('没存成', r.message || '', true);
        else SET.applyToState(state, patch);
      } catch (_) {}
    }
    localStorage.setItem('pq.profileSetupDone', '1');
    const pv = SET.getAciPreview(v);
    mask.remove();
    /* 填完后阿刺才发消息（不是边填边说），用欢迎语；跳过则给一句轻的 */
    try { showGreetCard({ tag: '阿刺', text: save ? pv.welcome : '行，先记着。想改随时去好友区找我。' }); } catch (_) {}
    done();
  };
  mask.querySelector('#pq-setup-save').onclick = () => finish(true);
  mask.querySelector('#pq-setup-later').onclick = () => finish(false);
  mask.addEventListener('click', (e) => { if (e.target === mask) finish(false); });
  const nick = mask.querySelector('#pq-setup-nick');
  if (nick) nick.addEventListener('input', paintPreview);
  mask.querySelectorAll('.pq-setup-gender').forEach((b) => {
    b.onclick = () => {
      mask.querySelectorAll('.pq-setup-gender').forEach((x) => x.classList.remove('sel'));
      b.classList.add('sel');
      paintPreview();
    };
  });
  const birth = mask.querySelector('#pq-setup-birth');
  if (birth) birth.onchange = () => {
    const z = mask.querySelector('#pq-setup-zodiac');
    if (z) z.textContent = birth.value ? SET.zodiac(birth.value) : '用来算年龄和星座，纯本地';
    paintPreview();
  };
  const prov = mask.querySelector('#pq-setup-prov');
  const citySel = mask.querySelector('#pq-setup-city');
  if (prov) prov.onchange = () => {
    const cities = (SET.REGIONS[prov.value] || []).slice();
    citySel.innerHTML = ['<option value="">城市（选填）</option>'].concat(cities.map((c) => '<option value="' + c + '">' + c + '</option>')).join('');
    paintPreview();
  };
  if (citySel) citySel.onchange = paintPreview;
  paintPreview();
}
`;

for (const dir of ENDS) {
  const appPath = path.join(ROOT, dir, 'app.js');
  if (!fs.existsSync(appPath)) continue;
  let s = fs.readFileSync(appPath, 'utf8');
  if (s.includes('填完点保存，阿刺有话跟你说') && !s.includes('function say(text, dur)')) {
    console.log('SKIP app ' + dir);
    continue;
  }
  const a = s.indexOf('function showProfileStep(SET, done) {');
  const b = s.indexOf('function maybeStartGuide(', a);
  if (a >= 0 && b > a) {
    s = s.slice(0, a) + NEW_FN + '\n' + s.slice(b);
    fs.writeFileSync(appPath, s, 'utf8');
    console.log('PATCHED app ' + dir);
    changed++;
  } else {
    console.log('  WARN anchor ' + dir);
  }

  // pq-profile-setup.js 气泡静态文案
  const modPath = path.join(ROOT, dir, 'pq-profile-setup.js');
  if (fs.existsSync(modPath)) {
    let m = fs.readFileSync(modPath, 'utf8');
    if (m.includes('先在左边填点什么，我看着呢。')) {
      m = m.replace('先在左边填点什么，我看着呢。', '填完点保存，阿刺有话跟你说。');
      fs.writeFileSync(modPath, m, 'utf8');
      console.log('  module bubble ' + dir);
    }
  }
}

// 源脚本 patch-firstboot-flow.js 也同步（留档）
{
  const f = path.join(ROOT, 'planquest/tools/patch-firstboot-flow.js');
  if (fs.existsSync(f)) {
    let t = fs.readFileSync(f, 'utf8');
    t = t.replace('先在左边填点什么，我看着呢。', '填完点保存，阿刺有话跟你说。');
    fs.writeFileSync(f, t, 'utf8');
    console.log('SYNC source patch script');
  }
}

console.log('TOTAL changes = ' + changed);

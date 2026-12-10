/* 首启流程编排：定锚点 → 填名片（右侧实时预览） → 新手说明。
 * 修掉原来的并发冲突：锚点靠 900ms 定时器、名片靠 await Promise，实际会「名片→锚点→说明」，
 * 且两者可能重叠。这里改成一条串行链，任何一步跳过都不卡住后面。
 * 五端同源：web / planquest-web / renderer / android / tauri。
 * 幂等：检测到 runFirstBootFlow 已存在则跳过。 */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');

const ENDS = [
  'planquest/web',
  'planquest-web',
  'planquest/src/renderer',
  'planquest/android-app/www',
  'planquest/tauri-app/frontend',
];

/* 新的编排函数定义，插在 maybeStartGuide 之前 */
const FLOW_FNS = [
  '/* ===== 首启三步编排：定锚点 → 填名片 → 新手说明（串行，跳过不卡顿） ===== */',
  'function runFirstBootFlow(idn) {',
  '  return new Promise((resolve) => {',
  '    const afterVow = () => {',
  '      const SET = window.PQProfileSetup;',
  '      const doneKey = \'pq.profileSetupDone\';',
  '      const next = () => { maybeStartGuide(500); setTimeout(resolve, 0); };',
  '      if (!SET || localStorage.getItem(doneKey)) { next(); return; }',
  '      showProfileStep(SET, next);',
  '    };',
  '    if (idn && idn.needVow) setTimeout(() => showVowModal(afterVow), 250);',
  '    else afterVow();',
  '  });',
  '}',
  '',
  '/* 首启第二步：名片 + 右侧 30% 实时预览；气泡排队、不重叠；纯前端不发请求。 */',
  'function showProfileStep(SET, done) {',
  '  const maskHost = $(\'#modal-root\') || document.body;',
  '  maskHost.insertAdjacentHTML(\'beforeend\', SET.html(state && state.profile));',
  '  const mask = maskHost.querySelector(\'.pq-setup-mask\');',
  '  if (!mask) { done(); return; }',
  '  const bubble = mask.querySelector(\'#pq-ac-bubble\');',
  '  let queue = [], busy = false;',
  '  function say(text, dur) {',
  '    queue.push({ text: text, dur: dur || 2600 });',
  '    if (!busy) pump();',
  '  }',
  '  function pump() {',
  '    if (!queue.length) { busy = false; return; }',
  '    busy = true;',
  '    const it = queue.shift();',
  '    if (!bubble) { setTimeout(pump, it.dur); return; }',
  '    bubble.textContent = it.text;',
  '    bubble.classList.add(\'show\');',
  '    setTimeout(() => { bubble.classList.remove(\'show\'); setTimeout(pump, 200); }, it.dur);',
  '  }',
  '  function values() {',
  '    return {',
  '      nickname: (mask.querySelector(\'#pq-setup-nick\') || {}).value || \'\',',
  '      gender: (mask.querySelector(\'.pq-setup-gender.sel\') || { dataset: {} }).dataset.g || \'保密\',',
  '      birthday: (mask.querySelector(\'#pq-setup-birth\') || {}).value || \'\',',
  '      province: (mask.querySelector(\'#pq-setup-prov\') || {}).value || \'\',',
  '      city: (mask.querySelector(\'#pq-setup-city\') || {}).value || \'\',',
  '    };',
  '  }',
  '  function paintPreview() {',
  '    const pv = SET.getAciPreview(values());',
  '    const av = mask.querySelector(\'#pq-ac-avatar\'); if (av) av.innerHTML = pv.avatarSvg;',
  '    const we = mask.querySelector(\'#pq-ac-welcome\'); if (we) we.textContent = pv.welcome;',
  '    const tg = mask.querySelector(\'#pq-ac-tags\');',
  '    if (tg) tg.innerHTML = pv.tags.map((t) => \'<span class="pq-ac-tag">\' + esc(t) + \'</span>\').join(\'\');',
  '  }',
  '  const finish = async (save) => {',
  '    if (save) {',
  '      const patch = SET.toProfilePatch(values());',
  '      try {',
  '        const r = await api.profileUpdate(patch);',
  '        if (r && r.ok === false) toast(\'没存成\', r.message || \'\', true);',
  '        else SET.applyToState(state, patch);',
  '      } catch (_) {}',
  '    }',
  '    localStorage.setItem(\'pq.profileSetupDone\', \'1\');',
  '    mask.remove();',
  '    done();',
  '  };',
  '  mask.querySelector(\'#pq-setup-save\').onclick = () => finish(true);',
  '  mask.querySelector(\'#pq-setup-later\').onclick = () => finish(false);',
  '  mask.addEventListener(\'click\', (e) => { if (e.target === mask) finish(false); });',
  '  const nick = mask.querySelector(\'#pq-setup-nick\');',
  '  let nickTimer = 0;',
  '  if (nick) nick.addEventListener(\'input\', () => {',
  '    paintPreview();',
  '    clearTimeout(nickTimer);',
  '    nickTimer = setTimeout(() => { const r = SET.getAciReaction(\'nickname\', nick.value, values()); say(r.text, r.duration); }, 500);',
  '  });',
  '  mask.querySelectorAll(\'.pq-setup-gender\').forEach((b) => {',
  '    b.onclick = () => {',
  '      mask.querySelectorAll(\'.pq-setup-gender\').forEach((x) => x.classList.remove(\'sel\'));',
  '      b.classList.add(\'sel\');',
  '      paintPreview();',
  '      const r = SET.getAciReaction(\'gender\', b.dataset.g, values()); say(r.text, r.duration);',
  '    };',
  '  });',
  '  const birth = mask.querySelector(\'#pq-setup-birth\');',
  '  if (birth) birth.onchange = () => {',
  '    const z = mask.querySelector(\'#pq-setup-zodiac\');',
  '    if (z) z.textContent = birth.value ? SET.zodiac(birth.value) : \'用来算年龄和星座，纯本地\';',
  '    paintPreview();',
  '    const r = SET.getAciReaction(\'birthday\', birth.value, values()); say(r.text, r.duration);',
  '  };',
  '  const prov = mask.querySelector(\'#pq-setup-prov\');',
  '  const citySel = mask.querySelector(\'#pq-setup-city\');',
  '  if (prov) prov.onchange = () => {',
  '    const cities = (SET.REGIONS[prov.value] || []).slice();',
  '    citySel.innerHTML = [\'<option value="">城市（选填）</option>\'].concat(cities.map((c) => \'<option value="\' + c + \'">\' + c + \'</option>\')).join(\'\');',
  '    paintPreview();',
  '    const r = SET.getAciReaction(\'region\', { province: prov.value, city: citySel.value }, values()); say(r.text, r.duration);',
  '  };',
  '  if (citySel) citySel.onchange = () => {',
  '    paintPreview();',
  '    const r = SET.getAciReaction(\'region\', { province: prov && prov.value, city: citySel.value }, values()); say(r.text, r.duration);',
  '  };',
  '  paintPreview();',
  '  say(\'先在左边填点什么，我看着呢。\', 2400);',
  '}',
  '',
].join('\n');

/* 名片预览区 CSS（追加到五端 styles.css） */
const PREVIEW_CSS = [
  '.pq-setup-card{max-width:880px;display:flex;gap:18px;padding:22px 24px;align-items:stretch}',
  '.pq-setup-form{flex:1 1 60%;min-width:0}',
  '.pq-setup-preview{flex:0 0 32%;min-width:210px;display:flex;flex-direction:column;gap:10px;border-left:1px solid var(--border);padding-left:16px}',
  '.pq-ac-bubble{position:relative;min-height:48px;padding:10px 12px;border:1px solid var(--border);border-radius:10px;background:var(--panel);font-size:12.5px;line-height:1.55;color:var(--text);opacity:.45;transition:opacity .2s,transform .2s}',
  '.pq-ac-bubble.show{opacity:1;transform:translateY(-1px)}',
  '.pq-ac-bubble:after{content:"";position:absolute;left:16px;bottom:-6px;width:10px;height:10px;background:var(--panel);border-right:1px solid var(--border);border-bottom:1px solid var(--border);transform:rotate(45deg)}',
  '.pq-ac-card{border:1px solid var(--border);border-radius:12px;padding:14px;background:var(--panel-solid)}',
  '.pq-ac-avatar{width:82px;height:82px;margin:0 auto 10px}',
  '.pq-ac-welcome{font-size:13px;line-height:1.65;color:var(--text)}',
  '.pq-ac-tags{display:flex;flex-direction:column;gap:6px;margin-top:10px}',
  '.pq-ac-tag{display:block;font-size:11px;color:var(--text-3);border:1px solid var(--border);border-radius:7px;padding:5px 8px}',
  '.pq-ac-foot{font-size:10px;color:var(--text-3);text-align:center}',
  '@media(max-width:680px){.pq-setup-card{flex-direction:column}.pq-setup-preview{flex:auto;min-width:0;border-left:0;border-top:1px solid var(--border);padding:14px 0 0}}',
].join('\n');

let changed = 0;
for (const dir of ENDS) {
  const base = path.join(ROOT, dir);
  const appPath = path.join(base, 'app.js');
  if (fs.existsSync(appPath)) {
    let s = fs.readFileSync(appPath, 'utf8');
    if (!s.includes('runFirstBootFlow')) {
      const before = s;

      // 1) showVowModal 收尾改成回调，默认仍走 maybeStartGuide（兼容设置页重播）
      s = s.replace('async function showVowModal() {', 'async function showVowModal(onDone) {');
      s = s.split('maybeStartGuide(900);').join('if (onDone) onDone(); else maybeStartGuide(900);');

      // 2) 移除 render 后的锚点定时器（交给编排器；greet 分支保留）
      s = s.replace(
        '  if (idn && idn.needVow) setTimeout(() => showVowModal(), 900);',
        '  /* 锚点交给首启编排统一触发，避免与名片并发 */'
      );

      // 3) 移除 12106 的引导抢跑（编排器最后统一启动）
      s = s.replace(
        /  if \(!\(idn && idn\.needVow\)\) maybeStartGuide\(700\);/,
        '  /* 新手说明交给首启编排统一触发 */'
      );

      // 4) 替换旧的内联资料卡块为编排调用
      const startMark = '  /* 首次身份资料卡：昵称 / 性别 / 生日 / 地区，都选填；稍后设置直接进主页。';
      const si = s.indexOf(startMark);
      if (si >= 0) {
        const endMark = '\n  } catch (_) {}\n';
        const ei = s.indexOf(endMark, si);
        if (ei >= 0) {
          const replacement = [
            '  /* 首启串行编排：定锚点 → 填名片（实时预览）→ 新手说明 */',
            '  await runFirstBootFlow(idn);',
          ].join('\n');
          s = s.slice(0, si) + replacement + s.slice(ei + endMark.length);
        }
      }

      // 5) 插入编排函数定义（放在 maybeStartGuide 定义前）
      const guideDef = 'function maybeStartGuide(delay = 700) {';
      if (s.includes(guideDef)) s = s.replace(guideDef, FLOW_FNS + guideDef);

      if (s !== before) {
        fs.writeFileSync(appPath, s, 'utf8');
        console.log('PATCHED app ' + dir);
        changed++;
      } else {
        console.log('  WARN app unchanged ' + dir);
      }
    } else {
      console.log('SKIP app (already patched) ' + dir);
    }
  }

  // 6) CSS
  const cssPath = path.join(base, 'styles.css');
  if (fs.existsSync(cssPath)) {
    let cs = fs.readFileSync(cssPath, 'utf8');
    if (!cs.includes('.pq-ac-bubble')) {
      // 覆盖旧卡片宽度限制（旧的 max-width:440px 会让预览挤没了）
      cs = cs.replace(
        '.pq-setup-card{max-width:440px;width:calc(100% - 32px);padding:22px 24px;border:1px solid var(--border);border-radius:16px;background:var(--panel-solid);box-shadow:0 18px 60px rgba(0,0,0,.45)}',
        '.pq-setup-card{width:calc(100% - 32px);border:1px solid var(--border);border-radius:16px;background:var(--panel-solid);box-shadow:0 18px 60px rgba(0,0,0,.45)}'
      );
      cs = cs + '\n' + PREVIEW_CSS + '\n';
      fs.writeFileSync(cssPath, cs, 'utf8');
      console.log('PATCHED css ' + dir);
      changed++;
    } else {
      console.log('SKIP css (already patched) ' + dir);
    }
  }

  // 7) 复制最新模块（覆盖旧版）
  const modSrc = path.join(ROOT, 'planquest/web/pq-profile-setup.js');
  const modDst = path.join(base, 'pq-profile-setup.js');
  const a = fs.existsSync(modDst) ? fs.readFileSync(modDst, 'utf8') : '';
  const b = fs.readFileSync(modSrc, 'utf8');
  if (a !== b) { fs.writeFileSync(modDst, b, 'utf8'); console.log('COPY module ' + dir); changed++; }
}

console.log('TOTAL changes = ' + changed);

/* 网页版引导把 PWA 装到桌面：首屏加一条轻量提示，可关闭并记住，点「安装」触发原生框。
 * 只在网页版（非 Electron/非 APK/未安装）显示；已有设置页入口不变。
 * 五端同源（安卓/桌面环境自动不显示）。幂等。 */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const ENDS = ['planquest/web', 'planquest-web', 'planquest/src/renderer',
  'planquest/android-app/www', 'planquest/tauri-app/frontend'];
let changed = 0;

for (const dir of ENDS) {
  const appPath = path.join(ROOT, dir, 'app.js');
  if (!fs.existsSync(appPath)) continue;
  let s = fs.readFileSync(appPath, 'utf8');
  if (s.includes('pq-pwa-guide')) { console.log('SKIP app ' + dir); continue; }

  // 在 missedCount 横幅这一行前插入 PWA 引导条（三元表达式里，用 ${} 注入）
  const anchor = '    </div>${missedCount ? `<div class="nudge-banner">昨天那 ${missedCount} 件你没做完，我没忘。现在去补，还来得及。</div>` : \'\'}';
  const guide = [
    '    </div>',
    '    ${(() => {',
    '      try {',
    '        if (IS_DESKTOP || IS_NATIVE) return \'\';',
    '        const P = window.PQPWAInstall;',
    '        if (!P || P.isInstalled()) return \'\';',
    '        if (localStorage.getItem(\'pq.pwaGuideDismiss\') === \'1\') return \'\';',
    '        return \'<div class="pq-pwa-guide" id="pq-pwa-guide">\' +',
    '          \'<span class="pg-ico"></span>\' +',
    '          \'<span class="pg-txt">把 PlanQuest 装成桌面 App，开机就能盯你。<small>离线也能用，数据还是存本机。</small></span>\' +',
    '          \'<button class="btn small primary" id="pq-pwa-do">安装到桌面</button>\' +',
    '          \'<button class="pg-x" id="pq-pwa-x" title="不再提示">×</button>\' +',
    '          \'</div>\';',
    '      } catch (_) { return \'\'; }',
    '    })()}',
    '    ${missedCount ? `<div class="nudge-banner">昨天那 ${missedCount} 件你没做完，我没忘。现在去补，还来得及。</div>` : \'\'}',
  ].join('\n');
  if (s.includes(anchor)) {
    s = s.replace(anchor, guide);
  } else {
    console.log('  WARN banner anchor ' + dir);
    continue;
  }

  // 绑定函数：在 bindTodayActions 定义里加（找到它开头，插入绑定片段）
  if (!s.includes('pq-pwa-do\').onclick')) {
    const bindAnchor = 'function bindTodayActions() {';
    const bindCode = [
      'function bindPwaGuide() {',
      '  const box = document.getElementById(\'pq-pwa-guide\');',
      '  if (!box) return;',
      '  const doBtn = box.querySelector(\'#pq-pwa-do\');',
      '  const closeBtn = box.querySelector(\'#pq-pwa-x\');',
      '  if (closeBtn) closeBtn.onclick = () => { try { localStorage.setItem(\'pq.pwaGuideDismiss\', \'1\'); } catch (_) {} box.remove(); };',
      '  if (doBtn) doBtn.onclick = async () => {',
      '    const P = window.PQPWAInstall;',
      '    if (!P) return toast(\'当前环境不支持\', \'\', true);',
      '    const r = await P.prompt();',
      '    if (r && r.ok) { try { localStorage.setItem(\'pq.pwaGuideDismiss\', \'1\'); } catch (_) {} box.remove(); toast(\'已发起安装\', \'按浏览器提示完成即可\'); }',
      '    else toast(r && r.message ? r.message : \'按浏览器菜单里的「安装应用」即可\', \'\', true);',
      '  };',
      '}',
      '',
      bindAnchor,
    ].join('\n');
    if (s.includes(bindAnchor)) s = s.replace(bindAnchor, bindCode);
    // 在 renderToday 调用绑定（renderMits 之后）
    s = s.replace('  renderMits();\n}', '  renderMits();\n  bindPwaGuide();\n}');
  }

  fs.writeFileSync(appPath, s, 'utf8');
  console.log('PATCHED app ' + dir);
  changed++;
}

/* CSS：PWA 引导条 */
const CSS = [
  '',
  '/* ===== 网页版 PWA 安装引导条 ===== */',
  '.pq-pwa-guide{display:flex;align-items:center;gap:12px;padding:10px 14px;margin:0 0 16px;border:1px solid var(--border);border-left:3px solid var(--accent);border-radius:10px;background:var(--panel)}',
  '.pq-pwa-guide .pg-ico{width:20px;height:20px;flex:none;border:2px solid var(--accent);border-radius:5px;position:relative}',
  '.pq-pwa-guide .pg-ico:after{content:"";position:absolute;left:6px;bottom:2px;width:4px;height:8px;border:2px solid var(--accent);border-bottom:0;border-radius:4px 4px 0 0}',
  '.pq-pwa-guide .pg-txt{flex:1;min-width:0;font-size:13px;color:var(--text);font-weight:600}',
  '.pq-pwa-guide .pg-txt small{display:block;font-weight:400;font-size:11.5px;color:var(--text-3);margin-top:2px}',
  '.pq-pwa-guide .pg-x{border:0;background:transparent;color:var(--text-3);font-size:17px;cursor:pointer;padding:0 2px}',
  '@media(max-width:640px){.pq-pwa-guide{flex-wrap:wrap}.pq-pwa-guide .pg-txt{flex-basis:calc(100% - 40px)}}',
  '',
].join('\n');

for (const dir of ENDS) {
  const cssPath = path.join(ROOT, dir, 'styles.css');
  if (!fs.existsSync(cssPath)) continue;
  let cs = fs.readFileSync(cssPath, 'utf8');
  if (!cs.includes('网页版 PWA 安装引导条')) {
    fs.writeFileSync(cssPath, cs + '\n' + CSS + '\n', 'utf8');
    console.log('PATCHED css ' + dir);
    changed++;
  }
}

console.log('TOTAL changes = ' + changed);

/* 幂等补丁：
 *  1) index.html 加「我的」导航按钮（放在设置前，靠近常用区）+ 注入 core/pq-mirror.js
 *  2) api-bridge profileUpdate 支持 ageBand / relationLevel 字段
 *  3) 追加认知档案 CSS
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const dirs = ['web', 'tauri-app/frontend', 'src/renderer', 'android-app/www'];

const NAV_BTN = `          <button class="nav-item" data-view="me">
            <span class="nav-ico"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="butt" stroke-linejoin="miter"><path d="M12 3.2c-5 0-8.6 3.4-9.6 8.2 1 4.8 4.6 8.2 9.6 8.2s8.6-3.4 9.6-8.2C20.6 6.6 17 3.2 12 3.2z"/><path d="M12 3.2v17.4M8.4 8.2c0 2 1.6 3.4 3.6 3.4M15.6 8.2c0 2-1.6 3.4-3.6 3.4"/><circle cx="9.6" cy="10.2" r=".7" fill="currentColor"/><circle cx="14.4" cy="10.2" r=".7" fill="currentColor"/></svg></span><span>我的</span>
          </button>
`;
const SCRIPT_TAG = '  <script defer src="core/pq-mirror.js"></script>\n';

function patchIndex(dir) {
  const p = path.join(ROOT, dir, 'index.html');
  if (!fs.existsSync(p)) return 'MISS';
  let s = fs.readFileSync(p, 'utf8');
  let changed = false;
  // 导航：插在设置按钮之前（sep 之后）
  if (!s.includes('data-view="me"')) {
    const anchor = '          <button class="nav-item" data-view="settings">';
    if (s.includes(anchor)) { s = s.replace(anchor, NAV_BTN + anchor); changed = true; }
  }
  // 脚本：插在 pq-cognition.js 之前（env 模块，无依赖，早加载即可）
  if (!s.includes('core/pq-mirror.js')) {
    const anchor = '  <script defer src="pq-cognition.js"></script>';
    if (s.includes(anchor)) { s = s.replace(anchor, SCRIPT_TAG + anchor); changed = true; }
    else {
      const anchor2 = '  <script defer src="core/pq-core.js"></script>';
      if (s.includes(anchor2)) { s = s.replace(anchor2, SCRIPT_TAG + anchor2); changed = true; }
    }
  }
  if (changed) { fs.writeFileSync(p, s); return 'PATCHED'; }
  return 'SAME';
}

const PROFILE_OLD = "      if (patch && 'city' in patch) data.profile.city = String(patch.city || '').slice(0, 20);";
const PROFILE_NEW = PROFILE_OLD + "\n      if (patch && 'ageBand' in patch) data.profile.ageBand = ['hidden', 'student', 'fresh', 'years', 'veteran'].indexOf(patch.ageBand) >= 0 ? patch.ageBand : 'hidden';\n      if (patch && 'relationLevel' in patch) data.profile.relationLevel = Math.max(1, Math.min(4, Number(patch.relationLevel) || 1));\n      if (patch && 'createdAt' in patch && !data.profile.createdAt) data.profile.createdAt = String(patch.createdAt || '').slice(0, 10);";

let n = 0;
for (const d of dirs) {
  console.log('index', d, patchIndex(d));
  const pp = path.join(ROOT, d, 'api-bridge.js');
  if (fs.existsSync(pp)) {
    let s = fs.readFileSync(pp, 'utf8');
    if (s.includes(PROFILE_OLD) && !s.includes("'ageBand' in patch")) {
      s = s.replace(PROFILE_OLD, PROFILE_NEW);
      fs.writeFileSync(pp, s); console.log('profile-fields', d, 'PATCHED'); n++;
    } else console.log('profile-fields', d, 'SAME/SKIP');
  }
}

// CSS：追加到 web/styles.css（其它端由同步脚本覆盖）
const CSS = String.raw`
/* ===== 【我的】认知档案：镜子，不是表单 ===== */
.mi-loading{padding:30px;color:var(--text-2);font-size:13px}
.mi-idcard{display:flex;gap:20px;align-items:flex-start;flex-wrap:wrap}
.mi-avatar-wrap{display:flex;flex-direction:column;align-items:center;gap:8px;min-width:110px}
.mi-avatar{width:88px;height:88px;border-radius:50%;background:var(--panel-2,#22263a);border:1px solid var(--border);display:flex;align-items:center;justify-content:center;overflow:hidden}
.mi-avatar-img{width:100%;height:100%;object-fit:cover}
.mi-avatar-ch{font-size:38px;font-weight:600;color:var(--accent-2,#ff9d5c)}
.mi-avatar-actions{display:flex;gap:6px;flex-wrap:wrap;justify-content:center}
.mi-only-local{font-size:11px;color:var(--text-2);text-align:center}
.mi-fields{flex:1;min-width:220px}
.mi-field{display:flex;align-items:center;gap:12px;padding:7px 0;border-bottom:1px dashed var(--border);font-size:13px}
.mi-field label{width:70px;flex:none;color:var(--text-2)}
.mi-val{color:var(--text);word-break:break-all}
.mi-ro{font-size:11px;color:var(--text-2);opacity:.7}
.mi-badges{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:16px}
.mi-badges-t{font-size:12px;color:var(--text-2)}
.mi-badge{font-size:12px;padding:4px 9px;border:1px solid var(--border);border-radius:12px;background:var(--panel-2,#22263a)}
.mi-fold{margin-top:14px;border-top:1px solid var(--border);padding-top:10px;font-size:13px}
.mi-fold summary{cursor:pointer;color:var(--text-2)}
.mi-fold-body{padding-top:8px}
.mi-card-foot{margin-top:14px}
.mi-rel-big{font-size:22px;font-weight:600;margin:8px 0}
.mi-rel-big b{color:var(--accent-2,#ff9d5c);font-size:30px}
.mi-rel-small{font-size:13px;color:var(--text-2)}
.mi-rel-lv{display:flex;align-items:center;gap:12px;margin-top:16px;flex-wrap:wrap}
.mi-lv-badge{font-size:14px;font-weight:600;padding:5px 12px;border:1px solid var(--accent-2,#ff9d5c);border-radius:14px;color:var(--accent-2,#ff9d5c)}
.mi-rel-no-bar{margin-top:12px;font-size:12px;color:var(--text-2);font-style:italic}
.mi-cal-title{font-size:18px;font-weight:600;margin-top:8px}
.mi-cal-sub{font-size:13px;color:var(--text-2);margin:4px 0 14px}
.mi-cal-current{display:flex;gap:18px;flex-wrap:wrap;font-size:13px;margin-bottom:14px;padding:10px 12px;background:var(--panel-2,#22263a);border-radius:8px}
.mi-cal .btn{margin-right:10px}
.mi-data-row{display:flex;align-items:center;justify-content:space-between;gap:14px;padding:12px 0;border-bottom:1px solid var(--border)}
.mi-data-row:last-child{border-bottom:none}
.mi-data-row .set-info{flex:1}
.mi-data-row .st{font-size:13px;font-weight:600}
.mi-data-row .sd{font-size:11px;color:var(--text-2);margin-top:3px;line-height:1.5}
.mi-about-ver{font-size:13px;color:var(--accent-2,#ff9d5c);margin-bottom:10px;font-weight:600}
.mi-about-line{font-size:13px;margin:6px 0;line-height:1.6}
.mi-quiz-step{font-size:11px;color:var(--text-2);letter-spacing:.08em;margin-bottom:6px}
.mi-quiz h2{font-size:19px;margin:0 0 10px}
.mi-quiz-cur{font-size:12px;color:var(--accent-2,#ff9d5c);background:var(--panel-2,#22263a);padding:8px 10px;border-radius:6px;margin-bottom:10px}
.mi-quiz-q{font-size:14px;line-height:1.6;margin:0 0 16px;color:var(--text)}
.mi-quiz-opt{display:block;width:100%;text-align:left;padding:12px 14px;margin:8px 0;border:1px solid var(--border);border-radius:8px;background:transparent;color:var(--text);font-size:13px;line-height:1.5;cursor:pointer;transition:border-color .15s,background .15s}
.mi-quiz-opt:hover{border-color:var(--accent-2,#ff9d5c);background:var(--panel-2,#22263a)}
.mi-quiz-opt b{color:var(--accent-2,#ff9d5c);margin-right:6px}
`;
const cssPath = path.join(ROOT, 'web', 'styles.css');
let css = fs.readFileSync(cssPath, 'utf8');
if (!css.includes('/* ===== 【我的】认知档案')) {
  fs.appendFileSync(cssPath, '\n' + CSS);
  console.log('CSS PATCHED');
} else console.log('CSS SAME');

/* 幂等：给「我的名片摘要 + 修改弹窗」加样式。web/renderer/android 同源 styles.css；tauri 版单独追加。 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const FILES = ['web/styles.css', 'src/renderer/styles.css', 'android-app/www/styles.css', 'tauri-app/frontend/styles.css'];
const BLOCK = `
/* ---- 我的名片摘要 + 修改名片和 ID ---- */
.pq-mycard-brief{margin-top:10px}
.pq-mycard-line{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.pq-mycard-avatar{width:34px;height:34px;flex:0 0 34px;display:inline-flex;align-items:center;justify-content:center;border-radius:9px;background:var(--panel);border:1px solid var(--border);font-weight:700;color:var(--text);overflow:hidden}
.pq-mycard-avatar img{width:100%;height:100%;object-fit:cover}
.pq-mycard-name{font-size:14px;font-weight:700;color:var(--text)}
.pq-mycard-id{font-size:12px;color:var(--text-2);font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
.pq-card-edit-avatar{width:56px;height:56px;border-radius:12px;background:var(--panel);border:1px solid var(--border);display:inline-flex;align-items:center;justify-content:center;font-size:20px;font-weight:700;color:var(--text);overflow:hidden;margin:6px 0}
.pq-card-edit-avatar img{width:100%;height:100%;object-fit:cover}
.pq-card-edit-faces{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px}
.pq-card-edit-fields{display:flex;flex-direction:column;gap:8px}
.pq-card-edit-fields label,.pq-card-edit-bio{display:flex;align-items:center;gap:8px;font-size:12px;color:var(--text-2);font-weight:600}
.pq-card-edit-fields label .input,.pq-card-edit-bio .input{flex:1;min-width:0}
/* 首启 ID 换一个按钮 */
.pq-setup-sid-reroll{padding:6px 10px;font-size:12px;white-space:nowrap}
`;
for (const rel of FILES) {
  const f = path.join(ROOT, rel);
  if (!fs.existsSync(f)) { console.log('SKIP ' + rel); continue; }
  let s = fs.readFileSync(f, 'utf8');
  if (s.includes('.pq-mycard-line')) { console.log('HAS  ' + rel); continue; }
  fs.writeFileSync(f, s.replace(/\r?\n$/, '') + '\n' + BLOCK, 'utf8');
  console.log('CSS  ' + rel);
}

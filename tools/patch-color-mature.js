/* 配色再成熟一步：降饱和/调冷 + 完成才亮 + 警告铁红 + 契约橘红。
 *  - 主操作青绿 → 金属冷青（暗色 #16a394 / 亮色 #0f8f83），白字，圆角收敛；
 *  - 里程条/圆环：中性青灰、亮度压低，只完成节点亮一下（用 CSS 覆盖内联 SVG 渐变）；
 *  - 完成/奖励（勾选、里程到账）才亮青绿；普通 +添加 用冷白/浅灰边框次级按钮；
 *  - 警告/错过：铁红（已在 patch-today-crisp 处理 nudge-banner，这里补契约结算/其他黄）；
 *  - 契约结算（钱）：黄 → 铁红/橘红（痛感）。
 * 五端同源。幂等。 */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const ENDS = ['planquest/web', 'planquest-web', 'planquest/src/renderer',
  'planquest/android-app/www', 'planquest/tauri-app/frontend'];
let changed = 0;

const CSS = [
  '',
  '/* ===== 成熟+带刺：冷色主操作 / 中性里程 / 完成才亮 / 铁红警告 ===== */',
  /* 暗色主题：荧光青绿 → 金属冷青，降饱和压暗 */
  '#app:not([data-theme=\'light\']){--accent:#16a394;--accent-ink:#19ad9c;--accent-grad:#16a394;--accent-soft:rgba(22,163,148,.16);--accent-2:#3b9fc4;--danger:#e5484d;--amber:#d98324}',
  /* 亮色主题：去掉彩虹渐变的讨好感，压成冷青 */
  '#app[data-theme=\'light\']{--accent:#0f8f83;--accent-ink:#0b7d73;--accent-grad:#12998c;--accent-2:#2b8fb0;--danger:#d92d20;--amber:#c2680a}',
  /* 主按钮：白字 + 收敛圆角 + 降饱和，别 Q 弹 */
  '.btn{border-radius:9px}',
  '.btn.primary,.btn-primary{background:var(--accent-grad);color:#fff;border-color:transparent}',
  '.btn.primary:hover,.btn-primary:hover{filter:brightness(.94)}',
  /* 普通「+添加」类次级按钮：冷白/浅灰边框，不再满屏绿 */
  '.btn.ghost{background:transparent;border:1px solid var(--border);color:var(--text-2)}',
  '.btn.ghost:hover{border-color:var(--text-3);color:var(--text)}',
  '.btn.small{border-radius:8px}',
  /* 完成/奖励才亮青绿：勾选、里程到账 */
  '.mit-item.done .mit-check,.pc-day.on,.day-opt.sel{background:var(--accent-grad);border-color:transparent}',
  /* 里程圆环：中性冷青灰，别全程高亮（内联 SVG 渐变的 stop 用 CSS 强压中性色） */
  '.ring-wrap svg #ringGrad stop:first-child{stop-color:#4a6b68 !important}',
  '.ring-wrap svg #ringGrad stop:last-child{stop-color:#6f9a94 !important}',
  '#app[data-theme=\'light\'] .ring-wrap svg #ringGrad stop:first-child{stop-color:#8aa5a1 !important}',
  '#app[data-theme=\'light\'] .ring-wrap svg #ringGrad stop:last-child{stop-color:#5f8c85 !important}',
  '.ring-fill{stroke-width:7 !important}',
  /* 契约结算（钱）：黄 → 铁红/橘红，痛感 */
  '.cp-yesterday{border-color:rgba(190,60,45,.32);background:linear-gradient(135deg,rgba(190,60,45,.10),rgba(190,60,45,.03))}',
  '.cp-pct{color:#d1583f}',
  '.cp-bar .bar-fill{background:linear-gradient(90deg,#a8442f,#d1583f)}',
  '.pc-chip.gold{border-color:rgba(190,60,45,.3);color:#d1583f;background:rgba(190,60,45,.08)}',
  /* 其他残留黄底警示 → 铁红系 */
  '.idn-revoked{background:rgba(190,60,45,.10);color:#d1583f}',
  '.credit-warn,.lg-warn{color:#d1583f}',
  '',
].join('\n');

for (const dir of ENDS) {
  const cssPath = path.join(ROOT, dir, 'styles.css');
  if (!fs.existsSync(cssPath)) continue;
  let cs = fs.readFileSync(cssPath, 'utf8');
  if (!cs.includes('成熟+带刺：冷色主操作')) {
    fs.writeFileSync(cssPath, cs + '\n' + CSS + '\n', 'utf8');
    console.log('PATCHED css ' + dir);
    changed++;
  } else {
    console.log('SKIP css ' + dir);
  }
}

console.log('TOTAL changes = ' + changed);

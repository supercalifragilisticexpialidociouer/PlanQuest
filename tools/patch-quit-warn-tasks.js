/**
 * 关闭窗口弹窗：触发口径从「只看契约任务」扩到「契约任务优先，否则看今天全部普通任务」。
 * 改动点：
 *  - main.js  identityQuitCheck()：统计 left 时用今天全部未完成任务（契约优先），并带 lines/kind
 *  - app.js   showQuitWarn()：标题/文案按 kind 区分，普通任务不提契约金
 * 三端：桌面打包副本 + 源码 src/main + web/renderer。
 * 幂等：已打过则跳过。CRLF 自动归一。
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const TARGETS = [
  // main.js
  { f: path.join(ROOT, 'dist/BestirDawn-win64/resources/app/src/main.js'), kind: 'main' },
  { f: path.join(ROOT, 'src/main.js'), kind: 'main' },
  // app.js
  { f: path.join(ROOT, 'dist/BestirDawn-win64/resources/app/src/renderer/app.js'), kind: 'app' },
  { f: path.join(ROOT, 'web/app.js'), kind: 'app' },
  { f: path.join(ROOT, 'src/renderer/app.js'), kind: 'app' },
];

const MAIN_OLD = `function identityQuitCheck() {
  const { owe, left, st } = identityContext();
  /* 关窗口不是毁约：契约项目还在，明天照旧。所以这里只提醒「今天这几件没做完」，
     不写任何「契约破裂」的账 —— 破裂只能由用户自己明说放弃。 */
  markDayLeft();
  return { owe, left, pardon: st.pardon, canPardon: !!st.pardon, warn: left > 0 };
}`;

const MAIN_NEW = `function identityQuitCheck() {
  const { owe, left, st, tasks, allDone } = identityContext();
  /* 关窗口不是毁约：契约项目还在，明天照旧。所以这里只提醒「今天这几件没做完」，
     不写任何「契约破裂」的账 —— 破裂只能由用户自己明说放弃。
     没有契约任务时，统计今天的普通任务：只要今天还有事没做完，就拦一下问一句。 */
  const snap = snapshot();
  const todayPlans = snap.todayPlans || [];
  const contractLeft = tasks.filter((p) => p.status !== 'done').length;
  const plainLeft = todayPlans.filter((p) => !p.contract && p.status !== 'done').length;
  const isContract = contractLeft > 0;
  const shownLeft = isContract ? contractLeft : plainLeft;
  markDayLeft();
  const lines = isContract
    ? [\`今天还有 \${shownLeft} 件契约任务没做完。现在关掉，\${owe > 0 ? '这 ' + owe + ' 元记在账上。' : '账照常记。'}\`,
       '契约是你自己设的，再想想？']
    : [\`今天还有 \${shownLeft} 件任务没做完。\`,
       '关了可以，但记得回来——任务还在，阿刺在这儿盯着。明天接着来。'];
  return {
    owe: isContract ? owe : 0,
    left: shownLeft,
    kind: isContract ? 'contract' : 'plain',
    lines: lines,
    pardon: st.pardon,
    canPardon: isContract && !!st.pardon,
    warn: shownLeft > 0,
  };
}`;

const APP_OLD = `      <h2 class="idn-title">\${esc(left > 0 ? \`今天的契约任务还剩 \${left} 件\` : '现在关掉？')}</h2>`;
const APP_NEW = `      <h2 class="idn-title">\${esc(left > 0 ? ((p && p.kind === 'plain') ? \`今天还剩 \${left} 件任务\` : \`今天的契约任务还剩 \${left} 件\`) : '现在关掉？')}</h2>`;

function patch(file, kind) {
  if (!fs.existsSync(file)) { console.log('  跳过（不存在）:', file); return; }
  const raw = fs.readFileSync(file, 'utf8');
  const crlf = raw.indexOf('\r\n') >= 0;
  let s = raw.replace(/\r\n/g, '\n');
  const before = s;
  const [oldTxt, newTxt] = kind === 'main' ? [MAIN_OLD, MAIN_NEW] : [APP_OLD, APP_NEW];
  if (s.indexOf(newTxt) >= 0) { console.log('  已打过，跳过:', path.basename(path.dirname(file)) + '/' + path.basename(file)); return; }
  if (s.indexOf(oldTxt) < 0) {
    console.error('  !! 锚点未找到:', file);
    process.exitCode = 2;
    return;
  }
  s = s.replace(oldTxt, newTxt);
  fs.writeFileSync(file, crlf ? s.replace(/\n/g, '\r\n') : s, 'utf8');
  console.log('  已打补丁:', path.basename(path.dirname(file)) + '/' + path.basename(file));
}

TARGETS.forEach((t) => patch(t.f, t.kind));

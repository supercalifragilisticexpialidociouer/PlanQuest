/* 三处收尾需求：
 *  1) 海报/分享面板加「粘贴链接」按钮 → 关面板后调 planFilePasteLink()（导入别人发来的计划链接）。
 *  2) 退出弹窗「完全关掉」：堡垒模式下显式显示但禁用（灰掉 + 说明），非堡垒可用。
 *  3) 任务没做完时，离开弹窗强化「记得回来」提醒。
 * 五端同源：web / planquest-web / renderer / android / tauri + 主进程 main.js。幂等。 */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const ENDS = [
  'planquest/web', 'planquest-web', 'planquest/src/renderer',
  'planquest/android-app/www', 'planquest/tauri-app/frontend',
];
let changed = 0;

for (const dir of ENDS) {
  // ---------- 1) share.js：海报面板加粘贴链接按钮 ----------
  const sharePath = path.join(ROOT, dir, 'share.js');
  if (fs.existsSync(sharePath)) {
    let s = fs.readFileSync(sharePath, 'utf8');
    if (!s.includes('data-act="pastelink"')) {
      // 两个 actionsHtml 分支都加按钮（原生版 + 通用版）
      const addBtn = '+\'<button class="pqs-btn ghost" data-act="pastelink">粘贴链接</button>\'';
      // 在 copylink 按钮行后追加；用行锚点（兼容 CRLF/LF）
      const lines = s.split(/\r?\n/);
      const out = [];
      for (const line of lines) {
        out.push(line);
        if (line.indexOf('data-act="copylink"') >= 0 && line.indexOf('pqs-btn') >= 0) {
          const indent = (line.match(/^\s*/) || [''])[0];
          // 复用上一行风格：拼在 return 表达式末尾（上一行以 : 结尾的分支各自处理）
        }
      }
      // 更稳妥：直接在两个 actionsHtml 变量末尾的分号前插入按钮
      // 原生分支以 ...copy">复制内容链接</button>' 结尾（无分号，接 :）；通用分支以 ...share">分享</button>'; 结尾
      s = s.replace(
        '+ \'<button class="pqs-btn ghost" data-act="copylink">复制内容链接</button>\'\n      : ',
        '+ \'<button class="pqs-btn ghost" data-act="copylink">复制内容链接</button>\'\n        + \'<button class="pqs-btn ghost" data-act="pastelink">粘贴链接</button>\'\n      : '
      );
      s = s.replace(
        '+ \'<button class="pqs-btn primary" data-act="share">分享</button>\';',
        '+ \'<button class="pqs-btn primary" data-act="share">分享</button>\'\n        + \'<button class="pqs-btn ghost" data-act="pastelink">粘贴链接</button>\';'
      );
      // 绑定点击事件（放在 copylink 绑定之后）
      const bindAnchor = "    mask.querySelector('[data-act=\"save\"]').addEventListener('click', function () {";
      const bindNew = [
        "    mask.querySelector('[data-act=\"pastelink\"]').addEventListener('click', function () {",
        "      mask.remove();",
        "      try { if (typeof window.planFilePasteLink === 'function') window.planFilePasteLink();",
        "        else if (window.api && typeof window.api.planFilePasteLink === 'function') window.api.planFilePasteLink();",
        "        else toast('请在计划页用「粘贴链接」导入', '', true); } catch (e) {}",
        "    });",
        "",
        bindAnchor,
      ].join('\n');
      if (s.includes(bindAnchor)) s = s.replace(bindAnchor, bindNew);
      fs.writeFileSync(sharePath, s, 'utf8');
      console.log('PATCHED share ' + dir);
      changed++;
    } else {
      console.log('SKIP share ' + dir);
    }
  }

  // ---------- 2) app.js：退出弹窗 完全关掉 堡垒禁用 + 记得回来 ----------
  const appPath = path.join(ROOT, dir, 'app.js');
  if (fs.existsSync(appPath)) {
    let s = fs.readFileSync(appPath, 'utf8');
    if (!s.includes('pq-hardquit-disabled')) {
      // 把堡垒下的「完全关掉」从隐藏改为显示但禁用
      const oldHard = "${fortressOn ? '' : '<button class=\"btn ghost\" data-q=\"hardquit\" title=\"不收进托盘，真正退出程序；今天的契约账照常结算\">完全关掉</button>'}";
      const newHard = '<button class="btn ghost pq-hardquit' + '${fortressOn ? \' pq-hardquit-disabled\' : \'\'}" data-q="hardquit" ' +
        '${fortressOn ? \'disabled title="堡垒守护中不可用：先回去做完，或走守护密码救援"\' : \'title="不收进托盘，真正退出程序；今天的契约账照常结算"\'}>完全关掉</button>';
      if (s.includes(oldHard)) { s = s.replace(oldHard, newHard); console.log('  hardquit button ' + dir); }
      else console.log('  WARN hardquit anchor ' + dir);

      // 堡垒下的说明行：改为「完全关掉已锁」而不是整段隐藏
      const oldNote = "${fortressOn ? '' : '<p class=\"idn-quit-line\" style=\"font-size:11.5px;margin-top:8px\">「完全关掉」会真正退出程序（不留在托盘）；账已经在这里结清，明天打开还是同一个契约。</p>'}";
      const newNote = '<p class="idn-quit-line" style="font-size:11.5px;margin-top:8px">' +
        '${fortressOn ? \'堡垒守护中：「完全关掉」已锁定，先回去做完；忘记密码可在设置里走救援。\' : \'「完全关掉」会真正退出程序（不留在托盘）；账已经在这里结清，明天打开还是同一个契约。\'}</p>';
      if (s.includes(oldNote)) { s = s.replace(oldNote, newNote); console.log('  quit note ' + dir); }

      // 任务没做完：在默认 lines 里强化「记得回来」
      s = s.replace(
        "'关了可以，但要记得回来。项目还在，明天照旧接着来；今天这几件就算没做，该计的契约金照计，连续天数也会断在今天。',",
        "'关了可以，但记得回来——任务还在，阿刺在这儿盯着。明天照旧接着来；今天这几件就算没做，该计的契约金照计，连续天数也会断在今天。',"
      );

      fs.writeFileSync(appPath, s, 'utf8');
      console.log('PATCHED app ' + dir);
      changed++;
    } else {
      console.log('SKIP app ' + dir);
    }
  }
}

// ---------- 3) 主进程 main.js：hardquit 堡垒拦截 message + 记得回来 ----------
{
  const f = path.join(ROOT, 'planquest/src/main.js');
  let s = fs.readFileSync(f, 'utf8');
  if (!s.includes('记得回来，阿刺在这儿盯着')) {
    // quitResolve 里 pay/hardquit 结算后给一条「记得回来」提醒（任务没做完时）
    s = s.replace(
      "    saveNow();\n    markDayLeft();\n    broadcast();\n  }\n  return { ok: true, quit: true };\n}",
      "    saveNow();\n    markDayLeft();\n    broadcast();\n    return { ok: true, quit: true, message: '今天就这样，账已结清——记得回来，阿刺在这儿盯着。' };\n  }\n  return { ok: true, quit: true };\n}"
    );
    fs.writeFileSync(f, s, 'utf8');
    console.log('PATCHED main.js');
    changed++;
  } else {
    console.log('SKIP main.js');
  }
}

console.log('TOTAL changes = ' + changed);

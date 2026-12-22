'use strict';
/* 2026-12-22 综合修复补丁（幂等，CRLF 安全）
 * 用法：node tools/patch-20261222.js [--root <项目根>]
 * 覆盖：
 *  1. 局域网房间独立窗口改成标准可关闭窗口 + lan.html/lan-win.js
 *  2. 主界面房间按钮改开独立窗口；删除多人自习房身份栏与一排 emoji
 *  3. 异地联机：幽灵成员清理、去 emoji、拉阿刺陪聊
 *  4. 关闭窗口始终弹确认框；移除示例计划「晨间阅读」播种
 *  5. 房间事件广播到所有窗口（独立窗口可见）
 */
const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
let ROOT = path.resolve(__dirname, '..');
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--root' && args[i + 1]) ROOT = path.resolve(args[i + 1]);
}
console.log('[patch-20261222] root = ' + ROOT);

const PACK = path.join(ROOT, 'dist', 'BestirDawn-win64', 'resources', 'app', 'src');
let hits = 0;

function read(p) {
  if (!fs.existsSync(p)) return null;
  const raw = fs.readFileSync(p, 'utf8');
  return { text: raw.replace(/\r\n/g, '\n'), crlf: raw.includes('\r\n') };
}
function write(p, obj) {
  fs.writeFileSync(p, obj.crlf ? obj.text.replace(/\n/g, '\r\n') : obj.text, 'utf8');
}
function apply(rel, pairs, label) {
  const p = path.join(ROOT, rel);
  const o = read(p);
  if (!o) { console.log('  SKIP (missing) ' + rel); return; }
  let s = o.text;
  let n = 0;
  for (const [from, to] of pairs) {
    if (s.includes(from)) { s = s.split(from).join(to); n++; }
  }
  if (n) { write(p, { text: s, crlf: o.crlf }); hits += n; }
  console.log('  ' + (n ? 'OK  ' : 'IDEM') + ' ' + rel + ' (' + n + '/' + pairs.length + ') ' + (label || ''));
}

/* ---------- 0. 复制 lan.html / lan-win.js 到各端 renderer ---------- */
const lanSrc = path.join(PACK, 'renderer', 'lan.html');
if (!fs.existsSync(lanSrc)) {
  console.log('  WARN lan.html 不存在于打包副本，跳过分发');
} else {
  const targets = [
    path.join(ROOT, 'web', 'lan.html'),
    path.join(ROOT, 'src', 'renderer', 'lan.html'),
    path.join(ROOT, 'tauri-app', 'frontend', 'lan.html'),
  ];
  for (const t of targets) {
    const dir = path.dirname(t);
    if (!fs.existsSync(dir)) continue;
    fs.copyFileSync(lanSrc, t);
    const js = path.join(dir, 'lan-win.js');
    fs.copyFileSync(path.join(PACK, 'renderer', 'lan-win.js'), js);
  }
}

/* ---------- 1. 主进程 main.js ---------- */
function patchMain(rel) {
  const p = path.join(ROOT, rel);
  const o = read(p);
  if (!o) { console.log('  SKIP (missing) ' + rel); return; }
  let s = o.text;
  let n = 0;
  const rep = (from, to) => {
    if (s.includes(from)) { s = s.split(from).join(to); n++; }
  };

  // 1.1 局域网房间独立窗口：标准可关闭窗口 + lan.html（正则兼容不同品牌标题）
  const reRoomWin = /\/\* 局域网房间独立窗口[\s\S]*?roomWindow\.loadFile\([^;]*?;\n/;
  const newRoomWin = `/* 局域网房间独立窗口：和异地联机一样的标准独立窗口（带原生标题栏，可正常关闭） */
function openRoomWindow(type) {
  const t = type === 'fun' ? 'fun' : 'study';
  if (roomWindow && !roomWindow.isDestroyed()) {
    roomWindow.show();
    roomWindow.focus();
    return roomWindow;
  }
  roomWindow = new BrowserWindow({
    width: 1180,
    height: 820,
    minWidth: 860,
    minHeight: 600,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: data && data.settings && data.settings.theme === 'light' ? '#f4f5f9' : '#0e1020',
    title: 'BestirDawn · 局域网联机',
    icon: path.join(ROOT, 'assets', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });
  roomWindow.loadFile(path.join(__dirname, 'renderer', 'lan.html'), { query: { type: t } });
`;
  if (reRoomWin.test(s) && !s.includes("renderer', 'lan.html'")) { s = s.replace(reRoomWin, newRoomWin); n++; }

  // 1.2 房间事件广播到所有窗口
  rep(
    `    // 自习房事件转发到主窗口
    let lastRoomSig = '';
    room.setEmitter((evt) => {
      if (mainWindow && !mainWindow.isDestroyed()) {`,
    `    // 自习房事件转发到所有窗口（含局域网独立窗口）
    let lastRoomSig = '';
    room.setEmitter((evt) => {
      for (const win of BrowserWindow.getAllWindows()) {
      if (win && !win.isDestroyed()) {`
  );
  rep(
    `        mainWindow.webContents.send('room:event', evt);
        if (evt.type === 'snapshot' && membersChanged) broadcast();
        if (evt.type === 'mute' && evt.id !== 'host') {
          mainWindow.webContents.send('app:toast', {`,
    `        win.webContents.send('room:event', evt);
        if (evt.type === 'snapshot' && membersChanged) broadcast();
        if (evt.type === 'mute' && evt.id !== 'host') {
          win.webContents.send('app:toast', {`
  );
  rep(
    `        win.webContents.send('room:event', evt);`,
    `        try { win.webContents.send('room:event', evt); } catch (_) {}`
  );
  rep(
    `            msg: \`🔇 \${evt.name} 被禁言 \${Math.round(evt.seconds / 60)} 分钟\`,`,
    `            msg: \`\${evt.name} 被禁言 \${Math.round(evt.seconds / 60)} 分钟\`,`
  );
  rep(
    `          mainWindow.webContents.send('app:toast', {
            msg: '🎉 娱乐房时间到',`,
    `          win.webContents.send('app:toast', {
            msg: '娱乐房时间到',`
  );
  rep(
    `          broadcast();
        }
      }
    });

    // 局域网发现 / 拉人
    discovery.setEmitter((inv) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('room:event', { type: 'invite', ...inv });
      }
    });`,
    `          broadcast();
        }
      }
      }
    });

    // 局域网发现 / 拉人
    discovery.setEmitter((inv) => {
      for (const win of BrowserWindow.getAllWindows()) {
        if (win && !win.isDestroyed()) {
          try { win.webContents.send('room:event', { type: 'invite', ...inv }); } catch (_) {}
        }
      }
    });`
  );

  // 1.3 关闭窗口始终弹确认框
  rep(
    `  return {
    owe: isContract ? owe : 0,
    left: shownLeft,
    kind: isContract ? 'contract' : 'plain',
    lines: lines,
    pardon: st.pardon,
    canPardon: isContract && !!st.pardon,
    warn: shownLeft > 0,
  };`,
    `  if (!shownLeft) {
    lines.length = 0;
    lines.push('今天的任务都做完了，确定现在关掉吗？');
    lines.push('随时回来，阿刺在这儿盯着。');
  }
  return {
    owe: isContract ? owe : 0,
    left: shownLeft,
    kind: isContract ? 'contract' : 'plain',
    lines: lines,
    pardon: st.pardon,
    canPardon: isContract && !!st.pardon,
    warn: true,
  };`
  );

  // 1.4 不再播种示例计划（晨间阅读等）
  rep(
    `function seedDemoPlans() {
  const today = new Date();`,
    `function seedDemoPlans() {
  /* 不再播种示例计划（晨间阅读 / 核心训练等）：用户没有的任务绝不提醒 */
  return;
  const today = new Date();`
  );

  if (n) { write(p, { text: s, crlf: o.crlf }); hits += n; }
  console.log('  ' + (n ? 'OK  ' : 'IDEM') + ' ' + rel + ' (' + n + ')');
}

patchMain(path.join('dist', 'BestirDawn-win64', 'resources', 'app', 'src', 'main.js'));
patchMain(path.join('src', 'main.js'));

/* ---------- 2. 渲染层 app.js ---------- */
function patchApp(rel) {
  const p = path.join(ROOT, rel);
  const o = read(p);
  if (!o) { console.log('  SKIP (missing) ' + rel); return; }
  let s = o.text;
  let n = 0;
  const rep = (from, to) => { if (s.includes(from)) { s = s.split(from).join(to); n++; } };

  // 2.1 删除多人自习房身份栏（emoji 头像、名字、保存身份、AVATARS 一排）
  rep(
    `      <div class="id-row">
        <div class="id-avatar" id="id-avatar">\${esc(p.avatar || '')}</div>
        <input class="input" id="id-name" maxlength="12" value="\${esc(p.name || '我')}" style="width:150px"/>
        <button class="btn small ghost" id="id-save">保存身份</button>
        <div class="avatar-row" id="avatar-row">\${AVATARS.map((a) => \`<button class="emoji-opt \${a === (p.avatar || '') ? 'sel' : ''}" data-v="\${a}">\${a}</button>\`).join('')}
        </div>
      </div>`,
    ''
  );
  const normLine = /^[ \t]*\$\('#avatar-row \.emoji-opt'\)[^\n]*\.forEach\(\(b\) => \{/m;
  const goodLine = "  $('#avatar-row .emoji-opt') && $('#avatar-row .emoji-opt').forEach((b) => {";
  if (normLine.test(s) && !s.includes(goodLine)) { s = s.replace(normLine, goodLine); n++; }

  // 2.2 创建自习房 / 兑换开房 → 打开独立窗口
  rep(
    `    self.disabled = true;
    const res = await api.roomCreate({ type: 'study' });
    const self2 = $('#room-create');
    if (self2) self2.disabled = false;
    if (res.ok) {
      roomJoined = true;
      // 立刻拉一次最新状态，房主马上进入房间界面（不等广播）
      state = await api.getState();
      renderStudy();
      toast('房间已创建', \`房间码 \${res.code} · 把 IP \${res.ip} 和房间码告诉朋友\`);
    } else {
      toast(res.message || '创建失败', '', true);
    }`,
    `    if (typeof api.roomOpenWindow === 'function') return api.roomOpenWindow('study');
    self.disabled = true;
    const res = await api.roomCreate({ type: 'study' });
    const self2 = $('#room-create');
    if (self2) self2.disabled = false;
    if (res.ok) {
      roomJoined = true;
      state = await api.getState();
      renderStudy();
      toast('房间已创建', \`房间码 \${res.code} · 把 IP \${res.ip} 和房间码告诉朋友\`);
    } else {
      toast(res.message || '创建失败', '', true);
    }`
  );
  rep(
    `      const minutes = Number($('#fun-min').value);
      const cost = Math.ceil(minutes / 10) * 15;
      if ((state.profile.points || 0) < cost) return toast('里程不足', \`需要 \${cost} 分\`, true);
      const ok = await confirmDialog(\`花 \${cost} 里程开 \${minutes} 分钟娱乐房？\`, '房间内灰名单应用放行，黑名单仍会被强制关闭；时间到自动结束。');
      if (!ok) return;`,
    `      const minutes = Number($('#fun-min').value);
      const cost = Math.ceil(minutes / 10) * 15;
      if (typeof api.roomOpenWindow === 'function') return api.roomOpenWindow('fun');
      if ((state.profile.points || 0) < cost) return toast('里程不足', \`需要 \${cost} 分\`, true);
      const ok = await confirmDialog(\`花 \${cost} 里程开 \${minutes} 分钟娱乐房？\`, '房间内灰名单应用放行，黑名单仍会被强制关闭；时间到自动结束。');
      if (!ok) return;`
  );

  // 2.3 名片头像不显示 emoji
  rep(`\${esc(p.avatarImg ? '图' : (p.avatar || '我'))}`, `\${esc(p.avatarImg ? '图' : ((p.avatar || '我').match(/[\\u4e00-\\u9fa5A-Za-z0-9]/) ? p.avatar : '我'))}`);

  if (n) { write(p, { text: s, crlf: o.crlf }); hits += n; }
  console.log('  ' + (n ? 'OK  ' : 'IDEM') + ' ' + rel + ' (' + n + ')');
}

for (const rel of [
  path.join('dist', 'BestirDawn-win64', 'resources', 'app', 'src', 'renderer', 'app.js'),
  path.join('web', 'app.js'),
  path.join('src', 'renderer', 'app.js'),
]) patchApp(rel);

/* ---------- 3. 异地联机 net.html 去 emoji ---------- */
apply(path.join('dist', 'BestirDawn-win64', 'resources', 'app', 'src', 'renderer', 'net.html'), [
  ['<h1>🌐 异地联机</h1>', '<h1>异地联机</h1>'],
]);
apply(path.join('web', 'net.html'), [['<h1>🌐 异地联机</h1>', '<h1>异地联机</h1>']]);
apply(path.join('src', 'renderer', 'net.html'), [['<h1>🌐 异地联机</h1>', '<h1>异地联机</h1>']]);

/* ---------- 4. 异地联机 net-room.js ---------- */
function patchNetRoom(rel) {
  const p = path.join(ROOT, rel);
  const o = read(p);
  if (!o) { console.log('  SKIP (missing) ' + rel); return; }
  let s = o.text;
  let n = 0;
  const rep = (from, to) => { if (s.includes(from)) { s = s.split(from).join(to); n++; } };

  // 4.1 幽灵成员：只渲染真正连上的对端（dc readyState open）
  rep(
    `    for (const [pid, p] of st.peers) {
      const s = p.st || {};`,
    `    for (const [pid, p] of st.peers) {
      if (!(p.dc && p.dc.readyState === 'open')) continue;
      const s = p.st || {};`
  );
  rep(`<span class="meet-count">\${st.peers.size + 1} 人</span>`,
      `<span class="meet-count">\${[...st.peers.values()].filter((p) => p.dc && p.dc.readyState === 'open').length + 1} 人</span>`);
  rep(`if (!st.peers.size && st.mode === 'host') {`,
      `if (![...st.peers.values()].some((p) => p.dc && p.dc.readyState === 'open') && st.mode === 'host') {`);

  // 4.2 拉阿刺陪聊按钮（仅房主）
  rep(
    `            \${isHost ? '<button class="mbtn" data-net="invite" title="邀请成员">＋邀请</button>' : ''}`,
    `            \${isHost ? '<button class="mbtn" data-net="invite" title="邀请成员">＋邀请</button>' : ''}
            \${isHost ? \`<button class="mbtn" data-net="companion" title="拉阿刺陪聊">\${[...st.peers.values()].some((p) => p.ai) ? '阿刺已在房' : '拉阿刺陪聊'}</button>\` : ''}`
  );

  // 4.3 拉阿刺陪聊事件处理
  rep(
    `        if (act === 'invite') return hostInvite();`,
    `        if (act === 'invite') return hostInvite();
        if (act === 'companion') {
          const existing = [...st.peers.values()].find((p) => p.ai);
          if (existing) return toast('阿刺已经在房间里了');
          const pid = 'aci';
          st.peers.set(pid, {
            pid,
            name: '阿刺',
            avatar: '刺',
            ai: true,
            dc: { readyState: 'open', send: () => {} },
            st: { status: 'studying' },
            level: 0,
          });
          toast('阿刺进房了', '陪你一起自习，不会占连接人数');
          render();
          return;
        }`
  );

  // 4.4 去 emoji（纯视觉文案，保留 /^🤖/ 协议判定）
  const emojiPairs = [
    ["'👑 我来主持'", "'我来主持'"],
    ["'🙋 我要加入'", "'我要加入'"],
    ["'📚 自习房'", "'自习房'"],
    ["'🎉 娱乐房'", "'娱乐房'"],
    ["'<div class=\"lobby-t\">👑 我来主持</div>'", "'<div class=\"lobby-t\">我来主持</div>'"],
    ["'<div class=\"lobby-t\">🙋 我要加入</div>'", "'<div class=\"lobby-t\">我要加入</div>'"],
    ['>📚 自习房</button>', '>自习房</button>'],
    ['>🎉 娱乐房</button>', '>娱乐房</button>'],
    ["'🎉 娱乐房' : '📚 自习房'", "'娱乐房' : '自习房'"],
    ["'🎤 麦克风已开启'", "'麦克风已开启'"],
    ["'🌐 已连上'", "'已连上'"],
    ["'🎉 娱乐房已创建'", "'娱乐房已创建'"],
    ["'🎤 麦克风没开'", "'麦克风没开'"],
    ["'想说话请点上方 🎤 按钮'", "'想说话请点上方麦克风按钮'"],
    ["'🐟 闲聊 '", "'闲聊 '"],
    ["'📖 正经事 '", "'正经事 '"],
    ["'🤖 闲聊雷达'", "'闲聊雷达'"],
    ["`🤖 闲聊被抓包：${AI_LIMIT} 条`", "`闲聊被抓包：${AI_LIMIT} 条`"],
    ["'🎙 语音闲聊'", "'语音闲聊'"],
    ["'🟢 闲聊雷达 · 强制开启'", "'闲聊雷达 · 强制开启'"],
    ["'🤖 刚才那帧真的是摸鱼吗？'", "'刚才那帧真的是摸鱼吗？'"],
    ["'🌐 异地联机 · 点对点'", "'异地联机 · 点对点'"],
    ["'🖥 共享中'", "'共享中'"],
    ["'🖥 '", "'屏幕：'"],
    ["'🖥 已铺满整屏（双击切完整显示）'", "'已铺满整屏（双击切完整显示）'"],
    ["'🖥 完整显示（双击切原始像素）'", "'完整显示（双击切原始像素）'"],
    ["'🔍 原始像素，可拖动查看细节（双击还原铺满）'", "'原始像素，可拖动查看细节（双击还原铺满）'"],
    ["o.mic ? '🎤' : '🔇'", "o.mic ? '开' : '关'"],
    ["${st.micOn ? '🎤' : '🔇'}", "${st.micOn ? '开' : '关'}"],
    ['>📷</button>', '>摄像头</button>'],
    ['>🖥</button>', '>共享</button>'],
    ["o.avatar || '🙂'", "o.avatar || '我'"],
    ["prof.avatar || '🙂'", "prof.avatar || '我'"],
    ["p.avatar || '🙂'", "p.avatar || '成员'"],
    ["avatar: '👑'", "avatar: '主'"],
    ["myProfile().avatar || '👑'", "myProfile().avatar || '主'"],
    ["String(m.avatar || '🙂')", "String(m.avatar || '我')"],
    ["'⏳ --:--'", "'--:--'"],
    ["'⏰ 娱乐房时间到'", "'娱乐房时间到'"],
  ];
  for (const [from, to] of emojiPairs) rep(from, to);

  // 4.5 兜底：清掉所有显示行里的彩色 emoji（保留 /^🤖/ 协议判定与 ✓/✕ 符号）
  const cleaned = s.split('\n').map((line) => {
    if (line.includes('/^🤖/')) return line;
    return line.replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{26FF}]/gu, '');
  }).join('\n');
  if (cleaned !== s) { s = cleaned; n++; }

  if (n) { write(p, { text: s, crlf: o.crlf }); hits += n; }
  console.log('  ' + (n ? 'OK  ' : 'IDEM') + ' ' + rel + ' (' + n + ')');
}

for (const rel of [
  path.join('dist', 'BestirDawn-win64', 'resources', 'app', 'src', 'renderer', 'net-room.js'),
  path.join('web', 'net-room.js'),
  path.join('src', 'renderer', 'net-room.js'),
]) patchNetRoom(rel);

console.log('[patch-20261222] 完成，命中 ' + hits + ' 处');

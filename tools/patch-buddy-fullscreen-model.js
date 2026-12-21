/**
 * 增量补丁：把源码 buddy.js 的 7 处新改动打进桌面打包副本的 buddy.js。
 * 只补缺失片段，幂等；不整文件覆盖，保留桌面打包副本的独立内容。
 * 修复：① 聊天面板全屏按钮 ② 冷淡台词交给模型接管（不再复读固定台词）③ 每条回复带重答兜底
 */
const fs = require('fs');
const path = require('path');

const DST = path.join(__dirname, '..', 'dist', 'BestirDawn-win64', 'resources', 'app', 'src', 'renderer', 'buddy.js');

// 打包副本是 CRLF，先归一成 LF 再匹配，写出时转回 CRLF
const rawBuf = fs.readFileSync(DST, 'utf8');
const isCRLF = rawBuf.indexOf('\r\n') >= 0;
let s = rawBuf.replace(/\r\n/g, '\n');
const before = s;
let hits = 0;

function rep(from, to, label) {
  if (s.indexOf(to) >= 0) { console.log('  已存在，跳过:', label); return; }
  if (s.indexOf(from) < 0) { console.error('  !! 未找到锚点:', label); process.exitCode = 2; return; }
  s = s.replace(from, to);
  hits++;
  console.log('  已打补丁:', label);
}

// 1) 全屏 CSS：在 show 动画后插入全屏样式
rep(
  "      + '#pqb-panel.show{display:flex;animation:pqbIn .24s ease both}'\n",
  "      + '#pqb-panel.show{display:flex;animation:pqbIn .24s ease both}'\n"
  + "      /* 全屏：铺满视口，聊天/养成/竞技场有更多空间 */\n"
  + "      + '#pqb-panel.full{left:0;top:0;bottom:0;right:0;width:100vw;max-width:none;height:100vh;max-height:none;border-radius:0}'\n"
  + "      + '#pqb-panel.full #pqb-head{min-height:120px}'\n"
  + "      + '#pqb-panel.full #pqb-head .pqb-stage.head{width:108px;height:108px}'\n"
  + "      + '#pqb-full{position:absolute;top:6px;right:8px;z-index:2;font-size:15px !important;line-height:1}'\n"
  + "      + '#pqb-full:hover{color:var(--pqb-teal) !important}'\n",
  '全屏 CSS'
);

// 2) head 加 position:relative（给全屏按钮定位）
rep(
  "      + '#pqb-head{display:flex;align-items:center;gap:10px;padding:6px 12px;border-bottom:1px solid var(--pqb-line);overflow:hidden;'\n",
  "      + '#pqb-head{position:relative;display:flex;align-items:center;gap:10px;padding:6px 12px;border-bottom:1px solid var(--pqb-line);overflow:hidden;'\n",
  'head 相对定位'
);

// 3) 冷淡台词交给模型接管
rep(
  "          funDo(funD);\n"
  + "          return;\n"
  + "        }\n"
  + "        var cold = ['（阿刺瞥了你一眼，没说话）', '……（它把头别过去了）', '（蔫巴着，懒得搭理）'];\n"
  + "        pushMsg('bud', cold[Math.floor(Math.random() * cold.length)]);\n",
  "          funDo(funD);\n"
  + "          return;\n"
  + "        }\n"
  + "        /* 接了模型就把这句也交给模型：提示词里带「失望/冷淡但不人身攻击」的人设，\n"
  + "         * 让阿刺自己用毒舌冷淡的口吻回，而不是永远复读同一句 cold 台词。\n"
  + "         * 模型没接上/答不了才用固定台词兜底，保证离线也能用。 */\n"
  + "        if (canAskModel()) {\n"
  + "          var coldFacts = '\\n\\n【此刻心境】你现在很失望、蔫巴，懒得搭理他。用短句、冷淡、带点刺地回他这句；'\n"
  + "            + '但要真的回应他说的话（哪怕只是损他一句），不要一字不差地复读同一句台词。';\n"
  + "          var coldRule = { k: 'default', mood: 'disappointed' };\n"
  + "          alaLLMAsk(text, coldFacts).then(function (t) {\n"
  + "            if (t && !dontKnow(t)) {\n"
  + "              pushMsg('bud', voiceOut(t, 'model'), { q: text, kind: 'cold' });\n"
  + "              setMood('disappointed', 4000);\n"
  + "            } else {\n"
  + "              var cold = ['（阿刺瞥了你一眼，没说话）', '……（它把头别过去了）', '（蔫巴着，懒得搭理）'];\n"
  + "              pushMsg('bud', cold[Math.floor(Math.random() * cold.length)], { q: text });\n"
  + "              setMood('disappointed', 4000);\n"
  + "            }\n"
  + "          });\n"
  + "          return;\n"
  + "        }\n"
  + "        var cold = ['（阿刺瞥了你一眼，没说话）', '……（它把头别过去了）', '（蔫巴着，懒得搭理）'];\n"
  + "        pushMsg('bud', cold[Math.floor(Math.random() * cold.length)], { q: text });\n",
  '冷淡台词模型接管'
);

// 4) lastUserText 变量
rep(
  "  var msgsEl = null;\n",
  "  var msgsEl = null;\n"
  + "  /* 最近一句用户说的话：给没有 q 的回复（养成反馈/冷淡台词等）兜底，\n"
  + "   * 这样每条阿刺回复都能带「重答」按钮，不用用户再手打一遍问题。 */\n"
  + "  var lastUserText = '';\n",
  'lastUserText 变量'
);

// 5) pushMsg 里记录用户最后一句
rep(
  "  function pushMsg(who, text, opts) {\n"
  + "    var body = String(text == null ? '' : text);\n",
  "  function pushMsg(who, text, opts) {\n"
  + "    var body = String(text == null ? '' : text);\n"
  + "    if (who === 'me') lastUserText = body;\n",
  '记录用户最后一句'
);

// 6) q 兜底
rep(
  "      var q = opts && typeof opts.q === 'string' && opts.q ? opts.q : null;\n",
  "      /* 每条阿刺回复都带重答：没有明确 q 的（养成反馈、冷淡台词、主动搭话）\n"
  + "       * 用最近一句用户输入兜底，确保重答按钮一定在。 */\n"
  + "      var q = opts && typeof opts.q === 'string' && opts.q ? opts.q : (lastUserText || null);\n",
  '重答 q 兜底'
);

// 7) 全屏按钮 DOM
rep(
  "      + '<div id=\"pqb-head\">'\n"
  + "      + '  <div style=\"flex:0 0 auto\">' + cactusDOM('head') + '</div>'\n",
  "      + '<div id=\"pqb-head\">'\n"
  + "      + '  <button id=\"pqb-full\" aria-label=\"全屏\" title=\"全屏显示（再点一次还原）\">□</button>'\n"
  + "      + '  <div style=\"flex:0 0 auto\">' + cactusDOM('head') + '</div>'\n",
  '全屏按钮 DOM'
);

// 8) 全屏切换事件
rep(
  "    panel.querySelector('#pqb-speak').addEventListener('click', toggleSpeak);\n",
  "    panel.querySelector('#pqb-speak').addEventListener('click', toggleSpeak);\n"
  + "    /* 全屏切换：再点一次还原；图标 □ / ⤢ 跟着变 */\n"
  + "    var fullBtn = panel.querySelector('#pqb-full');\n"
  + "    if (fullBtn) fullBtn.addEventListener('click', function () {\n"
  + "      var on = panel.classList.toggle('full');\n"
  + "      fullBtn.textContent = on ? '⤢' : '□';\n"
  + "      fullBtn.title = on ? '还原窗口' : '全屏显示（再点一次还原）';\n"
  + "    });\n",
  '全屏切换事件'
);

if (s !== before) {
  fs.writeFileSync(DST, isCRLF ? s.replace(/\n/g, '\r\n') : s, 'utf8');
  console.log('写入完成，新增补丁块:', hits);
} else {
  console.log('无改动（已全部打过补丁）');
}

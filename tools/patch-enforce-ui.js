/* 四端 app.js 守护页插入「违规处置等级 L1~L4」选择 UI 与事件（幂等）。
 * L1 提醒 / L2 遮挡 / L3 回桌面 / L4 加摩擦。
 * 只依赖 api.guardSetEnforceLevel（三端 api-bridge 已暴露；桌面 preload 已暴露）。 */
'use strict';
const fs = require('node:fs');
const FILES = ['web/app.js', 'src/renderer/app.js', 'android-app/www/app.js', 'tauri-app/frontend/app.js', '../planquest-web/app.js'];

const UI_MARK = 'data-enforce-level';
const LEVELS = [
  { v: 1, t: 'L1 提醒', d: '只记违规、弹通知，不打断' },
  { v: 2, t: 'L2 遮挡', d: '拦截页挡屏，给你「回打卡」' },
  { v: 3, t: 'L3 回桌面', d: '直接踢回桌面（强度低）' },
  { v: 4, t: 'L4 加摩擦', d: '锁屏+禁摄像头（强硬，需授权）' },
];

function levelsHTML(cur) {
  return LEVELS.map(function (l) {
    var on = l.v === cur;
    return '<button type="button" class="btn small ' + (on ? 'primary' : 'ghost') +
      '" data-enforce-level="' + l.v + '" title="' + l.d + '">' + l.t + '</button>';
  }).join(' ');
}

function patch(file) {
  let s = fs.readFileSync(file, 'utf8');
  if (s.includes(UI_MARK)) { console.log('SKIP', file); return; }

  // 1) UI：插到 force-stat 之前
  const uiAnchor = '    <div class="force-stat">';
  const uiBlock =
    '    <div class="panel enforce-panel" style="margin-top:10px">\n' +
    '      <div class="set-info">\n' +
    '        <div class="st">违规处置等级</div>\n' +
    '        <div class="sd">命中名单时怎么处理，按强度从轻到重。等级越高越硬。修改需要守护密码。</div>\n' +
    '        <div class="sd" style="margin-top:8px">L4「加摩擦」在手机上需先授权设备管理员（锁屏/禁摄像头），未授权自动回落 L3；电脑端 L3/L4 为整软查杀。</div>\n' +
    '        <div class="enforce-levels" style="margin-top:10px;display:flex;gap:6px;flex-wrap:wrap">' +
    levelsHTML((typeof g !== 'undefined' && g.enforceLevel) || 3) + '</div>\n' +
    '      </div>\n' +
    '    </div>\n\n';
  if (!s.includes(uiAnchor)) { console.error('MISS ui anchor', file); return; }
  s = s.replace(uiAnchor, uiBlock + uiAnchor);

  // 2) 事件：插到 g-admin 绑定之后（用 guardRedeem 注释作为锚点）
  const evtAnchor = '  // 灰名单兑换时长（负分期间）';
  const evtBlock =
    "  $$('[data-enforce-level]').forEach((btn) => {\n" +
    "    btn.onclick = async () => {\n" +
    "      const lv = Number(btn.dataset.enforceLevel);\n" +
    "      const pw = guardInfo.hasPassword ? await askPassword('修改违规处置等级') : null;\n" +
    "      if (guardInfo.hasPassword && pw === null) return;\n" +
    "      const r = await api.guardSetEnforceLevel({ level: lv, password: pw });\n" +
    "      if (r && r.ok) { toast('处置等级已改为 ' + lv, lv === 4 ? 'L4 加摩擦：手机端需授权设备管理员才能生效' : ''); renderGuard(); }\n" +
    "      else if (r && r.needPassword) toast('密码不对', '', true);\n" +
    "      else toast('设置失败', (r && r.message) || '', true);\n" +
    "    };\n" +
    "  });\n\n";
  if (!s.includes(evtAnchor)) { console.error('MISS evt anchor', file); return; }
  s = s.replace(evtAnchor, evtBlock + evtAnchor);

  fs.writeFileSync(file, s, 'utf8');
  console.log('PATCHED', file);
}
FILES.forEach(patch);

/* 幂等补丁：给 api-bridge 增加【我的】认知档案接口。
 *  - mirrorInfo()            读记忆聚合 / 关系等级 / 当前声明 / 校准间隔
 *  - mirrorCalibrate(answers,source)  写一条声明到 adapt_log（onboarding / manual）
 *  - mirrorUndo(logId)       撤销声明（走 PQData.revert，v5.7 语义）
 *  - mirrorHtml()            导出人类可读 .html 报告
 * 只读 behavior_event 计数，不碰 θ；唯一写入口是 adapt_log。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const dirs = ['web', 'tauri-app/frontend', 'src/renderer', 'android-app/www'];

const MARK = '/* ===== 【我的】认知档案接口（镜子，不是表单）===== */';
const BLOCK = `
${MARK}
    mirrorInfo: async () => {
      const M = window.PQMirror;
      const A = window.PQAdaptive;
      if (!M) return { ok: false, reason: '认知档案模块未加载' };
      const rows = (A && A.PQData && A.PQData._tables && A.PQData._tables.adapt_log) || [];
      const ev = (A && A.PQData && A.PQData._tables && A.PQData._tables.behavior_event) || [];
      const mem = M.aggregateMemory(ev, Date.now());
      const p = (data && data.profile) || {};
      const relation = M.relationLevel({
        memoryCount: mem.count, chatDays: mem.chatDays,
        previousLevel: Number(p.relationLevel) || 1,
      });
      const cur = M.currentDeclaration(rows);
      const eff = M.effectiveValues(rows);
      const can = M.canCalibrate(rows, Date.now());
      return {
        ok: true,
        memory: { count: mem.count, firstAt: mem.firstAt, chatDays: mem.chatDays, firstText: M.formatFirst(mem.firstAt) },
        relation: relation,
        declaration: cur,
        effective: eff,
        canCalibrate: can,
        levelName: M.levelName(relation.level),
      };
    },

    /* 唯一写入口：写档位 + 风险取向声明到 adapt_log，走 v5.7 撤销语义。
       source='onboarding' 入场问卷第一条；'manual_recalibrate' 校准问卷追加。 */
    mirrorCalibrate: async (answers, source) => {
      const M = window.PQMirror;
      const A = window.PQAdaptive;
      if (!M || !A) return { ok: false, reason: '认知档案模块未加载' };
      const scored = M.score(answers || {});
      const rows = A.PQData._tables.adapt_log || [];
      const prev = M.currentDeclaration(rows);
      if (source !== 'onboarding' && source !== 'manual_recalibrate') source = 'manual_recalibrate';
      const row = M.buildDeclaration({
        tone: scored.tone, risk: scored.risk, source: source,
        now: Date.now(), previous: prev ? { tone: prev.tone, risk: prev.risk } : {},
      });
      try {
        const id = await A.PQData.append('adapt_log', row);
        row.id = id;
        // 等级只升不降：把算出的最高等级落回 profile（静态字段，随 .pqme 走）
        try {
          const mem = M.aggregateMemory(A.PQData._tables.behavior_event || [], Date.now());
          const rel = M.relationLevel({ memoryCount: mem.count, chatDays: mem.chatDays, previousLevel: Number(data.profile.relationLevel) || 1 });
          if (rel.level > (Number(data.profile.relationLevel) || 1)) {
            data.profile.relationLevel = rel.level;
            saveNow();
          }
        } catch (_) {}
        refresh();
        return { ok: true, logId: id, scored: scored, declaration: M.currentDeclaration(A.PQData._tables.adapt_log) };
      } catch (e) { return { ok: false, reason: String(e && e.message || e) }; }
    },

    mirrorUndo: async (logId) => {
      const A = window.PQAdaptive;
      const M = window.PQMirror;
      if (!A || !M) return { ok: false, reason: '认知档案模块未加载' };
      const rows = A.PQData._tables.adapt_log || [];
      const target = rows.find((r) => r.id === Number(logId) && r.action === 'calibration');
      if (!target) return { ok: false, reason: '找不到这条声明' };
      try {
        // v5.7 revert 只允许撤最后一条未撤销行
        const live = rows.filter((r) => !r.revoked).slice(-1)[0];
        if (!live || live.id !== target.id) return { ok: false, reason: '只能撤销最近一次校准' };
        const r = await A.revert('adapt_log', target.id);
        refresh();
        return { ok: true, reverted: r, now: M.effectiveValues(A.PQData._tables.adapt_log) };
      } catch (e) { return { ok: false, reason: String(e && e.message || e) }; }
    },

    /* 人类可读报告：不懂 JSON 的人双击就能看。内嵌关键数据，离线可读。 */
    mirrorHtml: async () => {
      try {
        const info = await api.mirrorInfo();
        const p = (data && data.profile) || {};
        if (!info.ok) return info;
        const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
        const d = info.declaration;
        const toneTxt = { 0.3: '温和', 0.6: '中立', 0.9: '毒舌' }[info.effective.tone] || info.effective.tone;
        const html = '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">' +
          '<title>阿刺对你的认知档案</title><style>' +
          'body{font-family:-apple-system,"Segoe UI",sans-serif;max-width:640px;margin:48px auto;padding:0 24px;color:#23263c;line-height:1.7}' +
          'h1{font-size:26px}h2{font-size:15px;letter-spacing:.05em;color:#8a8fa8;margin:32px 0 8px;border-bottom:1px solid #e3e5ee;padding-bottom:6px}' +
          '.big{font-size:20px;font-weight:600}.kv{display:flex;justify-content:space-between;padding:6px 0;border-bottom:1px dashed #eceef4;font-size:14px}' +
          '.foot{margin-top:40px;font-size:12px;color:#9aa0b5}</style></head><body>' +
          '<h1>阿刺对你的认知档案</h1><p style="color:#8a8fa8">这里是镜子，不是表单。</p>' +
          '<h2>基本信息</h2>' +
          '<div class="kv"><span>昵称</span><span>' + esc(p.name || '我') + '</span></div>' +
          '<div class="kv"><span>性别</span><span>' + esc(p.gender || '保密') + '</span></div>' +
          '<div class="kv"><span>ID</span><span>' + esc(p.socialId || '') + '</span></div>' +
          '<h2>关系刻度</h2>' +
          '<div class="big">它记着你 ' + info.memory.count + ' 件事。</div>' +
          '<p>' + (info.memory.firstText ? '最早的一条，是 ' + esc(info.memory.firstText) + '。' : '还没有最早的一条。') + '</p>' +
          '<div class="kv"><span>关系等级</span><span>Lv.' + info.relation.level + ' ' + esc(info.levelName) + '</span></div>' +
          '<div class="kv"><span>有记录的天数</span><span>' + info.memory.chatDays + ' 天</span></div>' +
          '<h2>校准</h2>' +
          '<div class="kv"><span>毒舌档位</span><span>' + esc(toneTxt) + '（' + info.effective.tone + '）</span></div>' +
          '<div class="kv"><span>风险取向</span><span>' + esc(info.effective.risk) + '</span></div>' +
          '<div class="kv"><span>来源</span><span>' + (info.effective.source === 'declaration' ? '你的声明' : '默认值') + '</span></div>' +
          '<p class="foot">PlanQuest，一个会记住你的计划工具。数据在你本地，不上传。导出于 ' + esc(new Date().toLocaleString('zh-CN')) + '。</p>' +
          '</body></html>';
        const r = await saveText('阿刺的认知档案-' + dateKey() + '.html', 'text/html', html);
        return { ok: !!(r && r.ok), name: '阿刺的认知档案-' + dateKey() + '.html', reason: r && r.reason };
      } catch (e) { return { ok: false, reason: String(e && e.message || e) }; }
    },
`;

const ANCHOR = "    /* 同步码（跨设备迁移，纯本地） */";
let changed = 0;
for (const d of dirs) {
  const p = path.join(ROOT, d, 'api-bridge.js');
  if (!fs.existsSync(p)) { console.log('MISS', p); continue; }
  let s = fs.readFileSync(p, 'utf8');
  if (s.includes(MARK)) { console.log('SKIP', d); continue; }
  if (!s.includes(ANCHOR)) { console.log('ANCHOR-NOT-FOUND', d); continue; }
  s = s.replace(ANCHOR, BLOCK + '\n' + ANCHOR);
  fs.writeFileSync(p, s);
  changed++;
  console.log('PATCHED', d);
}
console.log('api-bridge patched:', changed);

/* PlanQuest · 阿刺状态分享 / 刺窝联动（桌面 / 网页 / 安卓同源）
 * 只做用户看得见的事：晒状态、导出卡片、贴配置、深链接、反馈带证据。
 */
(function (root, factory) {
  'use strict';
  var api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.PQSocial = api;
})(typeof window !== 'undefined' ? window : this, function (root) {
  'use strict';

  var KEY = 'planquest.aci.social.v1';
  var DATA_KEY = 'planquest-data-v1';
  var SKIN_KEY = 'pq-skin-v1';
  var CHANNEL = 'planquest-social';
  var REPO_OWNER = 'supercalifragilisticexpialidociouer';
  var REPO = 'PlanQuest';
  var REPO_URL = 'https://github.com/' + REPO_OWNER + '/' + REPO;
  var ISSUES_NEW = REPO_URL + '/issues/new';
  var DISCUSSIONS_URL = REPO_URL + '/discussions';
  var VERSION = '3.0.0';

  var cached = null;
  var cachedAt = 0;
  var listeners = [];
  var bc = null;
  var deeplinkHookBound = false;

  var SKIN_EMOJI = { cactus: '🌵', rose: '🌹', hedgehog: '🦔', chestnut: '🌰', porcupine: '🦡' };
  var SKIN_LABEL = { cactus: '仙人掌', rose: '玫瑰', hedgehog: '刺猬', chestnut: '板栗', porcupine: '豪猪' };
  var MOOD_LABEL = {
    idle: '发呆', happy: '得意', angry: '炸毛', smirk: '冷笑', sideeye: '冷眼旁观',
    worried: '皱眉', disappointed: '失望', sleeping: '装睡', fired: '上头', sad: '蔫了',
  };
  var MOOD_LINE = {
    idle: '别看我，我今天懒得骂你。',
    happy: '哼，勉强承认你今天没那么废物。',
    angry: '你最好别跟我说话，我现在扎人很疼。',
    smirk: '装得像很努力，可惜我看穿了。',
    sideeye: '我在看，别以为低头就没被发现。',
    worried: '不是催你，是怕你晚上想起今天难受。',
    disappointed: '算了，我连骂都懒得骂了。',
    sleeping: '别吵，我没睡，只是不想理你。',
    fired: '来劲了？那就别半途而废。',
    sad: '我没事……你继续摆烂吧，我习惯了。',
  };

  function safeText(v, max) {
    var s = String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
    return max && s.length > max ? s.slice(0, max) : s;
  }

  function dateKey(d) {
    var x = d ? new Date(d) : new Date();
    var m = String(x.getMonth() + 1).padStart(2, '0');
    var day = String(x.getDate()).padStart(2, '0');
    return x.getFullYear() + '-' + m + '-' + day;
  }

  function localData() {
    try { return JSON.parse(root.localStorage.getItem(DATA_KEY) || '{}') || {}; } catch (e) { return {}; }
  }

  function localSkin() {
    try {
      var s = JSON.parse(root.localStorage.getItem(SKIN_KEY) || 'null');
      return s && s.skin ? s : null;
    } catch (e) { return null; }
  }

  function moodText(mood) {
    return MOOD_LABEL[mood] || MOOD_LABEL[String(mood).toLowerCase()] || (mood ? safeText(mood, 12) : '待观察');
  }

  function lineOf(snap) {
    if (snap.line) return snap.line;
    return MOOD_LINE[snap.mood] || '今天没什么好说的，继续看你怎么演。';
  }

  /* 把桌面 aciState / 网页 localStorage / 导入片段统一成一张小卡片 */
  function normalize(input) {
    var src = input || {};
    var aci = src.aci || {};
    var derived = src.derived || {};
    var identity = aci.identity || {};
    var profile = (src.profile || localData().profile || {}) || {};
    var skinRaw = identity.skin || (src.skinId || (localSkin() || {}).skin) || '';
    var skinId = String(skinRaw || '').toLowerCase();
    var skinName = identity.skinName || src.skinName || SKIN_LABEL[skinId] || (localSkin() || {}).name || '阿刺';
    var mood = aci.mood || derived.mood || src.mood || 'idle';
    return {
      kind: 'aci-status',
      app: 'PlanQuest',
      version: 1,
      date: src.date || dateKey(),
      name: safeText(identity.name || src.name || '阿刺', 16),
      skinId: skinId,
      skinName: safeText(skinName, 16),
      skinEmoji: SKIN_EMOJI[skinId] || '🌵',
      mood: safeText(mood, 24),
      streak: Math.max(0, Number(src.streak != null ? src.streak : (derived.streakDays != null ? derived.streakDays : profile.streak)) || 0),
      level: Math.max(0, Number(src.level != null ? src.level : (aci.level != null ? aci.level : profile.level)) || 0),
      points: Number(src.points != null ? src.points : profile.points) || 0,
      favor: Math.max(0, Number(src.favor != null ? src.favor : aci.favor) || 0),
      line: safeText(src.line || '', 120),
      source: safeText(src.source || '本机', 20),
    };
  }

  function readStored() {
    try {
      var raw = root.localStorage.getItem(KEY);
      var o = raw ? JSON.parse(raw) : null;
      return o && typeof o === 'object' ? o : null;
    } catch (e) { return null; }
  }

  function writeStored(snap) {
    var stored = readStored() || {};
    stored.latest = snap;
    stored.history = stored.history || [];
    stored.history.unshift({ date: snap.date, at: Date.now(), snapshot: snap });
    stored.history = stored.history.slice(0, 7);
    try { root.localStorage.setItem(KEY, JSON.stringify(stored)); } catch (e) {}
    try { if (bc) bc.postMessage({ type: 'snapshot', data: snap }); } catch (e) {}
    emit();
  }

  async function snapshot(force) {
    var now = Date.now();
    if (!force && cached && now - cachedAt < 12000) return cached;
    var base = null;
    try {
      var api = root.api;
      if (api && typeof api.aciState === 'function') {
        var r = await api.aciState();
        if (r && r.aci) { base = r; base.source = '软件'; }
      }
    } catch (e) {}
    if (!base) {
      var d = localData();
      base = {
        profile: d.profile || {},
        mood: (d.mood && d.mood.state) || 'idle',
        source: '网页 / 手机',
      };
    }
    var snap = normalize(base);
    var stored = readStored();
    if (stored && stored.latest && stored.latest.date === snap.date) {
      /* 同日多端状态：以更新的字段补齐，不覆盖本机真实数值 */
      ['name', 'skinName', 'line', 'mood'].forEach(function (k) {
        if (!snap[k] && stored.latest[k]) snap[k] = stored.latest[k];
      });
    }
    cached = snap;
    cachedAt = now;
    writeStored(snap);
    return snap;
  }

  function shareText(snap) {
    var s = snap || cached || readStored().latest || normalize(null);
    return [
      '【PlanQuest · 今日阿刺】' + s.date,
      s.skinEmoji + ' ' + s.skinName + ' · ' + s.name + ' ｜ 心情：' + moodText(s.mood),
      '🔥 连击 ' + s.streak + ' 天 ｜ Lv.' + s.level + ' ｜ 积分 ' + s.points,
      '它说：' + lineOf(s),
      '—— 带刺、记仇、偶尔背锅',
    ].join('\n');
  }

  function parseShareText(text) {
    var raw = safeText(text, 4000);
    if (!raw) return { ok: false, message: '空的，阿刺都懒得看。' };
    var envelope = null;
    try { envelope = JSON.parse(raw); } catch (e) {}
    if (envelope && envelope.app === 'PlanQuest' && envelope.data) {
      var d = envelope.data;
      if (envelope.kind === 'aci-social-config') {
        return { ok: true, kind: 'config', data: normalize(d.snapshot || d), prefs: d.prefs || null, message: '配置已认领。' };
      }
      return { ok: true, kind: 'status', data: normalize(d), message: '状态已认领。' };
    }
    var mSkin = raw.match(/(仙人掌|玫瑰|刺猬|板栗|豪猪)/);
    var idByLabel = { 仙人掌: 'cactus', 玫瑰: 'rose', 刺猬: 'hedgehog', 板栗: 'chestnut', 豪猪: 'porcupine' };
    var mDate = raw.match(/\d{4}-\d{2}-\d{2}/);
    var mMood = raw.match(/心情[：:]\s*([^\s｜|\r\n]+)/);
    var mStreak = raw.match(/连击\s*(\d+)\s*天/);
    var mLevel = raw.match(/Lv\.?\s*(\d+)/i);
    var mPoints = raw.match(/积分\s*(-?\d+)/);
    var mLine = raw.match(/它说[：:]\s*([^\r\n]+)/);
    var mName = raw.match(/·\s*([^\s·｜|]+)\s*｜\s*心情/);
    var skinId = mSkin ? (idByLabel[mSkin[1]] || '') : '';
    var data = normalize({
      date: mDate ? mDate[0] : dateKey(),
      name: mName ? mName[1] : '阿刺',
      skinId: skinId,
      skinName: mSkin ? mSkin[1] : '',
      mood: mMood ? mMood[1] : 'idle',
      streak: mStreak ? Number(mStreak[1]) : 0,
      level: mLevel ? Number(mLevel[1]) : 0,
      points: mPoints ? Number(mPoints[1]) : 0,
      line: mLine ? mLine[1] : '',
      source: '刺窝',
    });
    return { ok: true, kind: 'status', data: data, message: '文案认出来了，卡片这就给你。' };
  }

  function exportConfig(snap) {
    var s = snap || cached || normalize(null);
    return JSON.stringify({
      app: 'PlanQuest', kind: 'aci-social-config', version: 1,
      exportedAt: new Date().toISOString(),
      prefs: { showMood: true, showStreak: true, showPoints: true },
      snapshot: s,
    }, null, 2);
  }

  function importText(text) {
    var r = parseShareText(text);
    if (!r.ok) return r;
    try {
      var stored = readStored() || {};
      stored.imported = r.data;
      if (r.prefs) stored.prefs = r.prefs;
      root.localStorage.setItem(KEY, JSON.stringify(stored));
    } catch (e) {}
    emit();
    return r;
  }

  function copyText(text) {
    var value = String(text || '');
    if (root.navigator && root.navigator.clipboard && root.navigator.clipboard.writeText) {
      return root.navigator.clipboard.writeText(value).catch(function () { return legacyCopy(value); });
    }
    return Promise.resolve(legacyCopy(value));
  }

  function legacyCopy(value) {
    try {
      var ta = root.document.createElement('textarea');
      ta.value = value;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      root.document.body.appendChild(ta);
      ta.select();
      var ok = root.document.execCommand('copy');
      root.document.body.removeChild(ta);
      return ok;
    } catch (e) { return false; }
  }

  function wrap(ctx, text, x, y, maxWidth, lineHeight, maxLines) {
    var chars = String(text || '').split('');
    var line = '';
    var rows = 0;
    for (var i = 0; i < chars.length; i++) {
      var test = line + chars[i];
      if (ctx.measureText(test).width > maxWidth && line) {
        ctx.fillText(line, x, y + rows * lineHeight);
        rows++;
        line = chars[i];
        if (maxLines && rows >= maxLines) return rows;
      } else { line = test; }
    }
    if (line && (!maxLines || rows < maxLines)) { ctx.fillText(line, x, y + rows * lineHeight); rows++; }
    return rows;
  }

  function toCanvas(snap) {
    var s = snap || cached || normalize(null);
    var cv = root.document.createElement('canvas');
    cv.width = 960;
    cv.height = 560;
    var ctx = cv.getContext('2d');
    var grad = ctx.createLinearGradient(0, 0, 960, 560);
    grad.addColorStop(0, '#211d2c');
    grad.addColorStop(1, '#312a45');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 960, 560);
    ctx.fillStyle = 'rgba(255,255,255,.06)';
    ctx.beginPath();
    ctx.arc(820, 120, 180, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#a99cff';
    ctx.font = '700 30px "Microsoft YaHei", sans-serif';
    ctx.fillText('PLANQUEST · 今日阿刺', 72, 96);
    ctx.fillStyle = '#fdfaff';
    ctx.font = '800 76px "Microsoft YaHei", sans-serif';
    ctx.fillText(s.skinEmoji + ' ' + s.skinName, 72, 210);
    ctx.font = '700 32px "Microsoft YaHei", sans-serif';
    ctx.fillStyle = '#e3dbff';
    ctx.fillText(s.name + ' ｜ 心情：' + moodText(s.mood), 72, 274);
    ctx.font = '600 28px "Microsoft YaHei", sans-serif';
    ctx.fillStyle = '#ffcf8a';
    ctx.fillText('🔥 ' + s.streak + ' 天    Lv.' + s.level + '    积分 ' + s.points, 72, 330);
    ctx.fillStyle = '#ffffff';
    ctx.font = '400 30px "Microsoft YaHei", sans-serif';
    wrap(ctx, '“' + lineOf(s) + '”', 72, 405, 810, 44, 2);
    ctx.fillStyle = '#9d93b9';
    ctx.font = '500 24px "Microsoft YaHei", sans-serif';
    ctx.fillText(s.date + '  ·  带刺、记仇、偶尔背锅', 72, 510);
    return cv;
  }

  function downloadCard(snap, filename) {
    var cv = toCanvas(snap);
    var name = filename || ('PlanQuest-阿刺状态-' + dateKey() + '.png');
    try {
      var url = cv.toDataURL('image/png');
      var a = root.document.createElement('a');
      a.href = url;
      a.download = name;
      root.document.body.appendChild(a);
      a.click();
      root.document.body.removeChild(a);
      return Promise.resolve(true);
    } catch (e) { return Promise.resolve(false); }
  }

  /* ---------------- 导出阿刺：宠物 / 形象 / 人格 / 作品 ---------------- */
  var MOOD_SCORE = { idle:50, happy:82, angry:24, smirk:60, sideeye:44, worried:38, disappointed:18, sleeping:30, fired:66, sad:12 };

  function petHeader(snap) {
    var s = snap || cached || normalize(null);
    var d = localData();
    var p = d.profile || {};
    var created = p.createdAt || p.created || d.createdAt;
    var days = created ? Math.max(1, Math.floor((Date.now() - new Date(created).getTime()) / 86400000)) : (Number(p.days) || 0);
    var total = Number(p.totalTasks) || Number(p.totalDone) || (function () {
      var log = d.log || {}, n = 0;
      Object.keys(log).forEach(function (k) { var day = log[k] || {}; Object.keys(day).forEach(function (id) { if (day[id]) n++; }); });
      return n;
    })();
    var ach = [];
    if (s.streak >= 7) ach.push('firstBlood');
    if (s.streak >= 100) ach.push('centuryCombo');
    if (s.favor >= 80) ach.push('shieldMaster');
    if ((p.mits || 0) > 0) ach.push('coverKing');
    return {
      exportedAt: new Date().toISOString(),
      appVersion: root.__PQ_VERSION__ || VERSION,
      /* 灵魂版本：导入时用它对账，防止「同样数据、不同代码」导致阿刺变味 */
      persona_version: (root.PQPetMemory && root.PQPetMemory.PERSONA_VERSION) || 'persona-v1',
      skin: s.skinId || 'cactus',
      displayName: '阿刺-' + s.skinName,
      description: s.name + ' · ' + s.skinName + ' · 连击 ' + s.streak + ' 天',
      stats: {
        mood: MOOD_SCORE[s.mood] != null ? MOOD_SCORE[s.mood] : 50,
        combo: s.streak,
        topCombo: Number(p.topStreak) || Number(p.bestStreak) || s.streak,
        totalTasks: total,
        daysSinceCreation: days,
      },
      achievements: ach,
    };
  }

  function petPayload(snap) {
    var s = snap || cached || normalize(null);
    var d = localData();
    var M = root.PQPetMemory;
    var personality = personalityData(s.skinId);
    /* 四层记忆：浅认名 / 中记偏好 / 深接语境 / 极深延续风格。
     * 从 personality 里的 persona 段推导，随 .pqc 一起走；版本绑在 persona_version 上。 */
    var memory = M ? M.fromSnapshot(s, d, {
      persona: personality.persona && personality.persona.raw ? personality.persona.raw : null,
      moodRules: personality.moodRules,
      voiceHint: personality.voiceHint,
      lineStyle: '带刺、记仇、偶尔背锅',
    }) : null;
    return {
      snapshot: s,
      data: d,
      history: (readStored() || {}).history || [],
      personality: personality,
      memory: memory,
    };
  }

  function personalityData(skinId) {
    var id = skinId || (cached && cached.skinId) || 'cactus';
    var skinMod = root.PQSkin || root.PQAciSkin;
    var skins = (skinMod && skinMod.SKINS) || null;
    var skin = null;
    if (skins && skins.length) for (var i = 0; i < skins.length; i++) if (skins[i].id === id) skin = skins[i];
    var pv = (root.PQPetMemory && root.PQPetMemory.PERSONA_VERSION) || 'persona-v1';
    var moodRules = { idle:50, happy:82, angry:24, smirk:60, sideeye:44, disappointed:18 };
    var voiceHint = (skinMod && skinMod.voiceHint && skinMod.voiceHint(id)) || '';
    return {
      kind: 'aci-personality',
      app: 'PlanQuest',
      persona_version: pv,
      skin: skin || { id: id, name: (cached && cached.skinName) || SKIN_LABEL[id] || id },
      moodRules: moodRules,
      voiceHint: voiceHint,
      /* 极深层的「解释器输入」：语义由 persona_version 锁定。改 prompt/毒舌解释必须升版本。 */
      persona: {
        voiceHint: voiceHint,
        moodRules: moodRules,
        roastIntensity: 0.8,
        lineStyle: '带刺、记仇、偶尔背锅',
        _version: pv,
      },
      note: '人格参数只读，改了也不认——阿刺的脾气由它自己定。',
    };
  }

  async function exportPet(snap) {
    var P = root.PQPet;
    if (!P) return { ok: false, message: '宠物格式没加载，先用图片导出吧。' };
    var s = snap || cached || normalize(null);
    var buf = await P.pack(petHeader(s), petPayload(s));
    var name = '阿刺-' + (s.skinName || '阿刺') + '-' + dateKey() + '.pqc';
    var ok = await P.download(buf, name);
    return { ok: ok, message: ok ? '阿刺打包好了，带它搬家。' : '导出失败，换个浏览器再试。' };
  }

  function exportPersonality(snap) {
    var data = personalityData((snap || cached || {}).skinId);
    return downloadText(JSON.stringify(data, null, 2), '阿刺-' + (data.skin.name || '人格') + '-人格数据.json', 'application/json');
  }

  function downloadText(text, filename, mime) {
    try {
      var blob = new Blob([text], { type: mime || 'text/plain;charset=utf-8' });
      var url = URL.createObjectURL(blob);
      var a = root.document.createElement('a');
      a.href = url; a.download = filename || 'planquest.txt';
      root.document.body.appendChild(a); a.click(); root.document.body.removeChild(a);
      setTimeout(function () { try { URL.revokeObjectURL(url); } catch (e) {} }, 4000);
      return { ok: true };
    } catch (e) { return { ok: false }; }
  }

  function escHtml(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c];
    });
  }

  /* 互动快照：单文件、自包含、零依赖，双击即开，离线可聊（规则引擎）
   * 档位一：关键词 + 心情权重 + 语录库（默认，<50KB）
   * 档位二：用户自填 API Key 的可选接口（留口子，默认关闭）
   * 档位三：Worker 代理不做——别想白嫖别人的 token 费。
   */
  var SNAP_THEME = {
    cactus: '#10b894', rose: '#e0507e', hedgehog: '#b07b4f', chestnut: '#a9743a', porcupine: '#5d5a7a',
  };
  function exportStory(snap) {
    var s = snap || cached || normalize(null);
    var inline3d = root.PQ3DInline || null;
    var skin = SNAP_THEME[s.skinId] || '#7c6cff';
    var lowLine = ['不想干活？那你导出我干嘛，摆着看？', '累了就歇着，反正明天你也不会记得今天立的flag。', '摆烂可以，别摆得这么理直气壮。', '我懒得骂你，你自己都不急。'];
    var highLine = ['歇会儿吧，反正你也干不出什么大事。', '行，勉强承认你今天没那么废。', '别得瑟，我记着你上次断连击的样子。', '继续，我看你能撑几天。'];
    var keyword = [
      { k: ['早','起床','晨'], a: ['六点起床？你先把闹钟关了再说。', '早起这种事，你坚持不过三天。'] },
      { k: ['迟','拖延','不想做','摆烂'], a: lowLine },
      { k: ['计划','任务','打卡'], a: ['计划列得挺漂亮，做不做是另一回事。', '打卡？你连打卡按钮都找不着吧。'] },
      { k: ['皮肤','换','改名'], a: ['想换皮？先过我这关，别做梦。', '名字一旦定了就别想改，傲娇是有代价的。'] },
      { k: ['连击','streak','几天'], a: ['连击 ' + s.streak + ' 天，别飘，断起来一天就够。'] },
      { k: ['谢','谢谢','辛苦'], a: ['客气什么，我是被你逼着陪你的。'] },
      { k: ['你好','hi','hello','在吗'], a: ['在，我没睡，只是不想理你。'] },
    ];
    var engine = {
      name: s.name, skinId: s.skinId, skinName: s.skinName, skinEmoji: s.skinEmoji, mood: s.mood,
      theme: (inline3d && inline3d.skins && inline3d.skins[s.skinId] && inline3d.skins[s.skinId].theme && inline3d.skins[s.skinId].theme.accent) || skin,
      moodScore: MOOD_SCORE[s.mood] != null ? MOOD_SCORE[s.mood] : 50,
      streak: s.streak, level: s.level, points: s.points, color: skin, low: lowLine, high: highLine, keyword: keyword,
      date: s.date,
    };
    var cfg = JSON.stringify(engine).replace(/</g, '\\u003c');
    var html = '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
      + '<title>' + escHtml(s.name) + ' · 互动快照</title><style>'
      + '*{box-sizing:border-box}body{font-family:"Microsoft YaHei",sans-serif;background:#211d2c;color:#fdfaff;max-width:640px;margin:0 auto;padding:28px 20px 40px;min-height:100vh}'
      + 'h1{font-size:22px;margin:0 0 4px}.meta{color:#a99cff;font-size:13px;margin-bottom:18px}'
      + '.stage{background:#2b2640;border-radius:20px;padding:22px;text-align:center;border:1px solid #443a63}'
      + '.pet{width:180px;height:180px;margin:0 auto}.stage3d{position:relative;width:180px;height:180px;margin:0 auto}.stage3d canvas{display:block;width:180px;height:180px;cursor:grab;touch-action:none}.stage3d svg.pet{position:absolute;left:0;top:0}.bar{height:8px;background:#3b3358;border-radius:8px;margin:12px 0 6px;overflow:hidden}.bar i{display:block;height:100%;background:' + skin + ';width:' + engine.moodScore + '%}'
      + '.stats{font-size:13px;color:#d6cff0}.chat{margin-top:18px;display:flex;flex-direction:column;gap:10px;min-height:180px;max-height:320px;overflow:auto}'
      + '.msg{max-width:86%;padding:10px 14px;border-radius:14px;font-size:14px;line-height:1.6}.me{align-self:flex-end;background:#4a3f6e}.ai{align-self:flex-start;background:#332c47;border-left:3px solid ' + skin + '}'
      + '.row{display:flex;gap:8px;margin-top:14px}input{flex:1;padding:12px 14px;border-radius:12px;border:1px solid #564b74;background:#2b2640;color:#fff;font-size:14px}'
      + 'button{padding:12px 16px;border:0;border-radius:12px;background:' + skin + ';color:#fff;font-weight:700;cursor:pointer}'
      + 'details{margin-top:16px;color:#a99cff;font-size:12px}details input{width:100%;margin:6px 0}.tip{color:#8f86a3;font-size:12px;margin-top:10px}</style></head><body>'
      + '<h1>' + escHtml(s.skinEmoji) + ' ' + escHtml(s.name) + '</h1><div class="meta">' + escHtml(s.skinName) + ' · ' + escHtml(s.date) + ' · 带刺、记仇、偶尔背锅</div>'
      + '<div class="stage"><div class="stage3d" style="--pqb-teal:' + engine.theme + '"><canvas id="petc"></canvas>'
      + '<svg class="pet" id="petsvg" viewBox="0 0 180 180"><g id="spikes"></g><circle cx="90" cy="96" r="52" fill="' + skin + '"/><circle cx="72" cy="88" r="5" fill="#fff"/><circle cx="108" cy="88" r="5" fill="#fff"/><path d="M70 116 Q90 ' + (engine.moodScore > 60 ? '132' : '104') + ' 110 116" stroke="#fff" stroke-width="4" fill="none" stroke-linecap="round"/></svg></div>'
      + '<div style="font-size:14px">心情：' + escHtml(moodText(s.mood)) + '</div><div class="bar"><i></i></div>'
      + '<div class="stats">🔥 ' + escHtml(s.streak) + ' 天 · Lv.' + escHtml(s.level) + ' · 积分 ' + escHtml(s.points) + '</div></div>'
      + '<div class="chat" id="chat"></div><div class="row"><input id="txt" placeholder="跟阿刺说点什么，做好被扎的准备"><button id="send">发送</button></div>'
      + '<details><summary>⚙️ 接入 AI 大脑（可选，留接口）</summary><div class="tip">不填也能聊，走离线规则。填 Key 后走你自己的兼容接口，Key 只存在这个 HTML 里，泄露自负。</div>'
      + '<input id="ep" placeholder="接口地址（OpenAI 兼容，如 https://open.bigmodel.cn/api/paas/v4）"><input id="key" type="password" placeholder="API Key"><input id="mdl" placeholder="模型名（智谱填 glm-4.7-flash；不填默认 deepseek-chat）"><button id="save">保存</button></details>'
      + '<div class="tip">离线快照 · 聊久了会腻，高级复读机而已。</div>'
      + (inline3d ? ('<script>' + inline3d.three + '</script><script>' + inline3d.buddy3d + '</script>') : '')
      + '<script>var E=' + cfg + ';(function(){try{if(window.THREE&&window.PQBuddy3D){var cv=document.getElementById("petc"),gl=window.PQBuddy3D.create(cv);if(gl){document.getElementById("petsvg").style.display="none";var sk=window.PQ3DInline&&window.PQ3DInline.skins&&window.PQ3DInline.skins[E.skinId];var mm={worried:"sad",sleeping:"sleep",fired:"fight"};gl.setCompanionState({skin:sk?Object.assign({id:E.skinId},sk.look):null,mood:mm[E.mood]||E.mood,level:E.level});gl.refreshTheme();var dragging=false,lastX=0;cv.addEventListener("pointerdown",function(e){dragging=true;lastX=e.clientX;if(cv.setPointerCapture)cv.setPointerCapture(e.pointerId)});cv.addEventListener("pointermove",function(e){if(!dragging)return;gl.turn((e.clientX-lastX)*0.5);lastX=e.clientX});cv.addEventListener("pointerup",function(){dragging=false});E._gl=gl}}}catch(e){}var g=document.getElementById("spikes");for(var i=0;i<24;i++){var a=i*Math.PI/12,x1=90+52*Math.cos(a),y1=96+52*Math.sin(a),x2=90+66*Math.cos(a),y2=96+66*Math.sin(a);var l=document.createElementNS("http://www.w3.org/2000/svg","line");l.setAttribute("x1",x1);l.setAttribute("y1",y1);l.setAttribute("x2",x2);l.setAttribute("y2",y2);l.setAttribute("stroke",E.color);l.setAttribute("stroke-width","3");g.appendChild(l)}var chat=document.getElementById("chat"),txt=document.getElementById("txt");function say(t,c){var d=document.createElement("div");d.className="msg "+c;d.textContent=t;chat.appendChild(d);chat.scrollTop=chat.scrollHeight}say(E.skinEmoji+" "+(E.moodScore>60?E.high[0]:E.low[0]),"ai");function reply(q){for(var i=0;i<E.keyword.length;i++){var k=E.keyword[i];for(var j=0;j<k.k.length;j++)if(q.indexOf(k.k[j])>=0){var arr=k.a;return arr[Math.floor(Math.random()*arr.length)]}}var arr=E.moodScore>60?E.high:E.low;return arr[Math.floor(Math.random()*arr.length)]}function send(){var q=txt.value.trim();if(!q)return;if(E._gl)E._gl.moodFor("listen");say(q,"me");txt.value="";var ep=(localStorage.getItem("pq_snap_ep")||"").trim(),key=(localStorage.getItem("pq_snap_key")||"").trim(),model=(localStorage.getItem("pq_snap_model")||"").trim();if(ep&&key){var base=ep.replace(/\/+$/,"");if(/\/v\d+$/.test(base))base=base+"/chat/completions";else if(/\/(chat\/completions|completions)$/.test(base)){}else base=base+"/v1/chat/completions";fetch(base,{method:"POST",headers:{"Content-Type":"application/json","Authorization":"Bearer "+key},body:JSON.stringify({model:model||"deepseek-chat",messages:[{role:"system",content:"你是"+E.name+"，一只毒舌傲娇的"+E.skinName+"，说话短、刻薄、有分寸，不爆粗。直接回用户这句，别复读固定台词。"},{role:"user",content:q}]})}).then(function(r){return r.json().then(function(d){return {ok:r.ok,d:d}})}).then(function(res){var d=res.d;var t=d&&d.choices&&d.choices[0]&&d.choices[0].message&&d.choices[0].message.content;if(t){say(t,"ai");if(E._gl)E._gl.moodFor(E.moodScore>60?"happy":"smirk");return}var er=(d&&(d.error&&(d.error.message||d.error)||d.message))||("HTTP "+(res.ok?"200":"非200"));say("接口没回正经内容（"+String(er).slice(0,80)+"）——去设置里检查模型名对不对。离线我先按老规矩说：\n"+reply(q),"ai")}).catch(function(e){say("接口调用失败（"+String(e&&e.message||e).slice(0,60)+"）——多半是跨域或地址不对。离线先按老规矩说：\n"+reply(q),"ai");if(E._gl)E._gl.moodFor("smirk")})}else setTimeout(function(){say(reply(q),"ai");if(E._gl)E._gl.moodFor(E.moodScore>60?"happy":"smirk")},180)}document.getElementById("send").onclick=send;txt.onkeydown=function(e){if(e.key==="Enter")send()};var _ep=document.getElementById("ep"),_key=document.getElementById("key"),_mdl=document.getElementById("mdl");try{_ep.value=localStorage.getItem("pq_snap_ep")||"";_key.value=localStorage.getItem("pq_snap_key")||"";_mdl.value=localStorage.getItem("pq_snap_model")||""}catch(e){}document.getElementById("save").onclick=function(){localStorage.setItem("pq_snap_ep",_ep.value.trim());localStorage.setItem("pq_snap_key",_key.value.trim());localStorage.setItem("pq_snap_model",_mdl.value.trim());say("存好了。模型名记得填对（智谱是 glm-4.7-flash），不然接口会报错。别怪我没提醒你 Key 的风险。","ai")}})();<\/script>'
      + '</body></html>';
    return downloadText(html, '阿刺-互动快照-' + dateKey() + '.html', 'text/html;charset=utf-8');
  }

  /* ---------------- 送阿刺：礼物 .pqc + 阿刺蛋 HTML ---------------- */
  async function giftPet(opts) {
    var o = opts || {};
    var s = snapSafe();
    var P = root.PQPet;
    if (!P) return { ok: false, message: '宠物格式没加载，先更新到最新版。' };
    var header = petHeader(s);
    header.gift = true;
    header.from = safeText(o.from || o.name || s.name, 24);
    header.message = safeText(o.message || '这只阿刺送给你，它会替我盯着你别摆烂。', 160);
    header.expiresAt = o.expiresAt || null;
    var payload = petPayload(s);
    payload.gift = { from: header.from, message: header.message, at: new Date().toISOString() };
    var buf = await P.pack(header, payload);
    var name = '阿刺礼物-' + header.from + '-' + dateKey() + '.pqc';
    var ok = await P.download(buf, name);
    return { ok: ok, message: ok ? '礼物打包好了，寄出去吧。对方领养前得先装 PlanQuest。' : '打包失败，换个浏览器试试。' };
  }

  /* ---------------- 外派阿刺：带派遣标记的 .pqc ----------------
   * 和礼物不同：外派是「限时出差 / 永久传承」，对方导入后是访客（第二只），
   * 到期带战报回归，不动本命。header.dispatch 让对方一眼认出这是外派来的。 */
  async function dispatchPet(opts) {
    var o = opts || {};
    var s = snapSafe();
    var P = root.PQPet;
    if (!P) return { ok: false, message: '宠物格式没加载，先更新到最新版。' };
    var header = petHeader(s);
    var mode = o.mode === 'permanent' ? 'permanent' : 'timed';
    var days = Math.max(1, Math.min(365, Number(o.days) || 7));
    var at = Date.now();
    header.dispatch = {
      v: 1,
      from: safeText(o.from || s.name, 24),
      to: safeText(o.to || '朋友', 24),
      mode: mode,
      days: mode === 'permanent' ? null : days,
      at: at,
      endAt: mode === 'permanent' ? null : at + days * 86400000,
      note: safeText(o.note || '这只阿刺出差去了，替我盯着你别摆烂。', 160),
    };
    header.from = header.dispatch.from;
    header.message = header.dispatch.note;
    var payload = petPayload(s);
    payload.dispatch = header.dispatch;
    var buf = await P.pack(header, payload);
    var name = '阿刺外派-' + header.dispatch.from + '-' + dateKey() + '.pqc';
    var ok = await P.download(buf, name);
    return { ok: ok, message: ok
      ? '外派包好了（' + (mode === 'permanent' ? '永久传承' : days + ' 天出差') + '）。对方导入时会看到「外派来的阿刺」，作为访客驻扎。'
      : '打包失败，换个浏览器试试。' };
  }

  function snapSafe() { return cached || normalize(null); }

  /* 方案B：阿刺蛋。沉睡 → 破壳 → 说赠言 → 领养（内置礼物数据，单文件离线） */
  async function giftEgg(opts) {
    var o = opts || {};
    var s = snapSafe();
    var color = SNAP_THEME[s.skinId] || '#7c6cff';
    var from = safeText(o.from || s.name, 24);
    var message = safeText(o.message || '这只阿刺送给你，它会替我盯着你别摆烂。', 160);
    var petB64 = '';
    var P = root.PQPet;
    if (P) {
      var h = petHeader(s);
      h.gift = true; h.from = from; h.message = message; h.expiresAt = o.expiresAt || null;
      var pl = petPayload(s);
      pl.gift = { from: from, message: message, at: new Date().toISOString() };
      var buf = await P.pack(h, pl);
      try {
        var chunks = [];
        for (var i = 0; i < buf.length; i += 0x8000) chunks.push(String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000)));
        petB64 = root.btoa(chunks.join(''));
      } catch (e) { petB64 = ''; }
    }
    var cfg = JSON.stringify({ color: color, emoji: s.skinEmoji, skinName: s.skinName, from: from, message: message, b64: petB64, date: s.date })
      .replace(/</g, '\\u003c');
    var html = '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
      + '<title>一份阿刺礼物</title><style>'
      + '*{box-sizing:border-box}body{font-family:"Microsoft YaHei",sans-serif;background:#211d2c;color:#fdfaff;text-align:center;min-height:100vh;margin:0;padding:40px 20px}'
      + '.wrap{max-width:520px;margin:0 auto}h1{font-size:20px;color:#a99cff}.stage{height:300px;display:flex;align-items:center;justify-content:center;position:relative}'
      + '.egg{width:150px;height:190px;background:linear-gradient(160deg,#f7e7c8,#dcc39a);border-radius:50% 50% 48% 48%/60% 60% 40% 40%;position:relative;transition:transform .6s,opacity .6s;box-shadow:0 18px 40px rgba(0,0,0,.3)}'
      + '.egg::after{content:"";position:absolute;inset:18px 30px auto;height:56px;background:rgba(255,255,255,.35);border-radius:50%;filter:blur(2px)}'
      + '.pet{display:none;font-size:110px;animation:pop .7s ease}@keyframes pop{from{transform:scale(.3);opacity:0}to{transform:scale(1);opacity:1}}'
      + '.crack{position:absolute;top:0;width:150px;height:190px;pointer-events:none}.crack i{position:absolute;background:#7a6242;width:3px;height:26px;transform-origin:top}'
      + '.msg{font-size:16px;line-height:1.8;margin:16px 0;min-height:56px;color:#ffe6b8}.from{color:#a99cff;font-size:13px;margin-bottom:24px}'
      + 'button{padding:14px 22px;border:0;border-radius:12px;background:' + color + ';color:#fff;font-weight:800;font-size:15px;cursor:pointer}'
      + '.stage.open .egg{transform:translateY(-30px) scale(.2);opacity:0}.stage.open .pet{display:block}'
      + '.tip{color:#8f86a3;font-size:12px;margin-top:18px}</style></head><body><div class="wrap">'
      + '<h1>有人给你寄了只阿刺</h1><div class="stage" id="stage"><div class="egg" id="egg"></div><div class="pet" id="pet">' + escHtml(s.skinEmoji) + '</div></div>'
      + '<div class="msg" id="msg">先点一下蛋，别急。</div><div class="from">—— ' + escHtml(from) + ' · ' + escHtml(s.date) + '</div>'
      + '<button id="adopt" style="display:none">领养到我的 PlanQuest</button>'
      + '<div class="tip">礼物是离线快照，领养需要装了 PlanQuest。没装？先去下载。</div></div>'
      + '<script>var G=' + cfg + ';(function(){var stage=document.getElementById("stage"),msg=document.getElementById("msg"),adopt=document.getElementById("adopt"),opened=false;'
      + 'document.getElementById("egg").onclick=function(){if(opened)return;opened=true;stage.classList.add("open");msg.textContent="「"+G.message+"」";setTimeout(function(){adopt.style.display="inline-block"},700)};'
      + 'adopt.onclick=function(){if(!G.b64){msg.textContent="礼物数据没打包好，让对方重发一次。";return}try{var bin=atob(G.b64),u=new Uint8Array(bin.length);for(var i=0;i<bin.length;i++)u[i]=bin.charCodeAt(i);'
      + 'var a=document.createElement("a"),url=URL.createObjectURL(new Blob([u],{type:"application/octet-stream"}));a.href=url;a.download="阿刺礼物-"+G.from+".pqc";document.body.appendChild(a);a.click();document.body.removeChild(a);setTimeout(function(){URL.revokeObjectURL(url)},4000);'
      + 'msg.textContent="领养包下载好了，装了 PlanQuest 就双击它。"}catch(e){msg.textContent="领养包解不开，让对方重发。"}}})();<\/script>'
      + '</body></html>';
    var r = downloadText(html, '阿刺蛋-来自-' + from + '.html', 'text/html;charset=utf-8');
    return { ok: r.ok, message: r.ok ? '阿刺蛋做好了，发过去让它破壳。' : '生成失败，换个浏览器试试。' };
  }

  function discussionNewUrl(category, title, body) {
    var q = new URLSearchParams();
    q.set('category', category || 'General');
    if (title) q.set('title', title);
    if (body) q.set('body', body);
    return DISCUSSIONS_URL + '/new?' + q.toString();
  }

  function issueNewUrl(title, body, labels) {
    var q = new URLSearchParams();
    if (title) q.set('title', title);
    if (body) q.set('body', body);
    if (labels) q.set('labels', labels);
    return ISSUES_NEW + '?' + q.toString();
  }

  function feedbackUrl(snap, kind) {
    var s = snap || cached || normalize(null);
    var ua = (root.navigator && root.navigator.userAgent) || '未知系统';
    var version = root.__PQ_VERSION__ || VERSION;
    if (kind === 'bug') {
      return issueNewUrl(
        '[反馈] 阿刺状态有点不对劲',
        ['【阿刺证据】', '- 版本：v' + version, '- 系统：' + ua, '- 皮肤：' + s.skinName + '（' + (s.skinId || '未选') + '）',
          '- 心情：' + moodText(s.mood), '- 连击：' + s.streak + ' 天 / 积分：' + s.points, '',
          '【出了什么问题】', '（把操作步骤写这儿，别只写“用不了”）'].join('\n')
      );
    }
    return discussionNewUrl('General', '晒晒今天的阿刺 · ' + s.date, shareText(s) + '\n\n【我想说】\n');
  }

  function handleDeepLink(url) {
    var raw = String(url || '');
    if (!raw) return null;
    var parsed = null;
    try { parsed = new URL(raw); } catch (e) {}
    if (!parsed) return null;
    var isApp = parsed.protocol === 'planquest:' || parsed.protocol === 'pq:';
    var isWeb = /^https?:$/.test(parsed.protocol) && root.location &&
      (parsed.host === root.location.host) && parsed.searchParams.has('pq_action');
    if (!isApp && !isWeb) return null;
    var params = parsed.searchParams;
    if (isApp && parsed.host === 'social') {
      var payload = params.get('text') || params.get('data') || '';
      try { payload = decodeURIComponent(payload); } catch (e) {}
      if (payload) {
        var r = importText(payload);
        return { action: 'import', result: r, openPanel: true };
      }
      return { action: 'open', openPanel: true };
    }
    var action = params.get('pq_action') || 'open';
    var text = params.get('pq_text') || params.get('text') || '';
    if (text) {
      try { text = decodeURIComponent(text); } catch (e) {}
      var res = importText(text);
      return { action: action, result: res, openPanel: true };
    }
    return { action: action, openPanel: true };
  }

  function onDeeplink(cb) {
    if (typeof cb !== 'function') return function () {};
    listeners.push(cb);
    if (!deeplinkHookBound && root.api && typeof root.api.onDeepLink === 'function') {
      deeplinkHookBound = true;
      root.api.onDeepLink(function (url) {
        var payload = handleDeepLink(url);
        listeners.forEach(function (fn) { try { fn(payload, url); } catch (e) {} });
      });
    }
    return function () {
      var i = listeners.indexOf(cb);
      if (i >= 0) listeners.splice(i, 1);
    };
  }

  function openExternal(url) {
    var api = root.api;
    if (api && typeof api.openExternal === 'function') { api.openExternal(url); return; }
    root.open(url, '_blank', 'noopener');
  }

  function emit() {
    /* storage + BroadcastChannel 已负责跨标签同步，这里只通知面板刷新 */
    if (root.document) {
      root.document.dispatchEvent(new CustomEvent('pq-social-change'));
    }
  }

  function initChannel() {
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        bc = new BroadcastChannel(CHANNEL);
        bc.onmessage = function (ev) {
          if (ev.data && ev.data.type === 'snapshot') {
            cached = ev.data.data || cached;
            cachedAt = Date.now();
            emit();
          }
        };
      }
    } catch (e) {}
    try {
      root.addEventListener('storage', function (ev) {
        if (ev.key !== KEY && ev.key !== DATA_KEY) return;
        cached = null;
        snapshot(true);
      });
    } catch (e) {}
  }

  /* ---------------- 浮窗面板（软件 / 网页版共用） ---------------- */
  var PANEL_CSS = [
    '.pq-social-fab{position:fixed;right:20px;bottom:24px;z-index:9998;width:54px;height:54px;border-radius:18px;border:1px solid #6d4aff;background:#6d4aff;color:#fff;font-size:24px;cursor:pointer;box-shadow:0 12px 30px rgba(40,25,90,.35)}',
    '.pq-social-panel{position:fixed;right:20px;bottom:88px;z-index:9999;width:min(430px,calc(100vw - 32px));max-height:calc(100vh - 120px);overflow:auto;background:#211d2c;color:#f5f1ff;border:1px solid #4b4167;border-radius:18px;box-shadow:0 24px 70px rgba(0,0,0,.45);padding:20px;font-family:"Microsoft YaHei",sans-serif;font-size:14px;line-height:1.7}',
    '.pq-social-panel h3{margin:0 0 4px;font-size:18px}',
    '.pq-social-panel .pq-soc-sub{color:#a99cc4;font-size:12.5px;margin-bottom:14px}',
    '.pq-social-panel .pq-soc-actions{display:flex;flex-wrap:wrap;gap:8px;margin:12px 0}',
    '.pq-social-panel button,.pq-social-panel .pq-soc-link{border:1px solid #564b74;background:#332c47;color:#f5f1ff;border-radius:10px;padding:8px 12px;font-size:13px;cursor:pointer;text-decoration:none;display:inline-block}',
    '.pq-social-panel button:hover{background:#443962}',
    '.pq-social-panel button.primary{background:#6d4aff;border-color:#6d4aff}',
    '.pq-social-panel textarea{width:100%;min-height:180px;resize:vertical;border-radius:10px;border:1px solid #4b4167;background:#171422;color:#f5f1ff;padding:12px;font:inherit;line-height:1.7}',
    '.pq-soc-imgs{display:flex;gap:6px;flex-wrap:wrap;margin:8px 0}',
    '.pq-soc-imgs .t{width:64px;height:64px;border-radius:8px;overflow:hidden;position:relative;border:1px solid #4b4167}',
    '.pq-soc-imgs .t img{width:100%;height:100%;object-fit:cover}',
    '.pq-soc-imgs .t button{position:absolute;top:1px;right:1px;width:18px;height:18px;padding:0;border-radius:50%;font-size:11px;line-height:16px}',
    '.pq-soc-gb{background:#171422;border:1px solid #4b4167;border-radius:10px;padding:10px;margin:8px 0;max-height:200px;overflow:auto}',
    '.pq-soc-gb .it{border-bottom:1px solid #332c47;padding:8px 0;font-size:13px;line-height:1.6}',
    '.pq-soc-gb .it:last-child{border-bottom:0}',
    '.pq-soc-gb .it .m{font-size:11px;color:#8f86a3}',
    '.pq-social-card{background:linear-gradient(135deg,#312a45,#211d2c);border:1px solid #4b4167;border-radius:14px;padding:16px;margin:10px 0}',
    '.pq-social-card b{font-size:17px;color:#fff}',
    '.pq-social-card .pq-soc-line{color:#ffcf8a;margin-top:8px}',
    '.pq-soc-msg{font-size:12px;color:#b9a8ff;min-height:18px}',
    '.pq-social-panel input[type=file]{max-width:100%;font-size:12px;color:#cfc5e8}',
  ].join('');

  function cardHtml(s) {
    var d = root.document;
    var box = d.createElement('div');
    box.className = 'pq-social-card';
    var title = d.createElement('b');
    title.textContent = s.skinEmoji + ' ' + s.skinName + ' · ' + s.name;
    var meta = d.createElement('div');
    meta.textContent = '心情：' + moodText(s.mood) + ' ｜ 🔥 ' + s.streak + ' 天 ｜ Lv.' + s.level + ' ｜ 积分 ' + s.points;
    var line = d.createElement('div');
    line.className = 'pq-soc-line';
    line.textContent = '“' + lineOf(s) + '”';
    var foot = d.createElement('div');
    foot.style.cssText = 'font-size:11px;color:#9d93b9;margin-top:8px';
    foot.textContent = s.date + ' · 带刺、记仇、偶尔背锅';
    box.appendChild(title); box.appendChild(meta); box.appendChild(line); box.appendChild(foot);
    return box;
  }

  function mountPanel() {
    var d = root.document;
    if (!d || !d.body || d.getElementById('pq-social-panel')) return null;
    /* 软件端不显示右下角仙人掌悬浮按钮；网页端保留晒状态入口 */
    var appMode = !!(root.PQCoreCompanion || (root.api && (typeof root.api.companionOp === 'function' || typeof root.api.aciAction === 'function')));
    var mgmtHTML = appMode ? (
      '<div class="pq-soc-actions">' +
      '<button type="button" id="pq-soc-pet">导出数据文件(.pqc)</button>' +
      '<button type="button" id="pq-soc-story">导出互动快照(.html)</button>' +
      '<button type="button" id="pq-soc-personality">导出人格</button>' +
      '<button type="button" id="pq-soc-config">导出配置</button>' +
      '<button type="button" id="pq-soc-clip">从剪贴板导入</button>' +
      '</div>' +
      '<div class="pq-soc-actions" id="pq-soc-care-box">' +
      '<span style="font-size:12px;color:#a99cff">照料本命：</span>' +
      '<button type="button" class="primary" id="pq-soc-care">浇水</button>' +
      '<span id="pq-soc-care-hint" style="font-size:11px;color:#8f86a3"></span></div>' +
      '<div class="pq-soc-actions" id="pq-soc-deploy-box">' +
      '<span style="font-size:12px;color:#a99cff">外派：</span>' +
      '<input id="pq-soc-deploy-to" placeholder="派给谁" style="flex:1;min-width:70px;padding:6px 8px;border-radius:8px;border:1px solid #564b74;background:#2b2640;color:#fff">' +
      '<input id="pq-soc-deploy-days" type="number" min="1" max="30" value="7" style="width:52px;padding:6px;border-radius:8px;border:1px solid #564b74;background:#2b2640;color:#fff">' +
      '<button type="button" id="pq-soc-deploy-timed">限时外派</button>' +
      '<button type="button" id="pq-soc-deploy-perm">一直外派</button>' +
      '</div>' +
      '<div class="pq-soc-actions" id="pq-soc-visitor-box">' +
      '<button type="button" id="pq-soc-visit-leave">访客到期返回</button>' +
      '<span id="pq-soc-companion-hint" style="font-size:11px;color:#8f86a3"></span></div>' +
      '<div class="pq-soc-actions"><input type="file" id="pq-soc-file" accept=".json,.txt,.pqplan">' +
      '<button type="button" id="pq-soc-import">导入文件</button></div>'
    ) : '';
    var style = d.createElement('style');
    style.textContent = PANEL_CSS;
    d.head.appendChild(style);

    /* 右下角紫色仙人掌 FAB 已去掉：它和「新建任务 +」重叠、挡住按钮。
       晒阿刺功能保留在「阿刺战友」面板（aciCompanionPanel）等入口。 */
    var fab = null;

    var panel = d.createElement('div');
    panel.id = 'pq-social-panel';
    panel.className = 'pq-social-panel';
    panel.hidden = true;
    panel.innerHTML = '<h3>晒今天的阿刺</h3>' +
      '<div class="pq-soc-sub">傲娇归傲娇，晒还是要晒的。</div>' +
      '<div id="pq-social-card"></div>' +
      '<textarea id="pq-social-text" placeholder="写点什么，或粘贴配置片段。可直接 Ctrl+V 贴图。"></textarea>' +
      '<div class="pq-soc-actions"><label class="pq-soc-link" for="pq-soc-image" style="cursor:pointer">🖼️ 添加图片</label>' +
      '<input type="file" id="pq-soc-image" accept="image/*" multiple hidden>' +
      '<span style="font-size:11px;color:#8f86a3">最多 3 张 · 匿名刺友</span></div>' +
      '<div class="pq-soc-imgs" id="pq-soc-imgs"></div>' +
      '<div class="pq-soc-actions">' +
      '<button type="button" class="primary" id="pq-soc-refresh">刷新状态</button>' +
      '<button type="button" id="pq-soc-copy">复制文案</button>' +
      '<button type="button" id="pq-soc-png">导出形象</button>' +
      '</div>' +
      mgmtHTML +
      '<div style="font-size:12px;color:#a99cff;margin-top:12px">刺窝留言（匿名，不连账号，联网可互联）</div>' +
      '<div class="pq-soc-actions"><select id="pq-soc-gb-board" style="flex:1;padding:6px;border-radius:8px;background:#2b2640;color:#fff;border:1px solid #564b74">' +
      '<option>挨扎日记</option><option>驯刺补遗</option><option>发疯现场</option><option>晒晒阿刺</option></select>' +
      '<button type="button" id="pq-soc-gb-send">投进刺窝</button></div>' +
      '<div class="pq-soc-gb" id="pq-soc-gb-list"></div>' +
      '<div class="pq-soc-actions"><button type="button" id="pq-soc-gb-export">导出留言</button>' +
      '<label class="pq-soc-link" for="pq-soc-gb-import" style="cursor:pointer">导入留言</label>' +
      '<input type="file" id="pq-soc-gb-import" accept=".json" hidden></div>' +
      '<div class="pq-soc-actions"><a class="pq-soc-link" id="pq-soc-feedback" href="#" target="_blank" rel="noopener">反馈问题（自己写，不自动带隐私）</a></div>' +
      '<div class="pq-soc-msg" id="pq-soc-msg"></div>';
    d.body.appendChild(panel);

    var cardBox = panel.querySelector('#pq-social-card');
    var textBox = panel.querySelector('#pq-social-text');
    var msg = panel.querySelector('#pq-soc-msg');
    var current = normalize(null);

    function say(t) { msg.textContent = t || ''; }
    function paint(s) {
      current = s || current;
      cardBox.innerHTML = '';
      cardBox.appendChild(cardHtml(current));
      textBox.value = shareText(current);
      /* 反馈不再自动拼版本/系统/皮肤，避免暴露隐私；由用户自己决定写什么 */
      var fb = panel.querySelector('#pq-soc-feedback');
      if (fb) fb.href = ISSUES_NEW;
    }

    if (fab) fab.addEventListener('click', function () { panel.hidden = !panel.hidden; if (!panel.hidden) snapshot(true).then(paint); });
    panel.querySelector('#pq-soc-refresh').addEventListener('click', function () { snapshot(true).then(function (s) { paint(s); say('状态刷新了。别指望它变好看。'); }); });
    panel.querySelector('#pq-soc-copy').addEventListener('click', function () { copyText(shareText(current)).then(function () { say('文案复制好了，去刺窝挨扎吧。'); }); });
    panel.querySelector('#pq-soc-png').addEventListener('click', function () { downloadCard(current).then(function (ok) { say(ok ? '形象图导出好了。' : '图片导出失败，试试复制文案。'); }); });
    var on = function (id, fn) { var el = panel.querySelector('#' + id); if (el) el.addEventListener('click', fn); };
    on('pq-soc-pet', function () { exportPet(current).then(function (r) { say(r.message); }); });
    on('pq-soc-story', function () { var r = exportStory(current); say(r.ok ? '互动快照导出好了，双击就能聊。' : '导出失败，换个浏览器再试。'); });
    on('pq-soc-personality', function () { var r = exportPersonality(current); say(r.ok ? '人格数据导出好了，别指望看懂就能驯服它。' : '导出失败。'); });
    on('pq-soc-config', function () { copyText(exportConfig(current)).then(function () { say('配置片段已复制，能贴给朋友。'); }); });
    /* 照料本命：植物浇水 / 动物充能（按皮肤自动切换文案与动作） */
    function careInfo() {
      var mod = root.PQSkin || root.PQAciSkin;
      if (mod && typeof mod.careAction === 'function') return mod.careAction(current && current.skinId);
      var animal = /hedgehog|porcupine/.test((current && current.skinId) || '');
      return animal
        ? { action: 'charge', verb: '充能', kind: 'animal' }
        : { action: 'water', verb: '浇水', kind: 'plant' };
    }
    var careBtn = panel.querySelector('#pq-soc-care');
    var careHint = panel.querySelector('#pq-soc-care-hint');
    function refreshCareLabel() {
      if (!careBtn) return;
      var c = careInfo();
      careBtn.textContent = c.verb;
      if (careHint) careHint.textContent = c.kind === 'animal' ? '（动物靠充能，不浇水）' : '（植物靠浇水）';
    }
    refreshCareLabel();
    if (careBtn) careBtn.addEventListener('click', function () {
      var c = careInfo();
      var api = root.api;
      if (!api || typeof api.aciAction !== 'function') { say('照料功能要在本机软件里用，网页版先看看就好。'); return; }
      api.aciAction(c.action, { fromChat: true }).then(function (r) {
        say(r && r.ok ? ((r.message || c.verb + '成功') + ' 它大人赏脸了。') : ((r && r.message) || '它不领情，试试别的办法。'));
        if (r && r.ok) snapshot(true).then(function (s) { paint(s); refreshCareLabel(); });
      }).catch(function () { say('照料没成功，八成是积分不够或被锁了。'); });
    });
    /* 外派：限时 / 永久；访客斗嘴；到期返回 */
    function companionOp(op, payload) {
      var api = root.api;
      if (!api || typeof api.companionOp !== 'function') return Promise.resolve({ ok: false, message: '外派功能要在本机软件里用。' });
      return api.companionOp(op, payload || {});
    }
    function deployTo(mode) {
      var toEl = panel.querySelector('#pq-soc-deploy-to');
      var daysEl = panel.querySelector('#pq-soc-deploy-days');
      var to = toEl && toEl.value.trim() ? toEl.value.trim() : '朋友';
      var days = daysEl ? Number(daysEl.value) : 7;
      companionOp('deploy', { mode: mode, to: to, days: days }).then(function (r) {
        say(r && r.ok ? r.message : ((r && r.message) || '外派没成功。'));
        if (r && r.ok) snapshot(true).then(paint);
      });
    }
    var depTimed = panel.querySelector('#pq-soc-deploy-timed');
    if (depTimed) depTimed.addEventListener('click', function () { deployTo('timed'); });
    var depPerm = panel.querySelector('#pq-soc-deploy-perm');
    if (depPerm) depPerm.addEventListener('click', function () {
      if (!root.confirm || root.confirm('一直外派＝永久移交，本机本命会进纪念馆。确定？')) deployTo('permanent');
    });
    /* 两只阿刺斗嘴是自动彩蛋，不给手动按钮。面板打开 + 有访客 + 过冷却 + 掷骰子命中才吵。
       台词进阿刺聊天记录（和手动聊天同一条路），面板关着时顺带弹消息泡泡。 */
    function maybeAutoBanter() {
      try {
        var KEY = 'pq.banter.auto.at';
        var COOL = 20 * 60 * 1000;
        var now = Date.now();
        var last = Number(root.localStorage && root.localStorage.getItem(KEY)) || 0;
        if (now - last < COOL) return;
        if (Math.random() > 0.5) return;
        companionOp('banter').then(function (r) {
          if (!r || !r.ok || !r.lines || !r.lines.length) return;
          try { if (root.localStorage) root.localStorage.setItem(KEY, String(now)); } catch (e) {}
          r.lines.forEach(function (l, i) {
            var name = l.name || '阿刺';
            var text = i === 0 ? name + '：' + l.text : l.text;
            var B = root.PQBuddy;
            if (B && typeof B.push === 'function') { try { B.push('bud', text, { raw: true }); } catch (e) {} }
          });
          say('它俩自己吵起来了。这是彩蛋，不归你点。');
        }).catch(function () {});
      } catch (e) {}
    }
    maybeAutoBanter();
    var leaveBtn = panel.querySelector('#pq-soc-visit-leave');
    if (leaveBtn) leaveBtn.addEventListener('click', function () {
      companionOp('finishVisit', { report: { rate: '访客帮着盯了几天，战报已封存' } }).then(function (r) {
        say(r && r.ok ? r.message : ((r && r.message) || '没有到期的访客。'));
        if (r && r.ok) snapshot(true).then(paint);
      });
    });

    on('pq-soc-clip', function () {
      if (!root.navigator.clipboard || !root.navigator.clipboard.readText) { say('这个浏览器不让读剪贴板，直接贴进上面的框吧。'); return; }
      root.navigator.clipboard.readText().then(function (t) {
        var r = importText(t);
        say(r.message || '');
        if (r.ok) paint(r.data);
      }).catch(function () { say('剪贴板读不到，手动贴进来也一样。'); });
    });
    on('pq-soc-import', function () {
      var input = panel.querySelector('#pq-soc-file');
      if (!input.files || !input.files[0]) { say('先选个文件。'); return; }
      var reader = new FileReader();
      reader.onload = function () {
        var r = importText(String(reader.result || ''));
        say(r.message || '');
        if (r.ok) paint(r.data);
      };
      reader.readAsText(input.files[0]);
    });
    textBox.addEventListener('input', function () {
      var r = parseShareText(textBox.value);
      if (r.ok) { current = r.data; cardBox.innerHTML = ''; cardBox.appendChild(cardHtml(current)); }
    });

    /* 面板图片：选择 / 粘贴，本地预览，随留言发布 */
    var panelImgs = [];
    var imgBox = panel.querySelector('#pq-soc-imgs');
    var imgFile = panel.querySelector('#pq-soc-image');
    function paintPanelImgs() {
      if (!imgBox) return;
      imgBox.innerHTML = '';
      panelImgs.forEach(function (src, i) {
        var t = d.createElement('div'); t.className = 't';
        var im = d.createElement('img'); im.src = src; im.alt = '图' + (i + 1);
        var x = d.createElement('button'); x.type = 'button'; x.textContent = '×';
        x.addEventListener('click', function () { panelImgs.splice(i, 1); paintPanelImgs(); });
        t.appendChild(im); t.appendChild(x); imgBox.appendChild(t);
      });
    }
    function addPanelImg(file) {
      if (!file || !/^image\//.test(file.type)) return;
      if (panelImgs.length >= 3) { say('最多 3 张，阿刺眼睛也疼。'); return; }
      var fr = new FileReader();
      fr.onload = function () { panelImgs.push(String(fr.result)); paintPanelImgs(); };
      fr.readAsDataURL(file);
    }
    if (imgFile) imgFile.addEventListener('change', function () {
      Array.prototype.forEach.call(imgFile.files || [], addPanelImg); imgFile.value = '';
    });
    textBox.addEventListener('paste', function (e) {
      var items = (e.clipboardData && e.clipboardData.items) || [];
      for (var i = 0; i < items.length; i++) {
        if (items[i].type && items[i].type.indexOf('image/') === 0) {
          var f = items[i].getAsFile();
          if (f) { e.preventDefault(); addPanelImg(f); }
        }
      }
    });

    /* 匿名留言板（本地，不连账号） */
    var G = root.PQGuestbook;
    var gbList = panel.querySelector('#pq-soc-gb-list');
    var gbBoard = panel.querySelector('#pq-soc-gb-board');
    function paintGb() {
      if (!G || !gbList) return;
      var list = G.read();
      if (!list.length) { gbList.innerHTML = '<div class="it" style="color:#8f86a3">还没人留言。第一个骂的，是你。</div>'; return; }
      gbList.innerHTML = list.slice(0, 30).map(function (p) {
        var imgs = (p.images || []).map(function (src) { return '<img class="pq-soc-gbimg" src="' + String(src).replace(/"/g, '&quot;') + '" style="max-width:100%;border-radius:6px;margin-top:6px">'; }).join('');
        return '<div class="it"><span class="m">' + escHtml(p.board) + ' · 匿名刺友 · ' + new Date(p.ts).toLocaleDateString() + '</span><br>' + escHtml(p.text) + imgs + '</div>';
      }).join('');
    }
    var gbSend = panel.querySelector('#pq-soc-gb-send');
    if (gbSend) gbSend.addEventListener('click', function () {
      if (!G) { say('留言板没加载，先更新到最新版。'); return; }
      var text = textBox.value.trim();
      G.postAsync(gbBoard ? gbBoard.value : '挨扎日记', text, panelImgs).then(function (r) {
        say(r.message);
        if (r.ok) { panelImgs = []; paintPanelImgs(); paintGb(); }
      });
    });
    var gbExport = panel.querySelector('#pq-soc-gb-export');
    if (gbExport) gbExport.addEventListener('click', function () {
      if (!G) return;
      try {
        var blob = new Blob([G.exportText()], { type: 'application/json' });
        var url = URL.createObjectURL(blob);
        var a = d.createElement('a'); a.href = url; a.download = '刺窝留言.json';
        d.body.appendChild(a); a.click(); d.body.removeChild(a);
        setTimeout(function () { try { URL.revokeObjectURL(url); } catch (e) {} }, 4000);
        say('留言导出好了，发给朋友就能互扎。');
      } catch (e) { say('导出失败。'); }
    });
    var gbImport = panel.querySelector('#pq-soc-gb-import');
    if (gbImport) gbImport.addEventListener('click', function () {
      if (!G) return;
      var f = gbImport.files && gbImport.files[0];
      if (!f) return;
      var fr = new FileReader();
      fr.onload = function () { var r = G.importText(String(fr.result)); say(r.message); paintGb(); };
      fr.readAsText(f); gbImport.value = '';
    });
    paintGb();

    snapshot(true).then(paint);
    onDeeplink(function (payload) {
      if (!payload || !payload.openPanel) return;
      panel.hidden = false;
      if (payload.result && payload.result.ok) { paint(payload.result.data); say(payload.result.message || '链接带进来的状态已装上。'); }
    });
    var initial = handleDeepLink(root.location ? root.location.href : '');
    if (initial && initial.openPanel) { panel.hidden = false; if (initial.result && initial.result.ok) paint(initial.result.data); }
    return panel;
  }

  function init() {
    initChannel();
    if (root.document && root.document.readyState === 'loading') {
      root.document.addEventListener('DOMContentLoaded', mountPanel);
    } else { mountPanel(); }
    var initial = handleDeepLink(root.location ? root.location.href : '');
    if (initial) listeners.forEach(function (fn) { try { fn(initial, root.location.href); } catch (e) {} });
  }

  init();

  return {
    snapshot: snapshot,
    normalize: normalize,
    shareText: shareText,
    parseShareText: parseShareText,
    importText: importText,
    exportConfig: exportConfig,
    exportPet: exportPet,
    exportStory: exportStory,
    exportPersonality: exportPersonality,
    /* 灵魂对账：导入 .pqc 时检查 persona_version，防止同数据不同代码导致变味 */
    reconcilePersona: function (incoming, strict) {
      var M = root.PQPetMemory;
      if (!M) return { ok: true, status: 'unknown', message: '对账模块没加载，跳过版本检查。' };
      var ver = (incoming && incoming.persona_version)
        || (incoming && incoming.payload && incoming.payload.personality && incoming.payload.personality.persona_version)
        || (incoming && incoming.header && incoming.header.persona_version);
      return M.reconcile({ persona_version: ver }, M.PERSONA_VERSION, { strict: !!strict });
    },
    giftPet: giftPet,
    dispatchPet: dispatchPet,
    giftEgg: giftEgg,
    downloadCard: downloadCard,
    copyText: copyText,
    feedbackUrl: feedbackUrl,
    discussionNewUrl: discussionNewUrl,
    issueNewUrl: issueNewUrl,
    handleDeepLink: handleDeepLink,
    onDeeplink: onDeeplink,
    mountPanel: mountPanel,
    version: VERSION,
  };
});

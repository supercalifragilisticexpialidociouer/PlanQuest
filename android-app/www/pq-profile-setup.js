/* pq-profile-setup.js —— 首次启动「定锚点 → 填名片 → 新手说明」中的名片步骤
 *
 * 口径（用户定稿）：
 *   - 昵称选填（默认「战友」）、性别选填（男/女/保密，默认保密）、生日选填（算年龄/星座）、
 *     地区选填（省+市，按时区预填）；**社交 ID 在首启名片就要填**（预生成一个，可改/可换一个），
 *     它是军团 / 自习房 / 海报 / 加好友用的名字；底部「稍后设置」直接进主页。
 *   - 右侧 30% 预览区：getAciPreview(profile) 纯前端算头像/欢迎语/标签，不发请求。
 *   - 每改一项，阿刺给一句反应 getAciReaction(field, value, profile)，气泡 2.6s 自动消失、排队不重叠。
 *   - 分寸：毒舌但不人身攻击，用户看了会笑一下而不是想卸载；每个字段一句就够。
 *
 * 纯逻辑无 DOM（便于单测 / Rust 侧对照），html()/反应演出走 DOM。
 * 五端同源：web / planquest-web / renderer / android / tauri。 */
(function (root, factory) {
  var mod = factory();
  if (typeof module === 'object' && module.exports) module.exports = mod;
  else root.PQProfileSetup = mod;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  'use strict';

  var GENDERS = ['保密', '男', '女'];
  var DEFAULT_NICK = '战友';

  /* 社交 ID：与 pq-social-id.js 同口径（2~16 字，默认 PQ- 前缀 6 位）。
     这里自带一份，让首启名片在不依赖社交模块时也能预填/校验。 */
  var ID_SALT = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  function genSocialId() {
    var out = '';
    for (var i = 0; i < 6; i++) out += ID_SALT.charAt(Math.floor(Math.random() * ID_SALT.length));
    return 'PQ-' + out;
  }
  function normSocialId(v) {
    var s = String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 16);
    s = s.replace(/\s+/g, ' ');
    return s.length >= 2 ? s : '';
  }

  /* 中国大陆省份 + 主要城市；选填，纯前端常量，不联网。 */
  var REGIONS = {
    '北京': ['北京'], '上海': ['上海'], '天津': ['天津'], '重庆': ['重庆'],
    '广东': ['广州', '深圳', '珠海', '佛山', '东莞', '中山', '惠州', '汕头', '湛江'],
    '江苏': ['南京', '苏州', '无锡', '常州', '徐州', '南通', '扬州', '镇江'],
    '浙江': ['杭州', '宁波', '温州', '嘉兴', '湖州', '绍兴', '金华', '台州'],
    '山东': ['济南', '青岛', '烟台', '潍坊', '淄博', '临沂', '威海'],
    '四川': ['成都', '绵阳', '德阳', '宜宾', '泸州', '南充'],
    '湖北': ['武汉', '宜昌', '襄阳', '荆州', '黄冈'],
    '湖南': ['长沙', '株洲', '湘潭', '衡阳', '岳阳'],
    '河南': ['郑州', '洛阳', '开封', '南阳', '新乡', '许昌'],
    '河北': ['石家庄', '唐山', '保定', '廊坊', '邯郸', '秦皇岛'],
    '福建': ['福州', '厦门', '泉州', '漳州', '莆田', '宁德'],
    '安徽': ['合肥', '芜湖', '蚌埠', '安庆', '马鞍山'],
    '陕西': ['西安', '宝鸡', '咸阳', '渭南', '汉中'],
    '辽宁': ['沈阳', '大连', '鞍山', '抚顺', '锦州'],
    '吉林': ['长春', '吉林', '延边'], '黑龙江': ['哈尔滨', '齐齐哈尔', '大庆', '牡丹江'],
    '江西': ['南昌', '赣州', '九江', '上饶', '宜春'],
    '广西': ['南宁', '桂林', '柳州', '北海', '玉林'],
    '云南': ['昆明', '大理', '丽江', '曲靖', '玉溪'],
    '贵州': ['贵阳', '遵义', '六盘水', '安顺'],
    '山西': ['太原', '大同', '临汾', '运城', '长治'],
    '甘肃': ['兰州', '天水', '酒泉', '张掖'],
    '海南': ['海口', '三亚', '儋州'], '内蒙古': ['呼和浩特', '包头', '赤峰', '鄂尔多斯'],
    '新疆': ['乌鲁木齐', '克拉玛依', '喀什', '伊犁'], '西藏': ['拉萨', '日喀则', '林芝'],
    '宁夏': ['银川', '吴忠', '石嘴山'], '青海': ['西宁', '海东', '格尔木'],
    '香港': ['香港'], '澳门': ['澳门'], '台湾': ['台北', '高雄', '台中', '台南'],
    '海外': ['其他'],
  };

  var TIER1 = ['北京', '上海', '广州', '深圳'];
  var NEW_TIER1 = ['成都', '杭州', '武汉', '南京', '重庆', '西安', '苏州', '长沙', '郑州',
    '天津', '东莞', '佛山', '宁波', '青岛', '沈阳', '大连', '厦门', '福州', '济南', '合肥', '昆明', '无锡'];

  function pad(n) { return n < 10 ? '0' + n : String(n); }

  /* 按 Intl 时区预填：Asia/Shanghai → 中国 / 北京；否则「海外 / 其他」。只猜不强制。 */
  function guessRegion() {
    var tz = '';
    try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) {}
    var map = {
      'Asia/Shanghai': ['北京', '北京'], 'Asia/Chongqing': ['重庆', '重庆'],
      'Asia/Harbin': ['黑龙江', '哈尔滨'], 'Asia/Urumqi': ['新疆', '乌鲁木齐'],
      'Asia/Hong_Kong': ['香港', '香港'], 'Asia/Macau': ['澳门', '澳门'],
      'Asia/Taipei': ['台湾', '台北'], 'Asia/Tokyo': ['海外', '其他'],
      'Asia/Singapore': ['海外', '其他'],
    };
    if (map[tz]) return { province: map[tz][0], city: map[tz][1] };
    if (/^Asia\//.test(tz)) return { province: '海外', city: '其他' };
    return { province: '', city: '' };
  }

  /* 作息基准：从时区偏移推算「低能量起点」，默认 23:00 */
  function lowEnergyFrom() {
    var off = -new Date().getTimezoneOffset() / 60; // UTC+8 → 8
    if (!isFinite(off)) off = 8;
    return (23 + Math.round(off) - 8 + 24) % 24 + ':00';
  }

  /* 星座：按公历月日；生日为空返回空串。 */
  function zodiac(birthday) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(birthday || '').trim());
    if (!m) return '';
    var mm = Number(m[2]), dd = Number(m[3]);
    if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return '';
    var cuts = [20, 19, 21, 20, 21, 22, 23, 23, 23, 24, 22, 22];
    var names = ['摩羯座', '水瓶座', '双鱼座', '白羊座', '金牛座', '双子座',
      '巨蟹座', '狮子座', '处女座', '天秤座', '天蝎座', '射手座'];
    var idx = mm - 1;
    if (dd < cuts[idx]) idx = (idx + 11) % 12;
    return names[idx];
  }

  function age(birthday, nowTs) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(birthday || '').trim());
    if (!m) return 0;
    var d = new Date(nowTs == null ? Date.now() : nowTs);
    var y = Number(m[1]), mm = Number(m[2]), dd = Number(m[3]);
    var a = d.getFullYear() - y;
    if (d.getMonth() + 1 < mm || (d.getMonth() + 1 === mm && d.getDate() < dd)) a--;
    return a >= 0 && a < 130 ? a : 0;
  }

  /* 年龄段：minor(<18) / student(18-22) / worker(23-30) / senior(>30) */
  function ageBand(birthday) {
    var a = age(birthday);
    if (!a) return '';
    if (a < 18) return 'minor';
    if (a <= 22) return 'student';
    if (a <= 30) return 'worker';
    return 'senior';
  }

  function regionTier(province, city) {
    if (city === '其他' || province === '海外') return 'overseas';
    if (TIER1.indexOf(city) >= 0 || TIER1.indexOf(province) >= 0) return 'tier1';
    if (NEW_TIER1.indexOf(city) >= 0 || NEW_TIER1.indexOf(province) >= 0) return 'newTier1';
    return 'other';
  }

  /* 性别 → 语气（写死规则，不发请求） */
  function toneOf(gender) {
    if (gender === '男') return '硬核直球';
    if (gender === '女') return '犀利吐槽';
    return '冷淡幽默'; // 保密 = 阿刺本体
  }

  function identityOf(profile) {
    var band = ageBand(profile && profile.birthday);
    if (band === 'student') return '早八学生';
    if (band === 'worker') return '熬夜社畜';
    if (band === 'minor') return '在校小朋友';
    if (band === 'senior') return '社会前辈';
    if ((profile && profile.gender) === '保密' || !profile || !profile.gender) return '神秘战友';
    return '普通战友';
  }

  function fortressOf(profile) {
    var band = ageBand(profile && profile.birthday);
    if (band === 'worker') return '工作日严管';
    if (band === 'student') return '周末从宽';
    if (band === 'minor') return '轻度提醒';
    return '标准模式';
  }

  /* 头像基础 SVG：线条仙人掌 + 性别细节 + 星座角标，全部线条，无 emoji。 */
  function avatarSvg(profile) {
    var g = (profile && profile.gender) || '保密';
    var z = zodiac(profile && profile.birthday);
    var body = '#9b8cf5', dark = '#6f61c9';
    if (g === '男') { body = '#7c9cf5'; dark = '#4f6fc9'; }
    if (g === '女') { body = '#f59ab4'; dark = '#c96a86'; }
    var shoulders = g === '男' ? '<path d="M28 78q20-10 40 0"/>' :
      g === '女' ? '<path d="M32 78q16-6 32 0"/>' : '<path d="M30 78q18-8 36 0"/>';
    var eyes = g === '保密'
      ? '<path d="M40 46h6M54 46h6"/>'
      : '<path d="M40 46l6 2M60 46l-6 2"/>';
    var mark = z ? '<circle cx="74" cy="26" r="11" fill="#fff" fill-opacity=".06" stroke="' + dark + '"/>' +
      '<path d="M74 20v12M68 26h12M69.8 21.8l8.4 8.4M78.2 21.8l-8.4 8.4" stroke="' + dark + '" stroke-width="1"/>' : '';
    return '<svg viewBox="0 0 100 100" width="100%" height="100%" aria-hidden="true">' +
      '<rect x="0" y="0" width="100" height="100" rx="16" fill="' + dark + '" fill-opacity=".10"/>' +
      '<g stroke="' + dark + '" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round">' +
      '<rect x="40" y="30" width="20" height="48" rx="8" fill="' + body + '" fill-opacity=".28"/>' +
      '<path d="M40 52h-6a5 5 0 0 1-5-5v-6a5 5 0 0 1 5-5h6"/>' +
      '<path d="M60 56h6a5 5 0 0 0 5-5v-6a5 5 0 0 0-5-5h-6"/>' +
      shoulders + eyes + '<path d="M46 62q4 3 8 0"/>' +
      '</g>' + mark + '</svg>';
  }

  /* getAciPreview(profile) —— 纯函数：用户填一项，卡片变一点。 */
  function getAciPreview(profile) {
    var p = normalize(profile);
    var z = zodiac(p.birthday);
    var city = p.city || p.province || '';
    var nick = p.nickname;
    var welcome;
    if (nick && z && city) welcome = '我是阿刺，盯上' + nick + '了。看在你是个' + z + city + '人的份上，今天先不骂你。';
    else if (nick && z) welcome = '我是阿刺，盯上' + nick + '了。' + z + '的，我先把话放这：别让我抓到。';
    else if (nick && city) welcome = '我是阿刺，盯上' + nick + '了。' + city + '人，行，先观察你三天。';
    else if (nick) welcome = '我是阿刺，盯上' + nick + '了。资料没填全？没关系，我记性好，慢慢补。';
    else welcome = '我是阿刺。你还没告诉我你是谁——那我先叫你「喂」了。';
    return {
      avatarSvg: avatarSvg(p),
      welcome: welcome,
      tone: toneOf(p.gender),
      identity: identityOf(p),
      fortress: fortressOf(p),
      zodiac: z,
      lowEnergyFrom: lowEnergyFrom(),
      tags: (p.socialId ? ['ID ' + p.socialId] : []).concat([
        '推测身份：' + identityOf(p),
        '语气：' + toneOf(p.gender) + (p.gender === '保密' ? '（阿刺本体）' : ''),
        '堡垒默认：' + fortressOf(p),
        '作息基准：' + lowEnergyFrom() + ' 后低能量',
      ]),
    };
  }

  var ZODIAC_JAB = {
    '白羊座': '冲得快是优点，三分钟热度就别赖我骂你。',
    '金牛座': '稳是稳，可别把「稳」当拖延的挡箭牌。',
    '双子座': '想法多？行，先挑一件做完再聊第二件。',
    '巨蟹座': '念旧可以，别拿情怀给拖延充值。',
    '狮子座': '要面子就干活，做完了面子我给你撑。',
    '处女座': '完美主义？那你任务完成率最好也对得起这个星座。',
    '天秤座': '别纠结了，选一个，选错我帮你记着。',
    '天蝎座': '记仇的话留着对我，任务该做还得做。',
    '射手座': '自由奔放？在我这儿没门，该锁还是锁。',
    '摩羯座': '你能扛，所以我对你的标准也高，别喊冤。',
    '水瓶座': '脑洞大是吧？行，我给你留点创意时间。',
    '双鱼座': '感性我认，但截止日期不看心情。',
  };

  var HAS_EMOJI = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/u;

  function handleNickname(v) {
    var s = String(v == null ? '' : v);
    var clean = s.replace(HAS_EMOJI, '').trim();
    if (!clean) return { text: '那我就叫你「喂」了。', duration: 2600 };
    var emo = (String(s).match(HAS_EMOJI) || [])[0];
    if (emo) return { text: '加个' + emo + '也不会让你更自律。', duration: 2600 };
    var len = Array.from(clean).length;
    if (len < 2) return { text: '就这？起码两个字吧。', duration: 2600 };
    if (len > 4) return { text: '名字挺长，希望你的自律也一样长。', duration: 2600 };
    return { text: '行，记住了。' + clean + '。', duration: 2600 };
  }

  function handleGender(v) {
    if (v === '男') return { text: '行，糙汉子模式启动。别让我失望。', duration: 2600 };
    if (v === '女') return { text: '姐妹，咱可不兴摆烂。', duration: 2600 };
    return { text: '神秘是吧？行，那我叫你「神秘战友」。', duration: 2600 };
  }

  function handleBirthday(v, prev) {
    var b = String(v || '');
    if (!b) return { text: '不告诉我生日？那我就当你永远18。', duration: 2600 };
    var z = zodiac(b);
    if (z && ZODIAC_JAB[z]) return { text: ZODIAC_JAB[z], duration: 2800 };
    var band = ageBand(b);
    if (band === 'minor') return { text: '未成年？那我下手轻点……才怪。', duration: 2600 };
    if (band === 'student') return { text: '大学生啊，早八能起来吗？', duration: 2600 };
    if (band === 'worker') return { text: '社畜辛苦了，下班别摸鱼。', duration: 2600 };
    if (band === 'senior') return { text: '前辈，自律这块您应该比我懂。', duration: 2600 };
    return { text: '生日记下了。', duration: 2600 };
  }

  function handleRegion(province, city) {
    var pv = String(province || ''), cv = String(city || '');
    if (!pv && !cv) return { text: '流浪地球是吧？也行，我按UTC+8管你。', duration: 2600 };
    var tier = regionTier(pv, cv);
    if (tier === 'tier1') return { text: '卷都人民，你加油。', duration: 2600 };
    if (tier === 'newTier1') return { text: '生活安逸但不准躺平。', duration: 2600 };
    if (tier === 'overseas') return { text: 'Oh great, another global warrior.', duration: 2600 };
    return { text: '好地方，别给它丢脸。', duration: 2600 };
  }

  function handleSocialId(v) {
    var s = normSocialId(v);
    if (!s) return { text: '这 ID 太短，别人搜不到你。', duration: 2600 };
    var plain = s.replace(/^PQ-/, '');
    if (/^PQ-/.test(s) && plain.length === 6) return { text: '行，「' + s + '」记下了，加好友就报这个。', duration: 2800 };
    return { text: '「' + s + '」挺好记，军团 / 海报里就这么写你。', duration: 2800 };
  }

  /* getAciReaction(changedField, newValue, profile) —— 每字段一句，纯逻辑。
   * changedField: nickname | gender | birthday | region | socialId
   * region 时 newValue 传 { province, city }。 */
  function getAciReaction(changedField, newValue, profile) {
    switch (changedField) {
      case 'nickname': return handleNickname(newValue);
      case 'gender': return handleGender(newValue);
      case 'birthday': return handleBirthday(newValue, profile && profile.birthday);
      case 'region': return handleRegion(newValue && newValue.province, newValue && newValue.city);
      case 'socialId': return handleSocialId(newValue);
      default: return { text: '嗯。', duration: 2200 };
    }
  }

  /* 清洗表单值 */
  function normalize(v) {
    v = v || {};
    var nick = String(v.nickname == null ? '' : v.nickname).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 12) || DEFAULT_NICK;
    var gender = GENDERS.indexOf(v.gender) >= 0 ? v.gender : '保密';
    var birthday = /^\d{4}-\d{2}-\d{2}$/.test(String(v.birthday || '').trim()) ? String(v.birthday).trim() : '';
    var province = Object.prototype.hasOwnProperty.call(REGIONS, v.province) ? v.province : '';
    var city = province && REGIONS[province].indexOf(v.city) >= 0 ? v.city : '';
    var socialId = normSocialId(v.socialId);
    return { nickname: nick, gender: gender, birthday: birthday, province: province, city: city, socialId: socialId };
  }

  /* 表单 → profile.patch（字段落 profile，和现有 profileUpdate 白名单一致）
   * socialId 在首启就要落库；空值不写（由调用方决定是否补生成）。 */
  function toProfilePatch(v) {
    var p = normalize(v);
    var patch = { name: p.nickname, gender: p.gender, birthday: p.birthday, province: p.province, city: p.city };
    if (p.socialId) patch.socialId = p.socialId;
    return patch;
  }

  /* ---------------- DOM 层 ---------------- */
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* 名片步骤：左表单 + 右 30% 实时预览（气泡 + 阿刺预览卡） */
  function html(profile) {
    var p = profile || {};
    var g = guessRegion();
    var nick = String(p.name || '').trim();
    if (nick === '我' || nick === '🙂') nick = '';
    var gender = GENDERS.indexOf(p.gender) >= 0 ? p.gender : '保密';
    var birthday = /^\d{4}-\d{2}-\d{2}$/.test(String(p.birthday || '')) ? p.birthday : '';
    var province = p.province || g.province || '';
    var city = p.city || g.city || '';
    var socialId = normSocialId(p.socialId) || genSocialId();
    var provOpts = ['<option value="">省份 / 地区（选填）</option>'].concat(
      Object.keys(REGIONS).map(function (k) {
        return '<option value="' + esc(k) + '"' + (k === province ? ' selected' : '') + '>' + esc(k) + '</option>';
      })
    ).join('');
    var cityOpts = ['<option value="">城市（选填）</option>'].concat(
      (REGIONS[province] || []).map(function (c) {
        return '<option value="' + esc(c) + '"' + (c === city ? ' selected' : '') + '>' + esc(c) + '</option>';
      })
    ).join('');
    var preview = getAciPreview({ nickname: nick, gender: gender, birthday: birthday, province: province, city: city, socialId: socialId });
    return '' +
      '<div class="modal-mask pq-setup-mask" data-close="1">' +
      '<div class="modal pq-setup-card" role="dialog" aria-modal="true" aria-label="设置身份名片">' +
      '<div class="pq-setup-form">' +
      '<h3>第二步 · 填张名片</h3>' +
      '<p class="sd" style="margin:6px 0 14px">除了 ID，其余都选填；ID 用来加好友、军团、自习房和海报。不想填直接点「稍后设置」。阿刺在右边看着你填。</p>' +
      '<div class="pq-setup-row"><label>ID</label>' +
      '<input class="input" id="pq-setup-sid" maxlength="16" value="' + esc(socialId) + '" placeholder="2~16 字，如 PQ-XXXXXX" />' +
      '<button type="button" class="btn ghost pq-setup-sid-reroll" title="换一个随机 ID">换一个</button>' +
      '<span class="sd">这串就是你的社交名片，之后在好友区也能改。</span></div>' +
      '<div class="pq-setup-row"><label>昵称</label>' +
      '<input class="input" id="pq-setup-nick" maxlength="12" value="' + esc(nick) + '" placeholder="战友" /></div>' +
      '<div class="pq-setup-row"><label>性别</label>' +
      '<div class="pq-setup-genders">' + GENDERS.map(function (x) {
        return '<button type="button" class="pq-setup-gender' + (x === gender ? ' sel' : '') + '" data-g="' + esc(x) + '">' + esc(x) + '</button>';
      }).join('') + '</div></div>' +
      '<div class="pq-setup-row"><label>生日</label>' +
      '<input class="input" id="pq-setup-birth" type="date" maxlength="10" value="' + esc(birthday) + '" />' +
      '<span class="sd" id="pq-setup-zodiac">' + (birthday ? esc(zodiac(birthday)) : '用来算年龄和星座，纯本地') + '</span></div>' +
      '<div class="pq-setup-row"><label>地区</label>' +
      '<select class="input" id="pq-setup-prov">' + provOpts + '</select>' +
      '<select class="input" id="pq-setup-city">' + cityOpts + '</select></div>' +
      '<div class="btn-row" style="margin-top:16px;justify-content:flex-end">' +
      '<button type="button" class="btn ghost" id="pq-setup-later">稍后设置</button>' +
      '<button type="button" class="btn primary" id="pq-setup-save">保存并进入</button>' +
      '</div>' +
      '<p class="pq-setup-privacy">仅存本地，不上传，阿刺不卖数据</p>' +
      '</div>' +
      '<aside class="pq-setup-preview">' +
      '<div class="pq-ac-bubble" id="pq-ac-bubble">填完点保存，阿刺有话跟你说。</div>' +
      '<div class="pq-ac-card" id="pq-ac-preview">' +
      '<div class="pq-ac-avatar" id="pq-ac-avatar">' + preview.avatarSvg + '</div>' +
      '<div class="pq-ac-welcome" id="pq-ac-welcome">' + esc(preview.welcome) + '</div>' +
      '<div class="pq-ac-tags" id="pq-ac-tags">' + preview.tags.map(function (t) {
        return '<span class="pq-ac-tag">' + esc(t) + '</span>';
      }).join('') + '</div>' +
      '</div>' +
      '<div class="pq-ac-foot">实时预览 · 不发请求 · 纯前端计算</div>' +
      '</aside>' +
      '</div></div>';
  }

  function applyToState(state, patch) {
    if (!state || !state.profile) return;
    var keys = ['name', 'gender', 'birthday', 'province', 'city', 'socialId'];
    keys.forEach(function (k) { if (k in patch) state.profile[k] = patch[k]; });
  }

  return {
    GENDERS: GENDERS, DEFAULT_NICK: DEFAULT_NICK, REGIONS: REGIONS,
    genSocialId: genSocialId, normSocialId: normSocialId,
    guessRegion: guessRegion, zodiac: zodiac, age: age, ageBand: ageBand,
    regionTier: regionTier, toneOf: toneOf, identityOf: identityOf, fortressOf: fortressOf,
    lowEnergyFrom: lowEnergyFrom, avatarSvg: avatarSvg,
    getAciPreview: getAciPreview, getAciReaction: getAciReaction,
    normalize: normalize, toProfilePatch: toProfilePatch,
    html: html, applyToState: applyToState,
  };
});

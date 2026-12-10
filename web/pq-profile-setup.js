/* pq-profile-setup.js —— 首次启动的身份资料设置卡（昵称 / 性别 / 生日 / 地区）
 *
 * 口径（用户定稿）：
 *   - 昵称：选填，默认「战友」；
 *   - 性别：选填，选项 男 / 女 / 保密，不强制二分，默认「保密」；
 *   - 生日：选填，日期选择器，用于算年龄与星座；
 *   - 地区：选填，省份 + 城市两级下拉，按系统语言 / 时区预填；
 *   - 底部「稍后设置」：直接进主页，之后可在设置页补填；
 *   - 隐私声明：仅存本地，不上传，阿刺不卖数据。
 *
 * 纯数据逻辑（normalize / 星座 / 时区预填）无 DOM，便于单测；render / open 走 DOM。
 * 五端同源：web / planquest-web / renderer / android / tauri。 */
(function (root, factory) {
  var mod = factory();
  if (typeof module === 'object' && module.exports) module.exports = mod;
  else root.PQProfileSetup = mod;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  'use strict';

  var GENDERS = ['保密', '男', '女'];
  var DEFAULT_NICK = '战友';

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

  function pad(n) { return n < 10 ? '0' + n : String(n); }

  /* 按 Intl 时区预填：Asia/Shanghai → 中国 / 北京；否则填「海外 / 其他」。
     只做「猜」，用户随时可改，绝不强制。 */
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

  /* 清洗表单值：昵称空→「战友」；性别非法→「保密」；生日非法→空；地区非法→空。 */
  function normalize(v) {
    v = v || {};
    var nick = String(v.nickname == null ? '' : v.nickname).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 12) || DEFAULT_NICK;
    var gender = GENDERS.indexOf(v.gender) >= 0 ? v.gender : '保密';
    var birthday = /^\d{4}-\d{2}-\d{2}$/.test(String(v.birthday || '').trim()) ? String(v.birthday).trim() : '';
    var province = Object.prototype.hasOwnProperty.call(REGIONS, v.province) ? v.province : '';
    var city = province && REGIONS[province].indexOf(v.city) >= 0 ? v.city : '';
    return { nickname: nick, gender: gender, birthday: birthday, province: province, city: city };
  }

  /* 表单 → profile.patch（字段落 profile，和现有 profileUpdate 白名单一致） */
  function toProfilePatch(v) {
    var p = normalize(v);
    return {
      name: p.nickname,
      gender: p.gender,
      birthday: p.birthday,
      province: p.province,
      city: p.city,
    };
  }

  /* ---------------- DOM 层 ---------------- */
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function html(profile) {
    var p = profile || {};
    var g = guessRegion();
    var nick = String(p.name || '').trim();
    if (nick === '我' || nick === '🙂') nick = '';
    var gender = GENDERS.indexOf(p.gender) >= 0 ? p.gender : '保密';
    var birthday = /^\d{4}-\d{2}-\d{2}$/.test(String(p.birthday || '')) ? p.birthday : '';
    var province = p.province || g.province || '';
    var city = p.city || g.city || '';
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
    return '' +
      '<div class="modal-mask pq-setup-mask" data-close="1">' +
      '<div class="modal pq-setup-card" role="dialog" aria-modal="true" aria-label="设置身份资料">' +
      '<h3>先把身份填一下</h3>' +
      '<p class="sd" style="margin:6px 0 14px">都选填，不想填直接点下面的「稍后设置」。</p>' +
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
      '</div></div>';
  }

  /* profileUpdate 回来后回写内存中的 profile（各端 state 形状一致） */
  function applyToState(state, patch) {
    if (!state || !state.profile) return;
    var keys = ['name', 'gender', 'birthday', 'province', 'city'];
    keys.forEach(function (k) { if (k in patch) state.profile[k] = patch[k]; });
  }

  return {
    GENDERS: GENDERS, DEFAULT_NICK: DEFAULT_NICK, REGIONS: REGIONS,
    guessRegion: guessRegion, zodiac: zodiac, age: age,
    normalize: normalize, toProfilePatch: toProfilePatch,
    html: html, applyToState: applyToState,
  };
});

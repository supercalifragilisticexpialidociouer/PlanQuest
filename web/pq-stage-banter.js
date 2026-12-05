/* pq-stage-banter.js —— 阶段任务面板的阿刺场景台词（桌面 / Web / 安卓同源）
 *
 * 全部台词来自产品规格，按五模块 + 全局 + 特殊组合场景组织。
 * say(scene, payload, state) 返回 { kind, title, body, mood } 供 PQAlly.card 展示。
 * 纯查表 + 条件分支，不碰磁盘、不发网络。
 */
(function (root, factory) {
  var mod = factory();
  if (typeof module === 'object' && module.exports) module.exports = mod;
  if (root) root.PQStageBanter = mod;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  'use strict';

  /* 台词池：key = 场景；值为字符串数组，随机取一条（同一场景多备选，避免腻） */
  var LINES = {
    /* 模块一：阶段任务面板 */
    enter: ['哟，来看你的任务了？让我看看今天有几个烂尾的。'],
    beforeDelete: ['确定要删？10里程买你一次反悔机会，划算。'],
    deleted: ['任务已蒸发，里程已扣除。下一个想删谁？'],
    completed: ['完成了？恭喜你，离人生巅峰又近了0.0001%。'],
    milesInsufficient: ['里程不够？没事，允许你赊账。利息？没有，但你的灰名单会变成黑名单哦。'],
    dragged: ['拖来拖去的，你以为任务是你养的宠物吗？行吧，免费让你遛。'],

    /* 模块二：日历热度图 + Tooltip */
    hoverEmpty: ['这天啥也没有，和你的人生一样空虚。建议填点东西。'],
    hoverTasks: ['嚯，这天干了[X]个任务，花了[Y]里程。花钱买罪受，真有你的。'],
    hoverDebt: ['这天你欠债了。感觉如何？是不是很刺激？'],
    today: ['今天？你还知道今天是今天啊。我以为你活在昨天呢。'],
    next: ['翻篇了？上个月的烂摊子收拾干净了吗就敢翻页。'],
    prev: ['往回看？过去有什么好看的，你又回不去。'],

    /* 模块三：单日/多日弹窗 */
    openSingle: ['来看看这一天你都干了些什么好事。'],
    openMulti: ['一次性看这么多天？你是准备清算历史吗？'],
    beforeClear: ['你确定？这些任务可是你亲手建的，现在要亲手杀了它们？'],
    cleared: ['干干净净，像你的银行卡余额一样。'],
    clearNoMoney: ['没钱还想清空？行，让你赊账。记着，负数也是债，得还的。'],
    addTask: ['又来一个新任务？上一个完成了吗就开新坑。'],
    addWhitelist: ['哟，加了白名单软件？10里程拿来，这是规矩。'],

    /* 模块四：编辑任务 */
    enterEdit: ['改吧改吧，反正改完也不一定做完。'],
    passwordRight: ['密码对了，算你是个正经人。'],
    passwordWrong: ['密码不对，你是不是想偷改计划摸鱼？老实交代。'],
    editNoNew: ['没加新软件？那这次放过你，免费。'],
    editNewWl: ['加了新软件？10里程，谢谢惠顾。'],
    created: ['又新建一个？你的待办列表已经比你的未来规划还长了。'],
    createdWl: ['带软件名的新任务？10里程，交钱再发车。'],
    cancelEdit: ['改了又不保存？优柔寡断的人设立住了。'],

    /* 模块五：跳转导航 */
    gotoPrev: ['往回看？过去有什么好看的，你又回不去。'],
    gotoNext: ['往前看？未来那么多任务等着你呢，急什么。'],
    gotoToday: ['回到今天？逃避过去和未来是吧，可以，很符合你。'],
    invalidDate: ['这日子不存在，就像你按时完成任务的概率一样。'],
    futureDate: ['这么远的日子你也敢规划？到时候还记得这事算我输。'],
    viewMode: ['换个角度看任务，任务也不会变少。自欺欺人第一名。'],

    /* 全局触发 */
    milesNegative: ['恭喜你，成功负债！灰名单升黑名单，强制模式永久关闭。开心吗？这就是自由的代价。'],
    milesRecovered: ['哟，还清债务了？不错嘛，从黑名单降回灰名单了。下次注意点，不是每次都这么好运气。'],
    idle: ['还在吗？还是说你已经放弃治疗了？你的任务们都在等你呢。'],
    milesEarned: ['[X]里程到账。拿着吧，这是你用汗水换来的血汗钱。'],
    firstWl: ['白名单？呵，不就是把你常用的摸鱼软件列出来吗？装什么正经。'],
    changeWl: ['改白名单？加软件就是想摸鱼，删软件就是装努力。我都懂。'],

    /* 特殊组合 */
    deleteToDebt: ['删任务把自己删成负翁了？经典操作。恭喜解锁成就：花钱买清净。'],
    passwordThrice: ['密码错三次了。你是不是自己设的密码自己忘了？建议贴脑门上。'],
    clearMany: ['一口气清空[X]个任务，花费[Y]里程。你这哪是清任务，你这是烧钱玩。'],
    manyWlTasks: ['第[X]个带白名单词条的任务了。你是来做任务的还是来给系统充值的？'],
  };

  /* 场景别名：UI 里用的短名 → 台词池 key */
  var ALIAS = {
    enterPanel: 'enter', beforeDelete: 'beforeDelete', deleteToDebt: 'deleteToDebt',
    passwordWrong: 'passwordWrong', passwordRight: 'passwordRight',
    viewMode: 'viewMode', invalidDate: 'invalidDate', futureDate: 'futureDate',
    editSaved: 'editNoNew', milesChanged: 'milesEarned',
  };

  function pick(key) {
    var arr = LINES[key] || LINES.enter;
    return arr[Math.floor(Math.random() * arr.length)];
  }

  function fill(text, payload) {
    var p = payload || {};
    return String(text)
      .replace(/\[X\]/g, function () { return String(p.count != null ? p.count : (p.earned != null ? p.earned : '?')); })
      .replace(/\[Y\]/g, function () { return String(p.deducted != null ? p.deducted : (p.spent != null ? p.spent : '?')); });
  }

  function moodOf(key, state) {
    if (key === 'milesNegative' || key === 'deleteToDebt' || key === 'clearNoMoney') return 'fired';
    if (key === 'milesRecovered' || key === 'completed' || key === 'milesEarned') return 'happy';
    if (key === 'passwordWrong' || key === 'passwordThrice' || key === 'invalidDate') return 'worried';
    return 'calm';
  }

  /* 主入口：scene 为场景 key（含别名），payload 提供 [X]/[Y] 变量，state 只读 */
  function say(scene, payload, state) {
    var p = payload || {};
    var s = state || {};
    var key = ALIAS[scene] || scene;

    /* 组合场景优先：删任务且扣成负数 → 用专门台词而不是普通删除后台词 */
    if (scene === 'deleted' && p.points != null && p.points < 0) key = 'deleteToDebt';
    /* 编辑新增强调：payload.added 有值时用「加了新软件」而非通用「没加新软件」 */
    if (scene === 'editSaved' && p.added && p.added.length) key = 'editNewWl';
    if (scene === 'created' && p.hits && p.hits.length) key = 'createdWl';
    if (scene === 'addTask' && p.hits && p.hits.length) key = 'addWhitelist';
    /* 里程不足：清空/删除时若 payload.insufficient 或 points<0，走赊账台词 */
    if (key !== 'deleteToDebt' && key !== 'clearMany'
        && (scene === 'cleared' || scene === 'deleted') && (p.insufficient || (p.points != null && p.points < 0))) {
      key = scene === 'cleared' ? 'clearNoMoney' : 'milesInsufficient';
    }
    /* 批量清空大额：任务数 ≥ 5 用烧钱台词 */
    if (scene === 'cleared' && p.count != null && p.count >= 5) key = 'clearMany';

    if (!LINES[key]) return null;
    var body = fill(pick(key), p);
    return {
      kind: (key === 'milesNegative' || key === 'passwordWrong' || key === 'deleteToDebt') ? 'warn' : 'chat',
      title: '阿刺',
      body: body,
      mood: moodOf(key, s),
      scene: key,
    };
  }

  return { say: say, LINES: LINES, ALIAS: ALIAS };
});

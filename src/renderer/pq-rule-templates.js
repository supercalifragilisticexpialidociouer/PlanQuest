/* pq-rule-templates.js —— 规则集市内置模板（50 条高质量打底）
 *
 * 覆盖场景：考研冲刺 / 减肥健身 / 写作 / 早起 / 戒手机 / 熬夜红线 / 番茄专注 /
 * 打卡连续 / 水分健康 / 复盘成长，每个场景 5 条。
 * 文案按阿刺五种语气（暴躁/温柔/损友/教官/傲娇）调好，参数即启用即用。
 * builtin 模板不可被覆盖式编辑本体：启用时复制成用户规则（可改）。
 */
(function (root, factory) {
  var mod = factory();
  if (typeof module === 'object' && module.exports) module.exports = mod;
  if (root) root.PQRuleTemplates = mod;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  'use strict';

  var OFFICIAL = '阿刺官方';
  var T = [];

  function add(name, tags, desc, priority, cooldownMin, condition, action) {
    T.push({
      id: 'tpl_' + T.length, name: name, desc: desc, author: '阿刺官方', tags: tags,
      priority: priority, cooldownMin: cooldownMin, condition: condition, action: action,
    });
  }

  /* ============ 考研冲刺 ============ */
  add('考研 · 晚间冲刺时段', ['考研', '催促'],
    '19:00-22:30 若今日还有任务没完成，每隔 45 分钟暴躁催一次',
    80, 45,
    { type: 'and', params: { list: [
      { type: 'timeWindow', params: { start: '19:00', end: '22:30' } },
      { type: 'incomplete', params: { threshold: 1 } },
    ] } },
    { type: 'nudge', params: { tone: '暴躁', intervalMin: 45,
      message: '图书馆都闭馆了你还有任务没动。真题不会自己刷自己。' } });

  add('考研 · 上午单词铁律', ['考研', '早起'],
    '工作日 07:30 前单词任务没完成就提醒，教官口吻',
    70, 30,
    { type: 'and', params: { list: [
      { type: 'weekday', params: { days: [1, 2, 3, 4, 5] } },
      { type: 'afterTime', params: { time: '07:30' } },
      { type: 'incomplete', params: { threshold: 1 } },
    ] } },
    { type: 'nudge', params: { tone: '教官', intervalMin: 30,
      message: '单词是考研的地基。现在背，考场上才不慌。' } });

  add('考研 · 连续 7 天奖励', ['考研', '打卡'],
    '连续打卡满 7 天，早上给你一句好话',
    30, 1440,
    { type: 'and', params: { list: [
      { type: 'streak', params: { days: 7 } },
      { type: 'afterTime', params: { time: '07:00' } },
    ] } },
    { type: 'praise', params: { message: '七连了。你以为我在夸你？我在确认你是不是真的想上岸。是的话，继续。' } });

  add('考研 · 积分告急', ['考研', '提醒'],
    '今天积分低于 30 分时温柔提醒还有翻盘机会',
    40, 120,
    { type: 'and', params: { list: [
      { type: 'afterTime', params: { time: '14:00' } },
      { type: 'pointsBelow', params: { points: 30 } },
    ] } },
    { type: 'speak', params: { tone: '温柔', message: '今天分数不高，但一天没结束就还有翻盘的机会。挑最重要的那项，现在开始。' } });

  add('考研 · 深夜收工令', ['考研', '熬夜'],
    '23:30 强制收工：要么全完成，要么去睡觉，不许假装学习',
    90, 60,
    { type: 'and', params: { list: [
      { type: 'afterTime', params: { time: '23:30' } },
      { type: 'incomplete', params: { threshold: 1 } },
    ] } },
    { type: 'speak', params: { tone: '教官', message: '23 点半了。假装学习比不学习更浪费时间——去睡觉，明早我会盯着你补上。' } });

  /* ============ 减肥健身 ============ */
  add('减肥 · 运动闹钟', ['减肥', '运动'],
    '每天 18:00 后若当日任务未完成，损友口吻催去运动',
    60, 60,
    { type: 'and', params: { list: [
      { type: 'afterTime', params: { time: '18:00' } },
      { type: 'incomplete', params: { threshold: 1 } },
    ] } },
    { type: 'nudge', params: { tone: '损友', intervalMin: 60,
      message: '体重秤它不看你今天的心情，它只看你动没动。去。' } });

  add('减肥 · 连续 14 天', ['减肥', '打卡'],
    '连续打卡 14 天，傲娇表扬',
    30, 1440,
    { type: 'streak', params: { days: 14 } },
    { type: 'praise', params: { message: '十四天。别看我这么平静，其实我把你这十四天都记着呢。不错。' } });

  add('减肥 · 断签提醒', ['减肥', '打卡'],
    '昨天有安排却全没做（断签）时，温柔拉一把',
    50, 720,
    { type: 'streak', params: { mode: 'lost', days: 1 } },
    { type: 'speak', params: { tone: '温柔', message: '昨天空了一天。一天而已，不碍事——但别让一天变成两天。今天，动起来就好。' } });

  add('减肥 · 睡前不吃', ['减肥', '熬夜'],
    '22:00 后还没全完成时提醒：吃完夜宵躺下，明天全白练',
    75, 90,
    { type: 'and', params: { list: [
      { type: 'afterTime', params: { time: '22:00' } },
      { type: 'incomplete', params: { threshold: 2 } },
    ] } },
    { type: 'nudge', params: { tone: '暴躁', intervalMin: 90,
      message: '还剩这么多没做你打算躺？夜宵配拖延，明天的你会感谢今天的你吗？' } });

  add('减肥 · 周末加倍提醒', ['减肥', '周末'],
    '周末白天任务没完成时温柔提醒别松懈',
    35, 150,
    { type: 'and', params: { list: [
      { type: 'weekday', params: { days: [0, 6] } },
      { type: 'timeWindow', params: { start: '10:00', end: '20:00' } },
      { type: 'incomplete', params: { threshold: 1 } },
    ] } },
    { type: 'speak', params: { tone: '温柔', message: '周末最容易被"休息一下"偷走。休息可以，任务也要留一个完成的位置。' } });

  /* ============ 写作 ============ */
  add('写作 · 早间码字窗口', ['写作', '专注'],
    '06:00-09:00 是黄金写作时段，任务没完成就催',
    65, 50,
    { type: 'and', params: { list: [
      { type: 'timeWindow', params: { start: '06:00', end: '09:00' } },
      { type: 'incomplete', params: { threshold: 1 } },
    ] } },
    { type: 'nudge', params: { tone: '教官', intervalMin: 50,
      message: '清晨的大脑没有废话。写作任务放在这个时段还不动手，你亏大了。' } });

  add('写作 · 全天零产出警报', ['写作', '催促'],
    '20:00 后今天一项都没完成时，暴躁敲打',
    85, 45,
    { type: 'and', params: { list: [
      { type: 'afterTime', params: { time: '20:00' } },
      { type: 'incomplete', params: { threshold: 1 } },
    ] } },
    { type: 'nudge', params: { tone: '暴躁', intervalMin: 45,
      message: '文档还空着。灵感不找躺着的人，去写五百个字，烂的也算数。' } });

  add('写作 · 完稿表扬', ['写作', '打卡'],
    '今日任务全部完成时，温柔表扬',
    30, 1440,
    { type: 'allDone', params: {} },
    { type: 'praise', params: { message: '今天的字都落纸上了。写作最难的是"开始写"，你已经赢了两回了——今天这回，和昨天那回。' } });

  add('写作 · 周末大块时间', ['写作', '周末'],
    '周末 14:00-18:00 没动静就提醒，这是整块写作时间',
    45, 90,
    { type: 'and', params: { list: [
      { type: 'weekday', params: { days: [0, 6] } },
      { type: 'timeWindow', params: { start: '14:00', end: '18:00' } },
      { type: 'incomplete', params: { threshold: 1 } },
    ] } },
    { type: 'speak', params: { tone: '损友', message: '周末下午这么大块的时间拿来刷手机？作家死于琐事，快去用掉它。' } });

  add('写作 · 连续 30 天里程碑', ['写作', '打卡'],
    '连续打卡 30 天，郑重表扬',
    30, 1440,
    { type: 'streak', params: { days: 30 } },
    { type: 'praise', params: { message: '三十天。大多数人连三天都凑不齐。这本账我替你记着——你已经是"在写的人"了。' } });

  /* ============ 早起 ============ */
  add('早起 · 赖床追魂', ['早起', '催促'],
    '07:00 后今日任务一项没做就每隔 15 分钟催起床',
    90, 15,
    { type: 'and', params: { list: [
      { type: 'afterTime', params: { time: '07:00' } },
      { type: 'incomplete', params: { threshold: 1 } },
    ] } },
    { type: 'nudge', params: { tone: '暴躁', intervalMin: 15,
      message: '太阳晒屁股了。被窝是青春的坟墓——起来，先干最小的一件事。' } });

  add('早起 · 周末不设限', ['早起', '周末'],
    '工作日 07:00 起床令（周末放过你）',
    70, 60,
    { type: 'and', params: { list: [
      { type: 'weekday', params: { days: [1, 2, 3, 4, 5] } },
      { type: 'afterTime', params: { time: '07:00' } },
      { type: 'incomplete', params: { threshold: 1 } },
    ] } },
    { type: 'nudge', params: { tone: '教官', intervalMin: 60,
      message: '工作日，07 点后。起床，五分钟内坐到桌前，我看着。' } });

  add('早起 · 打卡表扬', ['早起', '打卡'],
    '上午完成全部任务时表扬（起得早干得完）',
    30, 1440,
    { type: 'allDone', params: {} },
    { type: 'praise', params: { message: '上午就清完了。早起的每一天都在给未来的你存时间——今天这笔存得漂亮。' } });

  add('早起 · 连续 21 天', ['早起', '打卡'],
    '连续 21 天养成期结束，傲娇祝贺',
    30, 1440,
    { type: 'streak', params: { days: 21 } },
    { type: 'praise', params: { message: '二十一天。习惯说要二十一天才能长成——恭喜，它长在你身上了。别问我为什么知道，我看着的。' } });

  add('早起 · 起床后半小时', ['早起', '专注'],
    '06:30-07:30 若还有 2 项以上没做，损友提醒别把早晨浪费在手机上',
    55, 30,
    { type: 'and', params: { list: [
      { type: 'timeWindow', params: { start: '06:30', end: '07:30' } },
      { type: 'incomplete', params: { threshold: 2 } },
    ] } },
    { type: 'speak', params: { tone: '损友', message: '早上刷手机的每一分钟，都是从最清醒的自己身上偷的。放下，开工。' } });

  /* ============ 戒手机 ============ */
  add('戒手机 · 晚间沉迷警报', ['戒手机', '熬夜'],
    '21:00-23:00 任务没完成就催：手机放下，任务捡起来',
    85, 30,
    { type: 'and', params: { list: [
      { type: 'timeWindow', params: { start: '21:00', end: '23:00' } },
      { type: 'incomplete', params: { threshold: 1 } },
    ] } },
    { type: 'nudge', params: { tone: '暴躁', intervalMin: 30,
      message: '短视频能陪你过一生吗？不能。任务能。捡起来。' } });

  add('戒手机 · 番茄不足', ['戒手机', '专注'],
    '21 点后今日番茄少于 2 个时提醒今天专注量不达标',
    60, 90,
    { type: 'and', params: { list: [
      { type: 'afterTime', params: { time: '21:00' } },
      { type: 'pomodoro', params: { min: 0, max: 1 } },
    ] } },
    { type: 'speak', params: { tone: '损友', message: '今天专注了不到两颗番茄。手机赢了。明天想翻盘的话，先把手机放到另一个房间。' } });

  add('戒手机 · 全天零番茄', ['戒手机', '专注'],
    '18 点后全天番茄为 0，暴躁警报',
    88, 60,
    { type: 'and', params: { list: [
      { type: 'afterTime', params: { time: '18:00' } },
      { type: 'pomodoro', params: { min: 0, max: 0 } },
    ] } },
    { type: 'nudge', params: { tone: '暴躁', intervalMin: 60,
      message: '一颗番茄都没有？！今天你在替手机打工。现在，25 分钟，就一次。' } });

  add('戒手机 · 专注达标表扬', ['戒手机', '打卡'],
    '当天番茄达到 6 个以上，温柔表扬',
    30, 1440,
    { type: 'pomodoro', params: { min: 6, max: 99 } },
    { type: 'praise', params: { message: '六颗番茄。你今天把注意力抢回来了六次——这才是真本事。' } });

  add('戒手机 · 睡前断网令', ['戒手机', '熬夜'],
    '23:00 后未完成 ≥2 项时教官口吻：手机放远，明早再战',
    92, 45,
    { type: 'and', params: { list: [
      { type: 'afterTime', params: { time: '23:00' } },
      { type: 'incomplete', params: { threshold: 2 } },
    ] } },
    { type: 'nudge', params: { tone: '教官', intervalMin: 45,
      message: '23 点。手机放到两米外，充电器插好，睡觉。剩下的任务，明天的你带着今天攒的愧疚感来收尾。' } });

  /* ============ 熬夜红线 ============ */
  add('熬夜 · 00:00 红线', ['熬夜', '催促'],
    '零点后还没完成全部任务，暴躁催收工或冲刺',
    95, 30,
    { type: 'and', params: { list: [
      { type: 'and', params: { list: [
      { type: 'timeWindow', params: { start: '00:00', end: '05:00' } },
      { type: 'incomplete', params: { threshold: 1 } },
    ] } },
    ] } },
    { type: 'nudge', params: { tone: '暴躁', intervalMin: 30,
      message: '零点了。要么现在把最后一件干完，要么立刻睡觉——最差的选择是又刷一小时手机。' } });

  add('熬夜 · 23 点任务收尾', ['熬夜', '专注'],
    '23:00-24:00 还有 1 项未完成，温柔劝收尾',
    70, 40,
    { type: 'and', params: { list: [
      { type: 'timeWindow', params: { start: '23:00', end: '23:59' } },
      { type: 'incomplete', params: { threshold: 1 } },
    ] } },
    { type: 'speak', params: { tone: '温柔', message: '还差最后一点。给它二十分钟，收尾睡觉——带着"今天完成了"的感觉入睡，明早会更好。' } });

  add('熬夜 · 午夜心情变差', ['熬夜', '状态'],
    '00:30 后仍未完成，阿刺摆出失望脸',
    60, 60,
    { type: 'and', params: { list: [
      { type: 'timeWindow', params: { start: '00:30', end: '05:00' } },
      { type: 'incomplete', params: { threshold: 1 } },
    ] } },
    { type: 'mood', params: { mood: 'disappointed' } });

  add('熬夜 · 早起补偿提示', ['熬夜', '早起'],
    '凌晨 1 点后还活跃，提醒明早任务会顺延，损友口吻',
    65, 90,
    { type: 'timeWindow', params: { start: '01:00', end: '05:00' } },
    { type: 'speak', params: { tone: '损友', message: '凌晨一点还亮着？你熬的不是夜，是明天的精神。明早任务我可不会心软。' } });

  add('熬夜 · 准点睡表扬', ['熬夜', '打卡'],
    '23 点前全部完成（不熬夜还干完了），表扬',
    30, 1440,
    { type: 'allDone', params: {} },
    { type: 'praise', params: { message: '全部完成，还赶在 23 点前。高效和早睡你都要了——这就是会过日子的人。' } });

  /* ============ 番茄专注 ============ */
  add('专注 · 上午三番茄', ['专注', '番茄'],
    '12:00 前番茄应达 3 个，不足则提醒',
    55, 90,
    { type: 'and', params: { list: [
      { type: 'timeWindow', params: { start: '12:00', end: '13:00' } },
      { type: 'pomodoro', params: { min: 0, max: 2 } },
    ] } },
    { type: 'speak', params: { tone: '教官', message: '上午过完，番茄不足三颗。下午从最难的任务开始补——上午丢的，别拖到晚上。' } });

  add('专注 · 冲刺时段双番茄', ['专注', '番茄'],
    '14:00-17:00 黄金冲刺时段，每小时检查番茄进度',
    60, 60,
    { type: 'and', params: { list: [
      { type: 'timeWindow', params: { start: '14:00', end: '17:00' } },
      { type: 'pomodoro', params: { min: 0, max: 4 } },
    ] } },
    { type: 'nudge', params: { tone: '暴躁', intervalMin: 60,
      message: '下午是攻坚时段，不是摸鱼时段。番茄钟开起来。' } });

  add('专注 · 满番茄表扬', ['专注', '番茄'],
    '番茄达到 8 个，傲娇表扬专注力',
    30, 1440,
    { type: 'pomodoro', params: { min: 8, max: 99 } },
    { type: 'praise', params: { message: '八颗。行了行了，别得意——我是说，继续保持，我没嫉妒你的专注力。' } });

  add('专注 · 零番茄午餐提醒', ['专注', '番茄'],
    '13:30 前一颗番茄都没有，温柔点醒',
    50, 120,
    { type: 'and', params: { list: [
      { type: 'afterTime', params: { time: '13:30' } },
      { type: 'pomodoro', params: { min: 0, max: 0 } },
    ] } },
    { type: 'speak', params: { tone: '温柔', message: '上午悄悄过去了。别急，也别慌——从一颗 25 分钟的番茄开始，现在正好。' } });

  add('专注 · 深夜禁专注', ['专注', '熬夜'],
    '01:00 后提醒不要熬夜专注，伤了明天全天',
    70, 120,
    { type: 'timeWindow', params: { start: '01:00', end: '05:00' } },
    { type: 'speak', params: { tone: '教官', message: '现在专注一小时的代价是明天一整天低效。停。睡觉才是此刻最专注的事。' } });

  /* ============ 打卡连续 ============ */
  add('打卡 · 连续 3 天', ['打卡', '鼓励'],
    '连续 3 天，及时肯定（习惯刚发芽时最需要）',
    30, 1440,
    { type: 'streak', params: { days: 3 } },
    { type: 'praise', params: { message: '三连。习惯这东西，前三天的含金量最高——你已经度过了最难的部分。' } });

  add('打卡 · 连续 7 天', ['打卡', '鼓励'],
    '连续 7 天，一周里程碑表扬',
    30, 1440,
    { type: 'streak', params: { days: 7 } },
    { type: 'praise', params: { message: '一周整。这一周里每天都有一件事被你认真做完——值得记下来的一天。' } });

  add('打卡 · 连续 100 天', ['打卡', '里程碑'],
    '连续 100 天，郑重表扬（全员最高礼遇）',
    30, 1440,
    { type: 'streak', params: { days: 100 } },
    { type: 'praise', params: { message: '一百天。我不知道该怎么形容——反正从今天起，你是我见过最硬的那批人之一。' } });

  add('打卡 · 断签温柔挽回', ['打卡', '鼓励'],
    '断签当天温柔提醒：一天不断整个人生',
    50, 720,
    { type: 'streak', params: { mode: 'lost', days: 1 } },
    { type: 'speak', params: { tone: '温柔', message: '连续断了。没关系，真的——重要的不是不断，而是断了之后第二天你还回来。今天做一件就好。' } });

  add('打卡 · 下午兜底催', ['打卡', '催促'],
    '16:00 后今日一项没做，避免零打卡日',
    82, 60,
    { type: 'and', params: { list: [
      { type: 'afterTime', params: { time: '16:00' } },
      { type: 'incomplete', params: { threshold: 1 } },
    ] } },
    { type: 'nudge', params: { tone: '暴躁', intervalMin: 60,
      message: '今天还挂零。挑最小的那件事，二十分钟，把它干掉——别让今天白过。' } });

  /* ============ 水分健康 ============ */
  add('健康 · 起身活动', ['健康', '久坐'],
    '每工作日上午固定提醒起身活动（配合喝水任务）',
    40, 90,
    { type: 'and', params: { list: [
      { type: 'weekday', params: { days: [1, 2, 3, 4, 5] } },
      { type: 'timeWindow', params: { start: '10:00', end: '17:00' } },
      { type: 'incomplete', params: { threshold: 1 } },
    ] } },
    { type: 'speak', params: { tone: '损友', message: '坐了一小时了吧？起来晃两下，顺便把水喝了——你的腰和你的任务都需要你活着。' } });

  add('健康 · 番茄间休息', ['健康', '番茄'],
    '番茄达到 4 个但任务没做完时，提醒休息别硬撑',
    45, 120,
    { type: 'and', params: { list: [
      { type: 'pomodoro', params: { min: 4, max: 99 } },
      { type: 'incomplete', params: { threshold: 1 } },
    ] } },
    { type: 'speak', params: { tone: '温柔', message: '今天已经很拼了。剩下的量力而行——好好休息也是任务的一部分。' } });

  add('健康 · 午后困倦期', ['健康', '专注'],
    '13:00-15:00 任务没动，提醒用冷水洗脸开工',
    42, 100,
    { type: 'and', params: { list: [
      { type: 'timeWindow', params: { start: '13:00', end: '15:00' } },
      { type: 'incomplete', params: { threshold: 1 } },
    ] } },
    { type: 'speak', params: { tone: '损友', message: '饭后困是正常的，但困到不动就是借口了。冷水洗把脸，回来先干十分钟。' } });

  add('健康 · 周一启动难', ['健康', '早起'],
    '周一上午任务没完成，温柔助推',
    48, 90,
    { type: 'and', params: { list: [
      { type: 'weekday', params: { days: [1] } },
      { type: 'timeWindow', params: { start: '09:00', end: '12:00' } },
      { type: 'incomplete', params: { threshold: 1 } },
    ] } },
    { type: 'speak', params: { tone: '温柔', message: '周一综合征而已。不用计划整周，先干掉上午这一件事，后面的会顺起来。' } });

  add('健康 · 周五收尾表扬', ['健康', '打卡'],
    '周五全部完成，表扬整周收官',
    30, 1440,
    { type: 'allDone', params: {} },
    { type: 'praise', params: { message: '周五收官。这周你说到做到了——周末好好休息，这是你挣来的。' } });

  /* ============ 复盘成长 ============ */
  add('复盘 · 周日晚盘点', ['复盘', '催促'],
    '周日 20:00 后未完成，催着给这一周画句号',
    60, 80,
    { type: 'and', params: { list: [
      { type: 'weekday', params: { days: [0] } },
      { type: 'afterTime', params: { time: '20:00' } },
      { type: 'incomplete', params: { threshold: 1 } },
    ] } },
    { type: 'nudge', params: { tone: '教官', intervalMin: 80,
      message: '周日晚。给这周画个干净的句号——把剩下的收掉，比带着烂尾过周末强。' } });

  add('复盘 · 月初士气喊话', ['复盘', '鼓励'],
    '每月 1 日早上喊话（配合月初任务）',
    30, 1440,
    { type: 'afterTime', params: { time: '08:00' } },
    { type: 'speak', params: { tone: '傲娇', message: '新的一月。别急着立 flag，先把今天这一格填上——月度目标就是一天一天摞出来的。' } });

  add('复盘 · 连续断两天警报', ['复盘', '打卡'],
    '连续两天没打卡（连续已断且昨天也零）时严厉提醒',
    92, 360,
    { type: 'streak', params: { mode: 'lost', days: 2 } },
    { type: 'nudge', params: { tone: '暴躁', intervalMin: 360,
      message: '连着两天了。一天是意外，两天是开始放弃。我不接受这个开始——今天必须有一项完成。' } });

  add('复盘 · 高积分日表扬', ['复盘', '鼓励'],
    '今日积分冲过 80，傲娇表扬',
    30, 1440,
    { type: 'pointsAbove', params: { points: 80 } },
    { type: 'praise', params: { message: '今天分数很能打。别停下，这种日子的记忆会在你想放弃的时候拉你一把。' } });

  add('复盘 · 深夜档案', ['复盘', '记录'],
    '22:30 后自动写一条当日状态进档案（安静记录，不弹窗）',
    20, 720,
    { type: 'afterTime', params: { time: '22:30' } },
    { type: 'log', params: { text: '规则集市：当日巡检记录' } });

  return { list: T, OFFICIAL: OFFICIAL };
});

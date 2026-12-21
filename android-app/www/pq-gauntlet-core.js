/* pq-gauntlet-core.js —— BestirDawn Gauntlet 赛事核心逻辑（纯数据，可 Node 单测）
 *
 * 一句话：日常任务是自己的事，赛事是把这件事变成「有人陪、有结果、有交代」的事。
 *
 * 六类赛事（管的是哪种关系）：
 *   monthly 月赛       —— 陌生人之间的荣誉
 *   theme   主题赛     —— 人生节点的陪伴
 *   mock    模拟赛     —— 想练但不想背压力的人
 *   team    团队赛     —— 团队的归属
 *   invite  个人邀请赛 —— 熟人之间的约定
 *   self    自我赛     —— 自己和自己的账
 *
 * 语言规则：品牌说英文（Gauntlet），功能说中文，器物说英文。
 * 本模块纯逻辑、不碰 DOM / 网络 / localStorage，五端同源。
 * 数据全部挂在 data.gauntlet 下，由调用方注入 state 并负责落盘。
 */
(function (root, factory) {
  var mod = factory();
  if (typeof module === 'object' && module.exports) module.exports = mod;
  if (root) root.PQGauntletCore = mod;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  'use strict';

  /* ---------------- 基础工具 ---------------- */
  function num(v, d) { var n = Number(v); return isFinite(n) ? n : (d === undefined ? 0 : d); }
  function str(v, d) { return v == null ? (d || '') : String(v); }
  function obj(v) { return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; }
  function arr(v) { return Array.isArray(v) ? v : []; }
  function clone(v) { try { return JSON.parse(JSON.stringify(v)); } catch (_) { return v; } }
  function uid(prefix) { return (prefix || 'g') + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8); }
  function dayMs() { return 24 * 60 * 60 * 1000; }
  function dateKey(ts) { var d = new Date(ts); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }

  /* ---------------- 静态定义 ---------------- */
  var TYPES = [
    { key: 'monthly', name: '月赛', en: 'Monthly', relation: '陌生人之间的荣誉' },
    { key: 'theme', name: '主题赛', en: 'Theme', relation: '人生节点的陪伴' },
    { key: 'mock', name: '模拟赛', en: 'Mock', relation: '想练但不想背压力的人' },
    { key: 'team', name: '团队赛', en: 'Team', relation: '团队的归属' },
    { key: 'invite', name: '个人邀请赛', en: 'Invite', relation: '熟人之间的约定' },
    { key: 'self', name: '自我赛', en: 'Solo', relation: '自己和自己的账' },
  ];
  var TYPE_KEYS = TYPES.map(function (t) { return t.key; });

  /* 六层赛事关系（第十三节） */
  var RELATIONS = {
    monthly: '官方给荣誉', theme: '主题给情感', mock: '模拟给安全感',
    team: '团队给归属', invite: '邀请给约定', self: '自我给成长',
  };

  /* 难度档位 */
  var TIERS = [
    { key: 'light', name: '轻量', finish: 'bronze', advance: 'silver' },
    { key: 'standard', name: '标准', finish: 'silver', advance: 'gold' },
    { key: 'hard', name: '硬核', finish: 'gold', advance: 'platinum' },
  ];
  var TIER_KEYS = TIERS.map(function (t) { return t.key; });

  /* 徽章金属等级（成就模块徽章墙） */
  var METALS = {
    bronze: { name: '铜徽章', rank: 1 }, silver: { name: '银徽章', rank: 2 },
    gold: { name: '金徽章', rank: 3 }, platinum: { name: '铂徽章', rank: 4 },
  };

  /* 里程规则（第十一节）：里程是第三种货币，徽章证明你来过，里程证明你走了多远 */
  var MILEAGE = {
    monthly: { finish: { light: 10, standard: 20, hard: 30 }, advance: 10, top: 50 },
    theme: { finishPerDay: 2.1, advance: 30, top: 80 }, // 按周期折算，高考47天约 +100
    team: { finish: 5, cap: 30 },   // 团长可加码，有平台上限
    invite: { finish: 5, cap: 20 },
    mock: { finish: 1 },
    self: { record: 2 },
  };
  var MILE_CAP = 200; // 单次赛事里程平台上限，防止靠办赛刷

  /* 主题赛典型档期（第四节） */
  var THEME_SLOTS = [
    { name: '高考冲刺挑战赛', start: '04-20', end: '06-05', days: 47, crowd: '高三学生', dir: '学习打卡、错题复盘、作息稳定' },
    { name: '考研百日冲刺', start: '09-25', end: '12-25', days: 100, crowd: '考研人群', dir: '学习时长、模拟考完成' },
    { name: '期末周生存赛', start: '06-10', end: '06-24', days: 14, crowd: '大学生', dir: '连续交作业、复习打卡' },
    { name: '新年开局赛', start: '01-01', end: '01-07', days: 7, crowd: '全体', dir: '新年第一周养成一个习惯' },
    { name: '开学收心赛', start: '09-01', end: '09-07', days: 7, crowd: '学生、职场人', dir: '连续早起、恢复节奏' },
  ];

  /* 官方题库（轻量连续动作；第三节） */
  var OFFICIAL_TASKS = [
    { id: 'ot_early', title: '在 9:00 前完成第一个任务', judge: 'before_time', target: 7, param: '09:00', unit: '天' },
    { id: 'ot_focus', title: '完成 25 分钟专注', judge: 'focus', target: 5, param: 25, unit: '次' },
    { id: 'ot_clear', title: '清空当日待办', judge: 'task_done', target: 3, unit: '次' },
    { id: 'ot_study', title: '学习打卡', judge: 'study_check', target: 30, unit: '天' },
    { id: 'ot_review', title: '错题复盘', judge: 'review', target: 4, unit: '次' },
    { id: 'ot_sleep', title: '23:30 前睡觉', judge: 'sleep_before', target: 30, param: '23:30', unit: '天' },
  ];

  /* 阿刺台词（按要求：照样毒舌，对己不对人，不制造比较焦虑） */
  var BANTER = {
    mockOpen: '模拟而已，输了不算数。但你要是连模拟都不敢开，那就有点问题了。',
    mockDone: '练习完成。正式赛敢不敢报？',
    teamNudge: '你报了名，就别让自己失望。',
    soloNudge: '别看别人，看你自己这周的曲线。',
    rankHint: '排名默认藏着的。想露脸自己去开，开了就别怕被人看见。',
    rankSelf: '看吧，就你自己看得见。别人不知道你在第几。',
    rankOn: '开了啊。上了榜，就有人盯着你了。',
    rankOff: '关了。榜上没你了，但你自己还知道自己在哪。',
    mileDone: '里程到账。别攒着，攒着不会生崽。',
    mileShort: '差一点。再去跑一期，够了就能换。',
    mileTeam: '团长给你加了里程，他大方，你别辜负。',
    mileCheat: '别想着靠办赛刷，上限摆在那，刷不动。',
    taskBuild: '你平时怎么建任务，现在就怎么建。别为了比赛另搞一套。',
    taskPick: '选任务的时候少选点，你平时都做不完，还想让别人做完？',
    taskNew: '现场新建也行，反正建完就锁了，别建一堆自己都不做的。',
    taskCare: '你建的每一件，参与者都得跑一遍。手下留情。',
    learnRef: '别人的排期是参考，不是标准答案。这话我说的，别当耳旁风。',
    /* 连胜三形态台词：照样毒舌，对己不对人，不制造比较焦虑 */
    streakShared: '连胜不是自我赛的专利。你跟朋友绑着跑，他偷懒你跟着断，那才是真的不敢放假。',
    streakTeam: '团队连胜别搞成一人断全队完蛋，那叫连坐，不叫陪伴。用周连胜，一周动一次就算活。',
    streakPrivate: '连胜默认藏着。公开了你就开始跟人比，比着比着忘了自己为什么要做这件事。',
    streakFreeze: '冻结是用里程挣的，不是掏钱买的。跑得多的老手有更多容错——这叫奖励坚持，不叫割韭菜。',
    // 断签回流闭环：不给诱导、断了直说、补完给正反馈、又断别劝补
    streakBroke: '断了。别装没事——不过还能补，里程够就自己挣回来。',
    streakRecovered: '补回来了，接着跑。心疼归心疼，这口气没白费。',
    streakWeekKept: '挺过一周了。这口气，是你自己扛住的。',
    streakRelapse: '这次先歇歇，下期再来。别跟自己较劲，更别为它掏空里程。',
    // 连胜奖励台词：奖里程碑不奖每天；补是止损不是投资
    streakDay7: '七天。小意思，但也是个开始。',
    streakDay30: '三十天，给你十五里程。别嫌少，这是奖励不是工资。',
    streakRecord: '破了自己的纪录。这比拿别人的第一名实在。',
    streakRepairMath: '补一次六十，里程碑才给十五。你算算，这买卖划算吗？',
  };

  /* ---------------- 机制增强（借鉴同类产品 + 明确不学的边界） ----------------
   * 这些是设计约束，UI 层据此实现；纯常量不影响现有判定逻辑。 */
  var MECHANICS = {
    /* 连胜（streak）—— 不是自我赛专属，而是贯穿六层的通用计量单位。
     * 三种形态：个人连胜（自己和自己）/ 共享连胜（双方同日完成才续）/ 团队连胜（群体节律，周连胜容忍休息日）。
     * 三坑必避：默认私密、只算排程日、有限次冻结（里程买，不能用钱）。 */
    streak: {
      enabled: true,
      // 三层连胜形态
      forms: {
        personal: { name: '个人连胜', rule: '连续达标天数，断了归零', scope: ['self', 'monthly'], note: 'Duolingo 火焰 / 自我赛主场' },
        shared: { name: '共享连胜', rule: '双方同日完成才续，一人断两边断', scope: ['invite'], optIn: true, note: 'Friends Quest；可选开关，别绑架' },
        team: { name: '团队连胜', rule: '团队连续达标天数，用「周连胜」容忍休息日', scope: ['team', 'legion'], cadence: 'weekly', note: '一周内一次合格就不断，不是一人断全队完蛋' },
      },
      // 六层映射：每层挂哪种连胜
      mapping: {
        self: 'personal', invite: 'shared', team: 'team',
        monthly: 'personal', // 赛事内连胜用于进阶奖判定
        theme: 'personal',   // 长周期连胜，断几天用冻结补
        mock: 'none',        // 模拟赛不设连胜，练手不背压力
      },
      // 三坑必避
      safeguards: {
        privateByDefault: true,   // 连胜默认私密，和排名默认隐身一致
        scheduledDaysOnly: true,  // 只算排程日；计划休息日不算失败
        finiteFreeze: true,       // 配有限次冻结，用里程买，不无限买
      },
      // 里程道具（只收里程，不收钱；事前可预期、有限额、区分冻结/修复）
      items: {
        freeze: { name: '连胜冻结', cost: 20, limit: '每期月赛最多 2 次', maxPerEvent: 2, timing: 'before', note: '事前预防：断之前用掉，价格低' },
        repair: { name: '连胜修复', cost: 60, limit: '每自然月最多 1 次', maxPerMonth: 1, timing: 'after', note: '事后补救：已断补回，价格高、次数少' },
        currency: 'mileage-only', // 明确：只能用里程，不能用钱
        shownAtEnroll: true,      // 报名时就告知额度，别「断了才弹窗卖」
        soldInEvents: false,      // 不塞进月赛结算页，放个人层/自我赛，别像收费站
        notATax: true,            // 不买也能靠实力保住是常态，冻结只是保险
      },
      /* 断签回流闭环：断了→不甘→里程补→心疼→努力。
       * 「心疼」是发动机：不心疼补了就忘，太心疼直接弃用。分寸全在里程定价。 */
      recovery: {
        chain: ['断了', '不甘', '里程补', '心疼', '努力'],
        engine: '心疼',
        pricingRule: '一次修复 ≈ 一期月赛完赛收入（冻结20≈1期，修复60≈2-3期）；补得起但要跑几期，补完手里空',
        noInducement: true,       // 绝不做「你快断了，快买冻结」诱导——Duolingo 被骂的原罪
        tellImmediately: true,    // 断了第一时间告知，别装没事
        showWayBack: true,        // 明确告诉「还能补」，别让他以为彻底没了
        // 补完之后的承接：光靠情绪撑不了多久，最后一环必须有正反馈
        aftercare: {
          sameDay: { enabled: true, note: '补完当天：轻量「重新出发」提示，别第二天就忘' },
          oneWeek: { enabled: true, reward: '小额里程返还 / 称号「我挺过来了」', note: '补完后一周没再断，强化「我挺过来了」' },
          relapse: { enabled: true, note: '补完又断：别再劝补，改「这次先歇歇，下期再来」，避免反复买泥潭' },
        },
        badge: { key: 'lost_and_found', name: '失而复得', note: '补完给小徽记，心疼变成正反馈而非怨恨' },
        mileageOtherOutlets: true, // 里程有皮肤/实物等其他出口，修复不是唯一值得花的地方，避免透支感
      },
      /* 连胜奖励：奖里程碑，不奖每一天。连胜本身不发里程，否则按天发钱→诱导刷+断签变亏钱。 */
      rewards: {
        // 里程碑奖：到某个天数给一次，过了不再给；一次性、不可重复、越往后越稀有
        milestones: [
          { days: 7, badge: '小徽记', mile: 5 },
          { days: 30, badge: '徽章', mile: 15 },
          { days: 100, badge: '金徽章', mile: 50 },
          { days: 365, badge: '铂徽章', title: '称号' },
        ],
        // 纪录奖（自我赛主场）：只认「破纪录那一刻」，不认维持；老用户长连胜也不会无限发
        record: { enabled: true, mile: 10, onlyOnNewRecord: true, scope: ['self'] },
        // 赛事内连胜奖：已含在赛事奖励里（月赛全勤=进阶奖一部分；主题赛47天=完赛判定），不重复发
        inEvent: { noExtra: true, note: '赛事里的连胜奖已含在赛事奖励中，不叠加' },
        // 明确不奖
        never: [
          '按天发里程（等于按天发钱，诱导刷、断签变亏钱）',
          '连胜天数线性换算里程（长连胜用户躺赚）',
          '连胜排名（制造焦虑，违背私密默认）',
          '用钱买连胜奖励（绝对不碰）',
        ],
        // 和「里程补连胜」配合：补60 vs 30天给15，净账不划算——故意的
        netRule: '补一次60，30天里程碑才给15，补是止损不是投资；补了还能赚就有人靠补刷里程',
        ruleText: '补是止损，不是投资——想靠补连胜赚里程？算算账，不划算。',
        // 三形态各自奖法
        byForm: {
          personal: { note: '里程碑 + 破纪录，主力场景' },
          shared: { note: '双方同达成里程碑各得一份；一人断双方都拿不到会伤感情，故里程碑各自独立计算，共享连胜只影响「共同成就徽记」不影响个人里程', milestoneIndependent: true, sharedBadgeOnly: true },
          team: { note: '团队里程碑，团长分配或均分；平台不介入分配，只发总额', grantBy: 'leader', platformOnlyTotal: true },
        },
      },
      note: '连胜是贯穿多层的通用计量单位；自我赛只是最纯粹那层',
    },
    // Habitica：挑战模板——常见挑战一键复制，降低发起门槛
    templates: { enabled: true, scope: ['team', 'invite'], source: 'official+user', note: '用户沉淀的赛题模板可一键复用' },
    // Strava：分段榜——按人群切片排名，小圈子也能争第一
    segments: {
      enabled: true, dims: ['age', 'city'], scope: ['monthly'],
      note: '同龄段榜 / 同城榜，让普通人也有上榜机会',
    },
    // Kaggle：赛后复盘——冠军自己写「我怎么安排的」比阿刺点评更有说服力
    review: { enabled: true, championWriteup: true, scope: ['monthly', 'theme'], note: '冠军自述 + 阿刺点评并列展示' },
    // Codeforces：按历史成绩动态推荐档位（三档已存在，这里加推荐）
    tierRecommend: { enabled: true, by: 'history', scope: ['monthly', 'theme'] },
    // 跑步 App：虚拟奖牌——成本零、情感价值高；视觉必须做好
    medals: { enabled: true, visualQuality: 'high', note: '丑徽章等于没发，视觉优先' },
    // Forest：里程地图——把里程可视化成路程图，走得多点亮得多
    mileageMap: { enabled: true, note: '里程配一张地图，具象化「走了多远」' },
    // 微信运动：排名可见性加「仅好友可见」中间档
    rankVisibilityLevels: ['hidden', 'friends', 'public'], defaultLevel: 'hidden',
    /* 排行榜点人发好友申请：可做，但只对已公开者、默认克制。
     * 「看到一个跟你水平差不多的人想认识一下」，不是社交广场。 */
    leaderboardFriendRequest: {
      enabled: true,
      onlyPublic: true,          // 只对已公开排名者开放；隐身者不在榜上，点不到，天然保护
      // 点名次不人肉：看得到昵称/名次/进度/徽章；看不到真实姓名/联系方式/任务内容/精确时间戳
      visibleFields: ['nickname', 'rank', 'progress', 'badges'],
      hiddenFields: ['realName', 'contact', 'taskContent', 'exactTimestamp'],
      viaPlatformOnly: true,     // 想加好友只能通过平台内申请
      // 申请要对方同意；拒绝只显示「未响应」；不显示「谁看过我」
      consent: { required: true, declineShows: '未响应', noViewerLog: true },
      // 四件套：限频 / 冷却 / 拉黑 / 举报，缺一不可
      limits: {
        perDay: 8,               // 每天最多 8 条（建议 5-10）
        cooldownDays: 30,        // 被忽略/拒绝后同一对 30 天不能再发
        blockPermanent: true,    // 被拉黑永久不可再发
        reportEnabled: true,     // 举报入口
      },
      // 开关：默认开启接收但限频，给明显开关
      optOut: { enabled: true, defaultAccept: true, obviousToggle: true },
      // 不显示「来自哪场比赛」：可带一句「我们在 X 月赛同场」，但不带名次和成绩
      context: { hintText: '我们在 X 月赛同场', includeRank: false, includeScore: false },
      // 入口收敛：点开卡片才有「申请好友」一个按钮，不铺满、不强制、不自动互关
      entry: { onCardOnly: true, noGateRank: true, noViewedNotice: true, noAutoFollow: true, noRecommendSpam: true },
    },
    // Notion / Anki：用户生产内容——赛题模板沉淀 + 主题赛投稿（选中给里程）
    ugc: { templates: true, themeSubmit: true, rewardOnSelect: MILEAGE.self.record * 3 },
    // Linear：键盘优先——报名/看榜/切 tab 全支持快捷键
    keyboard: { enabled: true, scope: ['enroll', 'leaderboard', 'tab-switch'] },
    // Things 3：今日聚焦——赛事进行中首页只显示「今天这场赛要做什么」
    todayFocus: { enabled: true, note: '赛事期间今日页只呈现当日赛事任务' },
    // GitHub：贡献热力图——全年参赛与达标一张图看完
    heatmap: { enabled: true, scope: ['self', 'profile'], note: '热力图本身就是留存理由' },
    // Apple 健身：圆环闭合——进度环 + 闭合微动效
    progressRing: { enabled: true, microAnimation: true },
    // Headless CMS：赛题/台词/公告用外部文本，改文案不发版
    headlessContent: { enabled: true, source: 'gist-or-markdown', note: '赛题、台词、公告外置' },
    // Serverless Cron：定时结算（GitHub Actions / 内置 automation）
    cronSettle: { enabled: true, cadence: { monthly: 'weekly', theme: 'daily' } },
    // Feature Flag：可能烧钱的功能（AI 生成）灰度开关
    featureFlags: { aiDraft: { enabled: false, rollout: 0, note: '灰度，出问题一键关' } },
    // 明确不学（反焦虑定位 / 用户原则）
    avoid: [
      '连胜冻结/修复用钱买（割韭菜；里程买不算，那是自己挣的容错）',
      '断了立刻弹窗卖修复（事前可预期，报名时告知额度）',
      '无限买冻结（连胜失去意义；冻结只是保险不是连胜税）',
      '限时倒计时压迫感（反焦虑）',
      '强制社交裂变拉人（违背不得强制拉人）',
      '排行榜实时刷新（制造焦虑且费资源）',
      '复杂会员等级体系（撑不起也没必要）',
    ],
  };

  /* ---------------- 默认数据（挂进 data.gauntlet） ---------------- */
  function defaultGauntlet() {
    return {
      events: [],          // 赛事实例
      joins: {},           // { [eventId]: { uid, tier, progress, rankVisible, ... } }
      badges: [],          // 徽章墙：{ key, metal, type, name, earnedAt }
      mileageLog: [],      // 里程流水：{ at, delta, reason, eventId }
      practiceCount: 0,    // 模拟赛完成次数
      soloBest: {},        // 自我赛个人最好成绩 { [goalKey]: value }
      learnConsent: {},    // { [eventId]: bool } 是否公开排期安排
      championWriteups: {},// { [eventId]: text } 冠军自述「我怎么安排的」（Kaggle 复盘）
      templates: [],       // 用户沉淀的赛题模板（Habitica/Notion）
      segmentBoards: {},   // 分段榜 { [eventId]: { age:{}, city:{} } }（Strava）
      streaks: {},         // 连胜道具 { [eventId]: { freezes, repairs, months } }
      streakRewards: {},   // 已发里程碑 { [eventId]: { [days]: {at, form} } } 一次性不可重复
      streakRecords: {},   // 个人连胜纪录 { [eventId]: maxDays } 破纪录才发奖
      friendRequests: [],  // 排行榜好友申请 { id, from, to, at, status, context }
      friendBlocks: {},    // 拉黑 { [to]: { [from]: true } } 永久不可再发
      friendSettings: {},  // { [uid]: { acceptFriendRequests } } 默认开启可关
      mileageBalance: 0,   // 可用里程余额（冻结/修复用里程买，不用钱）
      created: {},         // 自己发起的赛事（团队/邀请）
      lastSeen: 0,
    };
  }

  function ensure(g) { var base = defaultGauntlet(); if (!obj(g)) return base; Object.keys(base).forEach(function (k) { if (g[k] === undefined) g[k] = base[k]; }); return g; }

  /* ---------------- 赛事构造 ---------------- */
  /* 通用赛事工厂：调用方传 type + 覆盖字段，产出规范化赛事对象 */
  function createEvent(o) {
    o = obj(o);
    var type = TYPE_KEYS.indexOf(o.type) >= 0 ? o.type : 'mock';
    var now = num(o.now, Date.now());
    var tier = TIER_KEYS.indexOf(o.tier) >= 0 ? o.tier : 'light';
    var ev = {
      id: str(o.id, uid('ev')), type: type, name: str(o.name, type + ' 赛事'),
      tier: tier, status: str(o.status, 'upcoming'), // upcoming | open | running | ended
      startAt: num(o.startAt, now), endAt: num(o.endAt, now + 7 * dayMs()),
      enrollStartAt: num(o.enrollStartAt, now - 2 * 24 * 3600 * 1000),
      enrollEndAt: num(o.enrollEndAt, now),
      scope: str(o.scope, 'official'), // official | theme | internal | private | self
      createdBy: str(o.createdBy, 'official'),
      tasks: arr(o.tasks).map(normalizeTask),
      allowRetro: !!o.allowRetro,       // 补录不算：默认 false
      rankPublic: !!o.rankPublic,        // 官方是否公示榜（团队/邀请默认 false）
      decision: str(o.decision, 'count'), // count | official-only | leaderboard
      rewards: obj(o.rewards),
      judgeMode: str(o.judgeMode, 'timestamp'), // 以任务完成时间戳为准
      timezone: str(o.timezone, 'local'),        // 按用户本地时区
      note: str(o.note, ''),
      paused: !!(o.paused),                       // 涉考赛事考前暂停
      source: str(o.source, 'system'),
      createdAt: now,
    };
    // 默认奖励：官方月赛按档位给徽章
    if (type === 'monthly' && !ev.rewards.finish) {
      var t = TIERS.filter(function (x) { return x.key === tier; })[0] || TIERS[0];
      ev.rewards = { finish: t.finish, advance: t.advance, top: 'physical' };
    }
    return ev;
  }

  function normalizeTask(t) {
    t = obj(t);
    return {
      id: str(t.id, uid('task')), title: str(t.title, '未命名任务'),
      source: str(t.source, 'existing'), // existing | new | official
      judge: str(t.judge, 'task_done'), target: num(t.target, 1),
      param: t.param == null ? '' : str(t.param, ''), unit: str(t.unit, '次'),
      time: str(t.time, ''), repeat: str(t.repeat, ''),
    };
  }

  /* 报名窗口：开赛前 48 小时开放，截止后不可补报（月赛） */
  function canEnroll(ev, now) {
    ev = obj(ev); now = num(now, Date.now());
    if (ev.status === 'ended') return { ok: false, reason: '赛事已结束' };
    if (ev.status === 'running') return { ok: false, reason: '开赛后不可报名' };
    if (now < num(ev.enrollStartAt)) return { ok: false, reason: '报名未开始' };
    if (now > num(ev.enrollEndAt)) return { ok: false, reason: '报名已截止' };
    return { ok: true };
  }

  /* 报名：自愿参加，默认隐身（排名不公开） */
  function enroll(g, ev, o) {
    g = ensure(g); o = obj(o);
    var now = num(o.now, Date.now());
    if (g.joins[ev.id]) return { ok: false, message: '已经报过这场了' };
    var chk = canEnroll(ev, now);
    if (!chk.ok) return { ok: false, message: chk.reason };
    g.joins[ev.id] = {
      eventId: ev.id, uid: str(o.uid, 'me'), tier: str(o.tier, ev.tier || 'light'),
      joinedAt: now, quitAt: 0, status: 'joined',
      rankVisible: false, // 默认隐身，想上榜自己打开
      progress: { done: 0, target: 0, days: 0, records: [] },
      result: null, badges: [], mileage: 0,
    };
    return { ok: true, join: g.joins[ev.id], line: BANTER.rankHint };
  }

  /* 退出：开赛前可退；开赛后退出视为弃赛，无惩罚，只是不结算 */
  function quit(g, ev, o) {
    g = ensure(g); o = obj(o);
    var j = g.joins[ev.id]; if (!j) return { ok: false, message: '没有报名记录' };
    var now = num(o.now, Date.now());
    if (j.status === 'quit') return { ok: false, message: '已经退出了' };
    j.quitAt = now; j.status = 'quit';
    var before = now < num(ev.startAt);
    j.result = before ? 'withdrawn' : 'abandoned';
    return { ok: true, beforeStart: before, message: before ? '已退出，随时可以再报' : '已弃赛，无惩罚，本场不结算' };
  }

  /* 排名可见性：默认隐身，赛中随时可改，不限次数，不留占位（第十节） */
  function setRankVisible(g, eventId, on) {
    g = ensure(g); var j = g.joins[eventId];
    if (!j) return { ok: false, message: '没有报名记录' };
    j.rankVisible = !!on;
    return { ok: true, visible: j.rankVisible, line: on ? BANTER.rankOn : BANTER.rankOff };
  }

  /* ---------------- 判定：完全复用任务完成判定，不做额外逻辑（第九节） ---------------- */
  /* records: [{ date, taskId, done, focusMin, sleepBefore, reviewDone, studyDone, retro }]
   * 补录（retro）不算；按用户本地时区（date 由调用方按本地算出）。 */
  function judge(ev, join, records, o) {
    ev = obj(ev); records = arr(records); o = obj(o);
    var valid = records.filter(function (r) { return !r.retro && r.done !== false; });
    var tasks = arr(ev.tasks);
    var total = 0, achieved = 0;
    var detail = [];

    tasks.forEach(function (t) {
      var hit = 0;
      switch (t.judge) {
        case 'before_time':
          hit = valid.filter(function (r) { return r.beforeTime && beforeOrEqual(r.beforeTime, t.param || '09:00'); }).length; break;
        case 'focus':
          hit = valid.filter(function (r) { return num(r.focusMin) >= num(t.param, 25); }).length; break;
        case 'task_done':
          hit = valid.filter(function (r) { return r.taskId === t.id || r.allDone; }).length; break;
        case 'study_check':
          hit = valid.filter(function (r) { return r.studyDone; }).length; break;
        case 'review':
          hit = valid.filter(function (r) { return r.reviewDone; }).length; break;
        case 'sleep_before':
          hit = valid.filter(function (r) { return r.sleepBefore && beforeOrEqual(r.sleepBefore, t.param || '23:30'); }).length; break;
        default:
          hit = valid.filter(function (r) { return r.done !== false; }).length;
      }
      total += num(t.target, 1);
      achieved += Math.min(hit, num(t.target, 1));
      detail.push({ taskId: t.id, title: t.title, hit: hit, target: num(t.target, 1), ok: hit >= num(t.target, 1) });
    });

    var ratio = total > 0 ? achieved / total : 0;
    var finished = total > 0 && achieved >= total;
    // 进阶：全部达标 + 超额（任一任务超出目标）
    var advanced = finished && detail.some(function (d) { return d.hit > d.target; });
    return {
      ok: true, finished: finished, advanced: advanced, ratio: ratio,
      done: achieved, target: total, detail: detail,
      retroIgnored: records.length - valid.length,
    };
  }

  function beforeOrEqual(a, b) { return str(a) <= str(b); }

  /* ---------------- 结算：徽章 + 里程 + 榜首 ---------------- */
  function settle(g, ev, judgeResult, o) {
    g = ensure(g); o = obj(o);
    var j = g.joins[ev.id]; if (!j) return { ok: false, message: '没有报名记录' };
    if (j.status === 'quit') return { ok: false, message: '已退出/弃赛，不结算' };
    var jr = obj(judgeResult);
    if (!jr.finished) {
      return { ok: false, finished: false, message: '尚未完赛，不结算', ratio: num(jr.ratio) };
    }
    var tier = j.tier || ev.tier || 'light';
    var metal = jr.advanced ? (TIERS.filter(function (t) { return t.key === tier; })[0] || {}).advance
      : (TIERS.filter(function (t) { return t.key === tier; })[0] || {}).finish;
    var isTop = !!o.isTop;
    var gain = 0;

    if (ev.type === 'monthly' || ev.type === 'theme') {
      gain = ev.type === 'monthly' ? num((MILEAGE.monthly.finish || {})[tier]) : Math.round(num((ev.endAt - ev.startAt) / dayMs()) * MILEAGE.theme.finishPerDay);
      if (jr.advanced) gain += ev.type === 'monthly' ? MILEAGE.monthly.advance : MILEAGE.theme.advance;
      if (isTop) gain += ev.type === 'monthly' ? MILEAGE.monthly.top : MILEAGE.theme.top;
    } else if (ev.type === 'team') {
      gain = MILEAGE.team.finish + Math.min(num(o.bonus), MILEAGE.team.cap);
    } else if (ev.type === 'invite') {
      gain = MILEAGE.invite.finish + Math.min(num(o.bonus), MILEAGE.invite.cap);
    } else if (ev.type === 'mock') {
      gain = MILEAGE.mock.finish;
    } else if (ev.type === 'self') {
      gain = o.brokeRecord ? MILEAGE.self.record : 0;
    }
    gain = Math.min(gain, MILE_CAP);
    if (gain > 0) g.mileageLog.push({ at: num(o.now, Date.now()), delta: gain, reason: ev.type + '_settle', eventId: ev.id });

    var badge = metal ? { key: uid('badge'), metal: metal, type: ev.type, name: ((METALS[metal] || {}).name || '徽章'), earnedAt: num(o.now, Date.now()) } : null;
    if (badge) g.badges.push(badge);
    if (isTop && ev.type === 'hard') { /* 榜首额外称号由 UI 层写入 identities */ }

    j.status = 'settled'; j.result = jr.advanced ? 'advanced' : 'finished';
    j.badges = badge ? [badge.key] : []; j.mileage = gain;
    j.progress.done = num(jr.done); j.progress.target = num(jr.target);

    if (ev.type === 'mock') g.practiceCount = num(g.practiceCount) + 1;
    if (ev.type === 'self' && o.goalKey && o.value != null) {
      var prev = num(g.soloBest[o.goalKey], 0);
      if (num(o.value) > prev) g.soloBest[o.goalKey] = num(o.value);
    }
    return { ok: true, finished: true, advanced: !!jr.advanced, gain: gain, badge: badge, line: BANTER.mileDone };
  }

  /* ---------------- 排行榜：只显示公开者；隐身者不占位；名次按实际计算 ---------------- */
  function leaderboard(ev, joins, viewerUid) {
    ev = obj(ev);
    var rows = Object.keys(joins || {}).map(function (k) {
      var j = joins[k];
      return { uid: j.uid || k, eventId: k, visible: !!j.rankVisible, done: num(j.progress && j.progress.done), status: j.status, result: j.result };
    });
    // 只结算者参与实际名次；按完成度降序
    var ranked = rows.filter(function (r) { return r.status === 'settled' || r.status === 'joined'; })
      .sort(function (a, b) { return b.done - a.done; });
    ranked.forEach(function (r, i) { r.rank = i + 1; });

    var publicRows = ranked.filter(function (r) { return r.visible; })
      .map(function (r) { return { uid: r.uid, rank: r.rank, done: r.done }; });
    var mine = ranked.filter(function (r) { return r.uid === viewerUid; })[0] || null;
    var ahead = mine ? (ranked.filter(function (r) { return r.rank === mine.rank - 1; })[0] || null) : null;
    return {
      ok: true, list: publicRows, // 榜上只显示公开者，中间空缺不标注
      mine: mine ? { rank: mine.rank, done: mine.done, visible: mine.visible, gapToPrev: ahead ? Math.max(0, ahead.done - mine.done) : null } : null,
      hiddenCount: ranked.filter(function (r) { return !r.visible; }).length,
    };
  }

  /* ---------------- 赛后学习：取各档位前 3；只看已公开且本人同意者（第十二节） ---------------- */
  function learningCandidates(g, ev, joins, o) {
    g = ensure(g); o = obj(o);
    var board = leaderboard(ev, joins, o.viewerUid);
    var publicList = board.list.slice().sort(function (a, b) { return a.rank - b.rank; }).slice(0, 3);
    return publicList.map(function (r) {
      // 公开同意按「赛事 + 用户」存；兼容早期只按赛事存的写法
      var consent = !!g.learnConsent[r.eventId + ':' + r.uid] || !!g.learnConsent[r.uid] || !!g.learnConsent[r.eventId];
      return {
        uid: consent ? r.uid : '某位完赛者', anonymous: !consent,
        rank: r.rank, done: r.done,
        schedule: consent ? (o.schedules && o.schedules[r.uid]) || null : null,
        habits: consent ? (o.habits && o.habits[r.uid]) || ['（该用户未公开安排）'] : ['（该用户未公开安排）'],
        banter: consent ? BANTER.learnRef : '',
      };
    });
  }

  /* 一键照此生成我的计划：生成草稿，用户自行调整，不强制（由 UI 落库） */
  function draftFromSchedule(schedule, myTaskCount) {
    var s = obj(schedule);
    var slots = arr(s.slots);
    var reduce = num(myTaskCount) > slots.length ? 0.5 : 1; // 阿刺按任务量砍一半
    return {
      ok: true, draft: slots.map(function (x) { return { day: str(x.day), time: str(x.time), title: str(x.title), weight: Math.max(1, Math.round(num(x.weight, 1) * reduce)) }; }),
      reduced: reduce < 1, note: BANTER.learnRef,
    };
  }

  /* ---------------- 分段榜（Strava）：按同龄段 / 同城切片，小圈子也能争第一 ---------------- */
  function segmentBoard(ev, joins, profiles, dim) {
    ev = obj(ev); dim = dim === 'city' ? 'city' : 'age';
    profiles = obj(profiles);
    var buckets = {};
    Object.keys(joins || {}).forEach(function (k) {
      var j = joins[k];
      var p = profiles[j.uid || k] || {};
      var key = dim === 'age' ? (p.ageBand || '未填年龄段') : (p.city || '未填城市');
      if (!buckets[key]) buckets[key] = [];
      buckets[key].push({ uid: j.uid || k, done: num(j.progress && j.progress.done), rankVisible: !!j.rankVisible, status: j.status });
    });
    Object.keys(buckets).forEach(function (k) {
      buckets[k].sort(function (a, b) { return b.done - a.done; });
      buckets[k].forEach(function (r, i) { r.rank = i + 1; });
    });
    return { ok: true, dim: dim, buckets: buckets, note: '同一件事按人群切片排名，小圈子也能争第一' };
  }

  /* ---------------- 冠军自述（Kaggle 复盘）：比阿刺点评更有说服力 ---------------- */
  function saveWriteup(g, eventId, text) {
    g = ensure(g);
    g.championWriteups[eventId] = str(text).slice(0, 2000);
    return { ok: true, length: g.championWriteups[eventId].length };
  }
  function getWriteup(g, eventId) { g = ensure(g); return { ok: true, text: g.championWriteups[eventId] || '' }; }

  /* ---------------- 连胜（streak）：贯穿六层的通用计量单位 ----------------
   * 三种形态：personal（个人连续达标）/ shared（双方同日完成才续）/ team（周连胜容忍休息日）。
   * 三坑规避：默认私密、只算排程日、有限次冻结（里程买）。
   * days 入参：数组 [ { key:'YYYY-MM-DD', done:bool, scheduled?:bool }, ... ]，按时间升序。
   */
  function computeStreak(form, days, opts) {
    days = arr(days); opts = obj(opts);
    var weekly = !!opts.weekly;              // 周连胜：一周内一次合格就不断
    var scheduledOnly = opts.scheduledOnly !== false; // 只算排程日，计划休息日不算失败
    var shared = form === 'shared';
    var max = 0, cur = 0, lastWeekKept = true;
    var weekMark = {}; // 周连胜：ISO 周 → 本周是否已有合格
    for (var i = 0; i < days.length; i++) {
      var d = days[i] || {};
      var scheduled = scheduledOnly ? (d.scheduled !== false) : true;
      if (!scheduled) continue; // 计划休息日跳过，不判失败、不续连胜
      var ok = !!d.done;
      if (shared) ok = ok && !!(d.partnerDone); // 共享连胜：双方同日完成才续
      if (weekly) {
        var wk = weekKey(d.key);
        if (ok) weekMark[wk] = true;
        // 周连胜：只有整周都没合格才算断，按周计
        if (weekMark[wk]) { cur = Object.keys(weekMark).length; if (cur > max) max = cur; }
        else { cur = 0; }
      } else {
        if (ok) { cur++; if (cur > max) max = cur; }
        else cur = 0;
      }
    }
    return { form: form, current: cur, max: max, weekly: weekly };
  }

  /* ISO 周标识（周一为一周起点），周连胜用 */
  function weekKey(dateStr) {
    var s = str(dateStr);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return s.slice(0, 7);
    var dt = new Date(s + 'T00:00:00');
    var wd = (dt.getDay() + 6) % 7; // 周一=0
    dt.setDate(dt.getDate() - wd);
    return dateKey(dt); // 用该周周一的日期做 key
  }

  /* 从赛事数据取某人的连胜（简化：joins[eventId].streakDays 为达标日数组） */
  function streakOf(g, eventId, form) {
    g = ensure(g);
    form = form || (function () {
      var ev = (g.events || []).filter(function (e) { return e.id === eventId; })[0];
      return ev ? (MECHANICS.streak.mapping[ev.type] || 'personal') : 'personal';
    })();
    if (form === 'none') return { form: 'none', current: 0, max: 0 };
    var j = g.joins[eventId] || {};
    var days = j.streakDays || [];
    var weekly = form === 'team';
    return computeStreak(form, days, {
      weekly: weekly,
      scheduledOnly: MECHANICS.streak.safeguards.scheduledDaysOnly,
    });
  }

  /* 里程道具：冻结（事前）/ 修复（事后）。只收里程，不收钱；有限额。
   * 里程流水从 g.mileageLog 里累加「可用里程」，本题简化：g.mileageBalance 为当前余额。 */
  function availableMileage(g) {
    g = ensure(g);
    if (typeof g.mileageBalance === 'number') return g.mileageBalance;
    var sum = 0;
    (g.mileageLog || []).forEach(function (r) { sum += num(r && r.delta); });
    return sum;
  }
  function consumeMileage(g, amount, reason) {
    g = ensure(g);
    var bal = availableMileage(g);
    if (bal < amount) return { ok: false, message: '里程不够，先去跑赛事', need: amount - bal };
    if (typeof g.mileageBalance === 'number') g.mileageBalance -= amount;
    else g.mileageLog.push({ at: Date.now(), delta: -amount, reason: reason });
    return { ok: true, balance: Math.max(0, bal - amount) };
  }
  function useStreakItem(g, eventId, kind, now) {
    g = ensure(g);
    var item = MECHANICS.streak.items[kind];
    if (!item) return { ok: false, message: '没有这个道具' };
    var st = g.streaks || (g.streaks = {});
    var rec = st[eventId] || (st[eventId] = { freezes: 0, repairs: 0, months: {} });
    var monthKey = dateKey(num(now, Date.now())).slice(0, 7);
    // 限额校验（事前可预期，报名时已告知）
    if (kind === 'freeze' && rec.freezes >= (item.maxPerEvent || 2))
      return { ok: false, message: '本期冻结次数用完了' };
    if (kind === 'repair' && (rec.months[monthKey] || 0) >= (item.maxPerMonth || 1))
      return { ok: false, message: '这个月的修复次数用完了' };
    var pay = consumeMileage(g, item.cost, '连胜' + item.name);
    if (!pay.ok) return pay;
    if (kind === 'freeze') rec.freezes++;
    else {
      rec.months[monthKey] = (rec.months[monthKey] || 0) + 1;
      // 修复成功 → 标记回流起点，补完承接链（徽记/重新出发/一周返还）才会触发
      rec.recoveredAt = num(now, Date.now());
      rec.recoveries = num(rec.recoveries) + 1;
      rec.relapseAfterRepair = false;
      rec.brokenAfterRecovery = false;
    }
    return {
      ok: true, kind: kind, name: item.name, left: { freeze: (item.maxPerEvent || 2) - (rec.freezes || 0), repair: (item.maxPerMonth || 1) - (rec.months[monthKey] || 0) },
      balance: pay.balance,
      line: kind === 'repair' ? BANTER.streakRecovered : BANTER.streakFreeze,
      badge: kind === 'repair' ? MECHANICS.streak.recovery.badge : null,
      offerRepair: false, // 补完当场不再诱导买更多
    };
  }
  function streakItemStatus(g, eventId, now) {
    g = ensure(g);
    var rec = (g.streaks || {})[eventId] || { freezes: 0, repairs: 0, months: {} };
    var monthKey = dateKey(num(now, Date.now())).slice(0, 7);
    var it = MECHANICS.streak.items;
    return {
      freezeLeft: Math.max(0, (it.freeze.maxPerEvent || 2) - (rec.freezes || 0)),
      repairLeft: Math.max(0, (it.repair.maxPerMonth || 1) - (rec.months[monthKey] || 0)),
      balance: availableMileage(g),
    };
  }

  /* 补完承接：断签回流闭环的最后一环（心疼→努力要靠正反馈接住，不能只靠怕再心疼）。
   * 三种情形：补完当天重新出发 / 一周没断给返还 / 又断别劝补。
   * 调用方在「修复成功」时调 markStreakRecovered，日常检查调 streakAftercare。 */
  function markStreakRecovered(g, eventId, now) {
    g = ensure(g);
    var st = g.streaks || (g.streaks = {});
    var rec = st[eventId] || (st[eventId] = { freezes: 0, repairs: 0, months: {} });
    rec.recoveredAt = num(now, Date.now());
    rec.recoveries = num(rec.recoveries) + 1;
    rec.relapseAfterRepair = false;
    return { ok: true, badge: MECHANICS.streak.recovery.badge, line: BANTER.streakRecovered };
  }
  function streakAftercare(g, eventId, now) {
    g = ensure(g);
    var rec = (g.streaks || {})[eventId];
    var ac = MECHANICS.streak.recovery.aftercare;
    if (!rec || !rec.recoveredAt) return { stage: 'none' };
    now = num(now, Date.now());
    var days = Math.floor((now - num(rec.recoveredAt)) / dayMs());
    // 又断：别再劝补，改「先歇歇」（避免反复买泥潭）
    if (rec.relapseAfterRepair) return { stage: 'relapse', line: BANTER.streakRelapse, offerRepair: false };
    if (rec.brokenAfterRecovery) {
      rec.relapseAfterRepair = true;
      return { stage: 'relapse', line: BANTER.streakRelapse, offerRepair: false };
    }
    // 补完当天：重新出发提示 + 徽记
    if (ac.sameDay.enabled && days === 0) {
      return { stage: 'sameDay', line: BANTER.streakRecovered, badge: MECHANICS.streak.recovery.badge, offerRepair: false };
    }
    // 补完后一周没断：小额返还 + 称号
    if (ac.oneWeek.enabled && days >= 7 && !rec.weekRewarded) {
      rec.weekRewarded = true;
      var back = 5; // 小额返还，强化「我挺过来了」，不是靠怕再心疼
      if (typeof g.mileageBalance === 'number') g.mileageBalance += back;
      else g.mileageLog.push({ at: now, delta: back, reason: '连胜修复后一周未断' });
      return { stage: 'oneWeek', line: BANTER.streakWeekKept, reward: back, title: '我挺过来了', offerRepair: false };
    }
    return { stage: 'ongoing', offerRepair: false };
  }
  /* 补完后又断：只标记，不弹「快买冻结」——绝不做断签诱导 */
  function markStreakRelapse(g, eventId) {
    g = ensure(g);
    var rec = (g.streaks || {})[eventId];
    if (rec && rec.recoveredAt) rec.brokenAfterRecovery = true;
    return { ok: true };
  }

  /* 连胜奖励：只奖里程碑/纪录，不按天发钱。
   * 里程碑一次性不可重复（已发记在 g.streakRewards[eventId][days]）；
   * 破纪录只认那一刻（g.streakRecords[eventId] 存历史最高）。
   * 共享连胜：里程碑各自独立计算，共享只影响共同成就徽记，不扣个人里程；
   * 团队连胜：只发总额，团长分配，平台不介入。 */
  function grantMile(g, amount, reason) {
    if (!amount) return;
    if (typeof g.mileageBalance === 'number') g.mileageBalance += amount;
    else g.mileageLog.push({ at: Date.now(), delta: amount, reason: reason });
  }
  function checkMilestones(g, eventId, streakMax, form, now) {
    g = ensure(g);
    form = form || 'personal';
    var rewards = g.streakRewards || (g.streakRewards = {});
    var got = rewards[eventId] || (rewards[eventId] = {});
    var list = MECHANICS.streak.rewards.milestones || [];
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var m = list[i];
      if (num(streakMax) < m.days || got[m.days]) continue;
      got[m.days] = { at: num(now, Date.now()), form: form };
      var granted = num(m.mile);
      /* 共享连胜：里程碑各自独立，个人里程照发；只额外记一个共同成就徽记，不影响个人里程 */
      if (form === 'shared') { got[m.days].sharedBadge = true; }
      /* 团队连胜：平台只发总额到团队池，团长分配，这里记总额不进个人余额 */
      if (form === 'team') { got[m.days].teamPool = granted; }
      else grantMile(g, granted, '连胜里程碑 ' + m.days + ' 天');
      out.push({ days: m.days, badge: m.badge, title: m.title || '', mile: granted, form: form });
    }
    return { ok: true, awarded: out, line: out.length ? (out[out.length - 1].days === 7 ? BANTER.streakDay7 : out[out.length - 1].days === 30 ? BANTER.streakDay30 : BANTER.streakRecord) : '' };
  }
  function checkRecord(g, eventId, streakMax, now) {
    g = ensure(g);
    var recs = g.streakRecords || (g.streakRecords = {});
    var prev = num(recs[eventId]);
    if (num(streakMax) <= prev) return { ok: true, isNew: false, max: prev };
    recs[eventId] = num(streakMax);
    var r = MECHANICS.streak.rewards.record;
    if (r.enabled && r.onlyOnNewRecord) grantMile(g, num(r.mile), '连胜破纪录');
    return { ok: true, isNew: true, max: num(streakMax), mile: num(r.mile), line: BANTER.streakRecord };
  }
  /* 补连胜的净账说明（写进规则）：补60 vs 30天给15，补是止损不是投资 */
  function repairNetNote() {
    var it = MECHANICS.streak.items;
    var m30 = (MECHANICS.streak.rewards.milestones || []).filter(function (m) { return m.days === 30; })[0];
    return {
      cost: num(it.repair.cost), mileBack: m30 ? num(m30.mile) : 0,
      rule: MECHANICS.streak.rewards.ruleText,
      line: BANTER.streakRepairMath,
    };
  }

  /* ---------------- 排行榜好友申请：只对公开者、点名次不人肉、四件套齐全 ----------------
   * 脱敏卡片只给昵称/名次/进度/徽章；真实姓名/联系方式/任务内容/精确时间戳一律不进前端。 */
  function leaderboardCard(join, profile, rank) {
    var R = MECHANICS.leaderboardFriendRequest;
    if (!join || join.rankVisible !== true) return null; // 隐身者不在榜上
    var p = obj(profile);
    return {
      uid: str(join.uid, ''),
      nickname: str(p.nickname || p.name || '匿名'),  // 只给昵称，不给真实姓名
      rank: num(rank),
      progress: join.progress ? { done: num(join.progress.done), target: num(join.progress.target) } : null,
      badges: (p.badges || []).slice(0, 5),
      canRequest: !!R.enabled && !!R.onlyPublic,
    };
    // 注意：realName / contact / taskContent / exactTimestamp 从不出现在返回里
  }
  function buildLeaderboard(ev, joins, profiles) {
    var rows = [];
    Object.keys(joins || {}).forEach(function (uid) {
      var c = leaderboardCard(joins[uid], (profiles || {})[uid], 0);
      if (c) rows.push(c);
    });
    rows.sort(function (a, b) { return (b.progress && b.progress.done || 0) - (a.progress && a.progress.done || 0); });
    rows.forEach(function (c, i) { c.rank = i + 1; });
    return rows; // 只有公开者，隐身者不在榜上
  }
  function sendFriendRequest(g, from, to, now) {
    g = ensure(g);
    var R = MECHANICS.leaderboardFriendRequest;
    if (!R.enabled) return { ok: false, message: '好友申请未开放' };
    var reqs = g.friendRequests || (g.friendRequests = []);
    var blocks = g.friendBlocks || (g.friendBlocks = {});
    var settings = g.friendSettings || (g.friendSettings = {});
    now = num(now, Date.now());
    // 对方 optOut：默认开启接收，但用户可关
    var targetSetting = settings[to];
    if (targetSetting && targetSetting.acceptFriendRequests === false)
      return { ok: false, message: '对方设置了不接受赛事好友申请' };
    // 永久拉黑
    if (blocks[to] && (blocks[to][from] || blocks[to]['*'])) return { ok: false, message: '无法发送' };
    // 冷却：被忽略/拒绝后 30 天不能再发
    var cooldownMs = num(R.limits.cooldownDays) * dayMs();
    var last = reqs.filter(function (r) { return r.from === from && r.to === to && (r.status === 'ignored' || r.status === 'declined'); }).sort(function (a, b) { return num(b.at) - num(a.at); })[0];
    if (last && now - num(last.at) < cooldownMs) return { ok: false, message: '冷却期内，暂时不能再次发送' };
    // 限频：每人每天最多 N 条
    var today = dateKey(now);
    var sentToday = reqs.filter(function (r) { return r.from === from && dateKey(r.at) === today; }).length;
    if (sentToday >= num(R.limits.perDay, 8)) return { ok: false, message: '今天的申请次数用完了，明天再来' };
    // 重复待处理
    var pending = reqs.filter(function (r) { return r.from === from && r.to === to && r.status === 'pending'; })[0];
    if (pending) return { ok: false, message: '已发过申请，等对方回应' };
    var req = {
      id: uid('fr'), from: str(from), to: str(to), at: now, status: 'pending',
      context: str(R.context.hintText).replace('X', '本期'), // 只带「我们在本期月赛同场」，不带名次成绩
      includeRank: false, includeScore: false,
    };
    reqs.push(req);
    return { ok: true, request: req, publicStatus: '未响应' };
  }
  function respondFriendRequest(g, reqId, action, now) {
    g = ensure(g);
    var reqs = g.friendRequests || [];
    var req = reqs.filter(function (r) { return r.id === reqId; })[0];
    if (!req) return { ok: false, message: '申请不存在' };
    if (req.status !== 'pending') return { ok: false, message: '已处理过' };
    if (['accepted', 'ignored', 'declined', 'blocked'].indexOf(action) < 0) return { ok: false, message: '无效操作' };
    req.status = action;
    req.respondedAt = num(now, Date.now());
    if (action === 'blocked') {
      var blocks = g.friendBlocks || (g.friendBlocks = {});
      blocks[req.to] = blocks[req.to] || {};
      blocks[req.to][req.from] = true; // 拉黑发送方，永久不可再发
    }
    // 拒绝/忽略对外只显示「未响应」，不通知发送方被拒绝；不显示「谁看过我」
    return {
      ok: true, status: action,
      publicStatus: (action === 'accepted') ? '已是好友' : '未响应',
      notifySender: action === 'accepted', // 只有接受才通知；拒绝静默
    };
  }
  function setFriendRequestOptOut(g, uidVal, accept) {
    g = ensure(g);
    var settings = g.friendSettings || (g.friendSettings = {});
    settings[uidVal] = settings[uidVal] || {};
    settings[uidVal].acceptFriendRequests = !!accept;
    return { ok: true, accept: !!accept };
  }
  function friendRequestInbox(g, toUid) {
    g = ensure(g);
    return (g.friendRequests || []).filter(function (r) { return r.to === toUid; }).map(function (r) {
      return {
        id: r.id, from: r.from, at: r.at, context: r.context,
        status: r.status === 'accepted' ? 'accepted' : (r.status === 'pending' ? '未响应' : '未响应'),
      };
    });
  }

  /* ---------------- 赛题模板沉淀（Habitica / Notion / Anki） ---------------- */
  function saveTemplate(g, tpl) {
    g = ensure(g); tpl = obj(tpl);
    var t = { id: str(tpl.id, uid('tpl')), name: str(tpl.name, '未命名模板'), type: str(tpl.type, 'team'), tasks: arr(tpl.tasks).map(normalizeTask), author: str(tpl.author, 'me'), uses: 0 };
    g.templates.push(t);
    return { ok: true, template: t };
  }
  function useTemplate(g, id) {
    g = ensure(g);
    var t = g.templates.filter(function (x) { return x.id === id; })[0];
    if (!t) return { ok: false, message: '模板不存在' };
    t.uses = num(t.uses) + 1;
    return { ok: true, tasks: clone(t.tasks), name: t.name };
  }

  /* ---------------- 涉考赛事：考前 2 天自动暂停，不发提醒（第四节特别条款） ---------------- */
  function isExamPaused(ev, now) {
    ev = obj(ev); now = num(now, Date.now());
    return ev.type === 'theme' && /高考|考研|期末/.test(str(ev.name)) && (num(ev.startAt) - now <= 2 * dayMs());
  }

  /* ---------------- 赛事状态推进（按当前时间） ---------------- */
  function refreshStatus(ev, now) {
    ev = obj(ev); now = num(now, Date.now());
    if (ev.status === 'ended') return ev;
    if (now >= num(ev.endAt)) ev.status = 'ended';
    else if (now >= num(ev.startAt)) ev.status = 'running';
    else if (now >= num(ev.enrollStartAt)) ev.status = 'open';
    else ev.status = 'upcoming';
    return ev;
  }

  return {
    TYPES: TYPES, TYPE_KEYS: TYPE_KEYS, RELATIONS: RELATIONS, MECHANICS: MECHANICS,
    TIERS: TIERS, TIER_KEYS: TIER_KEYS, METALS: METALS,
    MILEAGE: MILEAGE, MILE_CAP: MILE_CAP, THEME_SLOTS: THEME_SLOTS, OFFICIAL_TASKS: OFFICIAL_TASKS,
    BANTER: BANTER, defaultGauntlet: defaultGauntlet, ensure: ensure,
    createEvent: createEvent, normalizeTask: normalizeTask,
    canEnroll: canEnroll, enroll: enroll, quit: quit, setRankVisible: setRankVisible,
    judge: judge, settle: settle, leaderboard: leaderboard,
    learningCandidates: learningCandidates, draftFromSchedule: draftFromSchedule,
    segmentBoard: segmentBoard, saveWriteup: saveWriteup, getWriteup: getWriteup,
    computeStreak: computeStreak, streakOf: streakOf, weekKey: weekKey,
    availableMileage: availableMileage, useStreakItem: useStreakItem, streakItemStatus: streakItemStatus,
    markStreakRecovered: markStreakRecovered, streakAftercare: streakAftercare, markStreakRelapse: markStreakRelapse,
    checkMilestones: checkMilestones, checkRecord: checkRecord, repairNetNote: repairNetNote,
    leaderboardCard: leaderboardCard, buildLeaderboard: buildLeaderboard,
    sendFriendRequest: sendFriendRequest, respondFriendRequest: respondFriendRequest,
    setFriendRequestOptOut: setFriendRequestOptOut, friendRequestInbox: friendRequestInbox,
    saveTemplate: saveTemplate, useTemplate: useTemplate,
    isExamPaused: isExamPaused, refreshStatus: refreshStatus,
    uid: uid, dateKey: dateKey, dayMs: dayMs,
  };
});

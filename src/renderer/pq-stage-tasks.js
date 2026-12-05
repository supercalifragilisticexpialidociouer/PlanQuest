/* pq-stage-tasks.js —— 阶段任务面板 + 里程经济规则（双端 UMD 同源，无 DOM）
 *
 * 「阶段任务」是和周期性「计划」并存的独立实体：一次性、绑定具体日期、
 * 有 待办/进行中/已完成 三态。它不是提醒计划，打卡规则也不共用。
 *
 * 硬规则（产品口径，改之前先看测试）：
 *  1. 里程就是界面上的积分。允许为负——负了按全局规则联动名单（见 mileageTransition）。
 *  2. 收费项只有三个：删任务 -10、清空(单日/多日) 每个任务 -10、
 *     描述里出现白名单软件（创建时，或编辑时新增）-10。
 *  3. 免费项：标记完成、复制、拖拽改日期、筛选排序、跳转导航、开/关弹窗、
 *     添加不含白名单词条的任务、编辑但未新增白名单词条。
 *  4. 编辑任何已存在的任务都要过守护密码——哪怕一个字没改。
 *  5. 白名单检测和守护模式共用同一份列表：whitelist 参数由调用方从 guardian 取。
 *     「新增」以编辑前描述为基准，原来就有的词条不重复收费。
 *  6. 热力图只看当日任务数：0 白 / 1-3 浅 / 4-7 中 / 8+ 深。
 *
 * 供 src/main.js（桌面主进程）与 web/core/pq-core.js（Web/安卓）共用。
 */
(function (root, factory) {
  var mod = factory();
  if (typeof module === 'object' && module.exports) module.exports = mod;
  if (root) root.PQStageTasks = mod;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  'use strict';

  /* ---------------- 常量 ---------------- */
  var COST = Object.freeze({
    deleteTask: 10,       // 删除单个任务
    clearPerTask: 10,     // 清空：每个任务
    whitelist: 10,        // 描述含白名单词条
    create: 0,            // 创建（不含白名单）
    complete: 0,          // 标记完成
    copy: 0,              // 复制
    drag: 0,              // 拖拽改日期
    filter: 0,            // 筛选/排序
    navigate: 0,          // 跳转导航
    openModal: 0,         // 开关弹窗
    edit: 0,              // 编辑但未新增白名单
  });
  var DEFAULT_REWARD = 10;  // 完成任务到账里程（无独立字段时）
  var STATUS = Object.freeze({ todo: 'todo', doing: 'doing', done: 'done' });
  var STATUS_LABEL = Object.freeze({ todo: '待办', doing: '进行中', done: '已完成' });
  var MAX_TITLE = 50;
  var MAX_DESC = 200;

  /* ---------------- 基础工具 ---------------- */
  function num(v, d) { var n = Number(v); return isFinite(n) ? n : (d || 0); }
  function str(v) { return v == null ? '' : String(v); }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  /* 程序名归一：大小写/扩展名/空格不影响比对，和 guardian 的 normName 同规则 */
  function normName(s) {
    return str(s).toLowerCase().replace(/\.exe$/, '').trim();
  }

  /* 日期统一成 YYYY-MM-DD。接受 Date / 时间戳 / 各种字符串 */
  function dateKeyOf(v) {
    if (v instanceof Date) {
      if (isNaN(v.getTime())) return '';
      return v.getFullYear() + '-' + pad2(v.getMonth() + 1) + '-' + pad2(v.getDate());
    }
    var s = str(v).trim();
    if (!s) return '';
    if (/^\d+$/.test(s)) return dateKeyOf(new Date(Number(s)));
    var m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
    if (!m) return '';
    return m[1] + '-' + pad2(Number(m[2])) + '-' + pad2(Number(m[3]));
  }

  /* 日期选择器：YYYY-MM-DD 或 YYYY年MM月DD日，非法日期返回 ok:false */
  function parseDateInput(s) {
    var t = str(s).trim();
    var m = t.match(/^(\d{4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})\s*日?$/);
    if (!m) return { ok: false, error: '请输入有效日期', key: '' };
    var y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return { ok: false, error: '请输入有效日期', key: '' };
    var dt = new Date(y, mo - 1, d);
    if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) {
      return { ok: false, error: '请输入有效日期', key: '' };
    }
    return { ok: true, key: dateKeyOf(dt), date: dt };
  }

  function shiftDate(key, days) {
    var k = dateKeyOf(key);
    if (!k) return '';
    var p = k.split('-');
    var dt = new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
    dt.setDate(dt.getDate() + num(days, 0));
    return dateKeyOf(dt);
  }

  /* 日期范围（含两端），用于多日弹窗；顺序颠倒也能用 */
  function rangeKeys(from, to) {
    var a = dateKeyOf(from), b = dateKeyOf(to);
    if (!a || !b) return [];
    if (a > b) { var t = a; a = b; b = t; }
    var out = [], cur = a, guard = 0;
    while (cur && cur <= b && guard++ < 3660) {
      out.push(cur);
      cur = shiftDate(cur, 1);
    }
    return out;
  }

  function weekdayOf(key) {
    var k = dateKeyOf(key);
    if (!k) return '';
    var p = k.split('-');
    return ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'][
      new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2])).getDay()
    ];
  }

  function isFuture(key, now) {
    var k = dateKeyOf(key);
    return !!k && k > dateKeyOf(now == null ? Date.now() : now);
  }

  /* ---------------- 白名单检测 ----------------
   * 检测「描述文本里出现了哪些白名单软件名」。大小写、.exe、空格都归一。
   * 用 includes 而不是词边界：中文描述里「打开微信摸鱼」也应命中「微信」。
   */
  function detectWhitelist(text, whitelist) {
    var t = str(text).toLowerCase();
    var hits = [];
    var list = Array.isArray(whitelist) ? whitelist : [];
    for (var i = 0; i < list.length; i++) {
      var name = normName(list[i]);
      if (name && t.indexOf(name) !== -1 && hits.indexOf(name) === -1) hits.push(name);
    }
    return hits;
  }

  /* 编辑时「新增」的命中：编辑前描述里已有的不算，避免重复收费 */
  function newWhitelistHits(oldText, newText, whitelist) {
    var before = detectWhitelist(oldText, whitelist);
    var after = detectWhitelist(newText, whitelist);
    return after.filter(function (x) { return before.indexOf(x) === -1; });
  }

  /* ---------------- 任务实体 ---------------- */
  function makeId() {
    return 'st-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
  }

  function normalize(payload, base) {
    var b = base || {};
    var t = {
      id: str(b.id || (payload && payload.id) || makeId()),
      title: str(payload && payload.title != null ? payload.title : b.title).trim().slice(0, MAX_TITLE),
      desc: str(payload && payload.desc != null ? payload.desc : b.desc).trim().slice(0, MAX_DESC),
      date: dateKeyOf(payload && payload.date != null ? payload.date : b.date) || dateKeyOf(Date.now()),
      status: STATUS[str(payload && payload.status != null ? payload.status : b.status)] ? str(payload.status != null ? payload.status : b.status) : STATUS.todo,
      tags: Array.isArray(payload && payload.tags) ? payload.tags.map(str).filter(Boolean).slice(0, 12)
        : (Array.isArray(b.tags) ? b.tags.slice() : []),
      whitelistHits: Array.isArray(b.whitelistHits) ? b.whitelistHits.slice() : [],
      spent: num(payload && payload.spent != null ? payload.spent : (b.spent != null ? b.spent : 0), 0),
      reward: num(payload && payload.reward != null ? payload.reward : (b.reward != null ? b.reward : DEFAULT_REWARD), DEFAULT_REWARD),
      createdAt: num(b.createdAt, Date.now()),
      doneAt: num(payload && payload.doneAt != null ? payload.doneAt : (b.doneAt != null ? b.doneAt : 0), 0),
    };
    if (!t.title) t.title = '未命名任务';
    return t;
  }

  /* 创建任务：返回任务和本次扣费。含白名单 → 10；否则免费。 */
  function createTask(payload, whitelist) {
    var hits = detectWhitelist(payload && payload.desc, whitelist);
    var task = normalize(payload, null);
    task.whitelistHits = hits;
    task.spent = hits.length ? COST.whitelist : COST.create;
    task.createdAt = Date.now();
    return {
      ok: true,
      task: task,
      deduction: task.spent,
      hits: hits,
      reason: hits.length ? '创建任务含白名单词条：' + hits.join('、') : '创建任务（不含白名单词条）免费',
    };
  }

  /* 编辑任务：无论是否改动都要过守护密码（校验由主进程做，这里只标记 needPassword）。
   * 只有「新增」白名单词条才收 10，且同一批新增只收一次。 */
  function editTask(old, patch, whitelist) {
    if (!old || !old.id) return { ok: false, reason: '任务不存在' };
    var oldDesc = old.desc || '';
    var newDesc = patch && patch.desc != null ? str(patch.desc) : oldDesc;
    var added = newWhitelistHits(oldDesc, newDesc, whitelist);
    var task = normalize(patch || {}, old);
    task.desc = newDesc.slice(0, MAX_DESC);
    task.whitelistHits = detectWhitelist(task.desc, whitelist);
    task.spent = num(old.spent, 0) + (added.length ? COST.whitelist : 0);
    return {
      ok: true,
      task: task,
      deduction: added.length ? COST.whitelist : COST.edit,
      added: added,
      needPassword: true,
      reason: added.length ? '编辑新增白名单词条：' + added.join('、') : '编辑未新增白名单词条，免费（仍需守护密码）',
    };
  }

  /* 删除单个任务：固定 10。契约任务由调用方先拦，这里不认识契约。 */
  function deleteTask(task) {
    return { ok: !!task, deduction: task ? COST.deleteTask : 0, reason: '删除单个任务：10 里程' };
  }

  /* 清空：按任务数 × 10；空集合不收费 */
  function clearTasks(tasks) {
    var n = Array.isArray(tasks) ? tasks.length : 0;
    return { ok: n > 0, count: n, deduction: n * COST.clearPerTask, reason: '清空 ' + n + ' 个任务：' + (n * COST.clearPerTask) + ' 里程' };
  }

  /* 标记完成：免费；重复点完成不重复计收入 */
  function completeTask(task) {
    if (!task || task.status === STATUS.done) return { ok: false, deduction: 0, earned: 0, reason: '任务已完成' };
    return { ok: true, deduction: COST.complete, earned: num(task.reward, DEFAULT_REWARD), reason: '标记完成免费，到账 ' + num(task.reward, DEFAULT_REWARD) + ' 里程' };
  }

  /* 复制 / 拖拽改日期 / 筛选 / 跳转：全部免费 */
  function copyTask(task, whitelist) {
    if (!task) return { ok: false, deduction: 0 };
    var copy = normalize({ title: task.title, desc: task.desc, date: task.date, status: STATUS.todo, tags: task.tags, reward: task.reward }, null);
    var hits = detectWhitelist(copy.desc, whitelist);
    copy.whitelistHits = hits;
    copy.spent = hits.length ? COST.whitelist : COST.create;
    return { ok: true, task: copy, deduction: COST.copy, reason: '复制任务免费' };
  }

  function moveTask(task, toDate) {
    if (!task) return { ok: false, deduction: 0 };
    var next = normalize({ date: toDate }, task);
    return { ok: !!next.date, task: next, deduction: COST.drag, reason: '拖拽调整日期免费' };
  }

  /* ---------------- 分组 / 统计 / 热力图 ---------------- */
  function groupByDate(tasks) {
    var out = Object.create(null);
    var arr = Array.isArray(tasks) ? tasks : [];
    for (var i = 0; i < arr.length; i++) {
      var t = arr[i];
      if (!t) continue;
      var k = dateKeyOf(t.date);
      if (!k) continue;
      (out[k] || (out[k] = [])).push(t);
    }
    return out;
  }

  /* 单日收支：spent 累加创建/编辑扣费，earned 累加已完成任务奖励 */
  function dateStats(tasks, date) {
    var k = dateKeyOf(date);
    var list = (groupByDate(tasks))[k] || [];
    var spent = 0, earned = 0, done = 0;
    for (var i = 0; i < list.length; i++) {
      spent += num(list[i].spent, 0);
      if (list[i].status === STATUS.done) {
        done++;
        earned += num(list[i].reward, DEFAULT_REWARD);
      }
    }
    return { date: k, total: list.length, done: done, spent: spent, earned: earned, net: earned - spent };
  }

  /* 热力等级：白色=0、浅绿=1-3、中绿=4-7、深绿=8+ */
  function heatLevel(count) {
    var n = Math.max(0, Math.floor(num(count, 0)));
    if (n === 0) return 0;
    if (n <= 3) return 1;
    if (n <= 7) return 2;
    return 3;
  }

  function filterTasks(tasks, filter) {
    var f = filter || {};
    var arr = Array.isArray(tasks) ? tasks : [];
    var from = f.from ? dateKeyOf(f.from) : '';
    var to = f.to ? dateKeyOf(f.to) : '';
    var status = f.status || '';
    var wlOnly = !!f.whitelistOnly;
    return arr.filter(function (t) {
      if (!t) return false;
      var k = dateKeyOf(t.date);
      if (from && (!k || k < from)) return false;
      if (to && (!k || k > to)) return false;
      if (status && t.status !== status) return false;
      if (wlOnly && !(t.whitelistHits && t.whitelistHits.length)) return false;
      return true;
    });
  }

  function sortTasks(tasks, by) {
    var arr = (Array.isArray(tasks) ? tasks : []).slice();
    var key = by || 'date';
    arr.sort(function (a, b) {
      if (key === 'status') return String(a.status).localeCompare(String(b.status));
      return str(a.date).localeCompare(str(b.date)) || num(a.createdAt, 0) - num(b.createdAt, 0);
    });
    return arr;
  }

  /* ---------------- 里程联动 ----------------
   * 全局规则：任一操作把里程扣成负数 → 灰名单自动升黑名单、强制模式始终关闭；
   * 里程回到正数 → 黑名单降回灰名单。
   * 纯函数只判定「发生了什么」，真正的名单写入由主进程执行。
   */
  function mileageTransition(before, delta, earned) {
    var b = num(before, 0);
    var change = num(delta, 0) + num(earned, 0);
    var after = b - num(delta, 0) + num(earned, 0);
    var wasNeg = b < 0, nowNeg = after < 0;
    return {
      before: b,
      after: after,
      change: change,
      wentNegative: !wasNeg && nowNeg,
      recovered: wasNeg && !nowNeg,
      stillNegative: nowNeg,
      mode: !wasNeg && nowNeg ? 'escalate' : (wasNeg && !nowNeg ? 'restore' : (nowNeg ? 'stay' : 'ok')),
    };
  }

  /* 结算确认文案：里程不足也允许扣成负数，按钮文案要提前说明 */
  function clearConfirmText(tasks, dateLabel, currentMiles) {
    var c = clearTasks(tasks);
    var need = c.deduction;
    var left = num(currentMiles, 0) - need;
    var lines = [
      '确定要清空 ' + str(dateLabel) + ' 的所有任务吗？',
      '共 ' + c.count + ' 个任务，将扣除 ' + need + ' 里程',
      '当前里程：' + num(currentMiles, 0),
    ];
    if (left < 0) lines.push('里程不足（可扣成负数），仍可点击执行。');
    return { text: lines.join('\n'), count: c.count, deduction: need, insufficient: left < 0, left: left };
  }

  return {
    COST: COST, STATUS: STATUS, STATUS_LABEL: STATUS_LABEL,
    DEFAULT_REWARD: DEFAULT_REWARD, MAX_TITLE: MAX_TITLE, MAX_DESC: MAX_DESC,
    num: num, normName: normName, dateKeyOf: dateKeyOf, parseDateInput: parseDateInput,
    shiftDate: shiftDate, rangeKeys: rangeKeys, weekdayOf: weekdayOf, isFuture: isFuture,
    detectWhitelist: detectWhitelist, newWhitelistHits: newWhitelistHits,
    normalize: normalize, createTask: createTask, editTask: editTask,
    deleteTask: deleteTask, clearTasks: clearTasks, completeTask: completeTask,
    copyTask: copyTask, moveTask: moveTask,
    groupByDate: groupByDate, dateStats: dateStats, heatLevel: heatLevel,
    filterTasks: filterTasks, sortTasks: sortTasks,
    mileageTransition: mileageTransition, clearConfirmText: clearConfirmText,
  };
});

/* 阶段任务 IPC 冒烟测试：node dev-tests/test-stage-tasks-electron.js
 * 独立 userData 启动 Electron，通过 CDP 调 api.stage* 验证真实 IPC 全链路：
 * 创建/编辑扣费、守护密码、清空、完成得里程、负分名单升级与转正降级。
 */
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const PORT = 9231;
const UDATA = 'stage-' + Date.now().toString(36);
let child = null, ws = null, msgId = 0;
const pending = new Map();
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
function getJson(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let s = ''; res.on('data', (c) => (s += c)); res.on('end', () => { try { resolve(JSON.parse(s)); } catch (e) { resolve([]); } });
    }).on('error', reject);
  });
}
async function findPage() {
  for (let i = 0; i < 50; i++) {
    try {
      const list = await getJson(`http://127.0.0.1:${PORT}/json`);
      const page = list.find((t) => t.type === 'page' && /index\.html/i.test(t.url)) || list.find((t) => t.type === 'page');
      if (page) return page;
    } catch (_) {}
    await sleep(500);
  }
  throw new Error('CDP 页面未找到');
}
function connect(wsUrl) {
  return new Promise((resolve, reject) => {
    ws = new WebSocket(wsUrl);
    ws.onopen = () => resolve();
    ws.onerror = () => reject(new Error('WS 连接失败'));
    ws.onmessage = (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && pending.has(m.id)) {
        const { resolve: r, reject: j } = pending.get(m.id); pending.delete(m.id);
        m.error ? j(new Error(m.error.message)) : r(m.result);
      }
    };
  });
}
async function evalJs(expr, timeoutMs) {
  const id = ++msgId;
  let rejectFn = null;
  const p = new Promise((resolve, reject) => { rejectFn = reject; pending.set(id, { resolve, reject }); });
  ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression: expr, awaitPromise: true, returnByValue: true } }));
  const timer = setTimeout(() => { if (pending.has(id)) { pending.delete(id); rejectFn(new Error('eval 超时')); } }, timeoutMs || 30000);
  const r = await p; clearTimeout(timer);
  if (r.exceptionDetails) throw new Error('页面异常: ' + JSON.stringify(r.exceptionDetails.exception?.description || r.exceptionDetails.text));
  return r.result?.value;
}
let pass = 0, fail = 0;
function check(name, cond, extra) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra !== undefined ? '  → ' + JSON.stringify(extra).slice(0, 200) : ''}`);
  cond ? pass++ : fail++;
}

async function main() {
  const root = path.resolve(__dirname, '..');
  const udir = path.join(os.homedir(), 'AppData', 'Roaming', 'PlanQuest-' + UDATA);
  fs.rmSync(udir, { recursive: true, force: true });
  const electronBin = process.platform === 'win32'
    ? path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe')
    : path.join(root, 'node_modules', '.bin', 'electron');
  const childEnv = { ...process.env, PQ_USERDATA: UDATA, PQ_EYE_INT_MS: '3600000' };
  delete childEnv.ELECTRON_RUN_AS_NODE;
  child = spawn(electronBin, ['.', `--remote-debugging-port=${PORT}`], { cwd: root, env: childEnv, stdio: ['ignore', 'ignore', fs.openSync(path.join(__dirname, '..', '.stage-test-stderr.log'), 'w')] });
  try {
    const page = await findPage();
    await connect(page.webSocketDebuggerUrl);
    await sleep(2500);

    const apiOk = await evalJs(`typeof api.stageList + ',' + typeof api.stageCreate`);
    check('stage IPC 已暴露到渲染层', apiOk === 'function,function', apiOk);

    // 清空初始状态
    let v = await evalJs(`api.stageList()`);
    check('初始任务列表为空', v && v.tasks && v.tasks.length === 0, v && v.tasks && v.tasks.length);
    const startPoints = v.points;
    check('初始里程 > 0', startPoints > 0, startPoints);

    // 1. 创建（不含白名单）免费
    let r = await evalJs(`api.stageCreate({title:'写周报',desc:'认真写',date:'2026-12-05'})`);
    check('创建普通任务成功', r && r.ok === true, r);
    check('创建普通任务不扣里程', r && r.deducted === 0, r && r.deducted);
    check('里程未变', r && r.points === startPoints, r && r.points);

    // 2. 设置守护密码 + 白名单（白名单与守护模式共用同一份）
    const pw = await evalJs(`api.guardSetup({user:'测试用户',password:'pw123',hint:'1234',backupEmail:'a@b.com'})`);
    check('守护密码设置成功', pw && pw.ok === true, pw);
    const sl = await evalJs(`api.guardSetLists({lists:{whitelist:['微信'],graylist:['游戏厅'],blacklist:[]},password:'pw123'})`);
    check('白名单设置成功', sl && sl.ok !== false, sl);

    // 2b. 创建含白名单词条的任务 → 扣 10
    const wres = await evalJs(`api.stageCreate({title:'摸鱼',desc:'打开微信',date:'2026-12-05'})`);
    check('创建含白名单任务扣 10', wres && wres.deducted === 10, wres);

    // 3. 编辑需要守护密码
    const id1 = r.task.id;
    let ed = await evalJs(`api.stageEdit({id:'${id1}',desc:'改一下',password:'wrong'})`);
    check('编辑密码错误被拒', ed && ed.ok === false && ed.needPassword === true, ed);
    ed = await evalJs(`api.stageEdit({id:'${id1}',desc:'改一下',password:'pw123'})`);
    check('编辑密码正确通过', ed && ed.ok === true, ed);
    // 编辑新增白名单词条 → 再扣 10
    const edW = await evalJs(`api.stageEdit({id:'${id1}',desc:'写周报然后微信一下',password:'pw123'})`);
    check('编辑新增白名单扣 10', edW && edW.deducted === 10, edW);

    // 4. 标记完成得里程
    const beforeDone = edW.points;
    let dn = await evalJs(`api.stageComplete('${id1}')`);
    check('标记完成成功', dn && dn.ok === true, dn);
    check('完成到账里程', dn && dn.earned === 10 && dn.points === beforeDone + 10, dn);

    // 5. 复制免费
    let cp = await evalJs(`api.stageCopy('${id1}')`);
    check('复制免费', cp && cp.ok === true && cp.deducted === 0, cp);

    // 6. 拖拽改日期免费
    let mv = await evalJs(`api.stageMove('${id1}','2026-12-06')`);
    check('拖拽改日期免费且生效', mv && mv.ok === true && mv.task.date === '2026-12-06', mv);

    // 7. 热力图 / 统计接口
    const grp = await evalJs(`api.stageGroup()`);
    check('按日期分组可用', grp && typeof grp === 'object', Object.keys(grp || {}));
    const ht = await evalJs(`api.stageHeat('2026-12-06')`);
    check('热力图等级可用', ht && typeof ht.level === 'number', ht);

    // 8. 删除扣 10，并把里程压到负数 → 名单升级（连续创建多个任务再删）
    for (let i = 0; i < 12; i++) await evalJs(`api.stageCreate({title:'临时${i}',desc:'x',date:'2026-12-07'})`);
    let clearRes = await evalJs(`api.stageClear({date:'2026-12-07'})`);
    check('清空按任务数扣费', clearRes && clearRes.ok === true && clearRes.deducted === 120, clearRes);
    check('扣成负数', clearRes && clearRes.points < 0, clearRes && clearRes.points);
    check('触发名单升级', clearRes && clearRes.transition === 'escalate', clearRes && clearRes.transition);

    const st = await evalJs(`api.getState()`);
    check('强制模式被关闭', st && st.guard && st.guard.enabled === false, st && st.guard && st.guard.enabled);
    check('灰名单已并入黑名单', st && st.guard && st.guard.graylist.length === 0 && st.guard.blacklist.some(x=>String(x).includes("游戏厅")), st && st.guard && st.guard.blacklist);
    check('升级快照已记录', st && !!st.stageEscalation, !!st.stageEscalation);

    // 9. 完成足够任务把里程转正 → 名单降级
    for (let i = 0; i < 20; i++) {
      const cr = await evalJs(`api.stageCreate({title:'回血${i}',desc:'y',date:'2026-12-08'})`);
      await evalJs(`api.stageComplete('${cr.task.id}')`);
    }
    const after = await evalJs(`api.stageList()`);
    check('里程转正', after && after.points >= 0, after && after.points);
    const st2 = await evalJs(`api.getState()`);
    check('转正后快照清空', st2 && !st2.stageEscalation, st2 && st2.stageEscalation);

    console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  } finally {
    try { if (ws) ws.close(); } catch (_) {}
    try { if (child) child.kill(); } catch (_) {}
    await sleep(400);
    try { fs.rmSync(udir, { recursive: true, force: true }); } catch (_) {}
    if (fail) process.exitCode = 1;
  }
}
main().catch((e) => { console.error(e); process.exitCode = 1; });

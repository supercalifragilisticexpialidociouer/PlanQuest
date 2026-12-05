/* 护眼「重启后接回定时器」回归测试：node dev-tests/test-eyecare-reboot.js
 * 复现上个会话的 bug：启动时调用 startEyeCareTimer 因作用域错误失败（被 try/catch 吞掉），
 * 用户开着护眼重启软件后，到点永远不弹窗。本测试锁死这条路径。
 */
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const PORT = 9234;
const UDATA = 'ec-reboot-' + Date.now().toString(36);
let child = null, ws = null, id = 0;
const pending = new Map();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const UDIR = path.join(os.homedir(), 'AppData', 'Roaming', 'PlanQuest-' + UDATA);
const DATA_FILE = path.join(UDIR, 'data.json');

function getJson(u) { return new Promise((res, rej) => { http.get(u, (r) => { let s = ''; r.on('data', c => s += c); r.on('end', () => { try { res(JSON.parse(s)); } catch (e) { res([]); } }); }).on('error', rej); }); }
async function findPage() { for (let i = 0; i < 60; i++) { try { const l = await getJson(`http://127.0.0.1:${PORT}/json`); const p = l.find(t => t.type === 'page' && /index\.html/i.test(t.url)) || l.find(t => t.type === 'page'); if (p) return p; } catch (e) {} await sleep(500); } throw new Error('no page'); }
function conn(url) { return new Promise((res, rej) => { ws = new WebSocket(url); ws.onopen = () => res(); ws.onerror = () => rej(new Error('ws')); ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { const { resolve: r, reject: j } = pending.get(m.id); pending.delete(m.id); m.error ? j(new Error(m.error.message)) : r(m.result); } }; }); }
async function ev(expr) { const i = ++id; const p = new Promise((res, rej) => pending.set(i, { resolve: res, reject: rej })); ws.send(JSON.stringify({ id: i, method: 'Runtime.evaluate', params: { expression: expr, awaitPromise: true, returnByValue: true } })); const r = await p; if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails.exception?.description || r.exceptionDetails.text).slice(0, 200)); return r.result?.value; }
function start() {
  const root = path.resolve(__dirname, '..');
  const bin = path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe');
  const env = { ...process.env, PQ_USERDATA: UDATA, PQ_EYE_INT_MS: '30000' };
  delete env.ELECTRON_RUN_AS_NODE;
  return spawn(bin, ['.', `--remote-debugging-port=${PORT}`], { cwd: root, env, stdio: ['ignore', 'ignore', fs.openSync(path.join(__dirname, '..', '.ec-reboot-stderr.log'), 'a')] });
}
let pass = 0, fail = 0;
function check(name, cond, extra) { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra !== undefined ? '  → ' + JSON.stringify(extra).slice(0, 200) : ''}`); cond ? pass++ : fail++; }

async function main() {
  fs.rmSync(UDIR, { recursive: true, force: true });
  // ---- 第一次启动：开启护眼 ----
  child = start();
  try {
    const page = await findPage(); await conn(page.webSocketDebuggerUrl); await sleep(2500);
    const on = await ev(`api.eyeCareToggle({enabled:true})`);
    check('第一次启动开启护眼', on && on.ok, on);
    const st = await ev(`api.getState().then(s=>s.eyeCare)`);
    check('nextAt 已落盘', st && st.nextAt > 0, st);
  } finally {
    try { ws && ws.close(); } catch (e) {}
    try { child && child.kill(); } catch (e) {}
    ws = null; child = null;
    await sleep(600);
  }

  // 确认 data.json 里 enabled=true 且 nextAt 保留
  const disk = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  check('磁盘数据 enabled=true', disk.settings && disk.settings.eyeCare === true, disk.settings && disk.settings.eyeCare);
  check('磁盘数据 nextAt 保留', disk.settings && disk.settings.eyeCareNextAt > 0, disk.settings && disk.settings.eyeCareNextAt);

  // ---- 第二次启动：不操作，等定时器自己接回来并到点弹窗 ----
  child = start();
  try {
    const page = await findPage(); await conn(page.webSocketDebuggerUrl); await sleep(2500);
    const st2 = await ev(`api.getState().then(s=>s.eyeCare)`);
    check('重启后仍开启', st2 && st2.enabled === true, st2);

    // 等到点（30 秒节奏），最多等 40 秒
    let fired = null;
    for (let i = 0; i < 80; i++) {
      fired = await ev(`api.getState().then(s=>s.eyeCare)`);
      if (fired && (fired.phase === 'exercise' || fired.phase === 'rest')) break;
      await sleep(500);
    }
    check('重启后到点自动弹出（定时器接回成功）', fired && (fired.phase === 'exercise' || fired.phase === 'rest'), fired);
    await ev(`api.eyeCareToggle({enabled:false})`).catch(() => {});
  } finally {
    try { ws && ws.close(); } catch (e) {}
    try { child && child.kill(); } catch (e) {}
    await sleep(400);
    try { fs.rmSync(UDIR, { recursive: true, force: true }); } catch (e) {}
  }
  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  if (fail) process.exitCode = 1;
}
main().catch(e => { console.error(e); process.exitCode = 1; });

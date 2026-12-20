/* 冒烟测试：护眼模式在真实 Electron 里能弹窗、能进息屏、能预览
 * 用法：node dev-tests/test-eyecare-electron.js
 * 用极短节奏（工作 8s / 操 1.2s / 息屏 1s）跑完整链路，避免真的等 45 分钟。
 */
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const PORT = 9227;
const UDATA = 'eye-' + Date.now().toString(36);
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
async function targets() {
  try { return await getJson(`http://127.0.0.1:${PORT}/json`); } catch (_) { return []; }
}
async function findPage() {
  for (let i = 0; i < 60; i++) {
    const list = await targets();
    const page = list.find((t) => t.type === 'page' && /index\.html/i.test(t.url)) || list.find((t) => t.type === 'page');
    if (page) return page;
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
  if (r.exceptionDetails) throw new Error('页面异常: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
  return r.result?.value;
}
/* 连到护眼窗口（独立 target），用于确认页面和视频真的加载了 */
async function withEyePage(fn) {
  const list = await targets();
  const t = list.find((x) => x.type === 'page' && /eyecare\.html/i.test(x.url));
  if (!t) return null;
  let local = null, localId = 0;
  const out = await new Promise((resolve, reject) => {
    local = new WebSocket(t.webSocketDebuggerUrl);
    const timer = setTimeout(() => { try { local.close(); } catch (_) {} reject(new Error('护眼页连接超时')); }, 8000);
    local.onopen = async () => {
      clearTimeout(timer);
      try {
        const id = ++localId;
        const res = await new Promise((ok, no) => {
          const h = (ev) => {
            const m = JSON.parse(ev.data);
            if (m.id === id) { local.removeEventListener('message', h); m.error ? no(new Error(m.error.message)) : ok(m.result); }
          };
          local.addEventListener('message', h);
          local.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression: fn, awaitPromise: true, returnByValue: true } }));
        });
        resolve(res.result?.value);
      } catch (e) { reject(e); } finally { try { local.close(); } catch (_) {} }
    };
    local.onerror = () => { clearTimeout(timer); reject(new Error('护眼页 WS 失败')); };
  });
  return out;
}

let pass = 0, fail = 0;
function check(name, cond, extra) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra !== undefined ? '  → ' + JSON.stringify(extra).slice(0, 160) : ''}`);
  cond ? pass++ : fail++;
}

async function main() {
  const root = path.resolve(__dirname, '..');
  const udir = path.join(os.homedir(), 'AppData', 'Roaming', 'PlanQuest-' + UDATA);
  fs.rmSync(udir, { recursive: true, force: true });
  const electronBin = path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe');
  const env = {
    ...process.env,
    PQ_USERDATA: UDATA,
    PQ_EYE_INT_MS: '8000',
    PQ_EYE_EX_MS: '2200',
    PQ_EYE_REST_MS: '2200',
  };
  delete env.ELECTRON_RUN_AS_NODE;
  child = spawn(electronBin, ['.', `--remote-debugging-port=${PORT}`], {
    cwd: root, env,
    stdio: ['ignore', 'ignore', fs.openSync(path.join(root, '.eyecare-test-stderr.log'), 'w')],
  });

  const page = await findPage();
  await connect(page.webSocketDebuggerUrl);
  await sleep(1500);

  const st0 = await evalJs('api.eyeCareInfo()');
  check('初始未开启', st0 && st0.enabled === false, st0);

  const on = await evalJs('api.eyeCareToggle({ enabled: true })');
  check('开启成功并给出下次时间', !!(on && on.ok && on.eyeCare && on.eyeCare.nextAt > Date.now()), on);

  const info1 = await evalJs('api.eyeCareInfo()');
  check('下次触发 ≈ 8 秒后', info1 && info1.nextAt - Date.now() <= 8000 && info1.nextAt > Date.now(), {
    left: info1 && info1.nextAt - Date.now(),
  });

  // 等工作间隔到点 → 眼保健操
  await sleep(8600);
  const info2 = await evalJs('api.eyeCareInfo()');
  check('到点弹出眼保健操', info2 && info2.phase === 'exercise', info2);

  const eyePage = await withEyePage(`(() => {
    const v = document.getElementById('video');
    return {
      title: document.getElementById('title').textContent,
      cap: document.getElementById('cap').textContent,
      clock: document.getElementById('clock').textContent,
      hasVideo: !!v,
      videoReady: !!v && v.readyState >= 1,
      duration: v ? Math.round(v.duration || 0) : 0,
      skip: document.getElementById('skip').textContent
    };
  })()`);
  check('护眼页真的渲染出内容', !!(eyePage && /眼保健操/.test(eyePage.title)), eyePage);
  check('视频文件加载成功（不是空白/404）', !!(eyePage && eyePage.hasVideo && eyePage.videoReady && eyePage.duration > 0), eyePage);
  check('正式轮次的跳过按钮要求密码', !!(eyePage && /密码/.test(eyePage.skip)), eyePage && eyePage.skip);

  await sleep(2400);
  const info3 = await evalJs('api.eyeCareInfo()');
  check('操做完自动进入息屏', info3 && info3.phase === 'rest', info3);

  await sleep(2600);
  const info4 = await evalJs('api.eyeCareInfo()');
  check('息屏结束回到待机', info4 && !info4.phase, info4);
  check('息屏结束后重新排了下一轮', info4 && info4.nextAt > Date.now(), info4);

  // 预览：15 秒不够测？主进程用的是固定 15s；这里只验证能弹出 + 能无密码关闭
  const nextBefore = info4.nextAt;
  const pv = await evalJs('api.eyeCareTest()');
  check('预览入口可用', !!(pv && pv.ok && pv.preview), pv);
  await sleep(700);
  const pvPage = await withEyePage(`(() => ({
    phase: document.getElementById('title').textContent,
    skip: document.getElementById('skip').textContent,
    clock: document.getElementById('clock').textContent
  }))()`);
  check('预览页提示是预览且可直接关闭', !!(pvPage && /关闭预览/.test(pvPage.skip)), pvPage);
  const pvInfo = await evalJs('api.eyeCareInfo()');
  check('预览标记为 preview', !!(pvInfo && pvInfo.preview === true && pvInfo.phase === 'exercise'), pvInfo);
  const skipRes = await evalJs('api.eyeCareSkip({})');
  check('预览可以无密码关闭', !!(skipRes && skipRes.ok), skipRes);
  const pvEnd = await evalJs('api.eyeCareInfo()');
  check('预览没有打乱正式排程', !!(pvEnd && !pvEnd.phase && pvEnd.nextAt === nextBefore), {
    before: nextBefore, after: pvEnd && pvEnd.nextAt,
  });

  const off = await evalJs('api.eyeCareToggle({ enabled: false })');
  check('可以关闭护眼', !!(off && off.ok && off.eyeCare && off.eyeCare.enabled === false), off);

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
}

main()
  .catch((e) => { console.log('FAIL  运行异常 → ' + (e && e.message)); fail++; })
  .finally(async () => {
    try { if (ws) ws.close(); } catch (_) {}
    try { if (child) child.kill(); } catch (_) {}
    await sleep(500);
    try { process.exit(fail ? 1 : 0); } catch (_) {}
  });

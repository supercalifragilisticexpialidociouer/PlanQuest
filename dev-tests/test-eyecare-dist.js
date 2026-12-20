/* 打包版冒烟：绿色包里的护眼页 + 视频真的能加载（防止再出现「页面没打进包」）
 * 用法：node dev-tests/test-eyecare-dist.js
 * 前提：dist/PlanQuest-win64 已经 sync 过。
 */
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const PORT = 9228;
const UDATA = 'eyedist-' + Date.now().toString(36);
const ROOT = path.resolve(__dirname, '..');
const APP_DIR = path.join(ROOT, 'dist', 'PlanQuest-win64');
let child = null, ws = null, msgId = 0;
const pending = new Map();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function getJson(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let s = ''; res.on('data', (c) => (s += c)); res.on('end', () => { try { resolve(JSON.parse(s)); } catch (_) { resolve([]); } });
    }).on('error', reject);
  });
}
async function listTargets() { try { return await getJson(`http://127.0.0.1:${PORT}/json`); } catch (_) { return []; } }

function connect(url) {
  return new Promise((resolve, reject) => {
    ws = new WebSocket(url);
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
async function evalMain(expr, ms) {
  const id = ++msgId;
  let rej = null;
  const p = new Promise((resolve, reject) => { rej = reject; pending.set(id, { resolve, reject }); });
  ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression: expr, awaitPromise: true, returnByValue: true } }));
  const timer = setTimeout(() => { if (pending.has(id)) { pending.delete(id); rej(new Error('eval 超时')); } }, ms || 30000);
  const r = await p; clearTimeout(timer);
  if (r.exceptionDetails) throw new Error('页面异常: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
  return r.result?.value;
}

let pass = 0, fail = 0;
function check(name, cond, extra) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra !== undefined ? '  → ' + JSON.stringify(extra).slice(0, 200) : ''}`);
  cond ? pass++ : fail++;
}

async function main() {
  if (!fs.existsSync(path.join(APP_DIR, 'PlanQuest.exe'))) throw new Error('缺少 dist 绿色包');
  for (const rel of ['resources/app/src/renderer/eyecare.html', 'resources/app/src/renderer/eyecare.js',
    'resources/app/src/renderer/assets/eyecare.mp4', 'resources/app/src/pq-eyecare.js']) {
    check('包内存在 ' + rel, fs.existsSync(path.join(APP_DIR, rel)));
  }

  const env = { ...process.env, PQ_USERDATA: UDATA, PQ_EYE_INT_MS: '60000' };
  delete env.ELECTRON_RUN_AS_NODE;
  child = spawn(path.join(APP_DIR, 'PlanQuest.exe'), [`--remote-debugging-port=${PORT}`], {
    cwd: APP_DIR, env,
    stdio: ['ignore', 'ignore', fs.openSync(path.join(ROOT, '.eyecare-dist-stderr.log'), 'w')],
  });

  let page = null;
  for (let i = 0; i < 60 && !page; i++) {
    const list = await listTargets();
    page = list.find((t) => t.type === 'page' && /index\.html/i.test(t.url)) || list.find((t) => t.type === 'page');
    if (!page) await sleep(500);
  }
  if (!page) throw new Error('打包版页面未起来');
  await connect(page.webSocketDebuggerUrl);
  await sleep(1200);

  const r = await evalMain('api.eyeCareTest()');
  check('打包版能打开护眼预览', !!(r && r.ok && r.preview), r);
  await sleep(900);

  const list = await listTargets();
  const eye = list.find((t) => t.type === 'page' && /eyecare\.html/i.test(t.url));
  check('护眼窗口已加载 eyecare.html', !!eye, list.map((t) => t.url).slice(0, 4));

  if (eye) {
    const out = await new Promise((resolve, reject) => {
      const local = new WebSocket(eye.webSocketDebuggerUrl);
      const timer = setTimeout(() => { try { local.close(); } catch (_) {} reject(new Error('连接护眼页超时')); }, 8000);
      local.onopen = () => {
        const id = 1;
        const h = (ev) => {
          const m = JSON.parse(ev.data);
          if (m.id !== id) return;
          clearTimeout(timer);
          local.removeEventListener('message', h);
          try { local.close(); } catch (_) {}
          m.error ? reject(new Error(m.error.message)) : resolve(m.result.result?.value);
        };
        local.addEventListener('message', h);
        local.send(JSON.stringify({
          id, method: 'Runtime.evaluate',
          params: {
            expression: `(() => { const v = document.getElementById('video'); return { title: document.getElementById('title').textContent, ready: !!v && v.readyState >= 1, duration: v ? Math.round(v.duration || 0) : 0, skip: document.getElementById('skip').textContent }; })()`,
            awaitPromise: true, returnByValue: true,
          },
        }));
      };
      local.onerror = () => { clearTimeout(timer); reject(new Error('护眼页 WS 失败')); };
    });
    check('打包版护眼页渲染正常', !!(out && /眼保健操/.test(out.title)), out);
    check('打包版视频能播（不是缺文件）', !!(out && out.ready && out.duration > 0), out);
  }

  await evalMain('api.eyeCareSkip({})').catch(() => {});
  await sleep(400);
}

main()
  .catch((e) => { console.log('FAIL  运行异常 → ' + (e && e.message)); fail++; })
  .finally(async () => {
    try { if (ws) ws.close(); } catch (_) {}
    try { if (child) child.kill(); } catch (_) {}
    await sleep(600);
    console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
    process.exit(fail ? 1 : 0);
  });

/* 阶段任务 UI 冒烟：node dev-tests/test-stage-ui-cdp.js
 * 启动 Electron → CDP 切到「阶段」视图 → 验证五模块 DOM 齐全、无异常、可交互。
 */
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const PORT = 9232;
const UDATA = 'stageui-' + Date.now().toString(36);
let child = null, ws = null, msgId = 0;
const pending = new Map();
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
function getJson(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => { let s = ''; res.on('data', (c) => (s += c)); res.on('end', () => { try { resolve(JSON.parse(s)); } catch (e) { resolve([]); } }); }).on('error', reject);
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
      if (m.id && pending.has(m.id)) { const { resolve: r, reject: j } = pending.get(m.id); pending.delete(m.id); m.error ? j(new Error(m.error.message)) : r(m.result); }
      if (m.method === 'Runtime.exceptionThrown') console.log('PAGE EXCEPTION:', JSON.stringify(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text).slice(0, 300));
    };
  });
}
async function evalJs(expr, timeoutMs) {
  const id = ++msgId; let rejectFn = null;
  const p = new Promise((resolve, reject) => { rejectFn = reject; pending.set(id, { resolve, reject }); });
  ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression: expr, awaitPromise: true, returnByValue: true } }));
  const timer = setTimeout(() => { if (pending.has(id)) { pending.delete(id); rejectFn(new Error('eval 超时')); } }, timeoutMs || 30000);
  const r = await p; clearTimeout(timer);
  if (r.exceptionDetails) throw new Error('页面异常: ' + JSON.stringify(r.exceptionDetails.exception?.description || r.exceptionDetails.text).slice(0, 300));
  return r.result?.value;
}
let pass = 0, fail = 0;
function check(name, cond, extra) { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra !== undefined ? '  → ' + JSON.stringify(extra).slice(0, 200) : ''}`); cond ? pass++ : fail++; }

async function main() {
  const root = path.resolve(__dirname, '..');
  const udir = path.join(os.homedir(), 'AppData', 'Roaming', 'PlanQuest-' + UDATA);
  fs.rmSync(udir, { recursive: true, force: true });
  const electronBin = process.platform === 'win32'
    ? path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe')
    : path.join(root, 'node_modules', '.bin', 'electron');
  const childEnv = { ...process.env, PQ_USERDATA: UDATA, PQ_EYE_INT_MS: '3600000' };
  delete childEnv.ELECTRON_RUN_AS_NODE;
  child = spawn(electronBin, ['.', `--remote-debugging-port=${PORT}`], { cwd: root, env: childEnv, stdio: ['ignore', 'ignore', fs.openSync(path.join(__dirname, '..', '.stageui-test-stderr.log'), 'w')] });
  try {
    const page = await findPage();
    await connect(page.webSocketDebuggerUrl);
    await sleep(2500);
    await evalJs(`Runtime.enable && 0`).catch(() => {});

    // 模块加载
    const mods = await evalJs(`[typeof window.PQStageTasks, typeof window.PQStageUI, !!document.querySelector('[data-view=stage]')].join(',')`);
    check('阶段模块与导航已加载', mods === 'object,object,true', mods);

    // 切到阶段视图
    const switched = await evalJs(`(()=>{ const b=document.querySelector('[data-view=stage]'); if(!b) return false; b.click(); return true; })()`);
    check('点击阶段导航', switched === true);
    await sleep(600);

    const dom = await evalJs(`(()=>{
      const v=document.querySelector('#view');
      return {
        panel: !!v.querySelector('.st-panel'),
        calendar: !!v.querySelector('.st-cal'),
        heatcells: v.querySelectorAll('.st-cell').length,
        nav: !!v.querySelector('[data-nav=today]'),
        jump: !!v.querySelector('#st-date-input'),
        filter: !!v.querySelector('.st-filter'),
        top: !!v.querySelector('.st-top'),
        newBtn: !!v.querySelector('[data-op=new]'),
        text: (v.innerText||'').slice(0,60)
      };
    })()`);
    check('模块一 阶段任务面板', dom.panel === true, dom.panel);
    check('模块二 日历热力图（含格子）', dom.calendar === true && dom.heatcells > 0, dom.heatcells);
    check('模块五 跳转导航 + 日期选择器 + 今日', dom.nav === true && dom.jump === true, dom);
    check('顶部统计栏', dom.top === true);
    check('筛选栏（免费项）', dom.filter === true);
    check('新建任务入口', dom.newBtn === true);

    // 新建任务弹窗（模块四）
    await evalJs(`document.querySelector('[data-op=new]').click()`);
    await sleep(200);
    const editor = await evalJs(`(()=>{ const m=document.querySelector('#st-edit-mask'); return m && {title:!!m.querySelector('#st-f-title'),desc:!!m.querySelector('#st-f-desc'),date:!!m.querySelector('#st-f-date'),status:!!m.querySelector('#st-f-status')}; })()`);
    check('模块四 编辑表单字段齐全', editor && editor.title && editor.desc && editor.date && editor.status, editor);
    // 关闭
    await evalJs(`(()=>{ const b=document.querySelector('#st-edit-mask [data-fe=cancel]'); if(b) b.click(); })()`);
    await sleep(150);

    // 单日弹窗（模块三）：点一个日期格
    await evalJs(`(()=>{ const c=document.querySelector('.st-cell:not(.out)'); if(c) c.click(); })()`);
    await sleep(200);
    const dayModal = await evalJs(`(()=>{ const m=document.querySelector('#st-day-mask'); return m && {close:!!m.querySelector('[data-md=close]'),add:!!m.querySelector('[data-md=add]'),clear:!!m.querySelector('[data-md=clear]')}; })()`);
    check('模块三 单日弹窗操作栏', dayModal && dayModal.close && dayModal.add && dayModal.clear, dayModal);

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

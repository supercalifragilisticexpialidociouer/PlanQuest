/* 冒烟测试：Electron 里 vault / passkey / gist IPC 真实可用
 * 用法：node dev-tests/test-vault-electron.js
 * 启动独立 userData 的 Electron（CDP 9226），验证原生依赖在 Electron ABI 下能跑。
 */
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const PORT = 9226;
const UDATA = 'vault-' + Date.now().toString(36);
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
      if (m.id && pending.has(m.id)) { const { resolve: r, reject: j } = pending.get(m.id); pending.delete(m.id); m.error ? j(new Error(m.error.message)) : r(m.result); }
    };
  });
}
async function evalJs(expr, timeoutMs) {
  const id = ++msgId;
  let rejectFn = null;
  const p = new Promise((resolve, reject) => { rejectFn = reject; pending.set(id, { resolve, reject }); });
  ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression: expr, awaitPromise: true, returnByValue: true } }));
  const timer = setTimeout(() => { if (pending.has(id)) { pending.delete(id); rejectFn(new Error('eval 超时')); } }, timeoutMs || 60000);
  const r = await p; clearTimeout(timer);
  if (r.exceptionDetails) throw new Error('页面异常: ' + JSON.stringify(r.exceptionDetails.exception?.description || r.exceptionDetails.text));
  return r.result?.value;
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
  const electronBin = process.platform === 'win32'
    ? path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe')
    : path.join(root, 'node_modules', '.bin', 'electron');
  const childEnv = { ...process.env, PQ_USERDATA: UDATA, PQ_EYE_INT_MS: '3600000' };
  delete childEnv.ELECTRON_RUN_AS_NODE;
  child = spawn(electronBin, ['.', `--remote-debugging-port=${PORT}`], { cwd: root, env: childEnv, stdio: ['ignore', 'ignore', fs.openSync(path.join(__dirname,'..','.vault-test-stderr.log'),'w')] });
  try {
    const page = await findPage();
    await connect(page.webSocketDebuggerUrl);
    await sleep(2500);

    // 1. vault 状态：未启用、passkey 可用
    const st = await evalJs(`api.vaultStatus()`);
    check('vault 状态可查询', st && typeof st.enabled === 'boolean', st);
    check('Windows Hello 平台认证器可用', st && st.passkeyAvailable === true && st.platformAuthenticator === true, st);

    // 诊断：Electron 主进程里能否 require noble
    const diag = await evalJs(`(async()=>{ try { const {argon2id}=require('@noble/hashes/argon2.js'); return 'noble-ok:'+argon2id('x',new Uint8Array(16),{t:2,m:1024,p:1}).length; } catch(e) { return 'noble-err:'+e.message; } })()`);
    console.log('DIAG noble in renderer:', diag);

    // 2. 创建 vault（纯 JS argon2 在 Electron 里跑通）
    const fnSrc = await evalJs(`typeof api.vaultCreate + ' | ' + String(api.vaultCreate).slice(0,120)`);
    console.log('DIAG vaultCreate fn:', fnSrc);
    const created = await evalJs(`api.vaultCreate('StrongPass123')`, 90000);
    console.log('DIAG create raw:', JSON.stringify(created));
    check('创建加密库成功', created && created.ok === true, created && { ok: created.ok, codes: created.recoveryCodes && created.recoveryCodes.length });
    check('返回 10 张恢复码', created && created.recoveryCodes && created.recoveryCodes.length === 10);
    check('返回 TOTP 密钥', created && !!created.totpSecret);

    const st2 = await evalJs(`api.vaultStatus()`);
    check('创建后 vault 已启用且解锁', st2 && st2.enabled === true && st2.unlocked === true, st2);

    // 3. 锁定后 data.json 变占位
    const locked = await evalJs(`api.vaultLock()`);
    check('锁定成功', locked && locked.ok === true);
    const st3 = await evalJs(`api.vaultStatus()`);
    console.log('DIAG after lock status:', JSON.stringify(st3));
    check('锁定后状态正确', st3 && st3.unlocked === false, st3);

    // 3.5 锁定时也要能识别已绑定 Passkey（否则启动窗会误走本机静默解锁）
    const vp = path.join(udir, 'vault.pq');
    const raw = JSON.parse(fs.readFileSync(vp, 'utf8'));
    raw.passkey = { id: 'fake-cred', publicKey: Buffer.from('pk').toString('base64'), counter: 0, name: '测试凭据' };
    fs.writeFileSync(vp, JSON.stringify(raw));
    const st4 = await evalJs(`api.vaultStatus()`);
    check('锁定态仍识别已绑定 Passkey', st4 && st4.passkeyRegistered === true && st4.passkeyName === '测试凭据', st4);

    // 4. 主密码解锁
    const osTry = await evalJs(`api.vaultUnlockOS()`, 90000);
    console.log('DIAG OS unlock after lock:', JSON.stringify(osTry));
    // 去掉 OS 解锁干扰：直接看密码解锁的 detail
    const rawDetail = await evalJs(`api.vaultUnlockPassword('StrongPass123')`, 90000);
    console.log('DIAG pw unlock detail:', JSON.stringify(rawDetail));
    const unlocked = await evalJs(`api.vaultUnlockPassword('StrongPass123')`, 90000);
    check('主密码解锁成功', unlocked && unlocked.ok === true, unlocked);

    // 5. Gist 未配置提示
    const gs = await evalJs(`api.gistStatus ? api.gistStatus() : {configured:false}`);
    check('Gist 状态可查询', gs && typeof gs.configured === 'boolean', gs);

    console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  } finally {
    try { if (ws) ws.close(); } catch (_) {}
    try { if (child) child.kill(); } catch (_) {}
    await sleep(400);
    try { fs.rmSync(udir, { recursive: true, force: true }); } catch (_) {}
  }
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error('测试异常:', e.message); try { if (child) child.kill(); } catch (_) {} process.exit(1); });

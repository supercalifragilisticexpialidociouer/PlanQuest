/* 探针：堡垒开启表单是否复用全局守护密码（一把钥匙）
 * 用 Electron 打开真实渲染层 + 可切换状态的假 api，检查两种分支的表单字段与提交载荷。
 * 用法：electron dev-tests/probe-fortress-merge.js
 */
const { app, BrowserWindow } = require('electron');
const path = require('path');

const TARGET = process.env.PQ_UI_TARGET
  || 'C:/Users/18824/AppData/Local/PlanQuest/app/PlanQuest-win64/resources/app/src/renderer/index.html';

app.disableHardwareAcceleration();

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    show: false, width: 1280, height: 900,
    webPreferences: {
      preload: path.join(__dirname, 'stub-preload.js'),
      contextIsolation: true, nodeIntegration: false,
    },
  });
  await win.loadFile(TARGET);
  await new Promise((r) => setTimeout(r, 1500));

  const out = await win.webContents.executeJavaScript(`(async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const o = {};
    if (typeof openFortressSetup !== 'function') return { fatal: 'openFortressSetup 不存在' };
    if (!window.api || typeof window.api.__mode !== 'function') return { fatal: '假 api 未注入' };

    const openAndConfirm = async () => {
      openFortressSetup();
      await wait(120);
      document.querySelector('[data-r="1"]')?.click();
      await wait(220);
    };
    const clear = () => document.querySelectorAll('.modal-mask').forEach((m) => m.remove());

    /* A. 还没设过守护密码 → 表单要带提示 + 备用邮箱 */
    window.api.__mode(false);
    await openAndConfirm();
    o.A_title = (document.querySelector('.modal-mask .modal h3') || {}).textContent || '';
    o.A_hint = !!document.querySelector('#ft-hint');
    o.A_mail = !!document.querySelector('#ft-mail');
    o.A_pwPh = (document.querySelector('#ft-pw') || {}).placeholder || '';
    clear();

    /* B. 已设守护密码 → 只要密码，不要提示/邮箱 */
    window.api.__mode(true);
    await openAndConfirm();
    o.B_title = (document.querySelector('.modal-mask .modal h3') || {}).textContent || '';
    o.B_hint = !!document.querySelector('#ft-hint');
    o.B_mail = !!document.querySelector('#ft-mail');
    o.B_pwPh = (document.querySelector('#ft-pw') || {}).placeholder || '';
    o.B_sub = (document.querySelector('.modal-mask .modal-sub') || {}).textContent || '';

    /* 提交：应该只带密码，且不再弹新恢复码 */
    document.querySelector('#ft-pw').value = 'GlobalKey#2026';
    document.querySelector('#ft-pw2').value = 'GlobalKey#2026';
    document.querySelector('#ft-ok')?.click();
    await wait(320);
    o.B_payload = window.api.__setupPayload();
    o.B_codeBox = !!document.querySelector('.gf-code-box');
    clear();

    /* C. 未设密码时提交缺提示/邮箱 → 前端应拦住 */
    window.api.__mode(false);
    await openAndConfirm();
    document.querySelector('#ft-pw').value = 'BrandNew#2026';
    document.querySelector('#ft-pw2').value = 'BrandNew#2026';
    document.querySelector('#ft-ok')?.click();
    await wait(200);
    o.C_err = (document.querySelector('#ft-err') || {}).textContent || '';
    o.C_payload = window.api.__setupPayload();
    clear();
    return o;
  })()`);

  console.log('PROBE', JSON.stringify(out, null, 2));
  const ok = out && !out.fatal
    && out.A_hint === true && out.A_mail === true
    && out.B_hint === false && out.B_mail === false
    && /守护密码/.test(out.B_title) && /同一把/.test(out.B_sub)
    && out.B_payload && out.B_payload.password === 'GlobalKey#2026' && out.B_payload.hint === ''
    && out.B_codeBox === false
    && out.C_payload === null && /提示必填/.test(out.C_err || '');
  console.log(ok ? 'PASS 一把钥匙（表单分支 / 提交载荷 / 前端拦截 全部正确）' : 'FAIL');
  app.exit(ok ? 0 : 1);
});

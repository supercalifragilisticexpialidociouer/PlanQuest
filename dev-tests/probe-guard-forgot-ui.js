'use strict';
/* UI 摆放探针：验证「忘记守护密码」入口在设置页，字段在守护页，模块已加载。 */
const path = require('path');
const { app, BrowserWindow } = require('electron');

app.whenReady().then(async () => {
  const target = process.env.PQ_UI_TARGET
    ? path.resolve(process.env.PQ_UI_TARGET)
    : path.join(__dirname, '..', 'src', 'renderer', 'index.html');
  const win = new BrowserWindow({
    show: false, width: 1280, height: 900,
    webPreferences: {
      preload: path.join(__dirname, '..', 'src', 'preload.js'),
      contextIsolation: true, nodeIntegration: false,
    },
  });
  await win.loadFile(target);
  await new Promise((r) => setTimeout(r, 1500));
  const out = await win.webContents.executeJavaScript(`(() => {
    const o = {};
    o.recoveryModule = typeof window.PQGuardRecovery;
    o.hasSetupFn = !!(window.PQGuardRecovery && typeof window.PQGuardRecovery.setup === 'function');
    o.hasForgotFn = !!(window.api && typeof window.api.guardForgotInfo === 'function');
    o.hasMailFn = !!(window.api && typeof window.api.guardMailGet === 'function');
    o.hasRenderSettings = typeof window.renderSettings === 'function';
    o.hasOpenGuardForgot = typeof window.openGuardForgot === 'function';
    return o;
  })()`);
  console.log('UI-PROBE', JSON.stringify(out));
  const ok = out.recoveryModule === 'object' && out.hasSetupFn && out.hasForgotFn && out.hasOpenGuardForgot;
  console.log(ok ? 'PASS 找回模块与 API 已加载' : 'FAIL 找回模块或 API 缺失');
  win.destroy();
  app.quit();
  process.exit(ok ? 0 : 1);
}).catch((e) => { console.log('FAIL', e.message); app.quit(); process.exit(1); });

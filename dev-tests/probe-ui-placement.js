/* UI 摆放探针：验证「堡垒开关在守护页」「规则集市/编辑器在设置页」
 * 用法（需先清掉 ELECTRON_RUN_AS_NODE）：
 *   env -u ELECTRON_RUN_AS_NODE node_modules/electron/dist/electron.exe dev-tests/probe-ui-placement.js
 */
const { app, BrowserWindow } = require('electron');
const path = require('path');

app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const target = process.env.PQ_UI_TARGET || path.join(__dirname, '..', 'web', 'index.html');
  const w = new BrowserWindow({
    width: 1100, height: 800, show: false,
    webPreferences: { nodeIntegration: true, contextIsolation: false },
  });
  const errs = [];
  w.webContents.on('console-message', (_e, _l, msg) => {
    if (/error|uncaught/i.test(msg)) errs.push(msg);
  });
  await w.loadFile(target);
  await new Promise((r) => setTimeout(r, 1200));

  const res = await w.webContents.executeJavaScript(`(function () {
    const o = {};
    o.rulesUI = typeof PQRulesUI;
    o.rulesHTML = (typeof PQRulesUI !== 'undefined') && PQRulesUI.html().indexOf('规则集市') >= 0;
    o.fortressHTML = (typeof fortressPanelHTML === 'function') && fortressPanelHTML().indexOf('开启') >= 0;
    o.guardRendersFortress = (typeof renderGuard === 'function') && renderGuard.toString().indexOf('fortressPanelHTML') >= 0;
    o.guardBindsFortress = (typeof renderGuard === 'function') && renderGuard.toString().indexOf('bindFortressPanel') >= 0;
    o.settingsRendersRules = (typeof renderSettings === 'function') && renderSettings.toString().indexOf('PQRulesUI.html') >= 0;
    o.settingsBindsRules = (typeof renderSettings === 'function') && renderSettings.toString().indexOf('PQRulesUI.bind') >= 0;
    o.settingsNoFortressPanel = (typeof renderSettings === 'function') && renderSettings.toString().indexOf('fortressPanelHTML()') < 0;
    o.settingsHasGuardLink = (typeof renderSettings === 'function') && renderSettings.toString().indexOf('goto-guard-fortress') >= 0;
    o.indexHasRulesUI = !!Array.prototype.slice.call(document.scripts).filter((s) => /pq-rules-ui\\.js/.test(s.src)).length;
    return o;
  })()`);

  console.log('TARGET', target);
  console.log('RESULT', JSON.stringify(res));
  if (errs.length) console.log('CONSOLE', errs.slice(0, 10).join(' | '));
  const pass = Object.keys(res).every((k) => res[k] === true || res[k] === 'object');
  console.log(pass ? 'PROBE PASS' : 'PROBE FAIL');
  w.destroy();
  app.quit();
}).catch((e) => { console.error('FATAL', e); app.quit(); });

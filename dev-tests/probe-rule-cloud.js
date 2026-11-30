/* 线上规则集市探针：加载刺窝社区页，验证云表匿名 pull/share 可用 */
const { app, BrowserWindow } = require('electron');
const path = require('path');

app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const w = new BrowserWindow({ width: 1200, height: 900, show: false, webPreferences: { nodeIntegration: true, contextIsolation: false, webSecurity: true } });
  const base = 'https://pq-ciwo.app.workbuddy.host';
  const url = base + '/community.html?sharecode=H6YSFUGMR2';
  await w.loadURL(url);
  await new Promise((r) => setTimeout(r, 8000));

  const res = await w.webContents.executeJavaScript(`(async function () {
    var o = {};
    o.engine = typeof PQRules;
    o.templates = (typeof PQRuleTemplates !== 'undefined') ? PQRuleTemplates.list.length : -1;
    o.cloudRules = typeof PQCloudRules;
    o.available = (window.PQCloudRules && PQCloudRules.available) ? PQCloudRules.available() : false;
    if (window.PQCloudRules && PQCloudRules.available()) {
      var r = await PQCloudRules.pull();
      o.pullOk = r.ok;
      o.pullCount = r.shares ? r.shares.length : -1;
      o.pullMsg = r.message || '';
    }
    return o;
  })()`);
  console.log('RESULT: ' + JSON.stringify(res));
  const bad = res.engine !== 'object' || res.templates !== 50 || res.available !== true || res.pullOk !== true;
  console.log(bad ? 'PROBE FAIL' : 'PROBE PASS');
  w.destroy();
  app.quit();
}).catch((e) => { console.error('FATAL', e.message); app.quit(); });

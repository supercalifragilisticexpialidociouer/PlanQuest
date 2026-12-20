/* 回归：弹窗按钮不被阿刺浮标盖住；弹窗关闭后浮标仍可拖动 */
const { app, BrowserWindow } = require('electron');
const path = require('path');
app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const w = new BrowserWindow({ width: 320, height: 94, show: false, webPreferences: { nodeIntegration: true, contextIsolation: false } });
  const html = process.env.PQ_PROBE_HTML || 'aci-overlay-probe.html';
  await w.loadFile(path.join(__dirname, html));
  await new Promise((r) => setTimeout(r, 700));
  const out = await w.webContents.executeJavaScript(`(function () {
    var o = {};
    var fab = document.getElementById('pqb-fab');
    var ok = document.getElementById('ok');
    var r = ok.getBoundingClientRect();
    var hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    o.hitOnOk = hit && (hit.id || hit.className);
    o.modalClass = document.body.classList.contains('pq-modal-open');
    o.fabVisibility = getComputedStyle(fab).visibility;
    o.fabPointer = getComputedStyle(fab).pointerEvents;
    o.maskZ = getComputedStyle(document.querySelector('.modal-mask')).zIndex;

    // 关掉弹窗，浮标应恢复且可拖
    document.querySelector('.modal-mask').remove();
    document.body.classList.remove('pq-modal-open');
    var before = fab.style.left;
    function ev(t, x, y, target) {
      (target || document).dispatchEvent(new MouseEvent(t, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 }));
    }
    var fb = fab.getBoundingClientRect();
    ev('mousedown', fb.left + 28, fb.top + 28, fab);
    ev('mousemove', fb.left + 78, fb.top + 28);
    ev('mouseup', fb.left + 78, fb.top + 28);
    o.dragWorked = before !== fab.style.left;
    o.fabVisibleAfter = getComputedStyle(fab).visibility;
    return o;
  })()`);
  console.log(JSON.stringify(out, null, 2));
  const pass = out.hitOnOk === 'ok' && out.modalClass && out.fabVisibility === 'hidden' &&
    out.fabPointer === 'none' && Number(out.maskZ) === 10000 && out.dragWorked && out.fabVisibleAfter === 'visible';
  console.log(pass ? 'PROBE PASS' : 'PROBE FAIL');
  w.destroy(); app.quit();
}).catch((e) => { console.error(e); app.quit(); });

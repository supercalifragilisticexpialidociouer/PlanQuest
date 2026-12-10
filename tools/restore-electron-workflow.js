/* 一键把 Electron 三端云编译 job 恢复到远端 workflow。
 *
 * 背景：当前仓库 PAT 只有 repo scope，GitHub 拒绝写 .github/workflows/，
 * 所以 electron-build.yml 一直只存在本地 + tools 模板里。
 * 用一个带 workflow scope 的 token 运行本脚本即可恢复：
 *
 *   GH_WORKFLOW_TOKEN=<带 repo+workflow 的 token> node tools/restore-electron-workflow.js
 *
 * 行为：把 tools/tauri-build-merged.yml（含 Tauri + Electron 两个 job）PUT 到
 *       .github/workflows/tauri-build.yml，然后触发一次 workflow_dispatch。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const https = require('https');

const ROOT = path.resolve(__dirname, '..');
const TOKEN = (process.env.GH_WORKFLOW_TOKEN || '').trim();
if (!TOKEN) {
  console.error('缺少 GH_WORKFLOW_TOKEN：需要一个带 repo + workflow scope 的 GitHub token');
  console.error('  GH_WORKFLOW_TOKEN=xxxx node tools/restore-electron-workflow.js');
  process.exit(1);
}
const OWNER = 'supercalifragilisticexpialidociouer';
const REPO = 'PlanQuest';
const WF_PATH = '.github/workflows/tauri-build.yml';
const content = fs.readFileSync(path.join(ROOT, 'tools/tauri-build-merged.yml'), 'utf8');

function req(method, p, body) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const r = https.request({
      hostname: 'api.github.com', path: p, method,
      headers: Object.assign({
        'Authorization': 'token ' + TOKEN, 'User-Agent': 'PlanQuest-Restore',
        'Accept': 'application/vnd.github+json',
      }, data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}),
    }, (res) => {
      let buf = '';
      res.on('data', (c) => (buf += c));
      res.on('end', () => {
        let j = null; try { j = buf ? JSON.parse(buf) : null; } catch (_) {}
        if (res.statusCode >= 200 && res.statusCode < 300) resolve(j);
        else reject(new Error(method + ' ' + p + ' -> ' + res.statusCode + ' ' + (j && j.message || buf.slice(0, 200))));
      });
    });
    r.on('error', reject);
    if (data) r.write(data);
    r.end();
  });
}

(async () => {
  const cur = await req('GET', `/repos/${OWNER}/${REPO}/contents/${WF_PATH}`);
  console.log('远端 workflow sha', cur.sha);
  const up = await req('PUT', `/repos/${OWNER}/${REPO}/contents/${WF_PATH}`, {
    message: 'ci: Electron 稳定版三端（macOS/Linux/Windows）云编译并入双版本 workflow',
    content: Buffer.from(content, 'utf8').toString('base64'),
    sha: cur.sha,
  });
  console.log('workflow 已更新', up.commit && up.commit.sha);
  const wfs = await req('GET', `/repos/${OWNER}/${REPO}/actions/workflows`);
  const wf = (wfs.workflows || []).find((w) => w.path === WF_PATH);
  if (wf) {
    await req('POST', `/repos/${OWNER}/${REPO}/actions/workflows/${wf.id}/dispatches`, { ref: 'main' });
    console.log('已触发构建：' + wf.name);
  }
  console.log('恢复完成。等待 CI 跑完后，v3.0.0 Release 会多出：');
  console.log('  PlanQuest-3.0.0-electron-mac.dmg');
  console.log('  PlanQuest-3.0.0-electron-mac-x64.zip');
  console.log('  PlanQuest-3.0.0-electron-linux.AppImage');
  console.log('  PlanQuest-3.0.0-electron-linux-amd64.deb');
})().catch((e) => { console.error('ERROR', e.message); process.exit(1); });

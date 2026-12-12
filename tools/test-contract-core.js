/* 契约项目：两类对象 / 邀请 / 每日报告 的纯核心回归。 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

function makeCore() {
  const sb = {
    console, Date, Math, JSON, Promise,
    setInterval: () => 0, setTimeout: () => 0, clearInterval: () => 0,
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    navigator: { userAgent: 'node' },
    document: { addEventListener: () => {}, querySelector: () => null },
    window: { addEventListener: () => {}, PQGuardRecovery: { ensure: (x) => x || {} } },
  };
  sb.globalThis = sb;
  vm.createContext(sb);
  new vm.Script(fs.readFileSync(path.resolve(__dirname, '../web/core/pq-core.js'), 'utf8'), { filename: 'pq-core.js' }).runInContext(sb);
  return sb;
}

const C = makeCore();
const today = new Date().toISOString().slice(0, 10);

const internal = C.contractProjectAdd({
  title: '内部契约', stake: 10, days: 7,
  scope: 'internal', partner: { uid: 'u1', alias: '阿甲', source: 'friend' },
});
assert.strictEqual(internal.ok, true);
assert.strictEqual(internal.project.scope, 'internal');
assert.strictEqual(internal.project.invite.status, 'pending');
assert.strictEqual(C.contractInvite({ projectId: internal.project.id }).ok, true);
assert.strictEqual(C.contractInviteAccept({ projectId: internal.project.id, accept: true }).status, 'accepted');
const report = C.contractReport({ projectId: internal.project.id, date: today });
assert.strictEqual(report.ok, true);
assert.ok(/【契约进度】内部契约/.test(report.text) && /已生效/.test(report.text));

const other = C.contractProjectAdd({ title: '外部契约', stake: 5, days: 30, scope: 'other' });
assert.strictEqual(other.project.scope, 'other');
assert.strictEqual(other.project.partner, null);
assert.ok(/外部契约/.test(C.contractReport({ projectId: other.project.id, date: today }).text));

const bad = C.contractProjectAdd({ title: '缺人', scope: 'internal' });
assert.strictEqual(bad.ok, false, '内部契约必须选人');

console.log('contract core tests passed: scope / invite / report');

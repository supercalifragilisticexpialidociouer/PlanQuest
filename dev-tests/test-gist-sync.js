'use strict';
/* Gist 零后端同步核心单测：纯函数 + 注入式假 fetch，不发真实请求 */
const assert = require('node:assert');
const G = require('../src/pq-gist-sync');

let pass = 0, fail = 0;
function t(name, fn) {
  return Promise.resolve().then(fn)
    .then(() => { console.log('  PASS ' + name); pass++; })
    .catch((e) => { console.log('  FAIL ' + name + ' :: ' + (e && e.message)); fail++; });
}

const T0 = 1700000000000;
const CFG = { token: 'ghp_test', gistId: 'abc123def456' };

(async () => {
  console.log('== Gist 同步核心 ==');

  await t('敏感字段不上传，普通字段保留', () => {
    const w = G.wrapState({
      profile: { points: 100 }, plans: [{ id: 'p1' }], log: { '2026-12-03': {} },
      guardian: { hash: 'SECRET' }, guardPassword: { hash: 'SECRET2' }, guardMail: { pass: 'SMTP' },
      identity: { key: 'ID' }, sandbox: {}, iconHiddenBackup: 1,
    }, { now: T0, deviceId: 'pc-1', rev: 0 });
    assert.equal(w.format, 'pq-gist-sync-v1');
    assert.equal(w.rev, 1);
    assert.equal(w.deviceId, 'pc-1');
    assert.equal(w.updatedAt, T0);
    assert.ok(w.state.profile);
    assert.ok(w.state.plans);
    G.PRIVATE_FIELDS.forEach((k) => assert.equal(w.state[k], undefined, k + ' 不该上传'));
  });

  await t('落回本机时丢弃设备专属字段', () => {
    const out = G.unwrapState({
      format: 'pq-gist-sync-v1',
      state: { profile: {}, plans: [], settings: { theme: 'x' }, fired: {}, snooze: {}, focusMode: {} },
    });
    assert.ok(out.profile);
    G.DEVICE_FIELDS.forEach((k) => assert.equal(out[k], undefined, k + ' 不该覆盖本机'));
  });

  await t('额度耗尽识别：429/402/413 与 quota 关键字', () => {
    assert.equal(G.isQuotaError({ status: 429 }), true);
    assert.equal(G.isQuotaError({ code: 402 }), true);
    assert.equal(G.isQuotaError({ statusCode: 413 }), true);
    assert.equal(G.isQuotaError({ message: 'resource quota exceeded' }), true);
    assert.equal(G.isQuotaError({ message: '云服务资源点已用完' }), true);
    assert.equal(G.isQuotaError({ status: 500, message: '服务器错误' }), false);
    assert.equal(G.isQuotaError(null), false);
  });

  await t('配置校验：token + gistId 缺一不可', () => {
    assert.equal(G.configured(CFG), true);
    assert.equal(G.configured({ token: 'x' }), false);
    assert.equal(G.configured({ gistId: 'y' }), false);
    assert.equal(G.configured(null), false);
  });

  await t('冲突判定：远端更新→pull，本机更新→push，相同→none', () => {
    assert.equal(G.decide({ lastRev: 3 }, { ok: true, rev: 4, updatedAt: T0 }).action, 'pull');
    assert.equal(G.decide({ lastRev: 5 }, { ok: true, rev: 4, updatedAt: T0 }).action, 'push');
    assert.equal(G.decide({ lastRev: 4, lastAt: T0 - 100 }, { ok: true, rev: 4, updatedAt: T0 }).action, 'pull');
    assert.equal(G.decide({ lastRev: 4, lastAt: T0 }, { ok: true, rev: 4, updatedAt: T0 }).action, 'none');
    assert.equal(G.decide({ lastRev: 4 }, { ok: false }).action, 'push');
    assert.equal(G.decide({}, { ok: true, rev: 4, updatedAt: T0 }).action, 'push');
  });

  await t('pull：假 fetch 返回快照，解析出 state 与版本', async () => {
    const wrapped = G.wrapState({ profile: { points: 42 }, plans: [] }, { now: T0, rev: 6, deviceId: 'phone' });
    const fakeFetch = async (url, opts) => {
      assert.ok(url.indexOf('/gists/abc123def456') > 0);
      assert.equal(opts.headers.Authorization, 'Bearer ghp_test');
      return { status: 200, ok: true, json: async () => ({ files: { [G.FILE]: { content: JSON.stringify(wrapped) } } }) };
    };
    const r = await G.pull(CFG, fakeFetch);
    assert.equal(r.ok, true);
    assert.equal(r.rev, 7);
    assert.equal(r.deviceId, 'phone');
    assert.equal(r.state.profile.points, 42);
  });

  await t('pull：token 失效 / Gist 不存在 → 明确报错', async () => {
    const r401 = await G.pull(CFG, async () => ({ status: 401, ok: false }));
    assert.equal(r401.ok, false);
    assert.equal(r401.auth, true);
    const r404 = await G.pull(CFG, async () => ({ status: 404, ok: false }));
    assert.equal(r404.missing, true);
  });

  await t('push：PATCH 写回，body 只含状态文件', async () => {
    const wrapped = G.wrapState({ profile: {} }, { now: T0, rev: 1, deviceId: 'pc' });
    let sentBody = null;
    const fakeFetch = async (url, opts) => {
      assert.equal(opts.method, 'PATCH');
      sentBody = JSON.parse(opts.body);
      return { status: 200, ok: true, json: async () => ({}) };
    };
    const r = await G.push(CFG, wrapped, fakeFetch);
    assert.equal(r.ok, true);
    assert.equal(r.rev, 2);
    assert.ok(sentBody.files[G.FILE]);
  });

  await t('create：新建私有 Gist，public=false', async () => {
    let sentBody = null;
    const fakeFetch = async (url, opts) => {
      assert.equal(opts.method, 'POST');
      sentBody = JSON.parse(opts.body);
      return { status: 201, ok: true, json: async () => ({ id: 'newgist123' }) };
    };
    const r = await G.create({ token: 'ghp_x' }, fakeFetch);
    assert.equal(r.ok, true);
    assert.equal(r.gistId, 'newgist123');
    assert.equal(sentBody.public, false, '必须是私有 Gist');
  });

  await t('未配置时不发请求', async () => {
    let called = false;
    const r = await G.pull({}, async () => { called = true; });
    assert.equal(r.ok, false);
    assert.equal(called, false);
  });

  console.log('\n结果：' + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})();

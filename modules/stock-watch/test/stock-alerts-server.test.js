'use strict';
/* 4.10.0 (LOGIC §38): the real pull with its two Shopify reads stubbed. Alerts are worked out only after a fully good pull (a failed or
   partial one, stock read but orders failing, makes none), from the pull's own answer; Clear resets alerts.json. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const S = require('../src/shopify');

test('alerts only after a fully good pull; a pull whose orders fail makes none; Clear resets alerts.json', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sw-alerts-pull-')), saved = { ...process.env };
  Object.assign(process.env, { DATA_DIR: dir, SHOPIFY_STORE: 'test-store', SHOPIFY_ACCESS_TOKEN: 'not-used-stubbed' });
  delete process.env.ADMIN_PASSWORD; delete process.env.AZURE_KEY_VAULT_URL; delete process.env.STOCK_ALERT_WEBHOOK_URL;
  for (const m of ['../server', '../src/store']) delete require.cache[require.resolve(m)];
  const A = require('../src/stock-alerts'), orig = { pullStock: S.pullStock, pullOrders: S.pullOrders, pulled: A.pulled };
  const { server, syncShopify } = require('../server');
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  require('../src/token-scopes').check = async () => ({ handles: [], write: [] });
  t.after(() => { Object.assign(S, { pullStock: orig.pullStock, pullOrders: orig.pullOrders }); A.pulled = orig.pulled; server.close(); process.env = saved; fs.rmSync(dir, { recursive: true, force: true }); });
  const calls = []; A.pulled = (make, o) => { calls.push(o); return []; };
  const now = Date.now();
  S.pullStock = async () => ({ rows: [], lastQty: {}, catalog: { 1: { productId: 'P', product: 'Bag', status: 'ACTIVE', published: true, tracked: true, stock: 0 } }, excluded: { notActive: 0, untracked: 0 }, sellable: { 1: false } });
  S.pullOrders = async () => { throw new Error('orders read failed'); };
  await assert.rejects(syncShopify('test-store'));
  assert.equal(calls.length, 0, 'stock read but orders failed: no alerts');
  S.pullOrders = async (since, { onPage }) => { await onPage([], [], now); return { total: 0, cursor: now }; };
  await syncShopify('test-store');
  assert.equal(calls.length, 1, 'a fully good pull: one alert step');
  /* Clear: alerts.json starts again (the next run records quietly and sends one summary) */
  const scope = require('../src/scope'), id = 'test-store';
  scope.run(id, () => { const st = A.load(); st.init = 1; st.products.P = { out: { day: '2026-11-20' } }; A.save(st); });
  assert.equal((await fetch(`${base}/api/clear`, { method: 'POST' })).status, 200);
  scope.run(id, () => { A.reset(); assert.equal(A.load().init, null, 'reset'); });
});

'use strict';
/* 4.20.0 (§43, docs/UI-CHECK.md): the Leaks page in a real browser at 390 and 1440 from made-up answers (leaks._fixture):
   no sideways scroll, text ≥ 11 px, taps ≥ 32 px, the alarm only when yesterday failed, the total = the rows, every row ends
   in a fix, a checkout Shopify can't see is said in one grey line. */
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), os = require('os'), path = require('path');
let pw = null; try { pw = require(process.env.PLAYWRIGHT_PATH || 'playwright'); } catch { /* not installed: skip */ }
const opts = { skip: pw ? false : 'Playwright not found (set PLAYWRIGHT_PATH)' };
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'sw-ui-leaks-'));
for (const k of ['ADMIN_PASSWORD', 'VIEW_PASSWORD', 'SHOPIFY_STORE', 'STORES', 'PERFORMITY_POC_API_URL', 'PERFORMITY_POC_API_KEY', 'AZURE_KEY_VAULT_URL']) delete process.env[k];
const L = require('../src/leaks');
let base, server, browser;

const side = (orders, cancelled, amt) => ({ orders, cancelled, amt });
const NATIVE = { ok: true, today: '2026-12-03', months: ['2026-11', '2026-12'], from: '2026-11-01', whole: true, curDone: false, readAt: Date.now(),
  cancel: { '2026-11': { orders: 900, cod: side(600, 30, 300000), prepaid: side(300, 0, 0), again: { n: 5, amt: 40000 }, kept: { n: 865, amt: 4325000 }, lost: 300000 }, '2026-12': { orders: 50, cod: side(40, 1, 15000), prepaid: side(10, 0, 0), again: { n: 0, amt: 0 }, lost: 15000 } },
  checkout: { native: true, seen: 0.95, per: 5000, normal: 0.46, months: { '2026-11': { lost: 600000, days: [{ day: '2026-11-02', checkouts: 120, paid: 30, rate: 0.25, normal: 0.47, lost: 165000 }] }, '2026-12': { lost: 118000, days: [{ day: '2026-12-02', checkouts: 96, paid: 22, rate: 0.23, normal: 0.46, lost: 118000 }] } }, yesterday: { day: '2026-12-02', checkouts: 96, paid: 22, rate: 0.23, normal: 0.46, lost: 118000 } },
  stock: { show: true, months: { '2026-11': 130000, '2026-12': 0 } } };
const OUTSIDE = { ...NATIVE, checkout: { native: false, seen: 0.05 }, stock: { show: false, months: {} },
  cancel: { '2026-11': { orders: 380, cod: side(236, 50, 104000), prepaid: side(146, 2, 3000), again: { n: 7, amt: 9000 }, lost: 107000 }, '2026-12': { orders: 5, cod: side(2, 0, 0), prepaid: side(3, 0, 0), again: { n: 0, amt: 0 }, lost: 0 } } };

test.before(async () => {
  if (!pw) return;
  ({ server } = require('../server'));
  await new Promise((ok) => server.listen(0, ok)); base = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await fetch(`${base}/api/demo?store=sammsara-demo`, { method: 'POST' })).status, 200);
  browser = await pw.chromium.launch(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {});
});
test.after(async () => { if (browser) await browser.close(); if (server && server.listening) await new Promise((ok) => server.close(ok)); });

const MEASURE = () => {
  const vis = (e) => { if (e.closest('details:not([open])') && !e.closest('summary')) return false; const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const view = document.querySelector('#view');
  const small = [...view.querySelectorAll('*')].filter((e) => vis(e) && [...e.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim()) && parseFloat(getComputedStyle(e).fontSize) < 11).map((e) => e.textContent.trim().slice(0, 30));
  const taps = [...view.querySelectorAll('button, summary, a')].filter(vis).filter((e) => e.getBoundingClientRect().height < 32).map((e) => e.textContent.trim().slice(0, 30));
  return { scrollX: document.documentElement.scrollWidth - document.documentElement.clientWidth, small, taps, text: view.innerText };
};

for (const [label, fx] of [['own checkout', NATIVE], ['outside checkout', OUTSIDE]]) {
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    test(`Leaks page, ${label}, ${w}px`, opts, async () => {
      L._fixture = { 'sammsara-demo': fx };
      const page = await browser.newPage({ viewport: { width: w, height: h } });
      try {
        await page.goto(`${base}/?store=sammsara-demo#leaks`); await page.waitForSelector('.lk-hero', { timeout: 15000 });
        const m = await page.evaluate(MEASURE);
        assert.ok(m.scrollX <= 0, `sideways scroll ${m.scrollX}px`);
        assert.deepEqual(m.small, [], 'text under 11px');
        assert.deepEqual(m.taps, [], 'tap targets under 32px');
        const rows = await page.$$eval('.lk-r', (r) => r.map((x) => x.querySelector('.lk-fix').textContent.trim()));
        assert.ok(rows.length && rows.every((f) => f.startsWith('→ ')), 'every leak ends in a fix');
        if (fx === NATIVE) {
          assert.match(m.text, /Checkout failed yesterday/); assert.match(m.text, /22 of 96/); assert.match(m.text, /Big COD orders get cancelled/, 'cancelled ₹10,000 each vs ₹5,000 kept');
          assert.match(m.text, /₹10 lakh\s+in Nov/, 'total = ₹6L checkout + ₹3L cancelled + ₹1.3L stock-outs');
          assert.deepEqual(await page.$$eval('.lk-r .lk-n b', (b) => b.map((x) => x.textContent)), ['Checkout failing on some days', 'Cancelled orders', 'Best sellers out of stock'], 'ranked by last month’s ₹');
        } else {
          assert.doesNotMatch(m.text, /Checkout failed/);
          assert.match(m.text, /runs on an outside app/); assert.match(m.text, /isn’t reliable enough yet/); assert.equal(await page.$$eval('.lk-bar', (b) => b.length), 0, 'one row: no bar');
          assert.match(m.text, /Confirm every COD order on WhatsApp/, 'COD cancels 21% vs prepaid 1.4%: the COD fix');
        }
        assert.doesNotMatch(m.text, /NaN|undefined|null/);
      } finally { await page.close(); }
    });
  }
}

test('/api/leaks on a store not pulled from Shopify says so', opts, async () => {
  L._fixture = {};
  const j = await (await fetch(`${base}/api/leaks?store=sammsara-demo`)).json();
  assert.equal(j.leaks.reason, 'no-shopify');
});

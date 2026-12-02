'use strict';
/* 4.19.0 (§42, docs/UI-CHECK.md): the Customers page in a real browser at 390 and 1440, from made-up customers (the
   customers._fixture seam): no sideways scroll, text ≥ 11 px, taps ≥ 32 px, the hero adds up, the 90-day figure is the
   same everywhere, a store with too few buyers says "Too early", no red. */
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), os = require('os'), path = require('path');
let pw = null; try { pw = require(process.env.PLAYWRIGHT_PATH || 'playwright'); } catch { /* not installed: skip */ }
const opts = { skip: pw ? false : 'Playwright not found (set PLAYWRIGHT_PATH)' };
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'sw-ui-cust-'));
for (const k of ['ADMIN_PASSWORD', 'VIEW_PASSWORD', 'SHOPIFY_STORE', 'STORES', 'PERFORMITY_POC_API_URL', 'PERFORMITY_POC_API_KEY', 'AZURE_KEY_VAULT_URL']) delete process.env[k];
const C = require('../src/customers');
let base, server, browser;

/* made-up store: 600 buyers a month for 14 months, 7% back within 90 days, one product that truly brings buyers back */
function store(today, perMonth = 600) {
  const rows = []; let n = 0;
  const months = C.monthStarts(today).slice(0, -1);
  for (const m of months) for (let i = 0; i < perMonth; i++) {
    const id = `c${n++}`, day = C.keyPlus(m, i % 28), loyal = i % 10 === 0, title = loyal ? 'Loyal Candle' : `Lamp ${i % 12}`;
    rows.push({ customer_id: id, day, product_id: title, product_title: title, new_or_returning_customer: 'New', orders: 1, gross_sales: 3000, net_sales: 2800 });
    if (loyal ? i % 20 === 0 : i % 25 === 1) { const d2 = C.keyPlus(day, 10 + (i % 60)); if (d2 < today) rows.push({ customer_id: id, day: d2, product_id: 'Refill', product_title: 'Refill', new_or_returning_customer: 'Returning', orders: 1, gross_sales: 900, net_sales: 900 }); }
  }
  return { ...C.analyse(rows, { today }), capped: false, readAt: Date.now() };
}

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
  const small = [...view.querySelectorAll('*')].filter((e) => vis(e) && [...e.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim()) && (parseFloat(getComputedStyle(e).fontSize) * (e.closest('svg') ? e.closest('svg').getBoundingClientRect().width / e.closest('svg').viewBox.baseVal.width : 1)) < 11).map((e) => e.textContent.trim().slice(0, 30));
  const taps = [...view.querySelectorAll('button, summary, a')].filter(vis).filter((e) => e.getBoundingClientRect().height < 32).map((e) => e.textContent.trim().slice(0, 30));
  return { scrollX: document.documentElement.scrollWidth - document.documentElement.clientWidth, small, taps, text: view.innerText };
};

for (const [w, h] of [[390, 844], [1440, 900]]) {
  test(`Customers page, ${w}px: budgets and numbers that agree`, opts, async () => {
    const today = new Date(Date.now() + 330 * 60e3).toISOString().slice(0, 10), r = store(today);
    C._fixture = { 'sammsara-demo': r };
    const page = await browser.newPage({ viewport: { width: w, height: h } });
    try {
      await page.goto(`${base}/?store=sammsara-demo#customers`); await page.waitForSelector('.cu-hero', { timeout: 15000 });
      const m = await page.evaluate(MEASURE);
      assert.ok(m.scrollX <= 0, `sideways scroll ${m.scrollX}px`);
      assert.deepEqual(m.small, [], 'text under 11px');
      assert.deepEqual(m.taps, [], 'tap targets under 32px');
      const p90 = `${(r.store.back90 * 100).toFixed(r.store.back90 < 0.1 ? 1 : 0)}%`;
      assert.match(m.text, new RegExp(`${p90.replace('.', '\\.')}\\s+of new buyers come back within 90\\s+days`));
      const worth = await page.$$eval('.cu-worth b', (b) => b.map((x) => +x.textContent.replace(/[^\d]/g, '')));
      assert.ok(Math.abs(worth[0] + worth[1] - worth[2]) <= 1, `first + repeat = 90-day sales: ${worth}`);
      const dot90 = await page.$$eval('.cu-val', (t) => t.map((x) => x.textContent));
      assert.ok(dot90.includes(`${(r.store.back90 * 100).toFixed(1)}%`), `the curve's 90-day dot is the headline figure: ${dot90}`);
      assert.equal(await page.$$eval('#view .neg', (x) => x.length), 0, 'no red on Customers');
      assert.match(m.text, /Does the first product matter\?/);
      if (w < 700) assert.equal(await page.$$eval('.cu-heat thead th', (t) => t.filter((x) => getComputedStyle(x).display !== 'none').length), 7, 'a phone shows 30 d, 90 d, 180 d, 1 yr');
      assert.doesNotMatch(m.text, /NaN|undefined|null/);
    } finally { await page.close(); }
  });
}

test('Customers page: a store with too few buyers followed for 90 days says “Too early”, no share', opts, async () => {
  const today = new Date(Date.now() + 330 * 60e3).toISOString().slice(0, 10);
  const rows = []; for (let i = 0; i < 8; i++) rows.push({ customer_id: `s${i}`, day: C.keyPlus(today, -200), product_id: 'Rug', product_title: 'Rug', new_or_returning_customer: 'New', orders: 1, gross_sales: 2000, net_sales: 2000 });
  rows.push({ customer_id: 's0', day: C.keyPlus(today, -190), product_id: 'Rug', product_title: 'Rug', new_or_returning_customer: 'Returning', orders: 1, gross_sales: 2000, net_sales: 2000 });
  C._fixture = { 'sammsara-demo': { ...C.analyse(rows, { today }), capped: false, readAt: Date.now() } };
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  try {
    await page.goto(`${base}/?store=sammsara-demo#customers`); await page.waitForSelector('.cu-hero', { timeout: 15000 });
    const t = await page.innerText('#view');
    assert.match(t, /Too early to tell/); assert.doesNotMatch(t, /come back within/); assert.doesNotMatch(t, /NaN|undefined|null/);
  } finally { await page.close(); }
});

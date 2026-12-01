'use strict';
/* 4.15.0 (§40, docs/UI-CHECK.md): the AOV page in a real browser at 390 and 1440, a real move and a normal swing.
   4.16.0 layout (everything open): no sideways scroll, the before → after AOV on one line and visible without scrolling,
   nothing folded but "How it's counted", every tab fills with rows, the bridge adds up, no NaN; plus
   text ≥ 11 px, tap targets ≥ 32 px, the ladder visible above the fold on a phone, ladder adds up to the headline. */
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), os = require('os'), path = require('path');
let pw = null; try { pw = require(process.env.PLAYWRIGHT_PATH || 'playwright'); } catch { /* not installed: skip */ }
const opts = { skip: pw ? false : 'Playwright not found (set PLAYWRIGHT_PATH)' };
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'sw-ui-aov-'));
for (const k of ['ADMIN_PASSWORD', 'VIEW_PASSWORD', 'SHOPIFY_STORE', 'STORES', 'PERFORMITY_POC_API_URL', 'PERFORMITY_POC_API_KEY', 'AZURE_KEY_VAULT_URL']) delete process.env[k];
const scope = require('../src/scope'), AOV = require('../src/aov');
let base, server, browser;

const W = (key, orders, rows, disc, who) => ({
  key, tot: [{ orders, gross_sales: rows.reduce((s, r) => s + r[2], 0), discounts: -disc }],
  prod: rows.map(([t, o, g]) => ({ product_title: t, orders: o, gross_sales: g, discounts: 0 })),
  ord: Array.from({ length: orders }, (_, i) => ({ orders: 1, gross_sales: (rows.reduce((s, r) => s + r[2], 0) - disc) / orders + (i % 2 ? 300 : -300), discounts: 0 })),
  chan: [{ sales_channel: 'Online Store', orders, gross_sales: rows.reduce((s, r) => s + r[2], 0), discounts: -disc }],
  who: who(orders, rows.reduce((s, r) => s + r[2], 0) - disc),
  offer: [{ discount_name: 'SAVE25', orders: Math.round(orders / 2), discounts: -disc }],
});
const halves = (o, net) => [{ new_or_returning_customer: 'New', orders: Math.round(o * 0.6), gross_sales: net * 0.55, discounts: 0 }, { new_or_returning_customer: 'Returning', orders: o - Math.round(o * 0.6), gross_sales: net * 0.45, discounts: 0 }];
const names = ['Large Woven Rug with a very long name that has to wrap on a phone', 'Blue Rug', 'Floral Rug', 'Brown Rug', 'Teal Rug', 'Round Rug', 'Black Rug', 'Grey Rug', 'Ivory Runner', 'Jute Mat', 'Wool Throw', 'Doormat', 'Cushion Cover', 'Bath Mat'];
const REAL = AOV.ladder(
  W('2026-10', 231, names.map((n, i) => [n, 30 - i, (30 - i) * (5200 - i * 200)]), 30000, halves),
  W('2026-11', 381, names.map((n, i) => [n, 20 + (i % 3) * 8, (20 + (i % 3) * 8) * (3600 - i * 120)]), 60000, halves));
const UP = AOV.ladder(
  W('2026-10', 300, names.map((n, i) => [n, 20 + (i % 3) * 8, (20 + (i % 3) * 8) * (3600 - i * 120)]), 20000, halves),
  W('2026-11', 150, [['<img src=x onerror="window.__x=1">', 40, 40 * 9000], ...names.map((n, i) => [n, 24 - i, (24 - i) * (5200 - i * 200)])], 10000, halves));
const FLAT = AOV.ladder(
  W('2026-10', 900, [['Side Table', 400, 2000000], ['Wall Decor', 500, 2600000]], 100000, halves),
  W('2026-11', 600, [['Side Table', 260, 1310000], ['Wall Decor', 340, 1750000]], 70000, halves));

function save(r) {
  scope.run('sammsara-demo', () => {
    const now = Date.now(), keys = new Set([0, 330].map((z) => AOV.lastClosed(new Date(now + z * 60e3).toISOString().slice(0, 10))));
    const all = {}; for (const m of keys) all[m] = { at: now, r: { ...r, months: [AOV.monthsOf(m).a.key, m] } };
    AOV.file().write(all);
  });
}

test.before(async () => {
  if (!pw) return;
  ({ server } = require('../server'));
  await new Promise((ok) => server.listen(0, ok)); base = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await fetch(`${base}/api/demo?store=sammsara-demo`, { method: 'POST' })).status, 200);
  browser = await pw.chromium.launch(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {});
});
test.after(async () => { if (browser) await browser.close(); if (server && server.listening) await new Promise((ok) => server.close(ok)); });

const MEASURE = (firstSel) => {
  const vis = (e) => { if (e.closest('details:not([open])') && !e.closest('summary')) return false; const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const h1 = document.querySelector('.aov-hero .hn b'), lad = document.querySelector('.aov-hero .hn');
  const lh = h1 ? parseFloat(getComputedStyle(h1).lineHeight) || 24 : 24;
  const view = document.querySelector('#view'), first = document.querySelector(firstSel) || lad;
  let words = 0;
  if (first) { const w = document.createTreeWalker(view, NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) { if (first.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING || first.contains(n)) break; if (vis(n.parentElement)) words += (n.textContent.trim().match(/\S+/g) || []).length; } }
  const small = [...view.querySelectorAll('*')].filter((e) => vis(e) && [...e.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim()) && parseFloat(getComputedStyle(e).fontSize) < 11).map((e) => e.textContent.trim().slice(0, 30));
  const taps = [...view.querySelectorAll('button, summary, a')].filter(vis).filter((e) => e.getBoundingClientRect().height < 32).map((e) => e.textContent.trim().slice(0, 30));
  const ladderTop = lad ? lad.getBoundingClientRect().bottom : 1e9;
  return { tapsAll: taps, scrollX: document.documentElement.scrollWidth - document.documentElement.clientWidth, h1Lines: h1 ? Math.round(h1.getBoundingClientRect().height / lh) : 0, words, small, taps, ladderBottom: ladderTop, h: innerHeight, text: view.innerText };
};

for (const [label, fx] of [['real move', REAL], ['normal swing', FLAT], ['real rise', UP]]) {
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    test(`AOV page, ${label}, ${w}px: budgets`, opts, async () => {
      save(fx);
      const page = await browser.newPage({ viewport: { width: w, height: h } });
      try {
        await page.goto(`${base}/?store=sammsara-demo#aov`);
        await page.waitForSelector('#aov-ladder', { timeout: 15000, state: 'attached' });
                const m = await page.evaluate(MEASURE, '.aov-hero .hn');
        assert.ok(m.scrollX <= 0, `sideways scroll ${m.scrollX}px`);
        assert.ok(m.h1Lines <= 1, `AOV figure on ${m.h1Lines} lines`);
        assert.deepEqual(await page.$$eval('#view details', (d) => d.map((x) => x.id)), ['aov-how'], 'nothing folded but How it’s counted');
        assert.deepEqual(m.tapsAll, [], 'tap targets under 32px (list)');
        assert.deepEqual(m.small, [], 'text under 11px');
        assert.deepEqual(m.taps, [], 'tap targets under 32px');
        assert.ok(m.ladderBottom < m.h, `the AOV figure ends at ${m.ladderBottom}px of ${m.h}`);
        for (const tb of ['types', 'who', 'channel', 'offers', 'products']) { await page.click(`.aov-tabs [data-aovtab="${tb}"]`); await page.waitForSelector(`.aov-tabs [data-aovtab="${tb}"].on`); const tt = await page.innerText('#aov-tabbody'); assert.ok(tt.trim().length > 10, tb); assert.doesNotMatch(tt, /NaN|undefined/, tb); }
        const wf = await page.$$eval('#aov-ladder .wf-r b', (b) => b.map((x) => +x.textContent.replace(/[^\d−+-]/g, '').replace('−', '-')));
        assert.ok(Math.abs(wf[0] + wf.slice(1, -1).reduce((t, v) => t + v, 0) - wf[wf.length - 1]) <= wf.length, `bridge adds up: ${wf}`);
        if (fx === FLAT) { assert.match(m.text, /Within the usual ±₹[\d,]+ swing/); assert.doesNotMatch(m.text, /Nothing to fix/); }
        else if (fx === UP) {
          assert.match(m.text, /AOV up ₹[\d,]+ vs Oct/); assert.doesNotMatch(m.text, /Fewer orders had|didn’t keep up|made up for the lower AOV|Check its stock/);
          assert.match(m.text, /<img src=x/); assert.equal(await page.evaluate(() => window.__x), undefined, 'a product name is text, never HTML');
        } else { assert.match(m.text, /AOV down ₹[\d,]+ vs Oct/); assert.match(m.text, /Real move/); assert.match(m.text, /Check first/); assert.match(m.text, /Fewer orders had/); }
        assert.doesNotMatch(m.text, /NaN|undefined|null/);
      } finally { await page.close(); }
    });
  }
}

test('AOV page with no saved answer on a store not pulled from Shopify says so', opts, async () => {
  scope.run('sammsara-demo', () => AOV.file().write({}));
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  try {
    await page.goto(`${base}/?store=sammsara-demo#aov`);
    await page.waitForFunction(() => /AOV needs Shopify/.test(document.querySelector('#view').innerText), null, { timeout: 15000 });
  } finally { await page.close(); }
});

test('/api/aov refuses a month that is malformed, not ended, or older than 13 months', opts, async () => {
  for (const m of ['abc', '2026-13', '2099-01', '2000-01']) assert.equal((await fetch(`${base}/api/aov?store=sammsara-demo&month=${m}`)).status, 400, m);
  const ok = await (await fetch(`${base}/api/aov?store=sammsara-demo`)).json();
  assert.equal(ok.ok, true); assert.match(ok.month, /^\d{4}-\d{2}$/); assert.equal(ok.month, ok.last);
});

test('Check first follows the move: on a rise with fewer orders, a product that kept its share "held up" (no "Fewer", no "Check its stock")', opts, async () => {
  save(REAL);
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  try {
    await page.goto(`${base}/?store=sammsara-demo#aov`); await page.waitForSelector('#aov-ladder', { state: 'attached' });
    const lines = await page.evaluate(() => window.SW_AOV.checks({
      delta: 300, months: ['2026-10', '2026-11'], orders: [400, 200], sales: [1e6, 6e5], discPer: [100, 100], offers: [], rest: { n: 0 }, drafts: null,
      terms: { reach: 280, spend: 20, discount: 0, gifts: 0, other: 0 },
      rows: [{ k: 'Lamp', oneOff: false, o: [10, 8], per100: [2.5, 4], spend: [5000, 5000], reach: 280, spendFx: 0, total: 280 }] }, true));
    assert.equal(lines.length, 1); assert.match(lines[0], /^Lamp held up: 10 → 8 orders, but 2\.5% → 4\.0% of orders\.$/);
    const down = await page.evaluate(() => window.SW_AOV.checks({
      delta: -300, months: ['2026-10', '2026-11'], orders: [200, 200], sales: [1e6, 9e5], discPer: [100, 100], offers: [], rest: { n: 0 }, drafts: null,
      terms: { reach: -280, spend: -20, discount: 0, gifts: 0, other: 0 },
      rows: [{ k: 'Lamp', oneOff: false, o: [10, 4], per100: [5, 2], spend: [5000, 5000], reach: -280, spendFx: 0, total: -280 }, { k: 'Mug', oneOff: true, o: [2, 0], per100: [1, 0], spend: [9000, null], reach: -60, spendFx: 0, total: -60 }] }, true));
    assert.match(down[0], /^Fewer orders had Lamp: 10 → 4 \(5\.0% → 2\.0% of orders\)\. Check its stock, ads and page\.$/);
    assert.match(down[1], /^1 one-off product \(under 5 orders\) is in the move/);
  } finally { await page.close(); }
});

test('AOV page: a product’s empty days sit on its row and in its Check first line; an unreliable count says so', opts, async () => {
  const r = JSON.parse(JSON.stringify(REAL));
  r.rows[0].out = { n: 3, partial: false, trust: true, a: { days: 31, all: 4, some: 0, off: 0, full: false }, b: { days: 30, all: 9, some: 2, off: 0, full: false } };
  if (r.rows[1]) r.rows[1].out = { n: 1, partial: false, trust: false, a: { days: 31, all: 0, some: 0, off: 0, full: true }, b: { days: 30, all: 0, some: 0, off: 0, full: true } };
  save(r);
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  try {
    await page.goto(`${base}/?store=sammsara-demo#aov`); await page.waitForSelector('#aov-tabbody .aov-mv');
    const rows = await page.$$eval('#aov-tabbody .aov-mv', (rs) => rs.map((x) => x.innerText.replace(/\s+/g, ' ')));
    assert.match(rows[0], /out 9 of 30 days in Nov \(Oct: 4\)/);
    if (r.rows[1]) assert.match(rows[1], /stock count not reliable/);
    const chk = await page.innerText('#aov-check').catch(() => '');
    if (/Fewer orders had/.test(chk)) assert.doesNotMatch(chk, /Check its stock, ads and page/, 'with a stock record the line says what the record shows');
  } finally { await page.close(); }
});

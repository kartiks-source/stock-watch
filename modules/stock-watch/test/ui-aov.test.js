'use strict';
/* 4.15.0 / 4.19.0 (§40, docs/UI-CHECK.md): the AOV page in a real browser at 390 and 1440, a real move, a normal swing and a rise.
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
        await page.waitForSelector('#aov-levers', { timeout: 15000, state: 'attached' });
        const m = await page.evaluate(MEASURE, '.aov-hero .hn');
        assert.ok(m.scrollX <= 0, `sideways scroll ${m.scrollX}px`);
        assert.ok(m.h1Lines <= 1, `AOV figure on ${m.h1Lines} lines`);
        assert.deepEqual(await page.$$eval('#view details', (d) => d.map((x) => x.id)), ['aov-how'], 'nothing folded but How it’s counted');
        assert.deepEqual(m.small, [], 'text under 11px');
        assert.deepEqual(m.taps, [], 'tap targets under 32px');
        assert.ok(m.ladderBottom < m.h, `the AOV figure ends at ${m.ladderBottom}px of ${m.h}`);
        /* the ₹ cards add up to the move */
        const v = (id) => page.$eval(`#aov-l-${id} > b`, (b) => +b.textContent.replace(/[^\d−+-]/g, '').replace('−', '-')).catch(() => 0);
        const sum = (await v('mix')) + (await v('spend')) + (await v('disc')) + (await v('gift')) + (await v('custom'));
        const hl = await page.$$eval('.aov-hero .hn b, .aov-hero .hn .was', (e) => e.map((x) => x.textContent));
        assert.ok(hl.length >= 2, 'the headline shows this month and last');
        assert.match(await page.innerText('#aov-levers'), new RegExp(`= ${sum < 0 ? '−' : '\\+'}₹`), `cards add up (${sum})`);
        /* every card opens its own detail in place, and closes again */
        const keys = await page.$$eval('[data-aovlv]', (b) => [...new Set(b.map((x) => x.dataset.aovlv))]);
        for (const k of keys) {
          await page.click(`#aov-l-${k}`); await page.waitForSelector('#aov-dp');
          const t = await page.innerText('#aov-dp'); assert.ok(t.trim().length > 20, k); assert.doesNotMatch(t, /NaN|undefined|null/, k);
          const o = await page.evaluate(MEASURE, '.aov-hero .hn'); assert.ok(o.scrollX <= 0, `${k} opened: sideways ${o.scrollX}`); assert.deepEqual(o.small, [], `${k}: small text`); assert.deepEqual(o.taps, [], `${k}: small taps`);
        }
        await page.click(`#aov-l-${keys[keys.length - 1]}`); assert.equal(await page.$('#aov-dp'), null, 'a second tap closes it');
        if (fx === FLAT) {
          assert.match(m.text, /Held steady: inside the usual ±₹[\d,]+ swing/);
          assert.equal(await page.$$eval('#view .neg, #view .w-push, #view .ap-out, #view .is-neg', (x) => x.length), 0, 'a calm month shows no red');
        } else if (fx === UP) {
          assert.match(m.text, /Up ₹[\d,]+ an order/); assert.doesNotMatch(m.text, /restock|check its ads|smaller/i);
          assert.match(m.text, /<img src=x/); assert.equal(await page.evaluate(() => window.__x), undefined, 'a product name is text, never HTML');
        } else {
          assert.match(m.text, /Down ₹[\d,]+ an order/); assert.match(m.text, /so this is real/); assert.match(m.text, /What moved it/); assert.match(m.text, /orders → check its ads/);
        }
        assert.ok(await page.$$eval('#aov-products .ap-r', (r) => r.length) <= 9, 'at most 8 products and the one-off row');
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

test('Check first follows the move and ends in what to do; small bridge steps join “Other”', opts, async () => {
  save(REAL);
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  try {
    await page.goto(`${base}/?store=sammsara-demo#aov`); await page.waitForSelector('#aov-levers', { state: 'attached' });
    const up = await page.evaluate(() => window.SW_AOV.checks({
      delta: 300, months: ['2026-10', '2026-11'], orders: [400, 200], sales: [1e6, 6e5], discPer: [100, 100], offers: [], rest: { n: 0 }, drafts: null,
      terms: { reach: 280, spend: 20, discount: 0, gifts: 0, other: 0 },
      rows: [{ k: 'Lamp', oneOff: false, o: [10, 8], per100: [2.5, 4], spend: [5000, 5000], reach: 280, spendFx: 0, total: 280 }] }, true));
    assert.deepEqual(up, [], 'a rise with fewer orders of a product is not a thing to fix');
    const R0 = { delta: -300, months: ['2026-10', '2026-11'], orders: [200, 200], sales: [1e6, 9e5], discPer: [100, 100], offers: [], rest: { n: 0 }, drafts: null,
      terms: { reach: -280, spend: -20, discount: 0, gifts: 0, other: 0 },
      rows: [{ k: 'Lamp', oneOff: false, o: [10, 4], per100: [5, 2], spend: [5000, 5000], reach: -280, spendFx: 0, total: -280 }, { k: 'Mug', oneOff: true, o: [2, 0], per100: [1, 0], spend: [9000, null], reach: -60, spendFx: 0, total: -60 }] };
    const down = await page.evaluate((r) => window.SW_AOV.checks(r, true), R0);
    assert.deepEqual(down, ['<b>Lamp</b>: 10 → 4 orders → check its ads and product page.'], 'one-off products never get a line');
    assert.deepEqual(await page.evaluate((r) => window.SW_AOV.checks(r, false), R0), [], 'a move inside the swing has nothing to check');
    const out = await page.evaluate((r) => { r.rows[0].out = { n: 1, trust: true, b: { days: 30, all: 9, some: 0, off: 0, full: false } }; return window.SW_AOV.checks(r, true); }, R0);
    assert.match(out[0], /out of stock 9 of 30 days in Nov → restock it/);
    const lines = await page.evaluate(() => window.SW_AOV.bridgeLines({ delta: -300, terms: { reach: -280, spend: -14, discount: -6, gifts: 0, other: 0 }, offers: [] }));
    assert.deepEqual(lines.map((l) => l.label), ['Cheaper mix of products', 'Other small changes']);
    assert.equal(Math.round(lines[1].v), -20);
  } finally { await page.close(); }
});

test('AOV page: a product’s empty days sit on its row as a chip; an unreliable count shows “?”', opts, async () => {
  const r = JSON.parse(JSON.stringify(REAL));
  const top = [...r.rows].filter((x) => !x.oneOff).sort((a, b) => Math.abs(b.total) - Math.abs(a.total));
  top[0].out = { n: 3, partial: false, trust: true, a: { days: 31, all: 4, some: 0, off: 0, full: false }, b: { days: 30, all: 9, some: 2, off: 0, full: false } };
  top[1].out = { n: 1, partial: false, trust: false, a: { days: 31, all: 0, some: 0, off: 0, full: true }, b: { days: 30, all: 0, some: 0, off: 0, full: true } };
  save(r);
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  try {
    await page.goto(`${base}/?store=sammsara-demo#aov`); await page.waitForSelector('#aov-products .ap-r');
    const rows = await page.$$eval('#aov-products .ap-r', (rs) => rs.map((x) => x.innerText.replace(/\s+/g, ' ')));
    assert.match(rows[0], /Out 9 of 30 days/);
    assert.match(rows[1], /\?/);
    assert.match(await page.innerText('#aov-products'), /\? = our stock count/);
  } finally { await page.close(); }
});

test('4.23.0: the shared period bar drives AOV (any period against the same days before); Out now greys it with a reason', opts, async () => {
  save(REAL); AOV._fixture = { 'sammsara-demo': REAL };
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  try {
    await page.goto(`${base}/?store=sammsara-demo#aov`); await page.waitForSelector('#aov-levers', { state: 'attached' });
    await page.click('.top .range button[data-days="30"]');
    await page.waitForFunction(() => / vs \d/.test(document.querySelector('.aov-step .mname').textContent), null, { timeout: 15000 });
    const lab = await page.textContent('.aov-step .mname');
    assert.match(lab, /^\d{1,2} \w{3}–\d{1,2} \w{3} vs \d{1,2} \w{3}–\d{1,2} \w{3}$/, lab);
    assert.equal(await page.$eval('.top .range button[data-days="30"]', (b) => b.classList.contains('on')), true);
    await page.click('.aov-step .mstep[aria-label="Last whole month"]');
    await page.waitForFunction(() => /^\w{3} vs \w{3}/.test(document.querySelector('.aov-step .mname').textContent), null, { timeout: 15000 });
    await page.goto(`${base}/?store=sammsara-demo#best`); await page.waitForSelector('.top .range button');
    assert.deepEqual(await page.$$eval('.top .range button', (b) => b.filter((x) => !x.disabled).length), 0, 'Out now: every period greyed');
    assert.match(await page.getAttribute('.top .range button[data-days="month"]', 'title'), /today’s stock/);
  } finally { AOV._fixture = null; await page.close(); }
});

test('4.24.0 colours: on a real rise, what raised AOV is green and nothing is red for helping; a calm month has neither', opts, async () => {
  save(UP);
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  try {
    await page.goto(`${base}/?store=sammsara-demo#aov`); await page.waitForSelector('#aov-levers', { state: 'attached' });
    const g = await page.$$eval('.aov-l > b.gain, .ap-v.gain', (e) => e.map((x) => x.textContent));
    assert.ok(g.length && g.every((t) => t.startsWith('+')), `green only for rises: ${g}`);
    const red = await page.$$eval('.aov-l > b.neg, .ap-v.neg', (e) => e.map((x) => x.textContent));
    assert.ok(red.every((t) => t.startsWith('−')), `red only for falls: ${red}`);
    save(FLAT); await page.reload(); await page.waitForSelector('#aov-levers', { state: 'attached' });
    assert.equal(await page.$$eval('#view .gain, #view .neg, #view .is-good.aov-say, #view .is-neg', (e) => e.length), 0, 'a month inside the swing stays grey');
  } finally { await page.close(); }
});

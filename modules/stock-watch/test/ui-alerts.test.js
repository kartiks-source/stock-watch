'use strict';
/*
 * 4.10.0 in the browser (P7): the Alerts list is one compact block at the top of Out now; the drawer's rough ₹ line for a product whose
 * group is blocked by the count, with a 30+ day closure named; agency wording; 1440x900 and 390x844 with no sideways scroll. Demo data
 * with the answers set in the route (so each case is shown).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
let pw = null;
try { pw = require(process.env.PLAYWRIGHT_PATH || 'playwright'); } catch { /* not installed: skip */ }
const opts = { skip: pw ? false : 'Playwright not found (set PLAYWRIGHT_PATH)' };
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'sw-ui-alerts-'));
for (const k of ['ADMIN_PASSWORD', 'VIEW_PASSWORD', 'SHOPIFY_STORE', 'STORES', 'PERFORMITY_POC_API_URL', 'PERFORMITY_POC_API_KEY']) delete process.env[k];
const { server } = require('../server');
const SIZES = [[1440, 900], [390, 844]];
const BRAND_WORDS = /\b(order today|order now|reorder|purchase order|PO\b|profit|your store|founder|brand ops)/i;
let base, browser;
test.before(async () => {
  if (!pw) return;
  await new Promise((ok) => server.listen(0, ok)); base = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await fetch(`${base}/api/demo?store=sammsara-demo`, { method: 'POST' })).status, 200);
  browser = await pw.chromium.launch(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {});
});
test.after(async () => { if (browser) await browser.close(); if (server.listening) await new Promise((ok) => server.close(ok)); });
const sideways = (pg) => pg.evaluate(() => document.documentElement.scrollWidth - innerWidth);
async function page(w, h, url, ready, route) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h } }), pg = await ctx.newPage(); pg.errors = []; pg.on('pageerror', (e) => pg.errors.push(e.message));
  if (route) await pg.route(route.match, async (r) => { const res = await r.fetch(), j = await res.json(); route.edit(j); await r.fulfill({ response: res, json: j }); });
  await pg.goto(base + url); await pg.waitForSelector(ready); return pg;
}
const ALERTS = { ready: true, webhook: false, note: 'Sold-out pages: ads pointing at them lead to a page that can’t be bought.', items: [
  { type: 'sold_out', product: 'Canvas Bag One', productId: 'P1', text: 'Canvas Bag One: page shows sold out since 20 Nov (best seller).', at: 1, time: '10:05', open: true },
  { type: 'back', product: 'Canvas Bag Two', productId: 'P2', text: 'Canvas Bag Two: can be bought again (2 of 3 options for sale).', at: 1, time: '11:40', open: false },
  { type: 'orders_waiting', product: 'Canvas Bag Three', productId: 'P3', text: 'Canvas Bag Three: at least 4 pieces ordered, waiting for stock.', at: 1, time: '09:00', open: true },
  { type: 'running_low', product: 'Side Table One', productId: 'P4', text: 'Side Table One: running low, about 9 days of stock left at its own pace.', at: 1, time: '09:00', open: true },
  { type: 'long_sold_out', product: 'Canvas Bag Four', productId: 'P5', text: 'Canvas Bag Four: sold out for 14 days (#2 best seller).', at: 1, time: '09:00', open: true },
  { type: 'sold_out', product: 'Canvas Bag Five', productId: 'P6', text: 'Canvas Bag Five: page shows sold out since 21 Nov.', at: 1, time: '08:05', open: true },
] };

test('Out now: the Alerts are one closed line at the top ("N alerts"); opened: every alert, the ads line once, agency words, no dates that clash with the rows, no sideways scroll', opts, async () => {
  for (const [w, h] of SIZES) {
    const pg = await page(w, h, '/?store=sammsara-demo#best', '#view .headline h1', { match: /\/api\/brand/, edit: (j) => { j.alerts = ALERTS; j.health = { keep: 0.7 }; } });
    assert.equal(await pg.$$eval('#view .alerts', (e) => e.length), 1, 'one block');
    const closed = await pg.$eval('#alerts', (e) => e.getBoundingClientRect().height); assert.ok(closed <= 46, `one closed line: ${closed}px`);
    assert.match((await pg.textContent('#alerts > summary')).replace(/\s+/g, ' ').trim(), /^6 alerts today and still open$/);
    await pg.click('#alerts > summary');
    assert.ok(await pg.$eval('#alerts', (e) => e === document.querySelector('#view').firstElementChild), 'at the top of Out now');
    const lines = await pg.$$eval('#alerts .alist li', (e) => e.map((x) => x.textContent.trim()));
    assert.equal(lines.length, 6, 'opened: every alert'); assert.match(lines[0], /^Sold out Canvas Bag One: page shows sold out\b/); assert.ok(!/ since \d+ \w{3}/.test(lines[0]), 'no date: the alert log starts later than many stock-outs');
    assert.equal((( await pg.innerText('#alerts')).match(/can’t be bought/g) || []).length, 1, 'the ads line once');
    assert.equal(await pg.$('#alerts-more'), null, 'no second fold');
    assert.match(await pg.innerText('#alerts'), /Products set to keep selling at 0 never show as sold out\./);
    for (const l of lines) assert.ok(!BRAND_WORDS.test(l), l);
    const hh = await pg.$eval('#alerts', (e) => e.getBoundingClientRect().height); assert.ok(hh < (w < 760 ? 280 : 300), `compact when open: ${hh}`);
    assert.equal(await sideways(pg), 0, `${w}`); assert.deepEqual(pg.errors, []);
    await pg.context().close();
  }
});

test('Out now with no alerts: no block at all (4.13.0: nothing to say, nothing shown); nothing when alerts aren\'t ready (rows held, demo)', opts, async () => {
  const pg = await page(1440, 900, '/?store=sammsara-demo#best', '#view .headline h1', { match: /\/api\/brand/, edit: (j) => { j.alerts = { ready: true, items: [] }; } });
  assert.equal(await pg.$('#alerts'), null); await pg.context().close();
  const p2 = await page(1440, 900, '/?store=sammsara-demo#best', '#view .headline h1'); assert.equal(await p2.$('#alerts'), null); await p2.context().close();
});

test('drawer: the rough ₹ line (only days the page was closed), a 30+ day closure named with no figure, closures counted once', opts, async () => {
  for (const [w, h] of SIZES) {
    const pg = await page(w, h, '/?store=sammsara-demo#best', w < 760 ? '#view .mcard' : '#view table[data-table="best"] tbody tr', { match: /\/api\/product\//, edit: (j) => {
      if (!j.profile || !j.profile.ok) return;
      Object.assign(j.profile, { stockSeen: 'unseen', seen: { seen: 1, of: 50, net: 50, netSeen: 1 }, withheld: { code: 'g3', reason: 'Shopify can see stock-outs for 0% of best-seller sales (needs 80%)' }, missed: { value: null, units: null, later: null }, could: null,
        rough: { lost: 114107, low: 31314, high: 230251, days: 46, count: 3, long: [{ from: '2026-08-13', to: '2026-11-27', days: 106.5, open: true }], months: {} } });
      j.profile.outs = { ...j.profile.outs, times: 4, closures: 4, merged: 2, days: 152.5 };
      const ms = j.profile.months || [], n = ms.length;
      if (n >= 3) { Object.assign(ms[n - 1], { daysOut: 5, missed: null, rough: 9000 }); Object.assign(ms[n - 2], { daysOut: 4, missed: null, roughWhy: { why: 'incomplete', share: 0.108 } }); Object.assign(ms[n - 3], { daysOut: 30, missed: null, roughWhy: { why: 'long' } }); }
    } });
    await pg.click(w < 760 ? '#view .mcard' : '#view table[data-table="best"] tbody tr'); await pg.waitForSelector('#drawer .pstory');
    const story = await pg.innerText('#drawer .pstory');
    assert.match(story, /Ran out 4 times/, 'closures, one count'); assert.match(story, /Rough estimate ₹1\.1 lakh \(₹31k–₹2\.3 lakh\) · only days the page was closed\. A 106-day closure from 13 Aug \(still closed\) has no estimate\./);
    assert.match(await pg.innerText('#out-tile small'), /merged where the page never reopened/);
    const dt = await pg.$eval('#drawer', (e) => e.textContent.replace(/\s+/g, ' '));   // 4.13.0: month by month is folded, one tap away
    assert.match(dt, /rough ₹9k on the days its page was closed/, 'the months show it');
    assert.match(dt, /left out: sales record incomplete that month \(11% of sales missing product detail\)/); assert.match(dt, /closure over 30 days, no estimate/);
    assert.ok(!/The sum is under Why this number/.test(await pg.innerText('#drawer')), 'no pointer to a sum that isn\'t there');
    assert.equal(await pg.innerText('#missed-tile b'), 'rough ₹1.1 lakh'); assert.match(await pg.innerText('#missed-tile small'), /only days the page was closed/);
    assert.ok(!BRAND_WORDS.test(story));
    assert.equal(await sideways(pg), 0, `${w}`); assert.deepEqual(pg.errors, []);
    await pg.context().close();
  }
});

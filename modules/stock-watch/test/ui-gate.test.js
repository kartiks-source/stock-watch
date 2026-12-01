'use strict';
/*
 * 4.9.0 in the browser (LOGIC §36), P7: a brand that can't be measured shows no missed-sales ₹ on the home page, Out now, All products,
 * the drawer or the exports; one plain line says why; the health line, pieces waiting and page-closed days read in agency words; 1440x900
 * and 390x844 with no sideways scroll. The same made-up store as test/gate-server.test.js (G3 fails for both groups).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
let pw = null;
try { pw = require(process.env.PLAYWRIGHT_PATH || 'playwright'); } catch { /* not installed: skip */ }
const opts = { skip: pw ? false : 'Playwright not found (set PLAYWRIGHT_PATH)' };
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'sw-ui-gate-'));
for (const k of ['ADMIN_PASSWORD', 'VIEW_PASSWORD', 'SHOPIFY_STORE', 'STORES', 'PERFORMITY_POC_API_URL', 'PERFORMITY_POC_API_KEY', 'AZURE_KEY_VAULT_URL']) delete process.env[k];
const { keyPlus } = require('../src/agency');
const scope = require('../src/scope'), store = require('../src/store'), year = require('../src/year');
const DAYS = 390, TO = keyPlus(new Date().toISOString().slice(0, 10), -1), FROM = keyPlus(TO, -(DAYS - 1)), DAY = (i) => keyPlus(FROM, i);
const SIZES = [[1440, 900], [390, 844]];
/* words the agency's screens never use (they belong to the brand's own tools) */
const BRAND_WORDS = /\b(order today|order now|reorder|purchase order|PO\b|profit|your store|lost to stock-outs)/i;

function made(ids) {
  const y = { v: year.VERSION, zone: 'UTC', days: 400, at: Date.now(), ok: true, done: true, sales: { from: FROM, to: TO, by: {}, all: {} }, moves: { from: FROM, to: TO, by: {} }, anchor: { at: Date.now(), day: keyPlus(TO, 1), levels: {} } };
  ids.forEach((id, k) => {
    const out = (i) => (i >= DAYS - 70 + k % 5 && i < DAYS - 60 + k % 5) || (i >= DAYS - 25 + k % 5 && i < DAYS - 18 + k % 5) || (k < 3 && i >= DAYS - 8);
    const by = {}, mv = {}; let was = 40;
    for (let i = 0; i < DAYS; i++) {
      const L = out(i) ? 0 : 40, full = L > 0 && was > 0, u = full && (i + k) % 2 === 0 ? 1 : 0, p = k < 5 ? 2000 : 500;
      if (u) { by[DAY(i)] = [u, u * p, 0, u * p]; const t = y.sales.all[DAY(i)] || (y.sales.all[DAY(i)] = [0, 0]); t[0] += u; t[1] += u * p; }
      if (L !== was) mv[DAY(i)] = L - was; was = L;
    }
    y.sales.by[id] = by; y.moves.by[id] = mv; y.anchor.levels[id] = was;
  });
  return y;
}
let base, server, browser, ids;
test.before(async () => {
  if (!pw) return;
  ({ server } = require('../server'));
  await new Promise((ok) => server.listen(0, ok)); base = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await fetch(`${base}/api/demo?store=sammsara-demo`, { method: 'POST' })).status, 200);
  scope.run('sammsara-demo', () => {
    ids = [...new Set(store.load().stock.map((r) => String(r.variantId)))].slice(0, 20);
    year.save(made(ids));
    /* a catalog for every demo variant (as a Shopify pull keeps), stock now = the walk's anchor; 4 pieces ordered with no stock to send */
    const d = store.load(); d.catalog = {};
    for (const r of d.stock) { const id = String(r.variantId); d.catalog[id] = { productId: id, product: r.product, variant: r.variant, sku: r.sku, price: r.price, active: true, tracked: true, stock: 40 }; }
    ids.forEach((id, k) => { d.catalog[id].stock = k < 3 ? 0 : 40; });
    d.catalog[ids[0]].waiting = 4;
    /* the daily health check's answer and a page-closed record, as the pull would write them */
    fs.writeFileSync(path.join(scope.dir(), 'health.json'), JSON.stringify({ v: 1, day: TO, at: Date.now(), from: keyPlus(TO, -89), to: TO, channels: [{ name: 'Some Checkout', pieces: 400, drops: 0, share: 0, verdict: 'never' }, { name: 'Online Store', pieces: 90, drops: 90, share: 1, verdict: 'reduces' }], reasons: [], counted: [] }));
    fs.writeFileSync(path.join(scope.dir(), 'availability.json'), JSON.stringify({ v: 1, by: { [ids[0]]: [[keyPlus(TO, -20), 0], [keyPlus(TO, -8), 1]] } }));
    require('../src/health').reset(); require('../src/availability').reset(); require('../src/cache').bump();
  });
  browser = await pw.chromium.launch(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {});
});
test.after(async () => { if (browser) await browser.close(); if (server && server.listening) await new Promise((ok) => server.close(ok)); });
async function page(w, h, url, ready) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, acceptDownloads: true }), pg = await ctx.newPage();
  pg.errors = []; pg.on('pageerror', (e) => pg.errors.push(e.message));
  await pg.goto(base + url); await pg.waitForSelector(ready); return pg;
}
const sideways = (pg) => pg.evaluate(() => document.documentElement.scrollWidth - innerWidth);
const MISSED = /missed (about )?₹|₹\s?[\d.,]+(k| lakh| Cr)?\s*(missed|a day)/i;

test('home: "Missed sales can’t be measured yet" with its reason in one line; no boxes or columns of dashes; the 12 months list who ran out, "not counted yet"; the health line', opts, async () => {
  for (const [w, h] of SIZES) {
    for (const sc of ['best', 'all']) {
      const pg = await page(w, h, `/?store=sammsara-demo&view=${sc}`, '#view .brand-h h1');
      if (sc === 'all' && await pg.$('.scope button[data-scope="all"]')) { await pg.click('.scope button[data-scope="all"]'); await pg.waitForFunction(() => /products ran out/.test(document.querySelector('.brand-h h1').textContent)); }
      assert.match(await pg.innerText('.brand-h h1'), /ran out in [^.]*\.$/, '4.12.0: one sentence');
      assert.equal((await pg.textContent('#gate-why')).trim(), `Why: Shopify keeps a reliable stock count for only 0% of best-seller sales (we need 80%), so we can’t count a ₹ for their empty days.`);   // inside "How sure are we?"
      assert.equal((await pg.textContent('#tile-missed .tv')).trim(), 'can’t measure yet');
      assert.match(await pg.textContent('#tile-missed .fixlink'), /^(\d+ fix(es)? ›|why ›)$/, '4.14.0: the dead end points to a to-do list');
      if (/fix/.test(await pg.textContent('#tile-missed .fixlink'))) {
        await pg.click('#tile-missed'); await pg.waitForFunction(() => document.getElementById('fixes').open);
        const fx = await pg.$$eval('#fixes li', (e) => e.map((x) => x.textContent));
        assert.ok(fx.some((x) => /sales channels? don’t lower Shopify stock \(\d+% of items, 90 days\)|A sales channel doesn’t lower Shopify stock \(\d+% of items, 90 days\)/.test(x)), `the channel that skips stock: ${fx}`);
        const lh = await pg.$$eval('#fixes li', (e) => e.map((x) => Math.round(x.getBoundingClientRect().height / (parseFloat(getComputedStyle(x).lineHeight) || 18)))); assert.ok(lh.every((n) => n <= 2), `${w}: each fix ≤ 2 lines (${lh})`);
        assert.ok(fx.length <= 3 && !fx.some((x) => /reliable stock count/.test(x)), 'causes only, at most 3');
        assert.match(await pg.textContent('#fixes'), /expect 6–12 months before this check can pass|Even after these fixes, keep-selling items stop this check reaching 80%\./); assert.equal(await pg.$eval('#how-sure', (d) => d.open), false, 'its own section, not "How sure are we?"');
        await pg.evaluate(() => { document.getElementById('fixes').open = false; window.scrollTo(0, 0); });
      } assert.equal(await pg.$('#tile-could'), null); assert.deepEqual(await pg.$$eval('#tiles3 .tl', (e) => e.map((x) => x.textContent)), ['Missed', 'Net sales'], 'in words, no dashes');
      assert.deepEqual(await pg.$$eval('.ptable thead th', (e) => e.map((x) => x.textContent)), ['Month', 'Net sales', 'Ran out'], 'no columns of dashes');
      assert.ok(await pg.isVisible('.ptable thead th:last-child'), `${w}: Ran out shown, phones too`); assert.equal(await pg.innerText('.ptable thead th:last-child'), 'Ran out');
      assert.ok(await pg.$('#olist .orow'), 'the stand-in store has rows that ran out this month');
      assert.equal(await pg.$('#olist .omoney'), null, 'month list: no money part when nothing has ₹'); assert.equal(await pg.$('#olist .osort'), null, 'no ₹/Rank switch');
      if (w < 760) { const [rh, nw, rw] = await pg.$eval('#olist .orow', (r) => [r.getBoundingClientRect().height, r.querySelector('.oname').getBoundingClientRect().width, r.getBoundingClientRect().width]); assert.ok(nw >= rw * 0.55, `phone: the name keeps its width (${nw} of ${rw})`); assert.ok(rh < 110, `phone: row ${rh}px`); }
      if (await pg.$('#zero-month')) assert.ok(!/put a price|estimate/.test(await pg.innerText('#zero-month')), 'nothing has a price: no "can’t put a price" or "estimate"');
      await pg.click('.y12'); await pg.waitForSelector('.y12.on');
      assert.match(await pg.innerText('#view .panel h2'), /^Net sales each month$/); assert.ok(!/missed sales/.test(await pg.innerText('#view .panel .panel-head .muted')), 'no legend for a bar that is never drawn');
      assert.ok((await pg.$$eval('.heat .hrow:not(.hhead)', (e) => e.length)) > 0, 'who ran out, and when, still listed');
      assert.equal(await pg.$('.heat .hv'), null, 'no Missed column when nothing is measured'); assert.ok(!/Missed/.test(await pg.innerText('.heat .hhead')));
      assert.equal(await pg.$$eval('.ptable thead th', (e) => e.length), 3);
      await pg.click('.y12'); await pg.waitForFunction(() => !document.querySelector('.y12.on'));
      assert.ok(await pg.isVisible('.ptable tbody tr td:nth-child(2)'), 'net sales shown, phones too');
      assert.ok(!/Shopify keeps a reliable stock count for \d+% of sales\./.test(await pg.innerText('.brand-h')), 'the box is left out when the reason already says it');
      assert.ok(!MISSED.test(await pg.innerText('#view')), 'no missed ₹ on the page');
      for (const sel of ['#gate-why', '.brand-h .note']) for (const t of await pg.$$eval(sel, (e) => e.map((x) => x.textContent))) assert.ok(!BRAND_WORDS.test(t), t);
      assert.equal(await sideways(pg), 0, `${w} ${sc}`); assert.deepEqual(pg.errors, []);
      await pg.context().close();
    }
  }
});

test('Out now: no ₹ in any row; the reason in one line; "4 pieces waiting for stock" on its row', opts, async () => {
  for (const [w, h] of SIZES) {
    const pg = await page(w, h, '/?store=sammsara-demo#best', w < 760 ? '#view .mcard' : '#view table[data-table="best"] tbody tr');
    if (await pg.$('.scope button[data-scope="all"]')) { await pg.click('.scope button[data-scope="all"]'); await pg.waitForTimeout(200); }
    const v = await pg.innerText('#view');
    assert.match(v, /Missed sales can’t be measured yet \(see the Brand report\)\./);   // 4.13.0: Out now says it in one line; the reason is on the Brand report
    assert.ok(!/– missed/.test(v), 'no red "– missed"');
    if (w >= 760) { const heads = await pg.$$eval('#view table[data-table="best"] thead th', (t) => t.map((x) => x.textContent)); assert.ok(!heads.some((h) => /Missed|Costs a day|if in stock/i.test(h)), `no columns of dashes: ${heads.join('|')}`); assert.ok(heads.includes('Empty days in ' + new Date().toLocaleString('en', { month: 'short' })) || heads.some((x) => /^Empty days/.test(x)), 'the empty days stay (4.13.0: the pace is in the product panel)'); }
    assert.equal((v.match(/can’t be measured yet/g) || []).length, 1, 'said once');
    assert.ok(!MISSED.test(v), 'no missed ₹'); assert.ok(!/₹[\d.,]+(k| lakh| Cr)?\s*a day/.test(v), 'no ₹ a day');
    assert.match(v, /4 pieces ordered, waiting for stock/); assert.ok(!BRAND_WORDS.test('4 pieces ordered, waiting for stock'));
    assert.equal(await sideways(pg), 0, `${w}`); assert.deepEqual(pg.errors, []);
    await pg.context().close();
  }
});

test('All products: the missed column shows – for every product of the made-up store', opts, async () => {
  for (const [w, h] of SIZES) {
    const pg = await page(w, h, '/?store=sammsara-demo#products', '#view');
    await pg.waitForFunction(() => document.querySelectorAll('#view table tbody tr, #view .mcard').length > 0);
    const v = await pg.innerText('#view');
    assert.ok(!MISSED.test(v), `no missed ₹: ${(v.match(MISSED) || [])[0]}`);
    assert.equal(await sideways(pg), 0, `${w}`); assert.deepEqual(pg.errors, []);
    await pg.context().close();
  }
});

test('drawer: missed tiles "can’t measure yet", the reason in the story, no ₹ in Why this number; page-closed days and pieces waiting', opts, async () => {
  for (const [w, h] of SIZES) {
    const pg = await page(w, h, '/?store=sammsara-demo', '#view .brand-h h1');
    await pg.evaluate((v) => { const b = document.createElement('button'); b.dataset.product = v; b.id = 'open-it'; document.body.append(b); b.click(); }, ids[0]);
    await pg.waitForSelector('#drawer .pstory');
    const tileB = await pg.innerText('#missed-tile b'), rough = /^rough ₹/.test(tileB);   // 4.10.0 (ADR-0019): a G3-blocked, stop-at-0 product shows its rough figure in the panel only
    assert.match(tileB, /^(can’t measure yet|not known|rough ₹[\d.,]+(k| lakh)?)$/, 'no other ₹');
    if (rough) assert.match(await pg.innerText('#missed-tile small'), /only days the page was closed/);
    assert.match(await pg.innerText('#drawer .pstory'), rough ? /Rough estimate ₹[\d.,]+(k| lakh)?( \([^)]*\))? · only days the page was closed/ : /Missed sales can’t be measured yet: Shopify keeps a reliable stock count for only 0% of best-seller sales \(we need 80%\), so we can’t count a ₹ for their empty days\./);
    assert.match(await pg.innerText('#page-closed'), /^Page showed sold out on 9 of 21 days recorded \(our record starts \d+ \w{3} \d{4}\)\.$/);
    assert.ok(await pg.$eval('#page-closed', (e) => !!e.closest('.ycal') || !document.querySelector('#drawer .ycal')), 'beside the day calendar (or alone when it is hidden)');
    assert.match(await pg.innerText('#stock-tile small'), /4 pieces ordered, waiting for stock/);
    await pg.click('#why > summary');
    const why = await pg.innerText('#why');
    assert.ok(!/₹\s?\d/.test(why), `no ₹ figure in Why this number: ${why.slice(0, 400)}`);
    assert.match(why, /can’t be measured for this group yet/);
    for (const t of [await pg.innerText('#page-closed'), await pg.innerText('#stock-tile small')]) assert.ok(!BRAND_WORDS.test(t), t);
    assert.equal(await sideways(pg), 0, `${w}`); assert.deepEqual(pg.errors, []);
    await pg.context().close();
  }
});

test('exports: the Past months CSV has an empty Missed column', opts, async () => {
  const pg = await page(1440, 900, '/?store=sammsara-demo', '#view .brand-h h1');
  const [dl] = await Promise.all([pg.waitForEvent('download'), pg.click('#csv-months')]);
  const t = fs.readFileSync(await dl.path(), 'utf8').replace(/^﻿/, '').trim().split('\n'), head = t[0].split('","').map((x) => x.replace(/"/g, ''));
  const i = head.findIndex((x) => /^Missed sales/.test(x)), j = head.findIndex((x) => /^Net sales if in stock/.test(x));
  for (const l of t.slice(1)) { const c = l.split('","').map((x) => x.replace(/"/g, '')); assert.equal(c[i], '', l); assert.equal(c[j], '', l); }
  await pg.context().close();
});

test('mixed (best sellers shown, others not): All products: a short headline naming the best sellers, the reason on its own line, no blank tile or columns; rows and empty days stay with "–"; the box only below 100%', opts, async () => {
  scope.run('sammsara-demo', () => {
    const gate = require('../src/gate'), ok = { show: true, code: null, reason: null }, off = { show: false, code: 'g1', reason: 'our estimate came out 30% too high when checked against real sales on in-stock days' }, months = {};
    for (let i = 0; i < 15; i++) months[new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() - i, 1)).toISOString().slice(0, 7)] = { at: 1, measured: true, gap: 0, best: ok, other: off };
    fs.writeFileSync(path.join(scope.dir(), 'gate.json'), JSON.stringify({ v: 1, months })); gate.reset(); require('../src/cache').bump();
  });
  for (const [w, h] of SIZES) {
    const pg = await page(w, h, '/?store=sammsara-demo', '#view .brand-h h1');
    await pg.click('.scope button[data-scope="all"]'); await pg.waitForFunction(() => /products ran out/.test(document.querySelector('.brand-h h1').textContent));
    const h1 = await pg.innerText('.brand-h h1');
    assert.match(h1, /products ran out in [^.]*\.$/, '4.12.0: one sentence; the ₹ is in the tiles');
    assert.equal((await pg.textContent('#gate-why')).trim(), 'Other products aren’t counted yet: our estimate came out 30% too high when checked against real sales on in-stock days.');
    assert.equal(await pg.$('#tile-could'), null, 'no blank "if in stock" tile'); assert.deepEqual(await pg.$$eval('#tiles3 .tl', (e) => e.map((x) => x.textContent)), ['Missed', 'Net sales']);
    assert.deepEqual(await pg.$$eval('.ptable thead th', (e) => e.map((x) => x.textContent)), ['Month', 'Net sales', 'Missed', 'Ran out'], 'no columns of dashes');
    assert.equal(await pg.$('#past-note'), null, 'every month best sellers only: no footnote needed (the tile says best sellers)');
    /* the 12 months say the same */
    await pg.click('.y12'); await pg.waitForSelector('.y12.on');
    assert.match(await pg.innerText('.brand-h h1'), /products ran out (in the last 12 months|since [^.]*)\.$/);
    assert.match((await pg.textContent('#gate-why')).trim(), /^Other products aren’t counted yet: our estimate came out 30% too high/);
    assert.equal(await pg.$('.ptable tr.yr'), null, 'no 12-months row on the 12 months view');
    assert.equal(await pg.$('#tile-could'), null); assert.equal(await pg.$$eval('.ptable thead th', (e) => e.length), 4);
    await pg.click('.y12'); await pg.waitForFunction(() => !document.querySelector('.y12.on'));
    if (await pg.$('#brand-all')) { await pg.click('#brand-all'); await pg.waitForTimeout(200); }
    const rows = await pg.$$eval('#olist .orow', (r) => r.map((x) => [x.querySelector('.omoney').textContent.trim(), x.querySelectorAll('.dstrip .d').length]));
    assert.ok(rows.some(([m]) => /^(not counted yet|no ₹ · (stock doesn’t move with sales|stock history has gaps|keeps selling at 0))$/.test(m)) && rows.every(([m, d]) => d > 0 && m !== '–'), `blocked rows kept, with their days and a reason in words (4.14.0), never a bare dash: ${JSON.stringify(rows)} ${await pg.innerText('#olist')}`);
    assert.ok(!/Shopify keeps a reliable stock count for 100% of sales/.test(await pg.innerText('.brand-h')), 'no box at 100% (here: none read)');
    assert.match(await pg.innerText('#tile-missed'), /₹[\d.,]+(k| lakh)?\s*best sellers/);
    assert.ok((await pg.$$eval('.ptable tbody b.lostv', (e) => e.length)) > 0, 'Past months: the best sellers\' ₹');
    for (const t of await pg.$$eval('.top10 .nm, .zero .nm', (e) => e.map((x) => x.textContent))) assert.ok(!/^[,.]/.test(t.trim()), 'a comma stays with its name');
    /* if in stock is never below net sales wherever it is shown (tiles, Past months, every scope) */
    const num = (t) => { const m = String(t).replace(/,/g, '').match(/₹([\d.]+)\s*(k|lakh|Cr)?/); return m ? +m[1] * ({ k: 1e3, lakh: 1e5, Cr: 1e7 }[m[2]] || 1) : null; };
    for (const sc of ['all', 'best']) {
      await pg.click(`.scope button[data-scope="${sc}"]`); await pg.waitForTimeout(300);
      const so = num(await pg.innerText('#tile-sold .tv')), co = (await pg.$('#tile-could')) ? num(await pg.innerText('#tile-could .tv')) : null;
      if (co != null) assert.ok(co >= so - 1, `${sc} tiles: if in stock ${co} ≥ net sales ${so}`);
      for (const [a2, c2] of await pg.$$eval('.ptable tbody tr', (r) => r.map((x) => [x.children[1].textContent, x.children[3].textContent]))) { const A2 = num(a2), C2 = num(c2); if (A2 != null && C2 != null) assert.ok(C2 >= A2 - 1, `${sc} past months: ${c2} ≥ ${a2}`); }
    }
    assert.equal(await sideways(pg), 0, `${w}`); assert.deepEqual(pg.errors, []);
    await pg.context().close();
  }
});

test('4.10.3: best sellers can’t be measured, other products can: All products, 12 months keeps the Missed column with the other products’ ₹', opts, async () => {
  scope.run('sammsara-demo', () => {
    const gate = require('../src/gate'), ok = { show: true, code: null, reason: null }, off = { show: false, code: 'g3', reason: 'x' }, months = {};
    for (let i = 0; i < 15; i++) months[new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() - i, 1)).toISOString().slice(0, 7)] = { at: 1, measured: true, gap: 0, best: off, other: ok };
    fs.writeFileSync(path.join(scope.dir(), 'gate.json'), JSON.stringify({ v: 1, months })); gate.reset(); require('../src/cache').bump();
  });
  for (const [w, h] of SIZES) {
    const pg = await page(w, h, '/?store=sammsara-demo', '#view .brand-h h1');
    await pg.click('.scope button[data-scope="all"]'); await pg.waitForFunction(() => /products ran out/.test(document.querySelector('.brand-h h1').textContent));
    assert.ok(await pg.$('#olist .omoney b.lostv'), `${w}: month list keeps its money part`); assert.ok(await pg.$('#olist .osort'), 'and its ₹/Rank switch');
    await pg.click('.y12'); await pg.waitForSelector('.y12.on');
    assert.ok(await pg.$('.heat .hv b.lostv'), `${w}: other products’ ₹ still in the Missed column`); assert.ok(!(await pg.$('.heat.nomiss')));
    assert.equal(await sideways(pg), 0, `${w}`); assert.deepEqual(pg.errors, []);
    await pg.context().close();
  }
});

test('4.11.0: other products blocked because the guess ran high: a grey rough range apart from the red best-seller ₹ (headline, tile, Past months, rows); the red ₹ is the same as without it', opts, async () => {
  /* a store whose count drops with each sale (so the stock count is trusted), refilled to 40 below 5 and after each stock-out */
  const seenYear = () => { const y = made(ids); for (const id of ids) { const by = y.sales.by[id], mv = {}; let L = 40, prev = 40; const k = ids.indexOf(id);
    const out = (i) => (i >= DAYS - 70 + k % 5 && i < DAYS - 60 + k % 5) || (i >= DAYS - 25 + k % 5 && i < DAYS - 18 + k % 5) || (k < 3 && i >= DAYS - 8);
    for (let i = 0; i < DAYS; i++) { if (out(i)) L = 0; else { if (L <= 0 || L < 5) L = 40; L -= by[DAY(i)] ? by[DAY(i)][0] : 0; } if (L !== prev) mv[DAY(i)] = L - prev; prev = L; }
    y.moves.by[id] = mv; y.anchor.levels[id] = L; } return y; }; const sy = seenYear();
  scope.run('sammsara-demo', () => { year.save(sy); const d = store.load(); for (const id of ids) d.catalog[id].stock = Math.max(0, sy.anchor.levels[id]); store.save && store.save(d); require('../src/cache').bump(); });
  const write = (rough, code = 'g1') => scope.run('sammsara-demo', () => {
    const gate = require('../src/gate'), ok = { show: true, code: null, reason: null }, off = code === 'g1' ? { show: false, code: 'g1', reason: 'our estimate came out 30% too high when checked against real sales on in-stock days', ...(rough ? { rough } : {}) } : { show: false, code: 'g3', reason: 'Shopify keeps a reliable stock count for only 40% of other products’ sales (we need 80%), so we can’t count a ₹ for their empty days' }, months = {};
    for (let i = 0; i < 15; i++) months[new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() - i, 1)).toISOString().slice(0, 7)] = { at: 1, measured: true, gap: 0, best: ok, other: off };
    fs.writeFileSync(path.join(scope.dir(), 'gate.json'), JSON.stringify({ v: 1, months })); gate.reset(); require('../src/cache').bump();
  });
  const red = async (w, h) => { const pg = await page(w, h, '/?store=sammsara-demo', '#view .brand-h h1'); await pg.click('.scope button[data-scope="all"]'); await pg.waitForFunction(() => /products ran out/.test(document.querySelector('.brand-h h1').textContent)); return pg; };
  write(0.7);
  { const a = JSON.stringify(await (await fetch(`${base}/api/brand?store=sammsara-demo`)).json()), v = JSON.stringify(await (await fetch(`${base}/api/v1/brand?store=sammsara-demo`)).json());
    assert.ok(/"roughLost"/.test(a) && /"rough"/.test(a), 'the brand page gets the range'); assert.ok(!/"rough(Lost)?"/.test(v), 'API v1 keeps its contract: no rough fields: '); }
  for (const [w, h] of SIZES) {
    const pg = await red(w, h);
    const h1 = await pg.innerText('.brand-h h1');
    assert.match(h1, /products ran out in [^.]*\.$/, h1);
    assert.equal((await pg.textContent('#gate-why')).trim(), 'Why a range: we can’t check other products on the days they were sold out. High end = our guess. Low end = our guess cut to match how they sold when in stock (each month’s own check where we have one, else the last 12 months). Neither end is proven.');
    assert.equal(await pg.textContent('#tile-rough .tl'), 'Other products (rough)'); assert.match((await pg.textContent('#tile-rough .tv')).trim(), /^(₹[\d.]+(–[\d.]+ lakh|k–[\d.]+k)|about ₹[\d.]+( lakh|k))$/);
    assert.ok(!/\d+%/.test(await pg.textContent('#gate-why')), 'no percent: each month has its own cut');
    if (w >= 760) { assert.ok((await pg.$$eval('.ptable thead th', (e) => e.map((x) => x.textContent))).includes('Other products (rough)')); const rs = await pg.$$eval('.ptable tbody .roughv', (e) => e.map((x) => x.textContent)); assert.ok(rs.length > 0 && rs.every((t) => /^(about )?₹.+(lakh|k)$/.test(t)), rs.join('|')); }
    const tileRed = await pg.innerText('#tile-missed .tv'), rowsRed = await pg.$$eval('.ptable tbody tr td:nth-child(3) b.lostv', (e) => e.map((x) => x.textContent));
    if (await pg.$('#brand-all')) { await pg.click('#brand-all'); await pg.waitForTimeout(200); }
    assert.ok((await pg.$$eval('#olist .omoney .roughv', (e) => e.length)) > 0, 'other products’ rows: grey ₹ with "rough"');
    assert.equal(await sideways(pg), 0, `${w}`); assert.deepEqual(pg.errors, []);
    await pg.context().close();
    /* the same page with other products blocked for a reason that gets no range (G3): the red ₹ is identical */
    write(null, 'g3'); const pg2 = await red(w, h);
    assert.equal(await pg2.innerText('#tile-missed .tv'), tileRed, 'red tile unchanged'); assert.deepEqual(await pg2.$$eval('.ptable tbody tr td:nth-child(3) b.lostv', (e) => e.map((x) => x.textContent)), rowsRed, 'red Past months unchanged');
    assert.equal(!!(await pg2.$('#tile-rough')), false, 'G3: no range'); await pg2.context().close(); write(0.7);
  }  scope.run('sammsara-demo', () => { year.save(made(ids)); const d = store.load(); ids.forEach((id, k) => { d.catalog[id].stock = k < 3 ? 0 : 40; }); store.save && store.save(d); require('../src/cache').bump(); });   // the shared store as before
});

test('4.10.1: some months count every product, some best sellers only: the columns stay, one line says why a month has none; a past month shut by its own lock says so', opts, async () => {
  scope.run('sammsara-demo', () => {
    const gate = require('../src/gate'), ok = { show: true, code: null, reason: null }, months = {};
    for (let i = 0; i < 15; i++) months[new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() - i, 1)).toISOString().slice(0, 7)] = { at: 1, measured: true, gap: 0, best: ok, other: i >= 1 && i <= 3 ? { show: false, code: 'g1', reason: 'x' } : ok };
    fs.writeFileSync(path.join(scope.dir(), 'gate.json'), JSON.stringify({ v: 1, months })); gate.reset(); require('../src/cache').bump();
  });
  for (const [w, h] of SIZES) {
    const pg = await page(w, h, '/?store=sammsara-demo', '#view .brand-h h1');
    await pg.click('.scope button[data-scope="all"]'); await pg.waitForFunction(() => /products ran out/.test(document.querySelector('.brand-h h1').textContent));
    assert.ok(await pg.$('.ptable sup'), `mixed months: some rows best sellers only ${await pg.innerText('#past')}`);
    assert.equal((await pg.textContent('#past-note')).trim(), '* best sellers only that month', 'mixed: one line says which');
    await pg.waitForLoadState('networkidle');   // the scope switch reloads the report: let it land before picking a month
    const k = await pg.$$eval('.ptable tbody tr:has(sup)', async (rs) => { const j = await (await fetch('/api/brand?store=sammsara-demo')).json(), held = new Map(j.months.map((m) => [m.key, m]));   // a month with sales the page can open, closed first
      const ks = rs.map((r) => r.dataset.month).filter((m) => held.has(m) && held.get(m).days > 0); return ks.find((m) => held.get(m).closed) || ks[0]; });   /* the oldest month with sales (not the 12-month row), closed first */
    await pg.click(`.ptable tbody tr[data-month="${k}"]`); await pg.waitForFunction((x) => document.querySelector(`.ptable tr.on[data-month="${x}"]`), k);
    assert.equal((await pg.textContent('#gate-why')).trim(), 'Other products aren’t counted for this month: x.', `a closed month says its own locked reason, not today’s (${k})`);
    assert.equal(await sideways(pg), 0, `${w}`); assert.deepEqual(pg.errors, []);
    await pg.context().close();
  }
});


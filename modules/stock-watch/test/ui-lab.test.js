'use strict';
/* 4.18.0 (§41): the Lab page in a real browser at 390 and 1440 with made-up answers: every tab draws, no sideways scroll,
   no NaN/undefined, text ≥ 11 px, a brand that doesn't mark shipments says so instead of a list. */
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), os = require('os'), path = require('path');
let pw = null; try { pw = require(process.env.PLAYWRIGHT_PATH || 'playwright'); } catch { /* not installed: skip */ }
const opts = { skip: pw ? false : 'Playwright not found (set PLAYWRIGHT_PATH)' };
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'sw-ui-lab-'));
for (const k of ['ADMIN_PASSWORD', 'VIEW_PASSWORD', 'SHOPIFY_STORE', 'STORES', 'PERFORMITY_POC_API_URL', 'PERFORMITY_POC_API_KEY', 'AZURE_KEY_VAULT_URL']) delete process.env[k];
const L = require('../src/lab');
let base, server, browser;

function fixture(tracked) {
  const hist = []; for (let d = 1; d <= 14; d++) for (let h = 0; h < 24; h++) hist.push({ day: `2026-11-${String(d).padStart(2, '0')}`, hour: h, orders: h >= 9 && h < 22 ? 3 : 0 });
  const t = L.pace({ now: 15 * 60, today: [{ m: 600, orders: 6, net: 9000 }, { m: 720, orders: 5, net: 7000 }], yday: [{ m: 610, orders: 9, net: 12000 }, { m: 1000, orders: 20, net: 30000 }], lastWk: [{ m: 700, orders: 8, net: 9000 }], hist,
    sessT: [{ hour: 10, sessions: 400, checkouts: 6 }], sessY: [{ hour: 10, sessions: 500, checkouts: 18 }] });
  const series = []; let k = '2026-06-01'; while (k < '2026-12-02') { series.push({ day: k, net: 40000 + (k.charCodeAt(9) % 7) * 3000 }); k = L.keyPlus(k, 1); }
  const m = L.monthLanding({ series, asOf: '2026-12-02', todaySoFar: t.so.net });
  const days = [], offers = []; for (let i = 0; i < 28; i++) { const day = L.keyPlus('2026-12-02', -i); days.push({ day, orders: 30, gross: 60000, off: 6000 + i * 50 }); offers.push({ day, name: 'SAVE10', orders: 12, gross: 24000, off: 2400 }, { day, name: 'FREEGIFT', orders: 5, gross: 2500, off: 2500 }); }
  const dc = L.discounts({ days, offers, who: [{ name: 'SAVE10', who: 'New', orders: 200 }, { name: 'SAVE10', who: 'Returning', orders: 136 }], d: '2026-12-02' });
  const now = Date.parse('2026-12-02T10:00:00Z');
  const list = Array.from({ length: 12 }, (_, i) => ({ name: `#${1000 + i}`, t: now - i * 12 * 36e5, total: 1500 + i * 100, cod: i % 3 === 0, loc: i % 2 ? 'Main warehouse' : 'City store' }));
  const u = L.unshipped({ list: tracked ? list : [], nowMs: now, gate: tracked ? { placed: 400, unshipped: 20 } : { placed: 400, unshipped: 300 } });
  return { today: { today: t }, discounts: { discounts: dc }, unshipped: { unshipped: u },
    row: { today: { so: t.so, yday: t.yday, lastWk: t.lastWk, ydayFull: t.ydayFull, landing: t.landing, alarms: t.alarms, now: t.now }, month: m, discounts: { share: dc.share, off: dc.off, jumps: [] }, stockouts: { cur: { key: '2026-12', lost: 12000 }, prev: { key: '2026-11', lost: null } } } };
}

test.before(async () => {
  if (!pw) return;
  ({ server } = require('../server'));
  await new Promise((ok) => server.listen(0, ok)); base = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await fetch(`${base}/api/demo?store=sammsara-demo`, { method: 'POST' })).status, 200);
  const ids = ((await (await fetch(`${base}/api/stores`)).json()).stores || []).map((s) => s.id);
  L._fixture = Object.fromEntries(ids.map((id, i) => [id, fixture(i === 0)]));
  browser = await pw.chromium.launch(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {});
});
test.after(async () => { L._fixture = null; if (browser) await browser.close(); if (server && server.listening) await new Promise((ok) => server.close(ok)); });

for (const [w, h] of [[390, 844], [1440, 900]]) {
  test(`Lab page ${w}px: board rows for every brand, each tab draws, no sideways scroll, no NaN, text ≥ 11 px`, opts, async () => {
    const page = await browser.newPage({ viewport: { width: w, height: h } }), errors = []; page.on('pageerror', (e) => errors.push(e.message));
    try {
      await page.goto(`${base}/?store=sammsara-demo#lab`);
      await page.waitForFunction(() => document.querySelectorAll('.lb-board tbody tr[data-labstore]').length >= 2, null, { timeout: 15000 });
      for (const tab of ['board', 'today', 'discounts', 'unshipped']) {
        if (tab !== 'board') await page.click(`[data-labtab="${tab}"]`);
        await page.waitForFunction((t) => !/Reading|Loading/.test(document.querySelector('#view').innerText) && document.querySelector(`[data-labtab="${t}"].on`), tab, { timeout: 15000 });
        const m = await page.evaluate(() => ({ sx: document.documentElement.scrollWidth - document.documentElement.clientWidth, text: document.querySelector('#view').innerText,
          small: [...document.querySelectorAll('#view *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && [...e.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim()) && parseFloat(getComputedStyle(e).fontSize) < 11; }).length }));
        assert.ok(m.sx <= 0, `${tab}: sideways ${m.sx}px`); assert.doesNotMatch(m.text, /NaN|undefined|null/, tab); assert.equal(m.small, 0, `${tab}: text under 11px`);
        if (tab === 'board') { assert.match(m.text, /≈₹[\d.,]+ (lakh|k)/); assert.match(m.text, /Nov: can’t measure/); }
        if (tab === 'today') assert.match(m.text, /Orders each hour/);
        if (tab === 'discounts') assert.match(m.text, /offers’ ₹ overlap/);
        if (tab === 'unshipped') assert.match(m.text, /Waiting 48 h\+/);
      }
      assert.deepEqual(errors, []);
    } finally { await page.close(); }
  });
}

test('Lab unshipped: a brand that doesn’t mark shipments in Shopify gets a sentence, not a list', opts, async () => {
  const ids = Object.keys(L._fixture), page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  try {
    await page.goto(`${base}/?store=${ids[1]}#lab`); await page.waitForSelector('.lab-tabs'); await page.click('[data-labtab="unshipped"]');
    await page.waitForFunction(() => /doesn’t mark shipments/.test(document.querySelector('#view').innerText), null, { timeout: 15000 });
  } finally { await page.close(); }
});

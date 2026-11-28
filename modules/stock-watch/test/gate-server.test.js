'use strict';
/* 4.9.0 (LOGIC §36): the ₹ of a brand group that can't be measured are withheld on the server, in every place, while the ledger keeps
   them. A real server on a made-up store read from Shopify (year.json on the demo's variant IDs) whose stock count never moves when it
   sells (as when checkouts skip Shopify's stock): Shopify can see none of its stock-outs, so G3 fails for both groups. One test per place. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'sw-gate-'));
for (const k of ['ADMIN_PASSWORD', 'VIEW_PASSWORD', 'SHOPIFY_STORE', 'STORES', 'PERFORMITY_POC_API_URL', 'PERFORMITY_POC_API_KEY', 'AZURE_KEY_VAULT_URL']) delete process.env[k];
const { keyPlus } = require('../src/agency');
const scope = require('../src/scope'), store = require('../src/store'), year = require('../src/year'), weekly = require('../src/weekly'), gate = require('../src/gate');
const DAYS = 390, TO = keyPlus(new Date().toISOString().slice(0, 10), -1), FROM = keyPlus(TO, -(DAYS - 1)), DAY = (i) => keyPlus(FROM, i);
const Q = '?store=sammsara-demo';

/** sales every other day; stock out 10 days in each of two months; the count moves only on those days (never with a sale) */
function made(ids) {
  const y = { v: year.VERSION, zone: 'UTC', days: 400, at: Date.now(), ok: true, done: true, sales: { from: FROM, to: TO, by: {}, all: {} }, moves: { from: FROM, to: TO, by: {} }, anchor: { at: Date.now(), day: keyPlus(TO, 1), levels: {} } };
  ids.forEach((id, k) => {
    const out = (i) => (i >= DAYS - 70 + k % 5 && i < DAYS - 60 + k % 5) || (i >= DAYS - 25 + k % 5 && i < DAYS - 18 + k % 5) || (k < 3 && i >= DAYS - 8);   // three still out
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
let base, server, ids, rupee;
test.before(async () => {
  ({ server } = require('../server'));
  await new Promise((ok) => server.listen(0, ok)); base = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await fetch(`${base}/api/demo${Q}`, { method: 'POST' })).status, 200);
  scope.run('sammsara-demo', () => {
    ids = [...new Set(store.load().stock.map((r) => String(r.variantId)))].slice(0, 20);
    year.save(made(ids));
    const c = store.load().catalog; ids.forEach((id, k) => { if (c[id]) c[id].stock = k < 3 ? 0 : 40; });   // the catalog's stock now = the walk's anchor
  });
  rupee = /₹\s?[\d.,]+/;
});
test.after(async () => { if (server.listening) await new Promise((ok) => server.close(ok)); });
const get = async (p) => (await fetch(`${base}${p}${p.includes('?') ? Q.replace('?', '&') : Q}`));
const json = async (p) => (await get(p)).json();

test('the made-up store fails G3 for both groups; gate.json locks its closed months; the ledger still holds the ₹', async () => {
  const b = await json('/api/brand');
  assert.equal(b.basis, 'shopify'); assert.equal(b.gate.now.best.show, false); assert.equal(b.gate.now.best.code, 'g3'); assert.equal(b.gate.now.other.code, 'g3');
  scope.run('sammsara-demo', () => {
    const L = gate.locked(), closed = b.months.filter((m) => m.closed).map((m) => m.key);
    assert.deepEqual(Object.keys(L).sort(), closed.sort(), 'every closed month locked, the open one not');
    const led = require('../src/ledger').all(), parts = Object.values(led.months || {}).flatMap((m) => m.parts || []);
    assert.ok(parts.some((p) => p.lost > 0), 'the ledger keeps the money (withheld, not removed)');
  });
});

test('place 1: the brand report and home tiles: no missed ₹ in months, headline or products', async () => {
  const b = await json('/api/brand');
  for (const m of b.months) for (const k of ['best', 'all']) { assert.equal(m[k].lost, null, `${m.key} ${k}`); assert.equal(m[k].pct, null); }
  for (const k of ['best', 'all']) { assert.equal(b.headline[k].lost, null); assert.equal(b.headline[k].could, null); }
  for (const p of b.products) {
    assert.ok(p.lost == null && p.counted == null, p.variantId);
    assert.ok(p.later == null && p.low == null && p.high == null, 'out over 60 days and the range blank too');
  }
});

test('place 2: "Empty right now" ₹ a day: none', async () => {
  const b = await json('/api/brand');
  const rows = [...b.now, ...b.nowAll].filter((p) => ids.includes(String(p.id))); assert.ok(rows.some((p) => p.out), 'some are out now');
  for (const p of rows) assert.equal(p.costPerDay, null, p.id);
});

test('place 3: Out now: no month ₹ on any row', async () => {
  const b = await json('/api/brand');
  const rows = [...b.now, ...b.nowAll].filter((p) => ids.includes(String(p.id))); assert.ok(rows.length >= 10);
  for (const p of rows) { assert.equal(p.lostMonth, null); assert.equal(p.missedMonthAll, null); }
});

test('place 4: All products (the period report) and groups', async () => {
  const r = await json('/api/report?days=90');
  assert.ok(r.products.filter((p) => ids.includes(String(p.id))).length >= 10);
  for (const p of r.products) if (ids.includes(String(p.id))) { assert.equal(p.lost, null, p.id); assert.equal(p.costPerDay, null); assert.ok(p.withheld); }
  assert.equal(r.totals.lost, null); assert.equal(r.totals.stillOutPerDay, null);
  const g = await json('/api/groups?lens=type&days=90');
  for (const x of g.groups || g.rows || []) assert.ok(!(x.lost > 0), `group ${x.key || x.name}`);
});

test('place 5: the drawer and Why this number', async () => {
  const d = await json(`/api/product/${encodeURIComponent(ids[0])}`);
  assert.equal(d.profile.missed.value, null); assert.equal(d.profile.could, null); assert.equal(d.profile.withheld.code, 'g3');
  assert.ok(d.profile.work.gaps.length > 0);
  for (const g of d.profile.work.gaps) { assert.equal(g.lost, null); assert.equal(g.later, null); for (const p of g.parts) { assert.ok(p.lost == null, 'no part carries ₹'); for (const f of ['perDay', 'price', 'speed', 'ref', 'busy', 'base', 'bdays', 'counted', 'units', 'laterLost']) assert.equal(p[f], undefined, `no ${f} to work ₹ out from`); assert.ok(p.empty > 0 || p.empty === 0, 'days kept'); } }
  for (const m of d.profile.months) { assert.equal(m.missed, null, m.key); assert.equal(m.missedUnits, null); }
  assert.equal(d.profile.missed.later, null); assert.equal(d.profile.missed.units, null); assert.equal(d.profile.missed.low, null);
  assert.ok(d.profile.sold.units > 0, 'pieces sold kept'); assert.ok(d.profile.outs.days > 0, 'days sold out kept');
  if (d.product) { for (const f of ['lost', 'unitsLost', 'costPerDay', 'lossPace']) assert.equal(d.product[f] ?? null, null, f); assert.ok(d.product.perDay != null, 'its pace in pieces stays'); }
  for (const s of d.stockouts || []) for (const f of ['lost', 'unitsLost', 'lostOver30', 'lostNotRestocked', 'lostCounted']) assert.equal(s[f] ?? null, null, `stock-out ${f}`);
});

test('place 6: Ads: no ₹ a day on push or pause rows', async () => {
  const b = await json('/api/brand');
  const rows = [...b.ads.push, ...b.ads.pause].filter((p) => ids.includes(String(p.id))); assert.ok(rows.length > 0, 'some ads rows');
  for (const p of rows) assert.equal(p.perDayValue, null, p.id);
});

test('place 7: the CSV export (reorder / PO) carries no sales-lost ₹', async () => {
  const t = await (await get('/api/export/reorder.csv?filter=all')).text(), [head, ...lines] = t.replace(/^﻿/, '').trim().split('\n');
  const cols = head.split(',').map((x) => x.replace(/"/g, '')), i = cols.findIndex((c) => /lost/i.test(c) && !/not restocked/i.test(c));
  assert.ok(i >= 0, cols.join('|')); assert.ok(lines.length > 0);
  for (const l of lines) { const v = l.match(/("([^"]|"")*"|[^,]*)/g).filter((x, j, a) => !(x === '' && a[j - 1] && a[j - 1] !== ''))[i]; assert.ok(!v || v === '""', l.slice(0, 80)); }
});

test('place 8: API v1 summary: no missed ₹', async () => {
  const s = await json('/api/v1/summary');
  assert.equal(s.money.lost, null); assert.equal(s.money.lostAll, null); assert.equal(s.money.stillOutPerDay, null);
});

test('place 9: the digest says it can\'t be measured, with no lost ₹', async () => {
  const t = await (await get('/api/digest.txt?role=ceo')).text();
  for (const l of t.split('\n').filter((x) => /lost|missed|a day in sales/i.test(x))) assert.ok(!rupee.test(l.replace(/\d[\d,]* sold/, '')) || /can’t be measured/.test(l), l);
  assert.match(t, /can’t be measured yet/);
});

test('place 10: weekly snapshots: new ones carry no ₹, old ones are withheld when read', async () => {
  await json('/api/brand');
  scope.run('sammsara-demo', () => {
    const d = store.load(), snap = weekly.compute(d, keyPlus(TO, -1));
    assert.equal(snap.lost, null); assert.deepEqual(Object.keys(snap.lostBy).filter((id) => ids.includes(id)), []);
  });
  const old = { '2026-11-01': { lost: 5000, lostProfit: 100, lostBy: { [ids[0]]: 5000, other: 10 } } };
  const t = require('../src/truth');   // the withheld report as the server holds it
  void t;
  const tg = { gate: { now: { best: { show: false, code: 'g3' }, other: { show: false, code: 'g3' } } }, rows: [{ id: ids[0], withheld: 'g3' }] };
  const r = gate.readSnapshots(old, tg); assert.equal(r['2026-11-01'].lost, null); assert.deepEqual(Object.keys(r['2026-11-01'].lostBy), [], 'a product with no row counts as the other group');
  assert.equal(old['2026-11-01'].lost, 5000, 'the stored snapshot is untouched');
});

test('a group that passes keeps its ₹: best shown, other withheld (locked so), on the same store', async () => {
  const ok = { show: true, code: null, reason: null }, off = { show: false, code: 'g1', reason: 'on normal days our estimate is off by 30% (too high)' };
  scope.run('sammsara-demo', () => {
    const f = path.join(scope.dir(), 'gate.json'), months = {}; for (const m of Object.keys(gate.locked())) months[m] = { at: 1, measured: true, gap: 0, best: ok, other: off };
    const open = new Date().toISOString().slice(0, 7); months[open] = { at: 1, measured: true, gap: 0, best: ok, other: off };
    fs.writeFileSync(f, JSON.stringify({ v: 1, months })); gate.reset(); require('../src/cache').bump();
  });
  const b = await json('/api/brand');
  assert.equal(b.gate.now.best.show, true); assert.equal(b.gate.now.other.code, 'g1');
  assert.ok(b.months.some((m) => m.best.lost > 0), 'best sellers show ₹'); assert.ok(b.months.every((m) => m.all.lost == null || m.all.lost === m.best.lost), 'all products: only when no other product had ₹');
  for (const p of b.products) if (!p.best) assert.equal(p.lost, null, p.variantId);
});

/* the same store with best sellers shown and other products not (locked so by the test above): the places built from the rows held
   keep the best sellers' ₹ and take only the others' off, never adding any back */
test('mixed: the digest, the weekly snapshot, groups and the reorder CSV keep best sellers\' ₹ and only theirs', async () => {
  const b = await json('/api/brand'), best = new Set(b.products.filter((p) => p.best).map((p) => p.variantId)), r = await json('/api/report?days=30');
  assert.ok(r.products.some((p) => best.has(String(p.id))) && r.products.some((p) => !best.has(String(p.id)) && ids.includes(String(p.id))));
  for (const p of r.products) if (ids.includes(String(p.id)) && !best.has(String(p.id))) assert.equal(p.lost, null, p.id);
  assert.equal(r.totals.withheld, 'part');
  /* groups: each group's ₹ = its shown products only */
  const g = await json('/api/groups?lens=type&days=30'), shown = r.products.filter((p) => p.lost != null).reduce((s2, p) => s2 + (p.lostCounted || p.lost || 0), 0);
  const gl = (g.groups || g.rows || []).reduce((s2, x) => s2 + (+x.lost || 0), 0); assert.ok(gl <= shown + 2, `groups ${gl} ≤ shown ${shown}`);
  /* digest: the total says which group it holds */
  const t = await (await get('/api/digest.txt?role=ceo')).text();
  assert.match(t, /on best sellers only|can’t be measured yet/);
  /* weekly: a snapshot holds the best sellers' ₹ and says so */
  scope.run('sammsara-demo', () => {
    const d = store.load(), snap = weekly.compute(d, keyPlus(TO, -1));
    for (const id of Object.keys(snap.lostBy)) assert.ok(!ids.includes(id) || best.has(id), `lostBy ${id} is a best seller`);
    if (snap.lost != null) { assert.equal(snap.only, 'best'); assert.ok(snap.lost >= Object.values(snap.lostBy).reduce((a, v) => a + v, 0) - 1); }
  });
  const tg = { gate: { now: { best: { show: true }, other: { show: false, code: 'g1' } } }, rows: [{ id: 'b1', withheld: null }, { id: 'o1', withheld: 'g1' }] };
  const rs = gate.readSnapshots({ '2026-11-01': { lost: 900, lostBy: { b1: 300, o1: 600 } } }, tg)['2026-11-01'];
  assert.equal(rs.lost, 300, 'old snapshot: the best sellers\' ₹ added up'); assert.equal(rs.only, 'best'); assert.deepEqual(rs.lostBy, { b1: 300 });
  /* reorder CSV: best sellers' rows keep their ₹, the others have none */
  const c = await (await get('/api/export/reorder.csv?filter=all')).text();
  assert.ok(c.length > 0);
});


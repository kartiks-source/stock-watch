'use strict';
/* 4.10.0 (LOGIC §37, ADR-0019), part A: the drawer's rough ₹ for a product whose group is blocked because Shopify's count can't be
   trusted, stopping at 0 (set explicitly here). A made-up store, no brand data: closures merged across a sale on a closed day, the
   engine's own ₹ for closures under 30 days, a 30+ day closure named with no figure, keep-selling and unsure rows get none, and the
   money of the report is unchanged (P1). The lab check on the pulled data is in the lab folder (P2). */
const test = require('node:test');
const assert = require('node:assert/strict');
const T = require('../src/truth'), G = require('../src/gate'), S = require('../src/screen');
const { keyPlus } = require('../src/agency');
const FROM = '2025-11-01', N = 390, TO = keyPlus(FROM, N - 1), DAY = (i) => keyPlus(FROM, i);
const opts = { dayOf: (t) => new Date(t).toISOString().slice(0, 10) };

/** rows { id, price, sell(i), level(i), oversell } → year.json + catalog; every stock change logged */
function shop(rows) {
  const y = { sales: { from: FROM, to: TO, by: {}, all: {} }, moves: { from: FROM, to: TO, by: {} }, anchor: { at: 1, day: keyPlus(TO, 1), levels: {} }, done: true }, cat = {};
  for (const r of rows) {
    cat[r.id] = { productId: `p${r.id}`, product: `Row ${r.id}`, variant: '', price: r.price, active: true, tracked: true, oversell: !!r.oversell };   // stop at 0 set explicitly
    const by = {}, mv = {};
    for (let i = 0; i < N; i++) {
      const u = r.sell(i); if (u) { by[DAY(i)] = [u, u * r.price, 0, u * r.price]; const t = y.sales.all[DAY(i)] || (y.sales.all[DAY(i)] = [0, 0]); t[0] += u; t[1] += u * r.price; }
      const d = r.level(i) - (i ? r.level(i - 1) : r.level(0)); if (d) mv[DAY(i)] = d;
    }
    y.sales.by[r.id] = by; y.moves.by[r.id] = mv; y.anchor.levels[r.id] = r.level(N - 1);
  }
  return { y, cat };
}
const steady = (k) => ({ id: String(100 + k), price: 800, sell: (i) => ((i + k) % 2 ? 1 : 0), level: (i) => 300 - Math.floor((i + k) / 2) % 50 });
/* closed 10 days (page at 0) with one sale leaking through on day 5 (count still at 0); later a 40-day closure */
const A0 = 250, B0 = 320;
const closedP = (i) => (i >= A0 && i < A0 + 10) || (i >= B0 && i < B0 + 40);
const P = { id: 'p', price: 2000, sell: (i) => (i === A0 + 5 ? 1 : closedP(i) ? 0 : 1), level: (i) => (closedP(i) ? 0 : 60) };
const Q = { ...P, id: 'q', oversell: true };   // the same, set to keep selling at 0
const store = () => shop([...Array.from({ length: 12 }, (_, k) => steady(k)), P, Q]);

test('closures: one sale on a closed day doesn\'t split a closure; the engine still sees its own stock-outs', () => {
  const { y, cat } = store(), r = T.report(y, cat, opts), x = r.rows.find((z) => z.id === 'p');
  assert.equal(x.times, 3, 'the engine: 2 stock-outs split by the leaked sale, then the long one');
  assert.equal(x.closures.length, 2, 'the drawer: 2 closures');
  assert.equal(x.closures[0].starts.length, 2); assert.equal(x.closures[0].from, DAY(A0)); assert.ok(x.closures[1].days >= 30);
});

test('rough ₹: the engine\'s own ₹ for closures under 30 days; a 30+ day closure named, no figure; the range is the engine\'s', () => {
  const { y, cat } = store(), r = T.report(y, cat, opts), x = r.rows.find((z) => z.id === 'p'), g = G.roughOf(r, x);
  const parts = Object.values(x.months).flatMap((c) => c.parts).filter((p) => x.closures[0].starts.includes(p.start) && p.lost != null);
  assert.ok(parts.length > 0);
  assert.equal(g.lost, Math.round(parts.reduce((s, p) => s + p.lost, 0)), 'exactly the engine\'s ₹ on those days');
  assert.equal(g.count, 1); assert.equal(g.days, x.closures[0].days); assert.equal(g.long.length, 1); assert.ok(g.long[0].days >= 30);
  assert.ok(g.lost < x.lost, 'the long closure\'s ₹ is left out');
  const rg = r.rangeOf(parts); assert.deepEqual([g.low, g.high], rg ? [rg.low, rg.high] : [null, null]);
  /* all closures short: the whole row, with the row's own range */
  const all = G.roughOf(r, { ...x, closures: x.closures.slice(0, 1) }); assert.equal(all.long.length, 0);
  assert.equal(G.roughOf(r, x.closures.length ? { ...x, closures: [{ ...x.closures[0], days: 30 }] } : x).lost, null, '30 days exactly: no figure');
});

test('no rough ₹ for keep-selling or unsure rows', () => {
  const { y, cat } = store(), r = T.report(y, cat, opts), q = r.rows.find((z) => z.id === 'q');
  assert.equal(G.roughOf(r, q), null, 'keep selling at 0: the page never closes');
  assert.equal(G.roughOf(r, { ...r.rows.find((z) => z.id === 'p'), unsure: true }), null);
});

test('P1: the money is unchanged; the rough figure reaches the drawer only, and only for a group blocked by the count (G3)', () => {
  const { y, cat } = store(), r = T.report(y, cat, opts);
  assert.ok(r.year.all.lost > 0); assert.ok(r.rows.every((x) => Array.isArray(x.closures)));
  const strip = (z) => JSON.stringify(z, (k, v) => (k === 'closures' ? undefined : v)), again = T.report(y, cat, opts);
  assert.equal(strip(r), strip(again));
  const x = r.rows.find((z) => z.id === 'p'), off = { show: false, code: 'g3', reason: 'Shopify can see stock-outs for 10% of other products’ sales (needs 80%)' };
  const months = Object.fromEntries(r.months.map((m) => [m.key, { best: off, other: off }])), w = G.withhold(r, months), wx = w.rows.find((z) => z.id === 'p');
  wx.rough = G.roughOf(r, x);
  const pr = S.profile({ ok: true, months: r.months.map((m) => ({ key: m.key })), pace: {} }, w, 'p');
  assert.equal(pr.missed.value, null, 'no ₹ in the usual places'); assert.deepEqual(pr.rough, wx.rough); assert.equal(pr.outs.closures, 2); assert.equal(pr.outs.times, 2, 'one count everywhere in the drawer'); assert.equal(pr.outs.merged, 1);
  assert.equal(pr.work.gaps.length, 2, 'Why this number lists closures'); assert.ok(pr.months.some((m) => m.rough > 0), 'months carry the rough ₹');
  const b = S.brand(w, { today: TO }); assert.equal(b.products.find((p) => p.variantId === 'p').lost, null, 'never on the brand page');
  assert.equal(b.products.find((p) => p.variantId === 'p').times, 2, 'Out now and All products: the same merged count as the drawer');
  assert.ok(!JSON.stringify(b).includes('"rough"'), 'not in the brand API');
});

test('only a group blocked by the count (G3) gets one: blocked by the method (G1) or shown, none', () => {
  const { y, cat } = store(), r = T.report(y, cat, opts), g = (code) => ({ show: false, code, reason: 'x' });
  assert.ok(G.roughs(r, { best: g('g3'), other: g('g3') }).has('p'));
  assert.equal(G.roughs(r, { best: g('g1'), other: g('g1') }).size, 0, 'G1: the method is off, so no figure');
  assert.equal(G.roughs(r, { best: { show: true }, other: { show: true } }).size, 0, 'shown: the usual ₹');
  assert.ok(!G.roughs(r, { best: g('g3'), other: g('g3') }).has('q'), 'keep selling: none');
});

test('never for a trusted count, never a ₹0 line, never from months before the measured window; G1 must hold', () => {
  const { y, cat } = store(), r = T.report(y, cat, opts), x = r.rows.find((z) => z.id === 'p');
  assert.equal(G.roughOf(r, { ...x, stockSeen: 'ok' }), null, 'the count is trusted: the usual rules apply');
  const zero = { ...x, months: Object.fromEntries(Object.entries(x.months).map(([k, c]) => [k, { ...c, parts: c.parts.map((p) => ({ ...p, lost: p.lost != null ? 0.2 : p.lost })) }])) };
  const z = G.roughOf(r, zero); assert.equal(z.lost, null, 'rounds to ₹0: no figure line'); assert.equal(z.long.length, 1);
  const bad = Object.fromEntries(Object.keys(x.months).map((m) => [m, 0.05])), nb = G.roughOf(r, { ...x, closures: x.closures.slice(0, 1) }, bad);
  assert.equal(nb.lost, null, 'every month\'s record incomplete (5% of sales without a variant ID): no figure'); assert.ok(Object.values(nb.why).every((w) => w.why === 'incomplete' && w.share === 0.05), 'and the months say why');
  const ok2 = G.roughOf(r, { ...x, closures: x.closures.slice(0, 1) }, Object.fromEntries(Object.keys(x.months).map((m) => [m, 0.02]))); assert.ok(ok2.lost > 0, '2% exactly is complete enough');
  const g0 = G.roughOf(r, x); assert.equal(g0.lost, Object.values(g0.months).reduce((a, v) => a + v, 0), 'the total is the sum of the rounded months');
  assert.ok(Object.values(g0.why).some((w) => w.why === 'long'), 'the long closure\'s months say why');
  const g = (code) => ({ show: false, code, reason: 'x' }), withG1 = (ratio, products = 12, windows = 12) => ({ ...r, rows: r.rows, rangeOf: r.rangeOf, gateIn: { ...r.gateIn, months: [], score: { pretend: { best: { ratio, products, windows }, other: { ratio, products, windows } } } } });
  const G3 = { best: g('g3'), other: g('g3') };
  assert.ok(G.roughs(withG1(0.95), G3).has('p'), 'G1 passes (0.95)');
  assert.equal(G.roughs(withG1(0.7), G3).size, 0, 'G1 fails with enough data (12 products, 12 windows): no figure');
  assert.ok(G.roughs(withG1(0.7, 5), G3).has('p'), 'too few products to judge G1: shown');
  assert.ok(G.roughs(withG1(0.7, 12, 9), G3).has('p'), 'too few windows to judge G1: shown');
  assert.ok(G.roughs(withG1(null), G3).has('p'), 'no G1 figure at all: shown');
});


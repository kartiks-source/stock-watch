'use strict';
/* 4.9.0 (LOGIC §36): the health check, the measure-or-not gate, page-closed days and pieces waiting. One test per pass mark
   (P1–P6; P7 in test/ui-gate.test.js, P8 is the suite and test/docs.test.js) and the gate's edges. Fixtures (test/fixtures/gate49):
   three brands' answers, names taken out: a = a brand whose stock log is complete, b = one whose checkouts don't lower stock, c = one
   whose catalog was rebuilt. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const T = require('../src/truth'), G = require('../src/gate'), H = require('../src/health'), AV = require('../src/availability'), SH = require('../src/shopify'), S = require('../src/screen');
const { keyPlus } = require('../src/agency');
const FX = (f) => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'gate49', f), 'utf8'));
const FROM = '2025-11-01', N = 390, TO = keyPlus(FROM, N - 1), DAY = (i) => keyPlus(FROM, i), IX = (k) => Math.round((Date.parse(k) - Date.parse(FROM)) / 864e5);
const opts = { dayOf: (t) => new Date(t).toISOString().slice(0, 10) };

/** made-up store: rows { id, sell(i), price, gaps, logSales } (logSales: each sale moves the stock count, as a store whose log works) */
function shopY(rows) {
  const y = { sales: { from: FROM, to: TO, by: {}, all: {} }, moves: { from: FROM, to: TO, by: {} }, anchor: { at: 1, day: keyPlus(TO, 1), levels: {} }, done: true }, cat = {};
  for (const r of rows) {
    cat[r.id] = { productId: `p${r.id}`, product: `Row ${r.id}`, variant: '', price: r.price, active: true, tracked: true };
    const lv = []; let L = 500; const by = {}, mv = {};
    for (let i = 0; i < N; i++) {
      const gap = (r.gaps || []).some(([a, b]) => i >= a && i < b), was = i ? lv[i - 1] : 500;
      const full = !gap && was > 0, u = full ? r.sell(i) : 0;
      if (u) { by[DAY(i)] = [u, u * r.price, 0, u * r.price]; const t = y.sales.all[DAY(i)] || (y.sales.all[DAY(i)] = [0, 0]); t[0] += u; t[1] += u * r.price; }
      L = gap ? 0 : was <= 0 ? 500 : r.logSales === false ? was : was - u; lv.push(L);
      const d = L - was; if (d) mv[DAY(i)] = d;
    }
    y.sales.by[r.id] = by; y.moves.by[r.id] = mv; y.anchor.levels[r.id] = lv[N - 1];
  }
  return { y, cat };
}
const many = (n, start, price, extra = {}) => Array.from({ length: n }, (_, k) => ({ id: String(start + k), price, sell: (i) => ((i + k) % 2 === 0 ? 1 : 0), ...extra }));
const gaps = (k) => [[IX('2026-08-05') + k, IX('2026-08-15') + k], [IX('2026-10-03') + k, IX('2026-10-10') + k]];
const storeOf = (logSales = true) => shopY([...many(12, 100, 1000, { logSales }), ...Array.from({ length: 8 }, (_, k) => ({ id: String(200 + k), price: 400, sell: (i) => ((i + k) % 3 === 0 ? 1 : 0), gaps: gaps(k), logSales }))]);

/* ---------- P1: engine money byte-identical ---------- */
test('P1: the gate changes no engine number: the report is the same with or without locked answers, and withholding copies', () => {
  const { y, cat } = storeOf(), a = T.report(y, cat, opts), b = T.report(y, cat, { ...opts, measured: Object.fromEntries(a.gateIn.months.map((m) => [m.key, false])) });
  const strip = (r) => JSON.stringify(r, (k, v) => (k === 'gateIn' ? undefined : v));
  assert.equal(strip(a), strip(b), 'locked answers change only the gate inputs');
  assert.ok(a.year.all.lost > 0);
  const before = JSON.stringify(a), off = { show: false, code: 'g3', reason: 'x' }, months = Object.fromEntries(a.months.map((m) => [m.key, { best: off, other: off }]));
  const w = G.withhold(a, months);
  assert.equal(JSON.stringify(a), before, 'the report (and so the ledger written from it) is untouched');
  assert.equal(w.year.all.lost, null); assert.equal(w.year.best.lost, null);
});

/* ---------- the gate's edges (thresholds written before building) ---------- */
const gi = (o = {}) => ({ days: 400, months: [1, 2, 3].map((i) => ({ key: `2026-0${i}`, closed: true, measured: true, gap: 0 })), seen: { best: 0.9, other: 0.9 },
  score: { pretend: { best: { n: 100, products: 10, windows: 10, ratio: 1 } }, before: { best: { n: 30, products: 10, ratio: 1.1 } }, after: { best: { n: 5, products: 2, ratio: 3 } } }, ...o });
test('gate edges: 80% seen, 3 months, 10 products, 10 windows, 0.85–1.15, 30 checks, 1.00–1.30; the reason order G3, G4, G1, G2', () => {
  assert.equal(G.decide(gi(), 'best').show, true, 'every edge exactly at its threshold passes');
  assert.equal(G.decide(gi({ seen: { best: 0.7999 } }), 'best').code, 'g3');
  assert.equal(G.decide(gi({ seen: { best: 0.8 } }), 'best').show, true);
  assert.equal(G.decide(gi({ months: gi().months.slice(0, 2) }), 'best').code, 'g4');
  const sc = (p, b) => gi({ score: { ...gi().score, pretend: { best: { ...gi().score.pretend.best, ...p } }, before: { best: { ...gi().score.before.best, ...b } } } });
  for (const [p, ok] of [[{ ratio: 0.85 }, true], [{ ratio: 1.15 }, true], [{ ratio: 0.8499 }, false], [{ ratio: 1.1501 }, false], [{ products: 9 }, false], [{ windows: 9 }, false]]) assert.equal(G.decide(sc(p, {}), 'best').show, ok, JSON.stringify(p));
  for (const [b, ok] of [[{ ratio: 1.0 }, true], [{ ratio: 1.3 }, true], [{ ratio: 0.99 }, false], [{ ratio: 1.31 }, false], [{ n: 29 }, false], [{ products: 9 }, false]]) assert.equal(G.decide(sc({}, b), 'best').show, ok, JSON.stringify(b));
  assert.match(G.decide(sc({}, { n: 29 }), 'best').reason, /too few real stock-outs/);
  assert.equal(G.decide(gi({ score: { ...gi().score, after: { best: { n: 40, products: 12, ratio: 3.8 } } } }), 'best').code, 'g2', 'any check with enough data outside the band fails');
  const all = gi({ seen: { best: 0.1 }, months: [], score: { pretend: {}, before: {}, after: {} } });
  assert.equal(G.decide(all, 'best').code, 'g3', 'G3 first'); assert.equal(G.decide({ ...all, seen: { best: 0.9 } }, 'best').code, 'g4', 'then G4');
  assert.equal(G.decide(gi({ score: { pretend: {}, before: {}, after: {} } }), 'best').code, 'g1', 'then G1'); assert.equal(G.decide(gi({ days: 89 }), 'best').code, 'checking', 'under 90 days: checking');
  assert.equal(G.decide(gi({ days: 89 }), 'best').reason, 'under 90 days of data yet');
});

test('measured months: within ±2% of the shop; judged once at close and locked; a failing month blanks only itself; the open month is never judged', () => {
  const m = (key, gap, closed = true) => ({ key, gap, closed, measured: closed && Math.abs(gap) <= 0.02 });
  const g = gi({ months: [m('2026-06', 0), m('2026-07', 0.021), m('2026-08', -0.02), m('2026-09', 0.01), m('2026-10', 0), m('2026-11', 0.3, false)] });
  const p = G.plan(g, {}, 5);
  assert.deepEqual(Object.keys(p.add), ['2026-06', '2026-07', '2026-08', '2026-09', '2026-10'], 'closed months are locked; the open one is not');
  assert.equal(p.months['2026-07'].best.code, 'unmeasured'); assert.equal(p.months['2026-08'].best.show, true, '−2.0% is in');
  assert.equal(p.months['2026-06'].best.show, true, 'an earlier month keeps its answer');
  assert.deepEqual(p.months['2026-11'], { best: p.add['2026-10'].best, other: p.add['2026-10'].other }, 'the open month: the last closed measured month');
  /* the next run: a locked answer wins over today's data */
  const later = G.plan(gi({ months: g.months, seen: { best: 0.1, other: 0.1 } }), p.add, 9);
  assert.equal(later.months['2026-10'].best.show, true, 'locked months never move'); assert.deepEqual(later.add, {});
  assert.equal(G.plan(gi({ months: [m('2026-11', 0, false)] }), {}).months['2026-11'].best.code, 'g4', 'nothing locked yet: today\'s answer');
});

/* ---------- P3: the outcomes fixed before building ---------- */
test('P3: brand a best shown, a other can’t (G1); b both can’t (G3); c measured from September, best can’t (G3), other can’t (G4)', () => {
  const a = FX('gate_a.json'), b = FX('gate_b.json'), c = FX('gate_c.json');
  assert.equal(G.decide(a, 'best').show, true); assert.equal(G.decide(a, 'other').code, 'g1'); assert.match(G.decide(a, 'other').reason, /^our estimate came out \d+% too high when checked against real sales on in-stock days$/);
  assert.equal(G.decide(a, 'other', { pretend: { other: { total: 0.2512 } } }).reason, 'our estimate came out 25% too high when checked against real sales on in-stock days', 'the number is the page’s own');
  assert.equal(G.decide(b, 'best').reason, `Shopify keeps a reliable stock count for only ${Math.round(b.seen.best * 100)}% of best-seller sales (we need 80%), so we can’t count a ₹ for their empty days`, 'one number on one base');
  assert.equal(G.decide(b, 'best').code, 'g3'); assert.equal(G.decide(b, 'other').code, 'g3'); 
  assert.equal(c.months.find((m) => m.measured).key, '2026-09', 'c: measured from September'); assert.ok(c.months.filter((m) => m.key < '2026-09').every((m) => !m.measured));
  assert.equal(G.decide(c, 'best').code, 'g3'); assert.equal(G.decide(c, 'other').code, 'g4'); assert.match(G.decide(c, 'other').reason, /only 2 full months/);
});

/* ---------- withholding on the engine's report (the places built from it are in test/gate-server.test.js) ---------- */
test('withhold: only the failing (month, group) loses its ₹; the shown group keeps every rupee; the year sums what is left', () => {
  const { y, cat } = storeOf(), t = T.report(y, cat, opts), ok = { show: true, code: null, reason: null }, off = { show: false, code: 'g1', reason: 'on normal days our estimate is off by 30% (too high)' };
  const months = Object.fromEntries(t.months.map((m) => [m.key, { best: ok, other: off }])), w = G.withhold(t, months);
  for (const m of w.months) { const o = t.months.find((z) => z.key === m.key); assert.equal(m.best.lost, o.best.lost, m.key); if (o.all.lost > o.best.lost) assert.equal(m.all.lost, null); }
  assert.equal(w.year.best.lost, t.year.best.lost); assert.equal(w.year.all.lost, null);
  const x = w.rows.find((r) => !r.best && Object.keys(r.months).length), part = Object.values(x.months)[0].parts.find((p) => p.no === 'gate');
  assert.ok(part && part.lost === null && part.withheld === 'g1'); assert.equal(x.withheld, 'g1');
  const pr = S.profile({ ok: true, months: [], pace: {} }, w, x.id); assert.equal(pr.missed.value, null); assert.equal(pr.could, null); assert.equal(pr.withheld.reason, off.reason);
  /* one closed month unmeasured: only it goes */
  const k = t.months[t.months.length - 2].key, one = Object.fromEntries(t.months.map((m) => [m.key, m.key === k ? { best: G.UNMEASURED, other: G.UNMEASURED } : { best: ok, other: ok }])), w1 = G.withhold(t, one);
  assert.equal(w1.months.find((m) => m.key === k).all.lost, null); assert.equal(w1.year.all.lost, t.year.all.lost - t.months.find((m) => m.key === k).all.lost, 'the year is the other months'); assert.equal(w1.year.all.part, true);
});

/* ---------- P2: the health check on the saved answers (30 Aug – 27 Nov 2026) ---------- */
test('P2: checkouts that skip stock are "never"; the online store "reduces"; a\'s main channel "reduces"; names pair exactly', () => {
  const v = (t) => H.verdicts(H.rowsOf(FX(`health_${t}_sales.json`).tableData), H.rowsOf(FX(`health_${t}_moves.json`).tableData), t === 'b' ? H.rowsOf(FX('health_b_counts.json').tableData) : []);
  const b = v('b'), ch = (x, n) => x.channels.find((c) => c.name === n);
  assert.equal(ch(b, 'Checkout App A').verdict, 'never'); assert.equal(ch(b, 'Checkout App A').drops, 0);
  assert.equal(ch(b, 'Checkout App B').verdict, 'never'); assert.equal(ch(b, 'Online Store').verdict, 'reduces');
  assert.equal(ch(b, 'Chat App').verdict, 'too-few', 'under 30 pieces: no verdict');
  const a = v('a'); assert.equal(a.channels[0].name, 'Online Store'); assert.equal(a.channels[0].verdict, 'reduces'); assert.ok(a.channels[0].share >= 0.8);
  assert.equal(ch(v('c'), 'Checkout App C').verdict, 'reduces', 'a checkout app that does lower stock');
  assert.ok(b.counted.length > 0 && b.counted.every((x) => /^\d+$/.test(x)));
  /* pairing: a channel without its own app is "never" only when every app's drops were paired; otherwise "can't pair" */
  const moves = [{ inventory_app_name: 'Renamed App', inventory_change_reason: 'purchase', inventory_adjustment_change: '-50', inventory_adjustment_count: '50' }];
  assert.equal(H.verdicts([{ sales_channel: 'Some Checkout', quantity_ordered: '60' }], moves).channels[0].verdict, 'cant-pair');
  assert.equal(H.verdicts([{ sales_channel: 'Some Checkout', quantity_ordered: '60' }], []).channels[0].verdict, 'never');
  assert.equal(H.verdicts([{ sales_channel: 'X', quantity_ordered: '100' }], [{ inventory_app_name: 'X', inventory_change_reason: 'purchase', inventory_adjustment_change: '-30' }]).channels[0].verdict, 'partly');
  /* the "can see" shares: a ≥ 90%, b ≤ 10% (src/truth.js rows on the 12 months; here the gate fixtures' groups) */
  const A = FX('gate_a.json').seen, B = FX('gate_b.json').seen; assert.ok(A.best >= 0.9 && A.other >= 0.9); assert.ok(B.best <= 0.1 && B.other <= 0.1);
  assert.equal(H.line({ seen: 0.004, channels: b.channels }), 'Shopify keeps a reliable stock count for 0% of sales. 2 checkout apps never reduce stock.', 'apps counted, never named by their ID');
});

test('P2 dates: exact store-time days, the 90 full days ending yesterday (never relative ranges), at 23:30 and 00:30 store time', () => {
  const ist = 330;
  const w1 = H.window(Date.parse('2026-11-27T18:00:00Z'), ist), w2 = H.window(Date.parse('2026-11-27T19:00:00Z'), ist);   // 23:30 and 00:30 IST
  assert.deepEqual([w1.from, w1.to], ['2026-08-29', '2026-11-26']); assert.deepEqual([w2.from, w2.to], ['2026-08-30', '2026-11-27'], 'the pinned P2 window');
  for (const k of ['sales', 'moves', 'counts']) { const q = H.QL[k](w2); assert.match(q, /SINCE \d{4}-\d\d-\d\d UNTIL 2026-11-27/); assert.ok(!/-\d+d/.test(q), 'no relative range'); }
});

/* ---------- P6: reads ---------- */
test('P6: the health check makes exactly 3 reads a day and none when not due; the stock pull reads no more pages; nothing writes', async () => {
  const docs = []; const q = async (doc, v) => { docs.push(v.q); return { shopifyqlQuery: { tableData: { columns: [], rows: [] }, parseErrors: [] } }; };
  const h = await H.read(q, Date.parse('2026-11-28T06:00:00Z'), 330); assert.equal(h.reads, 3); assert.equal(docs.length, 3); assert.equal(h.error, undefined);
  for (const d of [H.Q, SH.STOCK_Q]) assert.doesNotThrow(() => SH.assertReadOnly(d), 'read-only');
  assert.match(SH.STOCK_Q, /availableForSale/); assert.match(SH.STOCK_Q, /inventoryLevels\(first: \d+\) \{ pageInfo \{ hasNextPage \} nodes \{ quantities\(names: \["available", "committed"\]\)/);
  assert.match(SH.STOCK_Q, /productVariants\(first: 250/, 'still 250 a page: the same number of reads');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sw-health-')), scope = require('../src/scope'); scope.useDir(dir);
  try {
    let n = 0; const q2 = async () => { n++; return { shopifyqlQuery: { tableData: { columns: [], rows: [] }, parseErrors: [] } }; };
    const t = Date.parse('2026-11-28T06:00:00Z');
    assert.equal(H.due(t, 330), true); await H.run({ q: q2, now: t, zone: 330 }); assert.equal(n, 3);
    assert.equal(H.due(t + 3600e3, 330), false, 'once a store day'); assert.equal(H.load().calls.total, 3, 'every read counted');
    assert.equal(H.due(Date.parse('2026-11-28T19:00:00Z'), 330), true, 'the next store day');
  } finally { H.reset(); scope.useDir(null); }
});

/* ---------- P4: page closed, recorded on a successful pull only ---------- */
const variant = (id, o = {}) => ({ id: `gid://shopify/ProductVariant/${id}`, inventoryQuantity: 3, inventoryPolicy: 'DENY', availableForSale: true, inventoryItem: { tracked: true }, product: { id: 'gid://shopify/Product/1', title: 'P', status: 'ACTIVE', publishedAt: '2025-01-01T00:00:00Z' }, title: 'Default Title', price: '10', ...o });
test('P4: page closed = not for sale, not active or not published; stop-at-0 variants only; a failed or partial pull or a missing variant records nothing', async () => {
  const d = SH.diffStock([variant('1'), variant('2', { availableForSale: false }), variant('3', { product: { status: 'DRAFT', publishedAt: '2025-01-01' } }), variant('4', { product: { status: 'ACTIVE', publishedAt: null } }),
    variant('5', { inventoryPolicy: 'CONTINUE', availableForSale: true }), variant('6', { availableForSale: undefined }), variant('7', { inventoryItem: { tracked: false } })], {}, 1);
  assert.deepEqual(d.avail, { 1: false, 2: true, 3: true, 4: true }, 'keep selling, untracked and a variant without the field: nothing');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sw-avail-')), scope = require('../src/scope'); scope.useDir(dir);
  try {
    AV.save(d.avail, '2026-11-20');
    /* a failed pull: the read throws, nothing reaches save */
    let calls = 0; const q = async () => { if (calls++) throw new Error('page 2 failed'); return { productVariants: { nodes: [variant('1', { availableForSale: false })], pageInfo: { hasNextPage: true, endCursor: 'x' } } }; };
    await assert.rejects(SH.pullStock({}, { q })); assert.deepEqual(AV.history()['1'], [['2026-11-20', 0]]);
    /* a partial answer (no availableForSale) and a missing variant: their history stays */
    AV.save(SH.diffStock([variant('1', { availableForSale: undefined }), variant('3', { availableForSale: false })], {}, 2).avail, '2026-11-22');
    assert.deepEqual(AV.history()['1'], [['2026-11-20', 0]]); assert.deepEqual(AV.history()['2'], [['2026-11-20', 1]], 'missing from the pull: untouched');
    AV.save({ 1: true }, '2026-11-24'); AV.save({ 1: false }, '2026-11-26');
    assert.deepEqual(AV.closedDays(AV.history()['1'], '2026-11-27'), { days: 2, of: 8, since: '2026-11-20' }, '24 and 25 Nov, of 8 days recorded');
    assert.equal(AV.closedDays(undefined, '2026-11-27'), null);
  } finally { AV.reset(); scope.useDir(null); }
});

/* ---------- P5: pieces waiting ---------- */
test('P5: the saved snapshot: the bag with available −11 and committed 10 has 10 pieces waiting; no flag where committed ≤ 0, available ≥ 0 or it keeps selling', () => {
  const vs = FX('waiting_b.json'), bee = vs.find((v) => v.id.endsWith('/9000001'));
  assert.equal(SH.waitingOf(bee), 10);
  const q = (v, n) => v.inventoryItem.inventoryLevels.nodes.reduce((s, l) => s + l.quantities.filter((x) => x.name === n).reduce((a, x) => a + x.quantity, 0), 0);
  const flagged = vs.filter((v) => SH.waitingOf(v) > 0);
  assert.ok(flagged.length > 1); assert.ok(flagged.every((v) => v.inventoryPolicy === 'DENY' && q(v, 'committed') > 0 && q(v, 'available') < 0));
  assert.ok(vs.some((v) => v.inventoryPolicy === 'CONTINUE' && q(v, 'committed') > 0 && q(v, 'available') < 0), 'the snapshot has keep-selling backorders');
  assert.equal(vs.filter((v) => v.inventoryPolicy === 'CONTINUE' && SH.waitingOf(v) > 0).length, 0, '0 flags on keep-selling');
  /* summed across locations; min(committed, −available) */
  const two = { inventoryPolicy: 'DENY', inventoryItem: { tracked: true, inventoryLevels: { nodes: [{ quantities: [{ name: 'available', quantity: -2 }, { name: 'committed', quantity: 5 }] }, { quantities: [{ name: 'available', quantity: -1 }, { name: 'committed', quantity: 1 }] }] } } };
  assert.equal(SH.waitingOf(two), 3); assert.equal(SH.waitingOf({ ...two, inventoryItem: { ...two.inventoryItem, tracked: false } }), 0, 'untracked: none');
  assert.equal(SH.diffStock([{ ...variant('9'), inventoryQuantity: -3, inventoryItem: two.inventoryItem }], {}, 1).catalog['9'].waiting, 3, 'kept on the catalog row');
});

/* ---------- leak 1: a report from the rows held (digest, weekly, groups, CSV) takes the blocked rows' own part off its totals ---------- */
test('stripReport: totals lose exactly the blocked rows\' ₹ (the headline\'s counted part), never add any; the digest says which group is left', () => {
  const row = (id, o) => ({ id, stock: 0, status: 'Out now', confidence: 'high', lost: 0, lostCounted: 0, lostEstimate: 0, lostNotRestocked: 0, lostAllocation: 0, costPerDay: 0, perDay: 1, daysLeft: 0, unitsLost: 3, ...o });
  const A = row('a', { lost: 120, lostCounted: 100, lostEstimate: 20, costPerDay: 10 }), B = row('b', { lost: 50, lostCounted: 50, costPerDay: 5 }), C = row('c', { lost: 30, lostEstimate: 30, costPerDay: 7, confidence: 'low' });
  const r = { days: 7, products: [A, B, C], reorder: [B], stockouts: [{ id: 'b', lost: 50, unitsLost: 4, lostOver30: 2 }], daily: [{ day: '2026-11-20', lost: 80 }],
    totals: { lost: 150, lostAll: 200, lostEstimate: 50, lostNotRestocked: 0, lostAllocation: 0, stillOutPerDay: 15, stillOutPerDayApart: 7, lostPct: 5, stillOut: 3, unitsLost: 9 } };
  G.stripReport(r, (id) => (id === 'a' ? null : 'g1')); r.totals.only = 'best';
  assert.deepEqual([r.totals.lost, r.totals.lostAll, r.totals.lostEstimate, r.totals.stillOutPerDay, r.totals.stillOutPerDayApart, r.totals.lostPct, r.totals.withheld, r.totals.unitsLost], [100, 120, 20, 10, 0, null, 'part', 3]);
  assert.equal(B.lost, null); assert.equal(B.perDay, 1, 'its pace in pieces stays (a sales fact)'); assert.equal(B.costPerDay, null, 'pace × price goes'); assert.equal(B.unitsLost, null); assert.equal(A.lost, 120, 'the shown row keeps its ₹');
  assert.deepEqual([r.stockouts[0].lost, r.stockouts[0].unitsLost, r.stockouts[0].lostOver30], [null, null, null]); assert.equal(r.daily[0].lost, null, 'a day\'s sum can\'t be split');
  const D = require('../src/digest');
  assert.equal(D.L.lostPeriod(r, null), "Sales lost to stock-outs, last 7 days: ₹100 on best sellers only (+₹20 est.).", "the best seller's own ₹ only"); assert.match(D.L.stillOut(r), /costing about ₹10 a day in sales on best sellers only/);
  const all = { days: 7, products: [row('x', { lost: 9, lostCounted: 9 })], totals: { lost: 9, lostAll: 9, stillOutPerDay: 3, unitsLost: 4 } }; G.stripReport(all, () => 'g3');
  assert.equal(all.totals.lost, null); assert.equal(all.totals.unitsLost, null, 'a fully blocked brand: no pieces missed either'); assert.equal(all.totals.stillOutPerDay, null); assert.equal(all.totals.withheld, 'all');
});

/* ---------- logic 4: a month that only lacks months (G4) or days (checking) is judged again later, never locked blank ---------- */
test('plan: G4 and "checking" months are not locked; G1–G3 and unmeasured months are', () => {
  const m = (key, measured = true) => ({ key, gap: 0, closed: true, measured });
  const two = gi({ months: [m('2026-09'), m('2026-10'), { key: '2026-11', gap: 0, closed: false, measured: false }] });
  const p = G.plan(two, {}, 1);
  assert.equal(p.today.best.code, 'g4'); assert.deepEqual(Object.keys(p.add), [], 'nothing locked while only G4 fails');
  assert.equal(p.months['2026-10'].best.code, 'g4', 'shown as not yet, for now');
  const three = G.plan(gi({ months: [m('2026-09'), m('2026-10'), m('2026-11')] }), p.add, 2);
  assert.equal(three.months['2026-09'].best.show, true, 'once a third month is measured, the earlier ones show'); assert.deepEqual(Object.keys(three.add), ['2026-09', '2026-10', '2026-11']);
  const g3 = G.plan(gi({ seen: { best: 0.1, other: 0.1 }, months: [m('2026-09'), m('2026-10', false)] }), {}, 3);
  assert.deepEqual(Object.keys(g3.add), ['2026-09', '2026-10'], 'G3 and an unmeasured month are final: locked');
  assert.deepEqual(Object.keys(G.plan(gi({ days: 60, months: [m('2026-09')] }), {}, 4).add), [], '"checking" is not locked');
});

test('plan: each group\'s month is locked on its own: one group short of months doesn\'t keep the other\'s month open', () => {
  const m = (key) => ({ key, gap: 0, closed: true, measured: true });
  const g = gi({ months: [m('2026-09'), m('2026-10')], seen: { best: 0.1, other: 0.9 } });   // best: G3 (final); other: G4 (not yet)
  const p = G.plan(g, {}, 1);
  assert.deepEqual(Object.keys(p.add), ['2026-09', '2026-10']); assert.equal(p.add['2026-09'].best.code, 'g3'); assert.equal(p.add['2026-09'].other, undefined, 'other: not locked');
  const both = (z) => ({ best: z, other: z }), sc = { pretend: both({ n: 100, products: 10, windows: 10, ratio: 1 }), before: both({ n: 30, products: 10, ratio: 1.1 }), after: both({ n: 5, products: 2, ratio: 3 }) };
  const later = G.plan(gi({ months: [m('2026-09'), m('2026-10'), m('2026-11')], seen: { best: 0.95, other: 0.9 }, score: sc }), p.add, 2);
  assert.equal(later.months['2026-09'].best.code, 'g3', 'the locked group keeps its answer'); assert.equal(later.months['2026-09'].other.show, true, 'the other group is judged again and now shows');
  assert.ok(later.add['2026-09'] && later.add['2026-09'].other && !later.add['2026-09'].best, 'only the other group is added to that month');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sw-gatefile-')), scope = require('../src/scope'); scope.useDir(dir);
  try { G.lock(p.add); G.lock(later.add); const L = G.locked(); assert.equal(L['2026-09'].best.code, 'g3'); assert.equal(L['2026-09'].other.show, true); assert.equal(L['2026-09'].measured, true); }
  finally { G.reset(); scope.useDir(null); }
});

test('4.10.1: a month locked with the old in-stock-days words is shown in the new words; the file is not rewritten', () => {
  const locked = { '2026-01': { at: 1, measured: true, gap: 0, best: { show: true, code: null, reason: null }, other: { show: false, code: 'g1', reason: 'tested on in-stock days, our method guesses 25% more than really sold' } } }, before = JSON.stringify(locked);
  const r = G.plan({ days: 400, months: [{ key: '2026-01', closed: true, measured: true }] }, locked);
  assert.equal(r.months['2026-01'].other.reason, 'our estimate came out 25% too high when checked against real sales on in-stock days');
  assert.equal(r.months['2026-01'].other.code, 'g1'); assert.equal(JSON.stringify(locked), before, 'locked entries untouched');
  const r2 = G.plan({ days: 400, months: [{ key: '2026-01', closed: true, measured: true }] }, { '2026-01': { ...locked['2026-01'], other: { show: false, code: 'g1', reason: 'tested on in-stock days, our method guesses 12% less than really sold' } } });
  assert.equal(r2.months['2026-01'].other.reason, 'our estimate came out 12% too low when checked against real sales on in-stock days');
});

test('4.10.3: a month locked with the old "Shopify can see stock-outs" words is shown in the new words', () => {
  const lk = { '2026-01': { at: 1, measured: true, gap: 0, best: { show: false, code: 'g3', reason: 'Shopify can see stock-outs for 42% of best-seller sales (needs 80%)' }, other: { show: false, code: 'g4', reason: 'only 2 full months so far where product sales match the shop’s total (needs 3)' } } };
  const r = G.plan({ days: 400, months: [{ key: '2026-01', closed: true, measured: true }] }, lk);
  assert.equal(r.months['2026-01'].best.reason, 'Shopify keeps a reliable stock count for only 42% of best-seller sales (we need 80%), so we can’t count a ₹ for their empty days');
  assert.equal(r.months['2026-01'].other.reason, 'only 2 full months so far where product sales match the shop’s total (needs 3)', 'other reasons untouched');
});

/* ---------- 4.11.0 (ADR-0021): the rough range for a group blocked because the guess ran HIGH on in-stock days ---------- */
test('4.11.0 rangeRatio: G1 high only; that month’s own ratio when it has 10+ products and windows, else the 12-month; none for too few, G1 low, G2, G3', () => {
  const gi = { score: { pretend: { other: { ratio: 0.74, products: 20, windows: 20 } } } };
  Object.defineProperty(gi.score, 'months', { value: { other: { '2026-05': { ratio: 0.6, products: 12, windows: 12 }, '2026-06': { ratio: 0.9, products: 5, windows: 5 } } } });
  const hi = { show: false, code: 'g1', reason: 'our estimate came out 35% too high when checked against real sales on in-stock days' };
  assert.equal(G.rangeRatio(gi, hi, 'other', '2026-05'), 0.6, 'its own month');
  assert.equal(G.rangeRatio(gi, hi, 'other', '2026-06'), 0.74, 'too few of its own: the 12 months');
  assert.equal(G.rangeRatio(gi, hi, 'other', '2026-11'), 0.74, 'no checks that month (the open month)');
  assert.equal(G.rangeRatio(gi, { ...hi, reason: 'tested on in-stock days, our method guesses 35% more than really sold' }, 'other', '2026-05'), 0.6, 'old words');
  assert.equal(G.rangeRatio(gi, { ...hi, reason: 'our estimate came out 20% too low when checked against real sales on in-stock days' }, 'other', '2026-05'), null, 'G1 low: no range');
  assert.equal(G.rangeRatio(gi, { show: false, code: 'g1', reason: 'too few products to test on in-stock days (4, needs 10)' }, 'other', '2026-05'), null, 'too few products');
  for (const code of ['g2', 'g3', 'g4', 'unmeasured', 'checking']) assert.equal(G.rangeRatio(gi, { ...hi, code }, 'other', '2026-05'), null, code);
  assert.equal(G.rangeRatio({ score: { pretend: { other: { ratio: 0.74, products: 4, windows: 20 } } } }, hi, 'other', '2026-05'), null, 'the 12 months too few');
  assert.equal(G.rangeRatio(gi, { ...hi, rough: 0.81 }, 'other', '2026-05'), 0.81, 'a locked ratio is kept');
  assert.equal(G.rangeRatio(gi, { show: true, code: null, reason: null }, 'other', '2026-05'), null, 'shown: no range');
});

test('4.11.0 lock: a month locked before 4.11.0 gets its ratio once (nothing else changes); a locked ratio is never replaced', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sw-4110-')), scope = require('../src/scope'); scope.useDir(dir);
  scope.run('t4110', () => {
    G.reset && G.reset(); G.clear();
    const hi = { show: false, code: 'g1', reason: 'our estimate came out 35% too high when checked against real sales on in-stock days' }, ok = { show: true, code: null, reason: null };
    G.lock({ '2026-05': { at: 1, measured: true, gap: 0, best: ok, other: hi } });
    const gi = { days: 400, months: [{ key: '2026-05', closed: true, measured: true }, { key: '2026-06', closed: true, measured: true }], score: { pretend: { other: { ratio: 0.74, products: 20, windows: 20 } } } };
    Object.defineProperty(gi.score, 'months', { value: { other: { '2026-05': { ratio: 0.6, products: 12, windows: 12 } } } });
    const P = G.plan(gi, G.locked());
    assert.deepEqual(P.add['2026-05'].fill, { other: 0.6 }); assert.equal(P.months['2026-05'].other.rough, 0.6);
    G.lock(P.add); const e = G.locked()['2026-05'];
    assert.equal(e.other.rough, 0.6); assert.equal(e.other.reason, hi.reason); assert.deepEqual(e.best, ok); assert.equal(e.at, 1);
    G.lock({ '2026-05': { fill: { other: 0.9 } } }); assert.equal(G.locked()['2026-05'].other.rough, 0.6, 'never replaced');
    const P2 = G.plan(gi, G.locked()); assert.equal(P2.add['2026-05'], undefined, 'nothing more to lock');
    G.clear();
    /* a month's own checks run 30 days into the next: October closes while November is open → shown at the 12-month ratio, locked without one; when November closes → October's own */
    const g2 = (novClosed) => { const x = { days: 400, months: [{ key: '2026-10', closed: true, measured: true }, { key: '2026-11', closed: novClosed, measured: true }], score: { pretend: { other: { ratio: 0.74, products: 20, windows: 20 } } } };
      Object.defineProperty(x.score, 'months', { value: { other: { '2026-10': { ratio: 0.62, products: 15, windows: 15 } } } }); return x; };
    G.lock({ '2026-10': { at: 1, measured: true, gap: 0, best: ok, other: hi } });   // October's decision, locked when it closed (no ratio yet)
    const Q1 = G.plan(g2(false), G.locked()); assert.equal(Q1.months['2026-10'].other.rough, 0.74, 'not ripe: the 12 months'); assert.equal(Q1.add['2026-10'], undefined, 'nothing locked yet');
    assert.equal(G.locked()['2026-10'].other.rough, undefined);
    const Q2 = G.plan(g2(true), G.locked()); assert.deepEqual(Q2.add['2026-10'].fill, { other: 0.62 }, 'November closed: October’s own'); assert.equal(Q2.months['2026-10'].other.rough, 0.62);
    G.lock(Q2.add); assert.equal(G.locked()['2026-10'].other.rough, 0.62);
    G.clear();
  });
});

test('4.11.0 withhold: the rough ₹ sits in new fields only (roughLost, rough.low/high); every red total is the same as without it', () => {
  const { y, cat } = storeOf(), t = T.report(y, cat, opts), ok = { show: true, code: null, reason: null }, hi = { show: false, code: 'g1', reason: 'our estimate came out 35% too high when checked against real sales on in-stock days' };
  for (const x of t.rows) x.stockSeen = 'ok';
  const plainM = Object.fromEntries(t.months.map((m) => [m.key, { best: ok, other: hi }])), roughM = Object.fromEntries(t.months.map((m) => [m.key, { best: ok, other: { ...hi, rough: 0.7 } }]));
  const a = G.withhold(t, plainM), b = G.withhold(t, roughM);
  assert.equal(b.year.best.lost, a.year.best.lost); assert.equal(b.year.all.lost, null);
  for (const m of b.months) { const o = a.months.find((z) => z.key === m.key); assert.equal(m.best.lost, o.best.lost); assert.equal(m.all.lost, o.all.lost); }
  for (const x of b.rows) { const o = a.rows.find((z) => z.id === x.id); assert.equal(x.lost, o.lost); assert.equal(x.lostBest, o.lostBest); }
  const other = t.rows.filter((x) => !x.best).reduce((s, x) => s + Object.values(x.months).reduce((q, c) => q + c.parts.filter((p) => !p.best && p.lost > 0).reduce((r, p) => r + p.lost, 0), 0), 0);
  assert.ok(other > 0, 'the fixture has other-product ₹');
  assert.ok(Math.abs(b.year.rough.other.high - other) <= t.months.length, `high = the engine’s other ₹ (${b.year.rough.other.high} vs ${Math.round(other)})`);
  assert.ok(Math.abs(b.year.rough.other.low - other * 0.7) <= t.months.length, 'low = high × the ratio');
  assert.ok(b.rows.some((x) => x.roughLost > 0) && b.rows.every((x) => x.roughLost == null || x.best === false || Object.values(x.months).some((c) => !c.best)), 'rows of other products carry roughLost');
  assert.ok(!a.year.rough && a.rows.every((x) => x.roughLost == null), 'no ratio: no range');
  for (const x of t.rows) x.stockSeen = 'unsure';
  const c = G.withhold(t, roughM); assert.ok(!c.year.rough, 'a stock count we don’t trust: no range');
});

test('4.14.1: gateIn.mix = the stock-count check\'s own shares (same months, each month\'s list): its "ok" share is the check\'s figure and the shares add up to 1', () => {
  const { y, cat } = storeOf(), t = T.report(y, cat, opts), gi = t.gateIn;
  for (const g of ['best', 'other']) {
    const m = gi.mix && gi.mix[g]; if (!m) continue;
    assert.ok(Math.abs((m.ok || 0) - (gi.seen[g] || 0)) < 1e-3, `${g}: ok ${m.ok} = seen ${gi.seen[g]}`);
    assert.ok(Math.abs(Object.values(m).reduce((s, v) => s + v, 0) - 1) < 2e-3, `${g}: shares add up to 1 (${JSON.stringify(m)})`);
  }
});

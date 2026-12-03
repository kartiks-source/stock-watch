'use strict';
/* 4.15.0 (LOGIC §40): the AOV ladder. Every case checks the parts add up to the AOV move exactly. Made-up numbers only. */
const test = require('node:test'), assert = require('node:assert/strict');
const AOV = require('../src/aov');

const W = (key, { orders, gross, disc, prods = [], ord = null, chan = null, who = null, offer = [] }) => ({
  key,
  tot: [{ orders, gross_sales: gross, discounts: -disc, net_sales: gross - disc }],
  prod: prods.map(([t, o, g, d = 0]) => ({ product_title: t, orders: o, gross_sales: g, discounts: -d })),
  ord: ord || Array.from({ length: orders }, (_, i) => ({ order_id: i, orders: 1, gross_sales: (gross - disc) / orders + (i % 2 ? 50 : -50), discounts: 0 })),
  chan: chan || [{ sales_channel: 'Online Store', orders, gross_sales: gross, discounts: -disc }],
  who: who || [{ new_or_returning_customer: 'New', orders, gross_sales: gross, discounts: -disc }],
  offer,
});
const sum = (t) => t.reach + t.spend + t.discount + t.gifts + t.other;
const close = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-6, `${msg}: ${a} vs ${b}`);

test('monthsOf: the month before, across a year end and a leap February', () => {
  assert.deepEqual(AOV.monthsOf('2026-01'), { a: { key: '2025-12', from: '2025-12-01', to: '2025-12-31' }, b: { key: '2026-01', from: '2026-01-01', to: '2026-01-31' } });
  assert.equal(AOV.monthsOf('2028-03').a.to, '2028-02-29');
  assert.equal(AOV.monthsOf('2026-03').a.to, '2026-02-28');
  assert.equal(AOV.lastClosed('2026-12-01'), '2026-11');
  assert.equal(AOV.lastClosed('2027-01-15'), '2026-12');
});

test('ladder: parts add up to the move exactly; a product in one month only is all reach', () => {
  const a = W('2026-10', { orders: 100, gross: 400000, disc: 40000, prods: [['Rug A', 60, 300000, 30000], ['Rug B', 40, 100000, 10000]] });
  const b = W('2026-11', { orders: 200, gross: 500000, disc: 60000, prods: [['Rug A', 50, 250000, 30000], ['Rug B', 100, 150000, 20000], ['Mat C', 50, 100000, 10000]] });
  const r = AOV.ladder(a, b);
  assert.equal(r.ok, true);
  close(r.aov[0], 3600, 'AOV before'); close(r.aov[1], 2200, 'AOV after');
  close(sum(r.terms), r.delta, 'sum'); close(r.gap, 0, 'gap');
  const c = r.rows.find((x) => x.k === 'Mat C');
  assert.equal(c.spendFx, 0); close(c.reach, 0.25 * 2000, 'new product reach');
  close(r.terms.discount, -(300 - 400), 'discount per order 400 → 300 raises AOV by 100');
});

test('ladder: a free gift is its own line, not product + discount', () => {
  const a = W('2026-10', { orders: 100, gross: 300000, disc: 0, prods: [['Vase', 100, 300000]] });
  const b = W('2026-11', { orders: 100, gross: 350000, disc: 50000, prods: [['Vase', 100, 300000], ['Mystery Gift', 100, 50000, 50000]] });
  const r = AOV.ladder(a, b);
  close(r.delta, 0, 'no AOV move'); close(r.terms.reach, 0, 'gift is not reach'); close(r.terms.discount, 0, 'gift is not discount');
  close(r.terms.gifts, 0, 'gift nets to 0'); close(r.gap, 0, 'gap');
  assert.ok(!r.rows.some((x) => x.k === 'Mystery Gift'));
});

test('ladder: a product given free one month and sold the next stays exact', () => {
  const a = W('2026-10', { orders: 50, gross: 105000, disc: 5000, prods: [['Bowl', 50, 100000], ['Coaster', 50, 5000, 5000]] });
  const b = W('2026-11', { orders: 50, gross: 106000, disc: 1000, prods: [['Bowl', 50, 100000], ['Coaster', 20, 6000, 1000]] });
  const r = AOV.ladder(a, b);
  close(sum(r.terms), r.delta, 'sum'); close(r.terms.gifts, 100, 'coaster net 0 → 5000 over 50 orders');
});

test('ladder: custom lines (no product title) and gross outside products are counted', () => {
  const a = W('2026-10', { orders: 10, gross: 50000, disc: 0, prods: [['Bag', 10, 40000], [null, 2, 8000]] });
  const b = W('2026-11', { orders: 10, gross: 45000, disc: 0, prods: [['Bag', 10, 40000]] });
  const r = AOV.ladder(a, b);
  close(sum(r.terms), r.delta, 'sum'); close(r.terms.other, 500 - 1000, 'custom + unassigned gross 10000 → 5000 over 10 orders');
  assert.ok(!r.rows.some((x) => x.k === ''), 'a line with no product is never a product row');
});

test('ladder: a product row with no orders (a late edit) or a repeated title never breaks the sum', () => {
  const a = W('2026-10', { orders: 20, gross: 21000, disc: 1000, prods: [['Lamp', 10, 10000], ['Lamp', 5, 5000], ['Edit', 0, 500, 0], ['Shade', 10, 5500, 1000]] });
  const b = W('2026-11', { orders: 20, gross: 18000, disc: 500, prods: [['Lamp', 12, 12000], ['Edit', 0, 400], ['Shade', 8, 5600, 500]] });
  const r = AOV.ladder(a, b);
  assert.ok(Number.isFinite(r.delta)); close(r.gap, 0, 'gap'); close(sum(r.terms), r.delta, 'sum');
  const lamp = r.rows.find((x) => x.k === 'Lamp'); assert.deepEqual(lamp.o, [15, 12], 'two Lamp rows are one product');
  const c = AOV.ladder(W('2026-10', { orders: 5, gross: 5000, disc: 0, prods: [['Only', 0, 300], ['Bag', 5, 4700]] }), W('2026-11', { orders: 5, gross: 5000, disc: 0, prods: [['Bag', 5, 5000]] }));
  close(c.gap, 0, 'a no-order row in one month only');
});

test('draft (staff-typed) orders: the store’s own AOV without them, with its own band', () => {
  const ord = (n, v, ch) => Array.from({ length: n }, (_, i) => ({ orders: 1, gross_sales: v + (i % 2 ? 100 : -100), discounts: 0, sales_channel: ch }));
  const a = W('2026-10', { orders: 110, gross: 100 * 4000 + 10 * 30000, disc: 0, prods: [['X', 110, 700000]], ord: [...ord(100, 4000, 'Online Store'), ...ord(10, 30000, 'Draft Orders')] });
  const b = W('2026-11', { orders: 102, gross: 100 * 4500 + 2 * 6000, disc: 0, prods: [['X', 102, 462000]], ord: [...ord(100, 4500, 'Online Store'), ...ord(2, 6000, 'Draft Orders')] });
  const r = AOV.ladder(a, b);
  assert.ok(r.delta < 0, 'all orders: AOV fell');
  assert.deepEqual(r.drafts.o, [10, 2]); close(r.drafts.store.delta, 500, 'store orders rose ₹500'); assert.equal(r.drafts.store.real, true);
});

test('noise: a small move on spread-out orders is normal swing; a big one is real', () => {
  const spread = (n, mean) => Array.from({ length: n }, (_, i) => ({ orders: 1, gross_sales: mean + (i % 2 ? 2000 : -2000), discounts: 0 }));
  const a = W('2026-10', { orders: 100, gross: 300000, disc: 0, prods: [['X', 100, 300000]], ord: spread(100, 3000) });
  const b1 = W('2026-11', { orders: 100, gross: 295000, disc: 0, prods: [['X', 100, 295000]], ord: spread(100, 2950) });
  const b2 = W('2026-11', { orders: 100, gross: 150000, disc: 0, prods: [['X', 100, 150000]], ord: spread(100, 1500) });
  assert.equal(AOV.ladder(a, b1).noise.real, false);
  assert.equal(AOV.ladder(a, b2).noise.real, true);
});

test('side views: change in who bought + change inside groups = the move, when groups cover every order', () => {
  const a = W('2026-10', { orders: 100, gross: 300000, disc: 0, prods: [['X', 100, 300000]], who: [{ new_or_returning_customer: 'New', orders: 50, gross_sales: 100000, discounts: 0 }, { new_or_returning_customer: 'Returning', orders: 50, gross_sales: 200000, discounts: 0 }] });
  const b = W('2026-11', { orders: 100, gross: 260000, disc: 0, prods: [['X', 100, 260000]], who: [{ new_or_returning_customer: 'New', orders: 70, gross_sales: 140000, discounts: 0 }, { new_or_returning_customer: 'Returning', orders: 30, gross_sales: 120000, discounts: 0 }] });
  const r = AOV.ladder(a, b);
  assert.equal(r.who.covered, true); close(r.who.share + r.who.within, r.delta, 'who split'); close(r.who.within, 0, 'each group kept its AOV');
});

test('offers: discount per order by offer name, biggest change first', () => {
  const a = W('2026-10', { orders: 100, gross: 300000, disc: 10000, prods: [['X', 100, 300000, 10000]], offer: [{ discount_name: 'SAVE10', orders: 50, discounts: -10000 }] });
  const b = W('2026-11', { orders: 100, gross: 300000, disc: 40000, prods: [['X', 100, 300000, 40000]], offer: [{ discount_name: 'SAVE10', orders: 50, discounts: -10000 }, { discount_name: 'BIG30', orders: 60, discounts: -30000 }] });
  const r = AOV.ladder(a, b);
  assert.equal(r.offers[0].k, 'BIG30'); close(r.offers[0].change, 300, 'BIG30 0 → 300'); close(r.terms.discount, -300, 'discount term');
});

test('no orders in a month: says so, no maths', () => {
  const r = AOV.ladder(W('2026-10', { orders: 0, gross: 0, disc: 0 }), W('2026-11', { orders: 5, gross: 5000, disc: 0, prods: [['X', 5, 5000]] }));
  assert.deepEqual([r.ok, r.reason], [false, 'no-orders']);
});

test('compare: a refused read returns { ok: false, error } and never throws', async () => {
  const q = async () => ({ shopifyqlQuery: { parseErrors: [{ message: 'Column Not Found' }], tableData: null } });
  const r = await AOV.compare(q, '2026-11');
  assert.equal(r.ok, false); assert.match(r.error, /Column Not Found/);
});

test('an order read cut off at the row limit gives no swing test and no draft line', () => {
  const ord = (n, v, ch) => Array.from({ length: n }, (_, i) => ({ orders: 1, gross_sales: v + (i % 2 ? 100 : -100), discounts: 0, sales_channel: ch }));
  const a = { ...W('2026-10', { orders: 20, gross: 20 * 4000, disc: 0, prods: [['X', 20, 80000]], ord: [...ord(18, 4000, 'Online Store'), ...ord(2, 4000, 'Draft Orders')] }), capped: ['ord'] };
  const b = W('2026-11', { orders: 20, gross: 20 * 3000, disc: 0, prods: [['X', 20, 60000]], ord: [...ord(18, 3000, 'Online Store'), ...ord(2, 3000, 'Draft Orders')] });
  const r = AOV.ladder(a, b);
  assert.equal(r.noise, null); assert.equal(r.drafts, null); assert.deepEqual(r.capped, ['ord']);
});

test('stockOut: per-day strip; out = every listed size empty; in stock all month only when a size was in stock every day', () => {
  /* strip from 2026-10-01: Oct 31 days then Nov 30 days. '-' not on sale, '0' empty, '1' part empty, '2' in stock */
  const day = (oct, nov) => oct.padEnd(31, '2').slice(0, 31) + nov.padEnd(30, '2').slice(0, 30);
  const v = (id, strip, extra = {}) => ({ productId: id, stockSeen: 'ok', seen: { seen: 10, of: 10 }, ...(strip ? { strip } : {}), ...extra });
  const so = AOV.stockOut([
    v('1', day('0', '0002')), v('1', day('', '1011')),          // Nov: days 1–3 both empty → 3 all; day 4 one empty → 1 some
    v('2', day('', '')),                                          // in stock every day
    v('3', null),                                                 // never empty: on sale or not, unknown → never "in stock all"
    v('4', day('', '-'.repeat(30))),                              // off the website all Nov
    v('5', day('', '0'), { seen: { seen: 1, of: 5 } }),           // its count moved on 1 of 5 pieces: not reliable
  ], ['2026-10', '2026-11'], { from: '2026-10-01', sizes: new Map([['1', 3]]) });
  assert.deepEqual(so.get('1').b, { days: 30, all: 3, some: 1, off: 0, full: false }, 'days 1–3 nothing in stock: not "in stock all"');
  assert.equal(so.get('1').a.all, 0); assert.equal(so.get('1').a.some, 1); assert.equal(so.get('1').partial, true, '3 sizes in the catalog, 2 listed');
  assert.equal(so.get('2').b.full, true); assert.equal(so.get('3').b.full, false); assert.equal(so.get('4').b.off, 30);
  assert.equal(so.get('5').trust, false); assert.equal(so.get('1').trust, true);
  assert.equal(AOV.stockOut([v('1', day('', ''))], ['2026-09', '2026-10'], { from: '2026-10-01' }).get('1').a, null, 'a month before the record: nothing');
  assert.equal(AOV.stockOut([v('1', day('', ''))], ['2026-10', '2026-11'], { from: '2026-10-01', brandSeen: 0 }).get('1').trust, false, 'a brand whose stock check sees nothing');
  assert.equal(AOV.stockOut(null, ['2026-10', '2026-11'], { from: '2026-10-01' }).size, 0);
});

test('ladder rows carry the Shopify product id; two products with one title stay two rows', () => {
  const a = W('2026-10', { orders: 10, gross: 20000, disc: 0, prods: [] }), b = W('2026-11', { orders: 10, gross: 20000, disc: 0, prods: [] });
  a.prod = [{ product_id: 'gid://shopify/Product/11', product_title: 'Rug', orders: 5, gross_sales: 10000, discounts: 0 }, { product_id: '12', product_title: 'Rug', orders: 5, gross_sales: 10000, discounts: 0 }];
  b.prod = [{ product_id: '11', product_title: 'Rug', orders: 8, gross_sales: 16000, discounts: 0 }, { product_id: '12', product_title: 'Rug', orders: 2, gross_sales: 4000, discounts: 0 }];
  const r = AOV.ladder(a, b);
  assert.deepEqual(r.rows.map((x) => x.pid).sort(), ['11', '12']); close(r.gap, 0, 'gap');
});

test('4.21.1: a junk order worth crores is left out of AOV and the ladder still adds up', () => {
  const A = require('../src/aov');
  const ord = (vals) => vals.map((v, i) => ({ order_id: String(i), orders: 1, gross_sales: v, discounts: 0, sales_channel: 'Online Store', day: '2026-01-05' }));
  const month = (key, vals) => { const G = vals.reduce((t, v) => t + v, 0); return { key, tot: [{ orders: vals.length, gross_sales: G, discounts: 0 }], prod: [{ product_title: 'Rug', product_id: '1', orders: vals.length, gross_sales: G, discounts: 0 }], ord: ord(vals), chan: [], who: [], offer: [], type: [] }; };
  const base = Array.from({ length: 40 }, (_, i) => 4000 + (i % 5) * 200);
  const r = A.ladder(month('2025-12', base), month('2026-01', [...base, 30000000]));
  assert.equal(r.junk[1].n, 1);
  assert.ok(Math.abs(r.aov[1] - r.aov[0]) < 1, `AOV ${r.aov[1]} vs ${r.aov[0]}`);
  assert.equal(r.orders[1], 40);
});

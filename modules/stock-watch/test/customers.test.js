'use strict';
/* 4.19.0 (LOGIC §42): Customers. Made-up customers only. */
const test = require('node:test'), assert = require('node:assert/strict');
const C = require('../src/customers');
const today = '2026-12-02';
const row = (id, day, title, nr, orders = 1, gross = 1000, net = gross, pid = title) => ({ customer_id: id, day, product_id: pid, product_title: title, new_or_returning_customer: nr, orders, gross_sales: gross, net_sales: net });

test('buyers: only customers whose first order in the window is flagged New; guests counted apart; one occasion a day', () => {
  const rows = [
    row('a', '2026-05-01', 'Rug', 'New'), row('a', '2026-05-01', 'Mat', 'New', 1, 200), row('a', '2026-05-20', 'Mat', 'Returning', 1, 300),
    row('b', '2026-05-03', 'Rug', 'Returning'),                         // bought before the window: not a new buyer
    row(null, '2026-05-04', 'Rug', 'New'),                               // guest
    row('c', '2026-06-01', 'Lamp', 'New'),
  ];
  const r = C.analyse(rows, { today });
  assert.equal(r.buyers, 2); assert.equal(r.coverage.noId, 1);
  assert.equal(r.timing.reduce((t, x) => t + x.n, 0), 1, 'a came back once, 19 days later');
  assert.equal(r.timing.find((x) => x.from === 15).n, 1);
});

test('value90 counts net from the first order through day 90 only; lead product = most gross, never a ₹0 line', () => {
  const rows = [row('a', '2026-03-01', 'Gift', 'New', 1, 0, 0), row('a', '2026-03-01', 'Rug', 'New', 1, 4000, 3600), row('a', '2026-04-01', 'Mat', 'Returning', 1, 500, 500), row('a', '2026-08-01', 'Mat', 'Returning', 1, 500, 500)];
  for (let i = 0; i < 40; i++) rows.push(row(`x${i}`, '2026-03-02', 'Rug', 'New', 1, 1000, 1000));
  const r = C.analyse(rows, { today });
  const rug = r.products.find((p) => p.title === 'Rug');
  assert.equal(rug.buyers, 41, 'the gift line never leads');
  assert.ok(Math.abs(r.store.value90 - (3600 + 500 + 40 * 1000) / 41) < 1e-6, 'the August order is past day 90');
});

test('Kaplan–Meier: recent buyers count only for the days they had; 90-day share uses complete buyers only', () => {
  const rows = [];
  for (let i = 0; i < 100; i++) { rows.push(row(`o${i}`, '2026-01-10', 'Rug', 'New')); if (i < 10) rows.push(row(`o${i}`, '2026-01-30', 'Rug', 'Returning')); }   // 10% back on day 20
  for (let i = 0; i < 100; i++) rows.push(row(`n${i}`, '2026-11-20', 'Rug', 'New'));   // 12 days old: none could have come back by day 20
  const r = C.analyse(rows, { today });
  assert.equal(r.complete, 100); assert.ok(Math.abs(r.store.back90 - 0.1) < 1e-9);
  const p20 = r.curve.find((x) => x.t === 20); assert.ok(Math.abs(p20.back - 0.1) < 1e-9, 'recent buyers do not pull the curve down');
  const p10 = r.curve.find((x) => x.t === 10); assert.equal(p10.back, 0);
});

test('first products: a difference is called out only when it survives many-products correction', () => {
  const rows = []; let n = 0;
  const add = (title, buyers, back) => { for (let i = 0; i < buyers; i++) { const id = `${title}${n++}`; rows.push(row(id, '2026-02-01', title, 'New')); if (i < back) rows.push(row(id, '2026-03-01', 'Other', 'Returning')); } };
  for (let k = 0; k < 20; k++) add(`P${k}`, 60, 3);   // 5% each: noise
  add('Loyal', 300, 120);                              // 40%: real
  const r = C.analyse(rows, { today });
  const called = r.products.filter((p) => p.verdict !== 'like').map((p) => [p.title, p.verdict]);
  assert.deepEqual(called, [['Loyal', 'back']]);
  const w = C.wilson(5, 100); assert.ok(w.low > 0.02 && w.high < 0.12);
  assert.ok(Math.abs(C.normCdf(1.96) - 0.975) < 1e-4);
});

test('cohorts: a month cell shows only when every buyer that month has had the days; the running month is left out', () => {
  const rows = [row('a', '2026-10-01', 'Rug', 'New'), row('b', '2026-10-31', 'Rug', 'New'), row('a', '2026-10-20', 'Rug', 'Returning'), row('c', '2026-12-01', 'Rug', 'New')];
  const r = C.analyse(rows, { today });
  assert.deepEqual(r.cohorts.map((c) => c.month), ['2026-10']);
  const oct = r.cohorts[0];
  assert.equal(oct.cells.find((c) => c.d === 30).back, 0.5, 'b (31 Oct) has had 32 days by 1 Dec');
  assert.equal(oct.cells.find((c) => c.d === 60).back, null);
});

test('monthStarts: this month and the 14 before', () => {
  const m = C.monthStarts('2026-12-02'); assert.equal(m.length, 15); assert.equal(m[0], '2025-10-01'); assert.equal(m[14], '2026-12-01');
});

test('an order within 7 days after the first order was wholly cancelled is that order placed again, not a come-back; the same product again is a real come-back', () => {
  const rows = [
    /* a: cancels the rug (Shopify keeps the New flag on the cancel) and orders it again */
    row('a', '2026-05-01', 'Rug', 'New', 1, 2000, 2000), row('a', '2026-05-02', 'Rug', 'New', 0, 0, -2000), row('a', '2026-05-03', 'Rug', 'Returning', 1, 2000, 2000),
    /* d: cancels the rug and orders a lamp instead */
    row('d', '2026-05-01', 'Rug', 'New', 1, 2000, 2000), row('d', '2026-05-02', 'Rug', 'New', 0, 0, -2000), row('d', '2026-05-04', 'Lamp', 'Returning', 1, 900, 900),
    /* b: keeps the rug and buys another rug 3 days later: came back */
    row('b', '2026-05-01', 'Rug', 'New'), row('b', '2026-05-04', 'Rug', 'Returning'),
    /* c: the same rug again after a week: came back */
    row('c', '2026-05-01', 'Rug', 'New'), row('c', '2026-05-20', 'Rug', 'Returning'),
  ];
  for (let i = 0; i < 30; i++) rows.push(row(`f${i}`, '2026-05-01', 'Rug', 'New'));
  const r = C.analyse(rows, { today });
  assert.equal(r.replaced, 2);
  assert.equal(r.store.back90, 2 / 34);
});

test('first order + repeat orders = 90-day sales; the first order’s own later return comes off the first order', () => {
  const rows = [row('a', '2026-03-01', 'Rug', 'New', 1, 5000, 5000), row('a', '2026-03-10', 'Rug', 'New', 0, 0, -1000), row('a', '2026-04-01', 'Mat', 'Returning', 1, 600, 600), row('a', '2026-04-05', 'Mat', 'Returning', 0, 0, -100)];
  for (let i = 0; i < 30; i++) rows.push(row(`f${i}`, '2026-03-01', 'Rug', 'New', 1, 1000, 1000));
  const r = C.analyse(rows, { today });
  assert.equal(r.store.value90, (4500 + 30000) / 31); assert.equal(r.store.firstOrder, (4000 + 30000) / 31);
});

test('too early: under 30 buyers followed for 90 days shows no share', () => {
  const rows = []; for (let i = 0; i < 6; i++) rows.push(row(`s${i}`, '2026-05-01', 'Rug', 'New'));
  rows.push(row('s0', '2026-05-09', 'Mat', 'Returning'));
  assert.equal(C.analyse(rows, { today }).store.back90, null);
});

test('Fisher exact test matches known values', () => {
  /* 2×2 [[3,1],[1,3]]: two-sided p = 0.4857 */
  assert.ok(Math.abs(C.fisher(3, 4, 4, 8) - 0.4857) < 1e-3);
  assert.ok(C.fisher(0, 90, 600, 10000) < 0.01);
});

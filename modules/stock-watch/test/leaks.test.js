'use strict';
/* 4.20.0 (LOGIC §43): Leaks. Made-up orders and checkouts only. */
const test = require('node:test'), assert = require('node:assert/strict');
const L = require('../src/leaks');
const today = '2026-12-03';
const o = (day, { cancelled = false, cod = true, amount = 1000, cust = null } = {}) => ({ day, cancelled, cod, amount, cust });

test('cancelled: counted at order total, split COD / prepaid, by the month the order was placed; a re-placed order is not lost', () => {
  const orders = [
    o('2026-11-05', { cancelled: true, cust: 'a' }), o('2026-11-06', { cust: 'a' }),
    o('2026-11-10', { cancelled: true, cust: 'b', amount: 2500 }),
    o('2026-11-12', { cancelled: true, cod: false, amount: 4000 }),
    o('2026-11-20'), o('2026-11-21', { cod: false }),
    o('2026-12-01', { cancelled: true, amount: 700 }), o('2026-12-03', { cancelled: true, amount: 999 }),
  ];
  const r = L.analyse({ orders, today });
  assert.deepEqual(r.months, ['2026-11', '2026-12']);
  const n = r.cancel['2026-11'];
  assert.equal(n.again.n, 1, 'a placed the order again the next day');
  assert.equal(n.cod.cancelled, 1); assert.equal(n.cod.amt, 2500); assert.equal(n.cod.orders, 4);
  assert.equal(n.prepaid.cancelled, 1); assert.equal(n.prepaid.amt, 4000);
  assert.equal(n.lost, 6500);
  assert.equal(r.cancel['2026-12'].lost, 700, 'today is not counted: the day isn’t over');
});

test('checkout: a bad day needs 20+ checkouts, 10+ points under the 60-day normal, and under 1% chance; lost = checkouts × normal − paid, × ₹ per order', () => {
  const days = [];
  for (let i = 60; i >= 2; i--) days.push({ day: L.keyPlus(today, -i), checkouts: 100, paid: 46 + (i % 5) - 2 });
  days.push({ day: L.keyPlus(today, -1), checkouts: 100, paid: 24 });
  days[30] = { ...days[30], paid: 38 };
  days[31] = { ...days[31], checkouts: 12, paid: 1 };
  const orders = days.flatMap((d) => Array.from({ length: d.paid }, () => o(d.day)));
  const r = L.analyse({ orders, days, sales: { orders: 100, net: 500000 }, today });
  assert.equal(r.checkout.native, true);
  const bad = [...r.checkout.months['2026-11'].days, ...r.checkout.months['2026-12'].days].map((b) => b.day);
  assert.deepEqual(bad, ['2026-12-02'], 'a 38% day is within luck at 46%; a 12-checkout day is too small');
  const y = r.checkout.yesterday; assert.equal(y.day, '2026-12-02');
  assert.ok(Math.abs(y.lost - (100 * y.normal - 24) * 5000) < 1e-6);
});

test('checkout: a store whose checkout Shopify can’t see (paid checkouts under 60% of orders) gets no ₹, and says so', () => {
  const days = []; for (let i = 40; i >= 1; i--) days.push({ day: L.keyPlus(today, -i), checkouts: 50, paid: 2 });
  const orders = days.flatMap((d) => Array.from({ length: 20 }, () => o(d.day)));
  const r = L.analyse({ orders, days, sales: { orders: 800, net: 4e6 }, today });
  assert.equal(r.checkout.native, false); assert.equal(r.checkout.months, undefined);
});

test('binomial lower tail', () => {
  assert.ok(Math.abs(L.binomCdf(2, 10, 0.5) - 0.0546875) < 1e-9);
  assert.ok(L.binomCdf(22, 96, 0.46) < 1e-4);
  assert.equal(L.binomCdf(10, 10, 0.3), 1);
});

test('checkout: more shoppers reaching checkout with the usual paid orders is not a bad day (the share falls, no order is lost)', () => {
  const days = [];
  for (let i = 60; i >= 2; i--) days.push({ day: L.keyPlus(today, -i), checkouts: 60, paid: 27 + (i % 3) - 1 });
  days.push({ day: L.keyPlus(today, -1), checkouts: 104, paid: 26 });
  const orders = days.flatMap((d) => Array.from({ length: d.paid }, () => o(d.day)));
  const r = L.analyse({ orders, days, sales: { orders: 100, net: 500000 }, today });
  assert.equal(r.checkout.yesterday, null);
  assert.equal(r.checkout.months['2026-12'].lost, 0);
});

test('cancelled: out of stock counted apart, fraud and staff left out; last month is whole only when the read reaches its 1st', () => {
  const orders = [o('2026-11-05', { cancelled: true, amount: 900 }), o('2026-11-06', { cancelled: true }), o('2026-11-07', { cancelled: true })];
  orders[1].reason = 'INVENTORY'; orders[2].reason = 'FRAUD';
  const r = L.analyse({ orders, today, from: '2026-11-03' });
  const n = r.cancel['2026-11'];
  assert.equal(n.lost, 900); assert.equal(n.noStock.n, 1); assert.equal(n.skipped.n, 1);
  assert.equal(r.whole, false); assert.equal(L.analyse({ orders, today, from: '2026-11-01' }).whole, true);
  assert.equal(L.analyse({ orders, today: '2026-12-01' }).curDone, true, 'on the 1st the month just ended is not "so far"');
});

'use strict';
/* 4.18.0 (LOGIC §41): the Lab engines. Made-up numbers only. */
const test = require('node:test'), assert = require('node:assert/strict');
const L = require('../src/lab');

test('minuteOf: a UTC minute lands on the store-time minute (India +5:30)', () => {
  assert.equal(L.minuteOf('2026-12-02T05:28:00Z', 'Asia/Kolkata'), 10 * 60 + 58);
  assert.equal(L.minuteOf('2026-12-01T18:30:00Z', 'Asia/Kolkata'), 0);
});

test('pace: same-minute comparison, landing from past day shapes, quiet hour alarm, checkout alarm only when tracked', () => {
  const hist = []; for (let d = 1; d <= 14; d++) for (let h = 0; h < 24; h++) hist.push({ day: `2026-11-${String(d).padStart(2, '0')}`, hour: h, orders: h >= 9 && h < 21 ? 4 : 0 });   // 48 a day, 9:00–21:00
  const today = [{ m: 9 * 60 + 5, orders: 4, net: 4000 }, { m: 10 * 60 + 30, orders: 4, net: 4000 }, { m: 12 * 60 + 10, orders: 4, net: 4000 }];   // nothing at 11
  const yday = [{ m: 9 * 60 + 1, orders: 5, net: 5000 }, { m: 13 * 60, orders: 9, net: 9000 }, { m: 20 * 60, orders: 30, net: 30000 }];
  const sessY = [{ hour: 9, sessions: 300, checkouts: 5 }, { hour: 10, sessions: 300, checkouts: 6 }, { hour: 13, sessions: 300, checkouts: 8 }];
  const sessT = [{ hour: 9, sessions: 300, checkouts: 4 }, { hour: 10, sessions: 120, checkouts: 0 }];
  const r = L.pace({ now: 13 * 60 + 30, today, yday, lastWk: [], hist, sessT, sessY });
  assert.deepEqual(r.so, { orders: 12, net: 12000 }); assert.deepEqual(r.yday, { orders: 14, net: 14000 });
  assert.ok(r.landing && Math.abs(r.landing.orders - 12 / (4.5 / 12)) < 1e-6, 'so far ÷ share of the day done (4.5 of 12 busy hours)');
  assert.equal(L.pace({ now: 12 * 60 + 30, today, yday, lastWk: [], hist }).landing, null, 'under ~30% of a usual day: too early');
  assert.ok(r.alarms.some((a) => a.kind === 'quiet' && a.h === 11), 'no orders 11–12 where 4 is usual');
  assert.equal(r.ckTracked, false, 'yesterday: 19 checkouts against 44 orders (under half): checkout count not trusted');
  assert.ok(!r.alarms.some((a) => a.kind === 'checkout'));
  assert.equal(r.conv, null);
  const sessY2 = [{ hour: 9, sessions: 300, checkouts: 10 }, { hour: 10, sessions: 300, checkouts: 12 }, { hour: 13, sessions: 300, checkouts: 14 }];
  const r2 = L.pace({ now: 13 * 60 + 30, today, yday, lastWk: [], hist, sessT, sessY: sessY2 });
  assert.equal(r2.ckTracked, true); assert.ok(r2.alarms.some((a) => a.kind === 'checkout' && a.h === 10), '120 visits, 0 checkouts at 10, yesterday 12');
});

test('pace: too early (before 2 h or under 3 orders) gives no landing', () => {
  const hist = []; for (let d = 1; d <= 14; d++) hist.push({ day: `2026-11-${String(d).padStart(2, '0')}`, hour: 10, orders: 5 });
  assert.equal(L.pace({ now: 90, today: [{ m: 10, orders: 5, net: 1 }], yday: [], lastWk: [], hist }).landing, null);
  assert.equal(L.pace({ now: 11 * 60, today: [{ m: 10 * 60, orders: 2, net: 1 }], yday: [], lastWk: [], hist }).landing, null);
});

test('monthLanding: flat weekday pattern lands on the obvious total; replays use only data before each as-of day', () => {
  const series = []; let k = '2026-06-01';
  while (k < '2026-12-02') { const wd = new Date(`${k}T00:00:00Z`).getUTCDay(); series.push({ day: k, net: wd === 0 ? 2000 : 1000 }); k = L.keyPlus(k, 1); }
  const r = L.monthLanding({ series, asOf: '2026-12-02', todaySoFar: 0 });
  /* Dec: 31 days; Sundays 6, 13, 20, 27 → 4 × 2000 + 27 × 1000 = 35,000 */
  assert.equal(Math.round(r.point), 35000); assert.equal(r.daysLeft, 30); assert.equal(r.mtd, 1000);
  assert.ok(r.range && r.range.early && r.range.low < r.point && r.range.high > r.point, 'before the 8th: a plain ±30% band');
  const n = L.monthLanding({ series: series.filter((x) => x.day < '2026-11-15'), asOf: '2026-11-15' });
  assert.ok(n.range && !n.range.early && n.range.months >= 3 && Math.abs(n.range.low - n.point) < 1 && Math.abs(n.range.high - n.point) < 1, 'a perfectly steady past: the replays never missed');
});

test('monthLanding: today counts at least what it has sold; too little history gives null', () => {
  const series = []; let k = '2026-10-01'; while (k < '2026-12-02') { series.push({ day: k, net: 1000 }); k = L.keyPlus(k, 1); }
  const r = L.monthLanding({ series, asOf: '2026-12-02', todaySoFar: 5000 });
  assert.equal(Math.round(r.point), 1000 + 5000 + 29 * 1000);
  assert.equal(L.monthLanding({ series: [{ day: '2026-11-30', net: 10 }], asOf: '2026-12-02' }), null);
});

test('discounts: brand share from true totals; offers keep their own orders; single-use codes merge; a jump needs 2× and 14+ orders', () => {
  const d = '2026-12-02', days = [], offers = [];
  for (let i = 0; i < 28; i++) { const day = L.keyPlus(d, -i), wk = i < 7; days.push({ day, orders: 10, gross: 10000, off: wk ? 2000 : 1000 }); offers.push({ day, name: 'SAVE10', orders: wk ? 4 : 1, gross: 4000, off: 400 }); }
  for (let i = 0; i < 12; i++) offers.push({ day: L.keyPlus(d, -i), name: `X${1000 + i}`, orders: 1, gross: 1000, off: 900 });
  const r = L.discounts({ days, offers, who: [{ name: 'SAVE10', who: 'New', orders: 30 }, { name: 'SAVE10', who: 'Returning', orders: 19 }], d });
  assert.ok(Math.abs(r.share.week - 0.2) < 1e-9 && Math.abs(r.share.before - 0.1) < 1e-9);
  const s = r.rows.find((x) => x.name === 'SAVE10'); assert.equal(s.orders, 7 * 4 + 21); assert.equal(s.jump, true); assert.ok(Math.abs(s.newShare - 30 / 49) < 1e-9);
  const one = r.rows.find((x) => x.single); assert.equal(one.name, '12 codes used once'); assert.equal(one.orders, 12); assert.equal(r.singleCodes, 12);
});

test('unshipped: a brand that doesn’t mark shipments is not listed; otherwise ages, ₹ and COD', () => {
  const now = Date.parse('2026-12-02T12:00:00Z');
  assert.deepEqual([L.unshipped({ list: [], nowMs: now, gate: { placed: 100, unshipped: 73 } }).tracked], [false]);
  const list = [{ name: '#1', t: now - 10 * 36e5, total: 1000, cod: false, loc: 'A' }, { name: '#2', t: now - 50 * 36e5, total: 2000, cod: true, loc: 'A' }, { name: '#3', t: now - 200 * 36e5, total: 3000, cod: false, loc: null }];
  const r = L.unshipped({ list, nowMs: now, gate: { placed: 100, unshipped: 2 } });
  assert.equal(r.tracked, true); assert.equal(r.partial, false); assert.equal(r.orders, 3); assert.deepEqual([r.late.orders, r.late.value, r.late.cod], [2, 5000, 1]);
  assert.deepEqual(r.buckets.map((b) => b.orders), [1, 0, 1, 1]); assert.equal(r.oldest[0].name, '#3');
  const old = L.unshipped({ list: [...list, { name: '#4', t: now - 20 * 864e5, total: 9000, cod: false, loc: 'A' }], nowMs: now, gate: { placed: 100, unshipped: 2 } });
  assert.deepEqual([old.orders, old.stale.orders, old.stale.value], [3, 1, 9000], '14+ days old: stuck or not marked, apart');
  const part = L.unshipped({ list, nowMs: now, gate: { placed: 100, unshipped: 18 } });
  assert.deepEqual([part.partial, part.keepDays, part.orders, part.stale.orders], [true, 7, 2, 1], 'under 95% marked: only the last 7 days count');
  assert.equal(L.isCod(['Cash on Delivery (COD)']), true); assert.equal(L.isCod(['razorpay']), false);
});

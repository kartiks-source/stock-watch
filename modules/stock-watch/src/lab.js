'use strict';
/*
 * 4.18.0 (LOGIC §41, prototypes): the Lab page's three read-only answers, from Shopify (ShopifyQL + order counts), store time.
 *
 * TODAY (pace)  orders and sales so far against yesterday and the same weekday last week, at the same minute; a rough landing
 *               for the day from the last 14 days' share-of-day curves (only after 2 h and 3 orders); hour by hour against the
 *               14-day median for that hour; alarms: an ended hour with 0 orders where the median is ≥ 3, and an ended hour with
 *               30+ sessions but no checkout where the median of checkouts is ≥ 2. Sales = gross − discounts (as the AOV page).
 * DISCOUNTS     28 days: the brand's discount share of gross per day (true totals, no overlap); per offer (Shopify's discount
 *               name): orders, share of orders, new-buyer share, this week's orders a day vs the 3 weeks before (a jump of 2×
 *               with 14+ orders this week is flagged). ₹ per offer is the discount on the orders that used it, and an order
 *               can carry several offers, so offers' ₹ overlap (said on screen). Codes used once (single-use) are one row.
 * UNSHIPPED     open, unshipped, not-test orders placed in the last 60 days, by age (<24 h, 24–48, 48–96, 96 h+), ₹ waiting
 *               (orders 14+ days old are "stuck or not marked", apart; under 95% marked → only the last 7 days count),
 *               COD share (payment gateway names), by assigned location; the 10 oldest by order number. Only order number,
 *               date, total, gateway and location are read: no customer data. Gate: if ≥ 50% of orders placed 7–30 days
 *               ago are still unshipped, the brand doesn't mark shipments in Shopify, and the page says so instead of a list.
 * Nothing here writes to Shopify.
 */
const TZ = require('./tz');
const QL_VERSION = '2025-10';
const Q = 'query Lab($q: String!) { shopifyqlQuery(query: $q) { tableData { columns { name } rows } parseErrors } }';
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const DAY = 864e5;
const keyPlus = (k, n) => new Date(Date.parse(`${k}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const median = (v) => { if (!v.length) return null; const s = [...v].sort((a, b) => a - b), h = s.length >> 1; return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2; };
const quant = (v, p) => { if (!v.length) return null; const s = [...v].sort((a, b) => a - b), i = (s.length - 1) * p, lo = Math.floor(i), hi = Math.ceil(i); return s[lo] + (s[hi] - s[lo]) * (i - lo); };

function rowsOf(td) {
  const cols = ((td && td.columns) || []).map((c) => c.name);
  return ((td && td.rows) || []).map((r) => (Array.isArray(r) ? Object.fromEntries(cols.map((c, i) => [c, r[i]])) : r));
}
async function ql(q, text) {
  const d = await q(Q, { q: text }, { version: QL_VERSION }), r = d && d.shopifyqlQuery, pe = r && r.parseErrors;
  if ((Array.isArray(pe) ? pe.length : pe) || !r || !r.tableData) throw new Error(`Shopify didn’t accept a read (${[].concat(pe || 'no table').map((x) => (x && x.message) || x).join('; ').slice(0, 160)})`);
  return rowsOf(r.tableData);
}
/** Store-time minute of the day (0–1439) for a UTC timestamp string. */
const minuteOf = (ts, zone) => { const t = Date.parse(ts); if (!Number.isFinite(t)) return null; const local = t + TZ.offsetAt(zone, t) * 60e3; return Math.floor((local % DAY + DAY) % DAY / 60e3); };
const dayOfTs = (ts, zone) => { const t = Date.parse(ts); return Number.isFinite(t) ? TZ.dayKey(t, zone) : null; };

/* ---------- TODAY ---------- */
/** minute rows → [{ m, orders, net }] in store minutes */
const minuteRows = (rows, zone) => (rows || []).map((r) => ({ m: minuteOf(r.minute, zone), orders: num(r.orders), net: num(r.gross_sales) + num(r.discounts) })).filter((x) => x.m != null);
const upTo = (list, m) => list.reduce((a, x) => (x.m <= m ? { orders: a.orders + x.orders, net: a.net + x.net } : a), { orders: 0, net: 0 });

/**
 * pure: today's pace. now = store minute of the day; today/yday/lastWk = minute rows; hist = [{ day, hour, orders }] for the
 * 14 full days before today (store hours); sessT/sessY = [{ hour, sessions, checkouts }] (store hours) today / yesterday.
 */
function pace({ now, today, yday, lastWk, hist, sessT = [], sessY = [] }) {
  const so = upTo(today, now), y = upTo(yday, now), w = upTo(lastWk, now), yFull = upTo(yday, 1439);
  const days = [...new Set(hist.map((h) => h.day))].sort();
  const byDay = new Map(days.map((d) => [d, new Array(24).fill(0)])); for (const h of hist) byDay.get(h.day)[h.hour] += h.orders;
  const hourNow = Math.floor(now / 60), frac = (now % 60) / 60;
  /* share of the day done by now: full hours before + the part of this hour, from each past day's own orders */
  const shares = days.map((d) => { const a = byDay.get(d), tot = a.reduce((s, x) => s + x, 0); if (!tot) return null; const done = a.slice(0, hourNow).reduce((s, x) => s + x, 0) + a[hourNow] * frac; return done / tot; }).filter((s) => s != null && s > 0);
  let landing = null;
  /* only once a usual day is ~30% done (tested over 91 days: at 03:00 the guess was off 41–88%, by 14:00 13–25%) */
  if (so.orders >= 3 && shares.length >= 7 && median(shares) >= 0.3) {
    const est = shares.map((s) => so.orders / s);
    landing = { orders: so.orders / median(shares), low: quant(est, 0.2), high: quant(est, 0.8), days: shares.length };
  }
  const usual = Array.from({ length: 24 }, (_, h) => median(days.map((d) => byDay.get(d)[h])));
  const hourly = Array.from({ length: 24 }, (_, h) => ({ h, today: today.filter((x) => Math.floor(x.m / 60) === h).reduce((s, x) => s + x.orders, 0), yday: yday.filter((x) => Math.floor(x.m / 60) === h).reduce((s, x) => s + x.orders, 0), usual: usual[h] }));
  const alarms = [];
  const sessAt = (list, h) => list.find((s) => s.hour === h) || null;
  /* Shopify's own checkout count is trusted only when it saw at least half of yesterday's orders (Shiprocket/Fastrr-style
     checkouts don't count there): otherwise no checkout alarm and no conversion */
  const ydayCk = sessY.reduce((a, x) => a + x.checkouts, 0), ckTracked = yFull.orders >= 5 && ydayCk >= 0.5 * yFull.orders;
  for (let h = 0; h < hourNow; h++) {
    if (hourly[h].today === 0 && usual[h] != null && usual[h] >= 3) alarms.push({ kind: 'quiet', h, usual: usual[h] });
    const s = sessAt(sessT, h), sy = sessAt(sessY, h);
    if (ckTracked && s && s.sessions >= 50 && s.checkouts === 0 && sy && sy.checkouts >= 3) alarms.push({ kind: 'checkout', h, sessions: s.sessions, ydayCheckouts: sy.checkouts });
  }
  const conv = (list, upH) => { const xs = list.filter((s) => s.hour < upH); const ses = xs.reduce((a, s) => a + s.sessions, 0), ck = xs.reduce((a, s) => a + s.checkouts, 0); return ses ? { sessions: ses, checkouts: ck, rate: ck / ses } : null; };
  return { now, so, yday: y, lastWk: w, ydayFull: yFull, landing, hourly, alarms, ckTracked, conv: ckTracked ? { today: conv(sessT, hourNow), yday: conv(sessY, hourNow) } : null, sessions: { upTo: hourNow, today: sessT.filter((x) => x.hour < hourNow).reduce((a2, x) => a2 + x.sessions, 0), yday: sessY.filter((x) => x.hour < hourNow).reduce((a2, x) => a2 + x.sessions, 0) } };   // finished hours only
}

async function today(q, { zone, nowMs = Date.now() }) {
  const d = TZ.dayKey(nowMs, zone), y = keyPlus(d, -1), w = keyPlus(d, -7), from14 = keyPlus(d, -14);
  const mins = (k) => ql(q, `FROM sales SHOW orders, gross_sales, discounts GROUP BY minute SINCE ${k} UNTIL ${k} ORDER BY minute ASC LIMIT 2000`);
  const sess = (k) => ql(q, `FROM sessions SHOW sessions, sessions_that_completed_checkout GROUP BY hour SINCE ${k} UNTIL ${k} ORDER BY hour ASC LIMIT 48`);
  const [t, yy, ww, hh, st, sy] = [await mins(d), await mins(y), await mins(w), await ql(q, `FROM sales SHOW orders GROUP BY hour SINCE ${from14} UNTIL ${y} ORDER BY hour ASC LIMIT 1000`), await sess(d), await sess(y)];
  const hist = hh.map((r) => { const m = minuteOf(r.hour, zone); return { day: dayOfTs(r.hour, zone), hour: m == null ? null : Math.floor(m / 60), orders: num(r.orders) }; }).filter((x) => x.day && x.hour != null && x.day < d);
  const sh = (rows) => rows.map((r) => { const m = minuteOf(r.hour, zone); return { hour: m == null ? null : Math.floor(m / 60), sessions: num(r.sessions), checkouts: num(r.sessions_that_completed_checkout) }; }).filter((x) => x.hour != null);
  const now = Math.floor(((nowMs + TZ.offsetAt(zone, nowMs) * 60e3) % DAY) / 60e3);
  return { ok: true, day: d, ...pace({ now, today: minuteRows(t, zone), yday: minuteRows(yy, zone), lastWk: minuteRows(ww, zone), hist, sessT: sh(st), sessY: sh(sy) }) };
}

/* ---------- DISCOUNTS ---------- */
const SINGLE = '__single__';
/**
 * pure: days = [{ day, orders, gross, off }] brand totals; offers = [{ day, name, orders, gross, off }]; who = [{ name, who, orders }];
 * d = today's key. Returns the discount share by day, this week vs the 3 weeks before, and per offer.
 */
function discounts({ days, offers, who, d }) {
  const wk0 = keyPlus(d, -6);   // this week = the last 7 days including today
  const sum = (xs, f) => xs.reduce((a, x) => a + f(x), 0);
  const share = (xs) => { const g = sum(xs, (x) => x.gross); return g ? sum(xs, (x) => x.off) / g : null; };
  /* free gifts (an offer at ≥ 99% off on its lines that day) sit in both gross and discount at full price: kept apart */
  const giftBy = new Map(); for (const o of offers) if (o.name != null && o.gross > 0 && o.off >= 0.99 * o.gross) giftBy.set(o.day, (giftBy.get(o.day) || 0) + o.off);
  const priced = days.map((x) => { const g = Math.min(giftBy.get(x.day) || 0, x.off, x.gross); return { ...x, gift: g, gross: x.gross - g, off: x.off - g }; });
  const recent = priced.filter((x) => x.day >= wk0), before = priced.filter((x) => x.day < wk0);
  const daily = priced.map((x) => ({ day: x.day, share: x.gross ? x.off / x.gross : null, gift: x.gift, orders: x.orders }));
  const totalOrders = sum(days, (x) => x.orders);
  /* single-use codes: a name used by one order in the 28 days, and at least 10 such names → one row */
  const uses = new Map(); for (const o of offers) if (o.name != null) uses.set(o.name, (uses.get(o.name) || 0) + o.orders);
  const singles = [...uses].filter(([, n]) => n === 1).map(([k]) => k), merge = singles.length >= 3 ? new Set(singles) : new Set();
  const key = (n) => (merge.has(n) ? SINGLE : n);
  const per = new Map();
  for (const o of offers) {
    if (o.name == null) continue;
    const k = key(o.name), p = per.get(k) || { name: k === SINGLE ? `${merge.size} codes used once` : k, single: k === SINGLE, orders: 0, gross: 0, off: 0, wk: 0, before: 0, days: new Set() };
    p.orders += o.orders; p.gross += o.gross; p.off += o.off; p.days.add(o.day);
    if (o.day >= wk0) p.wk += o.orders; else p.before += o.orders;
    per.set(k, p);
  }
  const newBy = new Map(); for (const r of who || []) { if (r.name == null) continue; const k = key(r.name), x = newBy.get(k) || { n: 0, all: 0 }; x.all += r.orders; if (/^new/i.test(String(r.who || ''))) x.n += r.orders; newBy.set(k, x); }
  const rows = [...per.values()].map((p) => {
    const wkDay = p.wk / 7, befDay = p.before / 21, nb = newBy.get(p.single ? SINGLE : p.name);
    return { name: p.name, single: p.single, gift: p.gross > 0 && p.off >= 0.99 * p.gross, orders: p.orders, shareOrders: totalOrders ? p.orders / totalOrders : null, off: p.off, pctOff: p.gross ? p.off / p.gross : null,
      newShare: nb && nb.all ? nb.n / nb.all : null, wkPerDay: wkDay, beforePerDay: befDay, jump: p.wk >= 14 && (befDay === 0 || wkDay >= 2 * befDay) };
  }).sort((a, b) => b.orders - a.orders);
  return { share: { week: share(recent), before: share(before) }, off: { week: sum(recent, (x) => x.off), beforePerWeek: sum(before, (x) => x.off) / 3 },
    gifts: { week: sum(recent, (x) => x.gift), beforePerWeek: sum(before, (x) => x.gift) / 3 }, daily, rows, totalOrders, singleCodes: merge.size };
}

async function discountWatch(q, { zone, nowMs = Date.now() }) {
  const d = TZ.dayKey(nowMs, zone), f = keyPlus(d, -27);
  const W = `SINCE ${f} UNTIL ${d}`;
  const [t, o, w] = [await ql(q, `FROM sales SHOW orders, gross_sales, discounts GROUP BY day ${W} ORDER BY day ASC LIMIT 100`),
    await ql(q, `FROM sales SHOW orders, gross_sales, discounts GROUP BY day, discount_name ${W} ORDER BY day ASC LIMIT 5000`),
    await ql(q, `FROM sales SHOW orders GROUP BY discount_name, new_or_returning_customer ${W} LIMIT 5000`)];
  const days = t.map((r) => ({ day: String(r.day).slice(0, 10), orders: num(r.orders), gross: num(r.gross_sales), off: -num(r.discounts) }));
  const offers = o.map((r) => ({ day: String(r.day).slice(0, 10), name: r.discount_name == null ? null : String(r.discount_name), orders: num(r.orders), gross: num(r.gross_sales), off: -num(r.discounts) }));
  const who = w.map((r) => ({ name: r.discount_name == null ? null : String(r.discount_name), who: r.new_or_returning_customer, orders: num(r.orders) }));
  return { ok: true, from: f, to: d, ...discounts({ days, offers, who, d }) };
}

/* ---------- MONTH LANDING ---------- */
/**
 * pure: where the month lands. series = [{ day, net }] full days (gaps = 0 sales days are filled), asOf = today's key
 * (today itself not in series), todaySoFar = today's sales so far.
 * Each day left (today included) = median of the same weekday in the 4 weeks before asOf × level, level = mean of the last 7
 * days ÷ mean of the last 28, held to 0.7–1.3. Today counts at least what it has already sold.
 * Range: the same rule replayed from every past as-of day whose month has ended (up to 120 days back): actual ÷ forecast of
 * the rest of that month, from as-of days with about as many days left (±5), 20th–80th percentile, applied to the rest of
 * this month. Fewer than 10 such replays → no range.
 */
function monthLanding({ series, asOf, todaySoFar = 0 }) {
  const map = new Map(series.map((x) => [x.day, x.net]));
  const days = [...map.keys()].sort(); if (!days.length) return null;
  const first = days[0];
  for (let k = first; k < asOf; k = keyPlus(k, 1)) if (!map.has(k)) map.set(k, 0);
  const val = (k) => map.get(k) || 0;
  const monthEnd = (k) => { const [y, m] = k.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };
  const rule = (a) => {   // forecast for each day from a to its month end, seen from a (a's own day unknown)
    const back = (n) => keyPlus(a, -n);
    if (back(28) < first) return null;
    const mean = (n) => { let s = 0; for (let i = 1; i <= n; i++) s += val(back(i)); return s / n; };
    const m28 = mean(28); if (!m28) return null;
    const L = Math.min(1.3, Math.max(0.7, mean(7) / m28));
    const out = [];
    for (let k = a; k <= monthEnd(a); k = keyPlus(k, 1)) {   // the same weekday, the 4 latest dates before a
      const off = Math.floor(Math.round((Date.parse(k) - Date.parse(a)) / DAY) / 7) + 1, wd = [];
      for (let w = 0; w < 4; w++) wd.push(val(keyPlus(k, -7 * (off + w))));
      out.push(median(wd) * L);
    }
    return out;
  };
  const f = rule(asOf); if (!f) return null;
  const mStart = `${asOf.slice(0, 7)}-01`;
  let mtd = 0; for (let k = mStart; k < asOf; k = keyPlus(k, 1)) mtd += val(k);
  const rest = f.reduce((s, x, i) => s + (i === 0 ? Math.max(x, todaySoFar) : x), 0);
  const ratios = [];
  for (let a = keyPlus(asOf, -120); a < asOf; a = keyPlus(a, 1)) {
    if (a < first || monthEnd(a) >= asOf) continue;
    const g = rule(a); if (!g || Math.abs(g.length - f.length) > 5) continue;   // only replays with about as many days left
    const fc = g.reduce((s, x) => s + x, 0); let act = 0; for (let k = a; k <= monthEnd(a); k = keyPlus(k, 1)) act += val(k);
    if (fc > 0) ratios.push(act / fc);
  }
  /* the point is corrected by how the rule did before (median actual ÷ forecast); before the 8th the past months say too little,
     so the range is a plain ±30% (back-test Sep–Nov: replay ranges on the 2nd caught the month 2 times in 9) */
  const mid = ratios.length >= 10 ? median(ratios) : 1, point = mtd + Math.max(todaySoFar, rest * mid);
  const dayOfMonth = +asOf.slice(8, 10), months = new Set();
  for (let a = keyPlus(asOf, -120); a < asOf; a = keyPlus(a, 1)) if (a >= first && monthEnd(a) < asOf) months.add(a.slice(0, 7));
  let range = null;
  if (dayOfMonth < 8) range = { low: mtd + rest * mid * 0.7, high: mtd + rest * mid * 1.3, early: true };
  else if (ratios.length >= 10) range = { low: mtd + Math.max(todaySoFar, rest * quant(ratios, 0.2)), high: mtd + rest * quant(ratios, 0.8), months: months.size };
  if (range) { range.low = Math.min(range.low, point); range.high = Math.max(range.high, point); }
  return { month: asOf.slice(0, 7), mtd, today: todaySoFar, rest, point, range, daysLeft: f.length };
}

async function monthWatch(q, { zone, nowMs = Date.now(), todaySoFar = 0 }) {
  const d = TZ.dayKey(nowMs, zone), from = keyPlus(d, -180), y = keyPlus(d, -1);
  const rows = await ql(q, `FROM sales SHOW gross_sales, discounts GROUP BY day SINCE ${from} UNTIL ${y} ORDER BY day ASC LIMIT 400`);
  const series = rows.map((r) => ({ day: String(r.day).slice(0, 10), net: num(r.gross_sales) + num(r.discounts) }));
  return monthLanding({ series, asOf: d, todaySoFar });
}

/* ---------- UNSHIPPED ---------- */
const ORDERS_Q = `query Unshipped($c: String, $q: String!) { orders(first: 250, after: $c, query: $q, sortKey: CREATED_AT) {
  pageInfo { hasNextPage endCursor } nodes { name createdAt test displayFulfillmentStatus totalPriceSet { shopMoney { amount } }
  paymentGatewayNames fulfillmentOrders(first: 5) { nodes { status assignedLocation { name } } } } } }`;
const COUNT_Q = 'query Count($q: String!) { ordersCount(query: $q, limit: null) { count precision } }';
const isCod = (gw) => (gw || []).some((g) => /cash on delivery|\bcod\b|cash_on_delivery/i.test(String(g)));

/** pure: list = [{ name, t, total, cod, loc }], nowMs, gate = { placed, unshipped } for orders placed 7–30 days ago. */
function unshipped({ list: all, nowMs, gate }) {
  const marked = gate && gate.placed >= 20 ? 1 - gate.unshipped / gate.placed : null;
  if (marked != null && marked < 0.5) return { ok: true, tracked: false, gate, marked };
  const ageH = (o) => (nowMs - o.t) / 36e5;
  /* orders 14+ days old are "stuck or not marked": a question for the brand, never counted as waiting. A brand marking under 95%
     of shipments (made to order, or shipping outside Shopify) gets only its last 7 days as waiting. */
  const partial = marked != null && marked < 0.95, keepH = partial ? 7 * 24 : 14 * 24;
  const stale = all.filter((o) => ageH(o) >= keepH), list = all.filter((o) => ageH(o) < keepH);
  const B = [['under 24 h', 0, 24], ['24–48 h', 24, 48], ['48–96 h', 48, 96], ['96 h+', 96, Infinity]];
  const buckets = B.map(([label, a, b]) => { const xs = list.filter((o) => ageH(o) >= a && ageH(o) < b); return { label, orders: xs.length, value: xs.reduce((s, o) => s + o.total, 0), cod: xs.filter((o) => o.cod).length }; });
  const locs = new Map(); for (const o of list) { const k = o.loc || 'No location assigned'; const x = locs.get(k) || { loc: k, orders: 0, late: 0, value: 0 }; x.orders++; x.value += o.total; if (ageH(o) >= 48) x.late++; locs.set(k, x); }
  const late = list.filter((o) => ageH(o) >= 48);
  return { ok: true, tracked: true, partial, keepDays: keepH / 24, stale: { orders: stale.length, value: stale.reduce((s, o) => s + o.total, 0) }, gate, marked, orders: list.length, value: list.reduce((s, o) => s + o.total, 0), late: { orders: late.length, value: late.reduce((s, o) => s + o.total, 0), cod: late.filter((o) => o.cod).length },
    buckets, locations: [...locs.values()].sort((a, b) => b.late - a.late || b.orders - a.orders),
    oldest: [...list].sort((a, b) => a.t - b.t).slice(0, 10).map((o) => ({ name: o.name, ageH: Math.round(ageH(o)), total: o.total, cod: o.cod, loc: o.loc || null })) };
}

async function unshippedWatch(gql, { zone, nowMs = Date.now() }) {
  const d = TZ.dayKey(nowMs, zone), k = (n) => keyPlus(d, -n);
  const cnt = async (qq) => { const r = await gql(COUNT_Q, { q: qq }); return num(r && r.ordersCount && r.ordersCount.count); };
  const base = `created_at:>=${k(30)} AND created_at:<${k(7)} AND -status:cancelled AND test:false`;
  const gate = { placed: await cnt(base), unshipped: await cnt(`${base} AND fulfillment_status:unfulfilled`) };
  if (gate.placed >= 20 && gate.unshipped / gate.placed > 0.5) return { ...unshipped({ list: [], nowMs, gate }), day: d };
  const list = []; let c = null, pages = 0;
  const query = `created_at:>=${k(60)} AND status:open AND fulfillment_status:unfulfilled AND -status:cancelled AND test:false`;
  do {
    const r = await gql(ORDERS_Q, { c, q: query }), o = r && r.orders; if (!o) break;
    for (const n of o.nodes) {
      if (n.test) continue;
      const fo = (n.fulfillmentOrders && n.fulfillmentOrders.nodes) || [], open = fo.find((f) => f.status !== 'CLOSED' && f.status !== 'CANCELLED') || fo[0];
      list.push({ name: n.name, t: Date.parse(n.createdAt), total: num(n.totalPriceSet && n.totalPriceSet.shopMoney && n.totalPriceSet.shopMoney.amount), cod: isCod(n.paymentGatewayNames), loc: open && open.assignedLocation ? open.assignedLocation.name : null });
    }
    c = o.pageInfo.hasNextPage ? o.pageInfo.endCursor : null; pages++;
  } while (c && pages < 20);
  return { ...unshipped({ list, nowMs, gate }), day: d, capped: !!c };
}

module.exports = { monthLanding, monthWatch, Q, rowsOf, minuteOf, minuteRows, upTo, pace, today, discounts, discountWatch, unshipped, unshippedWatch, isCod, keyPlus };

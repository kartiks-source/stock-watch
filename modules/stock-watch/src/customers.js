'use strict';
/*
 * 4.19.0 (LOGIC §42, ADR-0023): Customers — do new buyers come back, when, and which first products bring the buyers worth most.
 * Read-only ShopifyQL, aggregates by customer id (an id only: no name, email, phone or address is read or kept).
 *
 *   read      15 months, a month per read: orders, gross, net by customer_id × day × product × new/returning; a read that hits
 *             the row limit is split in half until it fits.
 *   buyer     a customer whose FIRST order ever is in the window (Shopify's own new/returning flag on that day; a customer first
 *             seen as "Returning" bought before the window and is left out). Guest orders with no customer id can't be followed:
 *             their share is shown.
 *   occasion  a day with an order for that customer (two orders the same day = one occasion).
 *   first product  the product with the most gross ₹ in the first order (a ₹0 line — a gift, an add-on — never leads).
 *   came back  a later occasion. Curve: Kaplan–Meier, so buyers too recent to have had the chance count only for the days they
 *             had; 90-day figures use only buyers whose first order is 90+ days old (complete).
 *   placed again  an order within 7 days after the first order was wholly cancelled or returned is that purchase placed
 *             again, not a come-back: it joins the first order.
 *   value90   net ₹ (gross − discounts − returns booked so far) over the first 90 days, per buyer. First order = its own net
 *             (Shopify keeps the New flag on its later returns) + any order placed again; repeat orders = the rest.
 *   too early under 30 buyers followed for 90 days: no share is shown.
 *   first products  ≥ 30 complete buyers each; came-back share with a 95% Wilson range. Called "brings buyers back" / "mostly
 *             one-time" only when Fisher's exact test against the store survives Benjamini–Hochberg over every product
 *             tested (false discovery rate 5%): with 70 products, ~3 would look different by luck alone.
 *   cohorts   by month of first order: share that came back within 30, 60 … 360 days, only where every buyer in the month has had
 *             that many days.
 *   analyse(rows, { today })   pure      fetch(q, { today })   reads      run(q, opts) never throws
 */
const QL_VERSION = '2025-10';
const Q = 'query Customers($q: String!) { shopifyqlQuery(query: $q) { tableData { columns { name } rows } parseErrors } }';
const CAP = 10000, DAY = 864e5, MIN_BUYERS = 30, HORIZON = 90;
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const keyPlus = (k, n) => new Date(Date.parse(`${k}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY);
const median = (v) => { if (!v.length) return null; const s = [...v].sort((x, y) => x - y), h = s.length >> 1; return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2; };
/** standard normal CDF (Abramowitz–Stegun 7.1.26, error < 1.5e-7) */
function normCdf(z) { const t = 1 / (1 + 0.3275911 * Math.abs(z) / Math.SQRT2), y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-z * z / 2); return z >= 0 ? (1 + y) / 2 : (1 - y) / 2; }
/** two-sided Fisher exact test: k of n in the product came back, K of N in the whole store (sums the tables no likelier) */
const LF = [0];
const lfact = (n) => { while (LF.length <= n) LF.push(LF[LF.length - 1] + Math.log(LF.length)); return LF[n]; };
function fisher(k, n, K, N) {
  const h = (i) => Math.exp(lfact(K) - lfact(i) - lfact(K - i) + lfact(N - K) - lfact(n - i) - lfact(N - K - n + i) - lfact(N) + lfact(n) + lfact(N - n));
  const lo = Math.max(0, n + K - N), hi = Math.min(n, K), p0 = h(k); let p = 0;
  for (let i = lo; i <= hi; i++) { const q = h(i); if (q <= p0 * (1 + 1e-7)) p += q; }
  return Math.min(1, p);
}
/** 95% Wilson range for k of n */
function wilson(k, n) { if (!n) return null; const z = 1.96, p = k / n, d = 1 + z * z / n, c = (p + z * z / (2 * n)) / d, h = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d; return { low: Math.max(0, c - h), high: Math.min(1, c + h) }; }

function rowsOf(td) {
  const cols = ((td && td.columns) || []).map((c) => c.name);
  return ((td && td.rows) || []).map((r) => (Array.isArray(r) ? Object.fromEntries(cols.map((c, i) => [c, r[i]])) : r));
}

/* ---------- pure ---------- */
/** rows: [{ customer_id, day, product_id, product_title, new_or_returning_customer, orders, gross_sales, net_sales }]; today = store day key */
function analyse(rows, { today }) {
  const yday = keyPlus(today, -1);
  let ordersAll = 0, ordersNoId = 0;
  const cust = new Map();   // id → Map(day → { orders, net, isNew, lines: [{ pid, title, gross }] })
  for (const r of rows) {
    const o = num(r.orders), day = String(r.day).slice(0, 10);
    if (!day || day > yday) continue;
    const id = r.customer_id == null ? null : String(r.customer_id);
    if (!id) { if (o > 0) ordersNoId += o; continue; }
    let days = cust.get(id); if (!days) { days = new Map(); cust.set(id, days); }
    let d = days.get(day); if (!d) { d = { orders: 0, net: 0, netNew: 0, gross: 0, isNew: false, lines: [] }; days.set(day, d); }
    /* max over product rows: an order with 2 products counts once */
    d.orders = Math.max(d.orders, o); d.net += num(r.net_sales);
    /* Shopify keeps the New flag on the first order's own returns and cancels, booked on later days: so the first order's
       own net is measured, not guessed */
    const isNew = /^new/i.test(String(r.new_or_returning_customer || ''));
    if (isNew) d.netNew += num(r.net_sales);
    if (o > 0) d.gross += num(r.gross_sales);
    if (o > 0 && isNew) d.isNew = true;
    if (o > 0) d.lines.push({ pid: r.product_id == null ? null : String(r.product_id).replace(/^gid:\/\/shopify\/Product\//, ''), title: r.product_title == null ? '' : String(r.product_title), gross: num(r.gross_sales) });
  }
  for (const days of cust.values()) for (const d of days.values()) ordersAll += d.orders;
  ordersAll += ordersNoId;

  /* buyers: first occasion in the window flagged New */
  const buyers = [];
  for (const days of cust.values()) {
    const occ = [...days.entries()].filter(([, d]) => d.orders > 0).sort(([a], [b]) => (a < b ? -1 : 1));
    if (!occ.length || !occ[0][1].isNew) continue;
    const [first, f] = occ[0];
    /* a line with no product (custom, deleted) never leads */
    const lead = f.lines.filter((l) => l.gross > 0 && (l.pid || l.title)).sort((a, b) => b.gross - a.gross || (a.title < b.title ? -1 : 1))[0] || null;
    /* 90 days = the first day and the 89 after it */
    const end90 = keyPlus(first, HORIZON - 1);
    let firstOwn = 0; for (const [day, d] of days) if (day >= first && day <= end90) firstOwn += d.netNew;
    /* an order within 7 days after the first order was wholly cancelled or returned (its own net under 2% of its gross) is
       that purchase placed again, not a buyer coming back: it joins the first order. (The same product again within a week
       is NOT treated so: on live stores most of those follow a first order that was kept, so they are real come-backs.) */
    const reversed = f.gross > 0 && firstOwn <= 0.02 * f.gross;
    const again = new Set(reversed ? occ.slice(1).filter(([day]) => daysBetween(first, day) <= 7).map(([day]) => day) : []);
    const real = occ.slice(1).filter(([day]) => !again.has(day));
    const second = real[0] ? real[0][0] : null;
    /* value90: every net ₹ in the 90 days (returns booked later come off it); the first order: its own net (New-flagged
       rows, returns included) plus any order placed again; repeat orders: the rest, so the two always add up */
    let value90 = 0, againNet = 0;
    for (const [day, d] of days) if (day >= first && day <= end90) { value90 += d.net; if (again.has(day)) againNet += d.net - d.netNew; }
    const secondLead = real[0] ? (real[0][1].lines.filter((l) => l.gross > 0).sort((a, b) => b.gross - a.gross)[0] || null) : null;
    buyers.push({ first, second, gap: second ? daysBetween(first, second) : null, follow: daysBetween(first, yday), firstNet: firstOwn + againNet, value90, lead, secondLead, again: again.size > 0 });
  }
  if (!buyers.length) return { ok: true, empty: true, coverage: { orders: ordersAll, noId: ordersNoId } };

  /* Kaplan–Meier: the share still not back after t days; a buyer counts until their second order or until yesterday */
  const T = 365, atRisk = new Array(T + 2).fill(0), events = new Array(T + 2).fill(0);
  for (const b of buyers) {
    const t = b.gap != null && b.gap <= b.follow ? b.gap : null, c = Math.min(b.follow, T + 1);
    if (t != null && t <= T) { for (let i = 1; i <= t; i++) atRisk[i]++; events[t]++; }
    else for (let i = 1; i <= c; i++) atRisk[i]++;
  }
  const curve = []; let s = 1;
  for (let t = 1; t <= T; t++) { if (atRisk[t] < 30) break; s *= 1 - events[t] / atRisk[t]; curve.push({ t, back: 1 - s, atRisk: atRisk[t] }); }
  const at = (t) => { const p = curve.find((x) => x.t === t); return p ? p.back : null; };

  /* 90-day complete buyers */
  const done = buyers.filter((b) => b.follow >= HORIZON);
  const back90 = (b) => b.gap != null && b.gap <= HORIZON;
  const storeBack = done.length >= MIN_BUYERS ? done.filter(back90).length / done.length : null;
  const gaps = buyers.filter((b) => b.gap != null && b.gap <= 180).map((b) => b.gap);
  const replaced = buyers.filter((b) => b.again).length;
  const timing = [[1, 7], [8, 14], [15, 30], [31, 45], [46, 60], [61, 90], [91, 180]].map(([a, z]) => ({ from: a, to: z, n: gaps.filter((g) => g >= a && g <= z).length }));

  /* first products */
  const byLead = new Map();
  for (const b of done) {
    if (!b.lead) continue;
    const k = b.lead.pid || b.lead.title, x = byLead.get(k) || { pid: b.lead.pid, title: b.lead.title, buyers: 0, back: 0, value: 0, first: 0, values: [], next: new Map() };
    x.buyers++; x.value += b.value90; x.first += b.firstNet; x.values.push(b.value90);
    if (back90(b)) { x.back++; if (b.secondLead) { const nk = b.secondLead.title; x.next.set(nk, (x.next.get(nk) || 0) + 1); } }
    byLead.set(k, x);
  }
  /* each product against the whole store (Fisher's exact test: with a 5% base rate most products expect under 5 buyers back,
     too few for a z-test), then Benjamini–Hochberg over all products tested, so with 70 products about 3 aren't called
     "different" by luck alone (false discovery rate 5%) */
  const doneBack = done.filter(back90).length;
  const tested = [...byLead.values()].filter((x) => x.buyers >= MIN_BUYERS).map((x) => {
    const n2 = done.length - x.buyers, k2 = doneBack - x.back, p1 = x.back / x.buyers, p2 = n2 ? k2 / n2 : p1;
    return { x, z: p1 - p2, p: fisher(x.back, x.buyers, doneBack, done.length) };
  });
  const order = tested.map((t, i) => [t.p, i]).sort((a, b) => a[0] - b[0]), m = tested.length; let cut = -1;
  order.forEach(([pv], rank) => { if (pv <= (rank + 1) / m * 0.05) cut = rank; });
  const sig = new Set(order.slice(0, cut + 1).map(([, i]) => i));
  const products = tested.map((t, i) => {
    const x = t.x, rate = x.back / x.buyers, ci = wilson(x.back, x.buyers);
    const verdict = !sig.has(i) ? 'like' : t.z > 0 ? 'back' : 'once';
    const next = [...x.next.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([title, n]) => ({ title, n }));
    return { pid: x.pid, title: x.title, buyers: x.buyers, back: x.back, rate, ci, verdict, value90: x.value / x.buyers, valueMedian: median(x.values), firstOrder: x.first / x.buyers, next };
  }).sort((a, b) => b.value90 - a.value90);
  const small = [...byLead.values()].filter((x) => x.buyers < MIN_BUYERS).reduce((t, x) => t + x.buyers, 0), noLead = done.filter((b) => !b.lead).length;

  /* cohorts by month of first order */
  const months = new Map();
  for (const b of buyers) { const m = b.first.slice(0, 7), x = months.get(m) || []; x.push(b); months.set(m, x); }
  const cohorts = [...months.entries()].filter(([m]) => m < today.slice(0, 7)).sort(([a], [b]) => (a < b ? -1 : 1)).map(([m, bs]) => {   // the month still running is left out
    const lastFirst = bs.reduce((mx, b) => (b.first > mx ? b.first : mx), bs[0].first), minFollow = daysBetween(lastFirst, yday);
    const cells = [30, 60, 90, 120, 180, 270, 360].map((d) => ({ d, back: minFollow >= d ? bs.filter((b) => b.gap != null && b.gap <= d).length / bs.length : null }));
    return { month: m, buyers: bs.length, value90: minFollow >= HORIZON ? bs.reduce((t, b) => t + b.value90, 0) / bs.length : null, cells };
  });

  return { ok: true, today, from: rows.length ? rows.reduce((mn, r) => { const d = String(r.day).slice(0, 10); return d < mn ? d : mn; }, today) : today,
    coverage: { orders: ordersAll, noId: ordersNoId, idShare: ordersAll ? 1 - ordersNoId / ordersAll : null },
    buyers: buyers.length, complete: done.length,
    store: { back90: storeBack, ci: done.length >= MIN_BUYERS ? wilson(done.filter(back90).length, done.length) : null, value90: done.length >= MIN_BUYERS ? done.reduce((t, b) => t + b.value90, 0) / done.length : null, firstOrder: done.length >= MIN_BUYERS ? done.reduce((t, b) => t + b.firstNet, 0) / done.length : null, medianGap: median(gaps), back30: at(30), back60: at(60), back90km: at(90), back180: at(180), back365: at(365) },
    curve: curve.filter((p, i) => p.t <= 30 || p.t % 3 === 0 || i === curve.length - 1), timing, replaced, products, smallBuyers: small, noLead, cohorts };
}

/* ---------- reads ---------- */
async function ql(q, text) {
  const d = await q(Q, { q: text }, { version: QL_VERSION }), r = d && d.shopifyqlQuery, pe = r && r.parseErrors;
  if ((Array.isArray(pe) ? pe.length : pe) || !r || !r.tableData) throw new Error(`Shopify didn’t accept a read (${[].concat(pe || 'no table').map((x) => (x && x.message) || x).join('; ').slice(0, 160)})`);
  return rowsOf(r.tableData);
}
const QL = (a, b) => `FROM sales SHOW orders, gross_sales, net_sales GROUP BY customer_id, day, product_id, product_title, new_or_returning_customer SINCE ${a} UNTIL ${b} LIMIT ${CAP}`;
async function span(q, a, b, out, depth = 0) {
  const rows = await ql(q, QL(a, b));
  if (rows.length < CAP || a === b || depth > 8) { out.push(...rows); return rows.length >= CAP; }
  const mid = keyPlus(a, Math.floor(daysBetween(a, b) / 2));
  const c1 = await span(q, a, mid, out, depth + 1), c2 = await span(q, keyPlus(mid, 1), b, out, depth + 1);
  return c1 || c2;
}
/** 15 months ending yesterday (this month and the 14 before), a calendar month per read (split when a read is full). */
const monthStarts = (today) => { const out = []; let y = +today.slice(0, 4), m = +today.slice(5, 7); for (let i = 0; i < 15; i++) { out.unshift(`${y}-${String(m).padStart(2, '0')}-01`); m--; if (!m) { m = 12; y--; } } return out; };
const monthEnd = (k) => new Date(Date.UTC(+k.slice(0, 4), +k.slice(5, 7), 0)).toISOString().slice(0, 10);
async function fetch(q, { today }) {
  const yday = keyPlus(today, -1), out = []; let capped = false;
  for (const m of monthStarts(today)) { if (m > yday) continue; const b = monthEnd(m) > yday ? yday : monthEnd(m); if (await span(q, m, b, out)) capped = true; }
  return { rows: out, capped };
}
async function run(q, { today }) {
  try { const { rows, capped } = await fetch(q, { today }); return { ...analyse(rows, { today }), capped, readAt: Date.now() }; }
  catch (e) { return { ok: false, error: String(e.message || e).slice(0, 300) }; }
}

/* customers.json: the last answer per store (a side file), read again once a store day */
let side = null;
const file = () => side || (side = require('./sidefile').sideFile('customers.json'));
const VERSION = 3;

module.exports = { fisher, normCdf, VERSION, file, analyse, fetch, run, wilson, keyPlus, monthStarts, MIN_BUYERS, HORIZON, Q, rowsOf };

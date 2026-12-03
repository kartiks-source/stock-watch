'use strict';
/*
 * 4.20.0 (LOGIC §43, ADR-0024): Leaks — where a brand loses ₹ it could have kept, this month and last, ranked, each with its fix.
 * Read-only. Only leaks that held up on live data (logic critic + bullshit check, 3 Dec 2026):
 *
 *   cancelled  orders cancelled, at their value before GST and shipping, minus those the same customer placed again within
 *              3 days (a changed order, not a lost one), split COD / prepaid; out-of-stock cancels counted apart (the stock-out
 *              row holds that money), fraud and staff cancels left out. Shopify's "returns" on these stores are almost all cancellations, so returns are not used.
 *              Orders API: the last 60 days (read_orders), so this month and last month.
 *   checkout   days the store's own checkout stopped turning checkouts into paid orders. Normal = the median daily share paid
 *              over the 60 days before; a bad day has 20+ checkouts, a share 10+ points under normal, a binomial chance under
 *              1% at the normal share, AND paid orders ≤ 80% of the usual count (median of the 14 days before): more shoppers
 *              at checkout alone is not a loss. Lost = min(checkouts × normal, usual paid) − paid, × net ₹ per order. Only when Shopify sees the
 *              checkout: completed checkouts ≥ 60% of orders (a Fastrr / Shiprocket / GoKwik checkout hides it: said so).
 *   stock-outs best sellers' missed sales for the month, from the brand report (never added twice: the page shows it as its
 *              own line, from the same number the brand report shows).
 *
 * Never: "abandoned checkouts × AOV" (most abandoning is normal), returns % by state or product (cancellations on tiny
 * counts), discounts as a leak (sales per visit is the test, and margin isn't in Shopify), social vs search (no ad spend).
 *   analyse({ orders, days, sales, today })  pure      run(gql, { today, zone })  reads, never throws
 */
const QL_VERSION = '2025-10';
const Q = 'query Leaks($q: String!) { shopifyqlQuery(query: $q) { tableData { columns { name } rows } parseErrors } }';
const OQ = 'query LeakOrders($c: String, $q: String) { orders(first: 250, after: $c, query: $q) { pageInfo { hasNextPage endCursor } nodes { id name createdAt cancelledAt cancelReason shippingAddress { province } paymentGatewayNames customer { id } totalPriceSet { shopMoney { amount } } totalTaxSet { shopMoney { amount } } totalShippingPriceSet { shopMoney { amount } } } } }';
const DAY = 864e5, REPLACE_DAYS = 3, MIN_CHECKOUTS = 20, DROP = 0.10, P_BAD = 0.01, NATIVE = 0.6, ORDERS_CAP = 0.8;
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const keyPlus = (k, n) => new Date(Date.parse(`${k}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const median = (v) => { if (!v.length) return null; const s = [...v].sort((x, y) => x - y), h = s.length >> 1; return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2; };
const monthOf = (k) => k.slice(0, 7);
const prevMonth = (m) => new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7) - 2, 1)).toISOString().slice(0, 7);

/** P(X ≤ k) for X ~ Binomial(n, p), summed in log space (n is a day's checkouts: hundreds at most) */
function binomCdf(k, n, p) {
  if (k >= n) return 1; if (k < 0) return 0;
  if (p <= 0) return 1; if (p >= 1) return 0;
  let lf = 0; const LF = [0]; for (let i = 1; i <= n; i++) { lf += Math.log(i); LF.push(lf); }
  let s = 0; for (let i = 0; i <= k; i++) s += Math.exp(LF[n] - LF[i] - LF[n - i] + i * Math.log(p) + (n - i) * Math.log(1 - p));
  return Math.min(1, s);
}

/* ---------- pure ---------- */
/**
 * orders: [{ day, cancelled, cod, amount, cust }]   (day in store time; cust an id or null, used only to match re-placed orders)
 * days:   [{ day, checkouts, paid }]                 (Shopify sessions that reached / completed checkout, store days)
 * sales:  { orders, net }                            (the same 60 days: net ₹ per order)
 */
function analyse({ orders = [], days = [], sales = null, today, from = null }) {
  const yday = keyPlus(today, -1), cur = monthOf(yday), prev = prevMonth(cur);
  const months = [prev, cur];

  /* cancelled: a cancelled order is "placed again" when the same customer has a kept order within 3 days either side */
  const kept = new Map();
  for (const o of orders) if (!o.cancelled && o.cust) { const a = kept.get(o.cust) || []; a.push(Date.parse(`${o.day}T00:00:00Z`)); kept.set(o.cust, a); }
  /* out of stock (INVENTORY) is counted apart: the stock-out row already holds that money; FRAUD and STAFF are not lost sales */
  const cancel = Object.fromEntries(months.map((m) => [m, { orders: 0, cod: { orders: 0, cancelled: 0, amt: 0 }, prepaid: { orders: 0, cancelled: 0, amt: 0 }, again: { n: 0, amt: 0 }, noStock: { n: 0, amt: 0 }, skipped: { n: 0, amt: 0 }, kept: { n: 0, amt: 0 }, lost: 0 }]));
  for (const o of orders) {
    const m = monthOf(o.day), c = cancel[m]; if (!c || o.day > yday) continue;
    const side = o.cod ? c.cod : c.prepaid; c.orders++; side.orders++;
    if (!o.cancelled) { c.kept.n++; c.kept.amt += o.amount; continue; }
    const t = Date.parse(`${o.day}T00:00:00Z`), again = o.cust && (kept.get(o.cust) || []).some((x) => Math.abs(x - t) <= REPLACE_DAYS * DAY);
    /* every cancelled order is listed (order number, ₹, how paid, Shopify's reason, state) so each ₹ can be checked */
    const item = { day: o.day, id: o.id || null, name: o.name || null, amt: o.amount, cod: !!o.cod, reason: o.reason || null, state: o.state || null };
    c.list = c.list || [];
    if (again) { c.again.n++; c.again.amt += o.amount; c.list.push({ ...item, status: 'again' }); continue; }
    if (o.reason === 'INVENTORY') { c.noStock.n++; c.noStock.amt += o.amount; c.list.push({ ...item, status: 'noStock' }); continue; }
    if (o.reason === 'FRAUD' || o.reason === 'STAFF') { c.skipped.n++; c.skipped.amt += o.amount; c.list.push({ ...item, status: 'skipped' }); continue; }
    side.cancelled++; side.amt += o.amount; c.lost += o.amount; c.list.push({ ...item, status: 'lost' });
  }

  /* checkout: only when Shopify sees it */
  const per = sales && sales.orders ? sales.net / sales.orders : null;
  const seenPaid = days.filter((d) => d.day >= keyPlus(yday, -29) && d.day <= yday).reduce((t, d) => t + d.paid, 0);
  const ordersLast30 = orders.filter((o) => o.day >= keyPlus(yday, -29) && o.day <= yday).length;
  const native = ordersLast30 > 0 && seenPaid / ordersLast30 >= NATIVE;
  let checkout = { native, seen: ordersLast30 ? seenPaid / ordersLast30 : null };
  if (native && per) {
    const sorted = days.filter((d) => d.day <= yday).sort((a, b) => (a.day < b.day ? -1 : 1));
    /* a bad day also needs fewer paid orders than usual (≤ 80% of the median of the 14 days before, bad days left out):
       more shoppers reaching checkout (retries, a campaign, bots) lowers the share without losing an order */
    const bad = [], badSet = new Set(), daily = [];
    for (const d of sorted) {
      const ref = sorted.filter((x) => x.day < d.day && x.day >= keyPlus(d.day, -60) && x.checkouts >= MIN_CHECKOUTS).map((x) => x.paid / x.checkouts);
      const recent = sorted.filter((x) => x.day < d.day && x.day >= keyPlus(d.day, -14) && !badSet.has(x.day)).map((x) => x.paid);
      /* every day of the two months, with what it was measured against, so the page can show each one */
      if (months.includes(monthOf(d.day))) daily.push({ day: d.day, checkouts: d.checkouts, paid: d.paid, rate: d.checkouts ? d.paid / d.checkouts : null, normal: ref.length >= 14 ? median(ref) : null, base: recent.length >= 7 ? median(recent) : null, bad: false, lost: 0 });
      if (d.checkouts < MIN_CHECKOUTS) continue;
      if (ref.length < 14 || recent.length < 7) continue;
      const normal = median(ref), base = median(recent), rate = d.paid / d.checkouts;
      if (rate <= normal - DROP && binomCdf(d.paid, d.checkouts, normal) < P_BAD && d.paid <= ORDERS_CAP * base) {
        const lostOrders = Math.min(d.checkouts * normal - d.paid, base - d.paid);
        badSet.add(d.day);
        bad.push({ day: d.day, checkouts: d.checkouts, paid: d.paid, rate, normal, base, lostOrders, lost: lostOrders * per });
        const dd = daily.find((x) => x.day === d.day); if (dd) { dd.bad = true; dd.lost = lostOrders * per; dd.lostOrders = lostOrders; }
      }
    }
    const byMonth = Object.fromEntries(months.map((m) => [m, { days: bad.filter((b) => monthOf(b.day) === m), lost: bad.filter((b) => monthOf(b.day) === m).reduce((t, b) => t + b.lost, 0) }]));
    const last = sorted.filter((d) => d.checkouts >= MIN_CHECKOUTS).slice(-61, -1).map((x) => x.paid / x.checkouts);
    checkout = { ...checkout, per, normal: median(last), months: byMonth, daily, yesterday: bad.find((b) => b.day === yday) || null };
  }
  /* last month is whole only when the orders read reaches its 1st; yesterday the last day of its month = no "so far" */
  const whole = !from || from <= `${prev}-01`, curDone = monthOf(keyPlus(yday, 1)) !== cur;
  for (const m of months) cancel[m].list = (cancel[m].list || []).sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : b.amt - a.amt));
  return { ok: true, today, months, from, whole, curDone, cancel, checkout };
}

/* ---------- reads ---------- */
function rowsOf(td) {
  const cols = ((td && td.columns) || []).map((c) => c.name);
  return ((td && td.rows) || []).map((r) => (Array.isArray(r) ? Object.fromEntries(cols.map((c, i) => [c, r[i]])) : r));
}
async function ql(gql, text) {
  const d = await gql(Q, { q: text }, { version: QL_VERSION }), r = d && d.shopifyqlQuery, pe = r && r.parseErrors;
  if ((Array.isArray(pe) ? pe.length : pe) || !r || !r.tableData) throw new Error(`Shopify didn’t accept a read (${[].concat(pe || 'no table').map((x) => (x && x.message) || x).join('; ').slice(0, 160)})`);
  return rowsOf(r.tableData);
}
async function fetch(gql, { today, dayOf }) {
  const yday = keyPlus(today, -1), from = keyPlus(yday, -119), prevStart = `${prevMonth(monthOf(yday))}-01`, lim = keyPlus(today, -59), from60 = prevStart > lim ? prevStart : lim;
  const days = (await ql(gql, `FROM sessions SHOW sessions_that_reached_checkout, sessions_that_completed_checkout GROUP BY day SINCE ${from} UNTIL ${yday} ORDER BY day ASC LIMIT 400`))
    .map((r) => ({ day: String(r.day).slice(0, 10), checkouts: num(r.sessions_that_reached_checkout), paid: num(r.sessions_that_completed_checkout) }));
  const tot = (await ql(gql, `FROM sales SHOW orders, net_sales SINCE ${from60} UNTIL ${yday}`))[0] || {};
  const orders = []; let c = null, pages = 0;
  do {
    const d = await gql(OQ, { c, q: `created_at:>=${keyPlus(from60, -1)}` }), o = d && d.orders; if (!o) break; pages++;
    for (const x of o.nodes) {
      const day = dayOf(Date.parse(x.createdAt));
      if (day < from60) continue;
      /* ₹ before GST and shipping, like every other figure in the tool */
      const m = (v) => num(v && v.shopMoney && v.shopMoney.amount);
      orders.push({ id: x.cancelledAt && x.id ? String(x.id).replace(/^gid:\/\/shopify\/Order\//, '') : null, name: x.cancelledAt ? x.name || null : null, state: x.cancelledAt && x.shippingAddress ? x.shippingAddress.province || null : null, day, cancelled: !!x.cancelledAt, reason: x.cancelReason || null, cod: /cod|cash/i.test((x.paymentGatewayNames || []).join(' ')), amount: Math.max(0, m(x.totalPriceSet) - m(x.totalTaxSet) - m(x.totalShippingPriceSet)), cust: x.customer && x.customer.id ? String(x.customer.id) : null });
    }
    c = o.pageInfo && o.pageInfo.hasNextPage ? o.pageInfo.endCursor : null;
  } while (c && pages < 80);
  /* the shop's admin handle, for "open in Shopify" links */
  let shop = null; try { const sd = await gql('query { shop { myshopifyDomain } }', {}); shop = sd && sd.shop && sd.shop.myshopifyDomain ? String(sd.shop.myshopifyDomain).replace(/\.myshopify\.com$/, '') : null; } catch { /* links just don't show */ }
  return { orders, days, shop, from: from60, sales: { orders: num(tot.orders), net: num(tot.net_sales) }, short: !!c };
}
async function run(gql, { today, dayOf }) {
  try {
    const f = await fetch(gql, { today, dayOf });
    const r = analyse({ ...f, today });
    return { ...r, shop: f.shop, short: f.short, readAt: Date.now() };
  } catch (e) { return { ok: false, error: String(e.message || e).slice(0, 300) }; }
}

/* leaks.json: the last answer per store (a side file), read again once a store day */
let side = null;
const file = () => side || (side = require('./sidefile').sideFile('leaks.json'));
const VERSION = 3;

module.exports = { VERSION, file, analyse, fetch, run, binomCdf, keyPlus, Q, OQ, rowsOf, MIN_CHECKOUTS, DROP };

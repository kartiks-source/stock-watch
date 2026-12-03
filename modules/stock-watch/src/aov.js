'use strict';
/*
 * 4.15.0 (LOGIC.md §40, ADR-0022): why did AOV move? One month against the month before, from Shopify's own sales report
 * (ShopifyQL, read_reports, read-only, totals only: no order download).
 *
 *   AOV = (gross sales − discounts) ÷ orders           before tax, shipping and returns. Shopify's own average_order_value is read too and
 *                                                      shown when it differs by ₹5 and 0.5% or more (it counts some staff-typed orders differently)
 *
 * The ladder (exact, no leftover by construction; the order of the terms doesn't change it: every product's change is split
 * at the average of the two months):
 *   gross ÷ orders = Σ products  reach × spend  + gifts + other
 *     reach = share of orders that had the product (orders with it ÷ all orders)
 *     spend = gross ₹ of the product per order that had it (price × pieces × size picked)
 *   Δ reach term  = Σ (reach1 − reach0) × (spend0 + spend1) / 2     "fewer orders had X"
 *   Δ spend term  = Σ (reach0 + reach1) / 2 × (spend1 − spend0)     "people paid less when they bought X"
 *     a product sold in one month only has one spend: its whole change is reach.
 *   Δ discount    = −Δ (discounts on paid products ÷ orders)   (a custom line's discount is in Custom items, a gift's in gifts)
 *   Δ gifts       = Δ ((gross − discounts) of free gifts ÷ orders): a product given away (discount ≥ GIFT of its gross in that
 *                   month) is a gift: it would inflate both "reach" and "discount" by the same ₹ and cancel, so it is its own line
 *   Δ other       = Δ ((gross − discount) not on any product row ÷ orders): custom items, late edits. Shown only when it isn't ₹0.
 * Units are never used: an add-on line (₹56 "Text Customization" × 20) would swing a units-based "basket" term by thousands.
 *
 * Is it real? noise = 2 × √(var0/n0 + var1/n1) over every order's (gross − discounts). A move inside that band is "normal swing".
 * Side views (not added to the ladder): share-vs-within split by sales channel and by new/returning customer (Shopify's own flag,
 * correct at order time), each exact: share = Δ share of orders × average AOV of the group; within = average share × Δ group AOV.
 * Offers: discount ₹ per order by discount name (an order can use more than one: they overlap and don't add up to the Discounts line).
 * Nothing here says "caused": the page says what moved. Stock-outs are not an AOV term (a sale that never happened has no AOV).
 *
 *   monthsOf(month)            pure: { a: {from,to}, b: {from,to} } for the month and the month before
 *   ladder(a, b)               pure: two windows' rows → the answer
 *   fetchWindow(q, w)          seven read-only ShopifyQL reads for one month (+ product type; orders carry their day)
 *   compare(q, month)          both months → ladder (never throws: { ok: false, error })
 */
const QL_VERSION = '2025-10';
const VERSION = 6;          // bumped when the answer's shape changes: answers saved under an older one are read again
const Q = 'query Aov($q: String!) { shopifyqlQuery(query: $q) { tableData { columns { name } rows } parseErrors } }';
const GIFT = 0.95;          // discount ≥ 95% of a product's gross in a month = given away free
const NOISE_SE = 2;         // a move beyond 2 standard errors of the difference is "real"
const TOP = 12;             // product rows sent; the rest are summed into one line
const CAP = 10000;
const DRAFT = 'Draft Orders';   // Shopify's channel for orders typed in by staff (often big one-off or custom orders)
/* 4.21.1: an order worth over 50× the month's 95th-percentile order (and over ₹5 lakh) is a test or junk order (live: ₹3–40 crore
   orders on one store), left out of AOV and the ladder so one row can't make a month read ₹1 crore */
const JUNK_X = 50, JUNK_MIN = 5e5;
const ONE_OFF = 5;          // a product from fewer orders than this in both months is a one-off, not a trend
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const pad = (n) => String(n).padStart(2, '0');

/** The month (YYYY-MM) and the month before, as whole calendar months. */
function monthsOf(month) {
  const [y, m] = month.split('-').map(Number);
  const last = (yy, mm) => new Date(Date.UTC(yy, mm, 0)).getUTCDate();
  const py = m === 1 ? y - 1 : y, pm = m === 1 ? 12 : m - 1;
  return { a: { key: `${py}-${pad(pm)}`, from: `${py}-${pad(pm)}-01`, to: `${py}-${pad(pm)}-${last(py, pm)}` }, b: { key: month, from: `${month}-01`, to: `${month}-${last(y, m)}` } };
}
/** The last whole month before today (store day key YYYY-MM-DD). */
const lastClosed = (todayKey) => { const [y, m] = todayKey.split('-').map(Number); return m === 1 ? `${y - 1}-12` : `${y}-${pad(m - 1)}`; };

const QL = {
  tot: (w) => `FROM sales SHOW orders, gross_sales, discounts, net_sales, average_order_value SINCE ${w.from} UNTIL ${w.to}`,
  prod: (w) => `FROM sales SHOW orders, gross_sales, discounts GROUP BY product_id, product_title SINCE ${w.from} UNTIL ${w.to} LIMIT ${CAP}`,
  ord: (w) => `FROM sales SHOW orders, gross_sales, discounts GROUP BY order_id, sales_channel, day SINCE ${w.from} UNTIL ${w.to} LIMIT ${CAP}`,
  chan: (w) => `FROM sales SHOW orders, gross_sales, discounts GROUP BY sales_channel SINCE ${w.from} UNTIL ${w.to} LIMIT 200`,
  who: (w) => `FROM sales SHOW orders, gross_sales, discounts GROUP BY new_or_returning_customer SINCE ${w.from} UNTIL ${w.to} LIMIT 20`,
  offer: (w) => `FROM sales SHOW orders, discounts GROUP BY discount_name SINCE ${w.from} UNTIL ${w.to} LIMIT 500`,
  type: (w) => `FROM sales SHOW orders, gross_sales, discounts GROUP BY product_type SINCE ${w.from} UNTIL ${w.to} LIMIT 500`,
  /* 4.22.0: order lines, for baskets (orders with 2+ products, paid add-ons) */
  line: (w) => `FROM sales SHOW orders, gross_sales, discounts, quantity_ordered GROUP BY order_id, product_id SINCE ${w.from} UNTIL ${w.to} LIMIT ${CAP}`,
};

function rowsOf(td) {
  const cols = ((td && td.columns) || []).map((c) => c.name);
  return ((td && td.rows) || []).map((r) => (Array.isArray(r) ? Object.fromEntries(cols.map((c, i) => [c, r[i]])) : r));
}

/** Six reads for one month. q = shopify.gql-like. Throws a plain message on a refused read. */
async function fetchWindow(q, w) {
  const out = { ...w };
  for (const k of Object.keys(QL)) {
    const d = await q(Q, { q: QL[k](w) }, { version: QL_VERSION }), r = d && d.shopifyqlQuery, pe = r && r.parseErrors;
    if ((Array.isArray(pe) ? pe.length : pe) || !r || !r.tableData) throw new Error(`Shopify didn’t accept the ${k} read (${[].concat(pe || 'no table').map((x) => (x && x.message) || x).join('; ').slice(0, 160)})`);
    out[k] = rowsOf(r.tableData);
  }
  out.capped = ['prod', 'ord', 'line'].filter((k) => (out[k] || []).length >= CAP);
  return out;
}

/* ---------- pure maths ---------- */
/**
 * 4.22.0 (LOGIC §40): baskets. Per order, its lines with a price: a line at 95%+ off is a free gift; a line under 15% of the
 * month's median order value per piece is an add-on (text, charms, gift wrap); the rest are main products. Share of orders with
 * 2+ different main products, their AOV against one-product orders, and the share with a paid add-on. Junk orders left out.
 */
function basketOf(w, ords, junkRows) {
  const rows = w.line || []; if (!rows.length || rows.length >= CAP) return null;
  const junkIds = new Set((junkRows || []).map((r) => String(r.order_id)));
  const vals = ords.map((o) => o.v).filter((v) => v > 0).sort((a, b) => a - b);
  const med = vals.length ? vals[Math.floor(vals.length / 2)] : 0, small = 0.15 * med;
  const by = new Map();
  for (const r of rows) {
    const id = r.order_id == null ? '' : String(r.order_id); if (!id || junkIds.has(id)) continue;
    const g = num(r.gross_sales), d = -num(r.discounts), q = Math.max(1, num(r.quantity_ordered)), o = by.get(id) || { v: 0, main: new Set(), addon: false, items: 0, mainItems: 0, addonItems: 0 };
    o.v += g - d;
    /* items: pieces on paid lines (free gifts left out), split into main products and add-ons */
    if (g > 0 && d < GIFT * g) { o.items += q; if (r.product_id != null && (g - d) / q < small) { o.addon = true; o.addonItems += q; } else { o.mainItems += q; if (r.product_id != null) o.main.add(String(r.product_id)); } }
    by.set(id, o);
  }
  const os = [...by.values()].filter((o) => o.v > 0); if (os.length < 20) return null;
  const multi = os.filter((o) => o.main.size >= 2), one = os.filter((o) => o.main.size === 1), avg = (a) => (a.length ? a.reduce((t, o) => t + o.v, 0) / a.length : null);
  const per = (f) => os.reduce((t, o) => t + o[f], 0) / os.length;
  return { orders: os.length, multi: multi.length / os.length, multiN: multi.length, aovMulti: avg(multi), aovOne: avg(one), addon: os.filter((o) => o.addon).length / os.length, addonLine: small, items: per('items'), mainItems: per('mainItems'), addonItems: per('addonItems') };
}

/** One month's numbers from its rows. Discounts arrive negative from Shopify; here d is positive ₹. */
function sideOf(w) {
  const t = (w.tot && w.tot[0]) || {};
  let N = num(t.orders), G = num(t.gross_sales), D = -num(t.discounts);
  /* junk orders: found among the order rows, taken off the totals and off the product row that carries them (the biggest) */
  const ov = (w.ord || []).filter((r) => num(r.orders) > 0).map((r) => num(r.gross_sales) + num(r.discounts)).sort((a, b) => a - b);
  const p95 = ov.length ? ov[Math.min(ov.length - 1, Math.floor(ov.length * 0.95))] : 0, cut = Math.max(JUNK_MIN, JUNK_X * p95);
  const junkRows = ov.length >= 20 ? (w.ord || []).filter((r) => num(r.orders) > 0 && num(r.gross_sales) + num(r.discounts) > cut) : [];
  const junk = { n: junkRows.length, g: junkRows.reduce((x, r) => x + num(r.gross_sales), 0), d: junkRows.reduce((x, r) => x - num(r.discounts), 0) };
  if (junk.n) { N -= junk.n; G -= junk.g; D -= junk.d; }
  const prods = new Map(); let pg = 0, pd = 0, giftNet = 0, giftD = 0;
  for (const r of w.prod || []) {
    const o = num(r.orders), g = num(r.gross_sales), d = -num(r.discounts), k = r.product_title == null ? '' : String(r.product_title).trim();
    if (!k || !(o > 0)) continue;   // custom lines (no product) and rows with no order (late edits) are "Custom items": their gross AND discount
    const pid = r.product_id == null ? '' : String(r.product_id).replace(/^gid:\/\/shopify\/Product\//, ''), key = pid || k;   // 4.17.0: one row per Shopify product id (titles can repeat)
    const p = prods.get(key) || { k, pid, o: 0, g: 0, d: 0 }; p.o += o; p.g += g; p.d += d; prods.set(key, p);
  }
  if (junk.n) { let left = junk.g, leftD = junk.d; for (const p of [...prods.values()].sort((a, b) => b.g - a.g)) { if (left <= 0) break; const take = Math.min(p.g, left), share = left ? take / left : 0, td = Math.min(p.d, leftD * share); p.g -= take; p.d -= td; left -= take; leftD -= td; } }
  for (const p of prods.values()) { pg += p.g; pd += p.d; if (p.g > 0 && p.d >= GIFT * p.g) { giftNet += p.g - p.d; giftD += p.d; p.gift = true; } }
  /* paidD = discounts on paid products only; custom = (gross − discount) of everything not on a product row. Exact: G − D = Σ products g
     − paidD + giftNet + custom. (Shopify's product rows carry every order-level discount spread over lines, checked on 3 stores.) */
  const ords = (w.ord || []).filter((r) => num(r.orders) > 0 && !junkRows.includes(r)).map((r) => ({ v: num(r.gross_sales) + num(r.discounts), draft: r.sales_channel === DRAFT, day: r.day == null ? '' : String(r.day).slice(0, 10) }));
  const byDay = new Map(); for (const o of ords) { if (!o.day) continue; const x = byDay.get(o.day) || { n: 0, v: 0 }; x.n++; x.v += o.v; byDay.set(o.day, x); }
  const daily = [...byDay.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([d, x]) => ({ d: +d.slice(8, 10), n: x.n, aov: x.v / x.n }));
  return { basket: basketOf(w, ords, junkRows), junk, N, G, D, net: G - D, aov: N ? (G - D) / N : 0, shopAov: t.average_order_value == null ? null : num(t.average_order_value), prods, giftNet, otherG: (G - pg) - (D - pd), paidD: pd - giftD, vals: ords.map((x) => x.v), store: ords.filter((x) => !x.draft).map((x) => x.v), drafts: ords.filter((x) => x.draft).map((x) => x.v), daily, prodOrders: [...prods.values()].reduce((t, p) => t + p.o, 0) };
}
const varOf = (v) => { if (v.length < 2) return 0; const m = v.reduce((s, x) => s + x, 0) / v.length; return v.reduce((s, x) => s + (x - m) ** 2, 0) / (v.length - 1); };
const median = (v) => { if (!v.length) return 0; const s = [...v].sort((x, y) => x - y), h = s.length >> 1; return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2; };

/** Share-vs-within split of one grouping (rows with key field kf). Exact when the groups cover every order. */
function splitBy(ra, rb, kf, A, B) {
  const m = (rows) => { const x = new Map(); for (const r of rows || []) { const o = num(r.orders); if (!(o > 0)) continue; const k = r[kf] == null ? '' : String(r[kf]); const p = x.get(k) || { o: 0, net: 0 }; p.o += o; p.net += num(r.gross_sales) + num(r.discounts); x.set(k, p); } return x; };
  const a = m(ra), b = m(rb); let share = 0, within = 0; const groups = [];
  for (const k of new Set([...a.keys(), ...b.keys()])) {
    const x = a.get(k), y = b.get(k), w0 = x ? x.o / A.N : 0, w1 = y ? y.o / B.N : 0, v0 = x ? x.net / x.o : null, v1 = y ? y.net / y.o : null;
    const vBar = v0 == null ? v1 : v1 == null ? v0 : (v0 + v1) / 2, s = (w1 - w0) * vBar, wi = x && y ? (w0 + w1) / 2 * (v1 - v0) : 0;
    share += s; within += wi; groups.push({ k, o: [x ? x.o : 0, y ? y.o : 0], aov: [v0, v1], share: s, within: wi });
  }
  groups.sort((p, q) => Math.abs(q.share + q.within) - Math.abs(p.share + p.within));
  return { share, within, groups, covered: [...a.values()].reduce((s, x) => s + x.o, 0) === A.N && [...b.values()].reduce((s, x) => s + x.o, 0) === B.N };
}

/** reach × spend split over any product grouping (rows with key kf), the same midpoint rule as products; rows only (not in the ladder). */
function groupShift(ra, rb, kf, A, B) {
  const m = (rows) => { const x = new Map(); for (const r of rows || []) { const o = num(r.orders); if (!(o > 0)) continue; const name = r[kf] == null ? '' : String(r[kf]).trim(), k = name.toLowerCase(); const p = x.get(k) || { o: 0, g: 0, name }; p.o += o; p.g += num(r.gross_sales); x.set(k, p); } return x; };   // "CARPET" and "Carpet" are one type
  const a = m(ra), b = m(rb), out = [];
  for (const k of new Set([...a.keys(), ...b.keys()])) {
    const x = a.get(k), y = b.get(k), o0 = x ? x.o : 0, o1 = y ? y.o : 0, r0 = o0 / A.N, r1 = o1 / B.N, s0 = o0 ? x.g / o0 : y.g / o1, s1 = o1 ? y.g / o1 : s0;
    const re = (r1 - r0) * (s0 + s1) / 2, sp = (r0 + r1) / 2 * (s1 - s0);
    out.push({ k: (x || y).name, o: [o0, o1], per100: [r0 * 100, r1 * 100], spend: [o0 ? s0 : null, o1 ? s1 : null], reach: re, spendFx: sp, total: re + sp });
  }
  return out.sort((p, q) => Math.abs(q.total) - Math.abs(p.total));
}
/** Order values in 6 buckets (edges from both months' orders, rounded), share of each month's orders per bucket. */
function bucketsOf(a, b) {
  const all = [...a, ...b].sort((x, y) => x - y); if (all.length < 10) return null;
  const nice = (v) => { if (v <= 0) return 0; const p = 10 ** Math.floor(Math.log10(v)), f = v / p; return [1, 1.5, 2, 2.5, 3, 4, 5, 7.5, 10].reduce((b, c) => (Math.abs(c - f) < Math.abs(b - f) ? c : b), 1) * p; };   // nearest of 1, 1.5, 2, 2.5, 3, 4, 5, 7.5 × 10ⁿ
  const q = (f) => all[Math.min(all.length - 1, Math.floor(f * all.length))];
  const edges = [...new Set([0.2, 0.4, 0.6, 0.8, 0.95].map((f) => nice(q(f))))].filter((e) => e > 0).sort((x, y) => x - y);
  const count = (v) => { const c = new Array(edges.length + 1).fill(0); for (const x of v) { let i = 0; while (i < edges.length && x >= edges[i]) i++; c[i]++; } return c.map((n) => (v.length ? n / v.length : 0)); };
  return { edges, a: count(a), b: count(b) };
}

/** Two windows → the ladder, the product rows, the noise band, side views, offers. */
function ladder(wa, wb) {
  const A = sideOf(wa), B = sideOf(wb);
  if (!(A.N > 0) || !(B.N > 0)) return { ok: false, reason: 'no-orders', orders: [A.N, B.N] };
  let reach = 0, spend = 0; const rows = [], giftList = [];
  for (const k of new Set([...A.prods.keys(), ...B.prods.keys()])) {
    const x = A.prods.get(k), y = B.prods.get(k);
    if ((x && x.gift) || (y && y.gift)) {
      /* 4.22.0: each gift, for the Free gifts card's detail */
      giftList.push({ k: (x || y).k, o: [x ? x.o : 0, y ? y.o : 0], given: [x ? x.d : 0, y ? y.d : 0] });   // a gift in either month: its paid sales in the other month go to the gifts line too
      if (x && !x.gift) { A.giftNet += x.g - x.d; A.paidD -= x.d; }
      if (y && !y.gift) { B.giftNet += y.g - y.d; B.paidD -= y.d; }
      continue;
    }
    const o0 = x ? x.o : 0, o1 = y ? y.o : 0, r0 = o0 / A.N, r1 = o1 / B.N;
    const s0 = o0 ? x.g / o0 : y.g / o1, s1 = o1 ? y.g / o1 : s0;   // o > 0 on every kept row
    const re = (r1 - r0) * (s0 + s1) / 2, sp = (r0 + r1) / 2 * (s1 - s0);
    reach += re; spend += sp;
    rows.push({ k: (x || y).k, pid: (x || y).pid || null, oneOff: Math.max(o0, o1) < ONE_OFF, o: [o0, o1], per100: [r0 * 100, r1 * 100], spend: [o0 ? s0 : null, o1 ? s1 : null], disc: [x && x.g ? x.d / x.g : null, y && y.g ? y.d / y.g : null], reach: re, spendFx: sp, total: re + sp });
  }
  const discount = -(B.paidD / B.N - A.paidD / A.N), gifts = B.giftNet / B.N - A.giftNet / A.N, other = B.otherG / B.N - A.otherG / A.N;
  const delta = B.aov - A.aov, gap = delta - (reach + spend + discount + gifts + other);
  const bandOf = (a, b) => (a.length > 1 && b.length > 1 ? NOISE_SE * Math.sqrt(varOf(a) / a.length + varOf(b) / b.length) : null);
  const mean = (v) => (v.length ? v.reduce((t, x) => t + x, 0) / v.length : null);
  const capped = [...new Set([...(wa.capped || []), ...(wb.capped || [])])];
  const n0 = A.vals.length, n1 = B.vals.length, band = capped.includes('ord') ? null : bandOf(A.vals, B.vals);   // a cut-off order list can't give a band
  /* draft (staff-typed) orders: the store's own orders without them, so a few big custom orders can't hide or fake a move */
  const drafts = !capped.includes('ord') && (A.drafts.length || B.drafts.length) ? (() => {
    const ex = [mean(A.store), mean(B.store)], eb = bandOf(A.store, B.store), net = (v) => v.reduce((t, x) => t + x, 0);
    return { o: [A.drafts.length, B.drafts.length], aov: [mean(A.drafts), mean(B.drafts)], share: [net(A.drafts) / (A.net || 1), net(B.drafts) / (B.net || 1)],
      store: { o: [A.store.length, B.store.length], aov: ex, delta: ex[0] != null && ex[1] != null ? ex[1] - ex[0] : null, band: eb, real: eb == null || ex[0] == null || ex[1] == null ? null : Math.abs(ex[1] - ex[0]) > eb } };
  })() : null;
  rows.sort((p, q) => Math.abs(q.total) - Math.abs(p.total));
  const rest = rows.slice(TOP), restSum = { n: rest.length, reach: rest.reduce((s, r) => s + r.reach, 0), spendFx: rest.reduce((s, r) => s + r.spendFx, 0) };
  const offers = (() => {
    const m = (rows, S) => new Map((rows || []).filter((r) => r.discount_name != null && num(r.discounts) < 0).map((r) => [String(r.discount_name), -num(r.discounts) / S.N]));
    const a = m(wa.offer, A), b = m(wb.offer, B);
    return [...new Set([...a.keys(), ...b.keys()])].map((k) => ({ k, perOrder: [a.get(k) || 0, b.get(k) || 0], change: (b.get(k) || 0) - (a.get(k) || 0) })).sort((p, q) => Math.abs(q.change) - Math.abs(p.change)).slice(0, 5);
  })();
  return {
    ok: true, months: [wa.key, wb.key], junk: [A.junk, B.junk], basket: [A.basket, B.basket], giftList: giftList.sort((p, q) => (q.given[1] + q.given[0]) - (p.given[1] + p.given[0])).slice(0, 20), orders: [A.N, B.N], sales: [A.net, B.net], aov: [A.aov, B.aov], median: [median(A.vals), median(B.vals)], delta,
    terms: { reach, spend, discount, gifts, other }, gap,
    noise: band == null ? null : { band, real: Math.abs(delta) > band, n: [n0, n1] }, drafts,
    rows: rows.slice(0, TOP), rest: restSum, products: rows.length,
    channel: splitBy(wa.chan, wb.chan, 'sales_channel', A, B), who: splitBy(wa.who, wb.who, 'new_or_returning_customer', A, B),
    types: groupShift(wa.type, wb.type, 'product_type', A, B).slice(0, TOP),
    daily: [A.daily, B.daily], buckets: bucketsOf(A.vals, B.vals),
    kpi: { prodPerOrder: [A.prodOrders / A.N, B.prodOrders / B.N], newShare: (() => { const f = (rows, S) => { const r = (rows || []).find((x) => /^new/i.test(String(x.new_or_returning_customer || ''))); return r ? num(r.orders) / S.N : null; }; return [f(wa.who, A), f(wb.who, B)]; })() },
    offers, capped, shopAov: [A.shopAov, B.shopAov], discPer: [A.paidD / A.N, B.paidD / B.N],
  };
}

/** Both months for one store. q = shopify.gql. Never throws. */
/**
 * 4.23.0 (§40): any period against the same number of days just before it, for the shared period bar.
 *   'month'          the 1st of this month to yesterday, against the same days of last month
 *   N (days)         the last N days to yesterday, against the N days before
 *   'YYYY-MM-DD..YYYY-MM-DD'  those days (to yesterday at most), against the same number of days before
 * Returns { a, b } windows with labels, or null when the period has no whole day yet.
 */
const DAYMS = 864e5, MON3 = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const kp = (k, n) => new Date(Date.parse(`${k}T00:00:00Z`) + n * DAYMS).toISOString().slice(0, 10);
const span = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAYMS) + 1;
const dlab = (k) => `${+k.slice(8, 10)} ${MON3[+k.slice(5, 7) - 1]}`;
const rlab = (a, b) => (a === b ? dlab(a) : a.slice(0, 7) === b.slice(0, 7) ? `${+a.slice(8, 10)}–${dlab(b)}` : `${dlab(a)}–${dlab(b)}`);
function windowsOf(p, yday) {
  let from, to;
  if (p === 'month') { from = `${yday.slice(0, 7)}-01`; to = yday; if (from > yday) return null;
    const d = new Date(Date.parse(`${from}T00:00:00Z`)); d.setUTCMonth(d.getUTCMonth() - 1); const pf = d.toISOString().slice(0, 10), pl = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
    const pt = kp(pf, span(from, to) - 1) > pl ? pl : kp(pf, span(from, to) - 1);
    return { a: { key: pf, from: pf, to: pt, label: rlab(pf, pt) }, b: { key: from, from, to, label: rlab(from, to) } }; }
  if (/^\d+$/.test(String(p))) { const n = Math.min(366, Math.max(1, +p)); to = yday; from = kp(yday, -(n - 1)); }
  else { const m = String(p).match(/^(\d{4}-\d{2}-\d{2})\.\.(\d{4}-\d{2}-\d{2})$/); if (!m) return null; from = m[1] < m[2] ? m[1] : m[2]; to = m[1] < m[2] ? m[2] : m[1]; if (to > yday) to = yday; if (from > to) return null; }
  const n = span(from, to), at = kp(from, -1), af = kp(from, -n);
  return { a: { key: af, from: af, to: at, label: rlab(af, at) }, b: { key: from, from, to, label: rlab(from, to) } };
}
async function compareWindows(q, a, b) {
  try {
    const wa = await fetchWindow(q, a), wb = await fetchWindow(q, b);
    return { ...ladder(wa, wb), from: [a.from, b.from], to: [a.to, b.to], labels: [a.label, b.label] };
  } catch (e) { return { ok: false, error: String(e.message || e).slice(0, 300) }; }
}

async function compare(q, month) {
  try {
    const { a, b } = monthsOf(month);
    const wa = await fetchWindow(q, a), wb = await fetchWindow(q, b);
    return { ...ladder(wa, wb), from: [a.from, b.from], to: [a.to, b.to] };
  } catch (e) { return { ok: false, error: String(e.message || e).slice(0, 300) }; }
}

/**
 * 4.17.0 (§40): each product's stock days in the two months, from Stock-out Watch's own record: the brand page's products, one per
 * variant that sold or was ever empty, with strip = one character per day from stripFrom: '-' not on sale, '0' empty all day,
 * '1' empty part of the day, '2' in stock all day; a variant with no strip was never empty in the 12 months (on sale or not: unknown).
 * Per product (Shopify product id) and month:
 *   all   days every listed variant was empty all or part of the day (a variant with no strip never counts as empty)
 *   some  days at least one listed variant was empty, not all
 *   full  true when on every day of the month some listed variant was in stock all day ('2'): only then "in stock all month"
 *   off   days no listed variant was on sale ('-')
 *   null  for a month before the record starts
 * trust: every listed variant's stock count is one we read (stockSeen 'ok') and moved on at least half its pieces sold, and the
 * brand's own check sees at least 20% of best-seller sales (else nothing is called reliable). partial: the catalog has more
 * on-sale sizes than the listed ones (sizes that never sold and were never empty): the page then says "selling sizes".
 * Context only: never in the ₹ steps.
 *   stockOut(products, months, { from, sizes: Map pid → catalog sizes, brandSeen }) → Map productId → { n, partial, trust, a, b }
 */
const keyDays = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 864e5);
function stockOut(products, months, { from = null, sizes = null, brandSeen = 1 } = {}) {
  const by = new Map();
  for (const p of products || []) { const id = p && p.productId != null ? String(p.productId) : ''; if (!id) continue; if (!by.has(id)) by.set(id, []); by.get(id).push(p); }
  const out = new Map();
  const monthOf = (vs, mk) => {
    if (!from) return null;
    const start = keyDays(from, `${mk}-01`), D = new Date(Date.UTC(+mk.slice(0, 4), +mk.slice(5, 7), 0)).getUTCDate();
    if (start < 0) return null;   // before the record starts
    let all = 0, some = 0, off = 0, inDays = 0;
    for (let i = start; i < start + D; i++) {
      const cs = vs.map((v) => (v.strip ? v.strip[i] || '-' : 'u'));
      const empty = cs.filter((c) => c === '0' || c === '1').length;
      if (empty && empty === cs.length) all++; else if (empty) some++;
      if (cs.every((c) => c === '-')) off++;
      if (cs.some((c) => c === '2')) inDays++;
    }
    return { days: D, all, some, off, full: inDays === D };
  };
  const ok = (v) => v.stockSeen === 'ok' && (!v.seen || !(v.seen.of > 0) || v.seen.seen / v.seen.of >= 0.5);
  for (const [id, vs] of by) {
    const n = sizes && sizes.has(id) ? sizes.get(id) : vs.length;
    out.set(id, { n: vs.length, partial: n > vs.length, trust: brandSeen >= 0.2 && vs.every(ok), a: monthOf(vs, months[0]), b: monthOf(vs, months[1]) });
  }
  return out;
}

/* aov.json: { [month]: { at, r } } per store (a side file), the last 13 months */
let side = null;
const file = () => side || (side = require('./sidefile').sideFile('aov.json'));

module.exports = { windowsOf, compareWindows, VERSION, stockOut, file, groupShift, bucketsOf, monthsOf, lastClosed, QL, Q, GIFT, NOISE_SE, TOP, rowsOf, sideOf, splitBy, ladder, fetchWindow, compare };

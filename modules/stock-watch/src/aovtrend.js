'use strict';
/*
 * 4.22.0 (LOGIC §40, ADR-0022): the AOV page's 13 months, with the same months a year earlier.
 * One read-only ShopifyQL read per month (order values by order_id and channel). Per month: AOV = mean of (gross − discount)
 * over orders, leaving out staff-typed (draft) orders and junk orders (over max(₹5 lakh, 50 × the month's 95th-percentile
 * order)), its standard error, and the order count. Closed months are kept in aovtrend.json and never read again, except the
 * last two (late edits); so the first visit reads 25 months, later visits one or two.
 *   series(rows) pure      month(gql, key) reads one month      get(gql, { last }) the 25 months ending at `last`, never throws
 */
const QL_VERSION = '2025-10';
const Q = 'query AovTrend($q: String!) { shopifyqlQuery(query: $q) { tableData { columns { name } rows } parseErrors } }';
const CAP = 10000, DRAFT = 'Draft Orders', JUNK_X = 50, JUNK_MIN = 5e5, VERSION = 1;
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const pad = (n) => String(n).padStart(2, '0');
const step = (m, k) => { const d = new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7) - 1 + k, 1)); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`; };
const lastDay = (m) => new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 0)).getUTCDate();

function rowsOf(td) {
  const cols = ((td && td.columns) || []).map((c) => c.name);
  return ((td && td.rows) || []).map((r) => (Array.isArray(r) ? Object.fromEntries(cols.map((c, i) => [c, r[i]])) : r));
}

/** one month from its order rows: { n, aov, se, drafts, junk, capped } (null AOV under 2 orders) */
function series(rows, capped = false) {
  const all = rows.filter((r) => num(r.orders) > 0).map((r) => ({ v: num(r.gross_sales) + num(r.discounts), draft: r.sales_channel === DRAFT }));
  const sorted = all.map((o) => o.v).sort((a, b) => a - b), p95 = sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] : 0;
  const cut = Math.max(JUNK_MIN, JUNK_X * p95), keep = all.filter((o) => !o.draft && (all.length < 20 || o.v <= cut)).map((o) => o.v);
  const n = keep.length, mean = n ? keep.reduce((t, v) => t + v, 0) / n : null;
  const sd = n > 1 ? Math.sqrt(keep.reduce((t, v) => t + (v - mean) ** 2, 0) / (n - 1)) : null;
  return { n, aov: n >= 2 ? mean : null, se: sd != null ? sd / Math.sqrt(n) : null, drafts: all.filter((o) => o.draft).length, junk: all.length >= 20 ? all.filter((o) => !o.draft && o.v > cut).length : 0, capped };
}

async function month(gql, key) {
  const text = `FROM sales SHOW orders, gross_sales, discounts GROUP BY order_id, sales_channel SINCE ${key}-01 UNTIL ${key}-${pad(lastDay(key))} LIMIT ${CAP}`;
  const d = await gql(Q, { q: text }, { version: QL_VERSION }), r = d && d.shopifyqlQuery, pe = r && r.parseErrors;
  if ((Array.isArray(pe) ? pe.length : pe) || !r || !r.tableData) throw new Error(`Shopify didn’t accept a read (${[].concat(pe || 'no table').map((x) => (x && x.message) || x).join('; ').slice(0, 160)})`);
  const rows = rowsOf(r.tableData);
  return series(rows, rows.length >= CAP);
}

/* aovtrend.json: { v, months: { 'YYYY-MM': { at, s } } } per store */
let side = null;
const file = () => side || (side = require('./sidefile').sideFile('aovtrend.json'));

/** The 25 months ending at `last` (13 shown + the 12 before, for "same month last year"). */
async function get(gql, { last, now = Date.now(), write = true }) {
  try {
    const keys = Array.from({ length: 25 }, (_, i) => step(last, i - 24));
    const saved = file().read() || {}, have = saved.v === VERSION ? saved.months || {} : {}, out = {};
    const fresh = new Set([last, step(last, -1)]);
    for (const k of keys) {
      const h = have[k];
      if (h && !(fresh.has(k) && now - h.at > 12 * 3600e3)) { out[k] = h.s; continue; }
      out[k] = await month(gql, k);
      have[k] = { at: now, s: out[k] };
    }
    if (write) file().write({ v: VERSION, months: Object.fromEntries(Object.entries(have).filter(([k]) => k >= keys[0])) });
    return { ok: true, last, months: keys.map((k) => ({ key: k, ...out[k] })) };
  } catch (e) { return { ok: false, error: String(e.message || e).slice(0, 300) }; }
}

module.exports = { VERSION, series, month, get, file, step };

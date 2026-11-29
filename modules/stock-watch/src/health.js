'use strict';
/*
 * 4.9.0 (LOGIC.md §36): can Shopify's stock data be trusted for this brand? Once a day, after a good pull, three read-only ShopifyQL
 * reads (counted), with exact store-time dates (never relative ranges, LOGIC §1c): the last 90 full days ending yesterday.
 *   Q.sales    pieces ordered per sales channel (rows with a variant id only)
 *   Q.moves    'available' changes per stock app and reason (purchase = a sale taking stock; correction = a count)
 *   Q.counts   12 months: variants with a stock correction (a count) at least once
 * verdicts(): per channel with 30+ pieces: reduces (stock drops ≥ 80% of pieces), partly (5–80%), never (< 5%). A channel is paired
 * with a stock app only on the exact same name. A channel with no app of its name is "never" only when every app's purchase drops
 * were paired with some channel; otherwise "can't pair" (its drops may be logged under another name).
 *   health.json { v: 1, day, at, from, to, channels: [{ name, pieces, drops, share, verdict }], reasons: [{ reason, count, change }],
 *                 counted: [variantId], error?, calls: { total, runs: [{ at, n }] } }
 * The shares shown with it (keep selling, can see) come from the 12 months already read (src/truth.js rows), not from these reads.
 */
const TZ = require('./tz');
const READS = 3, MIN_PIECES = 30, REDUCES = 0.8, NEVER = 0.05, QL_VERSION = '2025-10';
const Q = 'query Health($q: String!) { shopifyqlQuery(query: $q) { tableData { columns { name } rows } parseErrors } }';
const keyPlus = (k, n) => new Date(Date.parse(`${k}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

/** The 90 full days ending yesterday (store time), and the 12 months for the counts. */
function window(now, zone) { const to = keyPlus(TZ.dayKey(now, zone), -1); return { from: keyPlus(to, -89), to, year: keyPlus(to, -364) }; }
const QL = {
  sales: (w) => `FROM sales SHOW quantity_ordered, net_items_sold WHERE product_variant_id IS NOT NULL GROUP BY sales_channel SINCE ${w.from} UNTIL ${w.to} ORDER BY quantity_ordered DESC LIMIT 200`,
  moves: (w) => `FROM inventory_adjustment_history SHOW inventory_adjustment_change, inventory_adjustment_count WHERE inventory_state = 'available' GROUP BY inventory_app_name, inventory_change_reason SINCE ${w.from} UNTIL ${w.to} LIMIT 1000`,
  counts: (w) => `FROM inventory_adjustment_history SHOW inventory_adjustment_count WHERE inventory_state = 'available' AND inventory_change_reason = 'correction' GROUP BY product_variant_id SINCE ${w.year} UNTIL ${w.to} LIMIT 1000`,
};

/** tableData → plain rows (objects), whatever shape Shopify sends. */
function rowsOf(td) {
  const cols = ((td && td.columns) || []).map((c) => c && c.name);
  let rows = td && td.rows; if (typeof rows === 'string') { try { rows = JSON.parse(rows); } catch { rows = []; } }
  return (Array.isArray(rows) ? rows : []).map((r) => (Array.isArray(r) ? Object.fromEntries(cols.map((c, i) => [c, r[i]])) : r || {}));
}
const num = (x) => { const v = Number(x); return Number.isFinite(v) ? v : 0; };

/** Pure: the three answers' rows → { channels, reasons, counted }. */
function verdicts(sales, moves, counts = []) {
  const drops = new Map(); let total = 0;
  for (const r of moves) if (r.inventory_change_reason === 'purchase' && r.inventory_app_name != null) { const v = Math.abs(num(r.inventory_adjustment_change)); drops.set(String(r.inventory_app_name), (drops.get(String(r.inventory_app_name)) || 0) + v); total += v; }
  const names = new Set(sales.map((r) => String(r.sales_channel)));
  const leftover = [...drops.entries()].filter(([n, v]) => v > 0 && !names.has(n)).reduce((s, [, v]) => s + v, 0);
  const channels = sales.filter((r) => r.sales_channel != null).map((r) => {
    const name = String(r.sales_channel), pieces = num(r.quantity_ordered), paired = drops.has(name), d = paired ? drops.get(name) : 0;
    const share = pieces > 0 ? Math.round(d / pieces * 1e4) / 1e4 : null;
    const verdict = pieces < MIN_PIECES ? 'too-few' : !paired && leftover > 0 ? 'cant-pair' : share >= REDUCES ? 'reduces' : share >= NEVER ? 'partly' : 'never';
    return { name, pieces, drops: d, share, verdict };
  }).sort((a, b) => b.pieces - a.pieces);
  const by = new Map();
  for (const r of moves) { const k = String(r.inventory_change_reason || ''); const z = by.get(k) || { reason: k, count: 0, change: 0 }; z.count += num(r.inventory_adjustment_count); z.change += num(r.inventory_adjustment_change); by.set(k, z); }
  const counted = [...new Set(counts.map((r) => String(r.product_variant_id == null ? '' : r.product_variant_id).replace(/^gid:\/\/shopify\/ProductVariant\//, '')).filter((x) => /^\d+$/.test(x)))];
  return { channels, reasons: [...by.values()].sort((a, b) => b.count - a.count), counted, purchaseDrops: total };
}

/** Run the three reads (q = shopify.gql-like). Never throws: an error is kept in the result. → health entry (not saved). */
async function read(q, now = Date.now(), zone = 0) {
  const w = window(now, zone), out = { v: 1, day: keyPlus(w.to, 1), at: now, from: w.from, to: w.to, reads: 0 }, got = {};
  try {
    for (const k of ['sales', 'moves', 'counts']) {
      out.reads++;
      const d = await q(Q, { q: QL[k](w) }, { version: QL_VERSION }), r = d && d.shopifyqlQuery, pe = r && r.parseErrors;
      if ((Array.isArray(pe) ? pe.length : pe) || !r || !r.tableData) throw new Error(`Shopify didn’t accept the ${k} read (${[].concat(pe || 'no table').map((x) => (x && x.message) || x).join('; ').slice(0, 160)})`);
      got[k] = rowsOf(r.tableData);
    }
    Object.assign(out, verdicts(got.sales, got.moves, got.counts), { capped: got.counts.length >= 1000 });
  } catch (e) { out.error = e.message; }
  return out;
}

/* health.json: today's answer and the read count (a side file) */
const FILE_NAME = 'health.json';
let side = null;
const file = () => side || (side = require('./sidefile').sideFile(FILE_NAME));
const load = () => file().read() || {};
/** Due once a store day (after a good pull). */
function due(now = Date.now(), zone = 0) { const h = load(); return h.day !== TZ.dayKey(now, zone); }
/** Read and save. → the entry */
async function run({ q, now = Date.now(), zone = 0 } = {}) {
  const prev = load(), h = await read(q || require('./shopify').gql, now, zone);
  const calls = prev.calls || { total: 0, runs: [] };
  h.calls = { total: (calls.total || 0) + h.reads, runs: [...(calls.runs || []), { at: now, n: h.reads }].slice(-30) };
  if (h.error && prev.channels) Object.assign(h, { channels: prev.channels, reasons: prev.reasons, counted: prev.counted, stale: prev.to });   // keep the last good answer, say it is old
  file().write(h);
  return h;
}
const clear = () => { try { file().write({}); } catch { /* nothing to clear */ } };

/**
 * What the screens show: the stored answer plus the shares from the 12 months read (rows = src/truth.js rows; cat = catalog).
 * keep = share of 12-month product sales on keep-selling variants; seen = on rows whose stock-outs Shopify can see (4.8.0 'ok');
 * noCount = stocked variants (tracked, on sale) with no count in 12 months (null without the read).
 */
function summary(h, rows, cat) {
  let all = 0, keep = 0, seen = 0;
  for (const x of rows || []) { const v = Math.max(0, x.sold || 0); all += v; if (x.stockSeen === 'always') keep += v; if (x.stockSeen === 'ok') seen += v; }
  const counted = new Set((h && h.counted) || []), stocked = Object.entries(cat || {}).filter(([, c]) => c && c.tracked !== false && c.active !== false && !c.oversell);
  return { seen: all > 0 ? Math.round(seen / all * 1e4) / 1e4 : null, keep: all > 0 ? Math.round(keep / all * 1e4) / 1e4 : null,
    noCount: h && h.counted ? stocked.filter(([id]) => !counted.has(id)).length : null, stocked: stocked.length,
    ...(h && h.channels ? { channels: h.channels, from: h.from, to: h.to, at: h.at, ...(h.error ? { error: h.error } : {}), ...(h.stale ? { stale: h.stale } : {}) } : {}) };
}
/** The one plain line for the home page. Shopify's own channels are named; other apps are counted, never shown by their ID. */
const SHOPIFY_CHANNELS = new Set(['Online Store', 'Draft Orders', 'Point of Sale', 'Shop', 'Facebook & Instagram', 'Google & YouTube']);
function line(s) {
  if (!s || s.seen == null) return null;
  const never = (s.channels || []).filter((c) => c.verdict === 'never'), named = never.filter((c) => SHOPIFY_CHANNELS.has(c.name)).map((c) => c.name), apps = never.length - named.length;
  const parts = [...named.map((n) => `${n} orders`), ...(apps ? [`${apps} checkout app${apps === 1 ? '' : 's'}`] : [])];
  return `Shopify keeps a reliable stock count for ${Math.round(s.seen * 100)}% of sales.${parts.length ? ` ${parts.join(' and ')} never reduce${parts.length === 1 && apps === 1 ? 's' : ''} stock.` : ''}`;
}

module.exports = { READS, MIN_PIECES, REDUCES, NEVER, QL, Q, window, rowsOf, verdicts, read, due, run, load, summary, line, clear, FILE_NAME, all: () => file().read(), reset: () => file().reset() };

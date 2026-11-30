'use strict';
/*
 * 4.9.0 (LOGIC.md §36): measure or not. A brand group (best sellers / other products) shows missed-sales ₹ only when every check
 * holds, on the measured months only. The engine's money never changes and the ledger keeps it; the server withholds it.
 *   measured month  a closed month whose product sales are within ±2% of the shop's (src/truth.js gateInOf); judged once, when it
 *                   closes, and locked here with that month's decisions. A failing month blanks only itself.
 *   G3  Shopify keeps a reliable stock count (stockSeen 'ok') for ≥ 80% of the group's sales (4.8.0 stockSeen 'ok')
 *   G4  at least 3 measured closed months
 *   G1  ordinary dates (the scorecard's pretend checks): real ÷ ours within 0.85–1.15, ≥ 10 products, ≥ 10 non-overlapping 30-day windows
 *   G2  every real stock-out check (before, after) with ≥ 10 products and ≥ 30 checks within 1.00–1.30, and at least one has that much
 *   Under 90 days of record: "checking". The reason shown is the first failing check in the order G3, G4, G1, G2.
 *   gate.json { v: 1, months: { 'YYYY-MM': { at, measured, gap, best: decision, other: decision } } }, decision = { show, code, reason }
 * The open month is never judged: it uses the decisions the last closed measured month was locked with (or today's when there is none).
 */
const T = {
  GAP: 0.02, SEEN: 0.8, MONTHS: 3, DAYS: 90,
  G1: [0.85, 1.15], G1_PRODUCTS: 10, G1_WINDOWS: 10,
  G2: [1.0, 1.3], G2_PRODUCTS: 10, G2_CHECKS: 30,
};
const H = require('./helpers');
const pc = (x) => `${Math.round(x * 100)}%`;
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

/** One group's decision from the gate inputs (src/truth.js gateIn). → { show, code: null | 'checking' | 'g1'…'g4', reason } */
function decide(gi, g, page = null) {   // page = the scorecard the page shows (its "How sure are we?"), for the number in the reason
  if (!gi) return { show: false, code: 'checking', reason: 'not enough days of data yet' };
  if (gi.days < T.DAYS) return { show: false, code: 'checking', reason: `under ${T.DAYS} days of data yet` };
  const who = g === 'best' ? 'best-seller' : 'other products’', seen = gi.seen && gi.seen[g], months = (gi.months || []).filter((m) => m.closed && m.measured).length;
  if (!(seen >= T.SEEN)) return { show: false, code: 'g3', seen, reason: seen == null ? `no ${who} sales in the months we can check` : `Shopify keeps a reliable stock count for only ${pc(seen)} of ${who} sales (we need ${pc(T.SEEN)}), so we can’t count a ₹ for their empty days` };
  if (months < T.MONTHS) return { show: false, code: 'g4', reason: `only ${plural(months, 'full month')} so far where product sales match the shop’s total (needs ${T.MONTHS})` };
  const s = (gi.score || {}), p = s.pretend && s.pretend[g];
  if (!p || !(p.products >= T.G1_PRODUCTS) || !(p.windows >= T.G1_WINDOWS) || p.ratio == null) return { show: false, code: 'g1', reason: `too few products to test on in-stock days (${p ? p.products || 0 : 0}, needs ${T.G1_PRODUCTS})` };
  if (p.ratio < T.G1[0] || p.ratio > T.G1[1]) {
    const pp = page && page.pretend && page.pretend[g], total = pp && pp.total != null ? pp.total : 1 / p.ratio - 1;   // the page's own figure (guess ÷ real − 1)
    return { show: false, code: 'g1', reason: `our estimate came out ${pc(Math.abs(total))} too ${total > 0 ? 'high' : 'low'} when checked against real sales on in-stock days` };   // 4.10.1: plain words
  }
  const real = ['before', 'after'].map((k) => s[k] && s[k][g]).filter((z) => z && z.products >= T.G2_PRODUCTS && z.n >= T.G2_CHECKS);
  if (!real.length) return { show: false, code: 'g2', reason: 'too few real stock-outs to test yet' };
  if (real.some((z) => !(z.ratio >= T.G2[0] && z.ratio <= T.G2[1]))) return { show: false, code: 'g2', reason: 'around real stock-outs our method is outside its range' };
  return { show: true, code: null, reason: null };
}
/** 4.10.1: months locked before 4.10.1 keep their old in-stock-days wording in gate.json; shown in today's words (the file is never rewritten) */
const OLD_G1 = /^tested on in-stock days, our method guesses (\d+%) (more|less) than really sold$/;
const OLD_G3 = /^Shopify can see stock-outs for (\d+%) of (.+) sales \(needs (\d+%)\)$/;   // 4.10.3
const plain = (d) => (d && typeof d.reason === 'string' && OLD_G1.test(d.reason) ? { ...d, reason: d.reason.replace(OLD_G1, (_, n, w) => `our estimate came out ${n} too ${w === 'more' ? 'high' : 'low'} when checked against real sales on in-stock days`) }
  : d && typeof d.reason === 'string' && OLD_G3.test(d.reason) ? { ...d, reason: d.reason.replace(OLD_G3, (_, n, who, need) => `Shopify keeps a reliable stock count for only ${n} of ${who} sales (we need ${need}), so we can’t count a ₹ for their empty days`) } : d);
const UNMEASURED = { show: false, code: 'unmeasured', reason: 'product sales don’t match the shop’s total this month' };

/**
 * Lock every closed month not locked yet with today's decisions; the open month uses the last locked measured month's.
 * locked = gate.json months ({} when none). → { add: { month: entry } (to lock), months: { month: { best, other } } (all, open included) }
 */
/**
 * 4.11.0 (ADR-0021): a group blocked because the method guessed HIGH on in-stock days (G1 below 0.85) gets a rough range on the brand
 * page: high = the engine's ₹, low = ₹ × that month's own in-stock ratio (10+ products and windows) or else the 12-month one (≤ 1).
 * None for "too few products" (no ratio), G1 above 1.15, G2, G3, G4, unmeasured. A closed month's ratio is locked with its decision.
 */
function rangeRatio(gi, d, g, mk) {
  if (!d || d.show || d.code !== 'g1') return null;
  if (d.rough != null) return d.rough;
  const s = gi && gi.score, p = s && s.pretend && s.pretend[g];
  if (!p || p.ratio == null || !(p.products >= T.G1_PRODUCTS) || !(p.windows >= T.G1_WINDOWS)) return null;
  if (!/too high|more than really/.test(d.reason || '')) return null;   // high only (old and new words)
  const pm = mk && s.months && s.months[g] && s.months[g][mk];
  const own = pm && pm.ratio != null && pm.products >= T.G1_PRODUCTS && pm.windows >= T.G1_WINDOWS ? pm.ratio : null;
  return Math.round(Math.min(1, own != null ? own : p.ratio) * 1e4) / 1e4;
}
function plan(gi, locked = {}, now = null, page = null) {
  const add = {}, months = {}, today = { best: decide(gi, 'best', page), other: decide(gi, 'other', page) };
  const withR = (d, g, mk) => { const rr = rangeRatio(gi, d && { ...d, rough: undefined }, g, mk); return rr != null ? { ...d, rough: rr } : d; };   // the open month: its own ratio or the 12-month one, never another month's
  const final = (d) => !(d.code === 'g4' || d.code === 'checking');   // not enough months / days yet: judged again later, never locked blank
  let last = null;
  const ms = (gi && gi.months) || [], nextClosed = (i) => !!(ms[i + 1] && ms[i + 1].closed);   // 4.11.0: a month's in-stock checks run 30 days into the next month
  for (const [i, m] of ms.entries()) {
    const e = locked[m.key] || null, ripe = m.closed && nextClosed(i);   // its own ratio can be locked only once the next month has closed
    if (!m.closed && !e) { const o = last || today; months[m.key] = { best: withR(o.best, 'best', m.key), other: withR(o.other, 'other', m.key) }; continue; }   // the open month: never judged on its own
    const measured = e && e.measured != null ? e.measured : m.measured, out = {}, put = {}, fill = {};
    for (const g of ['best', 'other']) {   // 4.9.0: each group's month is locked on its own
      if (e && e[g]) { out[g] = plain(e[g]); const rr = rangeRatio(gi, e[g].rough != null || ripe ? out[g] : { ...out[g], rough: undefined }, g, e[g].rough != null || ripe ? m.key : null); if (rr != null) { out[g] = { ...out[g], rough: rr }; if (ripe && e[g].rough == null) fill[g] = rr; } continue; }   // 4.11.0: the ratio is locked once (when the next month has closed); until then the 12-month one, not locked
      const d0 = measured ? today[g] : UNMEASURED, rr = rangeRatio(gi, d0, g, ripe ? m.key : null), d = rr != null ? { ...d0, rough: rr } : d0; out[g] = d;
      if (m.closed && (!measured || final(d))) put[g] = ripe ? d : d0;   // locked without a ratio until the next month closes (then 'fill')
    }
    if (Object.keys(put).length || Object.keys(fill).length) add[m.key] = { ...(e ? {} : { at: now, measured, gap: m.gap }), ...put, ...(Object.keys(fill).length ? { fill } : {}) };
    months[m.key] = out;
    if (measured) last = out;
  }
  return { add, months, today };
}

/* ---------- withholding (server side: every place that shows missed-sales ₹) ---------- */
const sumOf = (a) => a.reduce((s, x) => s + (x || 0), 0);
const off = (d) => (d && !d.show ? d.code || 'withheld' : null);

/**
 * A copy of the truth report with the ₹ of every (month, group) that may not be shown taken out: money parts lose lost / laterLost /
 * units (null) and carry `no: 'gate'` and `withheld`; cells, rows, months and the year are summed again from what is left. Rows carry
 * `withheld` = the code for their group now (the open month). The report itself (and the ledger) is not changed.
 */
function withhold(t, months) {
  if (!t || !t.ok) return t;
  const keys = t.months.map((m) => m.key), now = months[keys[keys.length - 1]] || {}, rows = [];
  const RG = {};   // 4.11.0 (ADR-0021): month → group → { low, high } of the rough ₹, kept apart (never in lost / counted / could)
  for (const x of t.rows) {
    const ms = {};
    let changed = false;
    for (const [k, c] of Object.entries(x.months)) {
      const d = months[k];
      if (!d || (d.best.show && d.other.show)) { ms[k] = c; continue; }
      const parts = c.parts.map((p) => {
        const g = p.best ? 'best' : 'other', w = off(d[g]); if (!(w && p.lost != null)) return p;
        const rr = d[g].rough, rl = rr != null && x.stockSeen === 'ok' && p.lost > 0 ? p.lost : null;   // a trusted stock count only
        if (rl != null) { const z = ((RG[k] = RG[k] || {})[g] = RG[k][g] || { low: 0, high: 0 }); z.high += rl; z.low += rl * rr; }
        return { ...p, lost: null, laterLost: null, units: null, no: 'gate', withheld: w, ...(rl != null ? { roughLost: rl } : {}) };
      });
      if (parts.every((p, i) => p === c.parts[i])) { ms[k] = c; continue; }
      changed = true;
      const rl = parts.filter((p) => p.roughLost != null);
      ms[k] = { ...c, parts, lost: Math.round(sumOf(parts.map((p) => p.lost))), later: Math.round(sumOf(parts.map((p) => p.laterLost))), withheld: off(d[c.best ? 'best' : 'other']) || off(d.other), ...(rl.length ? { roughLost: Math.round(sumOf(rl.map((p) => p.roughLost))) } : {}) };
    }
    const w = off(now[x.best ? 'best' : 'other']);
    if (!changed) { rows.push(w ? { ...x, withheld: w } : x); continue; }
    const cells = Object.values(ms);
    const rc = cells.filter((c) => c.roughLost != null);
    rows.push({ ...x, months: ms, ...(rc.length ? { roughLost: Math.round(sumOf(rc.map((c) => c.roughLost))) } : {}), lost: Math.round(sumOf(cells.map((c) => c.lost))), lostBest: Math.round(sumOf(cells.filter((c) => c.best).map((c) => c.lost))), later: Math.round(sumOf(cells.map((c) => c.later))), low: undefined, high: undefined, ...(w ? { withheld: w } : {}) });
  }
  const gone = (o) => ({ ...o, lost: null, later: null, low: null, high: null });
  const mon = t.months.map((m) => {
    const d = months[m.key]; if (!d) return m;
    const b = off(d.best), a = b || off(d.other), o = { ...m, best: b ? { ...gone(m.best), withheld: b } : m.best, all: a ? { ...gone(m.all), withheld: a } : m.all };
    if (RG[m.key]) o.rough = Object.fromEntries(Object.entries(RG[m.key]).map(([g, z]) => [g, { low: Math.round(z.low), high: Math.round(z.high) }]));
    Object.defineProperty(o, 'ids', { value: m.ids, enumerable: false });
    return o;
  });
  const year = { ...t.year };
  for (const k of ['best', 'all']) {
    const shown = mon.filter((m) => !m[k].withheld), w = mon.find((m) => m[k].withheld);
    if (!w) continue;
    const lost = shown.length ? Math.round(sumOf(shown.map((m) => m[k].lost))) : null;
    year[k] = { ...t.year[k], lost, later: shown.length ? Math.round(sumOf(shown.map((m) => m[k].later))) : null, low: null, high: null, open: null, could: lost == null ? null : (k === 'best' ? t.year.bestSold : t.year.sold) + lost, withheld: w[k].withheld, part: shown.length > 0 };
  }
  const yr = {}; for (const m of mon) for (const [g, z] of Object.entries(m.rough || {})) { const q = (yr[g] = yr[g] || { low: 0, high: 0 }); q.low += z.low; q.high += z.high; }
  if (Object.keys(yr).length) year.rough = yr;   // 4.11.0: the months' rough ranges added up, kept apart from every total
  return { ...t, rows, months: mon, year, gate: { months, now } };
}

/**
 * 4.10.0 (LOGIC §37, ADR-0019): the rough figure the drawer shows for a product of a group blocked because Shopify's count can't be
 * trusted (G3), on a product that stops selling at 0: the engine's own ₹ on the days its page was closed (the engine's empty days,
 * not a recount), closure by closure (src/truth.js closuresOf). A closure of 30+ days gets no figure (a pause or made-to-order hold
 * can't be told from a stock-out); it is listed instead. The range is the engine's own for the same parts. Never summed anywhere.
 * → { lost, low, high, days, count, long: [{ from, to, days, open }] } or null.
 */
const LONG_CLOSURE = 30;
const NO_ID = 0.02;   // a month whose shop sales have more than this share without a variant ID: its record is incomplete
function roughOf(t, x, noId = null) {   // noId = { 'YYYY-MM': share of the month's shop net sales with no variant ID } (src/truth.js gateIn)
  if (!t || !x || x.always || x.unsure || x.stockSeen === 'ok' || !Array.isArray(x.closures)) return null;   // a trusted count: the usual rules apply
  const by = new Map(), left = {}, longM = {};
  for (const [m, c] of Object.entries(x.months || {})) {
    const share = noId ? noId[m] : null, bad = share != null && share > NO_ID;
    for (const p of c.parts || []) if (p.lost != null && !p.no) { if (bad) { left[m] = { why: 'incomplete', share }; continue; } const l = by.get(p.start) || []; l.push({ ...p, month: m }); by.set(p.start, l); }
  }
  const est = [], long = []; let days = 0, count = 0;
  for (const c of x.closures) {
    if (c.days >= LONG_CLOSURE) { long.push({ from: c.from, to: c.to, days: c.days, open: c.open }); for (const p of Object.values(x.months || {}).flatMap((z) => z.parts || [])) if (c.starts.includes(p.start)) longM[p.month || p.from.slice(0, 7)] = true; continue; }
    const ps = c.starts.flatMap((k) => by.get(k) || []); if (!ps.length) continue;
    est.push(...ps); days += ps.reduce((a, p) => a + (p.empty || 0), 0); count++;
  }
  const months = {}; for (const p of est) months[p.month] = (months[p.month] || 0) + p.lost;
  for (const m of Object.keys(months)) months[m] = Math.round(months[m]);   // the total is the sum of these: the tile and the months agree
  const lost = Object.values(months).reduce((a, v) => a + v, 0), has = est.length > 0 && lost > 0;   // never a "₹0" line
  if (!has && !long.length && !Object.keys(left).length) return null;
  const rg = has && t.rangeOf ? t.rangeOf(est) : null, why = {};
  for (const [m, z] of Object.entries(left)) why[m] = { why: 'incomplete', share: z.share };
  for (const m of Object.keys(longM)) if (!months[m]) why[m] = { why: 'long' };
  return { lost: has ? lost : null, low: rg ? rg.low : null, high: rg ? rg.high : null, days: has ? days : 0, count: has ? count : 0, long, months: has ? months : {}, why };
}
/**
 * The rows that get a rough figure now: their group blocked by G3 (the count), and its in-stock-days test (G1, run on its own on the
 * measured months) not failing with enough data: shown when G1 passes, or has too few products or windows to judge; never when G1
 * has enough data and real ÷ ours is outside 0.85–1.15. → Map id → rough
 */
function g1Holds(gi, g) {
  const p = gi && gi.score && gi.score.pretend && gi.score.pretend[g];
  if (!p || p.ratio == null || !(p.products >= T.G1_PRODUCTS) || !(p.windows >= T.G1_WINDOWS)) return true;   // too few to judge: not a failure
  return p.ratio >= T.G1[0] && p.ratio <= T.G1[1];
}
function roughs(t, now = {}) {
  const out = new Map(), gi = t && t.gateIn, noId = gi ? Object.fromEntries((gi.months || []).map((m) => [m.key, m.noId])) : null;
  for (const x of (t && t.rows) || []) {
    const g = x.best ? 'best' : 'other', d = now[g];
    if (!(d && !d.show && d.code === 'g3' && g1Holds(gi, g))) continue;
    const z = roughOf(t, x, noId); if (z) out.set(x.id, z);
  }
  return out;
}

/* the money fields of a product row in the period report (src/engine.js) and the drawer's row, and of its totals */
const STOCKOUT = ['lost', 'lostCounted', 'lostProfit', 'unitsLost', 'lostOver30', 'lostNotRestocked', 'lostEstimate', 'lostAllocation', 'lossPace'];
const ROW = ['lost', 'lostCounted', 'lostEstimate', 'lostNotRestocked', 'lostAllocation', 'lostOver30', 'lostProfit', 'lostPct', 'unitsLost', 'costPerDay', 'lossPace', 'lossPrice', 'missedMonthAll', 'lostMonth', 'perDayValue', 'unitsLostCounted', 'floorPerDay', 'later', 'low', 'high', 'could'];
const TOT = ['lost', 'lostAll', 'lostCounted', 'lostEstimate', 'lostNotRestocked', 'lostAllocation', 'lostProfit', 'lostPct', 'stillOutPerDay', 'stillOutPerDayApart', 'lostOver30', 'unitsLost'];
/**
 * Take the ₹ out of a report from the rows held (src/engine.js: Out now, All products, groups, CSV, API v1, digest, weekly snapshot)
 * for products whose group may not show ₹ now. offFor(id) → code | null. Totals keep only the products still shown; when a total
 * can't be split (yesterday) it is withheld whole. Mutates and returns r.
 */
function stripReport(r, offFor, { daily = true } = {}) {
  if (!r || !offFor) return r;
  let any = false, all = true;
  const seen = new Set(), T0 = r.totals || {}, gone = { unitsLost: 0, lost: 0, lostAll: 0, lostEstimate: 0, lostNotRestocked: 0, lostAllocation: 0, lostProfit: 0, stillOutPerDay: 0, stillOutPerDayApart: 0 };
  for (const p of [...(r.products || []), ...(r.reorder || [])]) {
    if (seen.has(p)) continue; seen.add(p);
    const w = offFor(String(p.id));
    if (!w) { all = false; continue; }
    any = true;
    if (r.products && r.products.includes(p)) {   // what this row added to the totals, taken off again (the engine's own sums, src/engine.js / helpers.enrich)
      gone.lost += +p.lostCounted || 0; gone.lostAll += +p.lost || 0; gone.lostEstimate += +p.lostEstimate || 0; gone.lostNotRestocked += +p.lostNotRestocked || 0; gone.lostAllocation += +p.lostAllocation || 0; gone.lostProfit += +p.lostProfit || 0; gone.unitsLost += +p.unitsLost || 0;
      if (p.stock != null && p.stock <= 0 && p.status !== 'Inactive') gone[H.counted(p) ? 'stillOutPerDay' : 'stillOutPerDayApart'] += +p.costPerDay || 0;
    }
    p.withheld = w;
    for (const f of ROW) if (p[f] != null) p[f] = null;
  }
  for (const s of r.stockouts || []) if (offFor(String(s.id))) { for (const f of STOCKOUT) if (s[f] != null) s[f] = null; s.withheld = true; }
  if (!any) return r;
  const less = (f, g = f) => { if (T0[f] != null) T0[f] = Math.max(0, Math.round(T0[f] - gone[g])); };
  if (all) for (const f of TOT) { if (T0[f] != null) T0[f] = null; }
  else { less('lost'); less('lostCounted', 'lost'); less('lostAll'); less('lostEstimate'); less('lostNotRestocked'); less('lostAllocation'); less('lostProfit'); less('stillOutPerDay'); less('stillOutPerDayApart'); less('unitsLost'); if (T0.lostPct != null) T0.lostPct = null; }
  T0.withheld = all ? 'all' : 'part';
  if (daily) for (const d of r.daily || []) for (const f of ['lost', 'lostEstimate', 'lostNotRestocked', 'lostAllocation', 'unitsLost']) if (d[f] != null) d[f] = null;   // a day's sum can't be split by product: withheld
  if (r.yesterday && r.yesterday.lost != null) r.yesterday = { ...r.yesterday, lost: null, withheld: true };
  return r;
}
/** Snapshots taken before (weekly review): a product whose group can't be measured leaves lostBy; a day's total can't be split by
 *  group, so it is withheld whole while any group can't be measured. Returns a copy. */
function readSnapshots(days, tg) {
  if (!days || !tg || !tg.gate) return days;
  const offFor = offOf(tg), n = tg.gate.now || {}, b = n.best && n.best.show, o = n.other && n.other.show;
  if (b && o) return days;
  const only = b ? 'best' : o ? 'other' : null, out = {};
  for (const [k, x] of Object.entries(days)) {
    const lostBy = Object.fromEntries(Object.entries(x.lostBy || {}).filter(([id]) => !offFor(id)));
    out[k] = { ...x, lost: only ? Math.round(sumOf(Object.values(lostBy))) : null, lostProfit: null, lostBy, ...(only ? { only } : {}) };   // the products still shown, added up (the top 100 a day)
  }
  return out;
}
/** offFor(id) from a withheld truth report: the row's code, or the other group's for a product that has no row. */
function offOf(tg) {
  if (!tg || !tg.gate) return null;
  const by = new Map(tg.rows.map((x) => [String(x.id), x])), other = off(tg.gate.now && tg.gate.now.other);
  return (id) => { const x = by.get(String(id)); return x ? x.withheld || null : other; };
}

/* gate.json: the locked decisions, next to ledger.json (a side file, in backups). Only ever added to; the ledger is never touched. */
const FILE_NAME = 'gate.json';
let side = null;
const file = () => side || (side = require('./sidefile').sideFile(FILE_NAME));
/** The locked months ({} when none). */
const locked = () => { const d = file().read() || {}; return d.months || {}; };
/** Add months that closed (never replaces one). → the keys added */
function lock(add) {
  const ks = Object.keys(add || {}); if (!ks.length) return [];
  const d = file().read() || {}, months = { ...(d.months || {}) }, out = [];
  for (const k of ks) {   // a month or a group already locked is never replaced; a group locked later joins its month
    const e = { ...(months[k] || {}) }, n = { ...add[k] }, fill = n.fill || {}; delete n.fill; let f = false;
    for (const g of ['best', 'other']) if (e[g]) { delete n[g]; if (fill[g] != null && e[g].rough == null) { e[g] = { ...e[g], rough: fill[g] }; f = true; } }   // 4.11.0: only a missing ratio is added, nothing replaced
    if (!n.best && !n.other && months[k] && !f) continue;
    months[k] = { ...n, ...e, ...(n.best ? { best: n.best } : {}), ...(n.other ? { other: n.other } : {}) }; out.push(k);
  }
  if (out.length) file().write({ v: 1, months });
  return out;
}

const clear = () => { try { file().write({}); } catch { /* nothing to clear */ } };

module.exports = { NO_ID, roughOf, rangeRatio, roughs, g1Holds, LONG_CLOSURE, T, decide, plan, withhold, stripReport, offOf, readSnapshots, UNMEASURED, ROW, TOT, FILE_NAME, locked, lock, clear, all: () => file().read(), reset: () => file().reset() };

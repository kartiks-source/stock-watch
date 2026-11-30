'use strict';
/*
 * 2.0.0: the new numbers (src/truth.js, RULE.md) in the shapes the screens already read, so no page has its own sums.
 *   brand(t)            GET /api/brand: months, headline, products, best sellers now, ads
 *   period(rep, t, …)   GET /api/report: money missed for the period's full days
 *   profile(prof, t, id) the product panel: missed, stock-outs, "why this number"
 *   4.2.0 home (month first): defaultMonth, each month's list size, days to refill, the same dates of the month before, a day
 *   strip per product; home(r, …) adds the same to the build of the rows held (demo, Flow, Sheet, CSV)
 */
const agency = require('./agency');
const DAY = 864e5;
const COVER_WEEKS = 3, PUSH_A_WEEK = 1, SOON_DAYS = 7;
const r2 = (x) => Math.round(x * 100) / 100;
const sum = (a) => a.reduce((s, x) => s + x, 0);
const nameOf = (x) => x.variant ? `${x.name} · ${x.variant}` : x.name;
const pct = (a, b) => (b > 0 ? r2(a / b * 100) : 0);

/** The report's day keys, once per report. */
const KEYS = new WeakMap(), DAILY = new WeakMap(), DAILY_BEST = new WeakMap();
function keysOf(t) {
  let k = KEYS.get(t); if (!k) { k = { list: [], at: new Map() }; for (let d = t.span.from; d <= t.span.to; d = agency.keyPlus(d, 1)) { k.at.set(d, k.list.length); k.list.push(d); } KEYS.set(t, k); }
  return k;
}
/** Day keys a row was empty (half days too) in from..to. */
function emptyDays(t, x, from, to) {
  const { list, at } = keysOf(t), out = [], s = x.strip || '', a = at.has(from) ? at.get(from) : from < t.span.from ? 0 : list.length, b = Math.min(s.length, at.has(to) ? at.get(to) + 1 : to > t.span.to ? list.length : 0);
  for (let i = a; i < b; i++) if (s[i] === '0' || s[i] === '1') out.push([list[i], s[i] === '0' ? 1 : 0.5]);
  return out;
}
/** [money, pieces] missed per day of a row: each part spread over its empty days up to the 60th. Once per report and row. */
function dailyOf(t, x, best = false) {   // 4.2.0: best = only the months it was on that quarter's best-seller list
  const W = best ? DAILY_BEST : DAILY; let m = W.get(x); if (m) return m; m = new Map();
  for (const mo of t.months) for (const p of (x.months[mo.key] && (!best || x.months[mo.key].best) ? x.months[mo.key] : { parts: [] }).parts) {
    if (!(p.lost > 0)) continue;
    const limit = Date.parse(p.start) + 60 * DAY, ds = emptyDays(t, x, p.from, p.to).filter((z) => Date.parse(z[0]) < limit), all = sum(ds.map((z) => z[1])); if (!(all > 0)) continue;
    for (const [k, w] of ds) { const z = m.get(k) || [0, 0]; m.set(k, [z[0] + p.lost * w / all, z[1] + p.units * w / all]); }
  }
  W.set(x, m); return m;
}
const WHY = { gate: 'missed sales can’t be measured for this group yet', unsure: 'Shopify’s stock record doesn’t add up, or it sells at 0', gift: 'a gift line', 'started-empty': 'already empty when our record begins', 'few-sales': 'it sold fewer than 3 in its days in stock before, too few to estimate', 'few-days': 'fewer than 60 days in stock in the 90 days before (best sellers: in the 12 months before)' };
/** 4.2.0: why a month carries no ₹, in a few words for the home page's grey line */
const WHY_SHORT = { gate: 'can’t measure yet', later: 'out 60+ days', 'few-days': 'too little history', 'few-sales': 'too few sales', 'started-empty': 'empty when our record began', gift: 'gift line', unsure: 'stock record doesn’t add up', sib: 'another size was in stock' };

/* ---------- 4.2.0: the home page, month first ---------- */
const GRACE = 3;   // a month closes 3 days after it ends (src/truth.js GRACE)
const monthBack = (m, n = 1) => new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7) - 1 - n, 1)).toISOString().slice(0, 7);
const lastDayOf = (m) => new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 0)).toISOString().slice(0, 10);
/** The month the home page opens on: this month so far; on its first 3 days, last month (it is not closed yet). keys = months held. */
function defaultMonth(today, keys) {
  if (!keys || !keys.length) return null;
  const m = String(today || '').slice(0, 7), prev = m ? monthBack(m) : null;
  if (m && +today.slice(8, 10) <= GRACE && keys.includes(prev)) return prev;
  return keys.includes(m) ? m : keys[keys.length - 1];
}
const median = (a) => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y), h = s.length >> 1; return r2(s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2); };
/** The dates of the month before to compare with: the same days so far for a month still open, else the whole month. */
function prevRange(m, p) {
  if (!p || p.from > `${p.key}-01` || m.from > `${m.key}-01`) return null;   // a month held in part (the first of the record): nothing fair to compare
  if (m.closed || m.to === lastDayOf(m.key)) return { from: p.from, to: p.to, whole: true };   // a whole month: the whole month before
  const to = `${p.key}-${String(Math.min(+m.to.slice(8, 10), +lastDayOf(p.key).slice(8, 10))).padStart(2, '0')}`, end = to < p.to ? to : p.to;
  if (end < p.from) return null;
  return { from: p.from, to: end, whole: end === lastDayOf(p.key) };
}
/** Days to refill: the median empty days of the stock-outs that came back in each month. ends = [[last day, empty days]]. */
function refills(months, list) {
  const at = new Map(months.map((m) => [m.key, { best: [], all: [] }]));
  for (const { ends, best } of list) for (const [k, e] of ends || []) { const z = at.get(k.slice(0, 7)); if (!z) continue; z.all.push(e); if (best(k.slice(0, 7))) z.best.push(e); }
  for (const m of months) { const z = at.get(m.key); for (const k of ['best', 'all']) Object.assign(m[k], { refill: median(z[k]), refills: z[k].length }); }
  const every = (k) => [...at.values()].flatMap((z) => z[k]);
  return { best: { refill: median(every('best')), refills: every('best').length }, all: { refill: median(every('all')), refills: every('all').length } };   // the 12 months
}
/** ₹ a day a row that is out now keeps missing (0 when it carries no ₹, or it has been out over 60 days). */
function costNow(t, x) {
  if (x.withheld) return null;   // 4.9.0 (§36): its group can't be measured yet: no ₹ a day
  if (!x.out) return 0;
  const m = t.months[t.months.length - 1], c = x.months[m.key], p = c && c.parts[c.parts.length - 1];
  return p && p.lost > 0 && p.to === m.to && Date.parse(m.to) - Date.parse(p.start) < 59 * DAY ? Math.round(p.perDay * p.price) : 0;   // the same ₹ a day as its money (4.5: no trim)
}
function cell(t, x, m) {
  const c = x.months[m.key]; if (!c) return null;
  const ds = emptyDays(t, x, m.from, m.to), keys = ds.map((z) => z[0]), no = [...new Set(c.parts.map((p) => p.no).filter(Boolean))], units = sum(c.parts.map((p) => p.units || 0));
  const why = [...new Set(c.parts.filter((p) => !(p.lost > 0)).map((p) => p.no || (p.later > 0 ? 'later' : p.sib > 0 ? 'sib' : null)).filter(Boolean))];
  return { daysOut: c.empty, dates: keys, range: agency.ranges(keys), units: r2(units), countedUnits: r2(units), moneyDays: sum(c.parts.map((p) => p.first || 0)), countedDays: r2(sum(c.parts.filter((p) => p.lost > 0).map((p) => p.counted || 0))), lost: c.withheld && !(c.lost > 0) ? null : c.lost, counted: c.withheld && !(c.lost > 0) ? null : c.lost, ...(c.roughLost != null ? { roughLost: c.roughLost } : {}), ...(c.withheld ? { withheld: c.withheld } : {}), best: c.best, rank: c.rank ?? null, later: c.later || 0, ...(no.length ? { no: no.map((k) => WHY[k] || k).join(', ') } : {}), ...(why.length ? { why } : {}) };
}

function products(t) {
  const tot = sum(t.rows.map((x) => Math.max(0, x.sold)));
  return t.rows.map((x) => {
    const months = {}; for (const m of t.months) { const c = cell(t, x, m); if (c) months[m.key] = c; }
    const v = x.speed ? x.speed.perDay : 0, vn = x.speed ? x.speed.now : 0;
    return { productId: x.productId, variantId: x.id, ids: [x.id], name: nameOf(x), sku: x.sku, variants: 1, best: x.best, rank: x.rank, ...(x.active ? {} : { inactive: true }),
      sold: x.sold, units: x.pieces, share: pct(x.sold, tot), price: x.price || 0, pace: { perDay: r2(v), now: r2(vn), units: x.speed ? x.speed.units : 0, inDays: x.speed ? x.speed.days : 0 }, variantPace: { [x.id]: vn }, could: x.sold + (x.lost || 0), outFrom: { [x.id]: x.out ? x.since || t.span.held : null },
      months, times: x.rough && x.closures ? x.closures.length : x.times, monthsOut: Object.keys(months).length, lost: x.lost || 0, counted: x.lost || 0, lostBest: x.lostBest || 0, low: x.low, high: x.high, later: x.later || 0, daysOut: x.empty, stockNow: Math.max(0, x.stock), ...(x.unsure ? { unsure: 1 } : {}), stockSeen: x.stockSeen, seen: x.seen, ...(x.withheld ? { withheld: x.withheld, lost: null, counted: null, lostBest: null, could: null, later: null, low: null, high: null } : {}),   // 4.8.0 (§35); 4.9.0 (§36): no ₹ while its group can't be measured
      ...(x.roughLost != null ? { roughLost: x.roughLost } : {}),   // 4.11.0 (ADR-0021): the engine's ₹ for a G1-blocked product, shown grey, never summed
      image: x.image, adminUrl: x.adminUrl, webUrl: x.webUrl, life: x.life, ...(x.empty > 0 || x.out ? { strip: x.strip, outNow: !!x.out, since: x.since || null } : {}) };
  });
}

function brand(t, { stockOf = null, today = null, waitingOf = null, moreOf = null } = {}) {   // 4.9.0: waitingOf(id) = pieces waiting for stock (src/shopify.js waitingOf)
  if (!t.ok || t.ready === false) return { ok: false, reason: t.reason || 'short' };
  const label = agency.monthLabel;
  /* 4.8.0 (§35): best sellers whose stock-outs Shopify's log can't show (set to keep selling, or the count not kept) */
  const blind = new Set(t.rows.filter((x) => x.stockSeen === 'always' || x.stockSeen === 'unseen').map((x) => x.id)), cant = (ids) => [...ids].filter((id) => blind.has(id)).length;
  const months = t.months.map((m) => {
    const of = (k, sold) => ({ lost: m[k].lost, low: m[k].low, high: m[k].high, n: m[k].n, later: m[k].later, out: m[k].rows, ran: m[k].ran, daysOut: m[k].empty, noMoney: m[k].noMoney, sold, pct: pct(m[k].lost, sold), late: 0, est: 0, nr: 0, apart: 0, total: m[k].lost, units: 0 });
    const best = of('best', m.bestSold), all = of('all', m.sold);
    for (const [k, z] of [['best', best], ['all', all]]) if (m[k].withheld) Object.assign(z, { lost: null, total: null, later: null, pct: null, withheld: m[k].withheld });   // 4.9.0 (§36)
    return { key: m.key, label: label(m.key), from: m.from, to: m.to, days: m.days, sold: m.sold, units: m.pieces, closed: m.closed, listN: m.listN, cantSee: m.ids ? cant(m.ids.keys()) : 0, best, all, lost: best.lost, pct: best.pct, bestOut: best.out, daysOut: best.daysOut, ...(m.rough ? { rough: m.rough } : {}) };   // 4.11.0: rough range, apart
  });
  /* 4.2.0: each month beside the same dates of the month before (₹ from the per-day split, so any dates add up), days to refill */
  months.forEach((M, i) => {
    const P = t.months[i - 1], r = prevRange(t.months[i], P); if (!r) return;
    const z = { best: { lost: 0, empty: 0 }, all: { lost: 0, empty: 0 } };
    if (r.whole) for (const k of ['best', 'all']) Object.assign(z[k], { lost: P[k].lost, empty: P[k].empty });
    else for (const x of t.rows) { const c = x.months[P.key]; if (!c) continue; const b = between(t, x, r.from, r.to); for (const k of c.best ? ['best', 'all'] : ['all']) { z[k].lost += b.lost; z[k].empty += b.empty; } }
    for (const k of ['best', 'all']) { z[k].lost = Math.round(z[k].lost); z[k].empty = r2(z[k].empty); }
    M.prev = { key: P.key, from: r.from, to: r.to, whole: r.whole, ...z };
  });
  const yr = refills(months, t.rows.map((x) => ({ ends: x.ends, best: (m) => !!(x.months[m] && x.months[m].best) })));
  const y = t.year, ps = products(t);
  const head = (k, o) => ({ lost: y[k].lost, low: y[k].low, high: y[k].high, later: y[k].later, could: y[k].could, open: y[k].open, noMoney: y[k].noMoney, daysOut: y[k].empty, late: 0, est: 0, nr: 0, apart: 0, total: y[k].lost, ...o, pct: y[k].lost == null ? null : pct(y[k].lost, o.sold), ...(y[k].withheld ? { withheld: y[k].withheld, part: !!y[k].part } : {}) });
  const headline = { from: t.span.from, through: t.span.to, sold: y.sold, lost: y.best.lost, daysOut: y.best.empty, bestsellers: y.bestN, bestRanOut: y.bestRan, cantSee: cant(new Set(t.months.flatMap((m) => (m.ids ? [...m.ids.keys()] : [])))), unsure: 0, best: head('best', { products: y.bestN, ranOut: y.bestRan, sold: y.bestSold }), all: head('all', { products: ps.length, ranOut: y.allRan, sold: y.sold }) };
  for (const k of ['best', 'all']) Object.assign(headline[k], yr[k]);
  if (y.rough) headline.rough = y.rough;   // 4.11.0
  const last = months[months.length - 1];
  const now = t.rows.map((x, i) => ({ x, p: ps[i] })).filter(({ x }) => x.active).map(({ x, p }) => {
    const c = p.months[last.key];
    const live = stockOf ? stockOf(x.id) : null;
    return { ...p, months: undefined, id: x.id, out: x.out, outVariants: x.out ? 1 : 0, variantsLive: 1, outSince: null, outFromDay: x.out ? x.since || t.span.held : null, stock: live != null ? live : Math.max(0, x.stock), daysOutMonth: c ? c.daysOut : 0, rangeMonth: c ? c.range : '', lostMonth: c ? c.lost : 0, unitsMonth: c ? c.units : 0, missedMonthAll: c ? c.lost : 0, moneyDaysMonth: c ? c.moneyDays : 0, no: c ? c.no : null, costPerDay: costNow(t, x), ...(x.withheld ? { lostMonth: null, missedMonthAll: null, unitsMonth: null } : {}), ...(waitingOf && waitingOf(x.id) > 0 ? { waiting: waitingOf(x.id), ...(moreOf && moreOf(x.id) ? { waitingMore: true } : {}) } : {}) };
  }).sort((a, b) => (b.out - a.out) || (b.lostMonth - a.lostMonth) || (b.sold - a.sold));
  const keys = months.map((m) => m.key);
  return { ok: true, rule: t.rule, ...(t.gate ? { gate: gateOut(t) } : {}), home: { defaultMonth: defaultMonth(today || t.span.to, keys), today, stripFrom: t.span.from }, span: { from: t.span.from, through: t.span.to, days: sum(t.months.map((m) => m.days)) }, window: { from: t.span.from, through: t.span.to }, asOf: { through: t.span.to }, settings: { bestShare: 0.8, paceMonths: 0 }, months, headline, products: ps, proof: t.proof, score: t.score, bestList: t.best, countsNow: t.now,
    now: now.filter((p) => p.best), nowAll: now.filter((p) => !p.best), ads: ads(now) };
}

/**
 * 4.2.0: the same home fields on the build of the rows held (src/agency.js build: demo, Flow, Sheet, CSV). Mutates r. That build
 * has no per-part ₹, so for some dates of a month its ₹ is spread evenly over the month's empty days. details = build's per-variant days.
 */
function home(r, details = {}, today = null) {
  if (!r || !r.ok) return r;
  const ms = r.months.filter((m) => m.days), from = ms.length ? ms[0].from : r.span.from, to = r.span.through, keys = [];
  for (let k = from; k <= to; k = agency.keyPlus(k, 1)) keys.push(k);
  const at = new Map(keys.map((k, i) => [k, i]));
  for (const p of r.products) {
    if (!(p.daysOut > 0)) continue;
    const vs = (p.ids || [p.variantId]).map((id) => details[id]).filter((v) => v && v.pace && v.pace.perDay > 0), out = new Map();
    for (const v of vs) for (const x of v.list || []) if (at.has(x.k)) out.set(x.k, Math.max(out.get(x.k) ?? 0, 1 - x.inF));
    const st = keys.map((k) => (!out.has(k) ? '-' : out.get(k) >= 1 ? '0' : out.get(k) > 0 ? '1' : '2')).join('');
    const ends = []; let last = null;
    for (let i = 0; i < st.length; i++) {
      if (st[i] !== '0' && st[i] !== '1') continue;
      let b = i, e = 0; while (b + 1 < st.length && (st[b + 1] === '0' || st[b + 1] === '1')) b++;
      for (let j = i; j <= b; j++) e += st[j] === '0' ? 1 : 0.5;
      if (st[b + 1] === '2' && i > 0 && st[i - 1] !== '-') ends.push([st[b] === '0' ? keys[b + 1] : keys[b], e]);   // filed under the day it came back
      last = { a: i, b }; i = b;
    }
    const now = !!last && last.b === st.length - 1 && st[st.length - 1] === '0';
    Object.assign(p, { strip: st, ends, outNow: now, since: now && last.a > 0 ? keys[last.a] : null });
  }
  const closed = (m) => (m.closed != null ? m.closed : to >= agency.keyPlus(lastDayOf(m.key), GRACE));
  ms.forEach((M, i) => {
    M.listN = r.headline.bestsellers; M.closed = closed(M);
    const P = ms[i - 1], rg = prevRange(M, P); if (!rg) return;
    const z = { best: { lost: 0, empty: 0 }, all: { lost: 0, empty: 0 } };
    if (rg.whole) for (const k of ['best', 'all']) Object.assign(z[k], { lost: P[k].lost, empty: P[k].daysOut });
    else for (const p of r.products) {
      const c = p.months && p.months[P.key]; if (!c || !p.strip) continue;
      let e = 0; const a = at.get(rg.from) ?? 0, b = at.get(rg.to) ?? -1; for (let j = a; j <= b; j++) e += p.strip[j] === '0' ? 1 : p.strip[j] === '1' ? 0.5 : 0;
      const n = (c.dates || []).filter((k) => k >= rg.from && k <= rg.to).length, lost = c.dates && c.dates.length ? (c.counted ?? c.lost) * n / c.dates.length : 0;
      for (const k of p.best ? ['best', 'all'] : ['all']) { z[k].lost += lost; z[k].empty += e; }
    }
    for (const k of ['best', 'all']) { z[k].lost = Math.round(z[k].lost); z[k].empty = r2(z[k].empty); }
    M.prev = { key: P.key, from: rg.from, to: rg.to, whole: rg.whole, ...z };
  });
  const yr = refills(ms, r.products.map((p) => ({ ends: p.ends, best: () => !!p.best })));
  for (const k of ['best', 'all']) if (r.headline[k]) Object.assign(r.headline[k], yr[k]);
  r.home = { defaultMonth: defaultMonth(today || to, ms.map((m) => m.key)), today, stripFrom: from };
  return r;
}

/** Ads: push what sells at least once a week and has 3+ weeks of stock; pause what can't be bought, or won't last a week. */
function ads(now) {
  const push = [], pause = [];
  for (const p of now) {
    const v = p.pace.now, wk = v * 7, row = { outFromDay: p.outFromDay, id: p.id, variantId: p.variantId, name: p.name, sku: p.sku, image: p.image, adminUrl: p.adminUrl, webUrl: p.webUrl, best: p.best, stock: p.stock, pace: v, price: p.price, perDayValue: p.withheld ? null : Math.round(v * p.price), ...(p.withheld ? { withheld: p.withheld } : {}), coverWeeks: wk > 0 ? r2(p.stock / wk) : null, daysLeft: v > 0 ? r2(p.stock / v) : null, costPerDay: p.costPerDay };
    if (p.out ? p.best || wk >= PUSH_A_WEEK : wk >= PUSH_A_WEEK && p.stock / v < SOON_DAYS) pause.push(row);
    else if (!p.out && wk >= PUSH_A_WEEK && row.coverWeeks >= COVER_WEEKS) push.push(row);
  }
  push.sort((a, b) => b.perDayValue - a.perDayValue); pause.sort((a, b) => (b.best - a.best) || b.perDayValue - a.perDayValue);
  return { push, pause, keep: [], coverDays: COVER_WEEKS * 7 };
}

/** ₹ and days missed by one row on the full days from..to (both in), day by day, so a period and a month can't disagree. */
function between(t, x, from, to, best = false) {
  let lost = 0, units = 0; for (const [k, [a, b]] of dailyOf(t, x, best)) if (k >= from && k <= to) { lost += a; units += b; }
  return { lost, units, empty: sum(emptyDays(t, x, from, to).map((z) => z[1])) };
}
/** 4.9.0 (§36): what the screens say about the gate: each group now ({ show, code, reason }), and each month's codes. */
function gateOut(t) {
  const g = t.gate; return { now: g.now, ...(g.mix ? { mix: g.mix } : {}), months: Object.fromEntries(Object.entries(g.months).map(([k, d]) => [k, { best: d.best.show ? null : d.best.code, other: d.other.show ? null : d.other.code, ...(d.other.show ? {} : { otherWhy: d.other.reason || null }) }])) };
}
/** The period report with its money from the one rule. Mutates and returns rep. */
/* 4.8.0 (LOGIC §35): set to keep selling at 0 now: no in-stock pace (its days are left out of the speed), so its plain 12-month average, never "No sales lately" */
const keeps = (x) => x.stockSeen === 'always' || !!x.always;
const avgOf = (t, x) => { const days = sum(t.months.map((m) => m.days)); return days > 0 ? Math.max(0, x.pieces) / days : 0; };   // pieces a day over the 12 months
function keepsWhy(t, x) {
  const a = avgOf(t, x);
  return `Keeps selling at 0 in Shopify · sells about ${a >= 1 ? Math.round(a) : Math.round(a * 10) / 10} a day (12-month average)`;
}
function period(rep, t, { from, to, y = null, only = false, bestSet = null }) {   // 4.2.0: bestSet = the best-seller lists of the period's months (Best sellers scope)
  if (!rep || !t.ok || t.ready === false) return rep;
  const pause = new Set(brand(t).ads.pause.map((p) => p.id)), sl = (y && y.sales) || null;
  const soldOf = (m) => { let u = 0, v = 0; for (const [k, x] of Object.entries(m || {})) if (k >= from && k <= to) { u += Number(x[0]) || 0; v += Number(x[1]) || 0; } return [u, v]; };
  const by = new Map(t.rows.map((x) => [x.id, x])); let L = 0, N = 0;
  for (const list of [rep.products || [], rep.reorder || []]) for (const p of list) {
    const x = by.get(String(p.id)), b = x ? between(t, x, from, to, !!only) : { lost: 0, units: 0, empty: 0 }, lost = Math.round(b.lost);
    Object.assign(p, { lost, lostCounted: lost, lostEstimate: 0, lostNotRestocked: 0, lostAllocation: 0, lostOver30: 0, lostProfit: p.lostProfit == null ? p.lostProfit : 0, unitsLost: r2(b.units), lostPct: lost > 0 ? r2(lost / (lost + p.sold) * 100) : 0, daysEmpty: b.empty, costPerDay: x ? costNow(t, x) : 0, ...(x && x.out ? { outSinceDay: x.since } : {}) });
    if (sl) { const [u, v] = soldOf(sl.by[p.id]); p.sold = Math.round(v); p.unitsSold = u; p.lostPct = lost > 0 && lost + v > 0 ? r2(lost / (lost + v) * 100) : 0; }   // Shopify's sales report, full days
    if (x && p.status !== 'Inactive') {   // one speed and one "out now" everywhere
      const v = x.speed ? x.speed.now : 0, out = p.stock != null && p.stock <= 0 && !x.always, vs = keeps(x) ? avgOf(t, x) : v;   // vs: the speed the status uses (keep selling: its 12-month average, §35)
      Object.assign(p, { perDay: r2(x.speed ? x.speed.perDay : 0), daysLeft: p.stock == null ? null : out ? 0 : v > 0 ? Math.round(p.stock / v * 10) / 10 : null, status: out ? 'Out now' : vs > 0 && p.stock / vs < SOON_DAYS ? 'Critical' : vs > 0 ? 'OK' : 'Slow seller', mkt: pause.has(x.id) ? 'pause' : null, abc: (bestSet ? bestSet.has(x.id) : x.best) ? 'A' : p.abc === 'A' ? 'B' : p.abc,
        why: out ? (x.since ? `Out since ${agency.ranges([x.since])}` : x.out ? 'Out since before our record' : 'Out since today') : keeps(x) ? keepsWhy(t, x) : v > 0 ? `About ${Math.round(p.stock / v)} days of stock` : 'No sales lately', ...(keeps(x) && !out ? { keepsWhy: keepsWhy(t, x) } : {}) });   // keepsWhy: the drawer's line keeps it (helpers.enrichDetail)
    }
    Object.assign(p, { trendPct: null, trendCall: null, trendNew: false, confidence: null, lossPace: null });
    if (list === rep.products) { L += lost; if (lost > 0) N++; }
  }
  const T = rep.totals || {}; Object.assign(T, { lost: L, lostAll: L, lostEstimate: 0, lostNotRestocked: 0, lostAllocation: 0, lostEstimateProducts: 0, lostNotRestockedProducts: 0, lostAllocationProducts: 0, lostProducts: N, lostPct: T.sold + L > 0 ? r2(L / (T.sold + L) * 100) : 0, stillOutPerDay: sum((rep.products || []).map((p) => p.costPerDay || 0)), stillOutPerDayApart: 0, ...(T.lostProfit != null ? { lostProfit: 0 } : {}) });
  if (sl) { const [u, v] = only ? [sum(rep.products.map((p) => p.unitsSold || 0)), sum(rep.products.map((p) => p.sold || 0))] : soldOf(sl.all); Object.assign(T, { sold: Math.round(v), unitsSold: u }); }
  if (T.sold + L > 0) T.lostPct = r2(L / (T.sold + L) * 100);
  const perDay = new Map(); for (const x of t.rows) if (!only || (bestSet ? bestSet.has(x.id) : x.best)) for (const [k, z] of dailyOf(t, x, !!only)) perDay.set(k, (perDay.get(k) || 0) + z[0]);
  if (rep.daily) rep.daily = rep.daily.filter((d) => !d.day || d.day <= to);   // 4.2.0: a Custom period / Last month ends on its own last day, so the days add up to the total
  for (const d of rep.daily || []) { const v = perDay.get(d.day) || 0; d.lost = Math.round(v); if (sl) { const [u, w] = [Number((sl.all[d.day] || [])[0]) || 0, Number((sl.all[d.day] || [])[1]) || 0]; if (d.day <= to) { d.sold = Math.round(w); d.units = u; } } }
  for (const s of rep.stockouts || []) { s.lost = 0; s.lostCounted = 0; }
  if (rep.yesterday) rep.yesterday.lost = Math.round(perDay.get(rep.yesterday.day) || 0);
  if (rep.yesterday && sl && sl.all[rep.yesterday.day]) rep.yesterday.sold = Math.round(sl.all[rep.yesterday.day][1]);
  rep.rule = t.rule; rep.moneyThrough = to;
  return rep;
}

/** The panel: the old profile's sales, price and stock parts, with money, stock-outs and the working from the one rule. */
function profile(prof, t, id) {
  const x = t.ok && t.ready !== false ? t.rows.find((r) => r.id === String(id)) : null;
  if (!prof || !prof.ok || !x) return prof;
  if (x.stockSeen) Object.assign(prof, { stockSeen: x.stockSeen, seen: x.seen });   // 4.8.0 (§35): the brand page's label, the same 12 months
  const gaps = new Map();
  for (const m of t.months) for (const p of (x.months[m.key] || { parts: [] }).parts) { const g = gaps.get(p.start) || { start: p.start, from: p.from, to: p.to, days: 0, lost: 0, later: 0, parts: [], best: !!p.best }; g.to = p.to; g.days += p.empty; g.parts.push({ ...p, month: m.key, closed: m.closed }); g.lost += p.lost || 0; g.later += p.laterLost || 0; gaps.set(p.start, g); }
  const list = [...gaps.values()].sort((a, b) => a.start < b.start ? -1 : 1);
  const blank = !!x.withheld;   // 4.9.0 (§36): its group can't be measured now: no ₹ and nothing to work one out (pace, price used, pieces missed)
  if (blank) {
    if (t.gate) prof.withheld = { code: x.withheld, reason: (t.gate.now[x.best ? 'best' : 'other'] || {}).reason || null };
    if (x.rough) prof.rough = x.rough;   // 4.10.0 (§37): the drawer only, never summed
    for (const g of list) { g.lost = null; g.later = null; g.parts = g.parts.map((p) => (p.no && p.no !== 'gate' ? p : { month: p.month, closed: p.closed, start: p.start, from: p.from, to: p.to, empty: p.empty, first: p.first, later: p.later, sib: p.sib, ...(p.best ? { best: 1 } : {}), no: 'gate', withheld: x.withheld, lost: null })); }
  }
  if (blank && x.rough && Array.isArray(x.closures)) {   // 4.10.0 (§37): Why this number lists the page's closures, the same count as everywhere in the drawer
    const at = new Map(); x.closures.forEach((c, i) => c.starts.forEach((k) => at.set(k, i)));
    const merged = []; for (const g of list) { const i = at.get(g.start), last = merged[merged.length - 1]; if (i != null && last && last.ci === i) { last.to = g.to; last.days += g.days; last.parts.push(...g.parts); } else merged.push({ ...g, ci: i }); }
    list.length = 0; list.push(...merged.map(({ ci: _c, ...g }) => g));
  }
  const longest = list.slice().sort((a, b) => b.days - a.days)[0];
  for (const m of prof.months) {
    const M = t.months.find((z) => z.key === m.key), c = M ? cell(t, x, M) : null;
    Object.assign(m, blank ? { missed: null, missedUnits: null, apart: 0, later: null, daysOut: c ? c.daysOut : 0, no: c ? WHY.gate : null, ...(x.rough && x.rough.months && x.rough.months[m.key] > 0 ? { rough: x.rough.months[m.key] } : x.rough && x.rough.why && x.rough.why[m.key] ? { roughWhy: x.rough.why[m.key] } : {}) } : { missed: c ? (c.withheld && !(c.lost > 0) ? null : c.lost) : 0, missedUnits: c ? c.units : 0, apart: 0, later: c ? c.later : 0, daysOut: c ? c.daysOut : 0, no: c ? c.no || null : null });
  }
  const cal = []; let k0 = t.span.from; for (const c of x.strip) { if (c !== '-') cal.push([k0, c === '2' ? 1 : c === '1' ? 0.5 : 0]); k0 = agency.keyPlus(k0, 1); }
  const inD = sum(cal.map((z) => z[1]));
  Object.assign(prof, { calendar: cal, inStock: { days: r2(inD), of: cal.length, pct: cal.length ? Math.round(inD / cal.length * 100) : null }, best: x.best, rank: x.rank ? { n: x.rank, of: t.best.n, list: true } : null, season: null,
    pace: { ...prof.pace, perDay: x.speed ? r2(x.speed.perDay) : 0, perWeek: x.speed ? r2(x.speed.perDay * 7) : 0, perMonth: x.speed ? r2(x.speed.perDay * 30.4) : 0, sixMonths: x.speed ? r2(x.speed.perDay) : 0, basis: 'rule', speed: x.speed },
    outs: { times: x.rough && x.closures ? x.closures.length : x.times, ...(x.rough && x.closures ? { closures: x.closures.length, merged: x.times - x.closures.length } : {}), days: r2(x.empty), longest: longest ? { from: longest.from, to: longest.to, days: r2(longest.days) } : null, open: x.out, since: x.since },
    could: blank ? null : x.sold + (x.lost || 0), missed: blank ? { value: null, units: null, apart: 0, low: null, high: null, later: null } : { value: x.lost || 0, units: r2(sum(prof.months.map((m) => m.missedUnits))), apart: 0, low: x.low ?? null, high: x.high ?? null, later: x.later || 0 },
    work: { rule: t.rule, best: x.best, gaps: list, proof: x.best ? t.proof.best : t.proof.other, why: WHY } });
  return prof;
}

module.exports = { brand, ads, products, period, between, profile, emptyDays, costNow, WHY, WHY_SHORT, home, defaultMonth, prevRange, median, GRACE };

'use strict';
/*
 * 4.10.0 (LOGIC.md §38, ADR-0020): stock alerts for the agency, from data the tool already reads (no extra Shopify reads).
 *   watched   a product (its sizes and colours together) with a variant on this quarter's best-seller list, or in the top 20 by net ₹
 *             over the last 14 store days; it stays watched until its sold-out spell ends
 *   A3 sold out      Shopify says no option can be bought (availableForSale on every variant false; keep-selling and untracked count
 *                    as buyable), the product active and published. First seen on a good pull. Sent at once, held 22:00–08:00.
 *   A6 back          a sold-out product can be bought again on 2 good pulls at least 60 minutes apart; "N of M options for sale".
 *   A5 orders waiting  pieces ordered, waiting for stock (4.9.0, stop-at-0 only): new ones in the 9 am message, a count of the rest
 *   A1 running low   the variants making at least half the product's pieces have 14 days of stock or less at their own pace,
 *                    only where Shopify's count can be trusted (4.8.0 'ok'): the 9 am message
 *   A7 long sold-out a product ranked 1–10 on the best-seller list on the day it sold out, sold out 7 days, 14 days, then every 30
 * The sold-out state reads Shopify's own "can be bought" from the pull (never the engine's out flag or the count), so a sale on a
 * closed day can't make a product look back. Archived or unpublished products leave the list quietly.
 * State per store in alerts.json (a side file): what is open, what is queued, what was sent (log, 30 days). A product, alert type
 * and the store day its spell began are one event: it is sent once. An entry is marked as sending before the POST, so a crash can
 * drop one, never repeat it. A failed post gets 3 tries in all: at once, an hour later, then 4 hours after that (about 5 hours; the 22:00–08:00 hold can push one to the morning), each rechecked first; then marked failed and shown.
 * The first run (no alerts.json: a new store, a first deploy, after Clear) records what is open without alerting, and queues one
 * summary per store. Delivery: the Alerts list at the top of Out now, and STOCK_ALERT_WEBHOOK_URL (off when not set): one batched POST
 * per store per send, { app, kind: 'stock', at, storeId, store, alerts: [{ type, role, product, productId, text }], text }.
 */
const TZ = require('./tz');
const FILE_NAME = 'alerts.json';
const HOLD = [22, 8], MORNING = 9, LOW_DAYS = 14, TOP = 20, TOP_DAYS = 14, BACK_GAP = 60 * 60e3, LONG_RANK = 10, TRIES = 3, KEEP_DAYS = 30;
const TYPES = { A3: 'sold_out', A6: 'back', A5: 'orders_waiting', A1: 'running_low', A7: 'long_sold_out', S: 'summary' };
const ROLE = { A3: 'media buyer', A6: 'media buyer', A7: 'account manager', A5: 'account manager', A1: 'account manager', S: 'account manager' };
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dayLabel = (k) => (k ? `${+k.slice(8, 10)} ${MON[+k.slice(5, 7) - 1]}` : '');
const ADS_LINE = 'Sold-out pages: ads pointing at them lead to a page that can’t be bought.';
const DAY = 864e5;
const keyPlus = (k, n) => new Date(Date.parse(`${k}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY);
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

let side = null;
const file = () => side || (side = require('./sidefile').sideFile(FILE_NAME));

/* ---------- what each pull says, per product (pure) ---------- */
/**
 * snapshot({ catalog, sellable, rows, bestIds, ranks, sales14 }) → Map productId → { pid, name, watched, active, options, buyable,
 * soldOut, waiting, waitingMore, low, rank }. catalog = the pull's catalog (src/shopify.js diffStock); sellable = { variantId:
 * availableForSale } from the same pull; rows = the truth report's rows (stockSeen, pieces, speed); bestIds = the variant IDs on this
 * quarter's list, ranks = { variantId: rank }; sales14 = { variantId: net ₹ over the last 14 store days }.
 */
function snapshot({ catalog = {}, sellable = {}, rows = [], bestIds = new Set(), ranks = {}, sales14 = {} } = {}) {
  const byRow = new Map(rows.map((x) => [String(x.id), x])), P = new Map();
  for (const [id, c] of Object.entries(catalog)) {
    if (!c) continue;
    const pid = String(c.productId || id), p = P.get(pid) || { pid, name: c.product || '', vars: [], best: false, rank: null, rupees: 0 };
    p.vars.push({ id, c }); p.rupees += +sales14[id] || 0;
    if (bestIds.has(id)) { p.best = true; const r = ranks[id]; if (r && (p.rank == null || r < p.rank)) p.rank = r; }
    P.set(pid, p);
  }
  const top = new Set([...P.values()].filter((p) => p.rupees > 0).sort((a, b) => b.rupees - a.rupees || (a.pid < b.pid ? -1 : 1)).slice(0, TOP).map((p) => p.pid));
  const out = new Map();
  for (const p of P.values()) {
    const live = p.vars.filter(({ c }) => c.status !== 'DELETED');
    const active = live.some(({ c }) => (c.status || 'ACTIVE') === 'ACTIVE' && c.published !== false);
    const buy = ({ id, c }) => c.oversell || c.tracked === false || sellable[id] !== false;   // keep-selling and untracked can always be bought
    const opts = live.filter(({ c }) => (c.status || 'ACTIVE') === 'ACTIVE'), buyable = opts.filter(buy).length;
    const waiting = live.reduce((s, { c }) => s + (!c.oversell && +c.waiting > 0 ? +c.waiting : 0), 0), waitingMore = live.some(({ c }) => c.moreLocations && +c.waiting > 0);
    /* running low: the variants making at least half its pieces, each trusted, in stock, with ≤ 14 days left at its own pace */
    const vs = live.map(({ id, c }) => ({ c, x: byRow.get(id) })).filter((v) => v.x && v.x.pieces > 0).sort((a, b) => b.x.pieces - a.x.pieces);
    const all = vs.reduce((s, v) => s + v.x.pieces, 0); let cum = 0; const core = [];
    for (const v of vs) { if (cum >= all / 2) break; core.push(v); cum += v.x.pieces; }
    const left = (v) => { const pace = v.x.speed && v.x.speed.now > 0 ? v.x.speed.now : 0, st = Number(v.c.stock); return pace > 0 && st > 0 ? st / pace : null; };
    const low = core.length > 0 && core.every((v) => v.x.stockSeen === 'ok' && !v.c.oversell && left(v) != null && left(v) <= LOW_DAYS);
    const since = live.map(({ id }) => byRow.get(id)).filter((x) => x && x.out && x.since).map((x) => x.since).sort()[0] || null;   // the stock-out's real first day (the engine's), for a spell already open at the first run
    out.set(p.pid, { pid: p.pid, name: p.name, since, watched: p.best || top.has(p.pid), best: p.best, rank: p.rank, active, options: opts.length, buyable, soldOut: active && opts.length > 0 && buyable === 0, waiting, waitingMore, low, ...(low ? { lowDays: Math.max(1, Math.round(core.reduce((m, v) => Math.max(m, left(v)), 0))) } : {}) });
  }
  return out;
}

/** The long-sold-out steps (7, 14, then every 30 days) already passed after d days: on the first run they count as sent (no catch-up). */
const longStep = (i) => (i === 0 ? 7 : i === 1 ? 14 : 14 + 30 * (i - 1));
function longSteps(d) { const out = []; for (let i = 0; longStep(i) <= d; i++) out.push(longStep(i)); return out; }
/* ---------- state ---------- */
const blank = () => ({ v: 1, init: null, products: {}, queue: [], list: [], log: [], morning: null });
function load() { const d = file().read(); return d && d.v ? { ...blank(), ...d } : blank(); }
const save = (st) => file().write(st);
const clear = () => { try { file().write({}); } catch { /* nothing to clear */ } };

/* ---------- plain words (agency, never the brand's own tools) ---------- */
function textOf(a) {
  switch (a.type) {
    case 'A3': return `${a.product}: page shows sold out since ${dayLabel(a.sinceDay)}${a.best ? ' (best seller)' : ''}.`;
    case 'A6': return `${a.product}: can be bought again (${a.buyable} of ${plural(a.options, 'option')} for sale).`;
    case 'A5': return `${a.product}: ${a.more ? 'at least ' : ''}${plural(a.waiting, 'piece')} ordered, waiting for stock.`;
    case 'A1': return `${a.product}: running low, about ${a.days} days of stock left at its own pace.`;
    case 'A7': return `${a.product}: sold out for ${a.days} days (#${a.rank} best seller).`;
    default: return a.text || '';
  }
}

/**
 * After a fully good pull (never after a failed or partial one). snap = snapshot(); now = ms; zone = the store's zone.
 * Updates the state and queues alerts. → the alerts queued.
 */
function afterPull(st, snap, { now = Date.now(), zone = 0 } = {}) {
  const day = TZ.dayKey(now, zone), q = [];
  const push = (type, p, extra = {}) => { const a = { key: `${p.pid}|${type}|${extra.start || day}`, type, pid: p.pid, product: p.name, best: !!p.best, at: now, day, kind: type === 'A3' || type === 'A6' || type === 'S' ? 'now' : 'morning', status: 'queued', tries: 0, ...extra }; a.text = textOf(a); a.role = ROLE[type]; q.push(a); };
  if (!st.init) {   // the first run: what is open now is recorded, not alerted; one summary instead
    let out = 0, low = 0, wait = 0, watched = 0; const names = [];
    for (const p of snap.values()) {
      const s = st.products[p.pid] = {};
      if (p.watched) watched++;
      if (p.watched && p.soldOut) { const d0 = p.since && p.since <= day ? p.since : day; s.out = { since: p.since ? Date.parse(`${d0}T00:00:00Z`) : now, day: d0, rank: p.rank, long: longSteps(daysBetween(d0, day)) }; out++; if (names.length < 5) names.push(p.name); }   // its real start, so "sold out N days" is true
      if (p.waiting > 0) { s.waiting = day; wait++; }
      if (p.watched && p.low) { s.low = day; low++; }
    }
    st.init = now;
    push('S', { pid: '*', name: '' }, { text: `Now watching ${plural(watched, 'product')}: ${out} sold out right now${names.length ? ` (${names.join(', ')}${out > names.length ? '…' : ''})` : ''}, ${low} running low, ${wait} with pieces ordered, waiting for stock.` });
    st.queue.push(...q); return q;
  }
  for (const p of snap.values()) {
    const s = st.products[p.pid] || (st.products[p.pid] = {});
    if (s.out && !p.active) { delete s.out; delete s.back; continue; }   // archived or unpublished: leaves the list, no alert
    if (!s.out && p.watched && p.soldOut) { s.out = { since: now, day, rank: p.rank }; delete s.back; push('A3', p, { start: String(now), spell: now, sinceDay: day }); }   // one event per spell (two in a day are two)
    else if (s.out && p.soldOut) delete s.back;
    else if (s.out && !p.soldOut) {
      if (!s.back) s.back = now;
      else if (now - s.back >= BACK_GAP) { push('A6', p, { start: String(s.out.since), spell: s.out.since, buyable: p.buyable, options: p.options }); delete s.out; delete s.back; }
    }
    if (s.out && s.out.rank != null && s.out.rank <= LONG_RANK) {   // A7: day 7, day 14, then every 30 days
      const d = daysBetween(s.out.day, day), sent = s.out.long || [], next = longStep(sent.length);
      if (d >= next) { s.out.long = [...sent, next]; push('A7', p, { start: `${s.out.since}+${next}`, spell: s.out.since, days: d, rank: s.out.rank }); }
    }
    if (p.waiting > 0 && !s.waiting) { s.waiting = day; push('A5', p, { start: day, waiting: p.waiting, more: p.waitingMore }); }
    else if (!(p.waiting > 0)) delete s.waiting;
    if (p.watched && p.low && !s.low) { s.low = day; push('A1', p, { start: day, days: p.lowDays }); }
    else if (!p.low) delete s.low;
  }
  const seen = new Set(st.queue.map((a) => a.key).concat(st.list.map((a) => a.key)));
  const fresh = q.filter((a) => !seen.has(a.key));
  st.queue.push(...fresh);
  return fresh;
}

/** The pull's step (server.js, only after a fully good pull): make() → snapshot or null (no 12 months yet: nothing). → queued */
function pulled(make, { now = Date.now(), zone = 0 } = {}) {
  const snap = make(); if (!snap) return [];
  const st = load(), q = afterPull(st, snap, { now, zone }); save(st); return q;
}
/** Local hour and day in the store's zone. */
const local = (now, zone) => { const d = TZ.local(now, zone); return { h: d.getUTCHours(), m: d.getUTCMinutes(), day: d.toISOString().slice(0, 10) }; };
const held = (now, zone) => { const { h } = local(now, zone); return h >= HOLD[0] || h < HOLD[1]; };

/** Still true at release? A sold-out that is back (or a back that sold out again) by morning is listed, not sent. */
function stillTrue(st, a) {
  const s = st.products[a.pid] || {};
  if (a.type === 'A3') return !!(s.out && s.out.since === a.spell);
  if (a.type === 'A6') return !s.out;
  if (a.type === 'A5') return !!s.waiting;
  if (a.type === 'A1') return !!s.low;
  if (a.type === 'A7') return !!(s.out && s.out.since === a.spell);
  return true;
}

/**
 * Which queued alerts go out now: instant ones outside 22:00–08:00 (released at 08:00 after a recheck), the morning ones at 9 am
 * store time once a day (with a count of those still open), retries that are due. → { send: [alerts], openCounts }
 */
function due(st, now = Date.now(), zone = 0) {
  const L = local(now, zone), send = [], hold = held(now, zone), morningNow = L.h >= MORNING && st.morning !== L.day && !hold, gone = new Set();
  const ready = (a) => a.status === 'queued' || (a.status === 'retry' && a.nextTry <= now);
  const check = (a) => { if (stillTrue(st, a) && !(a.type === 'A6' && gone.has(a.spell))) return true; a.status = 'dropped'; if (a.type === 'A3') gone.add(a.spell); return false; };
  /* sold-out first: one dropped at release (back before 08:00) takes its "back" with it */
  const order = [...st.queue].sort((a, b) => (a.type === 'A3' ? 0 : 1) - (b.type === 'A3' ? 0 : 1));
  for (const a of order) {
    if (!ready(a)) continue;
    const timed = a.status === 'retry' || a.kind === 'now' ? !hold : morningNow;   // retries keep the overnight hold too
    if (!timed) continue;
    if (!check(a)) continue;   // still true? (retries are rechecked too)
    send.push(a);
  }
  st.queue = st.queue.filter((a) => a.status !== 'dropped');
  if (morningNow) st.morning = L.day;
  const open = { out: 0, low: 0, waiting: 0 };
  for (const s of Object.values(st.products)) { if (s.out) open.out++; if (s.low) open.low++; if (s.waiting) open.waiting++; }
  return { send, open, morning: morningNow };
}

/** The webhook address, or '' (off). https only (http for localhost, for tests). Never logged: only its host. */
function url() {
  const u = String(process.env.STOCK_ALERT_WEBHOOK_URL || '').trim();
  return /^https:\/\/[^\s]+$/i.test(u) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//i.test(u) ? u : '';
}
const hostOf = (u) => { try { return new URL(u).host; } catch { return ''; } };

/** The one batched message for a store. No customer data, no keys: store, product names, the alert words. */
function payload(list, { storeId, store, now = Date.now(), open = null } = {}) {
  const alerts = list.map((a) => ({ type: TYPES[a.type], role: a.role, product: a.product || null, productId: a.pid === '*' ? null : a.pid, text: a.text }));
  const more = open && (open.out || open.low || open.waiting) ? `Still open: ${open.out} sold out, ${open.low} running low, ${open.waiting} with pieces waiting.` : '';
  const ads = list.some((a) => a.type === 'A3') ? [ADS_LINE] : [];   // said once, not on every row
  return { app: 'stock-watch', kind: 'stock', at: new Date(now).toISOString(), storeId, store, alerts, text: [`Stock alerts · ${store}`, ...alerts.map((a) => `• ${a.text}`), ...ads, ...(more ? [more] : [])].join('\n') };
}

/**
 * Send what is due for the current store (inside scope.run). Marks each alert as sending (and saves) before the POST; a failed POST
 * gets 3 tries in all (at once, +1 h, +4 h more; the overnight hold and the still-true recheck apply), then 'failed'. Without the env: the alerts are listed only ('listed').
 * → { sent: n, ok } . Never throws.
 */
async function deliver({ storeId, store, now = Date.now(), zone = 0, fetchImpl = fetch } = {}) {
  let st;
  try { st = load(); } catch (e) { return { sent: 0, ok: false, error: e.message }; }
  const { send, open, morning } = due(st, now, zone);
  if (!send.length) { if (morning) save(st); return { sent: 0, ok: true }; }
  const u = url(), done = (a, status) => { a.status = status; if (status === 'sent' || status === 'listed' || status === 'failed') { st.list.push({ key: a.key, type: a.type, pid: a.pid, product: a.product, text: a.text, at: a.at, sentAt: now, status }); st.queue = st.queue.filter((z) => z !== a); } };
  if (!u) { for (const a of send) done(a, 'listed'); trim(st, now); save(st); return { sent: 0, ok: true, off: true }; }
  for (const a of send) { a.status = 'sending'; a.tries = (a.tries || 0) + 1; a.firstTry = a.firstTry || now; }
  save(st);   // marked before the POST: a crash drops an alert, never repeats one
  let ok = false, status = null, error = null;
  try {
    const r = await fetchImpl(u, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload(send, { storeId, store, now, open: morning ? open : null })), redirect: 'error', signal: AbortSignal.timeout(10000) });
    status = r.status; ok = r.ok;
  } catch (e) { error = String(e && e.message || e).slice(0, 120); }
  for (const a of send) {
    if (ok) done(a, 'sent');
    else if (a.tries >= TRIES || now - a.firstTry >= DAY) done(a, 'failed');
    else { a.status = 'retry'; a.nextTry = now + (a.tries === 1 ? 3600e3 : 4 * 3600e3); }
  }
  st.log.push({ at: now, n: send.length, host: hostOf(u), ok, ...(status != null ? { status } : {}), ...(error ? { error } : {}) });
  trim(st, now); save(st);
  console.log(`stock alerts (${storeId}): ${send.length} ${ok ? 'sent' : `not sent (${status ?? error})`} to ${hostOf(u)}`);
  return { sent: ok ? send.length : 0, ok };
}
/** Keep 30 days of the list and the log; an alert left 'sending' by a crash is dropped (never sent twice). */
function trim(st, now) {
  const cut = now - KEEP_DAYS * DAY;
  st.list = st.list.filter((a) => (a.sentAt || a.at) >= cut).slice(-300); st.log = st.log.filter((l) => l.at >= cut).slice(-300);
}
/** On start: alerts left 'sending' by a crash are dropped, never sent again. */
function recover() {
  const st = load(); let n = 0;
  for (const a of st.queue) if (a.status === 'sending') { a.status = 'dropped'; n++; }
  if (n) { st.queue = st.queue.filter((a) => a.status !== 'dropped'); save(st); }
  return n;
}

/** The Alerts list for Out now: today's and the open ones, newest first. Reads alerts.json only (never the engine's out flag). */
function list(now = Date.now(), zone = 0) {
  let st; try { st = load(); } catch { return { items: [], ready: false }; }
  const today = local(now, zone).day, items = [];
  const openOut = (pid) => !!(st.products[pid] && st.products[pid].out);
  for (const a of [...st.queue.filter((x) => x.status !== 'dropped'), ...st.list]) {
    if (a.type === 'S') continue;
    const open = a.type === 'A3' || a.type === 'A7' ? openOut(a.pid) : a.type === 'A1' ? !!(st.products[a.pid] || {}).low : a.type === 'A5' ? !!(st.products[a.pid] || {}).waiting : false;
    if (open || TZ.dayKey(a.at, zone) === today) { const l = local(a.at, zone); items.push({ type: TYPES[a.type], product: a.product, productId: a.pid, text: a.text, at: a.at, time: `${l.h}:${String(l.m).padStart(2, '0')}`, open, status: a.status }); }
  }
  const seen = new Set(), out = [];
  for (const x of items.sort((a, b) => b.at - a.at)) { const k = `${x.productId}|${x.type}`; if (seen.has(k)) continue; seen.add(k); out.push(x); }
  return { items: out, ready: !!st.init, webhook: !!url(), ...(out.some((x) => x.type === 'sold_out') ? { note: ADS_LINE } : {}) };
}

module.exports = { pulled, FILE_NAME, TYPES, ROLE, HOLD, MORNING, LOW_DAYS, TOP, BACK_GAP, TRIES, snapshot, afterPull, due, deliver, recover, payload, list, load, save, clear, textOf, url, hostOf, stillTrue, held, all: () => file().read(), reset: () => file().reset() };

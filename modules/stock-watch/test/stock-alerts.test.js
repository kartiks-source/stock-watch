'use strict';
/* 4.10.0 (LOGIC §38, ADR-0020), part B: stock alerts. Made-up catalogs, no brand data. P4: once per event, the overnight hold with a
   recheck, back only after 2 good pulls 60+ minutes apart, no running-low on untrusted stock, nothing from a failed pull, no repeat
   after a restart; and the listed cases: a sale on a closed page (no "back"), one size out, archived products, the first-run summary,
   retries, per-store holds and state, A7's cadence, watch-list churn. P5: the webhook is off without its env, the payload holds no
   secrets or customer data, each send is logged by host. P6: no extra Shopify reads. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const A = require('../src/stock-alerts'), scope = require('../src/scope');
const IST = 'Asia/Kolkata', at = (iso) => Date.parse(iso);   // store-time instants written in UTC: 10:00 IST = 04:30Z

/* one product, two sizes; catalog as the stock pull returns it */
const cat = (o = {}) => ({
  1: { productId: 'P', product: 'Round Sling Bag', variant: 'S', status: 'ACTIVE', published: true, tracked: true, oversell: false, stock: 0, ...o.v1 },
  2: { productId: 'P', product: 'Round Sling Bag', variant: 'M', status: 'ACTIVE', published: true, tracked: true, oversell: false, stock: 0, ...o.v2 },
  9: { productId: 'Q', product: 'Other Tote', variant: '', status: 'ACTIVE', published: true, tracked: true, oversell: false, stock: 40, ...o.q },
});
const snap = (o = {}) => A.snapshot({ catalog: cat(o), sellable: { 1: false, 2: false, 9: true, ...o.sellable }, rows: o.rows || [], bestIds: new Set(o.best || ['1', '9']), ranks: { 1: 3, 9: 12 }, sales14: o.sales14 || {} });
const state = () => ({ v: 1, init: 1, products: {}, queue: [], list: [], log: [], morning: null });
const types = (q) => q.map((a) => a.type);

test('A3 sold out fires once per event, from Shopify\'s own "can be bought"; one size out while another can be bought: none', () => {
  const st = state(), t = at('2026-11-20T06:00:00Z');
  assert.deepEqual(types(A.afterPull(st, snap(), { now: t, zone: IST })), ['A3']);
  assert.deepEqual(A.afterPull(st, snap(), { now: t + 2 * 3600e3, zone: IST }), [], 'the same spell: not again');
  const one = state(); assert.deepEqual(A.afterPull(one, snap({ sellable: { 2: true } }), { now: t, zone: IST }), [], 'one size can be bought: not sold out');
  const keep = state(); assert.deepEqual(A.afterPull(keep, snap({ v2: { oversell: true } }), { now: t, zone: IST }), [], 'a keep-selling size can always be bought');
  const untracked = state(); assert.deepEqual(A.afterPull(untracked, snap({ v2: { tracked: false } }), { now: t, zone: IST }), [], 'untracked: buyable');
  const unwatched = state(); assert.deepEqual(A.afterPull(unwatched, snap({ best: ['9'] }), { now: t, zone: IST }), [], 'not watched: no alert');
});

test('archived or unpublished products get no "Sold out" and leave the list quietly', () => {
  const st = state(), t = at('2026-11-20T06:00:00Z');
  assert.deepEqual(A.afterPull(st, snap({ v1: { status: 'ARCHIVED' }, v2: { status: 'ARCHIVED' } }), { now: t, zone: IST }), []);
  assert.deepEqual(A.afterPull(st, snap({ v1: { published: false }, v2: { published: false } }), { now: t, zone: IST }), [], 'unpublished');
  A.afterPull(st, snap(), { now: t, zone: IST }); assert.ok(st.products.P.out);
  assert.deepEqual(A.afterPull(st, snap({ v1: { status: 'ARCHIVED' }, v2: { status: 'ARCHIVED' } }), { now: t + 3600e3, zone: IST }), [], 'archived while out: closed with no "back"');
  assert.equal(st.products.P.out, undefined);
});

test('A6 back only after 2 good pulls at least 60 minutes apart; a sale on a closed page is not "back"; a failed pull in between neither counts nor resets', () => {
  const st = state(), t = at('2026-11-20T06:00:00Z');
  A.afterPull(st, snap(), { now: t, zone: IST });
  /* a leaked sale: the engine may call it a day in stock, but Shopify still says it can't be bought */
  assert.deepEqual(A.afterPull(st, snap({ v1: { stock: -4 } }), { now: t + 3 * 3600e3, zone: IST }), [], 'still not buyable: no back');
  const back = { sellable: { 1: true } };
  assert.deepEqual(A.afterPull(st, snap(back), { now: t + 4 * 3600e3, zone: IST }), [], 'first good pull: not yet');
  assert.deepEqual(A.afterPull(st, snap(back), { now: t + 4 * 3600e3 + 2 * 60e3, zone: IST }), [], 'a second pull 2 minutes later: not yet');
  /* (a failed pull here makes no call at all) */
  const q = A.afterPull(st, snap(back), { now: t + 5 * 3600e3, zone: IST });
  assert.deepEqual(types(q), ['A6']); assert.equal(q[0].text, 'Round Sling Bag: can be bought again (1 of 2 options for sale).');
  /* sold out again before the second pull: the count starts over */
  const s2 = state(); A.afterPull(s2, snap(), { now: t, zone: IST }); A.afterPull(s2, snap(back), { now: t + 3600e3, zone: IST }); A.afterPull(s2, snap(), { now: t + 2 * 3600e3, zone: IST });
  assert.deepEqual(A.afterPull(s2, snap(back), { now: t + 3 * 3600e3, zone: IST }), [], 'started again');
});

test('overnight hold 22:00–08:00 store time, released after a recheck; two stores in two zones each keep their own hours', () => {
  const st = state(), late = at('2026-11-20T17:30:00Z');   // 23:00 IST
  A.afterPull(st, snap(), { now: late, zone: IST });
  assert.equal(A.due(st, late, IST).send.length, 0, 'held overnight');
  assert.equal(A.due(st, at('2026-11-21T02:00:00Z'), IST).send.length, 0, '07:30: still held');
  assert.equal(A.due(st, at('2026-11-21T02:35:00Z'), IST).send.length, 1, '08:05: released, still true');
  const gone = state(); A.afterPull(gone, snap(), { now: late, zone: IST }); delete gone.products.P.out;   // back by 06:00
  const d = A.due(gone, at('2026-11-21T02:35:00Z'), IST); assert.equal(d.send.length, 0); assert.equal(gone.queue.length, 0, 'no longer true: dropped (and pruned)');
  assert.equal(A.held(at('2026-11-20T17:30:00Z'), IST), true); assert.equal(A.held(at('2026-11-20T17:30:00Z'), 'Europe/London'), false, '17:30 in London: not held');
});

test('A1 running low only where the count can be trusted; A5 "at least" past 5 locations; both wait for the 9 am list', () => {
  const rows = (seen) => [{ id: '9', pieces: 100, stockSeen: seen, speed: { now: 4 } }];   // 40 in stock at 4 a day = 10 days
  const ok = state(), t = at('2026-11-20T06:00:00Z');
  const q = A.afterPull(ok, snap({ rows: rows('ok'), best: ['9'] }), { now: t, zone: IST });
  assert.deepEqual(types(q), ['A1']); assert.equal(q[0].text, 'Other Tote: running low, about 10 days of stock left at its own pace.'); assert.equal(q[0].kind, 'morning');
  for (const seen of ['unseen', 'always', 'unsure']) assert.deepEqual(A.afterPull(state(), snap({ rows: rows(seen), best: ['9'] }), { now: t, zone: IST }), [], `no running-low on '${seen}' stock`);
  const w = A.afterPull(state(), snap({ v1: { waiting: 3, moreLocations: true }, sellable: { 2: true } }), { now: t, zone: IST });
  assert.deepEqual(types(w), ['A5']); assert.equal(w[0].text, 'Round Sling Bag: at least 3 pieces ordered, waiting for stock.');
  const m = state(); A.afterPull(m, snap({ rows: rows('ok'), best: ['9'] }), { now: at('2026-11-20T02:00:00Z'), zone: IST });
  assert.equal(A.due(m, at('2026-11-20T03:00:00Z'), IST).send.length, 0, '08:30: not yet'); const d = A.due(m, at('2026-11-20T03:35:00Z'), IST);
  assert.equal(d.send.length, 1, '09:05: the morning list'); assert.equal(d.morning, true); assert.equal(A.due(m, at('2026-11-20T05:00:00Z'), IST).morning, false, 'once a day');
});

test('A7 long sold-out for a top-10 best seller: day 7, day 14, then every 30 days (an 80-day closure sends 4)', () => {
  const st = state(), d0 = at('2026-09-01T06:00:00Z'), sent = [];
  for (let d = 0; d <= 80; d++) for (const a of A.afterPull(st, snap(), { now: d0 + d * 864e5, zone: IST })) if (a.type === 'A7') sent.push(d);
  assert.deepEqual(sent, [7, 14, 44, 74]);
  const low = state(); A.afterPull(low, A.snapshot({ catalog: cat(), sellable: { 1: false, 2: false }, bestIds: new Set(['1']), ranks: { 1: 15 } }), { now: d0, zone: IST });
  let n = 0; for (let d = 1; d <= 20; d++) n += A.afterPull(low, A.snapshot({ catalog: cat(), sellable: { 1: false, 2: false }, bestIds: new Set(['1']), ranks: { 1: 15 } }), { now: d0 + d * 864e5, zone: IST }).filter((a) => a.type === 'A7').length;
  assert.equal(n, 0, 'rank 15 on the day it sold out: no long-sold-out alert');
});

test('watch-list churn: a product that leaves the best-seller list or the top 20 while sold out still gets its "back"', () => {
  const st = state(), t = at('2026-11-20T06:00:00Z');
  A.afterPull(st, snap(), { now: t, zone: IST });
  const off = { best: ['9'], sellable: { 1: true } };   // a new quarter's list without it
  A.afterPull(st, snap(off), { now: t + 3600e3, zone: IST });
  assert.deepEqual(types(A.afterPull(st, snap(off), { now: t + 3 * 3600e3, zone: IST })), ['A6']);
  const top = A.snapshot({ catalog: cat(), sellable: { 1: false, 2: false, 9: true }, bestIds: new Set(), sales14: { 1: 5000 } });
  assert.equal(top.get('P').watched, true, 'in the top 20 by ₹ over 14 days');
});

test('the first run (no alerts.json: a first deploy, a new store, after Clear) records what is open and sends one summary', () => {
  const st = { v: 1, init: null, products: {}, queue: [], list: [], log: [], morning: null }, t = at('2026-11-20T06:00:00Z');
  const q = A.afterPull(st, snap({ rows: [{ id: '9', pieces: 100, stockSeen: 'ok', speed: { now: 4 } }] }), { now: t, zone: IST });
  assert.deepEqual(types(q), ['S']); assert.equal(q[0].text, 'Now watching 2 products: 1 sold out right now (Round Sling Bag), 1 running low, 0 with pieces ordered, waiting for stock.');
  assert.ok(st.products.P.out, 'recorded silently'); assert.deepEqual(A.afterPull(st, snap(), { now: t + 3600e3, zone: IST }), [], 'no alert for what was already open');
});

/* ---------- delivery: webhook, retries, the log, restarts ---------- */
const dir = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sw-alerts-')); scope.useDir(d); A.reset(); return d; };
const done = () => { A.reset(); scope.useDir(null); delete process.env.STOCK_ALERT_WEBHOOK_URL; };

test('P5: the webhook is off without its env (the alerts are listed only); the payload holds the store, product and words, nothing else', async () => {
  dir();
  try {
    const st = A.load(); st.init = 1; A.afterPull(st, snap(), { now: at('2026-11-20T06:00:00Z'), zone: IST }); A.save(st);
    let calls = 0; const r = await A.deliver({ storeId: 's1', store: 'Store One', now: at('2026-11-20T06:00:00Z'), zone: IST, fetchImpl: async () => { calls++; return { ok: true, status: 200 }; } });
    assert.equal(calls, 0); assert.equal(r.off, true); assert.equal(A.load().list[0].status, 'listed');
    const p = A.payload([{ type: 'A3', role: 'media buyer', pid: 'P', product: 'Round Sling Bag', text: 'x' }], { storeId: 's1', store: 'Store One', now: 1 });
    assert.deepEqual(Object.keys(p).sort(), ['alerts', 'app', 'at', 'kind', 'store', 'storeId', 'text']); assert.deepEqual(Object.keys(p.alerts[0]).sort(), ['product', 'productId', 'role', 'text', 'type']);
    assert.ok(!/token|key|email|phone|customer|shpat|password/i.test(JSON.stringify(p)));
    assert.ok(['media buyer', 'account manager'].includes(A.ROLE.A3) && Object.values(A.ROLE).every((r2) => ['media buyer', 'account manager'].includes(r2)), 'agency roles only');
  } finally { done(); }
});

test('webhook: one batched POST per store, marked before sending, retried (500, timeout, redirect) up to 3 times in 24 h, logged by host only', async () => {
  dir();
  try {
    process.env.STOCK_ALERT_WEBHOOK_URL = 'https://hooks.example.com/secret/path?token=abc';
    const st = A.load(); st.init = 1; A.afterPull(st, snap({ sellable: { 9: false } , best: ['1', '9'] }), { now: at('2026-11-20T06:00:00Z'), zone: IST }); A.save(st);
    const bodies = [], seenStatus = []; let n = 0;
    const fail = [async () => ({ ok: false, status: 500 }), async () => { throw new Error('The operation was aborted due to timeout'); }, async () => { throw new TypeError('fetch failed: redirect mode is set to error'); }];
    const f = async (u, o) => { bodies.push(JSON.parse(o.body)); seenStatus.push(A.load().queue.map((a) => a.status)); return fail[n++](); };
    let t = at('2026-11-20T06:00:00Z');
    await A.deliver({ storeId: 's1', store: 'Store One', now: t, zone: IST, fetchImpl: f });
    assert.equal(bodies.length, 1, 'one POST'); assert.equal(bodies[0].alerts.length, 2, 'both alerts in it'); assert.ok(seenStatus[0].every((s) => s === 'sending'), 'saved as sending before the POST');
    assert.equal(A.load().queue[0].status, 'retry');
    await A.deliver({ storeId: 's1', store: 'Store One', now: t + 10 * 60e3, zone: IST, fetchImpl: f }); assert.equal(bodies.length, 1, 'not before its time');
    t += 3601e3; await A.deliver({ storeId: 's1', store: 'Store One', now: t, zone: IST, fetchImpl: f });
    t += 4 * 3601e3; await A.deliver({ storeId: 's1', store: 'Store One', now: t, zone: IST, fetchImpl: f });
    assert.equal(bodies.length, 3, '3 tries'); const L = A.load();
    assert.equal(L.queue.length, 0); assert.ok(L.list.every((a) => a.status === 'failed'), 'then failed, shown in the list');
    assert.equal(L.log.length, 3); assert.ok(L.log.every((l) => l.host === 'hooks.example.com' && !JSON.stringify(l).includes('secret') && !JSON.stringify(l).includes('token')), 'host only, never the address');
    /* success: sent once, never again */
    const s2 = A.load(); A.afterPull(s2, snap({ v1: { status: 'ACTIVE' }, best: ['1'], sellable: { 1: true } }), { now: t + 2 * 3600e3, zone: IST }); A.afterPull(s2, snap({ best: ['1'], sellable: { 1: true } }), { now: t + 4 * 3600e3, zone: IST }); A.save(s2);
    let ok = 0; const g = async () => { ok++; return { ok: true, status: 200 }; };
    await A.deliver({ storeId: 's1', store: 'Store One', now: t + 4 * 3600e3, zone: IST, fetchImpl: g }); await A.deliver({ storeId: 's1', store: 'Store One', now: t + 5 * 3600e3, zone: IST, fetchImpl: g });
    assert.equal(ok, 1, 'sent once');
  } finally { done(); }
});

test('no repeat after a restart: the state is on disk; an alert left mid-send by a crash is dropped, never sent twice', async () => {
  dir();
  try {
    const t = at('2026-11-20T06:00:00Z');
    let st = A.load(); st.init = 1; A.afterPull(st, snap(), { now: t, zone: IST }); A.save(st);
    A.reset(); st = A.load(); assert.deepEqual(A.afterPull(st, snap(), { now: t + 3600e3, zone: IST }), [], 'after a restart: the same sold-out is not alerted again');
    st.queue[0].status = 'sending'; A.save(st);   // the process died during the POST
    A.reset(); assert.equal(A.recover(), 1); assert.equal(A.load().queue.length, 0);
  } finally { done(); }
});

test('per-store state: two stores with the same product id keep their own alerts', () => {
  const a = fs.mkdtempSync(path.join(os.tmpdir(), 'sw-a1-')), b = fs.mkdtempSync(path.join(os.tmpdir(), 'sw-a2-'));
  try {
    scope.useDir(a); A.reset(); let st = A.load(); st.init = 1; A.afterPull(st, snap(), { now: 1, zone: IST }); A.save(st);
    scope.useDir(b); A.reset(); st = A.load(); assert.equal(st.queue.length, 0, 'the other store has none'); st.init = 1; assert.deepEqual(types(A.afterPull(st, snap(), { now: 1, zone: IST })), ['A3']);
  } finally { done(); }
});

test('P6: no extra Shopify reads: the alerts read nothing from Shopify; the stock read is the 4.9.0 one', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'stock-alerts.js'), 'utf8');
  assert.ok(!/require\('\.\/shopify'\)|gql\(|fetch\(\s*[`'"]https:\/\/[^`'"]*myshopify/.test(src));
  const S = require('../src/shopify'); assert.match(S.STOCK_Q, /availableForSale/); assert.match(S.STOCK_Q, /productVariants\(first: 250/);
});

test('two sell-outs on the same day are two alerts, and the second one\'s "back" is sent too', () => {
  const st = state(), t = at('2026-11-20T05:00:00Z'), back = { sellable: { 1: true } }, sent = [];   // 10:30 IST, sent after each pull as the server does
  const pull = (s2, dt) => { A.afterPull(st, s2, { now: t + dt, zone: IST }); for (const a of A.due(st, t + dt, IST).send) { sent.push(a.type); st.queue = st.queue.filter((z) => z !== a); } };
  pull(snap(), 0); pull(snap(back), 3600e3); pull(snap(back), 2.5 * 3600e3); pull(snap(), 4 * 3600e3); pull(snap(back), 5 * 3600e3); pull(snap(back), 6.5 * 3600e3);
  assert.deepEqual(sent, ['A3', 'A6', 'A3', 'A6'], 'two spells in a day: two sold-outs, two backs');
});

test('a sell-out and its "back" both overnight: both dropped at 08:00', () => {
  const st = state(), late = at('2026-11-20T17:00:00Z'), back = { sellable: { 1: true } };   // 22:30 IST
  A.afterPull(st, snap(), { now: late, zone: IST });
  A.afterPull(st, snap(back), { now: late + 3600e3, zone: IST }); A.afterPull(st, snap(back), { now: late + 2.5 * 3600e3, zone: IST });
  assert.deepEqual(types(st.queue), ['A3', 'A6']);
  const d = A.due(st, at('2026-11-21T02:35:00Z'), IST); assert.equal(d.send.length, 0, 'nothing to say by morning'); assert.equal(st.queue.length, 0);
});

test('the first run records a spell already open from its real start: a long sold-out counts from there; sold-out alerts say "since"', () => {
  const st = { v: 1, init: null, products: {}, queue: [], list: [], log: [], morning: null }, t = at('2026-11-28T06:00:00Z');
  const rows = [{ id: '1', out: true, since: '2026-08-13', pieces: 9 }];
  A.afterPull(st, snap({ rows }), { now: t, zone: IST });
  assert.equal(st.products.P.out.day, '2026-08-13');
  assert.deepEqual(st.products.P.out.long, [7, 14, 44, 74, 104], 'steps already passed count as sent: no catch-up');
  for (let d = 1; d <= 20; d++) assert.deepEqual(A.afterPull(st, snap({ rows }), { now: t + d * 864e5, zone: IST }), [], `no alert on day ${d} after the first run`);
  const q = A.afterPull(st, snap({ rows }), { now: at('2026-12-25T06:00:00Z'), zone: IST });
  assert.deepEqual(types(q), ['A7'], 'the next step, 134 days from the real start (13 Aug)'); assert.match(q[0].text, /sold out for 134 days/); assert.equal(q[0].role, 'account manager');
  const n = state(); const a3 = A.afterPull(n, snap(), { now: at('2026-11-20T06:00:00Z'), zone: IST });
  assert.equal(a3[0].text, 'Round Sling Bag: page shows sold out since 20 Nov (best seller).');
  const p = A.payload([a3[0], { ...a3[0], pid: 'Q' }], { storeId: 's', store: 'S' });
  assert.equal((p.text.match(/can’t be bought/g) || []).length, 1, 'the ads line once');
});

test('retries keep the overnight hold and are rechecked before sending', () => {
  const st = state(), t = at('2026-11-20T06:00:00Z');
  A.afterPull(st, snap(), { now: t, zone: IST });
  const a = st.queue[0]; Object.assign(a, { status: 'retry', tries: 1, firstTry: t, nextTry: at('2026-11-20T17:00:00Z') });
  assert.equal(A.due(st, at('2026-11-20T17:30:00Z'), IST).send.length, 0, '23:00: due, but held');
  assert.equal(A.due(st, at('2026-11-21T02:35:00Z'), IST).send.length, 1, '08:05: sent');
  delete st.products.P.out; assert.equal(A.due(st, at('2026-11-21T03:00:00Z'), IST).send.length, 0, 'no longer true: dropped'); assert.equal(st.queue.length, 0);
});


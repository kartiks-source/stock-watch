/* 4.19.0 (LOGIC §40, ADR-0022): the AOV page, rebuilt round one question: did the average order really move, and what moved it?
 *   headline  this month's AOV (was …) and one sentence: how much, and whether it is more than the usual swing; the sales line;
 *             one-off and staff-typed caveats; order sizes as paired bars
 *   check     up to 3 lines from the numbers, each ending in what to do (above the bridge on a phone)
 *   bridge    "Where the ₹480 went": a horizontal waterfall in plain words; a step under ₹10 or 5% of the move joins "Other"
 *   products  up to 8 products that moved it: photo, orders and ₹ each, stock days; one-off products as one grey row
 * A month inside the usual swing is told calmly: no red anywhere, nothing to check.  Data: GET /api/aov?month=YYYY-MM. */
(() => {
  'use strict';
  let A = null;
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const esc = (x) => A.esc(x);
  const inr = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
  const rs = (x) => (window.SW_BRAND ? SW_BRAND.rs(x) : `₹${inr.format(Math.round(x))}`);
  /* exact, per-order amounts */
  const rsx = (x) => `₹${inr.format(Math.round(Math.abs(x)))}`;
  /* short amounts for product rows */
  const kx = (x) => { const a = Math.abs(x); return a >= 1e5 ? `₹${(a / 1e5).toFixed(a >= 1e6 ? 0 : 1)}L` : a >= 1e4 ? `₹${Math.round(a / 1e3)}k` : a >= 1e3 ? `₹${(a / 1e3).toFixed(1).replace(/\.0$/, '')}k` : `₹${Math.round(a)}`; };
  const sgn = (x) => (Math.round(x) > 0 ? '+' : Math.round(x) < 0 ? '−' : '');
  const per = (x) => `<span class="${Math.round(x) < 0 ? 'neg' : 'pos'}">${sgn(x)}${rsx(x)}</span>`;
  const mShort = (m) => MON[+m.slice(5, 7) - 1];
  const step = (m, n) => new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7) - 1 + n, 1)).toISOString().slice(0, 7);
  const pct = (a, b) => (a ? Math.round((b - a) / a * 100) : 0);
  const S = () => A.state;
  const LOADING = '<p class="muted pad">Reading two months of sales from Shopify (about 20 seconds).</p>';
  const nameOf = (p) => esc(p.k || 'Custom items (no product)');

  /* 4.23.0: the shared period bar drives the page. A whole closed month (Last month, or ◀ ▶) is that month against the month
     before; any other period (This month, 30 or 90 days, Custom) is against the same number of days just before it. */
  const lastDayOf = (m) => new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 0)).getUTCDate();
  function modeOf() {
    const p = String(A.state.days || ''), mm = p.match(/^(\d{4}-\d{2})-01\.\.(\d{4}-\d{2})-(\d{2})$/);
    if (mm && mm[1] === mm[2] && +mm[3] === lastDayOf(mm[1])) return { key: mm[1], month: mm[1] };
    return p ? { key: `p:${p}`, period: p } : { key: 'last' };
  }
  const monthRange = (m) => `${m}-01..${m}-${String(lastDayOf(m)).padStart(2, '0')}`;
  async function load(mode) {
    const st = S(); st.aov = st.aov || {};
    const key = mode.key;
    if (st.aov[key]) return st.aov[key];
    st.aov[key] = { loading: true };
    try { const j = await A.api(`/api/aov${mode.period ? `?period=${encodeURIComponent(mode.period)}` : mode.month ? `?month=${mode.month}` : ''}`); st.aov[key] = j; if (j.month) st.aov[j.month] = j; }
    catch (e) { st.aov[key] = { error: e.message }; }
    if (S().view === 'aov') A.render();
    return st.aov[key];
  }

  /** the products and discount that pushed AOV the way it moved, each ≥ 10% of the move */
  const pushers = (r) => {
    const down = r.delta < 0, withMove = (x) => (down ? x < 0 : x > 0), big = (x) => withMove(x) && Math.abs(x) >= 0.1 * Math.abs(r.delta);
    return { withMove, big };
  };

  /** Up to 3 lines to check, each from a number on the page and ending in what to do. Empty when the move is within the swing. */
  function checks(r, hot) {
    if (!hot) return [];
    const { big } = pushers(r), prev = r.labels ? r.labels[0] : mShort(r.months[0]), cur = r.labels ? r.labels[1] : mShort(r.months[1]), down = r.delta < 0, out = [];
    for (const p of r.rows || []) {
      if (p.oneOff || !big(p.total)) continue;
      const o = p.out, b = o && o.trust ? o.b : null, n = `<b>${nameOf(p)}</b>`, v = Math.abs(p.total);
      if (down && b && b.all) out.push({ v, t: `${n}: out of stock ${b.all} of ${b.days} days in ${cur} → restock it, or pause its ads until it’s back.` });
      else if (down && b && b.some) out.push({ v, t: `${n}: some sizes out ${b.some} days in ${cur} → restock the missing sizes.` });
      else if (down && p.o[1] === 0) out.push({ v, t: `${n}: ${inr.format(p.o[0])} orders in ${prev}, none in ${cur} → check it is live${o && !o.trust ? ', its stock by hand,' : ''} and still advertised.` });
      else if (down && p.o[1] < p.o[0]) out.push({ v, t: `${n}: ${inr.format(p.o[0])} → ${inr.format(p.o[1])} orders${b && b.full ? ', though in stock all month' : ''} → check its ads and product page${o && !o.trust ? ' (and its stock by hand)' : ''}.` });
      else if (down && p.spend[0] != null && p.spend[1] != null && p.spend[1] < p.spend[0]) out.push({ v, t: `${n}: ${rsx(p.spend[0])} → ${rsx(p.spend[1])} per order that had it → check its price and pack sizes.` });
      else if (!down && p.o[1] > p.o[0]) out.push({ v, t: `${n}: ${inr.format(p.o[0])} → ${inr.format(p.o[1])} orders → keep it in stock and in the ads.` });
      else if (!down && p.spend[0] != null && p.spend[1] != null && p.spend[1] > p.spend[0]) out.push({ v, t: `${n}: ${rsx(p.spend[0])} → ${rsx(p.spend[1])} per order that had it → see what made baskets bigger, and repeat it.` });
    }
    if (big(r.terms.discount) && down) {
      const top = (r.offers || []).filter((o) => o.change > 0).slice(0, 2).map((o) => `“${esc(o.k)}”`);
      out.push({ v: Math.abs(r.terms.discount), t: `Discount per order: ${rsx(r.discPer[0])} → ${rsx(r.discPer[1])}${top.length ? `, mostly ${top.join(' and ')}` : ''} → check the offer is meant to still run.` });
    }
    return out.sort((x, y) => y.v - x.v).slice(0, 3).map((x) => x.t);
  }

  /* ---------- headline ---------- */
  function sizes(r) {
    const k = r.buckets; if (!k) return '';
    const names = k.a.map((_, i) => (i === 0 ? `under ${kx(k.edges[0])}` : i === k.edges.length ? `${kx(k.edges[i - 1])}+` : `${kx(k.edges[i - 1])}–${kx(k.edges[i]).slice(1)}`));
    const max = Math.max(...k.a, ...k.b, 0.01), ch = k.a.map((a, i) => k.b[i] - a);
    const bi = ch.reduce((m, v, i) => (Math.abs(v) > Math.abs(ch[m]) ? i : m), 0);
    const w = (v) => `${(v / max * 100).toFixed(1)}%`;
    return `<figure class="az" aria-label="Share of orders by order size, ${mShort(r.months[0])} → ${mShort(r.months[1])}: ${names.map((n, i) => `${n} ${Math.round(k.a[i] * 100)}% → ${Math.round(k.b[i] * 100)}%`).join('; ')}">
      <figcaption>Orders by size <span><i class="az-k az-cur"></i>${mShort(r.months[1])} <i class="az-k az-pre"></i>${mShort(r.months[0])}</span></figcaption>
      ${names.map((n, i) => `<div class="az-r"><span class="az-l">${esc(n)}</span><span class="az-b"><i class="az-pre" style="width:${w(k.a[i])}"></i><i class="az-cur" style="width:${w(k.b[i])}"></i></span><b>${Math.round(k.b[i] * 100)}%${i === bi && Math.abs(ch[i]) >= 0.03 ? `<em>${ch[i] > 0 ? '+' : '−'}${Math.round(Math.abs(ch[i]) * 100)} pts</em>` : ''}</b></div>`).join('')}
    </figure>`;
  }

  /* ---------- 4.22.0: the 13 months (loaded apart: the first visit reads up to 25 months) ---------- */
  async function loadTrend() {
    const st = S(); if (st.aovTrend && !st.aovTrend.running) return;
    st.aovTrend = st.aovTrend || { loading: true };
    try { const j = await A.api('/api/aov-trend'); st.aovTrend = j; if (j.running) setTimeout(() => { S().aovTrend = { loading: true, again: true }; loadTrend(); }, 4000); }
    catch (e) { st.aovTrend = { ok: false, error: e.message }; }
    if (S().view === 'aov') A.render();
  }
  const my = (m) => `${mShort(m)} ’${m.slice(2, 4)}`;
  function trendOf(sel) {
    const t = S().aovTrend;
    if (!t || t.loading || t.running) { loadTrend(); return { svg: '<p class="muted small aov-tl">Reading 13 months from Shopify…</p>', yoy: '' }; }
    if (!t.ok) return { svg: '', yoy: '' };
    const by = Object.fromEntries(t.months.map((m) => [m.key, m])), ms = t.months.slice(-13).map((m) => m.key), prevOf = (k) => by[`${+k.slice(0, 4) - 1}${k.slice(4)}`];
    const pts = ms.map((k) => by[k]).filter((p) => p && p.aov != null); if (pts.length < 3) return { svg: '', yoy: '' };
    const W = 640, H = 190, Lp = 64, n = ms.length, x = (i) => Lp + i * (W - Lp - 28) / (n - 1);
    const vals = pts.flatMap((p) => [p.aov - 2 * (p.se || 0), p.aov + 2 * (p.se || 0)]).concat(ms.map(prevOf).filter((p) => p && p.aov != null).map((p) => p.aov));
    const lo = Math.min(...vals) * 0.96, hi = Math.max(...vals) * 1.03, y = (v) => 10 + (H - 36) * (1 - (v - lo) / (hi - lo || 1));
    const idx = ms.map((k, i) => [k, i]).filter(([k]) => by[k] && by[k].aov != null);
    const band = `${idx.map(([k, i]) => `${x(i).toFixed(1)},${y(by[k].aov + 2 * (by[k].se || 0)).toFixed(1)}`).join(' ')} ${idx.slice().reverse().map(([k, i]) => `${x(i).toFixed(1)},${y(by[k].aov - 2 * (by[k].se || 0)).toFixed(1)}`).join(' ')}`;
    const line = idx.map(([k, i]) => `${x(i).toFixed(1)},${y(by[k].aov).toFixed(1)}`).join(' ');
    const pl = ms.map((k, i) => { const p = prevOf(k); return p && p.aov != null && p.n >= 100 ? `${x(i).toFixed(1)},${y(p.aov).toFixed(1)}` : null; }).filter(Boolean).join(' ');
    const grid = [lo, (lo + hi) / 2, hi].map((v) => `<line class="tg" x1="${Lp}" x2="${W - 20}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}"/><text x="${Lp - 6}" y="${(y(v) + 3).toFixed(1)}" text-anchor="end">${kx(v)}</text>`).join('');
    /* every other month on a computer; every fourth on a phone (the class hides the rest) */
    const xl = ms.map((k, i) => (i % 2 === 0 || i === n - 1 ? `<text class="${i % 4 === 0 || i === n - 1 ? '' : 'xl-odd'}" x="${x(i).toFixed(1)}" y="${H - 8}" text-anchor="${i === n - 1 ? 'end' : 'middle'}">${my(k)}</text>` : '')).join('');
    const dots = idx.map(([k, i]) => `<circle class="${k === sel ? 'td-on' : 'td'}" cx="${x(i).toFixed(1)}" cy="${y(by[k].aov).toFixed(1)}" r="${k === sel ? 5 : 2.8}"><title>${my(k)}: ${rsx(by[k].aov)} (${inr.format(by[k].n)} orders)</title></circle>`).join('');
    const svg = `<figure class="aov-tr" aria-label="Average order each month for 13 months; dashed: the same month a year earlier"><svg viewBox="0 0 ${W} ${H}" role="img">${grid}<polygon class="tb" points="${band}"/>${pl ? `<polyline class="tp" points="${pl}"/>` : ''}<polyline class="tl" points="${line}"/>${dots}${xl}</svg>
      <figcaption>Solid: each month (staff-typed and junk orders left out), shaded: its usual swing. Dashed: the same month a year earlier.</figcaption></figure>`;
    const a = prevOf(sel), b = by[sel];
    let yoy = '', tone = '';
    if (a && b && a.aov != null && b.aov != null && a.n >= 100) {
      const p = (b.aov - a.aov) / a.aov * 100, real = Math.abs(b.aov - a.aov) > 2 * Math.sqrt((a.se || 0) ** 2 + (b.se || 0) ** 2);
      yoy = `Against ${my(a.key)}: ${rsx(a.aov)} → ${rsx(b.aov)} (${p < 0 ? '−' : '+'}${Math.abs(p).toFixed(0)}%)${real ? '' : ', within the usual swing'}.`;
      tone = real ? (p < 0 ? 'is-bad' : 'is-good') : '';
    }
    return { svg, yoy, tone };
  }

  /* ---------- 4.22.0: the levers — every factor that moved AOV, each a tile; a tile opens its own detail in place (like the
     CEO review's modules), and "Full detail" opens every row on a full-screen sheet ---------- */
  const tbl = (head, rows, right = []) => `<div class="aov-tw"><table class="aov-dt"><thead><tr>${head.map((h, i) => `<th class="${right.includes(i) ? 'r' : ''}">${h}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c, i) => `<td class="${right.includes(i) ? 'r' : ''}">${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  const arrow = (a, b, f) => `${a == null ? '—' : f(a)} → ${b == null ? '—' : f(b)}`;
  function leverList(r, c) {
    /* 4.24.0 colour rule: on a real move, a ₹ that raised AOV is green and one that lowered it red; inside the usual swing, grey */
    const T = r.terms, d = r.delta, toneOf = (v) => (c.real && Math.round(v) ? (v < 0 ? 'neg' : 'gain') : ''), out = [];
    const money = (v) => `${sgn(v)}${rsx(v)}`, matters = (v) => Math.abs(v) >= 10 && Math.abs(v) >= 0.05 * Math.abs(d);
    const P = c.prev, C = c.cur, pc1 = (x) => `${(x * 100).toFixed(1)}%`, n2 = (x) => x.toFixed(2);
    const prods = (r.rows || []).filter((p) => !p.oneOff), byAbs = (f) => prods.slice().sort((x, y) => Math.abs(y[f]) - Math.abs(x[f]));
    const stockTxt = (o) => (!o || !o.b ? '' : !o.trust ? '?' : o.b.all ? `out ${o.b.all} of ${o.b.days} days` : o.b.some ? `sizes out ${o.b.some} days` : '');
    const chk = checks(r, c.real);
    out.push({ k: 'mix', t: 'Which products sold', big: money(T.reach), tone: toneOf(T.reach), sub: 'per order, from the mix of products in orders', act: chk.length ? chk[0] : T.reach < 0 ? 'Push the pricier best sellers in ads, and keep them in stock.' : 'Keep the pricier products that sold more in stock and in the ads.',
      q: `Which products made the mix ${T.reach < 0 ? 'cheaper' : 'pricier'}?`,
      rows: (all) => tbl(['Product', `Share of orders ${P} → ${C}`, `Orders ${P} → ${C}`, '₹ per order', 'Stock'], byAbs('reach').slice(0, all ? 500 : 10).map((p) => [nameOf(p), arrow(p.per100[0] / 100, p.per100[1] / 100, pc1), arrow(p.o[0], p.o[1], inr.format), `<b class="${toneOf(p.reach)}">${money(p.reach)}</b>`, stockTxt(p.out)]), [3]) + (chk.length > 1 ? `<ul class="aov-dl">${chk.map((x) => `<li>${x}</li>`).join('')}</ul>` : ''),
      n: prods.length });
    out.push({ k: 'spend', t: 'Price per product', big: money(T.spend), tone: toneOf(T.spend), sub: 'per order: price, pack size or pieces of the same products', act: T.spend < 0 ? 'Check prices, pack sizes and quantity offers.' : 'Find what made baskets bigger, and repeat it.',
      q: 'Which products sold for more or less per order?',
      rows: (all) => tbl(['Product', `₹ per order that had it ${P} → ${C}`, `Orders ${P} → ${C}`, '₹ per order'], byAbs('spendFx').filter((p) => p.spend[0] != null && p.spend[1] != null).slice(0, all ? 500 : 10).map((p) => [nameOf(p), arrow(p.spend[0], p.spend[1], rsx), arrow(p.o[0], p.o[1], inr.format), `<b class="${toneOf(p.spendFx)}">${money(p.spendFx)}</b>`]), [3]), n: prods.length });
    const offs = (r.offers || []).filter((o) => (T.discount < 0 ? o.change > 0 : o.change < 0)).slice(0, 2).map((o) => `“${esc(o.k)}”`);
    out.push({ k: 'disc', t: 'Discounts', big: money(T.discount), tone: toneOf(T.discount), sub: `per order: ${rsx(r.discPer[0])} → ${rsx(r.discPer[1])} off an order`, act: T.discount < 0 ? `${offs.length ? `Most change: ${offs.join(' and ')}. ` : ''}Check each offer is meant to still run.` : 'Less given away per order.',
      q: 'Which offers gave more or less away per order?',
      rows: (all) => tbl(['Offer', `Off per order ${P} → ${C}`, '₹ per order'], (r.offers || []).slice(0, all ? 200 : 10).map((o) => [esc(o.k), arrow(o.perOrder[0], o.perOrder[1], rsx), `<b>${money(-o.change)}</b>`]), [2]) + '<p class="muted small">An order can use more than one offer, so offers overlap and don’t add up to the card.</p>', n: (r.offers || []).length });
    const bk = r.basket || [], b0 = bk[0], b1 = bk[1];
    const bTable = () => tbl(['', P, C], [['Orders read', b0 ? inr.format(b0.orders) : '—', inr.format(b1.orders)], ['Orders with 2+ products', b0 ? `${inr.format(b0.multiN || 0)} (${pc1(b0.multi)})` : '—', `${inr.format(b1.multiN || 0)} (${pc1(b1.multi)})`], ['Their average order', b0 && b0.aovMulti ? rsx(b0.aovMulti) : '—', b1.aovMulti ? rsx(b1.aovMulti) : '—'], ['One-product orders', b0 && b0.aovOne ? rsx(b0.aovOne) : '—', b1.aovOne ? rsx(b1.aovOne) : '—'], ['Orders with a paid add-on', b0 ? pc1(b0.addon) : '—', pc1(b1.addon)], ['Items per order', b0 ? n2(b0.items) : '—', n2(b1.items)], ['  main products', b0 ? n2(b0.mainItems) : '—', n2(b1.mainItems)], ['  add-ons', b0 ? n2(b0.addonItems) : '—', n2(b1.addonItems)]], [1, 2]);
    if (b1) {
      const up = b1.aovMulti && b1.aovOne ? Math.round(r.orders[1] * 0.01 * (b1.aovMulti - b1.aovOne)) : null;
      out.push({ k: 'basket', tone: b0 && Math.abs(b1.multi - b0.multi) >= 0.01 ? (b1.multi > b0.multi ? 'gain' : 'neg') : '', t: 'Bigger baskets', big: `${(b1.multi * 100).toFixed(1)}%`, sub: `orders with 2+ products${b0 ? ` (${pc1(b0.multi)} in ${P})` : ''}${b1.aovMulti ? ` · ${rsx(b1.aovMulti)} vs ${rsx(b1.aovOne)} for one product` : ''}`, act: `Bundles and “complete the look” on best sellers.${up ? ` Each extra 1% of orders with 2+ products is worth up to ${rs(up)} a month.` : ''}`, q: 'How many orders had more than one product, and what were they worth?', rows: bTable });
      const di = b0 ? b1.items - b0.items : 0, dm = b0 ? b1.mainItems - b0.mainItems : 0, da = b0 ? b1.addonItems - b0.addonItems : 0;
      out.push({ k: 'items', tone: b0 && Math.abs(dm) >= 0.05 ? (dm > 0 ? 'gain' : 'neg') : '', t: 'Items per order', big: n2(b1.items), sub: `pieces per order, free gifts left out${b0 ? ` (${n2(b0.items)} in ${P})` : ''}: ${n2(b1.mainItems)} main products, ${n2(b1.addonItems)} add-ons`, act: !b0 || Math.abs(di) < 0.05 ? 'About the same as last month.' : Math.abs(da) > Math.abs(dm) ? `The ${di > 0 ? 'rise' : 'fall'} is add-on pieces, not more products.` : `${di > 0 ? 'More' : 'Fewer'} main products per order: ${di > 0 ? 'keep the bundles going' : 'push bundles and multi-buy offers'}.`, q: 'How many pieces did an order hold, and of what?', rows: bTable });
      if (Math.max(b1.addon, b0 ? b0.addon : 0) >= 0.05) out.push({ k: 'addon', t: 'Add-ons', big: `${Math.round(b1.addon * 100)}%`, sub: `orders with a paid add-on under ${rsx(b1.addonLine)}${b0 ? ` (${Math.round(b0.addon * 100)}% in ${P})` : ''}`, act: 'Keep add-ons in the cart and on product pages.', q: 'How many orders added a small paid extra?', rows: bTable });
    }
    const gl = r.giftList || [];
    if (matters(T.gifts)) out.push({ k: 'gift', t: 'Free gifts', big: money(T.gifts), tone: toneOf(T.gifts), sub: 'per order: products given 95%+ off', act: 'Check each gift still earns its cost.', q: 'Which gifts went out, and what did they cost?', rows: (all) => tbl(['Gift', `Orders ${P} → ${C}`, `₹ given ${P} → ${C}`], gl.slice(0, all ? 50 : 10).map((g) => [esc(g.k), arrow(g.o[0], g.o[1], inr.format), arrow(g.given[0], g.given[1], rs)]), [2]), n: gl.length });
    if (matters(T.other)) out.push({ k: 'custom', t: 'Custom items', big: money(T.other), tone: toneOf(T.other), sub: 'per order: lines with no product in Shopify', act: 'Custom and made-to-order lines move with a few big orders.', q: 'What are custom items?', rows: () => '<p>Lines added to an order by hand or deleted from the catalogue since: Shopify keeps their ₹ but no product, so they can’t be split by product.</p>' });
    const offR = (r.rows || []).filter((p) => p.oneOff), offSum = offR.reduce((t, p) => t + p.total, 0);
    if (offR.length && matters(offSum)) out.push({ k: 'oneoff', t: 'One-off big orders', big: money(offSum), tone: c.oneOffMove ? '' : toneOf(offSum), sub: `per order: ${offR.length} product${offR.length === 1 ? '' : 's'} with under 5 orders`, act: 'Single orders, not a trend: nothing to fix.', q: 'Which rare products moved the average?', rows: (all) => tbl(['Product', `Orders ${P} → ${C}`, `₹ per order that had it ${P} → ${C}`, '₹ per order'], offR.slice().sort((x, y) => Math.abs(y.total) - Math.abs(x.total)).slice(0, all ? 200 : 10).map((p) => [nameOf(p), arrow(p.o[0], p.o[1], inr.format), arrow(p.spend[0], p.spend[1], rsx), `<b>${money(p.total)}</b>`]), [3]), n: offR.length });
    const dr = r.drafts;
    if (dr && Math.max(...dr.share) >= 0.1 && dr.store && dr.store.aov) out.push({ k: 'draft', t: 'Staff-typed orders', big: `${Math.round(Math.max(...dr.share) * 100)}%`, sub: `of sales. Without them: ${rsx(dr.store.aov[0])} → ${rsx(dr.store.aov[1])}`, act: dr.store.real ? 'Without them the move is real.' : 'Without them the move is within the usual swing.', q: 'How much did orders typed in by staff change the picture?', rows: () => tbl(['', P, C], [['Staff-typed orders', inr.format(dr.o[0]), inr.format(dr.o[1])], ['Their average order', dr.aov[0] == null ? '—' : rsx(dr.aov[0]), dr.aov[1] == null ? '—' : rsx(dr.aov[1])], ['Share of sales', `${Math.round(dr.share[0] * 100)}%`, `${Math.round(dr.share[1] * 100)}%`], ['Average order without them', rsx(dr.store.aov[0]), rsx(dr.store.aov[1])]], [1, 2]) });
    for (const [k, t, who] of [['who', 'New vs returning buyers', true], ['channel', 'Sales channel', false]]) {
      const sp = r[k]; if (!c.real || !sp || !sp.covered || Math.abs(sp.share) < 0.2 * Math.abs(d) || Math.abs(sp.share) < 10) continue;
      /* a group missing in one month is a switch (a new checkout app), not a mix: no card */
      const both = sp.groups.filter((x) => x.o[0] > 0 && x.o[1] > 0 && x.aov[0] != null && x.aov[1] != null); if (both.length < 2) continue;
      const nm = (x) => esc(who ? (/^new/i.test(x.k) ? 'New buyers' : 'Returning buyers') : x.k || 'Unknown');
      out.push({ k, t, big: money(sp.share), tone: toneOf(sp.share), sub: `per order, from the mix (another view, not added to the steps): ${both.slice(0, 2).map((x) => `${nm(x)} ${rsx(x.aov[1])}`).join(', ')}`, act: who ? 'More orders from the group that spends less.' : 'More orders from the channel with smaller orders.', q: `Did the mix of ${who ? 'new and returning buyers' : 'channels'} move the average?`, rows: () => tbl(['Group', `Orders ${P} → ${C}`, `Average order ${P} → ${C}`], sp.groups.map((x) => [nm(x), arrow(x.o[0], x.o[1], inr.format), arrow(x.aov[0], x.aov[1], rsx)]), []) });
    }
    const bkt = r.buckets;
    if (bkt) {
      const ch = bkt.a.map((a, i) => bkt.b[i] - a), i = ch.reduce((m, v, j) => (Math.abs(v) > Math.abs(ch[m]) ? j : m), 0);
      const nm = (j) => (j === 0 ? `under ${kx(bkt.edges[0])}` : j === bkt.edges.length ? `${kx(bkt.edges[j - 1])}+` : `${kx(bkt.edges[j - 1])}–${kx(bkt.edges[j]).slice(1)}`);
      if (Math.abs(ch[i]) >= 0.05) out.push({ k: 'sizes', t: 'Order sizes', big: `${ch[i] > 0 ? '+' : '−'}${Math.round(Math.abs(ch[i]) * 100)} pts`, sub: `orders of ${nm(i)}: ${Math.round(bkt.a[i] * 100)}% → ${Math.round(bkt.b[i] * 100)}%`, act: 'The order-size band that moved most.', q: 'How did orders spread across sizes?', rows: () => tbl(['Order value', P, C, 'Change'], bkt.a.map((a, j) => [nm(j), `${Math.round(a * 100)}%`, `${Math.round(bkt.b[j] * 100)}%`, `${ch[j] >= 0 ? '+' : '−'}${Math.round(Math.abs(ch[j]) * 100)} pts`]), [1, 2, 3]) });
    }
    return out;
  }
  function levers(r, c) {
    const T = r.terms, list = leverList(r, c), st = S(), open = list.find((x) => x.k === st.aovOpen) || null;
    const sum = T.reach + T.spend + T.discount + T.gifts + T.other;
    const tile = (x) => `<button type="button" class="panel aov-l${open && open.k === x.k ? ' on' : ''}" id="aov-l-${x.k}" data-aovlv="${x.k}" aria-expanded="${!!(open && open.k === x.k)}"><span class="aov-lt">${x.t}</span><b class="${x.tone || ''}">${x.big}</b><small>${x.sub}</small><span class="aov-la">→ ${x.act}</span><span class="aov-lo">${open && open.k === x.k ? 'Close ↑' : 'Open ↓'}</span></button>`;
    const panel = open ? `<section class="panel aov-dp" id="aov-dp"><div class="aov-dh"><div><p class="aov-eye">${open.t}</p><h3>${open.q}</h3></div><div class="aov-db">${open.n > 10 ? `<button type="button" class="aov-btn" data-aovfull="${open.k}">Full detail (${inr.format(open.n)})</button>` : ''}<button type="button" class="aov-btn" data-aovlv="${open.k}" aria-label="Close">✕</button></div></div>${open.rows(false)}</section>` : '';
    return `<section class="aov-lv" id="aov-levers"><h2 class="aov-lvh">What moved it <span class="muted small">tap a card to open it</span></h2><div class="aov-lg">${list.map(tile).join('')}</div>${panel}
      <p class="muted small">Which products sold + price per product + discounts${Math.round(T.gifts) ? ' + free gifts' : ''}${Math.round(T.other) ? ' + custom items' : ''} = ${sgn(sum)}${rsx(sum)} an order, the whole move${Math.abs(r.gap) >= 1 ? ` (except ${rsx(r.gap)} we can’t place)` : ''}. The other cards are other views of the same month.</p></section>`;
  }
  function fullSheet(r, c) {
    const st = S(), x = st.aovFull && leverList(r, c).find((y) => y.k === st.aovFull);
    if (!x) return '';
    return `<div class="aov-full" role="dialog" aria-modal="true" aria-label="${esc(x.t)}"><div class="aov-fh"><div><p class="aov-eye">${x.t} · ${c.cur} vs ${c.prev}</p><h3>${x.q}</h3></div><button type="button" class="aov-btn" data-aovfullclose="1">✕ Close</button></div><div class="aov-fb">${x.rows(true)}</div></div>`;
  }

  function headline(r, c, stepper) {
    const { noBand, capped, prev, cur } = c, real = c.real && !c.oneOffMove, d = r.delta, dp = r.aov[0] ? d / r.aov[0] * 100 : 0, d0 = Math.round(d) === 0;
    const move = `${d < 0 ? 'Down' : 'Up'} ${rsx(d)} an order (${d < 0 ? '−' : '+'}${Math.abs(dp).toFixed(Math.abs(dp) < 10 ? 1 : 0)}%)`;
    const offs = (r.rows || []).filter((p) => p.oneOff), offSum = offs.reduce((t, p) => t + p.total, 0), share = d ? offSum / d : 0;
    const say = d0 ? `No change from ${prev}.`
      : c.oneOffMove ? `${move}, but ${rsx(offSum)} of it is ${offs.length} one-off product${offs.length === 1 ? '' : 's'}. Without ${offs.length === 1 ? 'it' : 'them'}, inside the usual ±${rsx(r.noise.band)} swing.`
      : noBand ? `${move}. ${capped ? 'Too many orders to read each one' : 'Too few orders'} to tell this from chance.`
      : real ? `${move}. Bigger than the usual ±${rsx(r.noise.band)} swing, so this is real.`
      : `Held steady: inside the usual ±${rsx(r.noise.band)} swing. Nothing to chase in AOV.`;
    const ds = r.sales[1] - r.sales[0], oP = pct(r.orders[0], r.orders[1]), against = real && Math.round(d) && Math.sign(ds) !== Math.sign(d);
    let sales = `${against && ds > 0 ? 'Sales still grew' : ds >= 0 ? 'Sales grew' : 'Sales fell'} ${rs(Math.abs(ds))}: ${inr.format(r.orders[1])} orders vs ${inr.format(r.orders[0])}.`;
    if (!real && Math.abs(oP) >= 15) sales = `Orders ${oP < 0 ? 'fell' : 'rose'} ${Math.abs(oP)}% (${inr.format(r.orders[1])} vs ${inr.format(r.orders[0])}), so sales ${ds >= 0 ? 'grew' : 'fell'} ${rs(Math.abs(ds))}. That is the story this month${oP < 0 ? ': see <a class="aov-go" href="#brand">Brand report</a> and <a class="aov-go" href="#best">Out now</a>' : ''}.`;
    const notes = [];
    if (real && offs.length && share >= 0.4) notes.push(share >= 0.95 ? `All of the ${d < 0 ? 'drop' : 'rise'} comes from ${offs.length} one-off product${offs.length === 1 ? '' : 's'} (under 5 orders each): single orders, not a trend.` : `${Math.round(share * 10)} in 10 rupees of the ${d < 0 ? 'drop' : 'rise'} are ${offs.length} one-off product${offs.length === 1 ? '' : 's'} (under 5 orders each): single orders, not a trend.`);
    const dr = r.drafts;
    if (dr && Math.max(...dr.share) >= 0.1 && dr.store && dr.store.delta != null) notes.push(`Staff-typed (draft) orders were ${Math.round(Math.max(...dr.share) * 100)}% of sales. Without them: ${rsx(dr.store.aov[0])} → <b>${rsx(dr.store.aov[1])}</b>, ${dr.store.real == null ? 'too few to test' : dr.store.real ? 'still more than the usual swing' : 'inside the usual swing'}.`);
    const jk = (r.junk || []).map((j, i) => (j && j.n ? `${j.n} in ${i ? cur : prev}` : '')).filter(Boolean);
    const shop = jk.length ? `<p class="muted small">Left out: test or junk orders worth crores (${jk.join(', ')}). Shopify’s own report still counts them.</p>`
      : r.shopAov && r.shopAov[1] != null && Math.abs(r.shopAov[1] - r.aov[1]) >= Math.max(5, 0.005 * r.aov[1]) ? `<p class="muted small">Shopify’s own report says ${rsx(r.shopAov[1])}: it counts some orders differently (see How it’s counted).</p>` : '';
    return `<section class="panel aov-hero${c.real ? '' : ' aov-calm'}"><div class="hl">${stepper}
        <p class="aov-eye">Average order value</p>
        <h1 class="hn"><b>${rsx(r.aov[1])}</b><span class="was">${cur} · was ${rsx(r.aov[0])} in ${prev}</span><span class="sr">AOV ${d0 ? 'no change' : `${d < 0 ? 'down' : 'up'} ${rsx(d)}`} vs ${prev}</span></h1>
        <p class="aov-say${real && !c.oneOffMove ? (d < 0 ? ' is-neg' : d > 0 ? ' is-good' : '') : ''}">${say}</p>
        ${c.yoy ? `<p class="aov-sales${c.yoyTone ? ` ${c.yoyTone}` : ''}">${c.yoy}</p>` : ''}
        <p class="aov-sales${Math.round(ds) > 0 ? ' is-good' : Math.round(ds) < 0 ? ' is-bad' : ''}">${sales}</p>
        ${notes.map((n) => `<p class="aov-note">${n}</p>`).join('')}${shop}
      </div><div class="aov-trw">${c.trend}</div></section>`;
  }

  /* ---------- the bridge ---------- */
  function bridgeLines(r) {
    const t = r.terms, d = r.delta, raw = [];
    raw.push({ v: t.reach, label: t.reach < 0 ? 'Cheaper mix of products' : 'Pricier mix of products', sub: 'which products orders had' });
    raw.push({ v: t.spend, label: t.spend < 0 ? 'Less spent per product' : 'More spent per product', sub: 'price, size or pieces' });
    const offs = (r.offers || []).filter((o) => (t.discount < 0 ? o.change > 0 : o.change < 0)).slice(0, 2).map((o) => `“${esc(o.k)}”`);
    raw.push({ v: t.discount, label: t.discount < 0 ? 'More discount' : 'Less discount', sub: offs.length ? offs.join(', ') : '' });
    if (Math.round(t.gifts)) raw.push({ v: t.gifts, label: 'Free gifts', sub: '95%+ off' });
    if (Math.round(t.other)) raw.push({ v: t.other, label: 'Custom items', sub: 'no product in Shopify' });
    const small = (x) => Math.abs(x.v) < 10 || Math.abs(x.v) < 0.05 * Math.abs(d);
    const keep = raw.filter((x) => !small(x)), rest = raw.filter(small).reduce((s, x) => s + x.v, 0);
    if (Math.round(rest)) keep.push({ v: rest, label: 'Other small changes', sub: '' });
    return keep;
  }
  function bridge(r, c) {
    const lines = bridgeLines(r), d = r.delta;
    let run = r.aov[0]; const pts = [r.aov[0]];
    for (const l of lines) { run += l.v; pts.push(run); }
    pts.push(r.aov[1]);
    const lo0 = Math.min(...pts), hi0 = Math.max(...pts), pad = (hi0 - lo0 || hi0 * 0.1) * 0.5, lo = Math.max(0, lo0 - pad), hi = hi0 + pad * 0.2;
    const x = (v) => ((v - lo) / (hi - lo || 1) * 100);
    const push = (v) => c.real && Math.round(v) && Math.sign(v) === Math.sign(d);
    let at = r.aov[0];
    const steps = lines.map((l) => {
      const from = at; at += l.v;
      return `<button class="wf-r wf-s" data-aovgo="products" type="button" aria-label="${esc(l.label)}: ${sgn(l.v)}${rsx(l.v)} an order. Show the products"><span class="wl">${l.label}${l.sub ? `<small>${l.sub}</small>` : ''}</span><span class="wt"><i class="${push(l.v) ? 'w-push' : 'w-calm'}" style="left:${Math.min(x(from), x(at)).toFixed(2)}%;width:${Math.max(0.8, Math.abs(x(at) - x(from))).toFixed(2)}%"></i></span><b class="${push(l.v) ? 'neg' : ''}">${sgn(l.v)}${rsx(l.v)}</b></button>`;
    }).join('');
    /* totals are a mark at the value: a bar from a cut-off axis would exaggerate the move */
    const total = (label, v, cls) => `<div class="wf-r wf-t"><span class="wl">${label}</span><span class="wt"><i class="w-mk ${cls}" style="left:${x(v).toFixed(2)}%"></i></span><b>${rsx(v)}</b></div>`;
    const title = !c.real || !Math.round(d) ? `How ${c.prev} became ${c.cur}, per order` : `Where the ${rsx(d)} ${d < 0 ? 'went' : 'came from'}`;
    const mix = c.real ? [['who', 'the mix of new and returning buyers'], ['channel', 'the mix of sales channels']].filter(([k]) => r[k] && r[k].covered && Math.abs(r[k].share) >= 0.2 * Math.abs(d)).map(([k, w]) => `<p class="muted small">Seen another way, ${w} accounts for ${per(r[k].share)} of it.</p>`).join('') : '';
    return `<div class="panel" id="aov-bridge"><div class="panel-head"><h2>${title}</h2></div><div class="wf">${total(`${c.prev} average`, r.aov[0], 'w-pre')}${steps}${total(`${c.cur} average`, r.aov[1], 'w-cur')}</div>${mix}</div>`;
  }

  /* ---------- products ---------- */
  function chip(o, hot) {
    if (!o || !o.b) return '<span class="ap-c"></span>';
    if (!o.trust) return '<span class="ap-c"><em class="ap-q" title="Our stock count for this product isn’t reliable this month">?</em></span>';
    const b = o.b;
    if (b.all) return `<span class="ap-c"><em class="${hot ? 'ap-out' : 'ap-some'}" title="${o.partial ? 'Every selling size' : 'Every size'} empty all or part of the day">Out ${b.all} of ${b.days} days</em></span>`;
    if (b.some) return `<span class="ap-c"><em class="ap-some" title="Some sizes empty">Sizes out ${b.some} days</em></span>`;
    if (b.off) return `<span class="ap-c"><em class="ap-q" title="Not on the website">Off site ${b.off} days</em></span>`;
    return '<span class="ap-c"></span>';
  }
  function products(r, c) {
    const all = (r.rows || []).filter((p) => !p.oneOff).sort((a, b) => Math.abs(b.total) - Math.abs(a.total));
    const top = all.slice(0, 8), more = all.slice(8), offs = (r.rows || []).filter((p) => p.oneOff);
    if (!top.length && !offs.length) return '';
    const items = top.map((p) => ({ p, v: p.total }));
    const offSum = offs.reduce((t, p) => t + p.total, 0);
    const max = Math.max(...items.map((i) => Math.abs(i.v)), Math.abs(offSum), 1);
    const bar = (v) => `<span class="ap-bar" aria-hidden="true"><i class="${c.real && Math.round(v) ? (v < 0 ? 'w-push' : 'w-gain') : 'w-calm'} ${v < 0 ? 'l' : 'r'}" style="width:${Math.max(2, Math.round(Math.abs(v) / max * 50))}%"></i></span>`;
    const sub = (p) => (p.o[0] === 0 ? `new: ${inr.format(p.o[1])} orders · ${kx(p.spend[1])}`
      : p.o[1] === 0 ? `${inr.format(p.o[0])} orders → none`
      : `${inr.format(p.o[0])}→${inr.format(p.o[1])} orders · ${kx(p.spend[0])}→${kx(p.spend[1])}`);
    const pic = (p) => `<span class="ap-pic">${p.image ? `<img src="${esc(p.image + (p.image.includes('?') ? '&' : '?') + 'width=96')}" alt="" width="40" height="40" loading="lazy" decoding="async" referrerpolicy="no-referrer">` : ''}</span>`;
    const val = (v) => `<b class="ap-v ${c.real && Math.round(v) ? (v < 0 ? 'neg' : 'gain') : ''}">${sgn(v)}${rsx(v)}</b>`;
    const rows = items.map(({ p, v }) => `<div class="ap-r">${pic(p)}<span class="ap-n"><b>${nameOf(p)}</b><small>${sub(p)}</small></span>${chip(p.out, c.real)}${bar(v)}${val(v)}</div>`).join('');
    const offRow = offs.length ? `<div class="ap-r ap-off"><span class="ap-pic"></span><span class="ap-n"><b>${offs.length} one-off product${offs.length === 1 ? '' : 's'}</b><small>under 5 orders each</small></span><span class="ap-c"></span>${bar(offSum)}${val(offSum)}</div>` : '';
    const restN = more.length + (r.rest && r.rest.n ? r.rest.n : 0), restV = more.reduce((t, p) => t + p.total, 0) + (r.rest ? (r.rest.reach || 0) + (r.rest.spendFx || 0) : 0);
    const q = top.some((p) => p.out && p.out.b && !p.out.trust);
    return `<div class="panel" id="aov-products"><div class="panel-head"><h2>${c.real ? 'Products that moved it' : 'Products that moved most'}, ₹ per order</h2></div>
      <div class="ap">${rows}${offRow}</div>
      ${restN ? `<p class="muted small">${inr.format(restN)} other products: ${sgn(restV)}${rsx(restV)} together.</p>` : ''}
      ${q ? '<p class="muted small">? = our stock count for that product isn’t reliable this month.</p>' : ''}</div>`;
  }

  function aovView() {
    const st = S(), mode = modeOf(), j = (st.aov || {})[mode.key];
    if (!j) { load(mode); return LOADING; }
    if (j.loading) return LOADING;
    if (j.error) return `<section class="headline"><h1>Couldn’t read AOV.</h1><p>${esc(j.error)}</p><p><button class="btn" id="aov-retry">Try again</button></p></section>`;
    const r = j.aov || {};
    const pl = r.labels;
    const stepper = j.month ? (() => { const pv = step(j.month, -1), nx = step(j.month, 1); return `<div class="mstep-g aov-step"><button class="mstep" data-aovm="${pv}" ${pv >= step(j.last, -12) ? '' : 'disabled'} aria-label="Month before">◀</button><span class="mname" aria-live="polite">${pv.slice(0, 4) === j.month.slice(0, 4) ? `${mShort(j.month)} vs ${mShort(pv)} ${j.month.slice(0, 4)}` : `${mShort(j.month)} ${j.month.slice(0, 4)} vs ${mShort(pv)} ${pv.slice(0, 4)}`}</span><button class="mstep" data-aovm="${nx}" ${nx <= j.last ? '' : 'disabled'} aria-label="Month after">▶</button></div>`; })()
      : `<div class="mstep-g aov-step"><button class="mstep" data-aovm="${j.last}" aria-label="Last whole month">◀</button><span class="mname" aria-live="polite">${pl ? `${esc(pl[1])} vs ${esc(pl[0])}` : 'This period'}</span><button class="mstep" disabled aria-label="Later">▶</button></div>`;
    if (!r.ok) {
      const h = r.reason === 'no-shopify' ? 'AOV needs Shopify’s sales reports.' : r.reason === 'no-orders' ? 'No orders in one of the two periods.' : r.reason === 'no-days' ? 'No whole day in this period yet.' : 'Couldn’t read AOV.';
      const p = r.reason === 'no-shopify' ? 'This store isn’t pulled from Shopify yet. Ask the brand for a Shopify read-only access key, then add it on the Data page.' : r.reason === 'no-orders' || r.reason === 'no-days' ? 'Pick another period in the bar above.' : esc(r.error || '');
      return `<section class="headline"><h1>${h}</h1>${p ? `<p>${p}</p>` : ''}${r.error ? '<p><button class="btn" id="aov-retry">Try again</button></p>' : ''}</section><div class="monthbar">${stepper}</div>`;
    }
    const capped = (r.capped || []).includes('ord'), noBand = !r.noise, real = !!(r.noise && r.noise.real);
    const storeReal = !!(r.drafts && Math.max(...r.drafts.share) >= 0.1 && r.drafts.store && r.drafts.store.real);
    /* a real move that one-off products carry: without them the move is inside the swing (the band is the all-orders one, so
       this is a close reading, not a new test), so the page reads it calmly */
    const offSum = (r.rows || []).filter((p) => p.oneOff).reduce((t, p) => t + p.total, 0);
    const oneOffMove = real && !storeReal && !!r.noise && Math.round(offSum) !== 0 && Math.sign(offSum) === Math.sign(r.delta) && Math.abs(r.delta - offSum) < r.noise.band;
    /* 4.22.0: the headline is read on all orders; staff-typed orders that change the picture get their own note and card */
    const c = { real: real && !oneOffMove, oneOffMove, noBand, capped, prev: r.labels ? r.labels[0] : mShort(r.months[0]), cur: r.labels ? r.labels[1] : mShort(r.months[1]) };
    const tr = trendOf(j.month || ''); c.trend = tr.svg; c.yoy = j.month ? tr.yoy : ''; c.yoyTone = j.month ? tr.tone : '';
    const how = `<details class="how" id="aov-how"><summary>How it’s counted</summary><p class="muted small">AOV = (sales − discounts) ÷ orders, before tax and shipping. The steps add up to the move${Math.abs(r.gap) >= 1 ? `, except ${rsx(r.gap)} we can’t place` : ''}. “Mix of products” = the change in the share of orders that had each product; “spent per product” = the change in its ₹ per order that had it, before discount (price, size or pieces). Free gifts (95%+ off) and custom items (no product) are their own steps; steps under ₹10 or 5% of the move are joined as “Other small changes”. A one-off product had under 5 orders in both months. Each product’s ₹ is its share of the change in the average order; its second line shows orders and ₹ per order that had it. When one-off products carry a move that would be inside the usual swing without them, the page reads it calmly. The usual swing is how much AOV moves by chance, worked out from every order’s value. Stock days come from our own stock record. The 13-month line leaves out staff-typed orders and junk orders, so it can differ a little from the figure above. Bigger baskets: a line at 95%+ off is a gift, a line under 15% of the month’s middle order per piece is an add-on, the rest are products; orders with 2+ different products count. A card shows only when its factor moved this month. Nothing here says what caused a move: it shows what moved.${r.shopAov && r.shopAov[1] != null ? ' Shopify’s own report counts some orders (such as staff-typed ones) differently, so its figure can differ.' : ''}${r.capped && r.capped.length ? ' Some reads hit Shopify’s row limit, so lists may be short.' : ''} Read ${esc(A.dt(r.at))}.</p></details>`;
    return `${headline(r, c, stepper)}
      ${levers(r, c)}
      ${products(r, c)}
      ${fullSheet(r, c)}
      ${how}`;
  }

  document.addEventListener('click', (e) => {
    if (!A) return;
    const t = e.target.closest('[data-aovm], [data-aovgo], [data-aovlv], [data-aovfull], [data-aovfullclose], #aov-retry');
    if (!t) return;
    const st = S();
    if (t.dataset.aovlv) { st.aovOpen = st.aovOpen === t.dataset.aovlv ? null : t.dataset.aovlv; A.render(); if (st.aovOpen) document.getElementById('aov-dp')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); return; }
    if (t.dataset.aovfull) { st.aovFull = t.dataset.aovfull; A.render(); return; }
    if (t.dataset.aovfullclose) { st.aovFull = null; A.render(); return; }
    if (t.id === 'aov-retry') { delete (st.aov || {})[modeOf().key]; A.render(); return; }
    if (t.dataset.aovgo) { document.getElementById(`aov-${t.dataset.aovgo}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' }); return; }
    /* ◀ ▶ pick a whole month: the shared bar follows (as a custom range of that month) */
    A.state.days = monthRange(t.dataset.aovm); st.aovOpen = null; A.render(); if (A.paintRange) A.paintRange();
  });

  document.addEventListener('keydown', (e) => { if (A && e.key === 'Escape' && S().aovFull) { S().aovFull = null; A.render(); } });

  window.SW_AOV = { init(ctx) { A = ctx; }, views: { aov: aovView }, checks, bridgeLines };
})();

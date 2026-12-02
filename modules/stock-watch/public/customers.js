/* 4.19.0 (LOGIC §42, ADR-0023): Customers — do new buyers come back, when, and what is a new buyer worth.
 *   hero      "6.0% of new buyers come back within 90 days" + first order + repeat orders = sales per new buyer in 90 days,
 *             and what that means for ads; the come-back curve over a year (Kaplan–Meier).
 *   cohorts   by month of first order: share back within 30 … 360 days (a heat map).
 *   products  first products with 30+ buyers: only real differences are listed; the rest sit behind one tap.
 * Data: GET /api/customers (worked out once a store day; while it reads, the page asks again every 4 s). */
(() => {
  'use strict';
  let A = null;
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const esc = (x) => A.esc(x);
  const inr = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
  const rs = (x) => (x == null ? '' : window.SW_BRAND ? SW_BRAND.rs(x) : `₹${inr.format(Math.round(x))}`);
  const rsx = (x) => `₹${inr.format(Math.round(x))}`;
  const pc = (x, d = 1) => (x == null ? '' : `${(x * 100).toFixed(x < 0.1 && d ? 1 : 0)}%`);
  const mLabel = (m) => `${MON[+m.slice(5, 7) - 1]} ’${m.slice(2, 4)}`;
  const S = () => A.state;
  let poll = null;

  async function load(force) {
    const st = S();
    if (st.cust && !force) return;
    if (!st.cust) st.cust = { loading: true };
    try { const j = await A.api('/api/customers'); st.cust = j; if (j.running) { clearTimeout(poll); poll = setTimeout(() => load(true), 4000); } }
    catch (e) { st.cust = { error: e.message }; }
    if (st.view === 'customers') A.render();
  }

  /* the come-back curve: % back by day, 0–365 */
  function curveSvg(c, store) {
    if (!c || c.length < 5) return '';
    const W = 360, H = 150, maxT = c[c.length - 1].t, maxY = Math.max(0.02, ...c.map((p) => p.back)) * 1.15;
    const x = (t) => (t / maxT * W).toFixed(1), y = (v) => (H - v / maxY * H).toFixed(1);
    const pts = `0,${H} ` + c.map((p) => `${x(p.t)},${y(p.back)}`).join(' ');
    const marks = [[30, store.back30], [90, store.back90], [180, store.back180], [365, store.back365]].filter(([t, v]) => v != null && t <= maxT + 2);
    return `<figure class="cu-curve" aria-label="Share of new buyers who ordered again, by days since their first order"><svg viewBox="-4 -18 ${W + 8} ${H + 36}" role="img">
      <polygon class="cu-area" points="${pts} ${x(maxT)},${H}"/><polyline class="cu-line" points="${pts}" vector-effect="non-scaling-stroke"/>
      ${marks.map(([t, v]) => `<g><line class="cu-tick" x1="${x(t)}" x2="${x(t)}" y1="${y(v)}" y2="${H}"/><circle class="cu-dot" cx="${x(t)}" cy="${y(v)}" r="3.5"/><text class="cu-val" x="${x(t)}" y="${Number(y(v)) - 8}">${pc(v)}</text><text class="cu-ax" x="${x(t)}" y="${H + 14}">${t === 365 ? '1 year' : `${t} days`}</text></g>`).join('')}
      <line class="cu-base" x1="0" x2="${W}" y1="${H}" y2="${H}"/></svg></figure>`;
  }

  function hero(r) {
    const s = r.store, per100 = s.back90 == null ? null : Math.round(s.back90 * 100);
    const f = s.firstOrder == null ? null : Math.round(s.firstOrder), v = s.value90 == null ? null : Math.round(s.value90), rep = v == null ? null : v - f, repShare = s.firstOrder > 0 && rep != null ? rep / s.firstOrder : null;
    const verdict = repShare == null ? '' : repShare < 0.15
      ? `Repeat orders add only ${pc(Math.max(0, repShare), 0)} in 90 days. Judge ad spend on the first order.`
      : `Repeat orders add ${pc(repShare, 0)} in 90 days, so a new buyer is worth more than the first order.`;
    return `<section class="panel cu-hero">
      <div class="cu-h">
        <p class="cu-eye">New buyers, ${esc(MON[+r.from.slice(5, 7) - 1])} ${r.from.slice(0, 4)} to now</p>
        <h1 class="cu-big">${per100 == null ? `Too early to tell<small class="cu-early">Fewer than 30 new buyers have had 90 days yet (${inr.format(r.complete)} so far).</small>` : `<b>${pc(s.back90)}</b> of new buyers come back within 90&nbsp;days`}</h1>
        ${s.value90 == null ? '' : `<div class="cu-worth"><span><b>${rsx(f)}</b><small>first order</small></span><i aria-hidden="true">${rep < 0 ? '−' : '+'}</i><span><b>${rsx(Math.abs(rep))}</b><small>${rep < 0 ? 'later returns' : 'repeat orders'}</small></span><i aria-hidden="true">=</i><span><b>${rsx(v)}</b><small>sales per new buyer in 90 days</small></span></div>`}
        <p class="cu-say">${verdict}</p>
        <p class="muted small">${[s.ci ? `Range ${pc(s.ci.low)}–${pc(s.ci.high)}` : '', s.medianGap == null ? '' : `those who return usually do within ${s.medianGap} days`].filter(Boolean).join(' · ')}</p>${r.capped ? '<p class="muted small">Some days had more rows than Shopify returns in one read, so a few orders may be missing.</p>' : ''}
      </div>
      ${curveSvg(r.curve, s)}
    </section>`;
  }

  function cohorts(r) {
    /* a month shows when it has at least one filled cell; each column is shaded against itself, so the colour compares months
       (not how long a month has been watched); months with under 200 buyers are greyed: too few to compare */
    const rows = r.cohorts.filter((c) => c.buyers >= 30 && c.cells.some((x) => x.back != null)).slice().reverse(); if (!rows.length) return '';
    const cols = rows[0].cells.map((c) => c.d);
    const colMax = cols.map((d, i) => Math.max(0.005, ...rows.filter((c) => c.buyers >= 200).map((c) => c.cells[i].back || 0)));
    const PH = new Set([60, 120, 270]);
    const cell = (v, i, few) => {
      const ph = PH.has(cols[i]) ? ' class="cu-ph"' : '';
      if (v == null) return `<td${ph ? ' class="cu-na cu-ph"' : ' class="cu-na"'} aria-label="not yet"></td>`;
      const a = few ? 0.06 : Math.min(0.75, 0.08 + 0.67 * v / colMax[i]);
      return `<td${ph} style="--a:${a.toFixed(2)}"><span>${pc(v, 0)}</span></td>`;
    };
    return `<div class="panel" id="cu-months"><div class="panel-head"><h2>By month of first order</h2></div>
      <table class="cu-heat"><thead><tr><th>First order</th><th class="r">Buyers</th>${cols.map((d) => `<th${PH.has(d) ? ' class="cu-ph"' : ''}>${d === 360 ? '1 yr' : `${d} d`}</th>`).join('')}<th class="r"><span class="cu-lg">Sales per buyer, 90 days</span><span class="cu-sm">₹ per buyer</span></th></tr></thead>
      <tbody>${rows.map((c) => { const few = c.buyers < 200; return `<tr${few ? ' class="cu-few"' : ''}><th scope="row">${mLabel(c.month)}</th><td class="r">${inr.format(c.buyers)}</td>${c.cells.map((x, i) => cell(x.back, i, few)).join('')}<td class="r">${c.value90 == null ? '' : rsx(c.value90)}</td></tr>`; }).join('')}</tbody></table>
      <p class="muted small">Share back within that many days. Darker = more came back. Grey: under 200 buyers. Hatched: too soon.</p></div>`;
  }

  function products(r) {
    const called = r.products.filter((p) => p.verdict !== 'like'), rest = r.products.filter((p) => p.verdict === 'like').sort((a, b) => b.buyers - a.buyers);
    if (!called.length && !rest.length) return '';
    const all = [...called, ...rest], s = r.store.back90, hi = Math.max(s * 2, ...all.map((p) => p.ci.high)) * 1.05, x = (v) => `${(v / hi * 100).toFixed(1)}%`;
    const back = called.filter((p) => p.verdict === 'back'), once = called.filter((p) => p.verdict === 'once');
    const lead = called.length
      ? `${back.length ? `${back.length} first product${back.length === 1 ? '' : 's'} bring${back.length === 1 ? 's' : ''} buyers back more than the rest of the store` : ''}${back.length && once.length ? '; ' : ''}${once.length ? `${once.length} ${once.length === 1 ? 'is' : 'are'} mostly bought once` : ''}.`
      : `No first product brings buyers back more or less than the rest. The ${r.products.length} products with 30+ buyers all sit within luck of the store’s ${pc(s)}.`;
    const firsts = r.complete || 1, gone = r.noLead / firsts;
    const noLead = gone >= 0.1 ? ` <span class="muted">${pc(gone, 0)} of first orders had no product in Shopify (custom or deleted items), so aren’t in this list.</span>` : '';
    const row = (p) => `<div class="cu-p">
        <span class="cu-pic">${p.image ? `<img src="${esc(p.image + (p.image.includes('?') ? '&' : '?') + 'width=96')}" alt="" width="40" height="40" loading="lazy" decoding="async" referrerpolicy="no-referrer">` : ''}</span>
        <span class="cu-pn"><b>${esc(p.title)}</b><small>${inr.format(p.buyers)} buyers · ${rsx(p.value90)} per buyer, 90 days${p.verdict === 'back' ? ' · <em class="cu-chip">brings buyers back</em>' : p.verdict === 'once' ? ' · <em class="cu-chip cu-once">mostly bought once</em>' : ''}</small>
        <span class="cu-plot" title="${pc(p.rate)} came back (likely ${pc(p.ci.low)}–${pc(p.ci.high)})"><i class="cu-ci" style="left:${x(p.ci.low)};width:${x(p.ci.high - p.ci.low)}"></i><i class="cu-pt" style="left:${x(p.rate)}"></i></span></span>
        <b class="cu-pv">${pc(p.rate)}</b></div>`;
    const list = (ps) => `<div class="cu-ps" style="--s:${x(s)}">${ps.map(row).join('')}</div>`;
    const shown = called.slice(0, 12), more = [...called.slice(12), ...rest];
    return `<div class="panel" id="cu-products"><div class="panel-head"><h2>Does the first product matter?</h2></div>
      <p class="cu-lead">${lead}${noLead}</p>
      ${shown.length ? list(shown) : ''}
      ${more.length ? `<details class="cu-more"><summary>Show ${more.length === 1 ? 'the other product' : shown.length ? `the other ${inr.format(more.length)} products` : `all ${inr.format(more.length)} products`}</summary><p class="muted small">Dot: share back in 90 days. Bar: likely range. Dashed line: the store, ${pc(s)}.</p>${list(more)}</details>` : ''}</div>`;
  }

  function view() {
    const st = S(), j = st.cust;
    if (!j || j.loading) { load(); return '<p class="muted pad">Reading 15 months of orders from Shopify (about 20 seconds).</p>'; }
    if (j.error) return `<section class="headline"><h1>Couldn’t read customers.</h1><p>${esc(j.error)}</p><p class="muted">Reload in a minute. If it keeps failing, the store’s Shopify access needs checking on the Data page.</p></section>`;
    if (j.running && !j.customers) return '<p class="muted pad">Reading 15 months of orders from Shopify (about 20 seconds).</p>';
    const r = j.customers || {};
    if (!r.ok) return `<section class="headline"><h1>${r.reason === 'no-shopify' ? 'Customers needs Shopify’s sales reports.' : 'Couldn’t read customers.'}</h1><p>${esc(r.error || (r.reason === 'no-shopify' ? 'This store isn’t pulled from Shopify yet. Ask the brand for a Shopify read-only access key, then add it on the Data page.' : 'Reload in a minute; the Data page shows whether Shopify access works.'))}</p></section>`;
    if (r.empty || !r.buyers) return '<section class="headline"><h1>No new buyers to follow yet.</h1></section>';
    const how = `<details class="how" id="cu-how"><summary>How it’s counted</summary><p class="muted small">A new buyer is a customer whose first order ever (Shopify’s own new/returning flag) falls in the last 15 months. Orders with no customer (guest checkouts) can’t be followed${r.coverage && r.coverage.idShare != null ? `: here ${pc(1 - r.coverage.idShare)} of orders` : ''}. Two orders on one day count once. Came back = a later order. An order within 7 days after the first order was wholly cancelled or returned is that order placed again, not a come-back${r.replaced ? `: ${inr.format(r.replaced)} such` : ''}. The curve counts each buyer only for the days they have had, so recent buyers don’t pull it down; 90-day figures use buyers whose first order is 90+ days old. ${inr.format(r.complete)} buyers have been followed for 90+ days. Sales per buyer = net sales (after discounts and returns booked so far) from the first order through day 90; the first order is that minus the come-back orders, so the two add up. These are sales, not profit: GST, product, shipping and ad costs are not taken off. Shoppers using two emails or phones count as two buyers; subscription renewals count as come-backs.${r.smallBuyers ? ` ${inr.format(r.smallBuyers)} buyers started with products bought by under 30 new buyers.` : ''} A product’s range is its 95% Wilson interval. A product is called out only when it differs from the rest of the store after allowing for testing many products at once (Benjamini–Hochberg, 5% false discoveries): with 70 products, about 3 would look different by luck alone. No names, emails or phones are read: only customer ids, added up.</p></details>`;
    return `${hero(r)}${cohorts(r)}${products(r)}${how}`;
  }

  window.SW_CUST = { init(ctx) { A = ctx; }, views: { customers: view }, reset() { if (A) A.state.cust = null; } };
})();

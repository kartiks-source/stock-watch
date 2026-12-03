/* 4.20.0 (LOGIC §43, ADR-0024): Leaks — where the brand lost ₹ it could have kept, last month and this month so far.
 *   alarm   yesterday the checkout stopped turning checkouts into paid orders (red, first, with what to check today)
 *   total   ₹ lost last month across the leaks we can measure
 *   rows    one per leak, ranked by last month's ₹: what happened, ₹ last month, ₹ this month, and the fix
 *   cannot  leaks Shopify can't show for this brand, said in one grey line each, with where to look instead
 * Data: GET /api/leaks (worked out once a store day; while it reads, the page asks again every 4 s). */
(() => {
  'use strict';
  let A = null, poll = null;
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const esc = (x) => A.esc(x);
  const inr = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
  const rs = (x) => (x == null ? '' : window.SW_BRAND ? SW_BRAND.rs(x) : `₹${inr.format(Math.round(x))}`);
  const mName = (m) => MON[+m.slice(5, 7) - 1];
  const dLabel = (k) => `${+k.slice(8, 10)} ${MON[+k.slice(5, 7) - 1]}`;
  const pc = (x) => `${(x * 100).toFixed(x < 0.1 ? 1 : 0)}%`;
  const S = () => A.state;
  const LOADING = '<p class="muted pad">Reading orders and checkouts from Shopify (about 20 seconds).</p>';

  async function load(force) {
    const st = S();
    if (st.leaks && !force) return;
    if (!st.leaks) st.leaks = { loading: true };
    try { const j = await A.api('/api/leaks'); st.leaks = j; if (j.running) { clearTimeout(poll); poll = setTimeout(() => load(true), 4000); } }
    catch (e) { st.leaks = { error: e.message }; }
    if (st.view === 'leaks') A.render();
  }

  /** the leak rows from the answer: { key, name, v: [prev, cur], what, fix, link } ; plus the ones Shopify can't show */
  function rowsOf(r) {
    const [pm, cm] = r.months, rows = [], cannot = [];
    const st = r.stock || {};
    if (st.show && (st.months[pm] != null || st.months[cm] != null)) {
      rows.push({ key: 'stock', name: 'Best sellers out of stock', v: [st.months[pm], st.months[cm]], what: 'Sales best sellers would have made on the days they were empty.', fix: 'Restock the top of the list first.', link: ['#best', 'Out now'] });
    } else cannot.push('Best sellers out of stock: the stock count isn’t reliable enough yet to put a ₹ on it. <a class="lk-go" href="#brand">Brand report</a>');
    const c = r.cancel || {}, P = c[pm], C = c[cm];
    if (P) {
      const codRate = P.cod.orders ? P.cod.cancelled / P.cod.orders : 0, preRate = P.prepaid.orders ? P.prepaid.cancelled / P.prepaid.orders : 0;
      const what = `${mName(pm)}: ${inr.format(P.cod.cancelled)} of ${inr.format(P.cod.orders)} COD orders cancelled (${pc(codRate)}), ${inr.format(P.prepaid.cancelled)} of ${inr.format(P.prepaid.orders)} prepaid (${pc(preRate)}).${P.again.n ? ` ${inr.format(P.again.n)} more were placed again by the same customer, so aren’t counted.` : ''}${P.noStock && P.noStock.n ? ` ${inr.format(P.noStock.n)} cancelled for no stock are in the stock-out row.` : ''}${P.skipped && P.skipped.n ? ` ${inr.format(P.skipped.n)} the brand marked fraud or staff (${rs(P.skipped.amt)}) aren’t counted.` : ''}`;
      const codHeavy = P.cod.amt >= 0.6 * P.lost && codRate >= 0.05 && codRate >= 3 * Math.max(preRate, 0.005);
      const keptAvg = P.kept && P.kept.n ? P.kept.amt / P.kept.n : null, lostN = P.cod.cancelled + P.prepaid.cancelled, lostAvg = lostN ? P.lost / lostN : null;
      const bigCod = keptAvg && lostAvg && lostAvg >= 1.5 * keptAvg && P.cod.amt >= 0.6 * P.lost;
      const over = keptAvg ? Math.max(1000, Math.round(keptAvg * 1.5 / 1000) * 1000) : 0;
      const fix = bigCod ? `Big COD orders get cancelled (${rs(lostAvg)} each vs ${rs(keptAvg)} kept): call to confirm, or take an advance, on COD over ₹${inr.format(over)}.`
        : codHeavy ? 'Confirm every COD order on WhatsApp within the hour, and offer a small prepaid discount.'
        : P.prepaid.amt > P.cod.amt ? 'Paid orders are being cancelled: find out why (delivery time, stock, payment refunds).'
        : 'Ask the brand why orders are cancelled, and confirm COD orders before they ship.';
      rows.push({ key: 'cancel', name: 'Cancelled orders', v: [P.lost, C ? C.lost : null], what, fix });
    }
    const k = r.checkout || {};
    if (k.native && k.months) {
      const bp = k.months[pm].days, bc = k.months[cm].days, all = [...bp, ...bc];
      const what = all.length ? `${all.length} day${all.length === 1 ? '' : 's'} with far fewer paid orders than usual. Normally ${pc(k.normal)} of checkouts pay.<br>${all.slice(-4).map((b) => `${dLabel(b.day)}: ${inr.format(b.paid)} of ${inr.format(b.checkouts)} paid`).join(' · ')}` : `No bad days: about ${pc(k.normal)} of checkouts pay, every day.`;
      rows.push({ key: 'checkout', name: 'Checkout failing on some days', v: [k.months[pm].lost, k.months[cm].lost], what, fix: 'On a bad day, check the payment gateway, the COD option and the delivery date shown at checkout, that same day.' });
    } else if (k.native === false) cannot.push('Checkout drop-offs: this brand’s checkout runs on an outside app (Shiprocket, Fastrr or GoKwik), so Shopify can’t see it. Check that app’s abandoned-checkout report.');
    rows.sort((a, b) => (b.v[0] || 0) - (a.v[0] || 0));
    return { rows, cannot };
  }

  function view() {
    const st = S(), j = st.leaks;
    if (!j || j.loading) { load(); return LOADING; }
    if (j.error) return `<section class="headline"><h1>Couldn’t read leaks.</h1><p>${esc(j.error)}</p><p class="muted">Reload in a minute. If it keeps failing, the Data page shows whether Shopify access works.</p></section>`;
    if (j.running && !j.leaks) return LOADING;
    const r = j.leaks || {};
    if (!r.ok) return `<section class="headline"><h1>${r.reason === 'no-shopify' ? 'Leaks needs Shopify.' : 'Couldn’t read leaks.'}</h1><p>${esc(r.error || (r.reason === 'no-shopify' ? 'This store isn’t pulled from Shopify yet. Ask the brand for a Shopify read-only access key, then add it on the Data page.' : 'Reload in a minute.'))}</p></section>`;
    const [pm, cm] = r.months, { rows, cannot } = rowsOf(r), k = r.checkout || {};
    const pLab = r.whole === false && r.from ? `${mName(pm)} (from ${dLabel(r.from)})` : mName(pm), cLab = r.curDone ? mName(cm) : `${mName(cm)} so far`;
    const total = rows.reduce((t, x) => t + (x.v[0] || 0), 0), totalCur = rows.reduce((t, x) => t + (x.v[1] || 0), 0);
    const yb = k.yesterday || null;
    const alarm = yb ? `<section class="panel lk-alarm" role="alert"><b>Checkout failed yesterday.</b> ${inr.format(yb.paid)} of ${inr.format(yb.checkouts)} shoppers who reached checkout paid (${pc(yb.rate)}; normally ${pc(yb.normal)}): about ${rs(yb.lost)} lost. Check the payment gateway, the COD option and the delivery date at checkout today.</section>` : '';
    const max = Math.max(1, ...rows.map((x) => x.v[0] || 0)), bars = rows.length > 1;
    const row = (x) => `<div class="lk-r" id="lk-${x.key}">
        <div class="lk-n"><b>${esc(x.name)}</b><small>${x.what}</small><span class="lk-fix">→ ${esc(x.fix)}${x.link ? ` <a class="lk-go" href="${x.link[0]}">${esc(x.link[1])}</a>` : ''}</span></div>
        <div class="lk-v"><small class="lk-m">${pLab}</small><b>${x.v[0] ? rs(x.v[0]) : '₹0'}</b>${bars ? `<span class="lk-bar" aria-hidden="true"><i style="width:${Math.round((x.v[0] || 0) / max * 100)}%"></i></span>` : ''}</div>
        <div class="lk-v lk-cur"><small class="lk-m">${cLab}</small><b>${x.v[1] ? rs(x.v[1]) : '₹0'}</b></div></div>`;
    const how = `<details class="how" id="lk-how"><summary>How it’s counted</summary><p class="muted small">Cancelled: orders placed in the month and cancelled since, at their value before GST and shipping, minus any the same customer placed again within 3 days (a changed order, not a lost one); cancelled for no stock are left to the stock-out row; orders the brand marked fraud or staff are left out (the row says how many); COD = paid by cash on delivery. Shopify’s “returns” on these stores are almost all cancellations, so they aren’t added again. Checkout: a bad day has 20+ shoppers reaching checkout, a paid share at least 10 points under the store’s normal (the median of the 60 days before), under a 1% chance of being that low by luck, and paid orders at most 80% of the usual count (more shoppers at checkout alone loses nothing); lost = the fewer of (checkouts × normal share) and the usual count, minus paid, × net sales per order. Stock-outs: the brand report’s missed sales of best sellers. Sales, not profit. Not counted as leaks: shoppers who leave checkout on normal days (most do), discounts (margin isn’t in Shopify) and traffic sources (ad spend isn’t either). Read ${esc(A.dt(r.readAt || Date.now()))}.</p></details>`;
    return `${alarm}
      <section class="panel lk-hero"><p class="lk-eye">Money lost that could have been kept</p>
        <h1 class="lk-big"><b>${rs(total)}</b> in ${pLab}</h1>
        <p class="lk-say">${rs(totalCur)} ${r.curDone ? 'in' : 'so far in'} ${mName(cm)}.${rows.length > 1 && rows[0].v[0] ? ` Biggest: ${esc(rows[0].name.toLowerCase())}.` : ''} Cancellations on recent orders can still come in, so these may rise.</p></section>
      <div class="panel" id="lk-list"><div class="lk-h"><span>Leak</span><span>${pLab}</span><span class="lk-cur">${cLab}</span></div>${rows.map(row).join('')}
        ${cannot.length ? `<div class="lk-cannot">${cannot.map((c) => `<p class="muted small">${c}</p>`).join('')}</div>` : ''}</div>
      ${how}`;
  }

  window.SW_LEAKS = { init(ctx) { A = ctx; }, views: { leaks: view }, rowsOf, reset() { if (A) A.state.leaks = null; } };
})();

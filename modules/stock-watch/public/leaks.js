/* 4.20.0 / 4.21.0 (LOGIC §43, ADR-0024): Leaks — where the brand lost ₹ it could have kept, last month and this month so far.
 *   alarm   yesterday the checkout stopped turning checkouts into paid orders (red, first, with what to check today)
 *   total   ₹ lost last month across the leaks we can measure
 *   cards   one per leak, ranked by last month's ₹: the ₹, this month so far, the top evidence, the fix, "See all"
 *   detail  under the cards, the one opened: every bad day (chart of paid orders against the usual count) or every cancelled
 *           order, grouped by month with its counted total, so each ₹ can be checked row by row
 *   cannot  leaks Shopify can't show for this brand, one grey line each, with where to look instead
 * Data: GET /api/leaks (worked out once a store day; while it reads, the page asks again every 4 s). */
(() => {
  'use strict';
  let A = null, poll = null;
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const esc = (x) => A.esc(x);
  const inr = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
  const rs = (x) => (x == null ? '' : window.SW_BRAND ? SW_BRAND.rs(x) : `₹${inr.format(Math.round(x))}`);
  const rsx = (x) => `₹${inr.format(Math.round(x || 0))}`;
  const mName = (m) => MON[+m.slice(5, 7) - 1];
  const dLabel = (k) => `${+k.slice(8, 10)} ${MON[+k.slice(5, 7) - 1]}`;
  const pc = (x) => `${(x * 100).toFixed(x < 0.1 ? 1 : 0)}%`;
  const S = () => A.state;
  const LOADING = '<p class="muted pad">Reading orders and checkouts from Shopify (about 20 seconds).</p>';
  const CAP = 50;
  const REASON = { CUSTOMER: 'Customer', DECLINED: 'Payment declined', FRAUD: 'Fraud', INVENTORY: 'Out of stock', STAFF: 'Staff error', OTHER: 'Other' };
  const WHY_NOT = { again: 'placed again', noStock: 'in stock-outs', skipped: 'not a lost sale' };

  async function load(force) {
    const st = S();
    if (st.leaks && !force) return;
    if (!st.leaks) st.leaks = { loading: true };
    try { const j = await A.api('/api/leaks'); st.leaks = j; if (j.running) { clearTimeout(poll); poll = setTimeout(() => load(true), 4000); } }
    catch (e) { st.leaks = { error: e.message }; }
    if (st.view === 'leaks') A.render();
  }

  const orderLink = (r, o) => (o.name ? (r.shop && o.id ? `<a class="lk-o" href="https://admin.shopify.com/store/${encodeURIComponent(r.shop)}/orders/${encodeURIComponent(o.id)}" target="_blank" rel="noopener noreferrer">${esc(o.name)}</a>` : esc(o.name)) : '—');

  /** paid orders each day (bars) against the usual paid count (dashed); red = a bad day: the gap is the loss */
  function paidChart(k, W = 640, H = 120) {
    const d = (k.daily || []).filter((x) => x.checkouts > 0);
    if (d.length < 2) return '';
    const n = d.length, bw = W / n, top = Math.max(1, ...d.map((x) => Math.max(x.paid, x.base || 0))) * 1.1, y = (v) => H - (v / top) * H;
    const bars = d.map((x, i) => `<rect class="${x.bad ? 'lk-bad' : 'lk-ok'}" x="${(i * bw + 1).toFixed(1)}" y="${y(x.paid).toFixed(1)}" width="${Math.max(1, bw - 2).toFixed(1)}" height="${(H - y(x.paid)).toFixed(1)}"><title>${dLabel(x.day)}: ${x.paid} paid${x.base != null ? `, usual ${Math.round(x.base)}` : ''}</title></rect>`).join('');
    const line = d.map((x, i) => (x.base == null ? null : `${(i * bw + bw / 2).toFixed(1)},${y(x.base).toFixed(1)}`)).filter(Boolean).join(' ');
    return `<figure class="lk-ch" aria-label="Paid orders each day; the dashed line is the usual count; red = a bad day"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img">${bars}${line ? `<polyline class="lk-norm" points="${line}" vector-effect="non-scaling-stroke"/>` : ''}</svg>
      <figcaption><span>${dLabel(d[0].day)}</span><span class="lk-lg">Paid orders each day · dashed = usual · red = bad day</span><span>${dLabel(d[n - 1].day)}</span></figcaption></figure>`;
  }

  /** the cards: { key, name, v: [last, this], ev: [[text, ₹]], fix, open | more } ranked by last month; plus what Shopify can't show */
  function cardsOf(r) {
    const [pm, cm] = r.months, cards = [], cannot = [];
    const st = r.stock || {};
    if (st.show && (st.months[pm] != null || st.months[cm] != null)) {
      cards.push({ key: 'stock', name: 'Best sellers out of stock', v: [st.months[pm], st.months[cm]], what: 'Sales best sellers would have made on the days they were empty.', ev: [], fix: 'Restock the top of the list first.', more: ['#best', 'See which are out now'] });
    } else cannot.push('Best sellers out of stock: the stock count isn’t reliable enough yet to put a ₹ on it. <a class="lk-go" href="#brand">Brand report</a>');
    const c = r.cancel || {}, P = c[pm], C = c[cm];
    if (P) {
      const codRate = P.cod.orders ? P.cod.cancelled / P.cod.orders : 0, preRate = P.prepaid.orders ? P.prepaid.cancelled / P.prepaid.orders : 0;
      const keptAvg = P.kept && P.kept.n ? P.kept.amt / P.kept.n : null, lostN = P.cod.cancelled + P.prepaid.cancelled, lostAvg = lostN ? P.lost / lostN : null;
      const codHeavy = P.cod.amt >= 0.6 * P.lost && codRate >= 0.05 && codRate >= 3 * Math.max(preRate, 0.005);
      const bigCod = keptAvg && lostAvg && lostAvg >= 1.5 * keptAvg && P.cod.amt >= 0.6 * P.lost;
      const over = keptAvg ? Math.max(1000, Math.round(keptAvg * 1.5 / 1000) * 1000) : 0;
      const fix = bigCod ? `Big COD orders get cancelled (${rs(lostAvg)} each vs ${rs(keptAvg)} kept): call to confirm, or take an advance, on COD over ₹${inr.format(over)}.`
        : codHeavy ? 'Confirm every COD order on WhatsApp within the hour, and offer a small prepaid discount.'
        : P.prepaid.amt > P.cod.amt ? 'Paid orders are being cancelled: find out why (delivery time, stock, payment refunds).'
        : 'Ask the brand why orders are cancelled, and confirm COD orders before they ship.';
      const what = `${inr.format(P.cod.cancelled)} of ${inr.format(P.cod.orders)} COD orders cancelled (${pc(codRate)}), ${inr.format(P.prepaid.cancelled)} of ${inr.format(P.prepaid.orders)} prepaid (${pc(preRate)}).`;
      const ev = (P.list || []).filter((o) => o.status === 'lost').sort((a, b) => b.amt - a.amt).slice(0, 4).map((o) => [`${orderLink(r, o)} · ${o.cod ? 'COD' : 'Prepaid'}${o.state ? ` · ${esc(o.state)}` : ''}`, rs(o.amt)]);
      const n = (P.list || []).length + ((C && C.list) || []).length;
      cards.push({ key: 'cancel', name: 'Cancelled orders', v: [P.lost, C ? C.lost : null], what, ev, fix, open: n ? `See all ${inr.format(n)} cancelled orders` : null, more: ['#leaks', ''] });
    }
    const k = r.checkout || {};
    if (k.native && k.months) {
      const bad = [...k.months[pm].days, ...k.months[cm].days];
      const what = bad.length ? `${bad.length} day${bad.length === 1 ? '' : 's'} with far fewer paid orders than usual.` : `No bad days: about ${pc(k.normal)} of checkouts pay, every day.`;
      const ev = bad.slice().sort((a, b) => b.lost - a.lost).slice(0, 4).map((b) => [`${dLabel(b.day)}: ${inr.format(b.paid)} paid${b.base != null ? `, usually ${inr.format(Math.round(b.base))}` : ''}`, rs(b.lost)]);
      cards.push({ key: 'checkout', name: 'Checkout failing on some days', v: [k.months[pm].lost, k.months[cm].lost], what, ev, chart: true, fix: 'On a bad day, check the payment gateway, the COD option and the delivery date shown at checkout, that same day.', open: 'See every day' });
    } else if (k.native === false) cannot.push('Checkout drop-offs: this brand’s checkout runs on an outside app (Shiprocket, Fastrr or GoKwik), so Shopify can’t see it. Check that app’s abandoned-checkout report.');
    const pick = A.state.days === 'month' && !r.curDone ? 1 : 0;
    cards.sort((a, b) => (b.v[pick] || 0) - (a.v[pick] || 0));
    return { cards, cannot };
  }

  /** every cancelled order, a month at a time: counted rows with their exact total, then the rows not counted and why */
  function cancelDetail(r) {
    const all = !!S().leaksAll;
    const month = (m, label) => {
      const c = r.cancel[m]; if (!c || !(c.list || []).length) return '';
      const yes = c.list.filter((o) => o.status === 'lost'), no = c.list.filter((o) => o.status !== 'lost');
      const rowsYes = all ? yes : yes.slice(0, CAP), rowsNo = all ? no : no.slice(0, Math.max(0, CAP - rowsYes.length));
      const row = (o) => `<tr class="${o.status === 'lost' ? '' : 'lk-no'}"><td>${dLabel(o.day)}</td><td>${orderLink(r, o)}</td><td class="r">${rsx(o.amt)}</td><td>${o.cod ? 'COD' : 'Prepaid'}</td><td>${esc(REASON[o.reason] || o.reason || '—')}${o.status === 'lost' ? '' : ` · ${WHY_NOT[o.status]}`}</td></tr>`;
      const hidden = yes.length + no.length - rowsYes.length - rowsNo.length;
      return `<h3 class="lk-mh">${label}: ${inr.format(yes.length)} counted, ${rsx(c.lost)}</h3>
        <table class="lk-t"><thead><tr><th>Date</th><th>Order</th><th class="r">₹</th><th>Paid by</th><th>Shopify’s reason</th></tr></thead><tbody>${rowsYes.map(row).join('')}
        ${rowsNo.length ? `<tr class="lk-sub"><td colspan="5">Not counted (${inr.format(no.length)})</td></tr>${rowsNo.map(row).join('')}` : ''}</tbody></table>
        ${hidden > 0 ? `<button type="button" class="lk-go lk-all" data-lkall="1">Show all ${inr.format(yes.length + no.length)} orders</button>` : ''}`;
    };
    const [pm, cm] = r.months;
    return `${month(pm, r.whole === false && r.from ? `${mName(pm)} (from ${dLabel(r.from)})` : mName(pm))}${month(cm, r.curDone ? mName(cm) : `${mName(cm)} so far`)}
      <p class="muted small">₹ before GST and shipping. Not counted: orders the customer placed again within 3 days, out-of-stock cancels (in the stock-outs card), and orders the brand marked fraud or staff.${r.shop ? ' Order numbers open in Shopify.' : ''}</p>`;
  }

  /** the checkout: the chart, the bad days, then every day behind one tap */
  function checkoutDetail(r) {
    const k = r.checkout || {}, d = (k.daily || []).filter((x) => x.checkouts > 0), bad = d.filter((x) => x.bad);
    const row = (x) => `<tr class="${x.bad ? 'lk-badr' : ''}"><td>${dLabel(x.day)}</td><td class="r lk-ph">${inr.format(x.checkouts)}</td><td class="r">${inr.format(x.paid)}</td><td class="r">${x.base == null ? '—' : inr.format(Math.round(x.base))}</td><td class="r lk-ph">${x.rate == null ? '—' : pc(x.rate)}</td><td class="r">${x.bad ? rs(x.lost) : ''}</td></tr>`;
    const head = '<thead><tr><th>Date</th><th class="r lk-ph">At checkout</th><th class="r">Paid</th><th class="r">Usual paid</th><th class="r lk-ph">Paid share</th><th class="r">Lost</th></tr></thead>';
    return `${paidChart(k)}
      ${bad.length ? `<h3 class="lk-mh">Bad days</h3><table class="lk-t">${head}<tbody>${bad.slice().reverse().map(row).join('')}</tbody></table>` : '<p class="muted">No bad days in these two months.</p>'}
      <details class="lk-d"><summary>All ${inr.format(d.length)} days</summary><table class="lk-t">${head}<tbody>${d.slice().reverse().map(row).join('')}</tbody></table></details>
      <p class="muted small">Shopify’s counts of visits that reached checkout and that paid. A bad day: paid share well under usual and paid orders under 80% of the usual count (median of the 14 days before); lost = the missing orders × net sales per order.</p>`;
  }

  function view() {
    const st = S(), j = st.leaks;
    if (!j || j.loading) { load(); return LOADING; }
    if (j.error) return `<section class="headline"><h1>Couldn’t read leaks.</h1><p>${esc(j.error)}</p><p class="muted">Reload in a minute. If it keeps failing, the Data page shows whether Shopify access works.</p></section>`;
    if (j.running && !j.leaks) return LOADING;
    const r = j.leaks || {};
    if (!r.ok) return `<section class="headline"><h1>${r.reason === 'no-shopify' ? 'Leaks needs Shopify.' : 'Couldn’t read leaks.'}</h1><p>${esc(r.error || (r.reason === 'no-shopify' ? 'This store isn’t pulled from Shopify yet. Ask the brand for a Shopify read-only access key, then add it on the Data page.' : 'Reload in a minute.'))}</p></section>`;
    const [pm, cm] = r.months, { cards, cannot } = cardsOf(r), k = r.checkout || {};
    const pLab = r.whole === false && r.from ? `${mName(pm)} (from ${dLabel(r.from)})` : mName(pm), cLab = r.curDone ? mName(cm) : `${mName(cm)} so far`;
    const total = cards.reduce((t, x) => t + (x.v[0] || 0), 0), totalCur = cards.reduce((t, x) => t + (x.v[1] || 0), 0);
    /* 4.23.0: the shared bar picks the month in front: This month → this month so far; otherwise last month */
    const sel = A.state.days === 'month' && !r.curDone ? 1 : 0, labs = [pLab, cLab];
    const yb = k.yesterday || null;
    const alarm = yb ? `<section class="panel lk-alarm" role="alert"><b>Checkout failed yesterday.</b> ${inr.format(yb.paid)} paid orders${yb.base != null ? ` against a usual ${inr.format(Math.round(yb.base))}` : ''} (${inr.format(yb.checkouts)} shoppers reached checkout): about ${rs(yb.lost)} lost. Check the payment gateway, the COD option and the delivery date at checkout today.</section>` : '';
    const open = cards.some((c) => c.key === st.leaksOpen && c.open) ? st.leaksOpen : null;
    const card = (x) => `<article class="panel lk-c${open === x.key ? ' lk-on' : ''}" id="lk-${x.key}">
        <h2 class="lk-cn">${esc(x.name)}</h2>
        <div class="lk-cv"><b class="${x.v[sel] ? '' : 'lk-zero'}">${x.v[sel] ? rs(x.v[sel]) : '₹0'}</b><span>${esc(labs[sel])}</span></div>
        <p class="lk-cs">${esc(labs[1 - sel])}: ${x.v[1 - sel] ? rs(x.v[1 - sel]) : '₹0'}</p>
        <p class="lk-cw">${x.what}</p>
        ${x.chart ? paidChart(k, 320, 64) : ''}
        ${x.ev.length ? `<ul class="lk-ev">${x.ev.map(([a, b]) => `<li><span>${a}</span><b>${b}</b></li>`).join('')}</ul>` : ''}
        <p class="lk-fix">→ ${esc(x.fix)}</p>
        ${x.open ? `<button type="button" class="lk-go lk-open" data-lkopen="${x.key}" aria-expanded="${open === x.key}">${open === x.key ? 'Hide ↑' : `${esc(x.open)} ↓`}</button>` : x.more && x.more[1] ? `<a class="lk-go" href="${x.more[0]}">${esc(x.more[1])} →</a>` : ''}
      </article>`;
    const det = open === 'cancel' ? cancelDetail(r) : open === 'checkout' ? checkoutDetail(r) : '';
    const how = `<details class="how" id="lk-how"><summary>How it’s counted</summary><p class="muted small">Cancelled: orders placed in the month and cancelled since, at their value before GST and shipping, minus any the same customer placed again within 3 days (a changed order, not a lost one); cancelled for no stock are left to the stock-out card; orders the brand marked fraud or staff are left out. Checkout: a bad day has 20+ shoppers reaching checkout, a paid share at least 10 points under the store’s normal (the median of the 60 days before), under a 1% chance of being that low by luck, and paid orders at most 80% of the usual count; lost = the fewer of (checkouts × normal share) and the usual count, minus paid, × net sales per order. Stock-outs: the brand report’s missed sales of best sellers. Sales, not profit. Not counted as leaks: shoppers who leave checkout on normal days (most do), discounts (margin isn’t in Shopify) and traffic sources (ad spend isn’t either). Read ${esc(A.dt(r.readAt || Date.now()))}.</p></details>`;
    return `${alarm}
      <section class="panel lk-hero"><p class="lk-eye">Money lost that could have been kept</p>
        <h1 class="lk-big"><b>${rs(sel ? totalCur : total)}</b> ${sel ? 'so far in' : 'in'} ${esc(sel ? mName(cm) : pLab)}</h1>
        <p class="lk-say">${sel ? `${rs(total)} in ${esc(pLab)}` : `${rs(totalCur)} ${r.curDone ? 'in' : 'so far in'} ${mName(cm)}`}. Cancellations on recent orders can still come in, so these may rise.</p></section>
      <div class="lk-grid lk-n${cards.length}">${cards.map(card).join('')}</div>
      ${det ? `<section class="panel lk-det" id="lk-det"><h2 class="lk-cn">${esc(cards.find((c) => c.key === open).name)}</h2>${det}</section>` : ''}
      ${cannot.length ? `<div class="lk-cannot">${cannot.map((c) => `<p class="muted small">${c}</p>`).join('')}</div>` : ''}
      ${how}`;
  }

  document.addEventListener('click', (e) => {
    if (!A) return;
    const t = e.target.closest('[data-lkopen], [data-lkall]');
    if (!t) return;
    const st = S();
    if (t.dataset.lkall) { st.leaksAll = true; A.render(); return; }
    st.leaksOpen = st.leaksOpen === t.dataset.lkopen ? null : t.dataset.lkopen; st.leaksAll = false; A.render();
    if (st.leaksOpen) document.getElementById('lk-det')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  });

  window.SW_LEAKS = { init(ctx) { A = ctx; }, views: { leaks: view }, cardsOf, reset() { if (A) A.state.leaks = null; } };
})();

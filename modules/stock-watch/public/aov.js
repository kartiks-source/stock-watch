/* 4.15.0 (LOGIC §40, ADR-0022): the AOV page. Why did AOV move, one ended month against the month before.
 *   headline  AOV now, the move in ₹ per order, and whether it is bigger than the usual swing
 *   ladder    the move split exactly: which products sold, price per product, discounts, gifts, custom items
 *   check     up to 4 lines picked from the numbers (what moved and where to look; never "caused"; no ₹ said twice)
 *   products  the 6 products that moved AOV most (one-offs in one row), the rest behind a tap
 *   more      new vs returning, sales channel, offers (closed)
 * A move inside the usual swing keeps the ladder and products behind a tap. Data: GET /api/aov?month=YYYY-MM. */
(() => {
  'use strict';
  let A = null;
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const esc = (x) => A.esc(x);
  const inr = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
  const rs = (x) => (window.SW_BRAND ? SW_BRAND.rs(x) : `₹${inr.format(Math.round(x))}`);
  const rsx = (x) => `₹${inr.format(Math.round(Math.abs(x)))}`;   // exact, per-order amounts
  const sgn = (x) => (Math.round(x) > 0 ? '+' : Math.round(x) < 0 ? '−' : '');
  const per = (x) => `<span class="${Math.round(x) < 0 ? 'neg' : 'pos'}">${sgn(x)}${rsx(x)}</span>`;
  const mShort = (m) => MON[+m.slice(5, 7) - 1];
  const step = (m, n) => new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7) - 1 + n, 1)).toISOString().slice(0, 7);
  const pct = (a, b) => (a ? Math.round((b - a) / a * 100) : 0);
  const pc = (x) => `${x < 10 ? x.toFixed(1) : Math.round(x)}%`;
  const ords = (n) => `${inr.format(n)} order${n === 1 ? '' : 's'}`;
  const S = () => A.state;
  const LOADING = '<p class="muted pad">Reading two months of sales from Shopify (about 20 seconds).</p>';

  async function load(m) {
    const st = S(); st.aov = st.aov || {};
    const key = m || 'last';
    if (st.aov[key]) return st.aov[key];
    st.aov[key] = { loading: true };
    try { const j = await A.api(`/api/aov${m ? `?month=${m}` : ''}`); st.aov[key] = j; st.aov[j.month] = j; if (!st.aovMonth) st.aovMonth = j.month; }
    catch (e) { st.aov[key] = { error: e.message }; }
    if (S().view === 'aov') A.render();
    return st.aov[key];
  }

  /** Up to 4 lines to check, each from a number on the page; the ₹ stays on the ladder and the product rows. */
  function checks(r, real) {
    const out = [], down = r.delta < 0, prev = mShort(r.months[0]), cur = mShort(r.months[1]);
    const dr = r.drafts, oPct = pct(r.orders[0], r.orders[1]);
    if (dr && Math.max(...dr.share) >= 0.1 && dr.store.delta != null) {   // a few big staff-typed orders can hide or fake the move
      const s = dr.store, sr = s.real == null ? '' : s.real ? ', bigger than the usual swing' : ', within the usual swing';
      out.push(`Staff-typed (draft) orders: ${dr.o[0]} → ${dr.o[1]} at ${dr.aov[0] == null ? 'none' : rsx(dr.aov[0])} → ${dr.aov[1] == null ? 'none' : rsx(dr.aov[1])} each. Without them AOV went ${rsx(s.aov[0])} → ${rsx(s.aov[1])} (${s.delta < 0 ? 'down' : 'up'} ${rsx(s.delta)}${sr}).`);
    }
    if (!real) {
      if (Math.abs(oPct) >= 15) out.push(`Orders moved more than AOV: ${inr.format(r.orders[0])} → ${inr.format(r.orders[1])} (${oPct > 0 ? '+' : '−'}${Math.abs(oPct)}%).`);
      return out;
    }
    const with_ = (x) => (down ? x < 0 : x > 0), big = (x) => with_(x) && Math.abs(x) >= 0.1 * Math.abs(r.delta);
    const cands = [];
    for (const p of r.rows) {
      if (p.oneOff || !big(p.total)) continue;   // a product only counts when its own net goes with the move
      const share = `${pc(p.per100[0])} → ${pc(p.per100[1])} of orders`;
      if (big(p.reach)) {
        const t = p.o[1] === 0 ? `${esc(p.k)}: ${ords(p.o[0])} in ${prev}, none in ${cur}. In stock? Still advertised?`
          : p.o[0] === 0 ? `${esc(p.k)} is new: ${ords(p.o[1])} at ${rsx(p.spend[1])} each.`
          : down ? (p.o[1] < p.o[0] ? `Fewer orders had ${esc(p.k)}: ${inr.format(p.o[0])} → ${inr.format(p.o[1])} (${share}). Check its stock, ads and page.`
            : `${esc(p.k)} didn’t keep up: ${inr.format(p.o[0])} → ${inr.format(p.o[1])} orders, but ${share}.`)
          : p.o[1] > p.o[0] ? `More orders had ${esc(p.k)}: ${inr.format(p.o[0])} → ${inr.format(p.o[1])} (${share}).`
          : `${esc(p.k)} held up: ${inr.format(p.o[0])} → ${inr.format(p.o[1])} orders, but ${share}.`;
        cands.push({ v: Math.abs(p.reach), t });
      }
      if (big(p.spendFx) && p.spend[0] != null && p.spend[1] != null) cands.push({ v: Math.abs(p.spendFx), t: `${esc(p.k)}: ${rsx(p.spend[0])} → ${rsx(p.spend[1])} per order that had it, before discount (price, size or pieces).` });
    }
    if (big(r.terms.discount)) {
      const top = r.offers.filter((o) => (down ? o.change > 0 : o.change < 0)).slice(0, 2).map((o) => `“${esc(o.k)}”`);
      cands.push({ v: Math.abs(r.terms.discount), t: `Discount per order went ${rsx(r.discPer[0])} → ${rsx(r.discPer[1])}.${top.length ? ` Offers that changed most: ${top.join(', ')}.` : ''}` });
    }
    const offs = r.rows.filter((p) => p.oneOff), offSum = offs.reduce((t, p) => t + p.total, 0);   // the same set as the product row
    if (offs.length && with_(offSum) && Math.abs(offSum) >= 0.15 * Math.abs(r.delta)) cands.push({ v: Math.abs(offSum) / 4, t: `${offs.length} one-off product${offs.length === 1 ? '' : 's'} (under 5 orders) ${offs.length === 1 ? 'is' : 'are'} in the move: single orders, not a trend.` });
    cands.sort((x, y) => y.v - x.v).slice(0, 3).forEach((c) => out.push(c.t));
    if (down && r.orders[1] > r.orders[0] && r.sales[1] > r.sales[0]) out.push(`Sales still rose ${rs(r.sales[1] - r.sales[0])}: ${oPct}% more orders made up for the lower AOV.`);
    return out.slice(0, 4);
  }

  const ladderRow = (label, v, max) => `<div class="aov-l"><span class="al">${label}</span><span class="ab"><i class="${Math.round(v) < 0 ? 'neg' : ''}" style="width:${max ? Math.max(2, Math.round(Math.abs(v) / max * 100)) : 0}%"></i></span><b>${per(v)}</b></div>`;
  const aovOf = (v) => (v == null ? 'none' : rsx(v));

  function sideView(title, split, nameOf, mixName) {
    if (!split || !split.groups.length) return '';
    const rows = split.groups.slice(0, 4).map((g) => `<div class="aov-g"><span>${esc(nameOf(g.k))}</span><span class="muted">${inr.format(g.o[0])} → ${ords(g.o[1])} · AOV ${aovOf(g.aov[0])} → ${aovOf(g.aov[1])}</span></div>`).join('');
    return `<h3>${title}</h3>${rows}<p class="muted small">${split.covered ? `From the ${mixName} mix: ${per(split.share)} · within each group: ${per(split.within)}` : 'Some orders have no group here, so this isn’t split.'}</p>`;
  }

  function productRows(r) {
    const cur = mShort(r.months[1]);
    const sub = (p) => (p.o[0] === 0 ? `new · ${ords(p.o[1])} (${pc(p.per100[1])}) · ${rsx(p.spend[1])} each`
      : p.o[1] === 0 ? `none in ${cur} (was ${inr.format(p.o[0])}, ${pc(p.per100[0])}) · ${rsx(p.spend[0])} each`
      : `${pc(p.per100[0])} → ${pc(p.per100[1])} of orders (${inr.format(p.o[0])} → ${inr.format(p.o[1])}) · ${rsx(p.spend[0])} → ${rsx(p.spend[1])}`);
    const row = (name, small, v) => `<div class="aov-p"><div class="pn"><b>${name}</b><small>${small}</small></div><b class="pv">${per(v)}</b></div>`;
    const offs = r.rows.filter((p) => p.oneOff), keep = r.rows.filter((p) => !p.oneOff);
    const list = keep.map((p) => row(esc(p.k), sub(p), p.total));
    if (offs.length) list.push(row(`${offs.length} one-off product${offs.length === 1 ? '' : 's'}`, 'under 5 orders in either month: single orders, not a trend', offs.reduce((t, p) => t + p.total, 0)));
    const first = list.slice(0, 6).join(''), more = list.slice(6);
    const rest = r.rest && r.rest.n ? `<p class="muted small">${inr.format(r.rest.n)} other products: ${per(r.rest.reach + r.rest.spendFx)} together.</p>` : '';
    return `${first}${more.length ? `<details class="fold-in"><summary>${more.length} more</summary>${more.join('')}</details>` : ''}${rest}`;
  }

  function aovView() {
    const st = S(), m = st.aovMonth, j = (st.aov || {})[m || 'last'];
    if (!j) { load(m); return LOADING; }
    if (j.loading) return LOADING;
    if (j.error) return `<section class="headline"><h1>Couldn’t read AOV.</h1><p>${esc(j.error)}</p><p><button class="btn" id="aov-retry">Try again</button></p></section>`;
    const r = j.aov || {};
    const bar = (() => { const pv = step(j.month, -1), nx = step(j.month, 1), canNx = nx <= j.last, canPv = pv >= step(j.last, -12);
      return `<div class="monthbar" id="aov-bar"><div class="mstep-g"><button class="mstep" data-aovm="${pv}" ${canPv ? '' : 'disabled'} aria-label="Month before">◀</button><span class="mname" aria-live="polite">${mShort(j.month)} vs ${mShort(pv)} ${j.month.slice(0, 4)}</span><button class="mstep" data-aovm="${nx}" ${canNx ? '' : 'disabled'} aria-label="Month after">▶</button></div></div>`; })();
    if (!r.ok) {
      const h = r.reason === 'no-shopify' ? 'AOV needs Shopify’s sales reports.' : r.reason === 'no-orders' ? 'No orders in one of the two months.' : 'Couldn’t read AOV.';
      const p = r.reason === 'no-shopify' ? 'This store isn’t pulled from Shopify.' : r.reason === 'no-orders' ? '' : esc(r.error || '');
      return `<section class="headline"><h1>${h}</h1>${p ? `<p>${p}</p>` : ''}${r.error ? '<p><button class="btn" id="aov-retry">Try again</button></p>' : ''}</section>${bar}`;
    }
    const t = r.terms, prev = mShort(r.months[0]), d0 = Math.round(r.delta) === 0;
    const capped = (r.capped || []).includes('ord'), real = !!(r.noise && r.noise.real), noBand = !r.noise;
    const storeReal = !!(r.drafts && Math.max(...r.drafts.share) >= 0.1 && r.drafts.store.real);   // big staff-typed orders widen the band: the store's own move can still be real
    const h1 = d0 ? `AOV ${rsx(r.aov[1])} · no change vs ${prev}`
      : `AOV ${rsx(r.aov[1])} · ${r.delta < 0 ? 'down' : 'up'} <span class="${real && r.delta < 0 ? 'lost' : ''}">${rsx(r.delta)}</span> vs ${prev}`;
    const shop = r.shopAov && r.shopAov[1] != null && Math.abs(r.shopAov[1] - r.aov[1]) >= Math.max(5, 0.005 * r.aov[1]) ? ` · Shopify’s own report: ${rsx(r.shopAov[1])}` : '';
    const sub = `${noBand ? (capped ? 'Too many orders to read every one, so no swing test' : 'Too few orders to test the swing') : real ? `Bigger than the usual ±${rsx(r.noise.band)} swing` : `Too small to tell from the usual ±${rsx(r.noise.band)} swing`} · ${inr.format(r.orders[1])} orders, <span class="nw">${rs(r.sales[1])} sales</span>${shop}`;
    const lines = [
      ['Which products sold', t.reach], ['Price per product (before discount)', t.spend], ['Discounts', t.discount],
      ...(Math.round(t.gifts) ? [['Free gifts (and their paid sales)', t.gifts]] : []),
      ...(Math.round(t.other) ? [['Custom items (no product)', t.other]] : []),
    ];
    const max = Math.max(...lines.map((l) => Math.abs(l[1])), 1);
    const chk = checks(r, real || noBand || storeReal);
    const how = `<details class="how" id="aov-how"><summary>How AOV is counted</summary><p class="muted small">AOV = (sales − discounts) ÷ orders, before tax and shipping. The lines above add up to the move${Math.abs(r.gap) >= 1 ? `, except ${rsx(r.gap)} we can’t place` : ''}. A product’s line = the change in the share of orders that had it, and in its ₹ per order. Swing = how much the move could be chance, from every order’s value.${shop ? ' Shopify’s own report counts some orders differently (we saw it with staff-typed orders), so its figure can differ.' : ''}</p></details>`;
    const ladder = `<div class="panel" id="aov-ladder"><div class="panel-head"><h2>What moved AOV (₹ per order)</h2></div>${lines.map((l) => ladderRow(l[0], l[1], max)).join('')}${how}</div>`;
    const products = `<div class="panel" id="aov-products"><div class="panel-head"><h2>Products that moved AOV most</h2></div>${productRows(r)}</div>`;
    const check = chk.length ? `<div class="panel" id="aov-check"><div class="panel-head"><h2>Check first</h2></div><ol class="aov-c">${chk.map((c) => `<li>${c}</li>`).join('')}</ol></div>` : '';
    const who = (k) => (/^new/i.test(k) ? 'New buyers' : /return/i.test(k) ? 'Returning buyers' : k || 'Unknown');
    return `<section class="headline aov-h"><h1>${h1}</h1><p>${sub}</p></section>
      ${bar}
      ${real || noBand || storeReal ? ladder + check + products : `${check}<details class="panel fold" id="aov-small"><summary>What moved inside the usual swing</summary>${ladder}${products}</details>`}
      <details class="panel fold" id="aov-more"><summary>New vs returning, channel, offers</summary>
        ${sideView('New vs returning buyers', r.who, who, 'new/returning')}${sideView('Sales channel', r.channel, (k) => k || 'Unknown', 'channel')}
        ${r.offers.length ? `<h3>Offers (discount per order)</h3>${r.offers.map((o) => `<div class="aov-g"><span>${esc(o.k)}</span><span class="muted">${rsx(o.perOrder[0])} → ${rsx(o.perOrder[1])}</span></div>`).join('')}<p class="muted small">An order can use more than one offer, so these overlap.</p>` : ''}
        <p class="muted small">Median order ${rsx(r.median[0])} → ${rsx(r.median[1])}.${r.capped && r.capped.length ? ' Some reads hit Shopify’s row limit: lists may be short.' : ''} Read ${esc(A.dt(r.at))}.</p>
      </details>`;
  }

  document.addEventListener('click', (e) => {
    if (!A) return;
    const t = e.target.closest('[data-aovm], #aov-retry');
    if (!t) return;
    const st = S();
    if (t.id === 'aov-retry') { delete (st.aov || {})[st.aovMonth || 'last']; A.render(); return; }
    st.aovMonth = t.dataset.aovm; A.render();
  });

  window.SW_AOV = { init(ctx) { A = ctx; }, views: { aov: aovView }, checks };
})();

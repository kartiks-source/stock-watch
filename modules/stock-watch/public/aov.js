/* 4.16.0 (LOGIC §40, ADR-0022): the AOV page, everything open, nothing in a dropdown but "How it's counted".
 *   hero      AOV before → after, the move (₹ and %), real move or usual swing; daily AOV (this month vs last); order sizes
 *   kpis      orders, sales, median order, products per order, discount per order, new buyers
 *   bridge    how last month's AOV became this month's: a horizontal waterfall, each step taps to its tab
 *   check     up to 4 lines from the numbers (what moved, where to look; never "caused"; no ₹ said twice)
 *   movers    tabs: Products · Product type · New vs returning · Channel · Offers, each row with a ± bar
 * Data: GET /api/aov?month=YYYY-MM. */
(() => {
  'use strict';
  let A = null;
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const esc = (x) => A.esc(x);
  const inr = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
  const rs = (x) => (window.SW_BRAND ? SW_BRAND.rs(x) : `₹${inr.format(Math.round(x))}`);
  const rsx = (x) => `₹${inr.format(Math.round(Math.abs(x)))}`;   // exact, per-order amounts
  const kx = (x) => { const a = Math.abs(x); return a >= 1e5 ? `₹${(a / 1e5).toFixed(a >= 1e6 ? 0 : 1)}L` : a >= 1e3 ? `₹${(a / 1e3).toFixed(a >= 1e4 ? 0 : 1).replace(/\.0$/, '')}k` : `₹${Math.round(a)}`; };   // axis labels
  const sgn = (x) => (Math.round(x) > 0 ? '+' : Math.round(x) < 0 ? '−' : '');
  const per = (x) => `<span class="${Math.round(x) < 0 ? 'neg' : 'pos'}">${sgn(x)}${rsx(x)}</span>`;
  const mShort = (m) => MON[+m.slice(5, 7) - 1];
  const step = (m, n) => new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7) - 1 + n, 1)).toISOString().slice(0, 7);
  const pct = (a, b) => (a ? Math.round((b - a) / a * 100) : 0);
  const pc = (x) => `${x < 10 ? x.toFixed(1) : Math.round(x)}%`;
  const ords = (n) => `${inr.format(n)} order${n === 1 ? '' : 's'}`;
  const S = () => A.state;
  const daysIn = (m) => new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 0)).getUTCDate();
  /* 4.17.0: a product's stock days from our own record (never in the ₹). o = { n, partial, trust, a, b }, a/b = { days, all, some, off, full } | null */
  const sz = (o) => (o.partial ? 'selling sizes' : o.n > 1 ? 'sizes' : '');
  const stockLine = (o, r) => {   // the product row's note
    if (!o || !o.b) return '';
    if (!o.trust) return ' · stock count not reliable';
    const cur = mShort(r.months[1]), b = o.b, prev = o.a && o.a.all ? ` (${mShort(r.months[0])}: ${o.a.all})` : '';
    if (b.all) return ` · <b class="oos" title="Every ${sz(o) || 'size'} empty all or part of the day">out ${b.all} of ${b.days} days in ${cur}${o.partial ? ' (selling sizes)' : ''}</b>${prev}`;
    if (b.some) return ` · some sizes out ${b.some} days in ${cur}`;
    if (b.full) return ` · in stock all ${cur}`;
    if (b.off) return ` · off the website ${b.off} days in ${cur}`;
    return '';
  };
  const stockAsk = (o, r) => {   // the Check first line's last sentence: what the record shows
    const cur = mShort(r.months[1]), generic = ' Check its stock, ads and page.';
    if (!o || !o.b) return generic;
    if (!o.trust) return ' Its stock count isn’t reliable: check its stock by hand, then its ads and page.';
    const b = o.b, prev = o.a && o.a.all ? ` (${mShort(r.months[0])}: ${o.a.all})` : '';
    if (b.all) return ` ${o.partial ? 'Its selling sizes were' : 'It was'} out of stock all or part of ${b.all} of ${b.days} days in ${cur}${prev}.`;
    if (b.some) return ` Some sizes were out ${b.some} days in ${cur}: check which, then its ads and page.`;
    if (b.full) return ` It was in stock all of ${cur}: check its ads and page.`;
    if (b.off) return ` It was off the website ${b.off} days in ${cur}.`;
    return generic;
  };
  const LOADING = '<p class="muted pad">Reading two months of sales from Shopify (about 20 seconds).</p>';
  const TABS = [['products', 'Products'], ['types', 'Product type'], ['who', 'New vs returning'], ['channel', 'Channel'], ['offers', 'Offers']];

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

  /** Up to 4 lines to check, each from a number on the page; the ₹ stays on the bridge and the rows. */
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
        const t = p.o[1] === 0 ? `${esc(p.k)}: ${ords(p.o[0])} in ${prev}, none in ${cur}.${p.out ? stockAsk(p.out, r) : ' In stock? Still advertised?'}`
          : p.o[0] === 0 ? `${esc(p.k)} is new: ${ords(p.o[1])} at ${rsx(p.spend[1])} each.`
          : down ? (p.o[1] < p.o[0] ? `Fewer orders had ${esc(p.k)}: ${inr.format(p.o[0])} → ${inr.format(p.o[1])} (${share}).${stockAsk(p.out, r)}`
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

  /* ---------- charts (HTML/CSS and SVG lines; text stays crisp at any width) ---------- */
  function dailyChart(r) {
    const [a, b] = r.daily || [[], []];
    if (!(a.length > 1 || b.length > 1)) return '';
    const roll = (v) => (!v.length ? [] : v.map((x, i) => { const w = v.filter((y) => y.d > x.d - 7 && y.d <= x.d), n = w.reduce((t, y) => t + y.n, 0); return { d: x.d, aov: w.reduce((t, y) => t + y.aov * y.n, 0) / n }; }).filter((x) => x.d >= Math.min(7, v[v.length - 1].d)));
    const [ra, rb] = [roll(a), roll(b)];   // 7-day AOV: Σ sales ÷ Σ orders over the 7 days up to that day (a day with 2 orders can't spike it)
    const all = [...ra, ...rb].map((x) => x.aov).concat(r.aov), lo = Math.min(...all) * 0.97, hi = Math.max(...all) * 1.03, W = 300, H = 90;
    const days = Math.max(28, ...a.map((x) => x.d), ...b.map((x) => x.d)), th = (n) => `${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'}`;
    const y = (v) => (H - (v - lo) / (hi - lo || 1) * H).toFixed(1);
    const pt = (x) => `${((x.d - 1) / (days - 1) * W).toFixed(1)},${y(x.aov)}`;
    const line = (v, cls) => (v.length > 1 ? `<polyline class="${cls}" points="${v.map(pt).join(' ')}" vector-effect="non-scaling-stroke"/>` : '');
    const avg = (v, cls) => `<line class="${cls}" x1="0" x2="${W}" y1="${y(v)}" y2="${y(v)}" vector-effect="non-scaling-stroke"/>`;
    return `<figure class="aov-fig" id="aov-daily"><figcaption>AOV, 7-day average <span class="lg"><i class="l-cur"></i>${mShort(r.months[1])} <i class="l-pre"></i>${mShort(r.months[0])}</span></figcaption>
      <div class="dch"><span class="ax">${kx(hi)}</span><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="7-day average AOV through the month, ${mShort(r.months[1])} against ${mShort(r.months[0])}; dotted lines are each month's AOV, ${rsx(r.aov[0])} and ${rsx(r.aov[1])}">${avg(r.aov[0], 'a-pre')}${avg(r.aov[1], 'a-cur')}${line(ra, 'p-pre')}${line(rb, 'p-cur')}</svg><span class="ax ax-lo">${kx(lo)}</span></div>
      <div class="dx"><span>7th</span><span>15th</span><span>${th(days)}</span></div><p class="muted small fig-note">Dotted: each month’s AOV (${rsx(r.aov[0])} → ${rsx(r.aov[1])}).</p></figure>`;
  }
  function bucketChart(r) {
    const k = r.buckets; if (!k) return '';
    const names = k.a.map((_, i) => (i === 0 ? `<${kx(k.edges[0])}` : i === k.edges.length ? `${kx(k.edges[i - 1])}+` : `${kx(k.edges[i - 1])}–${kx(k.edges[i]).slice(1)}`));
    const max = Math.max(...k.a, ...k.b, 0.01);
    return `<figure class="aov-fig" id="aov-buckets"><figcaption>Order sizes (share of orders) <span class="lg"><i class="l-cur"></i>${mShort(r.months[1])} <i class="l-pre"></i>${mShort(r.months[0])}</span></figcaption>
      <div class="aov-bk" role="img" aria-label="Share of orders by order size, ${mShort(r.months[0])} → ${mShort(r.months[1])}: ${k.a.map((_, i) => `${names[i]} ${Math.round(k.a[i] * 100)}% → ${Math.round(k.b[i] * 100)}%`).join('; ')}">${k.a.map((_, i) => `<div class="bc"><div class="bb"><i class="b-pre" style="height:${Math.round(k.a[i] / max * 100)}%"></i><i class="b-cur" style="height:${Math.round(k.b[i] / max * 100)}%"><em>${Math.round(k.b[i] * 100)}%</em></i></div><span>${esc(names[i])}</span></div>`).join('')}</div></figure>`;
  }
  function waterfall(r, lines) {
    let run = r.aov[0]; const pts = [r.aov[0]];
    for (const l of lines) { run += l.v; pts.push(run); }
    const lo0 = Math.min(...pts), hi0 = Math.max(...pts), pad = (hi0 - lo0 || hi0 * 0.1) * 0.6, lo = Math.max(0, lo0 - pad), hi = hi0 + pad * 0.15;
    const x = (v) => ((v - lo) / (hi - lo || 1) * 100);
    const bar = (from, to, cls) => `<i class="${cls}" style="left:${Math.min(x(from), x(to)).toFixed(2)}%;width:${Math.max(0.8, Math.abs(x(to) - x(from))).toFixed(2)}%"></i>`;
    let at = r.aov[0];
    const steps = lines.map((l) => { const from = at; at += l.v; return `<button class="wf-r wf-s" data-aovtab="${l.tab}" type="button" aria-label="${l.label}: ${sgn(l.v)}${rsx(l.v)} per order. Show what moved it"><span class="wl">${l.label}</span><span class="wt">${bar(from, at, Math.round(l.v) < 0 ? 'w-neg' : 'w-pos')}</span><b>${per(l.v)}</b></button>`; }).join('');
    const total = (label, v, cls) => `<div class="wf-r wf-t"><span class="wl">${label}</span><span class="wt"><i class="w-mk ${cls}" style="left:${x(v).toFixed(2)}%"></i></span><b>${rsx(v)}</b></div>`;   // a marker at the value: a bar from a cut axis would exaggerate the move
    return `<div class="wf">${total(`${mShort(r.months[0])} AOV`, r.aov[0], 'w-pre')}${steps}${total(`${mShort(r.months[1])} AOV`, r.aov[1], 'w-cur')}</div><p class="wf-ax muted small"><span>scale starts at ${kx(lo)}</span><span>${kx(hi)}</span></p><p class="muted small wf-hint">Tap a step to see what moved it.</p>`;
  }

  /* ---------- KPI tiles ---------- */
  function kpis(r) {
    const k = r.kpi || {}, tile = (label, a, b, fmt, worse) => {
      if (a == null || b == null) return '';
      const d = b - a, bad = worse === 'up' ? d > 0 : worse === 'down' ? d < 0 : false, pts = worse === 'pts', p = pts ? Math.round(d) : a ? Math.round(d / Math.abs(a) * 100) : 0;
      return `<div class="ak"><span class="ak-l">${label}</span><b class="ak-v">${fmt(b)}</b><small class="${p && bad ? 'neg' : 'muted'}">${p > 0 ? '▲' : p < 0 ? '▼' : ''}${p ? ` ${Math.abs(p)}${pts ? ' pts' : '%'}` : 'same'} · was ${fmt(a)}</small></div>`;
    };
    return `<div class="aov-kpis">${[
      tile('Orders', r.orders[0], r.orders[1], (v) => inr.format(v), 'down'),
      tile('Sales', r.sales[0], r.sales[1], rs, 'down'),
      tile('Median order', r.median[0], r.median[1], rsx, 'down'),
      k.prodPerOrder ? tile('Different products per order', k.prodPerOrder[0], k.prodPerOrder[1], (v) => v.toFixed(2), 'down') : '',
      tile('Discount per order', r.discPer[0], r.discPer[1], rsx, 'up'),
      k.newShare && k.newShare[0] != null && k.newShare[1] != null ? tile('Orders from new buyers', k.newShare[0] * 100, k.newShare[1] * 100, (v) => `${Math.round(v)}%`, 'pts') : '',
    ].join('')}</div>`;
  }

  /* ---------- movers (tabs) ---------- */
  const barOf = (v, max) => `<span class="dv" aria-hidden="true"><i class="${Math.round(v) < 0 ? 'dn' : 'up'}" style="width:${max ? Math.max(2, Math.round(Math.abs(v) / max * 50)) : 0}%"></i></span>`;
  const mrow = (name, sub, v, max) => `<div class="aov-mv"><div class="pn"><b>${name}</b><small>${sub}</small></div>${barOf(v, max)}<b class="pv">${per(v)}</b></div>`;
  function moversOf(r, tab) {
    const cur = mShort(r.months[1]);
    const sub = (p) => (p.o[0] === 0 ? `new · ${ords(p.o[1])} (${pc(p.per100[1])}) · ${rsx(p.spend[1])} each`
      : p.o[1] === 0 ? `none in ${cur} (was ${inr.format(p.o[0])}, ${pc(p.per100[0])}) · ${rsx(p.spend[0])} each`
      : `${pc(p.per100[0])} → ${pc(p.per100[1])} of orders (${inr.format(p.o[0])} → ${inr.format(p.o[1])}) · ${rsx(p.spend[0])} → ${rsx(p.spend[1])}`);
    if (tab === 'products' || tab === 'types') {
      const src = tab === 'products' ? r.rows : (r.types || []);
      const offs = tab === 'products' ? src.filter((p) => p.oneOff) : [], keep = src.filter((p) => !offs.includes(p));
      const items = keep.map((p) => [esc(p.k || (tab === 'types' ? 'No type set / custom items' : 'Custom items')), sub(p) + (tab === 'products' ? stockLine(p.out, r) : ''), p.total]);
      if (offs.length) items.push([`${offs.length} one-off product${offs.length === 1 ? '' : 's'}`, 'under 5 orders in either month: single orders, not a trend', offs.reduce((t, p) => t + p.total, 0)]);
      const max = Math.max(...items.map((i) => Math.abs(i[2])), 1);
      const rest = tab === 'products' && r.rest && r.rest.n ? `<p class="muted small">${inr.format(r.rest.n)} other products: ${per(r.rest.reach + r.rest.spendFx)} together.</p>` : '';
      const note = tab === 'types' ? '<p class="muted small tnote">By product type as set in Shopify (spellings that differ only in capitals are one type). Each row: the change in the share of orders with that type and in its ₹ per order before discount. A second view of the same move, not added to the steps.</p>' : '';
      return items.length ? note + items.map((i) => mrow(i[0], i[1], i[2], max)).join('') + rest : '<p class="muted">No product types are set in Shopify.</p>';
    }
    if (tab === 'who' || tab === 'channel') {
      const sp = r[tab]; if (!sp || !sp.groups.length) return '<p class="muted">Nothing to split.</p>';
      const nm = tab === 'who' ? (k) => (/^new/i.test(k) ? 'New buyers' : /return/i.test(k) ? 'Returning buyers' : k || 'Unknown') : (k) => k || 'Unknown';
      const g = sp.groups.slice(0, 6), max = Math.max(...g.map((x) => Math.abs(x.share + x.within)), 1);
      const aov = (v) => (v == null ? 'none' : rsx(v));
      return g.map((x) => mrow(esc(nm(x.k)), `${inr.format(x.o[0])} → ${ords(x.o[1])} · AOV ${aov(x.aov[0])} → ${aov(x.aov[1])}`, x.share + x.within, max)).join('')
        + `<p class="muted small">${sp.covered ? `From the ${tab === 'who' ? 'new/returning' : 'channel'} mix: ${per(sp.share)} · within each group: ${per(sp.within)}. Together they make the AOV move.` : 'Some orders have no group here, so this isn’t split.'}</p>`;
    }
    if (!r.offers.length) return '<p class="muted">No offers used in either month.</p>';
    const max = Math.max(...r.offers.map((o) => Math.abs(o.change)), 1);
    return r.offers.map((o) => mrow(esc(o.k), `discount per order ${rsx(o.perOrder[0])} → ${rsx(o.perOrder[1])}`, -o.change, max)).join('') + '<p class="muted small">More discount lowers AOV. An order can use more than one offer, so these overlap and don’t add up to the Discounts step.</p>';
  }

  function aovView() {
    const st = S(), m = st.aovMonth, j = (st.aov || {})[m || 'last'];
    if (!j) { load(m); return LOADING; }
    if (j.loading) return LOADING;
    if (j.error) return `<section class="headline"><h1>Couldn’t read AOV.</h1><p>${esc(j.error)}</p><p><button class="btn" id="aov-retry">Try again</button></p></section>`;
    const r = j.aov || {};
    const pv = step(j.month, -1), nx = step(j.month, 1);
    const stepper = `<div class="mstep-g aov-step"><button class="mstep" data-aovm="${pv}" ${pv >= step(j.last, -12) ? '' : 'disabled'} aria-label="Month before">◀</button><span class="mname" aria-live="polite">${pv.slice(0, 4) === j.month.slice(0, 4) ? `${mShort(j.month)} vs ${mShort(pv)} ${j.month.slice(0, 4)}` : `${mShort(j.month)} ${j.month.slice(0, 4)} vs ${mShort(pv)} ${pv.slice(0, 4)}`}</span><button class="mstep" data-aovm="${nx}" ${nx <= j.last ? '' : 'disabled'} aria-label="Month after">▶</button></div>`;
    if (!r.ok) {
      const h = r.reason === 'no-shopify' ? 'AOV needs Shopify’s sales reports.' : r.reason === 'no-orders' ? 'No orders in one of the two months.' : 'Couldn’t read AOV.';
      const p = r.reason === 'no-shopify' ? 'This store isn’t pulled from Shopify.' : r.reason === 'no-orders' ? '' : esc(r.error || '');
      return `<section class="headline"><h1>${h}</h1>${p ? `<p>${p}</p>` : ''}${r.error ? '<p><button class="btn" id="aov-retry">Try again</button></p>' : ''}</section><div class="monthbar">${stepper}</div>`;
    }
    const t = r.terms, capped = (r.capped || []).includes('ord'), real = !!(r.noise && r.noise.real), noBand = !r.noise;
    const storeReal = !!(r.drafts && Math.max(...r.drafts.share) >= 0.1 && r.drafts.store.real);
    const dp = r.aov[0] ? r.delta / r.aov[0] * 100 : 0, d0 = Math.round(r.delta) === 0;
    const verdict = noBand ? (capped ? 'Too many orders to read every one, so no swing test' : 'Too few orders to test the swing')
      : real ? `Real move: bigger than the usual ±${rsx(r.noise.band)} swing` : `Within the usual ±${rsx(r.noise.band)} swing: too small to tell from chance`;
    const shop = r.shopAov && r.shopAov[1] != null && Math.abs(r.shopAov[1] - r.aov[1]) >= Math.max(5, 0.005 * r.aov[1]) ? ` · Shopify’s own report: ${rsx(r.shopAov[1])}` : '';
    const hero = `<section class="panel aov-hero"><div class="hl">${stepper}
        <h1 class="hn"><span class="was">${rsx(r.aov[0])}</span><span class="ar" aria-hidden="true">→</span><b>${rsx(r.aov[1])}</b><span class="sr">AOV ${d0 ? 'no change' : `${r.delta < 0 ? 'down' : 'up'} ${rsx(r.delta)}`} vs ${mShort(r.months[0])}</span></h1>
        <div class="hd">${d0 ? '<span class="badge">no change</span>' : `<span class="badge ${real && r.delta < 0 ? 'b-neg' : ''}">${sgn(r.delta)}${rsx(r.delta)} · ${dp < 0 ? '−' : dp > 0 ? '+' : ''}${Math.abs(dp).toFixed(1)}%</span>`}<span class="chip ${real ? 'c-real' : ''}">${verdict}</span></div>
        <p class="muted small">AOV, ${mShort(r.months[0])} → ${mShort(r.months[1])} · ${inr.format(r.orders[1])} orders · <span class="nw">${rs(r.sales[1])} sales</span>${shop}</p></div>
      ${dailyChart(r)}${bucketChart(r)}</section>`;
    const lines = [
      { label: 'Which products sold', v: t.reach, tab: 'products' }, { label: 'Price per product', v: t.spend, tab: 'products' }, { label: 'Discounts', v: t.discount, tab: 'offers' },
      ...(Math.round(t.gifts) ? [{ label: 'Free gifts', v: t.gifts, tab: 'offers' }] : []),
      ...(Math.round(t.other) ? [{ label: 'Custom items', v: t.other, tab: 'channel' }] : []),
    ];
    const chk = checks(r, real || noBand || storeReal);
    const tab = TABS.some(([k]) => k === st.aovTab) ? st.aovTab : 'products';
    const how = `<details class="how" id="aov-how"><summary>How it’s counted</summary><p class="muted small">AOV = (sales − discounts) ÷ orders, before tax and shipping. The steps add up to the move${Math.abs(r.gap) >= 1 ? `, except ${rsx(r.gap)} we can’t place` : ''}. “Which products sold” = the change in the share of orders that had each product; “Price per product” = the change in its ₹ per order, before discount (price, size or pieces). Free gifts (95%+ off) and custom items (no product) are their own steps. Swing = how much the move could be chance, from every order’s value. Nothing here says what caused a move: it shows what moved.${shop ? ' Shopify’s own report counts some orders differently (we saw it with staff-typed orders), so its figure can differ.' : ''}${r.capped && r.capped.length ? ' Some reads hit Shopify’s row limit: lists may be short.' : ''} Read ${esc(A.dt(r.at))}.</p></details>`;
    return `${hero}
      ${kpis(r)}
      <div class="aov-grid">
        <div class="panel" id="aov-ladder"><div class="panel-head"><h2>How ${mShort(r.months[0])} became ${mShort(r.months[1])} (₹ per order)</h2></div>${waterfall(r, lines)}</div>
        ${chk.length ? `<div class="panel" id="aov-check"><div class="panel-head"><h2>Check first</h2></div><ol class="aov-c">${chk.map((c) => `<li>${c}</li>`).join('')}</ol></div>` : ''}
      </div>
      <div class="panel" id="aov-movers"><div class="panel-head"><h2>What moved AOV</h2></div>
        <div class="aov-tabs" role="tablist" aria-label="What moved AOV, by">${TABS.map(([k, l]) => `<button type="button" role="tab" id="aov-tab-${k}" aria-controls="aov-tabbody" aria-selected="${k === tab}" tabindex="${k === tab ? 0 : -1}" class="${k === tab ? 'on' : ''}" data-aovtab="${k}">${l}</button>`).join('')}</div>
        <div id="aov-tabbody" role="tabpanel" aria-labelledby="aov-tab-${tab}">${moversOf(r, tab)}</div></div>
      ${how}`;
  }

  document.addEventListener('click', (e) => {
    if (!A) return;
    const t = e.target.closest('[data-aovm], [data-aovtab], #aov-retry');
    if (!t) return;
    const st = S();
    if (t.id === 'aov-retry') { delete (st.aov || {})[st.aovMonth || 'last']; A.render(); return; }
    if (t.dataset.aovtab) {
      const fromBridge = t.classList.contains('wf-s');
      st.aovTab = t.dataset.aovtab; A.render();
      if (fromBridge) document.getElementById('aov-movers')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
      else document.querySelector(`.aov-tabs [data-aovtab="${st.aovTab}"]`)?.focus({ preventScroll: true });
      return;
    }
    st.aovMonth = t.dataset.aovm; A.render();
  });

  document.addEventListener('keydown', (e) => {   // arrow keys move between the tabs
    const t = e.target; if (!A || !t.matches || !t.matches('.aov-tabs [role="tab"]') || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault(); const ks = TABS.map(([k]) => k), i = ks.indexOf(t.dataset.aovtab);
    const n = e.key === 'Home' ? 0 : e.key === 'End' ? ks.length - 1 : (i + (e.key === 'ArrowRight' ? 1 : -1) + ks.length) % ks.length;
    S().aovTab = ks[n]; A.render(); document.querySelector(`.aov-tabs [data-aovtab="${ks[n]}"]`)?.focus();
  });

  window.SW_AOV = { init(ctx) { A = ctx; }, views: { aov: aovView }, checks };
})();

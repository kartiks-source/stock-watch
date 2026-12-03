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

  /** the products and discount that pushed AOV the way it moved, each ≥ 10% of the move */
  const pushers = (r) => {
    const down = r.delta < 0, withMove = (x) => (down ? x < 0 : x > 0), big = (x) => withMove(x) && Math.abs(x) >= 0.1 * Math.abs(r.delta);
    return { withMove, big };
  };

  /** Up to 3 lines to check, each from a number on the page and ending in what to do. Empty when the move is within the swing. */
  function checks(r, hot) {
    if (!hot) return [];
    const { big } = pushers(r), prev = mShort(r.months[0]), cur = mShort(r.months[1]), down = r.delta < 0, out = [];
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
        <h1 class="hn"><b>${rsx(r.aov[1])}</b><span class="was">was ${rsx(r.aov[0])}</span><span class="sr">AOV ${d0 ? 'no change' : `${d < 0 ? 'down' : 'up'} ${rsx(d)}`} vs ${prev}</span></h1>
        <p class="aov-say${real && !c.oneOffMove && d < 0 ? ' is-neg' : ''}">${say}</p>
        <p class="aov-sales${against ? ' is-good' : ''}">${sales}</p>
        ${notes.map((n) => `<p class="aov-note">${n}</p>`).join('')}${shop}
      </div>${sizes(r)}</section>`;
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
    const bar = (v) => `<span class="ap-bar" aria-hidden="true"><i class="${c.real && Math.round(v) && Math.sign(v) === Math.sign(r.delta) ? 'w-push' : 'w-calm'} ${v < 0 ? 'l' : 'r'}" style="width:${Math.max(2, Math.round(Math.abs(v) / max * 50))}%"></i></span>`;
    const sub = (p) => (p.o[0] === 0 ? `new: ${inr.format(p.o[1])} orders · ${kx(p.spend[1])}`
      : p.o[1] === 0 ? `${inr.format(p.o[0])} orders → none`
      : `${inr.format(p.o[0])}→${inr.format(p.o[1])} orders · ${kx(p.spend[0])}→${kx(p.spend[1])}`);
    const pic = (p) => `<span class="ap-pic">${p.image ? `<img src="${esc(p.image + (p.image.includes('?') ? '&' : '?') + 'width=96')}" alt="" width="40" height="40" loading="lazy" decoding="async" referrerpolicy="no-referrer">` : ''}</span>`;
    const val = (v) => `<b class="ap-v ${c.real && Math.round(v) && Math.sign(v) === Math.sign(r.delta) ? 'neg' : ''}">${sgn(v)}${rsx(v)}</b>`;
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
    const st = S(), m = st.aovMonth, j = (st.aov || {})[m || 'last'];
    if (!j) { load(m); return LOADING; }
    if (j.loading) return LOADING;
    if (j.error) return `<section class="headline"><h1>Couldn’t read AOV.</h1><p>${esc(j.error)}</p><p><button class="btn" id="aov-retry">Try again</button></p></section>`;
    const r = j.aov || {};
    const pv = step(j.month, -1), nx = step(j.month, 1);
    const stepper = `<div class="mstep-g aov-step"><button class="mstep" data-aovm="${pv}" ${pv >= step(j.last, -12) ? '' : 'disabled'} aria-label="Month before">◀</button><span class="mname" aria-live="polite">${pv.slice(0, 4) === j.month.slice(0, 4) ? `${mShort(j.month)} vs ${mShort(pv)} ${j.month.slice(0, 4)}` : `${mShort(j.month)} ${j.month.slice(0, 4)} vs ${mShort(pv)} ${pv.slice(0, 4)}`}</span><button class="mstep" data-aovm="${nx}" ${nx <= j.last ? '' : 'disabled'} aria-label="Month after">▶</button></div>`;
    if (!r.ok) {
      const h = r.reason === 'no-shopify' ? 'AOV needs Shopify’s sales reports.' : r.reason === 'no-orders' ? 'No orders in one of the two months.' : 'Couldn’t read AOV.';
      const p = r.reason === 'no-shopify' ? 'This store isn’t pulled from Shopify yet. Ask the brand for a Shopify read-only access key, then add it on the Data page.' : r.reason === 'no-orders' ? 'Pick another month.' : esc(r.error || '');
      return `<section class="headline"><h1>${h}</h1>${p ? `<p>${p}</p>` : ''}${r.error ? '<p><button class="btn" id="aov-retry">Try again</button></p>' : ''}</section><div class="monthbar">${stepper}</div>`;
    }
    const capped = (r.capped || []).includes('ord'), noBand = !r.noise, real = !!(r.noise && r.noise.real);
    const storeReal = !!(r.drafts && Math.max(...r.drafts.share) >= 0.1 && r.drafts.store && r.drafts.store.real);
    /* a real move that one-off products carry: without them the move is inside the swing (the band is the all-orders one, so
       this is a close reading, not a new test), so the page reads it calmly */
    const offSum = (r.rows || []).filter((p) => p.oneOff).reduce((t, p) => t + p.total, 0);
    const oneOffMove = real && !storeReal && !!r.noise && Math.round(offSum) !== 0 && Math.sign(offSum) === Math.sign(r.delta) && Math.abs(r.delta - offSum) < r.noise.band;
    const c = { real: (real || storeReal) && !oneOffMove, oneOffMove, noBand, capped, prev: mShort(r.months[0]), cur: mShort(r.months[1]) };
    const chk = checks(r, c.real);
    const how = `<details class="how" id="aov-how"><summary>How it’s counted</summary><p class="muted small">AOV = (sales − discounts) ÷ orders, before tax and shipping. The steps add up to the move${Math.abs(r.gap) >= 1 ? `, except ${rsx(r.gap)} we can’t place` : ''}. “Mix of products” = the change in the share of orders that had each product; “spent per product” = the change in its ₹ per order that had it, before discount (price, size or pieces). Free gifts (95%+ off) and custom items (no product) are their own steps; steps under ₹10 or 5% of the move are joined as “Other small changes”. A one-off product had under 5 orders in both months. Each product’s ₹ is its share of the change in the average order; its second line shows orders and ₹ per order that had it. When one-off products carry a move that would be inside the usual swing without them, the page reads it calmly. The usual swing is how much AOV moves by chance, worked out from every order’s value. Stock days come from our own stock record. Nothing here says what caused a move: it shows what moved.${r.shopAov && r.shopAov[1] != null ? ' Shopify’s own report counts some orders (such as staff-typed ones) differently, so its figure can differ.' : ''}${r.capped && r.capped.length ? ' Some reads hit Shopify’s row limit, so lists may be short.' : ''} Read ${esc(A.dt(r.at))}.</p></details>`;
    return `${headline(r, c, stepper)}
      <div class="aov-body${chk.length ? '' : ' one'}">${bridge(r, c)}${chk.length ? `<div class="panel" id="aov-check"><div class="panel-head"><h2>Check first</h2></div><ol class="aov-c">${chk.map((x) => `<li>${x}</li>`).join('')}</ol></div>` : ''}</div>
      ${products(r, c)}
      ${how}`;
  }

  document.addEventListener('click', (e) => {
    if (!A) return;
    const t = e.target.closest('[data-aovm], [data-aovgo], #aov-retry');
    if (!t) return;
    const st = S();
    if (t.id === 'aov-retry') { delete (st.aov || {})[st.aovMonth || 'last']; A.render(); return; }
    if (t.dataset.aovgo) { document.getElementById(`aov-${t.dataset.aovgo}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' }); return; }
    st.aovMonth = t.dataset.aovm; A.render();
  });

  window.SW_AOV = { init(ctx) { A = ctx; }, views: { aov: aovView }, checks, bridgeLines };
})();

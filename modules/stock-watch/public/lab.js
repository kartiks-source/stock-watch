/* 4.18.0 (LOGIC §41): the Lab page: prototypes for the agency, read-only.
 *   board      one row per brand: today vs yesterday at this minute, where today and the month land, discount share,
 *              best sellers' money missed (from Stock-out Watch). Rows fill in brand by brand.
 *   today      this brand hour by hour against yesterday and the usual hour; quiet-hour and checkout alarms.
 *   discounts  28 days: discount share of gross per day; per offer (overlapping ₹, said so).
 *   unshipped  open unshipped orders by age, when the brand marks shipments in Shopify; otherwise says it can't.
 * Data: GET /api/lab/row|today|discounts|unshipped?store=<id>. */
(() => {
  'use strict';
  let A = null;
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const esc = (x) => A.esc(x);
  const inr = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
  const rs = (x) => (x == null ? '–' : window.SW_BRAND ? SW_BRAND.rs(x) : `₹${inr.format(Math.round(x))}`);
  const pctOf = (a, b) => (b ? Math.round((a - b) / b * 100) : null);
  const pc1 = (x) => (x == null ? '–' : `${(x * 100).toFixed(x < 0.1 ? 1 : 0)}%`);
  const hm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  const hr = (h) => `${String(h).padStart(2, '0')}:00`;
  const mName = (k) => (k ? `${MON[+k.slice(5, 7) - 1]}` : '');
  const TABS = [['board', 'All brands'], ['today', 'Today'], ['discounts', 'Discounts'], ['unshipped', 'Unshipped']];
  const S = () => A.state;
  const L = () => { const st = S(); st.lab = st.lab || { rows: {}, one: {}, stores: null }; return st.lab; };
  const delta = (a, b, unit = '', red = false) => { const p = pctOf(a, b); return p == null ? '' : `<span class="${red ? 'neg' : 'muted'}">${p > 0 ? '▲' : p < 0 ? '▼' : ''}${Math.abs(p)}%${unit}</span>`; };

  async function loadStores() {
    const l = L(); if (l.stores) return;
    l.stores = 'loading';
    try { const j = await A.api('/api/stores'); l.stores = (j.stores || []).filter((s) => !s.demo); if (!l.stores.length) l.stores = j.stores || []; }
    catch (e) { l.stores = []; l.storesErr = e.message; }
    A.render();
    for (const s of l.stores) { if (!l.rows[s.id]) await loadRow(s.id); }
  }
  async function loadRow(id) {
    const l = L(); l.rows[id] = { loading: true };
    try { l.rows[id] = await A.api(`/api/lab/row?store=${encodeURIComponent(id)}`); } catch (e) { l.rows[id] = { error: e.message }; }
    if (S().view === 'lab') A.render();
  }
  async function loadOne(kind) {
    const l = L(); const key = kind; if (l.one[key]) return;
    l.one[key] = { loading: true };
    try { l.one[key] = await A.api(`/api/lab/${kind}`); } catch (e) { l.one[key] = { error: e.message }; }
    if (S().view === 'lab') A.render();
  }

  /* ---------- board ---------- */
  function boardRow(s) {
    const r = L().rows[s.id];
    if (!r || r.loading) return `<tr><td class="lb-b">${esc(s.name)}</td><td colspan="5" class="muted">Reading Shopify…</td></tr>`;
    if (r.error) return `<tr><td class="lb-b">${esc(s.name)}</td><td colspan="5" class="muted">${esc(r.error)}</td></tr>`;
    if (r.reason === 'no-shopify') return `<tr><td class="lb-b">${esc(s.name)}</td><td colspan="5" class="muted">Not pulled from Shopify.</td></tr>`;
    const t = r.today, m = r.month, dc = r.discounts, so = r.stockouts;
    const behind = !!(t.landing && t.ydayFull.orders >= 10 && t.landing.high < t.ydayFull.orders);   // red only when even the high end lands below yesterday
    const today = `<b>${inr.format(t.so.orders)} orders · ${rs(t.so.net)}</b><small>vs ${inr.format(t.yday.orders)} yesterday by ${hm(t.now)} ${delta(t.so.orders, t.yday.orders, '', behind)}</small>`;
    const lands = t.landing ? `<b class="${behind ? 'neg' : ''}">≈${inr.format(Math.round(t.landing.orders))} orders</b><small>${inr.format(Math.round(t.landing.low))}–${inr.format(Math.round(t.landing.high))} · yesterday ${inr.format(t.ydayFull.orders)}</small>` : '<span class="muted">too early to tell</span>';
    const month = m ? `<b>≈${rs(m.point)}</b><small>${m.range ? `${rs(m.range.low)}–${rs(m.range.high)} (${m.range.early ? 'early: ±30%' : `from ${m.range.months} past months`}) · ` : ''}${rs(m.mtd + (m.today || 0))} so far</small>` : '<span class="muted">not enough history</span>';
    const disc = dc && dc.share ? `<b>${pc1(dc.share.week)} price discounts</b><small>${dc.share.before != null ? `was ${pc1(dc.share.before)}` : ''}${dc.gifts && dc.gifts.week ? ` · free gifts ${rs(dc.gifts.week)} at MRP` : ''}${dc.jumps && dc.jumps.length ? ` · <span class="neg">jump: ${dc.jumps.map(esc).join(', ')}</span>` : ''}</small>` : '–';
    const c = so && so.cur, p = so && so.prev;
    const miss = (x) => (x ? (x.lost == null ? `<span class="muted">${mName(x.key)}: can’t measure</span>` : `${mName(x.key)}${x.closed ? '' : ' (not locked yet)'} <b>${rs(x.lost)}</b>${x.low != null && x.high != null ? `<small>${rs(x.low)}–${rs(x.high)}</small>` : ''}`) : '');
    const stock = so ? `${miss(p)}<small>${c ? (c.lost == null ? `${mName(c.key)}: can’t measure` : `${mName(c.key)} so far ${rs(c.lost)}`) : ''}</small>` : '–';
    const alarms = t.alarms && t.alarms.length ? `<div class="lb-al">${t.alarms.slice(-2).map((a) => (a.kind === 'quiet' ? `No orders ${hr(a.h)}–${hr(a.h + 1)} (usually ${Math.round(a.usual)})` : `0 checkouts ${hr(a.h)}–${hr(a.h + 1)} on ${inr.format(a.sessions)} visits`)).join(' · ')}</div>` : '';
    return `<tr data-labstore="${esc(s.id)}" tabindex="0"><td class="lb-b">${esc(r.store.name || s.name)}${alarms}</td><td>${today}</td><td>${lands}</td><td>${month}</td><td>${disc}</td><td>${stock}</td></tr>`;
  }
  function board() {
    const l = L();
    if (!l.stores) { loadStores(); return '<p class="muted pad">Loading brands…</p>'; }
    if (l.stores === 'loading') return '<p class="muted pad">Loading brands…</p>';
    if (!l.stores.length) return `<p class="muted pad">${esc(l.storesErr || 'No brands.')}</p>`;
    return `<div class="panel lb-panel"><div class="lb-scroll"><table class="lb-t lb-board"><thead><tr><th>Brand</th><th>Today so far</th><th>Today lands</th><th>Month lands (sales)</th><th>Discounts, 7 days</th><th>Best sellers out: missed</th></tr></thead>
      <tbody>${l.stores.map(boardRow).join('')}</tbody></table></div>
      <p class="muted small">Sales = gross − discounts, before tax and returns. “Lands” ranges come from replaying the same rule on past days: today from the last 14 days’ shape, the month from the same weekday’s sales and past months’ misses. Missed = Stock-out Watch’s best-seller money (last month, and this month so far). Tap a brand for its Today view.</p></div>`;
  }

  /* ---------- today (one brand) ---------- */
  function today() {
    const j = L().one.today; if (!j) { loadOne('today'); return '<p class="muted pad">Reading today from Shopify…</p>'; }
    if (j.loading) return '<p class="muted pad">Reading today from Shopify…</p>';
    if (j.error || j.reason) return `<p class="muted pad">${esc(j.error || 'This store isn’t pulled from Shopify.')}</p>`;
    const t = j.today, max = Math.max(1, ...t.hourly.map((x) => Math.max(x.today, x.yday, x.usual || 0))), hNow = Math.floor(t.now / 60);
    const bars = t.hourly.map((x) => `<div class="lh-c${x.h > hNow ? ' lh-fut' : ''}" title="${hr(x.h)}: today ${x.today}, yesterday ${x.yday}, usual ${x.usual == null ? '–' : Math.round(x.usual)}"><div class="lh-b"><i class="b-y" style="height:${Math.round(x.yday / max * 100)}%"></i><i class="b-t" style="height:${Math.round(x.today / max * 100)}%"></i>${x.usual != null ? `<em style="bottom:${Math.round(x.usual / max * 100)}%"></em>` : ''}</div>${x.h % 3 === 0 ? `<span>${x.h}</span>` : '<span></span>'}</div>`).join('');
    const tile = (l, v, sub) => `<div class="ak"><span class="ak-l">${l}</span><b class="ak-v">${v}</b><small class="muted">${sub}</small></div>`;
    return `<div class="aov-kpis lab-k">
        ${tile(`Orders by ${hm(t.now)}`, inr.format(t.so.orders), `yesterday ${inr.format(t.yday.orders)} ${delta(t.so.orders, t.yday.orders)} · last week ${inr.format(t.lastWk.orders)}`)}
        ${tile('Sales so far', rs(t.so.net), `yesterday ${rs(t.yday.net)} ${delta(t.so.net, t.yday.net)}`)}
        ${tile('Today lands', t.landing ? `≈${inr.format(Math.round(t.landing.orders))} orders` : 'too early', t.landing ? `${inr.format(Math.round(t.landing.low))}–${inr.format(Math.round(t.landing.high))} · yesterday ${inr.format(t.ydayFull.orders)}` : 'once ~30% of a usual day is done')}
        ${tile(`Visits to ${hr(t.sessions.upTo)}`, inr.format(t.sessions.today), `yesterday ${inr.format(t.sessions.yday)} ${delta(t.sessions.today, t.sessions.yday)}`)}
        ${t.conv && t.conv.today ? tile('Checkout rate', pc1(t.conv.today.rate), `yesterday ${pc1(t.conv.yday && t.conv.yday.rate)}`) : tile('Checkout rate', '–', 'Shopify doesn’t see this checkout')}
      </div>
      <div class="panel"><div class="panel-head"><h2>Orders each hour</h2><span class="lg"><i class="l-cur"></i>today <i class="l-pre"></i>yesterday <i class="l-us"></i>usual (14-day median)</span></div><div class="lh">${bars}</div></div>
      ${t.alarms.length ? `<div class="panel"><div class="panel-head"><h2>Alarms</h2></div><ul class="lab-al">${t.alarms.map((a) => `<li>${a.kind === 'quiet' ? `No orders ${hr(a.h)}–${hr(a.h + 1)}; this hour usually has ${Math.round(a.usual)}.` : `${inr.format(a.sessions)} visits but no checkout ${hr(a.h)}–${hr(a.h + 1)}; yesterday that hour had ${a.ydayCheckouts}. Check the checkout.`}</li>`).join('')}</ul></div>` : ''}`;
  }

  /* ---------- discounts (one brand) ---------- */
  function discounts() {
    const j = L().one.discounts; if (!j) { loadOne('discounts'); return '<p class="muted pad">Reading 28 days of discounts…</p>'; }
    if (j.loading) return '<p class="muted pad">Reading 28 days of discounts…</p>';
    if (j.error || j.reason) return `<p class="muted pad">${esc(j.error || 'This store isn’t pulled from Shopify.')}</p>`;
    const x = j.discounts, max = Math.max(0.01, ...x.daily.map((d) => d.share || 0));
    const bars = x.daily.map((d) => `<div class="ld-c" title="${d.day}: ${pc1(d.share)} of gross, ${d.orders} orders"><i style="height:${Math.round((d.share || 0) / max * 100)}%"></i></div>`).join('');
    const rows = x.rows.slice(0, 12).map((r) => `<tr><td>${esc(r.name)}${r.gift ? ' <span class="muted">free gift</span>' : ''}${r.jump ? ' <span class="neg">jump</span>' : ''}</td><td class="r">${inr.format(r.orders)}</td><td class="r">${pc1(r.shareOrders)}</td><td class="r">${rs(r.off)}</td><td class="r">${pc1(r.pctOff)}</td><td class="r">${pc1(r.newShare)}</td><td class="r">${r.wkPerDay.toFixed(1)} <span class="muted">vs ${r.beforePerDay.toFixed(1)}</span></td></tr>`).join('');
    return `<div class="aov-kpis lab-k">
        <div class="ak"><span class="ak-l">Price discounts, last 7 days</span><b class="ak-v">${pc1(x.share.week)} of gross</b><small class="muted">3 weeks before: ${pc1(x.share.before)}</small></div>
        <div class="ak"><span class="ak-l">₹ off, last 7 days</span><b class="ak-v">${rs(x.off.week)}</b><small class="muted">3 weeks before: ${rs(x.off.beforePerWeek)} a week</small></div>
        <div class="ak"><span class="ak-l">Free gifts at MRP, last 7 days</span><b class="ak-v">${rs(x.gifts.week)}</b><small class="muted">3 weeks before: ${rs(x.gifts.beforePerWeek)} a week</small></div>
        <div class="ak"><span class="ak-l">Offers used</span><b class="ak-v">${inr.format(x.rows.length)}</b><small class="muted">${x.singleCodes ? `${x.singleCodes} single-use codes in one row` : '28 days'}</small></div>
      </div>
      <div class="panel"><div class="panel-head"><h2>Price discounts as a share of gross, each day</h2></div><div class="ld">${bars}</div><p class="muted small">${esc(x.daily[0] ? x.daily[0].day : '')} → ${esc(x.daily.length ? x.daily[x.daily.length - 1].day : '')}</p></div>
      <div class="panel"><div class="panel-head"><h2>Offers, 28 days</h2></div><div class="lb-scroll"><table class="lb-t lb-o"><thead><tr><th>Offer</th><th class="r">Orders</th><th class="r">Of all orders</th><th class="r">₹ off on its orders</th><th class="r">% off</th><th class="r">New buyers</th><th class="r">Orders a day, this week vs 3 weeks before</th></tr></thead><tbody>${rows}</tbody></table></div>
      <p class="muted small">Free gifts (an offer at 99%+ off) are kept out of the price-discount share: their MRP sits in gross and in discount alike. An order can use several offers, so offers’ ₹ overlap and don’t add up to the total. “Jump” = this week’s orders a day at least 2× the 3 weeks before, with 14+ orders this week.</p></div>`;
  }

  /* ---------- unshipped (one brand) ---------- */
  function unshipped() {
    const j = L().one.unshipped; if (!j) { loadOne('unshipped'); return '<p class="muted pad">Reading open orders…</p>'; }
    if (j.loading) return '<p class="muted pad">Reading open orders…</p>';
    if (j.error || j.reason) return `<p class="muted pad">${esc(j.error || 'This store isn’t pulled from Shopify.')}</p>`;
    const u = j.unshipped;
    if (!u.tracked) return `<div class="panel"><h2>This brand doesn’t mark shipments in Shopify</h2><p>${inr.format(u.gate.unshipped)} of ${inr.format(u.gate.placed)} orders placed 7–30 days ago are still “unshipped” in Shopify (${pc1(1 - u.marked)}). They are almost surely shipped through another tool, so an unshipped list here would be wrong.</p></div>`;
    const max = Math.max(1, ...u.buckets.map((b) => b.orders)), oneLoc = u.locations.length <= 1;
    const note = u.partial ? `<p class="lab-note">${pc1(1 - u.marked)} of orders placed 7–30 days ago still show unshipped in Shopify, so this brand makes to order or ships outside Shopify for some orders. Only the last ${u.keepDays} days count as waiting.</p>` : '';
    return `${note}<div class="aov-kpis lab-k">
        <div class="ak"><span class="ak-l">Waiting to ship</span><b class="ak-v">${inr.format(u.orders)} orders</b><small class="muted">${rs(u.value)}</small></div>
        <div class="ak"><span class="ak-l">Waiting 48 h+</span><b class="ak-v ${u.late.orders ? 'neg' : ''}">${inr.format(u.late.orders)} orders</b><small class="muted">${rs(u.late.value)} · ${inr.format(u.late.cod)} COD</small></div>
        <div class="ak"><span class="ak-l">Older than ${u.keepDays} days</span><b class="ak-v">${inr.format(u.stale.orders)} orders</b><small class="muted">${rs(u.stale.value)} · stuck or not marked: ask the brand</small></div>
        <div class="ak"><span class="ak-l">Marked shipped in Shopify</span><b class="ak-v">${pc1(u.marked)}</b><small class="muted">of orders placed 7–30 days ago</small></div>
      </div>
      <div class="panel"><div class="panel-head"><h2>By age</h2></div>${u.buckets.map((b) => `<div class="lu-r"><span>${esc(b.label)}</span><span class="lu-b"><i class="${/48–96|96/.test(b.label) ? 'neg' : ''}" style="width:${Math.round(b.orders / max * 100)}%"></i></span><b>${inr.format(b.orders)}</b><small class="muted">${rs(b.value)}</small></div>`).join('')}</div>
      <div class="panel"><div class="panel-head"><h2>Oldest waiting</h2></div><div class="lb-scroll"><table class="lb-t"><thead><tr><th>Order</th><th class="r">Waiting</th><th class="r">Total</th><th>Paid</th>${oneLoc ? '' : '<th>Ships from</th>'}</tr></thead><tbody>${u.oldest.map((o) => `<tr><td>${esc(o.name)}</td><td class="r">${o.ageH >= 48 ? `${Math.round(o.ageH / 24)} days` : `${o.ageH} h`}</td><td class="r">${rs(o.total)}</td><td>${o.cod ? 'COD' : 'prepaid'}</td>${oneLoc ? '' : `<td>${esc(o.loc || 'not assigned')}</td>`}</tr>`).join('')}</tbody></table></div>
      <p class="muted small">Open, unshipped, not-test orders placed in the last ${u.keepDays} days (older ones are counted apart above). Orders shipped through another tool but not marked in Shopify still show: check a few with the brand.${u.capped ? ' Over 5,000 orders: list cut short.' : ''}</p></div>`;
  }

  function labView() {
    const st = S();
    if (!st.labTab) { try { const k = sessionStorage.getItem('sw-lab-tab'); if (k) { st.labTab = k; sessionStorage.removeItem('sw-lab-tab'); } } catch { /* private mode */ } }
    const tab = TABS.some(([k]) => k === st.labTab) ? st.labTab : 'board';
    const body = tab === 'board' ? board() : tab === 'today' ? today() : tab === 'discounts' ? discounts() : unshipped();
    return `<section class="headline"><h1>Lab: prototypes for the agency</h1><p>Read-only. Numbers are checked against Shopify; screens may change.</p></section>
      <div class="aov-tabs lab-tabs" role="tablist">${TABS.map(([k, l]) => `<button type="button" role="tab" aria-selected="${k === tab}" class="${k === tab ? 'on' : ''}" data-labtab="${k}">${l}</button>`).join('')}</div>
      ${body}`;
  }

  document.addEventListener('click', (e) => {
    if (!A) return;
    const t = e.target.closest('[data-labtab], [data-labstore]'); if (!t) return;
    const st = S();
    if (t.dataset.labtab) { st.labTab = t.dataset.labtab; A.render(); return; }
    const id = t.dataset.labstore;
    if (id && window.SW_STORES && SW_STORES.pick && id !== SW_STORES.current()) { try { sessionStorage.setItem('sw-lab-tab', 'today'); } catch { /* private mode */ } SW_STORES.pick(id); return; }
    else { st.labTab = 'today'; A.render(); }
  });

  document.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches && e.target.matches('tr[data-labstore]')) { e.preventDefault(); e.target.click(); } });

  window.SW_LAB = { init(ctx) { A = ctx; }, views: { lab: labView }, reset() { if (A && A.state.lab) A.state.lab.one = {}; } };
})();

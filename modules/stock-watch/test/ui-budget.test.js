'use strict';
/* docs/UI-CHECK.md part A: hard budgets for the brand page, measured in a real browser at 390 and 1440, every gate state, both
   scopes, month and 12 months. A budget that fails fails the build. */
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), os = require('os'), path = require('path');
let pw = null; try { pw = require(process.env.PLAYWRIGHT_PATH || 'playwright'); } catch { /* not installed: skip */ }
const opts = { skip: pw ? false : 'Playwright not found (set PLAYWRIGHT_PATH)' };
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'sw-ui-budget-'));
for (const k of ['ADMIN_PASSWORD', 'VIEW_PASSWORD', 'SHOPIFY_STORE', 'STORES', 'PERFORMITY_POC_API_URL', 'PERFORMITY_POC_API_KEY', 'AZURE_KEY_VAULT_URL']) delete process.env[k];
const scope = require('../src/scope');
const SIZES = [[390, 844], [1440, 900]];
let base, server, browser;
test.before(async () => {
  if (!pw) return;
  ({ server } = require('../server'));
  await new Promise((ok) => server.listen(0, ok)); base = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await fetch(`${base}/api/demo?store=sammsara-demo`, { method: 'POST' })).status, 200);
  browser = await pw.chromium.launch(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {});
});
test.after(async () => { if (browser) await browser.close(); if (server && server.listening) await new Promise((ok) => server.close(ok)); });

/* gate states: 'all' = nothing blocked; 'rough' = best sellers shown, other products blocked high with a ratio; 'none' = both blocked (G3) */
function state(s) {
  scope.run('sammsara-demo', () => {
    const gate = require('../src/gate'), f = path.join(scope.dir(), 'gate.json');
    const ok = { show: true, code: null, reason: null }, hi = { show: false, code: 'g1', reason: 'our estimate came out 30% too high when checked against real sales on in-stock days', rough: 0.7 };
    const g3 = { show: false, code: 'g3', reason: 'Shopify keeps a reliable stock count for only 40% of best-seller sales (we need 80%), so we can’t count a ₹ for their empty days' };
    if (s === 'all') { try { fs.unlinkSync(f); } catch { /* none */ } } else {
      const months = {}; for (let i = 0; i < 15; i++) months[new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() - i, 1)).toISOString().slice(0, 7)] = { at: 1, measured: true, gap: 0, best: s === 'rough' ? ok : g3, other: s === 'rough' ? hi : g3 };
      fs.writeFileSync(f, JSON.stringify({ v: 1, months }));
    }
    gate.reset(); require('../src/cache').bump();
  });
}

/* the measurements, in the page */
const MEASURE = () => {
  const shut = (e) => { const d = e.closest('details:not([open])'); return !!d && !e.closest('summary'); };   // a closed section's content still reports a size in Chrome
  const vis = (e) => { if (shut(e)) return false; const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const lines = (e) => { const s = getComputedStyle(e), lh = parseFloat(s.lineHeight) || parseFloat(s.fontSize) * 1.25; return Math.round(e.getBoundingClientRect().height / lh); };
  const h1 = document.querySelector('.brand-h h1'), head = document.querySelector('.brand-h');
  const under = head ? [...head.children].filter((e) => e !== h1 && vis(e)) : [];
  const underH = under.reduce((s, e) => s + e.getBoundingClientRect().height, 0);
  const tiles = [...document.querySelectorAll('#tiles3 .tile3')];
  const tileLines = tiles.map((t) => ({ id: t.id, subLines: [...t.querySelectorAll('small, .rg')].filter(vis).reduce((s, e) => s + lines(e), 0) }));
  const tilesBottom = tiles.length ? Math.max(...tiles.map((t) => t.getBoundingClientRect().bottom + scrollY)) : 0;
  const rows = [...document.querySelectorAll('#olist .orow')].filter(vis).map((r) => Math.round(r.getBoundingClientRect().height));
  const hrows = [...document.querySelectorAll('.heat .hrow:not(.hhead)')].filter(vis).map((r) => Math.round(r.getBoundingClientRect().height));
  const nav = [...document.querySelectorAll('.rail')].filter(vis).map((r) => r.getBoundingClientRect()).filter((r) => r.bottom >= innerHeight - 2 && r.width >= innerWidth * 0.9).map((r) => r.height)[0] || 0;   // a bottom bar on phones
  const first = [...document.querySelectorAll('#olist .orow, .heat .hrow:not(.hhead)')].find(vis), firstTop = first ? Math.round(first.getBoundingClientRect().top + scrollY) : 0;
  const view = document.querySelector('#view'), wordsTo = (() => { if (!first) return 0; let n = 0; const w = document.createTreeWalker(view, NodeFilter.SHOW_TEXT); while (w.nextNode()) { const t = w.currentNode, el = t.parentElement; if (!el || !vis(el) || el.closest('.hhead')) continue; /* a grid's month labels are column headers, not reading */ if (first.compareDocumentPosition(t) & Node.DOCUMENT_POSITION_FOLLOWING || first.contains(t)) break; n += t.textContent.split(/\s+/).filter(Boolean).length; } return n; })();
  const legend = document.querySelector('.dlegend'), legendLines = legend && vis(legend) ? lines(legend) : 0;
  const units = [...document.querySelectorAll('.ptable tbody td:nth-child(3) b.lostv')].map((e) => (/lakh|Cr/.test(e.textContent) ? 'L' : /k$/.test(e.textContent.trim()) ? 'k' : '₹'));
  const pastEls = [...document.querySelectorAll('.ptable tbody tr')].filter(vis), past = pastEls.map((r) => Math.round(r.getBoundingClientRect().height)), pastWhy = pastEls.filter((r) => r.getBoundingClientRect().height > 44.5).map((r) => r.innerText.replace(/\s+/g, ' ').slice(0, 60));
  const above = [head, document.querySelector('#tiles3')].filter(Boolean).map((e) => e.innerText).join(' ').split(/\s+/).filter(Boolean).length;
  const small = [...document.querySelectorAll('body *')].filter((e) => vis(e) && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && parseFloat(getComputedStyle(e).fontSize) < 11).map((e) => `${e.tagName}.${e.className}:${getComputedStyle(e).fontSize}`).slice(0, 5);
  const buttons = [...document.querySelectorAll('#view button, #view summary, #view [role=button]:not(.nm), #view [data-month]')].filter(vis).filter((b) => b.getBoundingClientRect().height < 32).map((b) => `${b.textContent.trim().slice(0, 20)}:${Math.round(b.getBoundingClientRect().height)}`).slice(0, 5);
  const tileMiss = (document.querySelector('#tile-missed .tv') || {}).textContent || null, rowMiss = (document.querySelector('.ptable tr.on td:nth-child(3) b') || {}).textContent || null;
  const yrRow = !!document.querySelector('.ptable tr.yr'), onYear = !!document.querySelector('.y12.on');
  const tl = [...document.querySelectorAll('#tiles3 > .tile3')].filter(vis), box = document.querySelector('#tiles3'), gap = tl.length && box ? Math.round(box.getBoundingClientRect().right - Math.max(...tl.filter((t) => Math.abs(t.getBoundingClientRect().top - tl[tl.length - 1].getBoundingClientRect().top) < 4).map((t) => t.getBoundingClientRect().right))) : 0;
  const unitOf = (t) => (/lakh|Cr/.test(t) ? 'L' : /k\b|k$/.test(t.trim()) ? 'k' : /₹/.test(t) ? '₹' : null);
  const hvUnits = [...new Set([...document.querySelectorAll('.heat .hv b')].filter(vis).map((e) => unitOf(e.textContent)).filter((u) => u && u !== '₹'))];
  const zeroRange = [...document.querySelectorAll('#view .roughv, #tile-rough .tv')].filter(vis).map((e) => e.textContent).filter((t) => /₹0\.0–|₹0k–/.test(t));
  const colUnits = [...document.querySelectorAll('.ptable thead th')].map((th, i) => [...new Set([...document.querySelectorAll(`.ptable tbody tr:not(.started) td:nth-child(${i + 1})`)].filter(vis).map((td) => unitOf(td.textContent)).filter((u) => u && u !== '₹'))]).filter((u) => u.length > 1);
  const otherInBest = [...document.querySelectorAll('#view *')].filter((e) => vis(e) && !e.closest('#how-sure') && [...e.childNodes].some((n) => n.nodeType === 3 && /Other products/.test(n.textContent))).length;
  const links = [...document.querySelectorAll('.orow .plinks, .hrow .plinks')].filter(vis).length;
  return { hvUnits, zeroRange, tileMiss, rowMiss, yrRow, onYear, gap, colUnits, otherInBest, links, hrows, nav, firstTop, wordsTo, legendLines, units, pastWhy, h1: h1 ? lines(h1) : 0, underH: Math.round(underH), under: under.map((e) => `${e.tagName}#${e.id}.${e.className}`), tileLines, tilesBottom: Math.round(tilesBottom), rows, past, above, small, buttons, sideways: document.documentElement.scrollWidth - innerWidth };
};

for (const s of ['all', 'rough', 'none']) for (const sc of ['best', 'all']) for (const view of ['month', 'year']) {
  test(`UI budget: ${s} gate · ${sc} · ${view}`, opts, async () => {
    state(s);
    for (const [w, h] of SIZES) {
      const ctx = await browser.newContext({ viewport: { width: w, height: h } }), pg = await ctx.newPage(), errors = []; pg.on('pageerror', (e) => errors.push(e.message));
      await pg.goto(`${base}/?store=sammsara-demo&view=${sc}${view === 'year' ? '#brand/12m' : ''}`); await pg.waitForSelector('#view .brand-h h1');
      if (sc === 'all' && await pg.$('.scope button[data-scope="all"]:not(.on)')) { await pg.click('.scope button[data-scope="all"]'); await pg.waitForTimeout(300); }
      const m = await pg.evaluate(MEASURE), tag = `${s}/${sc}/${view}/${w}`, phone = w < 760;
      assert.ok(m.h1 <= (phone ? 2 : 1), `${tag} A1 headline ${m.h1} lines`);
      assert.ok(m.underH <= 46, `${tag} A2 under the headline ${m.underH}px: ${m.under.join(', ')}`);
      for (const t of m.tileLines) assert.ok(t.subLines <= 1, `${tag} A3 tile ${t.id}: ${t.subLines} small lines`);
      if (phone) assert.ok(m.tilesBottom <= h - m.nav, `${tag} A4 tiles end at ${m.tilesBottom}px (screen ${h} − bottom bar ${m.nav})`);
      assert.ok(m.rows.every((x) => x <= (phone ? 80 : 56)), `${tag} A5 list rows ${JSON.stringify(m.rows.filter((x) => x > (phone ? 80 : 56)).slice(0, 5))}`);
      assert.ok(m.hrows.every((x) => x <= (phone ? 92 : 56)), `${tag} A5 12-month rows ${JSON.stringify(m.hrows.filter((x) => x > (phone ? 92 : 56)).slice(0, 5))}`);
      if (phone && view === 'month' && m.firstTop) assert.ok(m.firstTop <= 420, `${tag} A4 first product row starts at ${m.firstTop}px`);
      assert.ok(m.legendLines <= 1, `${tag} A3 legend ${m.legendLines} lines`);
      assert.ok(new Set(m.units.filter((u) => u !== '₹')).size <= 1, `${tag} A6 one unit down Past months Missed: ${m.units.join('')}`);
      assert.ok(m.past.every((x) => x <= 44), `${tag} A6 Past months rows ${JSON.stringify(m.past.filter((x) => x > 44).slice(0, 5))} ${JSON.stringify(m.pastWhy)}`);
      if (phone) assert.ok(m.wordsTo <= 40, `${tag} A7 ${m.wordsTo} words before the first product`);
      assert.deepEqual(m.small, [], `${tag} A8 text under 11px`); if (phone) assert.deepEqual(m.buttons, [], `${tag} A8 buttons under 32px`);
      if (m.tileMiss && m.rowMiss && view === 'month') assert.equal(m.rowMiss.trim(), m.tileMiss.trim(), `${tag} A10 the same figure, the same text (tile vs Past months)`);
      if (view === 'year') assert.equal(m.yrRow, false, `${tag} A10 no 12-months row on the 12 months view (it repeats the headline and tiles)`);
      if (phone) assert.ok(Math.abs(m.gap) <= 2, `${tag} A3 no empty tile slot (${m.gap}px)`);   // computers: two tiles keep their width, left-aligned
      assert.deepEqual(m.colUnits, [], `${tag} A6 one unit per ₹ column`);
      assert.ok(m.hvUnits.length <= 1, `${tag} A6 one unit down the 12-month Missed column: ${m.hvUnits}`); assert.deepEqual(m.zeroRange, [], `${tag} A6 no range starting at ₹0`);
      if (sc === 'best') assert.equal(m.otherInBest, 0, `${tag} A10 "Other products" on Best sellers`);
      assert.equal(m.links, 0, `${tag} A8 links inside list rows`);
      assert.equal(m.sideways, 0, `${tag} A9 sideways`);
      await pg.evaluate(() => document.querySelectorAll('#how-sure, #fixes').forEach((d) => { d.open = true; })); assert.equal(await pg.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, `${tag} A9 sideways with the closed sections open`); assert.deepEqual(errors, [], `${tag} A9 errors`);
      await ctx.close();
    }
  });
}

/* ---------- 4.13.0: the other pages (docs/UI-CHECK.md §A, pages) ---------- */
const PAGE = () => {
  const shut = (e) => { const d = e.closest('details:not([open])'); return !!d && !e.closest('summary'); };
  const vis = (e) => { if (shut(e)) return false; const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const H = (sel) => [...document.querySelectorAll(sel)].filter(vis).map((e) => Math.round(e.getBoundingClientRect().height));
  const T = (sel) => [...document.querySelectorAll(sel)].filter(vis).map((e) => e.textContent.trim());
  const top = (sel) => { const e = [...document.querySelectorAll(sel)].find(vis); return e ? Math.round(e.getBoundingClientRect().top + scrollY) : null; };
  const first = [...document.querySelectorAll('#view .mcard, #view table tbody tr, #view .arow')].find(vis);
  let words = 0; if (first) { const w = document.createTreeWalker(document.querySelector('#view'), NodeFilter.SHOW_TEXT); while (w.nextNode()) { const t = w.currentNode, el = t.parentElement; if (!el || !vis(el)) continue; if (first.compareDocumentPosition(t) & Node.DOCUMENT_POSITION_FOLLOWING || first.contains(t)) break; if (el.closest('thead, select, .hhead')) continue; words += t.textContent.split(/\s+/).filter(Boolean).length; } }
  const tbl = document.querySelector('#view .tbl, #view table'), heads = tbl ? [...tbl.querySelectorAll('thead th')].filter(vis).map((e) => e.textContent.trim()) : [], cols = heads.length;
  return { cards: H('#view .mcard'), trs: H('#view table tbody tr'), arows: H('#view .arow'), dashCells: T('#view td, #view .mq').filter((t) => t === '–').length, alertsH: H('#alerts')[0] || 0, h1Top: top('#view h1'), pauseTop: top('#ads-pause'),
    perList: [...document.querySelectorAll('#view .alist')].map((l) => [...l.querySelectorAll('.arow')].filter(vis).length), best: T('#view .best').length, colour: [...document.querySelectorAll('#view .amberv, #view .okv')].filter(vis).length,
    heads, cols, overflow: tbl ? tbl.scrollWidth - tbl.clientWidth : 0, note: /Not shown at this width/.test(document.body.innerText), chips: (() => { const c = document.querySelector('#view .chips'); return c ? c.scrollWidth - c.clientWidth : 0; })(),
    days: T('#view .num').filter((t) => !/^(\d[\d,]*|90\+)$/.test(t)), words, sideways: document.documentElement.scrollWidth - innerWidth };
};
for (const [page, hash] of [['Out now', '#best'], ['Ads', '#ads'], ['Products', '#products']]) {
  test(`UI budget: ${page}`, opts, async () => {
    state('rough');
    for (const [w, h] of SIZES) {
      const ctx = await browser.newContext({ viewport: { width: w, height: h } }), pg = await ctx.newPage(), errors = []; pg.on('pageerror', (e) => errors.push(e.message));
      await pg.goto(`${base}/?store=sammsara-demo${hash}`); await pg.waitForSelector('#view h1'); await pg.waitForTimeout(300);
      const m = await pg.evaluate(PAGE), tag = `${page}/${w}`, phone = w < 760;
      assert.equal(m.dashCells, 0, `${tag} no cell that is just "–"`); assert.equal(m.sideways, 0, `${tag} sideways`); assert.deepEqual(errors, [], `${tag} errors`);
      if (phone) assert.ok(m.words <= 40, `${tag} ${m.words} words before the first row`);
      if (page === 'Out now') {
        assert.ok(m.alertsH <= 46, `${tag} alerts one line (${m.alertsH}px)`); if (phone) assert.ok(m.h1Top <= 220, `${tag} headline at ${m.h1Top}px`);
        assert.ok((phone ? m.cards : m.trs).every((x) => x <= (phone ? 100 : 56)), `${tag} rows ${JSON.stringify((phone ? m.cards : m.trs).filter((x) => x > (phone ? 100 : 56)).slice(0, 4))}`);
        if (!phone) { assert.ok(m.cols <= 5, `${tag} ${m.cols} columns`); assert.ok(m.overflow <= 1, `${tag} table scrolls sideways`); }
      }
      if (page === 'Ads') {
        if (phone) { assert.ok(m.pauseTop <= 300, `${tag} Pause starts at ${m.pauseTop}px`); assert.ok(m.perList.every((n) => n <= 8), `${tag} rows per list ${m.perList}`); }
        assert.ok(m.arows.every((x) => x <= (phone ? 88 : 56)), `${tag} rows ${JSON.stringify(m.arows.filter((x) => x > (phone ? 88 : 56)).slice(0, 4))}`);   // picture + two lines
        assert.equal(m.best, 0, `${tag} no Best seller chip in the Best sellers view`); assert.equal(m.colour, 0, `${tag} no amber or green figures`);
      }
      if (page === 'Products') {
        assert.ok((phone ? m.cards : m.trs).every((x) => x <= (phone ? 96 : 56)), `${tag} rows ${JSON.stringify((phone ? m.cards : m.trs).filter((x) => x > (phone ? 96 : 56)).slice(0, 4))}`);
        if (!phone) assert.ok(m.cols <= 8 + (m.heads.includes('Cancel/refund %') ? 1 : 0), `${tag} ${m.cols} columns: ${m.heads.join(' | ')}`);   // + returns, only when the store's data has them
        assert.equal(m.note, false, `${tag} "Not shown at this width"`);
        if (phone) assert.ok(m.chips <= 1, `${tag} chips overflow ${m.chips}px`); assert.deepEqual(m.days, [], `${tag} days left whole numbers or 90+`);
      }
      await ctx.close();
    }
  });
}
test('UI budget: product panel', opts, async () => {
  state('rough');
  for (const [w, h] of SIZES) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h } }), pg = await ctx.newPage(), errors = []; pg.on('pageerror', (e) => errors.push(e.message));
    await pg.goto(`${base}/?store=sammsara-demo`); await pg.waitForSelector('#olist .orow'); await pg.click('#olist .orow'); await pg.waitForSelector('#drawer .pstory');
    const m = await pg.evaluate(() => { const vis = (e) => { const d = e.closest('details:not([open])'); if (d && !e.closest('summary')) return false; const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
      const card = document.querySelector('#drawer .drawer-card') || document.querySelector('#drawer');
      return { tiles: [...((card.querySelector('.kgrid') || {}).children || [])].filter((e) => e.classList.contains('kv') && vis(e)).length,   /* the main numbers only (price and More numbers are their own sections) */ half: /\d\.5 days?/.test(card.innerText), open: [...card.querySelectorAll('details.sec[open], details.more-nums[open]')].length }; });
    const tag = `panel/${w}`;
    assert.ok(m.tiles <= 4, `${tag} ${m.tiles} tiles up front`); assert.equal(m.half, false, `${tag} "x.5 days" (use ½)`); if (w < 760) assert.equal(m.open, 0, `${tag} phone: folded sections start closed`); else assert.ok(m.open >= 3, `${tag} computer: the panel's sections start open (${m.open})`);
    assert.deepEqual(errors, [], `${tag} errors`); await ctx.close();
  }
});

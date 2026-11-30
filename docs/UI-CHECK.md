# UI check: the bar every screen must clear (Stock-out Watch)

Who reads it: agency account managers and media buyers, on a phone between calls and on a laptop in front of a brand. The page exists to answer one question per screen: **which products ran out, and what did it cost?** Everything else is one tap away or gone.

Built from: Impeccable `distill` + `operate` + craft floor, Vercel Web Interface Guidelines, Anthropic design-critique (installed skills), and this owner's rules ("i dont want unnecessary complex ui to understand simple shit").

## A. Hard budgets (measured by `test/ui-budget.test.js` — a failing budget fails the build)
Measured on the brand page (month and 12 months), Best sellers and All products, in every gate state (all measured · best sellers measured + other products' rough range · nothing measured), at 390×844 and 1440×900.
1. Headline (h1): ≤ 2 lines on a phone, 1 line on a computer. No ₹ sentence in the headline: money lives in the tiles.
2. Between the headline and the tiles: at most one visible line, one tap high (the "How sure are we?" link, ≤ 46 px). Every explanation sits inside it, closed.
3. Tiles: a label, one number, at most one short line. No tile line wraps.
4. On a phone, the headline and every tile are visible without scrolling and above the bottom bar; the first product row starts within 420 px.
5. List rows: ≤ 80 px tall on a phone, ≤ 56 px on a computer. 12-month rows (name line + tappable day cells): ≤ 92 px on a phone, ≤ 56 px on a computer. One money figure per row; the sum behind it lives in the product panel.
6. Past months: one line per row (≤ 44 px). One money figure per cell, one unit down the Missed column. The colour legend is one line.
7. ≤ 40 words from the top of the page to the first product on a phone.
8. No text under 11 px anywhere on the page (navigation included). Buttons, summaries, tappable rows and cells ≥ 32 px tall on a phone.
9. No sideways scroll. No console errors.
10. The same figure reads the same everywhere (the Missed tile = its Past months cell). No row repeats the headline (no 12-months row on the 12 months view). Best sellers never mention other products outside "How sure are we?".
11. Every ₹ column uses one unit (lakh/Cr or k, never both). No empty slot beside the last tile. No links inside list rows (they live in the product panel).

## B. Judgement (the UI checker agent, every change, whole page — never one line at a time)
- **One job per screen.** Name it. Every element either serves it or moves behind a tap.
- **Say it once.** A fact on screen twice is a defect (headline repeating a tile, a label repeating a column header, a footnote repeating the why). Named exception: the product panel's summary sentence may restate its tiles (the agency reads it aloud; the tiles are for scanning).
- **Progressive disclosure.** Reasons, method, caveats → "How sure are we?" or the product panel. The page shows answers.
- **Three type sizes on a screen, two weights.** One red (missed, measured), one grey (rough / secondary). No third accent.
- **Numbers:** one unit per figure, tabular figures in columns, no decimals that don't change a decision.
- **Copy:** agency words, active, no hedging stacks ("roughly … rough, not proven, not added in" = defect). One hedge word per figure, at most.
- **Phone first:** check 390 before 1440. Anything that wraps to a third line is a defect.
- **Delete before adding.** A fix that adds a line must remove one.
- **Verdict:** FAIL if any budget in A fails, or any of these: a repeated fact, a paragraph above the list, more than one hedge on a figure, a third accent colour, a figure without its unit, a tap target under 32 px.

## C. Process for the checker agent
1. Run `NODE_PATH=… PLAYWRIGHT_PATH=… node --test test/ui-budget.test.js` — paste the numbers.
2. Look at full-page screenshots at 390 and 1440 for every state above (not just the first screen).
3. List every element on the page top to bottom with: keep / move behind a tap / delete, and why (job served).
4. Score the page 0–4 on: hierarchy, density, scannability, consistency, copy, phone. Any score under 3 = FAIL.
5. Give exact fixes (selector, new copy), never "consider".

# 0022. AOV: why it moved, as a page inside Stock-out Watch

- Status: Accepted
- Date: 2026-12-01
- Deciders: builder, product (agency)

## Context

The agency wants to know why a brand's AOV dropped (₹ per reason) and what to check. Three earlier analysers (TAOS dashboard "AOV Analysis" and "AOV Bridge", the Verdict app's AOV tab) were reviewed by a logic critic, a bullshit detector and a simplicity critic, with live data. None could ship: made-up premiums (paid traffic +12%, new buyers −20%), discount counted twice, AOV including tax and shipping (not Shopify's AOV), "new vs repeat" from today's order count, ladders made exact by a plug term, a units-based basket term that add-on lines swing by thousands, stock-outs counted as an AOV change, and one tab reading fields that are always ₹0.

## Decision

- Method (LOGIC §40): Shopify's AOV, (gross − discounts) ÷ orders; the move split exactly into product reach × spend at the average of the two months, discounts on paid products, free gifts apart, custom items apart. A noise band (2 standard errors over every order's value) says "real move" or "normal swing". New/returning and channel are side views (share vs within), offers a list. Nothing says "caused".
- Data: six read-only ShopifyQL reads per month (totals, products, orders, channel, new/returning, offers), kept 12 h per store and month (aov.json). No order download.
- Place: a page in Stock-out Watch, not a separate app. It shares the Performity key and its rate limits (30 calls/min per IP, 10 token calls/min per brand; a second service would compete for them), the store picker, Shopify access, the read-only guard and the UI checks.

## Consequences

- One more rail item ("AOV"); no change to any stock-out number.
- The engine is one file (src/aov.js) with no Stock-out Watch imports except the side file, so it can move to its own module later.
- Stock-outs are not an AOV term. A later version may show a product's empty days next to its reach line, as a possible cause only.

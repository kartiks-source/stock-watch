# 0019. A rough per-product figure while the brand group is blocked

- Status: Accepted
- Date: 2026-11-28
- Deciders: builder, product (agency)

## Context

4.9.0 withholds every missed-sales ₹ of a brand group that fails the gate. On brands where Shopify's count is the reason (G3: checkouts that never lower the stock, keep-selling items), the agency still needs to talk about a single best seller whose page closed: the closed days are facts (Shopify closes a stop-at-0 page at 0), only the count of the shelf is wrong. Showing a number anywhere risks it being screenshotted and quoted as the brand's figure.

## Decision

The product panel alone shows "Rough estimate ₹X (₹low–₹high) · only days the page was closed" for a product of a group blocked by G3 whose in-stock-days test (G1) doesn't fail with enough data, that stops selling at 0, whose own count isn't trusted and adds up: the engine's own ₹ on its empty days and the engine's own range, closure by closure. A closure of 30 days or more gets no figure and is named instead (a pause or a made-to-order hold can't be told from a stock-out). Groups blocked by G1, or blocked by G3 while their G1 test fails with enough data (the method itself is off), get none; a month with more than 2% of its shop sales lacking a variant ID is left out, and the drawer says so. The figure is never added to any total, list, export, API or message.

## Consequences

- One defensible number per product where the gate blocks the brand, always with its range and its basis in the same line.
- The 4.9.0 rule "no ₹ anywhere for a blocked group" now reads "no ₹ outside the product panel's rough line" (LOGIC §36–37).
- The engine and the ledger are unchanged; the figure moves only when the engine's own money does.

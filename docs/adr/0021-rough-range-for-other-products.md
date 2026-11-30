# 0021. A rough range for a group blocked because the guess runs high

- Status: Accepted
- Date: 2026-11-30
- Deciders: builder, product (agency)

## Context

4.9.0 hides every missed-sales ₹ of a group that fails the gate. On a brand whose best sellers pass and other products fail the in-stock-days test (G1: the guess came out higher than what really sold), the All products view showed best sellers' ₹ only. The agency needs both figures, apart. One correction factor can't be backed: on one brand's data the in-stock ratio for other products ran 0.60–0.91 by month and 0.11–1.15 by product, and just before real stock-outs real sales ran above the guess (1.07), so "the raw figure is too high" isn't proven either.

## Decision

A group blocked by G1 because its guess ran high (ratio below 0.85, with enough products and windows to have a ratio) gets a rough range on the brand page: high = the engine's own ₹, low = that ₹ × that month's own in-stock ratio (10+ products and windows) or else the 12-month one (never above 1). Only variants whose stock count is trusted (stockSeen 'ok'), only months whose own locked code is G1. A month's own ratio is locked in gate.json only once the next month has closed (its in-stock checks run 30 days into it), added once through `fill`, never replaced; until then the 12-month ratio is shown, not locked. Shown grey, with "rough", on the All products view: the Missed tile's second line, a headline sentence ("The other N: a rough ₹a–b, kept separate."), a line saying why it is a range, Past months (second grey line) and product rows (the engine's ₹, grey, "rough"). New fields only (`rough: { low, high }` on months and the headline, `roughLost` on products and their months); never in lost, counted, could or costPerDay; no all-products total anywhere; not in the heat map, Out now, CSV totals, API v1, digest, snapshots or Ads. G1 low, G1 with too few products, G2, G3, G4 and unmeasured months get no range.

## Consequences

- The agency sees both numbers, apart: best sellers in red (unchanged), other products as a grey range that says it is rough.
- The engine and the ledger are unchanged; every red figure is byte-identical (tests compare with and without the range).
- LOGIC §36's "no ₹ for a blocked group" now reads "no ₹ except the panel's rough line (§37) and the brand page's rough range (§39)".

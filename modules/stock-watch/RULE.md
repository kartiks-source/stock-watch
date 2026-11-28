# The rule (4.4)

One rule makes every number on the screen. Nothing else may add, hide or change a number. Changing anything here = a new rule number. (4.0 replaced 3.0 at once on 26 Nov 2026, on the agency's call, after the tests below; the usual quarter beside the old rule was skipped. 4.3 replaced the fixed 0.74 with each brand's own factor; 4.5 removed it.)

## Facts (what Shopify recorded)

1. **A row** is one variant (a size or colour is its own row). Every page counts rows the same way. Untracked variants are left out.
2. **Sold and price paid**: Shopify's own sales report per variant per store day (`net_items_sold`, `net_sales`): after discounts and returns, without GST. A return counts on the day it is booked.
3. **Stock at each day's end**: stock now, walked back through Shopify's log of changes to "available".
4. **On the website**: from its creation (or first publish), leaving out days it was draft or archived; a row created inside the record starts on its first day in stock. Draft now: up to the day it went off.
5. **The kind of day**
   - Full: stock above 0 at the start and the end (or 0 at both ends but pieces sold beyond an oversell: refilled and sold out inside the day).
   - Empty: 0 or less at both ends.
   - Half: one end above 0, the other not. (Its first day on the website is Full when it ends with stock: not "ran out".)
6. **A gap** is a run of Empty and Half days. A Half day that ends with stock closes it. Empty days = Empty + half of Half. A gap whose last day is the last full day and ends at 0 or less is open ("out now").
7. A variant set to keep selling at 0 is never empty.

## Best sellers

The variants making the first 80% of all Shopify net sales (drafts count too) in the (up to) 365 days before the quarter began. Real sales only; the one that crosses 80% is in. Gift lines (average price under ₹100 over the whole record) are left out of the list, the like products and the money; their days are still shown. Each month uses its own quarter's list; a quarter with under 60 days of record before it uses the next one's; a store newer than that uses its first 90 days.

## Money missed and could have sold (estimates, every product)

    missed = speed × busy × price × days empty        (4.5: no trim)
    could have sold = sold + missed

- **Speed**: net pieces ÷ Full days, over its Full days in the 90 calendar days before the gap. Needs 60+ such days, **3+ pieces** and net sales above 0. A **best seller** with fewer than 60 Full days in those 90 (sold out too often lately) but a sale in them: its **last 60 Full days within the 365** before the gap instead (4.4). Other products: no fallback (it ran about 30% high for them). Still under 60: "too little history"; under 3 pieces: "too few sales".
- **Price**: net sales ÷ pieces on those same days. So speed × price = the ₹ it makes a Full day.
- **Busy**: the shop's net sales that day, this variant's own taken out, ÷ the same on the speed's days. Not under 0. Averaged over the counted days with their weights (1, ½, 0); each part saves the days and the normal shop day so the screen shows the sum (4.5.1, same money).
- **Days empty**: an Empty day 1, less what it still sold that day (never under 0). The Half day it ran out ½ (what it sold before it ran out does not come off). The Half day it came back 0. Another variant of the same product Full that day: 0.
- **No trim (4.5)**: 4.3's brand factor (0.947 best sellers, 0.856 the rest on this brand) is gone. It moved the best-seller year by about 5%, less than one product's own error, and was hard to explain. Without it the 12 months read about ₹19.4 lakh best sellers instead of ₹18.4 lakh (Sammsara, 26 Nov 2026).
- **After 60 days empty** (from the gap's first day): shown, never added.
- **No ₹** (days still shown): under 60 Full days in the 90 before (a best seller with a sale in them: within the 365) ("too little history"), under 3 pieces sold in the days used ("too few sales"), already empty when the record began, sells at 0, gift line.
- **Range** (90%): how far the tests below were off, by product (2,000 resamples), best sellers and others apart, a random mix of replays and comebacks, with counting noise (by product) and ±5.5% for the choice of model. The low end is never above what real comebacks alone say. Under 5 entries: no range.

Why this rule (26 Nov 2026): plain to explain, and it beat 3.0 on best sellers (comebacks −13% → +7%, replays −17% → −6%, placebo +0%). Three separate critics (data, demand, tests) checked every step; what they changed: 60 days not 30 (short histories ran +79% high), the run-out day ½ with nothing taken off (it sells 2.7–3.5× a normal day before it empties), the comeback day 0, a correction off the list (4.0: a fixed 0.74; 4.3: measured per brand; removed in 4.5). 90 days not 365: per product the miss doubles over a year (14% → 31%). Busy by day, week or month: the same within 1%.

## Proof (on the page, worked out again with new data)

- **Comebacks**: days 4–30 after a real gap of 2+ empty days ended, with 7+ Full days in them, against the guess from before the gap.
- **Replays**: 40 per product with 45+ Full days: a pretend opening stock of 10–50 days' sales, real sales until it would be gone, then a gap length drawn from real gaps; the real sales of those days (half of them Full at least) are the truth.

Each with its 95% interval (by product).

## Shown or withheld (4.9.0)

The money above is always worked out and locked. A brand group (best sellers / other products) shows it only when Shopify's data can carry it, checked on the measured months (closed months whose product sales are within ±2% of the shop's): Shopify can see stock-outs for 80%+ of the group's sales; at least 3 measured closed months; on normal days real ÷ ours within 0.85–1.15 (10+ products, 10+ non-overlapping 30-day windows); every real stock-out check with 10+ products and 30+ checks within 1.00–1.30, and at least one. Under 90 days of record: "Checking". Otherwise the screens say "Can't measure missed sales yet" with the first failing reason, and every page, export and message leaves the ₹ out. Each closed month's final decision (shown, or blocked by G1–G3, or not measured) is locked with the month (gate.json); a month short only of months or days is judged again later; a month that fails blanks only itself; the open month uses the last closed measured month's. Nothing here changes a number in the ledger (LOGIC §36).

## Lock

A month is locked 3 days after it ends: empty days, speed, like-for-like, price, ₹ and range are saved and never worked out again under this rule. The best-seller list is locked on its quarter's first report. The current month says "so far" and can still move.

## Limits (said on the screen)

- A missed sale can't be seen. The test proves how well the guess works on products that were in stock, not the missed sales themselves.
- Someone may have bought another product instead, or bought it later. That isn't taken off; daily sales can't tell.
- It is net sales (after discounts and returns, no GST, no shipping), not profit.
- Our record begins on the first day Shopify's two reports both hold; gaps in the first weeks carry no ₹.
- Money on products that are not back yet can't be checked against a comeback; the page says how much that is.
- The range is not yet checked blind for this rule.

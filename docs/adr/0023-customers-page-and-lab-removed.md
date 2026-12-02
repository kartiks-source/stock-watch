# 0023. Customers: who comes back, as a page; the Lab removed

- Status: Accepted
- Date: 2026-12-02
- Deciders: builder, product (agency), logic critic, bullshit detector, jobs-design-critic

## Context

An agency sets ad budgets per brand. The question it can't answer from Shopify's own reports is "is a new buyer worth more than the first order, so how much may an ad pay to win one?" The TAOS salvage audit found cohort and LTV code there, but it mixed guests into buyers, counted the running month, and called first products "loyal" from noise. The Lab prototypes of 4.18 (all-brands board, today pace, discounts, unshipped) were judged too low in value by the owner and removed.

## Decision

- Method (LOGIC §42): new buyers = customers whose first order ever (Shopify's New flag) falls in the last 15 months; a come-back curve with Kaplan–Meier, so recent buyers don't pull it down; 90-day figures only over buyers followed 90+ days; under 30 such buyers: "Too early". The first order's money is measured from its own New-flagged rows (Shopify keeps the flag on its later returns and cancels), so first order + repeat orders = 90-day sales exactly. An order within 7 days of a wholly cancelled or returned first order is that order placed again, not a come-back. First products are compared with Fisher's exact test (most expect under 5 come-backs) and Benjamini–Hochberg at 5%; nothing is called out unless it survives.
- Data: one read-only ShopifyQL read per month (15), grouped by customer id, day, product and the new/returning flag; split when it hits the row limit. Customer ids are only added up; no name, email, phone or address is read. Worked out once a store day, kept in customers.json.
- Place: a rail item after AOV. The Lab rail item, its code and its tests are deleted (in git at v4.18.0).
- Wording: sales, not profit ("after discounts and returns, before GST, product and shipping costs").

## Consequences

- One more rail item; no change to any stock-out number.
- A shopper with two emails or phones counts as two buyers; subscription renewals count as come-backs (said in "How it's counted").
- With 5% come-back rates, 30 buyers can only show large product differences; on all three live brands no first product differs, and the page says so in one line with the list behind one tap.

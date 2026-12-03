# 0024. Leaks: where a brand loses ₹ it could have kept, as the first page

- Status: Accepted
- Date: 2026-12-03
- Deciders: builder, product (agency), logic critic, bullshit detector, jobs-design-critic

## Context

The owner's goal for the tool: find what's leaking and fix it fast, for growth. Seven candidate leaks were tested on live data for three brands (3 Dec 2026). Most popular numbers did not hold up: "abandoned checkouts × AOV" counts sessions, and half of shoppers leaving checkout is normal; Shopify "returns" on these stores are almost all cancellations, booked on the cancel date, and by-product rates rest on a handful of orders; discount share is not a revenue leak (sales per visit stayed flat) and margin isn't in Shopify; traffic-source gaps can't be priced without ad spend. Three held up: days the checkout stopped working, cancelled orders not placed again (COD far above prepaid on one brand), and best-seller stock-outs (already measured).

## Decision

- A Leaks page, first on the rail: ₹ lost last month and this month so far, one row per leak ranked by ₹, each ending in its fix; a red alarm when yesterday's checkout failed; leaks Shopify can't see for that brand in one grey line each (a third-party checkout; a stock count not yet reliable).
- Method in LOGIC §43. Read-only: one ShopifyQL sessions read by day (120 days), one sales total (60 days), the orders API for the last 60 days (created time, cancelled time, payment gateway names, customer id, total). Customer ids only match re-placed orders in memory; nothing about a customer is kept. Worked out once a store day (leaks.json).

## Consequences

- The first thing an agency person sees is money and what to do about it.
- Checkout failure is invisible for brands on Shiprocket, Fastrr or GoKwik checkout; the page says where to look instead.
- Cancelled ₹ are order totals (with GST and shipping) while stock-outs are net sales; the total is labelled as money lost, not as net sales.

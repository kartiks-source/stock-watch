# 0020. Stock alerts: one webhook per app, agency roles, routed by store id

- Status: Accepted
- Date: 2026-11-28
- Deciders: builder, product (agency)

## Context

The agency wants to hear when a watched product's page sells out, comes back, or waits on stock, in the brand's WhatsApp group, without the tool knowing anything about WhatsApp. ALERT_WEBHOOK_URL already carries sync-failure messages (`{ text }`); the digest uses one URL per role. Many stores share one process.

## Decision

A new env, STOCK_ALERT_WEBHOOK_URL, gets one batched POST per store per send: `{ app, kind: 'stock', at, storeId, store, alerts: [{ type, role, product, productId, text }], text }`. A receiver (n8n, Zapier) routes by `storeId` (the name can be edited) and by role. Roles are the agency's only: media buyer (sold out, back) and account manager (long sold-out, orders waiting, running low, the first-run summary); anything for the brand goes through the account manager. Off when the env isn't set; the alerts still show on Out now. Each store's state lives in its own alerts.json; an alert is marked as sending before the POST (a crash can drop one, never repeat it), given 3 tries in all (at once, an hour later, 4 hours after that, each held overnight and rechecked), and logged by host only.

## Consequences

- One flow to set up for every brand; routing changes need no deploy.
- A receiver outage of a few hours loses nothing; after the third try the alert is marked failed and shown in the list.
- A sync-failure alert and a stock alert go to different URLs; they can be pointed at the same receiver.

'use strict';
/*
 * 4.9.0 (LOGIC.md §36): the daily record of whether a product's page let people buy it. Each successful stock pull reads, in the same
 * query (no extra read), Shopify's availableForSale with the product's status and published state. A page-closed day = not for sale,
 * not active, or not published. Recorded only for variants that stop selling at 0 (inventoryPolicy DENY, tracked): for keep-selling
 * ones Shopify always says "for sale", which would read as "never out".
 *   availability.json { v: 1, by: { variantId: [[day, 0 | 1], ...] } }   run-length, dated to the store day of the pull that saw it
 * A failed pull writes nothing; a variant missing from the pull, or without availableForSale in it, keeps its history.
 * Shown as one drawer line beside the day calendar: "Page showed sold out on N of M days recorded (since <first day>)".
 */
const P = require('./policy');   // the same run-length record (record / at), another file
const FILE_NAME = 'availability.json';
let side = null;
const file = () => side || (side = require('./sidefile').sideFile(FILE_NAME));

/** From one variant of the stock query: true = page closed, false = open, undefined = not known or not recorded (keep selling, untracked). */
function closedOf(v) {
  if (!v || typeof v.availableForSale !== 'boolean' || v.inventoryPolicy !== 'DENY' || (v.inventoryItem && v.inventoryItem.tracked === false)) return undefined;
  const pr = v.product || {};
  return !v.availableForSale || (pr.status || 'ACTIVE') !== 'ACTIVE' || !pr.publishedAt;
}
/** After a successful stock pull. seen = { variantId: true | false }. → the variant IDs that changed */
function save(seen, day) {
  const d = file().read() || {}, r = P.record(d.by || {}, seen, day);
  if (r.changed.length) file().write({ v: 1, by: r.by });
  return r.changed;
}
const history = () => { const d = file().read() || {}; return d.by || {}; };
/** Page-closed days of one variant from its first record to `through` (both in). → { days, since } or null with no record. */
function closedDays(list, through) {
  if (!list || !list.length || !through || through < list[0][0]) return null;
  let n = 0; const DAY = 864e5;
  for (let t = Date.parse(`${list[0][0]}T00:00:00Z`), end = Date.parse(`${through}T00:00:00Z`); t <= end; t += DAY) if (P.at(list, new Date(t).toISOString().slice(0, 10))) n++;
  return { days: n, of: Math.round((Date.parse(`${through}T00:00:00Z`) - Date.parse(`${list[0][0]}T00:00:00Z`)) / DAY) + 1, since: list[0][0] };
}
const clear = () => { try { file().write({}); } catch { /* nothing to clear */ } };

module.exports = { FILE_NAME, closedOf, save, history, closedDays, clear, all: () => file().read(), reset: () => file().reset() };

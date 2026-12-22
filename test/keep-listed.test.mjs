/* A board we stopped reading stays listed (2026-12-21, #61): a source with
 * enabled false and keepListed true is in the feed's listed locations as
 * "not-read", from its own manifest, with no lastPricedAt and no price; a plain
 * switched-off source is not; a keepListed source the poll still priced is
 * listed once, by its rows. The validator takes keepListed only beside
 * enabled false.
 *   node --test test/keep-listed.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { listedLocations } from "../scripts/merge_bids.mjs";
import { validateSource } from "../lib/sources.mjs";

const man = (id, extra) => ({ id, operator: "ADM", location: "Abilene", state: "KS", zip: "67410",
  lat: 38.9171, lon: -97.2118, enabled: false, ...extra });

test("keepListed keeps a switched-off board listed, with no price and no last-priced time", () => {
  const files = new Map([["adm-abileneks", man("adm-abileneks", { keepListed: true })],
                         ["old-off", man("old-off", { operator: "Gone Co" })]]);
  const out = listedLocations({ index: { sources: [] }, kept: [], files, places: {} });
  assert.deepEqual(out.map((e) => e.source), ["adm-abileneks"]);
  const e = out[0];
  assert.equal(e.noBid, "not-read");
  assert.equal(e.lastPricedAt, null);
  assert.equal(e.state, "KS");
  assert.equal(e.lat, 38.9171);
  assert.ok(!("cash" in e) && !("basis" in e));
});

test("validator: keepListed only true and only on a switched-off source", () => {
  const ok = validateSource({ ...man("a"), keepListed: true, url: "https://example.com/", platform: "corporate" }, new Set());
  assert.ok(!ok.some((m) => /keepListed/.test(m)), ok.join("\n"));
  const on = validateSource({ ...man("b"), enabled: true, keepListed: true }, new Set());
  assert.ok(on.some((m) => /keepListed/.test(m)));
});

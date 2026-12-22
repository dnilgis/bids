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

/* The real case (2026-12-21): every source the owner stopped reading on that
   host is kept listed, with no link to the stopped board, no leftover board
   file holding its old prices, and its street address marked for a re-check
   from the company's own site. ADM Abilene KS is the one we looked at. */
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const stopped = readdirSync(join(ROOT, "sources")).filter((f) => f.endsWith(".json"))
  .map((f) => JSON.parse(readFileSync(join(ROOT, "sources", f), "utf8")))
  .filter((s) => /^Owner stopped all reads of gradable\.com/.test(s._pending ?? ""));

test("every stopped source stays listed, with no stopped-board link and no old board file", () => {
  assert.equal(stopped.length, 157);
  const by = (op) => stopped.filter((s) => s.operator === op).length;
  assert.deepEqual([by("ADM"), by("POET Grain"), by("Bacres Grain")], [121, 35, 1]);
  for (const s of stopped) {
    assert.equal(s.enabled, false, s.id);
    assert.equal(s.keepListed, true, s.id);
    assert.ok(!/gradable\.com/i.test(s.website ?? ""), `${s.id}: website links the stopped board`);
    assert.ok(!existsSync(join(ROOT, "data", `${s.id}.json`)), `${s.id}: its old board file is still in data/`);
    assert.equal(s.addressCheck, "address to re-check from the company's own site", s.id);
    assert.ok(!/letter/i.test(s._pending), `${s.id}: _pending`);
    assert.equal(s.phone ?? null, null, s.id);
    assert.equal(s.email ?? null, null, s.id);
  }
});

test("ADM Abilene KS: listed from its own manifest, no price, no last-priced time", () => {
  const s = stopped.find((x) => x.id === "adm-abileneks");
  assert.ok(s, "adm-abileneks is one of the stopped sources");
  const out = listedLocations({ index: { sources: [] }, kept: [], files: new Map([[s.id, s]]), places: {} });
  assert.equal(out.length, 1);
  const [e] = out;
  assert.deepEqual([e.source, e.operator, e.city, e.state, e.zip, e.noBid, e.lastPricedAt],
                   ["adm-abileneks", "ADM", "Abilene", "KS", "67410", "not-read", null]);
  assert.ok(Number.isFinite(e.lat) && Number.isFinite(e.lon));
  assert.ok(!("cash" in e) && !("basis" in e) && !("bids" in e));
});

test("a stopped source the index still carries a read for is listed once and never priced", () => {
  const s = stopped.find((x) => x.id === "adm-abileneks");
  const index = { sources: [{ id: s.id, status: "ok", rows: 2, pricedAt: "2026-12-20T15:00:00Z", inMerge: true }] };
  const out = listedLocations({ index, kept: [], files: new Map([[s.id, s]]), places: {} });
  assert.equal(out.filter((e) => e.source === s.id).length, 1);
  assert.equal(out[0].lastPricedAt, null);
});

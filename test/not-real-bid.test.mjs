/* NOT A REAL BID: HELD, NEVER DROPPED (2026-12-13 anomaly scan).
 *
 * Three real cases, transcribed from the committed board files:
 *
 *   wfware-wfwarecompanyinc  Dec 11: 7 rows, every basis 0, cash = futures (4.44 on ZCH27 444).
 *                            It was published as a bid and pinned on the map.
 *   valleyunited-buxton      Dec 8: 3 corn rows, basis 0, cash = futures (4.57 on ZCH27 456.5),
 *                            84c over its neighbours. Its board dropped the location after that
 *                            read; Reynolds-Buxton now speaks for the yard (shared registryId).
 *   nutritionservice-riceville  soybeans +1.40 over futures every row since Sep 30, labelled plain
 *                            "SOYBEANS"; held by hand (holdCrops) so it never ranks as the best
 *                            plain soybean bid.
 *
 * What is pinned: the rows stay (the elevator stays listed), they are flagged held with a reason,
 * nothing that selects a current bid takes them, and the hold lifts by itself when a row differs.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { row, nearestOpen, holdNotRealBids, FUTURES_ONLY_WHY } from "../scripts/merge_bids.mjs";
import { yardLosers } from "../lib/same-yard.mjs";
import { assertListedNoMobileBids, manifestAsRead } from "./listed-agricharts.mjs";

const ROOT = join(fileURLToPath(import.meta.url), "..", "..");
const ASOF = "2026-12-11T19:30:28.548Z";
const mk = (source, o) => row({
  place: `${source}|`, operator: source, branch: null, city: "x", state: "KY", zip: null,
  lat: 36.72402, lon: -87.25953, precision: "street", via: "scrape", source, asOf: ASOF,
  currency: "USD", currencyVia: "province", sourceStatus: "ok", stale: false, pricedAt: ASOF, checkedAt: ASOF, ...o,
});

/* WF Ware, Dec 11, every row as the board file has it. */
const WFWARE = [
  ["Yellow Corn", "01/01/2027", 4.44, "ZCH27", 444], ["Yellow Corn", "09/01/2027", 4.77, "ZCZ27", 476.75],
  ["White Corn", "01/01/2027", 4.44, "ZCH27", 444], ["Soybeans", "12/01/2026", 12.64, "ZSF27", 1264.25],
  ["Soybeans", "02/01/2027", 12.61, "ZSH27", 1261.25], ["Wheat", "02/01/2027", 5.6, "ZWH27", 560.25],
  ["Wheat", "06/01/2027", 5.77, "ZWN27", 577.25],
].map(([commodity, delivery, cash, futuresMonth, futuresCents]) =>
  mk("wfware-wfwarecompanyinc", { commodity, delivery, cash, basis: 0, futuresMonth, futuresCents }));

const files = (o = {}) => new Map(Object.entries(o));

test("a board whose every row is the futures price is held, kept and named", () => {
  const rows = holdNotRealBids(WFWARE.map((r) => ({ ...r })), files());
  assert.equal(rows.length, 7, "no row is dropped: the elevator stays listed");
  for (const r of rows) {
    assert.equal(r.sourceStatus, "held");
    assert.equal(r.heldWhy, FUTURES_ONLY_WHY);
    assert.ok(Math.abs(r.cash * 100 - r.futuresCents) < 1, "the real rows are cash = futures, to the board's cent");
  }
  assert.deepEqual(nearestOpen(rows, ASOF), {}, "no current bid is taken from a held board");
});

test("Buxton's Dec 8 board (stale, refused) keeps its status and gains the reason", () => {
  const bux = [["01/01/2027", 4.57, "ZCH27", 456.5], ["04/01/2027", 4.66, "ZCK27", 466.25], ["07/01/2027", 4.74, "ZCN27", 473.75]]
    .map(([delivery, cash, futuresMonth, futuresCents]) => mk("valleyunited-buxton",
      { commodity: "Corn", delivery, cash, basis: 0, futuresMonth, futuresCents, sourceStatus: "refused", stale: true }));
  const rows = holdNotRealBids(bux, files());
  assert.ok(rows.every((r) => r.sourceStatus === "refused" && r.heldWhy === FUTURES_ONLY_WHY));
});

test("the hold lifts by itself on the first read where one row differs", () => {
  const moved = WFWARE.map((r, i) => ({ ...r, ...(i === 3 ? { basis: -0.2, cash: 12.44 } : {}) }));
  const rows = holdNotRealBids(moved, files());
  assert.ok(rows.every((r) => r.sourceStatus === "ok" && r.heldWhy === undefined));
  assert.ok(nearestOpen(rows, ASOF).soybeans, "its bids are current again");
});

test("a board with one row at even is not held (Atkinson Grain Hennepin IL, Dec 11)", () => {
  const rows = holdNotRealBids([mk("atkinsongrain-hennepin",
    { commodity: "Soybeans", delivery: "12/01/2026", cash: 12.65, basis: 0, futuresMonth: "ZSF27", futuresCents: 1264.25 })], files());
  assert.equal(rows[0].sourceStatus, "ok");
  assert.equal(rows[0].heldWhy, undefined);
});

test("one zero row on a board that bids is not a hold (a real even basis)", () => {
  const rows = holdNotRealBids([mk("b", { commodity: "Corn", delivery: "12/01/2026", cash: 4.44, basis: 0 }),
                                mk("b", { commodity: "Soybeans", delivery: "12/01/2026", cash: 12.44, basis: -0.2 })], files());
  assert.ok(rows.every((r) => r.sourceStatus === "ok"));
});

test("Riceville's soybeans are held by hand from the real manifest; nothing else on it is", () => {
  /* Riceville is listed, not read, since 2026-12-23 (no mobile bids): the hold
     is tested on its manifest as it was read until then. */
  assertListedNoMobileBids("nutritionservice-riceville");
  const man = manifestAsRead("nutritionservice-riceville");
  assert.ok(typeof man.holdCrops?.soybeans === "string" && man.holdCrops.soybeans.includes("+$1.40"));
  const rows = holdNotRealBids([
    mk("nutritionservice-riceville", { commodity: "SOYBEANS", delivery: "12/01/2026", cash: 14.04, basis: 1.4, futuresMonth: "ZSF27", futuresCents: 1264.25 }),
    mk("nutritionservice-riceville", { commodity: "CORN", delivery: "12/01/2026", cash: 3.74, basis: -0.7, futuresMonth: "ZCH27", futuresCents: 444 }),
  ], files({ "nutritionservice-riceville": man }));
  assert.equal(rows[0].sourceStatus, "held");
  assert.match(rows[0].heldWhy, /^held by hand: /);
  assert.equal(rows[1].sourceStatus, "ok");
  const now = nearestOpen(rows, ASOF);
  assert.equal(now.soybeans, undefined, "+1.40 is never the current plain soybean bid");
  assert.equal(now.corn.cash, 3.74);
});

test("Reynolds-Buxton speaks for the Buxton yard, by the real manifests; Buxton is kept", () => {
  const read = (id) => JSON.parse(readFileSync(join(ROOT, "sources", `${id}.json`), "utf8"));
  /* Buxton is listed, not read, since 2026-12-23 (no mobile bids): the yard
     rule is tested on the manifests as they were read until then. */
  const asRead = (id) => (read(id).keepListed ? manifestAsRead(id) : read(id));
  const bux = asRead("valleyunited-buxton"), rey = asRead("valleyunited-reynoldsbuxton");
  const entry = (s, pricedAt) => ({ id: s.id, registryId: s.registryId ?? null, sameYardAs: s.sameYardAs ?? null, pricedAt });
  const losers = yardLosers([entry(bux, "2026-12-08T15:10:31.674Z"), entry(rey, "2026-12-11T19:40:29.746Z")]);
  assert.equal(losers.get("valleyunited-buxton"), "valleyunited-reynoldsbuxton");
  assert.equal(losers.size, 1);
  assert.ok(read("valleyunited-buxton").keepListed, "the Buxton source is not deleted: it stays listed");
  assert.equal(bux.registryId, "reg:ND|valleyunitedcoop|buxton", "it keeps its own licence claim");
  assert.equal(rey.registryId, undefined, "no licence row is claimed twice");
  /* Should Buxton ever post newer, it speaks again. */
  assert.equal(yardLosers([entry(bux, "2026-12-14T15:00:00Z"), entry(rey, "2026-12-11T19:40:29.746Z")])
    .get("valleyunited-reynoldsbuxton"), "valleyunited-buxton");
});

test("a declared yard naming a board that is not being read does nothing", () => {
  assert.equal(yardLosers([{ id: "a", sameYardAs: "gone", pricedAt: "2026-12-01T00:00:00Z" },
                           { id: "b", pricedAt: "2026-12-02T00:00:00Z" }]).size, 0);
  assert.equal(yardLosers([{ id: "a", sameYardAs: "a", pricedAt: "2026-12-01T00:00:00Z" }]).size, 0);
});

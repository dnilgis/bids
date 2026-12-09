/* EVERY LOCATION WE KNOW REACHES THE FEED, PRICED OR NOT.
 *
 * 2026-12-09. Sig's rule (STANDING-DECISIONS Nov 10): never drop an elevator
 * because we cannot get a price; keep it listed and its town page indexed.
 * A board that posts no current bid (index.json emptyBoard, fsgrain-sycamore
 * on Dec 8), a board withdrawn past its window, a board with no good file, and
 * a manifest the poller has not reached all used to leave merged-all.json
 * entirely, so agsist could not name them. merge_bids.mjs now lists each one
 * under `listed`, once, with where it is and why it has no row, and no price.
 *
 * End to end against a scratch tree, the way test/freshness.test.mjs runs the
 * merge. */
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const NOW = Date.parse("2026-12-09T02:20:00.000Z");
const at = (h) => new Date(NOW - h * 3.6e6).toISOString();

function run(setup) {
  const dir = mkdtempSync(join(tmpdir(), "listed-"));
  try {
    for (const d of ["data", "geocodes", "sources"]) mkdirSync(join(dir, d), { recursive: true });
    setup(dir);
    writeFileSync(join(dir, "geocodes", "places.json"), JSON.stringify({ places: {}, known: {} }));
    execFileSync(process.execPath, [join(ROOT, "scripts", "merge_bids.mjs"),
      "--no-barchart", "--root", dir, "--now", new Date(NOW).toISOString()], { stdio: "pipe", encoding: "utf8" });
    return JSON.parse(readFileSync(join(dir, "data", "merged-all.json"), "utf8"));
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

const board = (h, bids = 1) => ({
  schema: "board/1", count: bids, pricedAt: at(h), checkedAt: at(h),
  bids: Array.from({ length: bids }, () => ({ commodity: "Corn", delivery: "JAN 2027", cash: 4.25, basisDollars: -0.35,
    futuresMonth: "ZCH27", futuresPriceCents: 460 })),
});
const src = (id, status, h, extra = {}) => ({
  id, operator: `Op ${id}`, location: `Town ${id}`, usState: "IL", status, health: status,
  inMerge: true, platform: "agricharts-cashgrid", lat: 41.99, lon: -88.69,
  pricedAt: h == null ? null : at(h), checkedAt: h == null ? null : at(h), rows: h == null ? 0 : 1, ...extra,
});
const manifest = (id, extra = {}) => ({ id, operator: `Op ${id}`, location: `Town ${id}`, state: "IL", platform: "agricharts-cashgrid",
  url: "https://example.invalid/", enabled: true, inMerge: true, lat: null, lon: null, ...extra });

test("a board with no current bid, a withdrawn board and an unpolled manifest are listed, with no price", () => {
  const all = run((dir) => {
    writeFileSync(join(dir, "data", "live.json"), JSON.stringify(board(0.2)));
    writeFileSync(join(dir, "data", "gone.json"), JSON.stringify(board(40)));
    writeFileSync(join(dir, "data", "index.json"), JSON.stringify({ generated: at(0), counts: {}, sources: [
      src("live", "ok", 0.2),
      /* fsgrain-sycamore's shape on Dec 8: read, in the feed, no current bid */
      src("sycamore", "refused", null, { emptyBoard: true,
        error: "location 27472 is in the feed and posts no current bid (every row it had has ended, or it has none)" }),
      src("gone", "broken", 40),
      src("nofile", "skipped", null),
      src("off", "ok", 0.2, { inMerge: false }),
    ] }));
    for (const id of ["live", "sycamore", "gone", "nofile"]) writeFileSync(join(dir, "sources", `${id}.json`), JSON.stringify(manifest(id)));
    writeFileSync(join(dir, "sources", "off.json"), JSON.stringify(manifest("off", { inMerge: false })));
    writeFileSync(join(dir, "sources", "newplant.json"), JSON.stringify(manifest("newplant",
      { needsTown: true, placedBy: "board-label", town: null, deliveryPoint: "Some Buyer" })));
    writeFileSync(join(dir, "sources", "retired.json"), JSON.stringify(manifest("retired", { enabled: false })));
  });
  assert.ok(all.bids.some((b) => b.source === "live"), "the live board still prices");
  const by = Object.fromEntries((all.listed ?? []).map((l) => [l.source, l]));
  assert.deepEqual(Object.keys(by).sort(), ["gone", "newplant", "nofile", "sycamore"]);
  assert.equal(by.sycamore.noBid, "no-current-bid");
  assert.equal(by.gone.noBid, "not-read");
  assert.equal(by.gone.lastPricedAt, at(40));
  assert.equal(by.nofile.noBid, "not-read");
  assert.equal(by.newplant.noBid, "not-read-yet");
  assert.deepEqual([by.newplant.needsTown, by.newplant.placedBy, by.newplant.deliveryPoint], [true, "board-label", "Some Buyer"]);
  for (const l of all.listed) {
    assert.equal(l.state, "IL", l.source);
    assert.equal(l.place, `Op ${l.source}||Town ${l.source}|IL`, l.source);
    for (const k of ["cash", "basis", "basisCents", "futuresCents", "best", "now"]) assert.ok(!(k in l), `${l.source} carries ${k}`);
  }
  assert.equal(all.counts.listed, 4);
  assert.deepEqual(all.counts.listedBy, { "no-current-bid": 1, "not-read": 2, "not-read-yet": 1 });
});

test("a yard another board already prices is not listed twice", () => {
  const all = run((dir) => {
    writeFileSync(join(dir, "data", "portal.json"), JSON.stringify(board(0.2)));
    writeFileSync(join(dir, "data", "index.json"), JSON.stringify({ generated: at(0), counts: {}, sources: [
      src("portal", "ok", 0.2), src("email", "broken", null),
    ] }));
    writeFileSync(join(dir, "sources", "portal.json"), JSON.stringify(manifest("portal", { registryId: "reg:IL|op|town" })));
    writeFileSync(join(dir, "sources", "email.json"), JSON.stringify(manifest("email", { registryId: "reg:IL|op|town" })));
  });
  assert.deepEqual((all.listed ?? []).map((l) => l.source), []);
});

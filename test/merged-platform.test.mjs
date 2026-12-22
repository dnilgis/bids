/*
 * THE MERGED SHARD SAYS WHICH READER FAMILY ITS BOARD IS.
 *
 * agsist's cash bids page reads data/merged/<place>.json and has to tell a
 * board that posts on its own clock (emmert-cash-bids, bunge-email) from one
 * read on the twice-a-day schedule. Before this, no shard row or header carried
 * `platform`; only data/index.json did, which that page does not fetch.
 *
 * Built end to end: a board file from the saved Badger Grain feed
 * (test/fixtures/emmert-badgergrain-2026-09-20.json) through lib/board.mjs, then
 * scripts/merge_bids.mjs --root on a temp tree. The manifest copied in keeps
 * only what the merge reads: no phone, address or email.
 *
 *     node --test test/merged-platform.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { extract } from "../lib/adapters/emmert.mjs";
import { toConfig } from "../lib/sources.mjs";
import { buildFile } from "../lib/board.mjs";
import { shardOf } from "../scripts/merge_bids.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const BADGER = readFileSync(join(ROOT, "test/fixtures/emmert-badgergrain-2026-09-20.json"), "utf8");
const CAPTURED = new Date("2026-09-20T23:45:00Z");
const ID = "badgergrain-wheeler";

/* The manifest fields the merge and the board builder read, and nothing personal. */
const PERSONAL = ["phone", "email", "address", "note", "publicNote", "website"];
const manifest = () => {
  const m = JSON.parse(readFileSync(join(ROOT, "sources", `${ID}.json`), "utf8"));
  for (const k of PERSONAL) delete m[k];
  return m;
};

function mergeOne(m, { indexPlatform = true } = {}) {
  const s = manifest();
  const { file } = buildFile(BADGER, {
    now: CAPTURED, sourceUrl: s.url, source: toConfig(s),
    extract: (b, u) => extract(b, u, { now: CAPTURED }),
  });
  assert.equal(file.status, "ok");
  const at = file.checkedAt ?? CAPTURED.toISOString();
  const dir = mkdtempSync(join(tmpdir(), "merged-platform-"));
  try {
    for (const d of ["data", "geocodes", "sources"]) mkdirSync(join(dir, d), { recursive: true });
    writeFileSync(join(dir, "sources", `${ID}.json`), JSON.stringify(m));
    writeFileSync(join(dir, "data", `${ID}.json`), JSON.stringify(file));
    writeFileSync(join(dir, "data", "index.json"), JSON.stringify({ generated: at, counts: {}, sources: [{
      id: ID, operator: s.operator, location: s.location, usState: s.state, zip: s.zip,
      status: "ok", health: "live", inMerge: true, ...(indexPlatform ? { platform: s.platform } : {}),
      lat: s.lat, lon: s.lon, url: s.url, pricedAt: file.pricedAt, checkedAt: at,
      observedAt: at, rows: file.count,
    }] }));
    writeFileSync(join(dir, "geocodes", "places.json"), JSON.stringify({ places: {}, known: {} }));
    execFileSync(process.execPath, [join(ROOT, "scripts", "merge_bids.mjs"),
      "--no-barchart", "--root", dir, "--now", new Date(Date.parse(at) + 6e4).toISOString()],
      { stdio: "pipe", encoding: "utf8" });
    const shards = readdirSync(join(dir, "data", "merged"))
      .map((f) => JSON.parse(readFileSync(join(dir, "data", "merged", f), "utf8")));
    const all = JSON.parse(readFileSync(join(dir, "data", "merged-all.json"), "utf8"));
    return { shards, all, count: file.count };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

test("an emmert-cash-bids board's shard carries its platform on the header and on every row", () => {
  const { shards, all, count } = mergeOne(manifest());
  assert.equal(shards.length, 1, "one place, one shard");
  const [sh] = shards;
  assert.equal(sh.platform, "emmert-cash-bids");
  assert.equal(sh.bids.length, count, "every row of the board reached the shard");
  for (const b of sh.bids) {
    assert.equal(b.source, ID);
    assert.equal(b.platform, "emmert-cash-bids");
  }
  /* merged-all.json uses the shard's field names, so the server-side reader gets it too. */
  assert.ok(all.bids.length && all.bids.every((b) => b.platform === "emmert-cash-bids"));
});

test("and nothing personal rides along: the copied manifest had none, the shard has none", () => {
  const { shards } = mergeOne(manifest());
  const text = JSON.stringify(shards);
  assert.doesNotMatch(text, /@/, "an email address reached the shard");
  assert.equal(shards[0].phone, null);
});

test("the manifest's platform wins over the index row's, the same order feedVerdict reads", () => {
  /* A manifest saying something else proves which copy the row takes. */
  const { shards } = mergeOne({ ...manifest(), platform: "bunge-email" });
  assert.equal(shards[0].platform, "bunge-email");
  assert.ok(shards[0].bids.every((b) => b.platform === "bunge-email"));
});

test("a board with no platform anywhere gets none invented: no row key, header null", () => {
  const m = manifest(); delete m.platform;
  const { shards } = mergeOne(m, { indexPlatform: false });
  assert.equal(shards[0].platform, null, "the header says null outright");
  for (const b of shards[0].bids) assert.ok(!("platform" in b), "a row carried a platform nobody stated");
  assert.equal(shardOf("p", [{ operator: "X", city: "Ames", state: "IA" }]).platform, null);
});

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

const man = (id, extra) => ({ id, operator: "ADM", location: "Abilene", state: "KS", zip: null,
  lat: 38.9371, lon: -97.2063, latPrecision: "town", enabled: false, ...extra });

test("keepListed keeps a switched-off board listed, with no price and no last-priced time", () => {
  const files = new Map([["adm-abileneks", man("adm-abileneks", { keepListed: true })],
                         ["old-off", man("old-off", { operator: "Gone Co" })]]);
  const out = listedLocations({ index: { sources: [] }, kept: [], files, places: {} });
  assert.deepEqual(out.map((e) => e.source), ["adm-abileneks"]);
  const e = out[0];
  assert.equal(e.noBid, "not-read");
  assert.equal(e.lastPricedAt, null);
  assert.equal(e.state, "KS");
  assert.equal(e.lat, 38.9371);
  assert.equal(e.precision, "town");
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
import { spawnSync } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const stopped = readdirSync(join(ROOT, "sources")).filter((f) => f.endsWith(".json"))
  .map((f) => JSON.parse(readFileSync(join(ROOT, "sources", f), "utf8")))
  .filter((s) => /^Owner stopped all reads of this board on 2026-12-21/.test(s._pending ?? ""));

test("every stopped source stays listed, with no stopped-board link and no old board file", () => {
  assert.equal(stopped.length, 157);
  const by = (op) => stopped.filter((s) => s.operator === op).length;
  assert.deepEqual([by("ADM"), by("POET Grain"), by("Bacres Grain")], [121, 35, 1]);
  for (const s of stopped) {
    assert.equal(s.enabled, false, s.id);
    assert.equal(s.keepListed, true, s.id);
    assert.equal(s.platform, "not-read", `${s.id}: a listing-only record names no reader`);
    assert.ok(!/gradable\.com/i.test(JSON.stringify(s)), `${s.id}: names the stopped board's host`);
    assert.ok(!/gradable\.com/i.test(s.website ?? ""), `${s.id}: website links the stopped board`);
    assert.ok(!existsSync(join(ROOT, "data", `${s.id}.json`)), `${s.id}: its old board file is still in data/`);
    assert.equal(s.addressCheck, "address to re-check from the company's own site", s.id);
    assert.ok(!/letter/i.test(s._pending), `${s.id}: _pending`);
    assert.equal(s.phone ?? null, null, s.id);
    assert.equal(s.email ?? null, null, s.id);
    /* 2026-12-22: nothing that came only from the stopped board's location
       list: no street address, no ZIP, and a pin from the licence list or the
       town centre, never the list's own coordinate. */
    assert.equal(s.address, null, `${s.id}: street address from the stopped board's list`);
    assert.equal(s.zip, null, `${s.id}: ZIP from the stopped board's list`);
    assert.match(s.pinFrom ?? "", /^(Pinned at|No pin:)/, s.id);
    if (s.lat == null) assert.equal(s.country, "CA", `${s.id}: only the Canadian sites have no town table here`);
    else assert.ok(["town", "street"].includes(s.latPrecision), s.id);
  }
});

test("ADM Abilene KS is pinned from the state licence list, not the stopped board's point", () => {
  const s = stopped.find((x) => x.id === "adm-abileneks");
  /* The Kansas licence roll's ADM Milling row in Abilene is at its ZIP centre;
     nothing of the stopped board's own address or point is kept. */
  assert.deepEqual([s.lat, s.lon, s.latPrecision, s.address, s.zip], [38.9371, -97.2063, "town", null, null]);
  const places = JSON.parse(readFileSync(join(ROOT, "geocodes", "places.json"), "utf8"));
  assert.deepEqual(places.places["adm-abileneks"], { lat: 38.9371, lon: -97.2063, precision: "town", via: "licence-list" });
  for (const x of stopped) {
    const g = places.places[x.id];
    if (x.lat == null) { assert.ok(!g && places.unplaced[x.id], x.id); continue; }
    assert.ok(g && g.lat === x.lat && g.lon === x.lon && ["licence-list", "zip-centroid"].includes(g.via), x.id);
  }
});

test("the daily geocode build keeps a listing-only board's own pin (it dropped all 150 on 2026-12-22)", () => {
  /* scripts/build_geocodes.py rebuilds places.json every morning from the enabled
     manifests. The stopped boards are disabled, so the registries run of Dec 22
     dropped the pins #62 gave them and the test above failed on main. The build
     now carries each listing-only manifest's own pin, and says why when it has none. */
  /* The ZIP table (pip zipcodes) is only read by the build itself; the test job has no
     pip step, so an empty module stands in for it here and nothing of it is used. */
  const py = `import sys, json, types; sys.modules.setdefault("zipcodes", types.ModuleType("zipcodes"))
sys.path.insert(0, "scripts"); import build_geocodes as B
for f in sys.argv[1:]:
    print(json.dumps(B.listed_only_place(json.load(open(f)))))`;
  const ids = ["adm-abileneks", ...stopped.filter((x) => x.lat == null).slice(0, 1).map((x) => x.id)];
  const r = spawnSync("python3", ["-c", py, ...ids.map((id) => join("sources", `${id}.json`))], { cwd: ROOT, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const [abilene, none] = r.stdout.trim().split("\n").map((l) => JSON.parse(l));
  assert.deepEqual(abilene, [{ lat: 38.9371, lon: -97.2063, precision: "town", via: "licence-list" }, null]);
  assert.equal(none[0], null);
  assert.match(none[1], /^no point on file: the stopped board's location list is no longer used/);
  const src = readFileSync(join(ROOT, "scripts", "build_geocodes.py"), "utf8");
  assert.match(src, /if s\.get\("enabled"\) is False:\n\s+if s\.get\("keepListed"\) is True:\n\s+listed_only\.append\(s\)/,
    "a disabled listing-only manifest is skipped again, and its pin goes with it");
});

test("the directory names no platform for a stopped board", () => {
  const src = readFileSync(join(ROOT, "scripts", "build_directory.mjs"), "utf8");
  assert.match(src, /platform: s\.keepListed === true \? "not-read" : \(s\.platform \|\| null\)/);
});

test("ADM Abilene KS: listed from its own manifest, no price, no last-priced time", () => {
  const s = stopped.find((x) => x.id === "adm-abileneks");
  assert.ok(s, "adm-abileneks is one of the stopped sources");
  const out = listedLocations({ index: { sources: [] }, kept: [], files: new Map([[s.id, s]]), places: {} });
  assert.equal(out.length, 1);
  const [e] = out;
  assert.deepEqual([e.source, e.operator, e.city, e.state, e.zip, e.noBid, e.lastPricedAt],
                   ["adm-abileneks", "ADM", "Abilene", "KS", null, "not-read", null]);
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

test("validator: a listing-only record needs no url, page, location key or bands, and a read source still does", () => {
  const listing = { ...man("adm-abileneks"), keepListed: true, platform: "gradable", note: "listed" };
  assert.deepEqual(validateSource(listing), []);
  const read = { ...man("x"), enabled: true, platform: "gradable" };
  const errs = validateSource(read).join("\n");
  for (const want of [/missing url/, /no bands/, /needs browserPage/, /no locationId/]) assert.match(errs, want);
  const offOnly = { ...man("y"), platform: "gradable" };   // switched off, NOT keepListed: still a full manifest
  assert.match(validateSource(offOnly).join("\n"), /missing url/);
});

test("validator: platform not-read is a listing-only record's, and nothing else's", () => {
  assert.deepEqual(validateSource({ ...man("adm-abileneks"), keepListed: true, platform: "not-read", note: "listed" }), []);
  const read = validateSource({ ...man("x"), enabled: true, platform: "not-read", url: "https://example.com/" }).join("\n");
  assert.match(read, /platform "not-read" is only for a listing-only record/);
  const offOnly = validateSource({ ...man("y"), platform: "not-read", url: "https://example.com/" }).join("\n");
  assert.match(offOnly, /platform "not-read" is only for a listing-only record/);
});

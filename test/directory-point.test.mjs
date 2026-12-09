/* Where the directory pins a board (lib/directory-point.mjs).
 *
 * Dec 9, 2026: 51 of the boards bids #43 published sat in data/directory.json
 * as "location not resolved", because geocodes/places.json is rebuilt monthly
 * and had not seen them. 33 of them carry the point their placement found
 * (latPrecision "town"), and a full geocode rebuild (registries.yml run
 * 48201521246) gives each of the 33 exactly that point. The other 21 carry
 * none on purpose and say why. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { directoryPoint, manifestCoordWhy } from "../lib/directory-point.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

test("the geocode table's pin wins over the manifest's", () => {
  const p = directoryPoint({ lat: 40, lon: -100, latPrecision: "town" }, { lat: 41, lon: -99, precision: "street" });
  assert.deepEqual(p, { lat: 41, lon: -99, precision: "street", via: "geocodes" });
});

test("a source the table has not seen is pinned at the point its manifest carries", () => {
  assert.deepEqual(directoryPoint({ lat: 40.2581, lon: -100.2908, latPrecision: "town" }, undefined),
    { lat: 40.2581, lon: -100.2908, precision: "town", via: "source-file" });
  /* no stated precision is not promoted to a rooftop */
  assert.equal(directoryPoint({ lat: 40.2581, lon: -100.2908 }, undefined).precision, "town");
});

test("REFUSED: a coordinate the geocoder rejected is not used behind its back", () => {
  assert.equal(directoryPoint({ lat: 35.8823, lon: -101.968, latPrecision: "town" }, undefined,
    "coordinate rejected: 230 km from Morton"), null);
});

test("REFUSED: nothing is derived; no point, or a point off the map, is no pin", () => {
  assert.equal(directoryPoint({ lat: null, lon: null, town: "Cedar Rapids", zip: "52401" }, undefined), null);
  assert.equal(directoryPoint({}, undefined), null);
  assert.equal(directoryPoint({ lat: 0, lon: 0 }, undefined), null);
  assert.equal(directoryPoint({ lat: 41.5, lon: 91.6 }, undefined), null, "a dropped minus sign");
  assert.equal(directoryPoint({ lat: "x", lon: -91 }, undefined), null);
});

test("a manifest that left its coordinate null on purpose gives its own reason", () => {
  const note = "Placed by the ZIP table: Cedar Rapids is a USPS place name in IA. NO COORDINATE: Cedar Rapids, IA has 14 ZIPs, so no one centre stands for it. lat and lon are null on purpose.";
  assert.equal(manifestCoordWhy({ note }), "no coordinate on file: Cedar Rapids, IA has 14 ZIPs, so no one centre stands for it.");
  assert.equal(manifestCoordWhy({ note: "nothing here" }), null);
  assert.equal(manifestCoordWhy({}), null);
});

test("every enabled manifest with a point and no geocode verdict reaches the directory with a pin", () => {
  const geo = JSON.parse(readFileSync(join(ROOT, "geocodes/places.json"), "utf8"));
  const places = geo.places || {}, unplaced = geo.unplaced || {};
  let n = 0;
  for (const f of readdirSync(join(ROOT, "sources")).filter((x) => x.endsWith(".json"))) {
    const s = JSON.parse(readFileSync(join(ROOT, "sources", f), "utf8"));
    if (s.enabled === false || s.lat == null || s.lon == null || places[s.id] || unplaced[s.id]) continue;
    n++;
    const p = directoryPoint(s, places[s.id], unplaced[s.id]);
    assert.ok(p, `${s.id} carries ${s.lat},${s.lon} and the directory would file it unplaced`);
    assert.equal(p.lat, Number(s.lat)); assert.equal(p.lon, Number(s.lon));
  }
  /* the real case, by name: a #43 board placed by Ag Valley's licence row */
  const bartley = JSON.parse(readFileSync(join(ROOT, "sources/agvalley-bartley.json"), "utf8"));
  assert.deepEqual(directoryPoint(bartley, places[bartley.id], unplaced[bartley.id]).lat, places[bartley.id]?.lat ?? 40.2581);
});

test("build_directory.mjs pins through directoryPoint with the geocoder's verdict, and keeps a reason for the rest", () => {
  const src = readFileSync(join(ROOT, "scripts/build_directory.mjs"), "utf8");
  assert.match(src, /const g = directoryPoint\(s, geo\[s\.id\], noGeo\[s\.id\]\);/);
  assert.match(src, /e\.why = noGeo\[s\.id\] \|\| manifestCoordWhy\(s\) \|\| "location not resolved"/);
  assert.doesNotMatch(src, /const g = geo\[s\.id\];/, "a second, table-only lookup is back");
});

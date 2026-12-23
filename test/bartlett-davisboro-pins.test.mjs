/* THE BARTLETT GRAIN BOARDS ARE NOT IN BARTLETT, IL, AND DAVISBORO IS AT DAVISBORO.
 *
 * 2026-12-11, found by the Keystone Michigan review (PR #56). Two boards named
 * "Bartlett Grain" (River Valley Cooperative, Russell Grain) were pinned at
 * Bartlett, IL, a Chicago suburb, because the geocoder read the town out of
 * the company name. AGrowStar's "DAVISBORO, GA" was pinned from ZIP 31038,
 * which is Hillsboro, GA, 97 km away. The evidence for each move is in the
 * manifest's own note. The geocoder side (that a company's name never gives a
 * town, and that the rule moves only these boards) is
 * test/bartlett-davisboro-pins.test.py.
 *
 * This holds the shipped files: the three manifests, their geocodes/places.json
 * pins, and that none of the three was dropped.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { assertListedNoMobileBids } from "./listed-agricharts.mjs";

const ROOT = new URL("../", import.meta.url);
const src = (id) => JSON.parse(readFileSync(new URL(`sources/${id}.json`, ROOT), "utf8"));
const places = JSON.parse(readFileSync(new URL("geocodes/places.json", ROOT), "utf8"));

function km(a, b, c, d) {
  const R = 6371, r = Math.PI / 180;
  const h = Math.sin((c - a) * r / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin((d - b) * r / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/* ZIP centres from the zipcodes table (the one scripts/build_geocodes.py reads). */
const BARTLETT_IL = [41.98945, -88.1757];   /* the old pin: the town centre of Bartlett, IL */
const HILLSBORO_GA = [33.1421, -83.6404];   /* the old pin: ZIP 31038 */
const WANT = {
  "russellgrain-bartlettgrain": { town: "Jacksonville", state: "IL", zip: "62650", at: [39.7339, -90.229], old: BARTLETT_IL },
  "rivervalleycoop-bartlettgrain": { town: "Sheffield", state: "IL", zip: "61361", at: [41.3949, -89.7115], old: BARTLETT_IL },
  "agrowstar-davisboroga": { town: null, state: "GA", zip: "31018", at: [32.9443, -82.6227], old: HILLSBORO_GA },
};

/* Since 2026-12-23 Davisboro is listed, not read (AgriCharts is read only from
   the mobile board, owner, and its mobile page carried no bids). It keeps its
   town, ZIP and pin, which is what this file pins. */
const LISTED = new Set(["agrowstar-davisboroga"]);
test("the three boards are still listed at their own towns; the two Bartlett boards still published", () => {
  for (const [id, w] of Object.entries(WANT)) {
    const m = src(id);
    if (LISTED.has(id)) assertListedNoMobileBids(id);
    else assert.equal(m.enabled, true, `${id} is not enabled`);
    assert.equal(m.inMerge, true, `${id} is out of the merge`);
    assert.equal(m.state, w.state, id);
    assert.equal(m.zip, w.zip, id);
    if (w.town) assert.equal(m.town, w.town, id);
    assert.notEqual(m.needsTown, true, `${id} still says it needs a town`);
    assert.match(m.note, /2026-12-11/, `${id} has no dated correction note`);
  }
  /* the Bartlett boards are delivery points at Bartlett Grain Company's yards */
  for (const id of ["russellgrain-bartlettgrain", "rivervalleycoop-bartlettgrain"]) {
    assert.equal(src(id).deliveryPoint, "Bartlett Grain Company", id);
    assert.equal(src(id).placedBy, "buyer-directory", id);
  }
  assert.match(src("russellgrain-bartlettgrain").note, /Jacksonville: M-F 7a-9p/);
  assert.match(src("agrowstar-davisboroga").note, /31038, is Hillsboro, GA/);
});

test("geocodes/places.json pins each one at its own ZIP, nowhere near the old pin", () => {
  for (const [id, w] of Object.entries(WANT)) {
    const p = places.places[id];
    assert.ok(p, `${id} is not placed`);
    assert.equal(places.unplaced[id], undefined, `${id} is also listed unplaced`);
    assert.ok(km(p.lat, p.lon, ...w.at) < 0.05, `${id} at ${p.lat},${p.lon}, not ZIP ${w.zip}`);
    assert.ok(km(p.lat, p.lon, ...w.old) > 90, `${id} is ${km(p.lat, p.lon, ...w.old).toFixed(0)} km from its old pin`);
    assert.equal(p.precision, "town", id);
    assert.equal(p.via, "zip-code", id);
    assert.match(p.resolvedFrom, new RegExp(`^${w.zip} \\(`), id);
    assert.doesNotMatch(p.resolvedFrom, /bartlett|hillsboro/i, id);
  }
  /* no source anywhere is pinned on Bartlett, IL from a label that is a company name */
  for (const [id, p] of Object.entries(places.places))
    if (/bartlett/i.test(p.resolvedFrom ?? "")) assert.ok(!/bartlettgrain/.test(id), `${id} resolved from ${p.resolvedFrom}`);
});

test("Ramsey Grain's own Rochester, IL pin is kept, not refused against Ramsey, IL", () => {
  const p = places.places["ramseygrain-rochester"];
  assert.ok(p, "ramseygrain-rochester is not placed");
  assert.equal(places.unplaced["ramseygrain-rochester"], undefined);
  const m = src("ramseygrain-rochester");
  assert.ok(km(p.lat, p.lon, Number(m.lat), Number(m.lon)) < 0.05);
});

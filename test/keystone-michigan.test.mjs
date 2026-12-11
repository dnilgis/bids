/* KEYSTONE'S WEST MICHIGAN GROUP IS IN MICHIGAN, AND ITS INDIANA YARDS STAY PUT.
 *
 * 2026-12-11. A grain merchandiser reported that AGSIST showed Keystone
 * Cooperative "Hamilton" bids as Hamilton, IN, where there is no elevator; the
 * bids come from Hamilton, Michigan. All sixteen Keystone manifests had been
 * filed in IN because Indiana is the operator's home state, and the geocoder
 * then matched Hamilton and Holland by name to the Indiana towns. The evidence
 * for each move is in the manifest's own note. The geocoder side (which town a
 * name resolves to) is test/keystone-michigan.test.py.
 *
 * This holds the shipped files: the four Michigan manifests and their pins,
 * every Indiana Keystone site still in Indiana, nothing dropped, and no
 * manifest anywhere whose own label names a different state from the one it
 * is filed in (the "Fremont MI" filed in IN shape).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const ROOT = new URL("../", import.meta.url);
const src = (id) => JSON.parse(readFileSync(new URL(`sources/${id}.json`, ROOT), "utf8"));
const places = JSON.parse(readFileSync(new URL("geocodes/places.json", ROOT), "utf8"));
const all = readdirSync(new URL("sources/", ROOT)).filter((f) => f.endsWith(".json"))
  .map((f) => { try { return JSON.parse(readFileSync(new URL(`sources/${f}`, ROOT), "utf8")); } catch { return null; } })
  .filter(Boolean);

function miles(a, b, c, d) {
  const R = 3958.8, r = Math.PI / 180;
  const h = Math.sin((c - a) * r / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin((d - b) * r / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/* Town centres from the zipcodes table (the one scripts/build_geocodes.py
   reads), so a pin can be checked against the right town and the wrong one. */
const MICHIGAN = {
  "keystonecooperative-hamilton": { town: "Hamilton", mi: [42.6881, -85.9747], namesake: [41.5566, -84.8951] },
  "keystonecooperative-holland": { town: "Holland", mi: [42.7901, -86.1226], namesake: [38.2456, -87.0361] },
  "keystonecooperative-fremontmi": { town: "Fremont", mi: [43.5097, -85.8817], namesake: [41.7331, -84.9452] },
  "keystonecooperative-whitecloud": { town: "White Cloud", mi: [43.5398, -85.7586], namesake: null },
};

test("Keystone Hamilton resolves to Hamilton, Michigan, not Hamilton, Indiana", () => {
  const s = src("keystonecooperative-hamilton");
  assert.equal(s.state, "MI");
  const p = places.places["keystonecooperative-hamilton"];
  assert.ok(p, "Keystone Hamilton has no pin");
  assert.ok(miles(p.lat, p.lon, 42.6881, -85.9747) < 1, `pin ${p.lat},${p.lon} is not at Hamilton, MI 49419`);
  assert.ok(miles(p.lat, p.lon, 41.5566, -84.8951) > 50, "pin is still at Hamilton, IN");
});

test("all four of the Michigan group are filed in MI, pinned on their Michigan town, and say why", () => {
  for (const [id, w] of Object.entries(MICHIGAN)) {
    const s = src(id);
    assert.equal(s.state, "MI", `${id} filed in ${s.state}`);
    assert.equal(s.enabled, true, `${id} must keep publishing`);
    assert.equal(s.latPrecision, "town", `${id}: a town centre must say so`);
    assert.match(s.note, /STATE CORRECTED IN -> MI, 2026-12-11/, `${id}: the move has no evidence in its note`);
    assert.doesNotMatch(String(s._pending), /NO COORDINATE/, `${id}: the note still refuses the pin it now has`);
    for (const [lat, lon, what] of [[s.lat, s.lon, "manifest"], [places.places[id]?.lat, places.places[id]?.lon, "places.json"]]) {
      assert.ok(typeof lat === "number", `${id}: no ${what} coordinate`);
      assert.ok(miles(lat, lon, w.mi[0], w.mi[1]) < 1, `${id}: ${what} ${lat},${lon} is not ${w.town}, MI`);
      if (w.namesake) assert.ok(miles(lat, lon, w.namesake[0], w.namesake[1]) > 50, `${id}: ${what} is on the Indiana namesake`);
    }
    assert.equal(places.unplaced[id], undefined, `${id} is still listed as unplaced`);
  }
});

test("every other Keystone site stays in Indiana, and none is dropped", () => {
  /* The board's own location ids. 25605/25606/25608/25609 are the Michigan
     block; the rest are Indiana and Ohio-line sites, filed IN, and this change
     moves none of them. Sixteen manifests before, sixteen after. */
  const keystone = all.filter((s) => s.operator === "Keystone Cooperative");
  assert.equal(keystone.length, 16, `Keystone manifests: ${keystone.length}`);
  const mi = new Set(Object.keys(MICHIGAN));
  for (const s of keystone) {
    if (mi.has(s.id)) continue;
    assert.equal(s.state, "IN", `${s.id} (${s.location}) moved out of IN`);
  }
  for (const id of ["keystonecooperative-columbiacity", "keystonecooperative-unionmills"]) {
    const p = places.places[id];
    assert.ok(p && p.lat > 37.7 && p.lat < 41.8 && p.lon > -88.1 && p.lon < -84.7, `${id} lost its Indiana pin`);
  }
});

test("no manifest's own label names a different state from the one it is filed in", () => {
  /* "Fremont MI" filed in IN is the operator saying one state and the file
     saying another; the label wins (scripts/build_geocodes.py label_state). */
  const STATES = new Set(("AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO " +
    "MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY").split(" "));
  const odd = [];
  for (const s of all) {
    const m = /(?:,\s*|\s+)([A-Z]{2})\.?$/.exec(String(s.location ?? "").trim());
    const st = String(s.state ?? "").toUpperCase();
    if (m && STATES.has(m[1]) && st && m[1] !== st) odd.push(`${s.id}: "${s.location}" filed in ${st}`);
  }
  assert.deepEqual(odd, []);
});

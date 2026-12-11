/* EVERY LOCATION ON EVERY SAVED STONEX BOARD IS PUBLISHED.
 *
 * 2026-12-08. A farmer called: no prices on his phone for the ethanol plant in
 * Necedah, Wisconsin. United Cooperative's board carried it ("United Energy
 * Necedah", position group "Necedah Ethanol", live corn bids) and the manifest
 * generator refused it because the label is not a town. 55 labels that post bids
 * were refused that way across the ten saved boards.
 *
 * Sig's rule (STANDING-DECISIONS Nov 10, restated Dec 8): never drop an
 * elevator. These tests hold it for this reader:
 *   1. every location group on every saved board is a manifest on disk, or is
 *      named in NOT_A_LOCATION / ASK_OWNER with its reason;
 *   2. the generator skips nothing else;
 *   3. United Energy Necedah publishes as Necedah, WI, with its corn bid.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { extract, parseDocument } from "../lib/adapters/stonehedge.mjs";
import { adapterFor } from "../lib/adapters/index.mjs";
import { buildFile } from "../lib/board.mjs";
import { toConfig } from "../lib/sources.mjs";
import { build, SITES, NOT_A_LOCATION, ASK_OWNER, boardPlaces, LATER, fixtureOf } from "../scripts/stonehedge-manifests.mjs";
import { displayTown } from "../scripts/merge_bids.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const fx = (s) => readFileSync(join(ROOT, `fixtures/stonehedge-${s}-component-rendered.html`), "utf8");
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "");
const URL_OF = "https://stonehedge.stonex.com/component/bids";
const NOW = new Date("2026-09-26T14:00:00Z");

test("every location on every saved StoneX board is a published manifest or is listed with its reason", () => {
  let groups = 0, published = 0, listed = 0;
  const missing = [];
  for (const site of Object.keys(SITES)) {
    const doc = parseDocument(fx(site));
    for (const g of doc.groups) {
      groups++;
      const name = g.name.replace(/\s+/g, " ").trim();
      const tag = `${site}: ${name}`;
      if (NOT_A_LOCATION[tag] || ASK_OWNER[tag]) { listed++; continue; }
      const f = join(ROOT, "sources", `${site}-${slug(name)}.json`);
      if (!existsSync(f)) { missing.push(tag); continue; }
      const m = JSON.parse(readFileSync(f, "utf8"));
      assert.equal(m.location, name, `${tag}: manifest names another location`);
      assert.equal(m.enabled, true, `${tag}: written but switched off`);
      assert.equal(m.inMerge, true, `${tag}: written but kept out of the merge`);
      assert.ok(m.state, `${tag}: published with no state`);
      published++;
    }
  }
  assert.deepEqual(missing, [], `board locations dropped: ${missing.join("; ")}`);
  assert.equal(groups, published + listed);
  assert.ok(groups >= 167, `only ${groups} locations on the saved boards`);
});

test("every location on a later capture is published too (Frontier and Ag Valley, Dec 9)", () => {
  const missing = [];
  let seen = 0;
  for (const [site, date] of Object.entries(LATER)) {
    const doc = parseDocument(readFileSync(join(ROOT, fixtureOf(site, date)), "utf8"));
    for (const g of doc.groups) {
      const name = g.name.replace(/\s+/g, " ").trim();
      const tag = `${site}: ${name}`;
      seen++;
      if (NOT_A_LOCATION[tag] || ASK_OWNER[tag]) continue;
      if (!existsSync(join(ROOT, "sources", `${site}-${slug(name)}.json`))) missing.push(tag);
    }
  }
  assert.deepEqual(missing, [], `later-capture locations dropped: ${missing.join("; ")}`);
  assert.ok(seen >= 70, `only ${seen} locations on the later captures`);
});

test("the eleven locations the saved boards lacked: written from the Dec 9 capture, buyer plants marked", () => {
  const want = {
    "frontiercooperative-admcolumbus": "ADM", "frontiercooperative-admfremont": "ADM", "frontiercooperative-admlincoln": "ADM",
    "frontiercooperative-agpdavidcity": "AGP", "frontiercooperative-bungecb": "Bunge", "frontiercooperative-cargillblair": "Cargill",
    "frontiercooperative-eenergyadams": "E Energy Adams", "frontiercooperative-greenplainscc": "Green Plains",
    "frontiercooperative-norfolkcrush": "Norfolk Crush", "frontiercooperative-martell": undefined, "agvalley-agp": "AGP",
  };
  const { manifests } = build();
  for (const [id, buyer] of Object.entries(want)) {
    const x = manifests.find((y) => y.manifest.id === id);
    assert.ok(x, `${id} is not generated`);
    const m = x.manifest;
    assert.equal(m.deliveryPoint, buyer, id);
    assert.match(m.note, /captured 2026-12-09/, id);
    assert.equal(m.enabled, true, id);
    assert.ok(m.state, id);
    assert.deepEqual(JSON.parse(readFileSync(join(ROOT, "sources", `${id}.json`), "utf8")), m, `${id} differs on disk`);
  }
  /* Frontier's Dec 9 page drew a column set the adapter refuses; the layout is the saved board's, and says so */
  assert.match(manifests.find((y) => y.manifest.id === "frontiercooperative-admcolumbus").manifest.note, /layout is the saved board's/);
  assert.equal(manifests.find((y) => y.manifest.id === "frontiercooperative-admcolumbus").manifest.identityAlternative, "stonehedge:contract-named+quotes-agree");
  /* a location on the saved board is still written from the saved board */
  assert.match(manifests.find((y) => y.manifest.id === "frontiercooperative-adams").manifest.note, /captured 2026-09-26/);
  /* Ag Valley's later capture reads in the saved layout itself */
  assert.doesNotMatch(manifests.find((y) => y.manifest.id === "agvalley-agp").manifest.note, /layout is the saved board's/);
});

test("the generator skips nothing but the listed labels", () => {
  const { skipped } = build();
  const other = skipped.filter((s) => !s.held);
  assert.deepEqual(other.map((s) => `${s.tag} -- ${s.why}`), []);
  assert.ok(skipped.length <= Object.keys(NOT_A_LOCATION).length + Object.keys(ASK_OWNER).length);
  /* the lists hold only labels that are really on a saved board */
  for (const tag of [...Object.keys(NOT_A_LOCATION), ...Object.keys(ASK_OWNER)]) {
    const [site, ...rest] = tag.split(": ");
    assert.ok(boardPlaces(site).places.some((p) => p.name === rest.join(": ")), `${tag} is listed but not on the board`);
  }
});

test("a label nothing places is still published: operator's state, needsTown, no coordinate, no claim", () => {
  const { manifests } = build();
  const needs = manifests.map((x) => x.manifest).filter((m) => m.needsTown);
  assert.ok(needs.length > 0);
  for (const m of needs) {
    assert.equal(m.placedBy, "board-label", m.id);
    assert.equal(m.lat, null, m.id); assert.equal(m.lon, null, m.id);
    assert.equal(m.registryId, undefined, m.id);
    assert.match(m.stateDerivedBy, /operator's own state/, m.id);
  }
  /* "Bartlett Grain" is a company (Bartlett Grain Company, licence row at
     Sheffield IL), never the Chicago suburb of Bartlett: placed at its
     Sheffield yard by DELIVERY (2026-12-11), not by the label */
  const bartlett = manifests.find((x) => x.manifest.id === "rivervalleycoop-bartlettgrain").manifest;
  assert.deepEqual([bartlett.town, bartlett.zip, bartlett.placedBy, bartlett.deliveryPoint, bartlett.lat, bartlett.needsTown],
    ["Sheffield", "61361", "buyer-directory", "Bartlett Grain Company", null, undefined]);
  /* "West Branch" is a town, not "Branch" with a compass word */
  assert.equal(manifests.find((x) => x.manifest.id === "cedarcountycoop-westbranch").manifest.town, "West Branch");
});

/* ── the case that was called in ─────────────────────────────────────────── */

function contracts() {
  const cm = new Map();
  for (const s of ["agvalley", "cendakcooperative", "mrga", "rivervalleycoop"])
    for (const r of extract(fx(s), URL_OF)) if (/^[A-Z]{2}[FGHJKMNQUVXZ]\d\d$/.test(r.futures)) cm.set(r.futures, r.futuresPrice);
  return [...cm].map(([symbol, lastCents]) => ({ symbol, root: symbol.slice(0, 2), lastCents, priced: true }));
}

test("United Energy Necedah publishes as Necedah, WI (Juneau County) with its corn bid", () => {
  const f = join(ROOT, "sources", "unitedcooperative-unitedenergynecedah.json");
  assert.ok(existsSync(f), "the Necedah ethanol plant has no manifest");
  const m = JSON.parse(readFileSync(f, "utf8"));
  assert.equal(m.operator, "United Cooperative");
  assert.equal(m.location, "United Energy Necedah");
  assert.equal(m.locationId, "N8ODQZQ1XHBNROPZIB2O");
  assert.equal(m.state, "WI");
  assert.equal(m.town, "Necedah");
  assert.equal(m.zip, "54646");
  assert.equal(m.registryId, "reg:WI|unitedcooperative|necedah");
  const geo = JSON.parse(readFileSync(join(ROOT, "geocodes/places.json"), "utf8"));
  assert.equal(geo.registry["WI|unitedcooperative|necedah"].county, "Juneau");
  assert.equal(m.lat, geo.registry["WI|unitedcooperative|necedah"].lat);

  const b = buildFile(fx("unitedcooperative"), { now: NOW, sourceUrl: `${m.url}?locs=${m.locationId}`,
    source: toConfig(m), extract: adapterFor("stonehedge", { contracts: contracts() }) });
  const corn = b.file.bids.filter((x) => /corn/i.test(x.commodity));
  assert.ok(corn.length >= 1, `no corn bid published for Necedah: ${JSON.stringify(b.file).slice(0, 300)}`);
  /* the October 2026 row the saved board shows: cash 4.88, basis -0.40 against Dec 26 */
  const oct = corn.find((x) => /16 Oct 2026 to 31 Oct 2026|10\/16\/26/.test(x.delivery));
  assert.ok(oct, `the Oct 16-31 corn row is missing: ${corn.map((x) => x.delivery).join(", ")}`);
  assert.equal(oct.cash, 4.88);
  assert.equal(oct.basisCents, -40);

  /* and the merge shows it in Necedah, not under its label */
  const town = displayTown({ city: "United Energy Necedah", state: "WI", via: "scrape", source: m.id },
    { places: {} }, { manifestTown: (id) => (id === m.id ? m.town : null) });
  assert.deepEqual(town, { town: "Necedah", townVia: "manifest", townWhy: null });
});

/* ── a manifest is never its own evidence (2026-12-09) ───────────────────── */

test("the directory's copy of a manifest does not place that manifest's own label", () => {
  /* build_directory.mjs files every manifest as a directory row ("Cedar County
     Coop", "GPC", status read). Read back as a place, it changed the reason on
     cedarcountycoop-gpc and turned test/stonehedge.test.mjs red on main with no
     code change. With the copy on file, the label is still unplaced, for the
     reason it had before the copy existed. */
  const dir = JSON.parse(readFileSync(join(ROOT, "data/directory.json"), "utf8")).elevators;
  const own = dir.filter((e) => e.id && SITES[String(e.id).split("-")[0]] && e.location);
  assert.ok(own.length > 0, "no generated manifest is filed in the directory, so this case is not being tested");
  const { manifests } = build();
  const gpc = manifests.find((x) => x.manifest.id === "cedarcountycoop-gpc")?.manifest;
  assert.ok(gpc, "cedarcountycoop-gpc is not generated");
  if (dir.some((e) => e.id === "cedarcountycoop-gpc"))
    assert.match(gpc.stateDerivedBy, /no licence row, ZIP table entry or known elevator row/);
  assert.equal(gpc.placedBy, "board-label");
});

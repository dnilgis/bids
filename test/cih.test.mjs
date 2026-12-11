/* CIH (cihedging.com) cash-bid widget. Fixtures are real bytes off the wire,
 * captured by .github/workflows/capture.yml (runs 36953837601 and 36954854588,
 * 2026-10-02 UTC) from each customer's own page. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { extract, htmlOf, cards, contractMonth, widgetUrl, siteIdOf, num, CihRefused } from "../lib/adapters/cih.mjs";
import { ADAPTERS } from "../lib/adapters/index.mjs";
import { PLATFORMS, wireOf, transportOf, methodOf } from "../lib/sources.mjs";

const fx = (n) => readFileSync(new URL(`../fixtures/cih-${n}-2026-10-02.json`, import.meta.url), "utf8");

test("Ladd's board: four locations by their own ids, corn and soybeans", () => {
  const rows = extract(fx("laddelevator"), widgetUrl(25584));
  const locs = [...new Map(rows.map((r) => [r.locationId, r.location])).entries()];
  assert.deepEqual(locs, [["46250", "Ladd"], ["243363", "Marquis"], ["243364", "River"], ["320132", "Sheffield Bartlett"]]);
  assert.equal(rows.length, 26);
  const first = rows[0];
  assert.equal(first.commodity, "Corn");
  assert.equal(first.delivery, "Oct 2026");
  assert.equal(first.cash, 4.69);
  assert.equal(first.basis, -0.3);
  assert.equal(first.futures, "ZCZ26");
  assert.equal(first.futuresPrice, 499);          // cents, as lib/board.mjs checks it
  assert.equal(first.futuresChange, -0.0325);
  assert.equal(first.futuresAt, "10/01/26 9:09 PM");
});

test("every row on all four boards balances cash - basis = futures within a cent", () => {
  let n = 0;
  for (const f of ["laddelevator", "alcorn", "huskerag", "tremont"]) {
    for (const r of extract(fx(f), "u")) {
      const residual = r.futuresPrice - (r.cash - r.basis) * 100;
      assert.ok(Math.abs(residual) < 1, `${f} ${r.location} ${r.commodity} ${r.delivery}: residual ${residual}c`);
      n++;
    }
  }
  assert.equal(n, 79);
});

test("soybeans get the soybean contract, Chicago wheat the Chicago one", () => {
  const rows = extract(fx("tremont"), "u");
  assert.ok(rows.some((r) => r.commodity === "Soybeans" && /^ZS[FHKNQUX]\d\d$/.test(r.futures)));
  assert.ok(rows.some((r) => r.commodity === "Chicago Wheat" && /^ZW[HKNUZ]\d\d$/.test(r.futures)));
});

test("the API's JSON string is unwrapped; a raw document is accepted as is", () => {
  const html = htmlOf(fx("huskerag"));
  assert.match(html, /cih-loc-card/);
  assert.equal(htmlOf(html), html);
  assert.equal(cards(html).length, 1);
});

test("a body with no location card is refused and says what it got", () => {
  assert.throws(() => extract('"<p>nothing here</p>"', "u"), CihRefused);
  assert.throws(() => extract('{"error":"bad site"}', "u"), /JSON object/);
});

test("helpers: contract months, numbers, the site number round-trips", () => {
  assert.deepEqual(contractMonth("Dec 26"), { code: "Z", month: 12, year: 2026, label: "Dec 26" });
  assert.equal(contractMonth("Oct 1-9th"), null);
  assert.equal(num("-0.30"), -0.3);
  assert.equal(num(""), null);
  assert.equal(num("abc"), undefined);
  assert.equal(siteIdOf(widgetUrl(239483)), "239483");
  assert.throws(() => widgetUrl("12a"), CihRefused);
});

test("the platform is registered everywhere a source is loaded", () => {
  assert.ok(PLATFORMS.includes("cih"));
  assert.equal(typeof ADAPTERS.cih, "function");
  assert.equal(wireOf("cih"), "json");
  assert.equal(transportOf("cih"), "fetch");
  /* The widget POSTs; a GET to the same address answers 405 (first live poll, 2026-10-02). */
  assert.equal(methodOf("cih"), "POST");
  assert.equal(methodOf("graindesk"), "GET");
  assert.match(readFileSync(new URL("../scripts/poll.mjs", import.meta.url), "utf8"), /method: methodOf\(s\.platform\)/,
    "poll.mjs must ask each platform with its own method");
});

/* ---------------- the manifests ---------------- */
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build as buildManifests, SITES as CIH_SITES } from "../scripts/cih-manifests.mjs";
import { buildFile } from "../lib/board.mjs";
import { validateSource, toConfig } from "../lib/sources.mjs";
import { adapterFor } from "../lib/adapters/index.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

test("sources/ holds exactly what the CIH generator produces from the captures", () => {
  const { manifests } = buildManifests();
  const onDisk = readdirSync(join(ROOT, "sources")).filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(readFileSync(join(ROOT, "sources", f), "utf8"))).filter((m) => m.platform === "cih");
  assert.deepEqual(onDisk.map((m) => m.id).sort(), manifests.map((x) => x.manifest.id).sort(),
    "sources/ is out of step with the generator: run node scripts/cih-manifests.mjs --write");
  for (const x of manifests) {
    const disk = JSON.parse(readFileSync(join(ROOT, "sources", `${x.manifest.id}.json`), "utf8"));
    assert.deepEqual(disk, x.manifest, `${x.manifest.id} on disk differs from the generator`);
  }
  assert.ok(manifests.length >= 19);
});

test("every CIH manifest validates and publishes rows from its own capture through the guards", () => {
  const { manifests } = buildManifests();
  for (const x of manifests) {
    const m = x.manifest;
    assert.deepEqual(validateSource(m), [], m.id);
    /* Each site's capture day: the first batch on 2026-10-02, later ones carry their own. */
    const day = CIH_SITES[x.site].captured ?? "2026-10-02";
    const b = buildFile(readFileSync(join(ROOT, `fixtures/cih-${x.site}-${day}.json`), "utf8"),
      { now: new Date(`${day}T02:00:00Z`), sourceUrl: m.url, source: toConfig(m), extract: adapterFor("cih") });
    assert.ok(b.file.count > 0, m.id);
    assert.equal((b.file.withheld ?? []).length, 0, `${m.id} withheld rows`);
  }
});

test("Ladd Elevator and Russell Grain: every card is published or held with its reason (2026-12-09)", () => {
  const { manifests, skipped } = buildManifests();
  const by = (id) => manifests.find((x) => x.manifest.id === id)?.manifest;
  /* never drop an elevator: only "Picked Up" (a farm pickup price) is held */
  assert.deepEqual(skipped.map((s) => [s.tag, Boolean(s.held)]), [["russellgrain: Picked Up", true]]);
  for (const id of ["laddelevator-ladd", "laddelevator-marquis", "laddelevator-river", "laddelevator-sheffieldbartlett",
    "russellgrain-adair", "russellgrain-bartlettgrain", "russellgrain-beardstown", "russellgrain-havana",
    "russellgrain-quincy", "russellgrain-russellgrainbids", "russellgrain-trioak"]) {
    const m = by(id);
    assert.ok(m, `${id} is not published`);
    assert.equal(m.state, "IL", id);
    assert.ok(m.placedBy, `${id} does not say how it was placed`);
    if (m.needsTown) { assert.equal(m.lat, null, id); assert.equal(m.town, null, id); }
  }
  /* placed by the ZIP table, in the operator's one state */
  assert.deepEqual([by("laddelevator-ladd").town, by("laddelevator-ladd").zip, by("laddelevator-ladd").placedBy], ["Ladd", "61329", "zip-table"]);
  assert.equal(by("russellgrain-havana").town, "Havana");
  /* Bartlett Grain's yard at Sheffield: the buyer's name read off the end */
  assert.equal(by("laddelevator-sheffieldbartlett").town, "Sheffield");
  /* a buyer's plant named by the buyer alone: its town, no pin */
  const marquis = by("laddelevator-marquis");
  assert.deepEqual([marquis.town, marquis.deliveryPoint, marquis.lat], ["Hennepin", "Marquis Energy", null]);
  /* a company's name is never a town (Bartlett, IL is a Chicago suburb): the
     board's own hours box puts its "Bartlett" at Jacksonville, Bartlett Grain
     Company's Jacksonville row gives ZIP 62650 (2026-12-11) */
  const bart = by("russellgrain-bartlettgrain");
  assert.deepEqual([bart.town, bart.zip, bart.placedBy, bart.deliveryPoint, bart.lat, bart.needsTown],
    ["Jacksonville", "62650", "buyer-directory", "Bartlett Grain Company", null, undefined]);
  /* Quincy has three ZIPs: town, no centre */
  assert.deepEqual([by("russellgrain-quincy").town, by("russellgrain-quincy").lat], ["Quincy", null]);
});

test("the older CIH widget (St. Ansgar Mills, Whitewater Milling): same columns, a heading per location", () => {
  const rows = extract(fx("stamills"), "https://www.cihedging.com/cih/api/index.cfm/origination/cashbids/213009");
  assert.ok(rows.length >= 6);
  assert.deepEqual([...new Set(rows.map((r) => r.locationId))], ["St. Ansgar Mills, Inc"]);
  assert.deepEqual([...new Set(rows.map((r) => r.commodity))].sort(), ["Corn", "Soybeans"]);
  const a = rows[0];
  assert.deepEqual([a.delivery, a.futures, a.futuresPrice, a.basis, a.cash], ["Oct 2026", "ZCZ26", 498.75, -0.46, 4.53]);
  for (const r of [...rows, ...extract(fx("whitewatermilling"), "u")])
    assert.ok(Math.abs(r.futuresPrice - (r.cash - r.basis) * 100) < 1, r.raw);
});

/* ZFS Riga (2026-12-10). Their merchandiser asked to be listed. Real bytes: the
   CIH widget response their grain-bids page received, capture.yml run
   48573453410 at 14:54 UTC. One card, corn only, seven delivery months. */
test("ZFS Riga: the real capture reads seven corn rows and publishes every one", () => {
  const raw = readFileSync(new URL("../fixtures/cih-zfsriga-2026-12-10.json", import.meta.url), "utf8");
  const rows = extract(raw, widgetUrl(205082));
  assert.deepEqual([...new Map(rows.map((r) => [r.locationId, r.location])).entries()], [["267309", "ZFS Riga"]]);
  assert.deepEqual([...new Set(rows.map((r) => r.commodity))], ["Corn"]);
  assert.deepEqual(rows.map((r) => [r.delivery, r.cash, r.basis, r.futures, r.futuresPrice]), [
    ["Dec 2026", 4.47, -0.05, "ZCH27", 452],
    ["Jan 2027", 4.47, -0.05, "ZCH27", 452],
    ["Feb 2027", 4.52, 0, "ZCH27", 452],
    ["Mar 2027", 4.52, 0, "ZCH27", 452],
    ["April 2027", 4.56, -0.05, "ZCK27", 461.25],
    ["May 2027", 4.61, 0, "ZCK27", 461.25],
    ["NC 2027", 4.52, -0.3, "ZCZ27", 482.25],
  ]);
  const m = JSON.parse(readFileSync(join(ROOT, "sources/zfsriga-zfsriga.json"), "utf8"));
  /* the reader asks CIH's API, never their own site */
  assert.equal(new URL(m.url).host, "www.cihedging.com");
  assert.equal(siteIdOf(m.url), "205082");
  assert.equal(m.locationId, "267309");
  assert.equal(m.enabled, true);
  /* placed at Riga, MI from the ZIP table: one ZIP, its centroid, town precision */
  assert.deepEqual([m.state, m.town, m.zip, m.lat, m.lon, m.latPrecision, m.placedBy], ["MI", "Riga", "49276", 41.7953, -83.8011, "town", "zip-table"]);
  assert.equal(m.needsTown, undefined);
  const b = buildFile(raw, { now: new Date("2026-12-10T15:00:00Z"), sourceUrl: m.url, source: toConfig(m), extract: adapterFor("cih") });
  assert.equal(b.file.count, 7);
  assert.equal((b.file.withheld ?? []).length, 0);
  assert.deepEqual([b.file.bids[0].delivery, b.file.bids[0].cash, b.file.bids[0].basisCents, b.file.bids[0].futuresMonth], ["Dec 2026", 4.47, -5, "ZCH27"]);
});

test("ZFS Riga: only its own entry carries the state and town readings from an operator page", () => {
  const withOut = Object.entries(CIH_SITES).filter(([k, c]) => k !== "zfsriga" && (c.states || c.more));
  assert.deepEqual(withOut, [], "states/more are per-site facts from the operator's own page; no other site carries them");
});

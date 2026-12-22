/* NEW Cooperative and Nexus Cooperative: boards their own servers render.
 * Fixtures are real bytes, captured by capture.yml run 36956170275 on
 * 2026-10-02 UTC from www.newcoop.com/cash-bids and www.nexus.coop/cash-bids/. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { extract as newcoop, ticks, dateRange as ncRange, NewCoopRefused } from "../lib/adapters/newcoop.mjs";
import { extract as nexus, contractMonth, NexusRefused } from "../lib/adapters/nexus.mjs";
import { build, place, BUYER, respelled } from "../scripts/own-board-manifests.mjs";
import { townZips, zipCoord } from "../scripts/place-label.mjs";
import { buildFile } from "../lib/board.mjs";
import { validateSource, toConfig, PLATFORMS, wireOf, transportOf, methodOf } from "../lib/sources.mjs";
import { adapterFor } from "../lib/adapters/index.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const NC = readFileSync(join(ROOT, "fixtures/newcoop-cashbids-2026-10-02.html"), "utf8");
const NX = readFileSync(join(ROOT, "fixtures/nexus-cashbids-2026-10-02.html"), "utf8");

test("NEW Cooperative: 69 locations, 822 rows, every one within a cent of cash - basis = futures", () => {
  const rows = newcoop(NC, "u");
  assert.equal(new Set(rows.map((r) => r.location)).size, 69);
  assert.equal(rows.length, 822);
  const a = rows[0];
  assert.deepEqual([a.location, a.commodity, a.delivery, a.cash, a.basis, a.futuresPrice],
    ["Afton", "Corn", "01 Oct 2026 to 31 Oct 2026", 4.64, -0.35, 499]);
  for (const r of rows) assert.ok(Math.abs(r.futuresPrice - (r.cash - r.basis) * 100) < 1, r.raw);
});

test("NEW Cooperative's ticks are cents and eighths", () => {
  assert.equal(ticks("499-0"), 499);
  assert.equal(ticks("513-4"), 513.5);
  assert.equal(ticks("1277-6"), 1277.75);
  assert.equal(ticks("-3-2"), -3.25);
  assert.equal(ticks(""), null);
  assert.equal(ticks("499.25"), undefined);
  assert.equal(ncRange("10/1/2026 - 10/31/2026"), "01 Oct 2026 to 31 Oct 2026");
  assert.throws(() => newcoop("<html>nothing</html>", "u"), NewCoopRefused);
});

test("Nexus: 35 locations with rows, StoneHedge ids from their own picker, contracts named", () => {
  const rows = nexus(NX, "u");
  assert.equal(new Set(rows.map((r) => r.location)).size, 35);
  assert.equal(rows.length, 486);
  const w = rows.find((r) => r.location === "Wells");
  assert.equal(w.locationId, "04SL43WKRTVZ8TW3N9HY");
  assert.equal(w.futures, "ZCZ26");
  /* "Oakland, MN" is the heading; the picker says "Oakland". Matched without the state. */
  assert.match(rows.find((r) => r.location === "Oakland, MN").locationId, /^[A-Z0-9]{20}$/);
  for (const r of rows) assert.ok(Math.abs(r.futuresPrice - (r.cash - r.basis) * 100) < 1, r.raw);
  assert.deepEqual(contractMonth("Dec 2026"), { code: "Z", year: 2026, label: "Dec 2026" });
  assert.throws(() => nexus("<html></html>", "u"), NexusRefused);
});

test("both platforms are registered, fetched with a plain GET, read as html", () => {
  for (const p of ["newcoop", "nexus"]) {
    assert.ok(PLATFORMS.includes(p));
    assert.equal(typeof adapterFor(p), "function");
    assert.equal(wireOf(p), "html");
    assert.equal(methodOf(p), "GET");
  }
  /* newcoop.com answers a plain fetch with 403. The browser read that got past
     it went on 2026-12-22: a 403 is a no. Nexus answered the plain fetch. */
  assert.equal(transportOf("newcoop"), "fetch");
  assert.equal(transportOf("nexus"), "fetch");
});

test("a buyer's plant is a destination: its own town, never a coordinate", () => {
  const p = place("AGP Manning, IA", [{ src: "known", branch: "AGP MANNING, IA", city: "Charles City", state: "IA" }]);
  assert.equal(p.destination, true);
  assert.equal(p.city, "Manning");
  assert.ok(place("GOLDEN GRAIN, IA", []).skip, "a buyer with no town is not written");
  assert.ok(BUYER.test("Valero Charles City, IA"));
  assert.ok(!BUYER.test("Adams, MN"));
});

/* A location published although its rows on the saved capture do not check
   (2026-12-09, never drop an elevator), with the number of its rows refused.
   AGP Mason City on Five Star's Oct 1 board: a past "Sept 2026" soybean row and
   an "Oct 2026." row, both implying 1284c, 7c off the nearest quote. */
const NO_BID_ON_CAPTURE = { "fivestar-agpmasoncity": 2 };

test("sources/ holds exactly what the generator produces, and every one publishes from its capture", () => {
  const { manifests, skipped } = build();
  const onDisk = readdirSync(join(ROOT, "sources")).filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(readFileSync(join(ROOT, "sources", f), "utf8")))
    .filter((m) => ["newcoop", "nexus", "landus", "cpicoop", "fivestar"].includes(m.platform));
  assert.deepEqual(onDisk.map((m) => m.id).sort(), manifests.map((x) => x.manifest.id).sort(),
    "sources/ is out of step: run node scripts/own-board-manifests.mjs --write");
  const fixtureOf = { newcoop: NC, nexus: NX, cpicoop: readFileSync(join(ROOT, "fixtures/cpicoop-bids-2026-10-02.html"), "utf8"),
    fivestar: readFileSync(join(ROOT, "fixtures/fivestar-bids-2026-10-01.html"), "utf8") };
  for (const x of manifests) {
    const m = x.manifest;
    if (m.platform === "landus") {               // one captured location; see the Landus tests
      assert.deepEqual(JSON.parse(readFileSync(join(ROOT, "sources", `${m.id}.json`), "utf8")), m, `${m.id} differs on disk`);
      assert.deepEqual(validateSource(m), [], m.id);
      continue;
    }
    assert.deepEqual(JSON.parse(readFileSync(join(ROOT, "sources", `${m.id}.json`), "utf8")), m, `${m.id} differs on disk`);
    assert.deepEqual(validateSource(m), [], m.id);
    if (m.lat == null) assert.equal(m.lon, null);
    if (NO_BID_ON_CAPTURE[m.id]) {
      /* published, and on this capture it posts nothing that checks: the poller reports it as posting no bid */
      const ex = adapterFor(m.platform, { contracts: TONIGHT });
      const refused = ex(fixtureOf[m.platform], m.url).unreconciled.filter((u) => u.location === m.location);
      assert.equal(refused.length, NO_BID_ON_CAPTURE[m.id], `${m.id}: ${JSON.stringify(refused)}`);
      for (const u of refused) assert.match(u.why, /nearest quoted soybeans contract/, m.id);
      assert.throws(() => buildFile(fixtureOf[m.platform], { now: new Date("2026-10-02T02:00:00Z"), sourceUrl: m.url, source: toConfig(m),
        extract: adapterFor(m.platform, { contracts: TONIGHT }) }), /none for location/, m.id);
      continue;
    }
    const b = buildFile(fixtureOf[m.platform], { now: new Date("2026-10-02T02:00:00Z"), sourceUrl: m.url, source: toConfig(m), extract: adapterFor(m.platform, m.platform === "fivestar" ? { contracts: TONIGHT } : undefined) });
    assert.ok(b.file.count > 0, m.id);
    assert.equal((b.file.withheld ?? []).length, 0, `${m.id} withheld rows`);
  }
  assert.ok(manifests.length >= 150);
  /* Nothing is left out (2026-12-09, never drop an elevator). */
  assert.deepEqual(skipped.map((s) => s.tag), []);
});

/* ---------------- Landus ---------------- */
import { extract as landus, bidsUrl as landusUrl, VERIFIED_BY as LANDUS_VERIFIED, LandusRefused } from "../lib/adapters/landus.mjs";

/* TONIGHT'S QUOTES, NOT A GUESS. The committed agricharts-quotes-* pages are from
   September and would refuse every row, which is the guard working. These are
   the futures NEW Cooperative printed on its own board in the same hour
   (fixtures/newcoop-cashbids-2026-10-02.html: "499-0", "513-4", "524-4",
   "515-2", "1277-0", "1293-2", "1303-2", "1318-0", "1250-0"), in the shape the
   shared quote pages produce. */
const TONIGHT = [
  ["ZCZ26", 499], ["ZCH27", 513.5], ["ZCN27", 524.5], ["ZCZ27", 515.25],
  ["ZSX26", 1277], ["ZSF27", 1293.25], ["ZSH27", 1303.25], ["ZSN27", 1318], ["ZSX27", 1250],
].map(([symbol, lastCents]) => ({ symbol, lastCents, priced: true, root: symbol.slice(0, 2), grain: symbol.startsWith("ZC") ? "corn" : "soybeans" }));
const LANDUS_109 = readFileSync(join(ROOT, "fixtures/landus-cashbids-109-2026-10-02.json"), "utf8");

test("Landus at Adair: every row fits the contract it names within 5c, and is stamped", () => {
  const rows = landus(LANDUS_109, landusUrl(109), { contracts: TONIGHT });
  assert.equal(rows.length, 12);
  for (const r of rows) {
    assert.equal(r.verifiedBy, LANDUS_VERIFIED);
    assert.equal(r.locationId, "109");
    assert.equal(r.futuresPrice, null, "no futures price is printed, so none is published");
  }
  assert.deepEqual([rows[0].commodity, rows[0].delivery, rows[0].cash, rows[0].basis, rows[0].futures], ["Corn", "By 10/15/26", 4.54, -0.45, "ZCZ26"]);
});

test("Landus without quotes, or with stale ones, is refused rather than proved by its own subtraction", () => {
  assert.throws(() => landus(LANDUS_109, landusUrl(109), null), LandusRefused);
  const stale = TONIGHT.map((c) => ({ ...c, lastCents: c.lastCents + 40 }));
  assert.throws(() => landus(LANDUS_109, landusUrl(109), { contracts: stale }), /do not fit/);
  assert.throws(() => landus(LANDUS_109, "https://www.landus.ag/api/cash-bids", { contracts: TONIGHT }), /no location number/);
});

test("Landus's manifest for Adair publishes through the guards on tonight's quotes", () => {
  const m = build().manifests.find((x) => x.manifest.id === "landus-adair").manifest;
  assert.equal(m.identityAlternative, LANDUS_VERIFIED);
  /* A plain request since 2026-12-21: a 429 is a no for that run, and no
     browser page load is used to get past it. */
  assert.equal(m.enabled, true);
  assert.equal(m.browserPage, undefined);
  assert.match(m.note, /429/);
  assert.match(m.note, /a 429 is taken as a no for that run/);
  assert.deepEqual(validateSource(m), []);
  const b = buildFile(LANDUS_109, { now: new Date("2026-10-02T02:30:00Z"), sourceUrl: m.url, source: toConfig(m),
    extract: (h, u) => landus(h, u, { contracts: TONIGHT }) });
  assert.equal(b.file.count, 12);
});

/* ---------------- Cooperative Producers, Inc. ---------------- */
import { extract as cpicoop, CpiRefused } from "../lib/adapters/cpicoop.mjs";

test("CPI: 27 locations by their own slugs, futures in ticks, every row within a cent", () => {
  const rows = cpicoop(readFileSync(join(ROOT, "fixtures/cpicoop-bids-2026-10-02.html"), "utf8"), "u");
  assert.equal(new Set(rows.map((r) => r.locationId)).size, 27);
  assert.equal(rows.length, 145);
  const ax = rows.find((r) => r.locationId === "axtell" && /^Corn/.test(r.commodity));
  assert.deepEqual([ax.delivery, ax.basis, ax.futuresPrice, ax.cash, ax.futures], ["Oct 2026", -0.32, 498.75, 4.67, "ZCZ26"]);
  for (const r of rows) assert.ok(Math.abs(r.futuresPrice - (r.cash - r.basis) * 100) < 1, r.raw);
  assert.throws(() => cpicoop("<html></html>", "u"), CpiRefused);
});

/* ---------------- ZIP-table pins (2026-10-02) ---------------- */
import { zipCentroid } from "../scripts/own-board-manifests.mjs";

test("a ZIP-table pin is taken only from the ZIP table, for the same town, at town precision", () => {
  const ax = zipCentroid("cpicoop-axtell", "Axtell");
  assert.deepEqual(ax && [ax.precision, ax.via], ["town", "zip"]);
  assert.equal(zipCentroid("cpicoop-axtell", "Bladen"), null, "a different town is not this town's pin");
  /* An entry that only echoes a manifest's own earlier coordinate is not evidence. */
  assert.equal(zipCentroid("nexus-adamsmn", "Adams"), null, "a source-file echo is not the ZIP table");
  assert.equal(zipCentroid("no-such-id", "Axtell"), null);
});

test("every ZIP-pinned manifest says so, and none is a buyer's plant", () => {
  const all = readdirSync(join(ROOT, "sources")).filter((f) => /^(landus|cpicoop|newcoop|nexus)-/.test(f))
    .map((f) => JSON.parse(readFileSync(join(ROOT, "sources", f), "utf8")));
  const zipped = all.filter((m) => /ZIP-table centroid/.test(m.note));
  assert.ok(zipped.length >= 60, `${zipped.length} ZIP-pinned`);
  for (const m of zipped) {
    assert.equal(m.latPrecision, "town", m.id);
    assert.ok(m.lat != null && m.lon != null, m.id);
    assert.doesNotMatch(m.note, /DESTINATION|NO COORDINATE/, m.id);
  }
});

/* ---------------- Five Star Cooperative ---------------- */
import { extract as fivestar, parseTable as fivestarTable, VERIFIED_BY as FIVESTAR_VERIFIED, FiveStarRefused } from "../lib/adapters/fivestar.mjs";
const FS = readFileSync(join(ROOT, "fixtures/fivestar-bids-2026-10-01.html"), "utf8");

test("Five Star: the board agrees with itself to the cent, and rows publish only once they fit a quote", () => {
  const all = fivestarTable(FS);
  assert.equal(new Set(all.map((r) => r.locationId)).size, 22);
  const ionia = all.find((r) => r.location === "Ionia" && r.commodity === "Corn");
  assert.deepEqual([ionia.delivery, ionia.cash, ionia.basis, ionia.locationId], ["By Oct 2", 4.53, -0.49, "7TZJ7E2012ZHMUBKRLVJ"]);
  /* Overnight quotes against a 1:15 PM board: corn sits within 3c (502 vs ZCZ26 499),
     soybeans 7c out (1284 vs ZSX26 1277). The corn publishes; the soybean rows are
     refused one by one as a minority, never the whole board, and say why. */
  const rows = fivestar(FS, "u", { contracts: TONIGHT });
  assert.ok(rows.length > 150);
  for (const r of rows) { assert.equal(r.verifiedBy, FIVESTAR_VERIFIED); assert.equal(r.futuresPrice, null); }
  assert.ok(rows.unreconciled.length > 0 && rows.unreconciled.every((u) => /Soybeans/.test(u.commodity)));
  assert.ok(rows.some((r) => r.commodity === "Corn"));
  /* Deferred soybeans (Jan 1300c vs ZSF27 1293.25, 6.75c) and nearby (1284c vs ZSX26 1277, 7c) are both
     refused here; only soybean rows within 5c of some quoted soybean contract survive. */
  for (const r of rows.filter((x) => x.commodity === "Soybeans"))
    assert.ok(TONIGHT.some((c) => c.root === "ZS" && Math.abs(c.lastCents - r.impliedFuturesCents) <= 5), r.raw);
});

test("Five Star refuses without quotes, and refuses a basis read in the wrong units", () => {
  assert.throws(() => fivestar(FS, "u"), FiveStarRefused);
  assert.throws(() => fivestar("<html></html>", "u", { contracts: TONIGHT }), FiveStarRefused);
  /* Basis read as cents instead of dollars: every implied future lands hundreds of cents out. */
  const wrong = FS.replace(/<td([^>]*)>(-?0\.\d+)<\/td>/g, (m, a, v) => `<td${a}>${(Number(v) * 100).toFixed(0)}</td>`);
  assert.throws(() => fivestar(wrong, "u", { contracts: TONIGHT }), FiveStarRefused);
});

/* 2026-10-18: one synced directory row, NEW Cooperative "Morton Mills" at
   Villisca, IL with Iowa's ZIP 50864, made "Villisca" two-state and dropped a
   real Iowa yard. A row whose ZIP is in another state places nothing. */
import { zipContradicts, evidence as ownEvidence } from "../scripts/own-board-manifests.mjs";
test("a directory row whose own ZIP is in another state is not evidence", () => {
  assert.equal(zipContradicts({ zip: "50864", state: "IL" }), true);
  assert.equal(zipContradicts({ zip: "50864", state: "IA" }), false);
  assert.equal(zipContradicts({ zip: null, state: "IL" }), false, "no ZIP: kept");
  assert.equal(zipContradicts({ zip: "00000", state: "IL" }), false, "a ZIP the table lacks: kept");
  const ev = ownEvidence(["NEW Cooperative, Inc."]);
  assert.ok(!ev.some((r) => r.branch === "Morton Mills" && r.state === "IL"));
  const p = place("Villisca", ev);
  assert.equal(p.state, "IA");
  assert.equal(p.city, "Villisca");
});

/* THE REAL CASE, 2026-10-27: CPI's board prints "Juniata" and the federal licence
   list files the same Adams County yard as "Junita, NE". The respelling is one
   declared row, matched on spelling, state and county, and only for a registry row. */
test("a misspelled licence row is read as the town it names, and nothing else is", () => {
  const map = { Junita: { city: "Juniata", state: "NE", county: "Adams" } };
  const reg = { src: "registry (registry-wcmd)", branch: null, city: "Junita", state: "NE", county: "Adams", zip: null, phone: null };
  const [fixed] = respelled([reg], map);
  assert.equal(fixed.city, "Juniata");
  assert.match(fixed.src, /filed as "Junita"/);
  assert.equal(place("Juniata", [fixed]).city, "Juniata");
  assert.ok(place("Juniata", [reg]).skip, "without the respelling the label stays unplaced");
  assert.equal(respelled([{ ...reg, state: "KS" }], map)[0].city, "Junita", "another state is not this yard");
  assert.equal(respelled([{ ...reg, county: "Clay" }], map)[0].city, "Junita", "another county is not this yard");
  assert.equal(respelled([{ ...reg, src: "roster" }], map)[0].city, "Junita", "only licence rows are respelled");
  const m = build().manifests.map((x) => x.manifest).find((x) => x.id === "cpicoop-juniata");
  assert.ok(m, "cpicoop-juniata is generated");
  assert.equal(m.location, "Juniata");
  // no coordinate is invented: either none, or the ZIP-table town centroid, said so in the note (geocodes/places.json
  // gained Juniata on Oct 27; the generator now uses it at town precision)
  if (m.lat !== null) {
    assert.match(m.note, /ZIP-table centroid of Juniata, NE.*town precision/s, "a coordinate names where it came from");
    assert.ok(Math.abs(m.lat - 40.5867) < 0.01 && Math.abs(m.lon + 98.515) < 0.01, "Juniata's own centroid, not another town's");
  }
});

test("the twelve labels refused until 2026-12-09 are published, each saying how it was placed", () => {
  const { manifests } = build();
  const by = (id) => manifests.find((x) => x.manifest.id === id)?.manifest;
  const want = {
    "cpicoop-agpdavidcity": ["NE", "David City", "AGP David City"], "cpicoop-agphastings": ["NE", "Hastings", "AGP Hastings"],
    "fivestar-agpmasoncity": ["IA", "Mason City", "AGP Mason City"], "fivestar-ggemasoncity": ["IA", "Mason City", "GGE Mason City"],
    "fivestar-valerocharlescity": ["IA", "Charles City", "Valero Charles City"],
    "fivestar-shellrocksoyprocessing": ["IA", "Shell Rock", "Shell Rock Soy Processing"],
    "nexus-goldengrainia": ["IA", "Mason City", "Golden Grain Energy"],
    /* nothing places these: the operator's state, no town, no pin */
    "fivestar-reicksviewmilling": ["IA", null, "Reicks View Milling"], "fivestar-christensenfarmsfc": ["IA", null, "Christensen Farms FC"],
    "cpicoop-hayland": ["NE", null, undefined], "cpicoop-lewis": ["NE", null, undefined],
  };
  for (const [id, [state, town, buyer]] of Object.entries(want)) {
    const m = by(id);
    assert.ok(m, `${id} is not published`);
    assert.deepEqual([m.state, m.town, m.deliveryPoint], [state, town, buyer], id);
    assert.ok(m.placedBy, id);
    if (buyer) assert.equal(m.lat, null, `${id}: a buyer's plant takes no pin`);
    if (town === null) assert.equal(m.needsTown, true, id);
  }
  /* CPI's own rows are all Nebraska: Lewis, Kansas (another firm's town, 150 miles off) is not taken */
  assert.match(by("cpicoop-lewis").stateDerivedBy, /own rows are in NE/);
  /* Landus's own list puts Mcleansboro in Illinois: published there, at the town's one ZIP centre */
  const mc = by("landus-mcleansboro");
  assert.deepEqual([mc.state, mc.zip, mc.latPrecision], ["IL", "62859", "town"]);
});

test("a Landus pin that is the centre of a one-ZIP town carries that ZIP, whichever route placed it (Mcleansboro, 2026-12-09)", () => {
  /* After #52 the coordinate came from geocodes/places.json and skipped the
     branch that set the ZIP: 13 Landus manifests, Mcleansboro, IL among them,
     published a ZIP-table centre with zip null. No licence row has a ZIP for
     them; the ZIP table is the same evidence as the coordinate. */
  const { manifests } = build();
  let checked = 0;
  for (const { manifest: m } of manifests) {
    if (m.platform !== "landus" || m.latPrecision !== "town" || m.lat == null) continue;
    const zs = townZips(m.location, m.state), c = zipCoord(zs);
    if (!c || Math.abs(c.lat - m.lat) > 1e-3 || Math.abs(c.lon - m.lon) > 1e-3) continue;
    checked++;
    assert.equal(m.zip, zs[0], `${m.id}: its pin is the centre of ${zs[0]} and the manifest does not say so`);
  }
  assert.ok(checked >= 13, `only ${checked} Landus pins were at a one-ZIP centre`);
});

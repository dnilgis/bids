/* The sweep, on the four boards it has already been proved against.
 *
 * This script writes source manifests on the runner — hundreds of them — so
 * every part of it that decides WHAT goes in a file is tested here against the
 * captured boards and the directory the ids were built from by hand.
 *
 * THE MOST IMPORTANT TEST IN THIS FILE is the one that says the sweep produces
 * the SAME source ids as the 23 manifests already live. If it produced
 * `kokomograincom-amboy` instead of `kokomograin-amboy`, nothing would break,
 * nothing would error, and the repository would quietly acquire a second copy
 * of every elevator it already reads.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import {
  mobileCandidates, operatorFrom, websiteFrom, operatorSlug, slug, joinDirectory,
  phoneOf, manifestFor, agrichartsHosts, parseArgs, hostsFor, main, resolveHostsPath,
  describeHostsError, IO, cashgridCandidates, boardCandidates, verdictFor, rank, kindOf,
  captureName, readBoard, BOARD_KINDS,
} from "../scripts/agricharts-sweep.mjs";
import { validateSource } from "../lib/sources.mjs";
import { VERIFIED_BY } from "../lib/adapters/agricharts.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const read = (p) => readFileSync(join(ROOT, p), "utf8");
const KNOWN = JSON.parse(read("data/known-elevators.json")).elevators;

/* ── where a board might live ────────────────────────────────────────────── */

test("both measured hostname forms are tried", () => {
  const c = mobileCandidates("https://thefarmerselevator.com/");
  // The Farmers Elevator is served at mobile.<vanity>; Legacy Farmers at
  // <sub>.mobile.agricharts.com. Neither form implies the other.
  assert.ok(c.includes("https://mobile.thefarmerselevator.com/cash/prices.php"));
  assert.ok(c.includes("https://thefarmerselevator.mobile.agricharts.com/cash/prices.php"));
});

test("a host already on agricharts.com needs no guessing", () => {
  assert.deepEqual(mobileCandidates("https://laboltfarmersgrain456.agricharts.com/"),
    ["https://laboltfarmersgrain456.mobile.agricharts.com/cash/prices.php"]);
});

test("www is stripped and a hyphenated label is tried both ways", () => {
  const c = mobileCandidates("https://www.pce-coops.com/");
  assert.ok(c.includes("https://mobile.pce-coops.com/cash/prices.php"));
  assert.ok(c.includes("https://pce-coops.mobile.agricharts.com/cash/prices.php"));
  // pce-coops.agricharts.com is real, and so is agland for ag-land.com; one
  // request each settles which spelling this operator uses.
  assert.ok(c.includes("https://pcecoops.mobile.agricharts.com/cash/prices.php"));
});

test("a junk url produces no requests at all", () => {
  assert.deepEqual(mobileCandidates("not a url"), []);
  assert.deepEqual(mobileCandidates(""), []);
});

test("candidates are deduplicated, because each one is a request", () => {
  const c = mobileCandidates("https://acoop2.com/");
  assert.equal(new Set(c).size, c.length);
});

/* ── reading who they are off their own page ─────────────────────────────── */

const BOARDS = {
  "agricharts-kokomograin.html":        ["Kokomo Grain", "https://www.kokomograin.com/"],
  "agricharts-legacyfarmers.html":      ["Legacy Farmers Cooperative", "https://www.legacyfarmers.com/"],
  "agricharts-wheatfieldgrain.html":    ["Wheatfield Grain", "https://www.wheatfieldgrain.com/"],
  "agricharts-thefarmerselevator.html": ["The Farmers Elevator Grain & Supply Assn.", "https://www.thefarmerselevator.com/"],
  "agricharts-kellergrain.html":        ["Keller Grain & Feed Inc.", "https://www.kellergrain.com/"],
};

for (const [f, [operator, website]] of Object.entries(BOARDS)) {
  test(`${f}: the operator and their own website come off the page`, () => {
    const html = read(`fixtures/${f}`);
    assert.equal(operatorFrom(html), operator);
    assert.equal(websiteFrom(html), website);
  });
}

test("a page whose title says nothing yields no operator, rather than a bad one", () => {
  assert.equal(operatorFrom("<html><title>Cash Prices</title></html>"), null);
  assert.equal(operatorFrom("<html></html>"), null);
});

test("no main-website link falls back to the site we came from", () => {
  assert.equal(websiteFrom("<html></html>", "https://acoop2.com/"), "https://acoop2.com/");
  assert.equal(websiteFrom("<html></html>"), null);
});

/* ── THE IDS HAVE TO BE THE ONES ALREADY IN sources/ ─────────────────────── */

/* A sweep that names Amboy `kokomograincom-amboy` breaks nothing, errors on
 * nothing, and silently gives the repository a second copy of every elevator it
 * already reads — two files, two pins, two prices for one yard. */
test("the sweep would rebuild the ids of the manifests already live", () => {
  const live = readdirSync(join(ROOT, "sources"))
    .filter((f) => /^(kokomograin|legacyfarmers|wheatfieldgrain|thefarmerselevator)-/.test(f));
  assert.ok(live.length >= 20, `expected the live AgriCharts manifests, found ${live.length}`);
  for (const f of live) {
    const m = JSON.parse(read(`sources/${f}`));
    /* a listing-only record (2026-12-23) has no url: the board it was read from */
    const url = m.url ?? manifestAsRead(m.id).url;
    const id = `${operatorSlug(url)}-${slug(m.location)}`;
    assert.equal(id, m.id, `${f} would be rewritten as ${id}`);
  }
});

test("operatorSlug on both hostname forms", () => {
  assert.equal(operatorSlug("https://kokomograin.mobile.agricharts.com/cash/prices.php"), "kokomograin");
  assert.equal(operatorSlug("https://mobile.thefarmerselevator.com/cash/prices.php"), "thefarmerselevator");
  assert.equal(operatorSlug("nonsense"), null);
});

/* ── the directory join ──────────────────────────────────────────────────── */

test("a branch on the board finds its town in the directory", () => {
  const d = joinDirectory(KNOWN, "Kokomo Grain", "Amboy");
  assert.ok(d, "Kokomo Grain / Amboy is in data/known-elevators.json");
  assert.equal(d.city, "Amboy");
  assert.equal(d.state, "IN");
  assert.equal(d.zip, "46911");
});

/* A LOCATION WITH NO DIRECTORY ENTRY GETS NO MANIFEST, and that is the rule
 * this test exists to keep. There is no honest town for it, so it waits.
 * Rule 1.
 *
 * THE LABELS ARE MADE UP, ON PURPOSE. This used to pin Paw Paw and East
 * Findlay, two towns the directory happened not to carry on the day it was
 * written. The 2026-09-22 roster rebuild added East Findlay, and the test went
 * red on a town the directory had legitimately learned, not on a broken rule.
 * The rule is about a label with no row, so the label is one no row can have,
 * and the operators are ones the directory does carry so that the operator
 * half of the join is exercised too. */
test("a location the directory does not carry returns nothing", () => {
  for (const op of ["Wheatfield Grain", "Legacy Farmers Cooperative", "Kokomo Grain"]) {
    assert.ok(KNOWN.some((k) => joinDirectory([k], op, k.city)),
              `${op} must be in the directory or this test proves nothing`);
    assert.equal(joinDirectory(KNOWN, op, "Zzyzx Nowhere Junction"), null, op);
  }
  assert.equal(joinDirectory(KNOWN, "Kokomo Grain", ""), null);
});

/* A ROW WITH NO BRANCH IS NAMED BY ITS TOWN. data/known-elevators.json lost
 * `branch` on 970 of 2,493 rows in the 2026-09-22 rebuild; joinDirectory handed
 * those back branchless, manifestFor wrote `location: undefined`, validateSource
 * refused "missing location", and the sweep planned 126 manifests where it had
 * planned 253. */
test("a directory row with no branch is named by its town, and one with a branch keeps it", () => {
  const bare = { facility: "Kokomo Grain Co.", city: "Amboy", state: "IN", zip: "46911" };
  const d = joinDirectory([bare], "Kokomo Grain", "Amboy");
  assert.equal(d.branch, "Amboy");
  assert.equal(bare.branch, undefined, "the directory row itself is not rewritten");
  const m = manifestFor({ id: "kokomograin-amboy", operator: "Kokomo Grain Co.", website: "https://x/",
    url: "https://x/cash/prices.php", loc: LOC, dir: d, zipCoord: null });
  assert.equal(m.location, "Amboy");
  assert.deepEqual(validateSource(m, new Set()), []);
  const kept = joinDirectory([{ ...bare, branch: "AMB-1", city: "Amboy" }], "Kokomo Grain", "Amboy");
  assert.equal(kept.branch, "AMB-1");
  /* Nothing to name it by is still nothing. */
  assert.equal(joinDirectory([{ facility: "Kokomo Grain Co.", state: "IN" }], "Kokomo Grain", null,
                             { soleLocation: true })?.branch ?? null, null);
  /* and the board-driven path, end to end, on a directory with no branch at all */
  const html = read("fixtures/agricharts-kokomograin.html");
  const url = "https://kokomograin.mobile.agricharts.com/cash/prices.php";
  const rows = extract(html, url, { contracts: CONTRACTS });
  const noBranch = KNOWN.map(({ branch, ...rest }) => rest);
  const plan = planBoard({ html, url, site: url, rows, known: noBranch, byZip: ZIPS, existingIds: new Set() });
  assert.ok(plan.write.length > 0, "a branchless directory must still place a board by town");
  for (const w of plan.write) assert.equal(w.id, `kokomograin-${slug(w.json.location)}`);
});

test("the join never crosses operators", () => {
  // "Amboy" is a branch of Kokomo Grain. Asking for another company's Amboy
  // must not hand back Kokomo's row with Kokomo's phone number on it.
  assert.equal(joinDirectory(KNOWN, "Some Other Elevator Co", "Amboy"), null);
});

test("phone numbers come out in one shape, or not at all", () => {
  assert.equal(phoneOf("(765) 555-0112"), "17655550112");
  assert.equal(phoneOf("765-555-0112"), "17655550112");
  assert.equal(phoneOf("17655550112"), "17655550112");
  assert.equal(phoneOf("N/A"), null);
  assert.equal(phoneOf(null), null);
});

/* ── the manifest it would write ─────────────────────────────────────────── */

const LOC = { locationId: "20018", label: "Amboy", rows: 12,
              commodities: new Set(["Corn", "Soybeans", "Wheat"]) };
const DIR = joinDirectory(KNOWN, "Kokomo Grain", "Amboy");

test("a written manifest passes the same validation the loader applies", () => {
  const m = manifestFor({ id: "kokomograin-amboy", operator: "Kokomo Grain Co.",
    website: "https://www.kokomograin.com/", url: "https://kokomograin.mobile.agricharts.com/cash/prices.php",
    loc: LOC, dir: DIR, zipCoord: { lat: 40.6105, lon: -85.9497 } });
  assert.deepEqual(validateSource(m, new Set()), []);
  assert.equal(m.platform, "agricharts");
  assert.equal(m.identityAlternative, VERIFIED_BY);
  assert.equal(m.locationId, "20018");
  assert.equal(m.latPrecision, "town");
  assert.equal(m.address, null, "no street address exists in the directory; none is invented");
});

test("a manifest with no coordinate says so, and says how to get one", () => {
  const m = manifestFor({ id: "x-y", operator: "Kokomo Grain Co.", website: "https://x/",
    url: "https://x/cash/prices.php", loc: LOC, dir: DIR, zipCoord: null });
  assert.equal(m.lat, null);
  assert.equal(m.lon, null);
  assert.equal("latPrecision" in m, false, "half a claim is worse than none");
  assert.match(m._pending, /geocode fill/);
  assert.deepEqual(validateSource(m, new Set()), []);
});

/* Winamac trades NGMO Waxy, which no default band matches. Without a band that
   source publishes nothing and refuses; with one it publishes seven rows. */
test("a commodity outside the default bands gets one", () => {
  const waxy = manifestFor({ id: "x-y", operator: "Kokomo Grain Co.", website: "https://x/",
    url: "https://x/cash/prices.php", dir: DIR, zipCoord: null,
    loc: { ...LOC, commodities: new Set(["NGMO Waxy"]) } });
  assert.ok(waxy.bands.waxy, "NGMO Waxy matches no default band");
  assert.deepEqual(waxy.bands.waxy, [2.0, 12.0]);
  const plain = manifestFor({ id: "x-y", operator: "K", website: "https://x/",
    url: "https://x/cash/prices.php", loc: LOC, dir: DIR, zipCoord: null });
  assert.equal(plain.bands.waxy, undefined, "and nothing else acquires one");
});

/* ── the host list ───────────────────────────────────────────────────────── */

test("the sweep's site list is the platform ledger's, not a copy", () => {
  const hosts = agrichartsHosts(JSON.parse(read("data/platforms.json")));
  assert.ok(hosts.length > 150, `expected ~211 AgriCharts sites, found ${hosts.length}`);
  for (const h of hosts) assert.match(h, /^https?:\/\//);
  assert.equal(new Set(hosts).size, hosts.length);
});

test("dry run is the default", () => {
  assert.equal(parseArgs([]).write, false);
  assert.equal(parseArgs(["--write"]).write, true);
  assert.equal(parseArgs(["--limit", "40", "--start", "10"]).limit, 40);
  assert.equal(parseArgs(["--limit", "40", "--start", "10"]).start, 10);
});

/* ── one whole board, planned end to end ─────────────────────────────────── */

/* Everything above tests a decision in isolation. This tests the function that
 * makes all of them together, on the four boards that are already live — so the
 * expected answer is known exactly: the same locations, the same ids, and the
 * same three that cannot be given a town. */
import { planBoard } from "../scripts/agricharts-sweep.mjs";
import { parseBoard, mergeQuotes, extract } from "../lib/adapters/agricharts.mjs";

const FIXDIR = join(ROOT, "fixtures");
const CONTRACTS = mergeQuotes(readdirSync(FIXDIR).filter((f) => /^agricharts-quotes-/.test(f))
  .map((f) => read(`fixtures/${f}`)));
const ZIPS = new Map(JSON.parse(read("geocodes/zip-candidates.json")).zips.map((z) => [z.zip, z]));

const PLANS = {
  "agricharts-kokomograin.html": {
    url: "https://kokomograin.mobile.agricharts.com/cash/prices.php", locations: 8 },
  "agricharts-legacyfarmers.html": {
    url: "https://legacyfarmers.mobile.agricharts.com/cash/prices.php", locations: 10 },
  "agricharts-wheatfieldgrain.html": {
    url: "https://wheatfieldgrain.mobile.agricharts.com/cash/prices.php", locations: 7 },
  "agricharts-thefarmerselevator.html": {
    url: "https://mobile.thefarmerselevator.com/cash/prices.php", locations: 1 },
};

/* WHAT IS PINNED AND WHAT IS DERIVED. `locations` is a property of the captured
 * fixture and cannot move. How many of them the directory can place is a
 * property of data/known-elevators.json, which a nightly job rewrites: this
 * used to pin "write 8, unmatched 2" and went red on 2026-09-22 when the
 * directory learned East Findlay and North Findlay. The expectation is now the
 * directory's own answer for each location, asked through joinDirectory one
 * label at a time, so the test checks that planBoard AGREES WITH THE JOIN
 * rather than what the join said in September. */
const planOf = (f, want, { known = KNOWN, existingIds = new Set() } = {}) => {
  const html = read(`fixtures/${f}`);
  const rows = extract(html, want.url, { contracts: CONTRACTS });
  const plan = planBoard({ html, url: want.url, site: want.url, rows, known, byZip: ZIPS, existingIds });
  const labels = new Map();
  for (const r of rows) if (!labels.has(r.locationId) || !labels.get(r.locationId)) labels.set(r.locationId, r.location);
  return { plan, rows, labels };
};
const placeable = (plan, known, labels) => [...labels.entries()].filter(([, label]) => {
  const d = joinDirectory(known, plan.operator, label, { soleLocation: labels.size === 1 });
  return d && d.state && d.branch;
}).map(([id]) => id);

for (const [f, want] of Object.entries(PLANS)) {
  test(`${f}: writes a manifest for every location the directory places and reports the rest`, () => {
    const { plan, labels } = planOf(f, want);
    assert.ok(plan.ok, plan.why);
    assert.equal(plan.locations, want.locations);
    const placed = placeable(plan, KNOWN, labels);
    assert.equal(plan.write.length + plan.skip.length, placed.length,
                 "every location the join places is written or skipped, none is lost");
    assert.equal(plan.skip.length, 0, `nothing exists yet: ${plan.skip.map((s) => s.why).join("; ")}`);
    assert.equal(plan.unmatched.length, want.locations - placed.length);
    assert.deepEqual(plan.unmatched.map((u) => String(u.locationId)).sort(),
                     [...labels.keys()].filter((id) => !placed.includes(id)).map(String).sort());
    for (const w of plan.write) assert.deepEqual(validateSource(w.json, new Set()), []);
  });

  /* A SECOND PASS WRITES NOTHING, on any state the repository can be in. Pass
     one is planned from an empty set; pass two is handed those ids plus every
     manifest that is really in sources/. It must write nothing and skip
     exactly what pass one wrote. (This used to assert that the live repository
     already held all of pass one, which is a claim about how far the sweep has
     got, not about the sweep: it went red the day the directory grew.) */
  test(`${f}: a second pass over the repository writes nothing`, () => {
    const live = new Set(readdirSync(join(ROOT, "sources")).map((x) => x.replace(/\.json$/, "")));
    const first = planOf(f, want).plan;
    const ids = first.write.map((w) => w.id);
    const second = planOf(f, want, { existingIds: new Set([...live, ...ids]) }).plan;
    assert.equal(second.write.length, 0, `would rewrite ${second.write.map((w) => w.id).join(", ")}`);
    assert.deepEqual(second.skip.map((s) => s.id).sort(), ids.sort());
    for (const s of second.skip) assert.match(s.why, /already exists/);
    /* and a manifest that IS live is never rewritten, whatever else is */
    const inLive = planOf(f, want, { existingIds: live }).plan;
    for (const w of inLive.write) assert.ok(!live.has(w.id), `${w.id} is live and would be rewritten`);
    assert.deepEqual(inLive.skip.map((s) => s.id).sort(), ids.filter((id) => live.has(id)).sort());
  });
}

test("a board whose operator the directory lacks reports every location, with what is needed to place it", () => {
  /* The report is what a person works from, so it is exercised on a directory
     that cannot place anything rather than on whichever towns happen to be
     missing this month. */
  for (const [f, want] of Object.entries(PLANS)) {
    const { plan: probe } = planOf(f, want);
    const without = KNOWN.filter((k) => !joinDirectory([k], probe.operator, k.city));
    const { plan } = planOf(f, want, { known: without });
    assert.equal(plan.write.length, 0, f);
    assert.equal(plan.unmatched.length, want.locations, f);
    for (const u of plan.unmatched) {
      assert.match(String(u.locationId), /^\d+$/);
      assert.ok(u.rows > 0);
      assert.match(u.url, /^https:\/\//);
    }
  }
});

/* ── a board that names no place at all ──────────────────────────────────── */

/* THIRTEEN OF THE 23 CAPTURES HAVE ONE LOCATION AND NO NAME FOR IT. Aurora
 * Elevator, Keller Grain, Offerle, Horse Heaven and the rest head their tables
 * with the COMMODITY and carry no location filter, so nothing on the page says
 * where they are. The board IS the operator, and the directory knows where the
 * operator is — but only when it knows of exactly one of them. */
test("a single-location board with no name is placed by its operator", () => {
  const d = joinDirectory(KNOWN, "Aurora Elevator", null, { soleLocation: true });
  assert.ok(d, "Aurora Elevator Inc. is one row in the directory");
  assert.equal(d.city, "Aurora");
  assert.equal(d.state, "IA");
});

test("and only when the board really has one location", () => {
  assert.equal(joinDirectory(KNOWN, "Aurora Elevator", null), null,
    "without soleLocation this must not fire — a 49-location board would take the first row");
});

/* TWO ROWS FOR ONE COMPANY IS NOT AN ANSWER. There is nothing on the page to
   choose between them, so it reports rather than picks. Rule 1. */
test("an operator with several rows is reported, not guessed at", () => {
  const d = joinDirectory(KNOWN, "Kokomo Grain", null, { soleLocation: true });
  assert.equal(d, null, "Kokomo Grain has nine branches; none of them is 'the' one");
});

test("a nameless location on a multi-location board is still reported", () => {
  const html = read("fixtures/agricharts-farmersco-operative.html");
  const rows = extract(html, "https://x/", { contracts: CONTRACTS });
  const plan = planBoard({ html, url: "https://x/", site: "https://x/", rows, known: KNOWN,
                           byZip: ZIPS, existingIds: new Set() });
  assert.equal(plan.write.length, 45, "45 of Dorchester's 49 are in the directory");
  assert.equal(plan.unmatched.length, 4);
  for (const w of plan.write) assert.deepEqual(validateSource(w.json, new Set()), []);
});

/* ────────────────────────────────────────────────────────────────────────
   THE HOSTS FILE IS READ THE WAY EVERY OTHER PROBE LIST IS READ

   --hosts used to require a WHOLE LINE to be a URL:

       .split(/\r?\n/).map((l) => l.trim()).filter((l) => /^https?:\/\/\S+$/.test(l))

   Measured 2026-09-03 against the eleven files in probe-lists/: that read
   ZERO urls out of barchart-sites.txt, bushel-candidates.txt,
   discover-candidates.txt and dtn-sites.txt, and 169 of 194 out of
   everything-unasked-20260829.txt. A sweep pointed at any of the first four
   would have reported "0 site(s)" and exited green, which is exactly the
   failure scripts/agricharts-probe.mjs already hit once and already fixed --
   so the fix is to use ITS reader, not a second copy of one.

   The one file both readers agreed on, national-2026-08-26.txt, went 477 to
   475. Both differences are the same two lines listed twice; nothing is lost.
   ──────────────────────────────────────────────────────────────────────── */
import { urlsFrom } from "../scripts/agricharts-probe.mjs";

test("a hosts file may annotate its lines", () => {
  const list = [
    "# AGRICHARTS OPERATORS WE DO NOT READ",
    "#",
    "https://heartlandcoop.com/          # 48 — Heartland Coop",
    "https://agtegra.com/                # 21 — Agtegra",
    "",
    "   https://farmerswin.com/   ",
  ].join("\n");
  assert.deepEqual(urlsFrom(list), [
    "https://heartlandcoop.com/", "https://agtegra.com/", "https://farmerswin.com/",
  ]);
});

test("a commented-out site is not asked", () => {
  assert.deepEqual(urlsFrom("# https://retired.example.com/\nhttps://live.example.com/"),
                   ["https://live.example.com/"]);
});

test("the same site twice is asked once", () => {
  assert.deepEqual(urlsFrom("https://a.example.com/\nhttps://a.example.com/"),
                   ["https://a.example.com/"]);
});

test("the shipped list resolves to the sites its own header claims", () => {
  /* THE HEADER IS PROSE AND PROSE GOES STALE. This is the check that the
     number written at the top is the number the sweep will actually ask. */
  const text = readFileSync(join(ROOT, "probe-lists/agricharts-uncovered-2026-09-03.txt"), "utf8");
  const claimed = Number(text.match(/^#\s*(\d+) sites,/m)[1]);
  assert.equal(urlsFrom(text).length, claimed);
});

test("every line of the shipped list is a site the sweep can build candidates for", () => {
  for (const u of urlsFrom(readFileSync(join(ROOT, "probe-lists/agricharts-uncovered-2026-09-03.txt"), "utf8"))) {
    assert.ok(mobileCandidates(u).length > 0, `no candidate for ${u}`);
  }
});

/* WHAT WILL THE SWEEP ACTUALLY ASK? Testing urlsFrom() on its own passes
   whether or not the sweep calls it -- the reader was never the broken part,
   the wiring was. hostsFor() is the seam, and these go through it. */
test("hostsFor reads an annotated file, comments and all", () => {
  const files = { "list.txt": "# a note\nhttps://a.example.com/   # 48 — A Co\nhttps://b.example.com/\n" };
  assert.deepEqual(
    hostsFor({ hosts: "list.txt", only: null, start: 0, limit: Infinity }, {}, (f) => files[f]),
    ["https://a.example.com/", "https://b.example.com/"]);
});

test("hostsFor falls back to platforms.json when no file is named", () => {
  const platforms = { sites: { "https://x.example.com": { platform: "agricharts" },
                               "https://y.example.com": { platform: "bushel" } } };
  assert.deepEqual(
    hostsFor({ hosts: null, only: null, start: 0, limit: Infinity }, platforms, () => { throw new Error("must not read"); }),
    ["https://x.example.com"]);
});

test("hostsFor still honours --only and --start/--limit on a file", () => {
  const files = { "l.txt": ["https://a.example.com/", "https://b.example.com/", "https://c.example.com/"].join("\n") };
  const read = (f) => files[f];
  assert.deepEqual(hostsFor({ hosts: "l.txt", only: ["b."], start: 0, limit: Infinity }, {}, read),
                   ["https://b.example.com/"]);
  assert.deepEqual(hostsFor({ hosts: "l.txt", only: null, start: 1, limit: 1 }, {}, read),
                   ["https://b.example.com/"]);
});

test("the sweep asks every site in the shipped list", () => {
  /* End to end through the real parseArgs, the real file, the real seam. */
  const cfg = parseArgs(["--hosts", "probe-lists/agricharts-uncovered-2026-09-03.txt"]);
  const got = hostsFor(cfg, {}, (f) => readFileSync(join(ROOT, f), "utf8"));
  const claimed = Number(read("probe-lists/agricharts-uncovered-2026-09-03.txt").match(/^#\s*(\d+) sites,/m)[1]);
  assert.equal(got.length, claimed);
  assert.ok(got.includes("https://heartlandcoop.com/"));
});

test("main asks the file it was given, not data/platforms.json", async () => {
  /* THE MUTATION THIS EXISTS FOR: main() reverting to agrichartsHosts() and
     ignoring --hosts altogether. Every hostsFor test still passes, the run
     goes green, and 211 sites nobody asked for get asked. main() prints its
     tally BEFORE it fetches a single quote page, so a fetcher that answers
     nothing is enough to read it. */
  const said = [];
  const log = console.log;
  console.log = (...a) => said.push(a.join(" "));
  let code;
  try {
    code = await main(["--hosts", "list.txt"], {
      readText: (f) => (f === "list.txt"
        ? "# note\nhttps://one.example.com/   # 3 — One\nhttps://two.example.com/\n"
        : readFileSync(join(ROOT, f), "utf8")),
      exists: (f) => f === "list.txt",
      listLists: () => ["list.txt"],
      get: async () => ({ ok: false, error: "no network in a test" }),
    });
  } finally { console.log = log; }
  assert.match(said[0], /AGRICHARTS SWEEP — 2 site\(s\)/);
  assert.equal(code, 1, "no quotes means no manifests, and that is a failure");
});

/* ────────────────────────────────────────────────────────────────────────
   WHAT SOMEBODY TYPES INTO THE BOX

   Run 91604425422, 2026-09-03. The hosts box got

       hosts = probe-lists/agricharts-uncovered-2026-09-03.txt

   which is character-for-character the line the instructions gave — label and
   value in one code span, which reads as "type this". The run refused and
   asked nothing, which is the right failure, but the instruction was mine and
   so was the failure. The label comes off in resolveHostsPath().
   ──────────────────────────────────────────────────────────────────────── */
const LISTS = ["agricharts-mobile.txt", "agricharts-uncovered-2026-09-03.txt"];
const onDisk = new Set(LISTS.map((f) => `probe-lists/${f}`));
const rhp = (v) => resolveHostsPath(v, (p) => onDisk.has(p), () => LISTS);

test("the label the instructions printed is not part of the path", () => {
  assert.equal(rhp("hosts = probe-lists/agricharts-uncovered-2026-09-03.txt").path,
               "probe-lists/agricharts-uncovered-2026-09-03.txt");
  assert.equal(rhp("hosts: probe-lists/agricharts-mobile.txt").path,
               "probe-lists/agricharts-mobile.txt");
  assert.equal(rhp("  host = probe-lists/agricharts-mobile.txt  ").path,
               "probe-lists/agricharts-mobile.txt");
});

test("a plain path still works, and so do quotes round it", () => {
  assert.equal(rhp("probe-lists/agricharts-mobile.txt").path, "probe-lists/agricharts-mobile.txt");
  assert.equal(rhp('"probe-lists/agricharts-mobile.txt"').path, "probe-lists/agricharts-mobile.txt");
  assert.equal(rhp("hosts = 'probe-lists/agricharts-mobile.txt'").path,
               "probe-lists/agricharts-mobile.txt");
});

test("the file name on its own is enough, with or without .txt", () => {
  /* "the list you sent me" is a name, not a path, and probe-lists/ is the only
     place these live. */
  assert.equal(rhp("agricharts-uncovered-2026-09-03.txt").path,
               "probe-lists/agricharts-uncovered-2026-09-03.txt");
  assert.equal(rhp("agricharts-mobile").path, "probe-lists/agricharts-mobile.txt");
});

test("a name that resolves to nothing is refused, not guessed at", () => {
  assert.equal(rhp("probe-lists/nope.txt").path, undefined);
  assert.equal(rhp("").path, undefined);
  assert.equal(rhp("   ").path, undefined);
});

test("the refusal names what would have satisfied it", () => {
  const { error } = rhp("hosts = probe-lists/typo.txt");
  const said = describeHostsError(error);
  assert.match(said, /hosts was "hosts = probe-lists\/typo\.txt"/, "it repeats what it got");
  assert.match(said, /probe-lists\/typo\.txt/, "it says what it tried");
  assert.match(said, /agricharts-uncovered-2026-09-03\.txt/, "it lists what is there");
  assert.match(said, /Nothing was asked/);
});

test("an empty box is told the difference between blank and wrong", () => {
  assert.match(describeHostsError(rhp("").error), /Leave it blank to sweep data\/platforms\.json/);
});

test("a hosts value that resolves to nothing stops the run", async () => {
  /* THE FAILURE THIS MUST NEVER HAVE: falling through to platforms.json and
     sweeping 211 sites that were not the ones asked for. */
  const said = [];
  const err = console.error, log = console.log;
  console.error = (...a) => said.push(a.join(" "));
  console.log = () => {};
  let code;
  try {
    code = await main(["--hosts", "hosts = nope.txt"], {
      readText: () => { throw new Error("must not read anything"); },
      exists: () => false,
      listLists: () => LISTS,
      get: async () => { throw new Error("must not ask anybody anything"); },
    });
  } finally { console.error = err; console.log = log; }
  assert.equal(code, 1);
  assert.match(said.join("\n"), /no such hosts file/);
});

test("the shipped list resolves from its bare name", () => {
  /* End to end against the real repository: this is the value a person is
     most likely to type. */
  const r = resolveHostsPath("agricharts-uncovered-2026-09-03", IO.exists, IO.listLists);
  assert.equal(r.path, "probe-lists/agricharts-uncovered-2026-09-03.txt");
  assert.ok(hostsFor({ hosts: r.path, only: null, start: 0, limit: Infinity }, {}, IO.readText).length > 0);
});

/* ────────────────────────────────────────────────────────────────────────
   THE THIRD URL SHAPE, AND SAYING WHAT HAPPENED

   Run 91606919069 asked 61 AgriCharts operators for a mobile board and found
   two. Measured afterwards: of the 211 sites data/platforms.json calls
   agricharts, our 84 sources come from SIXTEEN distinct mobile boards and only
   18 of the 211 have one we read. The mobile subdomain converts about 8.5% of
   the platform — 2 of 61 is that base rate, not a broken list.

   The other shape is /markets/cashgrid.php, and it is not a guess: it is the
   canonical AgriCharts URL in test/discover.test.mjs and there are twenty more
   in probe-lists/.

   And every one of those 59 sites printed the same line — "no mobile board
   (2 tried)" — which covers a dead host, a 403, a wrong path and a board in a
   shape we cannot parse. Four different next moves, reported identically.
   ──────────────────────────────────────────────────────────────────────── */

test("cashgridCandidates asks the platform host first, then the operator's own domain", () => {
  assert.deepEqual(cashgridCandidates("https://heartlandcoop.com/"), [
    "https://heartlandcoop.agricharts.com/markets/cashgrid.php",
    "https://heartlandcoop.com/markets/cashgrid.php",
    "https://www.heartlandcoop.com/markets/cashgrid.php",
  ]);
});

test("an agricharts host is already the answer and is not guessed at twice", () => {
  assert.deepEqual(cashgridCandidates("https://pce-coops.agricharts.com/anything"),
                   ["https://pce-coops.agricharts.com/markets/cashgrid.php"]);
});

test("a hyphenated label is tried flat too, as the mobile candidates are", () => {
  const c = cashgridCandidates("https://www.farmersco-operative.com/grain/grain-cash-bids");
  assert.ok(c.includes("https://farmersco-operative.agricharts.com/markets/cashgrid.php"),
            "the spelling probe-lists/everything-unasked-20260829.txt line 110 already carries");
  assert.ok(c.includes("https://farmerscooperative.agricharts.com/markets/cashgrid.php"));
});

test("a URL that will not parse yields no candidates rather than throwing", () => {
  assert.deepEqual(cashgridCandidates("not a url"), []);
  assert.deepEqual(cashgridCandidates(null), []);
});

test("boardCandidates puts the proven shape first", () => {
  const c = boardCandidates("https://heartlandcoop.com/");
  assert.equal(c[0], "https://mobile.heartlandcoop.com/cash/prices.php",
               "a mobile board is the shape already known to parse; ask for it first");
  assert.ok(c.includes("https://www.heartlandcoop.com/markets/cashgrid.php"));
  assert.equal(new Set(c).size, c.length, "no URL is asked twice");
});

test("verdictFor tells four kinds of nothing apart", () => {
  const v = (r) => verdictFor(r).why;
  assert.match(v({ ok: false, error: "TypeError: fetch failed" }), /^unreachable/);
  assert.equal(v({ ok: true, status: 403, body: "", bytes: 0 }), "HTTP 403");
  assert.equal(v({ ok: true, status: 404, body: "x", bytes: 1 }), "HTTP 404");
  assert.match(v({ ok: true, status: 200, bytes: 9000, body: "welcome to our co-op" }),
               /200 but no cash prices/);
  assert.match(v({ ok: true, status: 200, bytes: 9000, body: "<h1>Cash Prices</h1><table class='grid'>" }),
               /PRICES BUT NOT THE TABLE WE KNOW/);
});

test("only the shape the adapter parses counts as a board", () => {
  /* Accepting a page that merely mentions prices would hand parseBoard() a
     document it must refuse, turning a fetch problem into a parse problem and
     losing the fact that the fetch worked. */
  assert.equal(verdictFor({ ok: true, status: 200, bytes: 9000,
                            body: '<table class="cashprices"> cash price' }).board, true);
  assert.equal(verdictFor({ ok: true, status: 200, bytes: 9000,
                            body: "<h1>Cash Prices</h1>" }).board, false);
  assert.equal(verdictFor({ ok: true, status: 200, bytes: 200,
                            body: '<table class="cashprices">' }).board, false, "too small to be a board");
});

test("a site's one line is its most interesting candidate, not its last", () => {
  /* Four dead spellings and one 403 is a 403: that is the one with something
     behind it, and it is a different piece of work from a dead host. */
  const dead = "unreachable: getaddrinfo ENOTFOUND";
  assert.ok(rank("HTTP 403") > rank(dead));
  assert.ok(rank("200, PRICES BUT NOT THE TABLE WE KNOW") > rank("HTTP 403"));
  assert.ok(rank("HTTP 404") > rank("200 but no cash prices (900B)") === false
            || rank("HTTP 404") > rank(dead), "a live site outranks a dead one");
});

test("kindOf does not claim a board is a no-board verdict", () => {
  assert.match(kindOf("200, cashprices table"), /served the board/);
});

/* The seven quote pages, by root, read off the same fixtures the parser tests
   use. Without priced contracts main() refuses before it asks for a board, and
   the refusal is correct — so a test about boards has to satisfy it. */
const QUOTE_FIXTURE_FOR = (u) => {
  const root = /[?&]root=([A-Z]+)/.exec(u)?.[1];
  const byRoot = { ZC: "corn", ZS: "soybeans", ZW: "wheat-chicago", KE: "wheat-kc",
                   MW: "wheat-mpls", ZO: "oats", ZR: "rice" };
  const name = byRoot[root];
  return name ? readFileSync(join(ROOT, `fixtures/agricharts-quotes-${name}.html`), "utf8") : null;
};

test("main asks the cashgrid shape and says what each candidate did", async () => {
  /* END TO END. The fake network reproduces 91606919069's shape: no mobile
     board anywhere, and a cashgrid page that answers 403 — the case the old
     log could not distinguish from "there is nothing there". */
  const said = [];
  const log = console.log;
  console.log = (...a) => said.push(a.join(" "));
  const asked = [];
  try {
    await main(["--hosts", "l.txt"], {
      readText: (f) => (f === "l.txt" ? "https://heartlandcoop.com/\n" : readFileSync(join(ROOT, f), "utf8")),
      exists: (f) => f === "l.txt",
      listLists: () => ["l.txt"],
      get: async (u) => {
        asked.push(u);
        if (/cash\/prices\.php/.test(u)) return { ok: false, error: "getaddrinfo ENOTFOUND" };
        if (/cashgrid\.php/.test(u)) return { ok: true, status: 403, body: "", bytes: 0 };
        /* The real quote pages, so the run gets past its own "no CBOT quotes"
           refusal and reaches the boards this test is about. */
        const f = QUOTE_FIXTURE_FOR(u);
        return f ? { ok: true, status: 200, body: f, bytes: f.length }
                 : { ok: true, status: 200, body: "", bytes: 0 };
      },
    });
  } finally { console.log = log; }
  const out = said.join("\n");
  assert.ok(asked.some((u) => /markets\/cashgrid\.php/.test(u)), "it asked the cashgrid shape");
  assert.match(out, /HTTP 403/, "the log says 403, not 'no board (2 tried)'");
  assert.match(out, /heartlandcoop\.com\/markets\/cashgrid\.php/, "and names the URL that said it");
  assert.match(out, /answered 403 — a header question/, "and tallies it as work, not as absence");
});

test("the site's verdict is the interesting candidate even when a dead one comes after it", async () => {
  /* THE MUTATION THIS EXISTS FOR: taking the LAST candidate's verdict. Sites
     are asked in a fixed order and the informative answer is rarely last —
     heartlandcoop.com asks the bare domain before www, so a 403 on the first
     would be buried under an ENOTFOUND on the second and the run would tally
     it as "no host answered at all". That is the difference between a header
     problem worth an afternoon and a dead end. */
  const said = [];
  const log = console.log;
  console.log = (...a) => said.push(a.join(" "));
  try {
    await main(["--hosts", "l.txt"], {
      readText: (f) => (f === "l.txt" ? "https://example-coop.com/\n" : readFileSync(join(ROOT, f), "utf8")),
      exists: (f) => f === "l.txt",
      listLists: () => ["l.txt"],
      get: async (u) => {
        if (/^https:\/\/example-coop\.com\/markets\/cashgrid\.php$/.test(u))
          return { ok: true, status: 403, body: "", bytes: 0 };       // first cashgrid: interesting
        if (/cashgrid\.php|cash\/prices\.php/.test(u))
          return { ok: false, error: "getaddrinfo ENOTFOUND" };        // everything after: dead
        const f = QUOTE_FIXTURE_FOR(u);
        return f ? { ok: true, status: 200, body: f, bytes: f.length } : { ok: true, status: 200, body: "", bytes: 0 };
      },
    });
  } finally { console.log = log; }
  const out = said.join("\n");
  assert.match(out, /1\s+answered 403 — a header question/, out.slice(-600));
  assert.doesNotMatch(out, /1\s+no host answered at all/,
                      "the dead candidates that came after must not be the site's verdict");
});

/* ────────────────────────────────────────────────────────────────────────
   CAPTURING THE BOARDS WE CANNOT READ YET

   Run 91611899805, 61 sites, both URL shapes:

       47  served prices in a table we cannot parse yet
       10  answered 500
        2  answered 403 — a header question, not a missing board

   Not a header problem, not robots, not a missing board. Forty-seven sites
   serve a 200 with cash prices in it, mostly at
   <label>.agricharts.com/markets/cashgrid.php, in a table shape the adapter
   does not know. A parser gets written against bytes somebody received.
   ──────────────────────────────────────────────────────────────────────── */

test("--capture takes a directory, or defaults to fixtures, and eats no other flag", () => {
  assert.equal(parseArgs(["--capture"]).capture, "fixtures");
  assert.equal(parseArgs(["--capture", "debug/boards"]).capture, "debug/boards");
  const cfg = parseArgs(["--capture", "--hosts", "x.txt"]);
  assert.equal(cfg.capture, "fixtures");
  assert.equal(cfg.hosts, "x.txt", "--capture must not swallow the next flag");
  assert.equal(parseArgs([]).capture, null, "off unless asked for");
});

test("a capture is named for the operator and the prefix, and NOT for its shape", () => {
  /* WHAT THE PREFIX DOES AND DOES NOT MEAN. fixtures/agricharts-auroraelevator
     .html is already that operator's MOBILE board, so captures need a prefix of
     their own: two different documents under one name is how a parser ends up
     tested against the wrong evidence.

     The prefix is NOT a claim about the bytes. captureName takes operatorSlug
     (the host) and nothing else, so `cashgrid` here is a namespace, not a
     shape — the same name comes back for a /cash/prices.php capture as for a
     /markets/cashgrid.php one, which is measured below and is how
     agricharts-cashgrid-faasfeed.html (a mobile board) got its name. Anything
     that needs to know the shape must ask readBoard. */
  assert.equal(captureName("https://auroraelevator.agricharts.com/markets/cashgrid.php"),
               "agricharts-cashgrid-auroraelevator.html");
  assert.equal(captureName("https://www.uniontowncoop.com/markets/cashgrid.php"),
               "agricharts-cashgrid-uniontowncoop.html");
  assert.equal(captureName("not a url"), null);
  /* THE PATH IS NOT IN THE NAME, stated as a fact so nobody reads it back in. */
  assert.equal(captureName("https://uniontowncoop.agricharts.com/cash/prices.php"),
               captureName("https://uniontowncoop.agricharts.com/markets/cashgrid.php"),
               "the prefix survives a mobile path unchanged — it names a namespace, not a shape");
});

test("the same operator's two spellings capture to one name", () => {
  /* uniontowncoop answered on BOTH www.uniontowncoop.com and
     uniontowncoop.agricharts.com in run 91611899805. That is one board. */
  assert.equal(captureName("https://uniontowncoop.agricharts.com/markets/cashgrid.php"),
               captureName("https://www.uniontowncoop.com/markets/cashgrid.php"));
});

test("capture writes only the boards it could not parse, and only when asked", async () => {
  const dir = mkdtempSync(join(tmpdir(), "sweep-cap-"));
  const board = `<html><h1>Cash Prices</h1><table class="grid"><tr><td>Corn</td></tr></table>${"x".repeat(900)}</html>`;
  const io = {
    readText: (f) => (f === "l.txt" ? "https://example-coop.com/\n" : readFileSync(join(ROOT, f), "utf8")),
    exists: (f) => f === "l.txt",
    listLists: () => ["l.txt"],
    get: async (u) => {
      if (/example-coop\.agricharts\.com/.test(u))
        return { ok: true, status: 200, body: board, bytes: board.length };
      if (/cashgrid\.php|cash\/prices\.php/.test(u)) return { ok: true, status: 404, body: "", bytes: 0 };
      const f = QUOTE_FIXTURE_FOR(u);
      return f ? { ok: true, status: 200, body: f, bytes: f.length } : { ok: true, status: 200, body: "", bytes: 0 };
    },
  };
  const quiet = console.log; console.log = () => {};
  try {
    await main(["--hosts", "l.txt"], io);
    assert.equal(existsSync(join(ROOT, "fixtures/agricharts-cashgrid-examplecoop.html")), false,
                 "no --capture, no writing");
    await main(["--hosts", "l.txt", "--capture", dir], io);
  } finally { console.log = quiet; }
  const written = readdirSync(dir);
  assert.deepEqual(written, ["agricharts-cashgrid-examplecoop.html"]);
  assert.equal(readFileSync(join(dir, written[0]), "utf8"), board,
               "verbatim and unedited — a fixture is the bytes, not a summary of them");
  rmSync(dir, { recursive: true, force: true });
});

test("a fixture already on file is kept, and --refresh replaces it", async () => {
  /* A FIXTURE IS FROZEN EVIDENCE. Rewriting it every run turns a diff that
     means "the specimen moved" into noise nobody reads. */
  const dir = mkdtempSync(join(tmpdir(), "sweep-cap-"));
  const file = join(dir, "agricharts-cashgrid-examplecoop.html");
  writeFileSync(file, "OLD CAPTURE FROM AN EARLIER RUN");
  const board = `<html>Cash Prices<table class="grid">${"y".repeat(900)}</table></html>`;
  const io = {
    readText: (f) => (f === "l.txt" ? "https://example-coop.com/\n" : readFileSync(join(ROOT, f), "utf8")),
    exists: (f) => f === "l.txt",
    listLists: () => ["l.txt"],
    get: async (u) => {
      if (/example-coop\.agricharts\.com/.test(u))
        return { ok: true, status: 200, body: board, bytes: board.length };
      if (/cashgrid\.php|cash\/prices\.php/.test(u)) return { ok: true, status: 404, body: "", bytes: 0 };
      const f = QUOTE_FIXTURE_FOR(u);
      return f ? { ok: true, status: 200, body: f, bytes: f.length } : { ok: true, status: 200, body: "", bytes: 0 };
    },
  };
  const quiet = console.log; console.log = () => {};
  try {
    await main(["--hosts", "l.txt", "--capture", dir], io);
    assert.equal(readFileSync(file, "utf8"), "OLD CAPTURE FROM AN EARLIER RUN", "kept");
    await main(["--hosts", "l.txt", "--capture", dir, "--refresh"], io);
    assert.equal(readFileSync(file, "utf8"), board, "--refresh replaces it");
  } finally { console.log = quiet; }
  rmSync(dir, { recursive: true, force: true });
});

test("a board we CAN parse is never captured — it is not evidence of a gap", async () => {
  const dir = mkdtempSync(join(tmpdir(), "sweep-cap-"));
  const good = `<html>cash price<table class="cashprices">${"z".repeat(900)}</table></html>`;
  const quiet = console.log; console.log = () => {};
  try {
    await main(["--hosts", "l.txt", "--capture", dir], {
      readText: (f) => (f === "l.txt" ? "https://example-coop.com/\n" : readFileSync(join(ROOT, f), "utf8")),
      exists: (f) => f === "l.txt",
      listLists: () => ["l.txt"],
      get: async (u) => {
        if (/cash\/prices\.php/.test(u)) return { ok: true, status: 200, body: good, bytes: good.length };
        if (/cashgrid\.php/.test(u)) return { ok: true, status: 404, body: "", bytes: 0 };
        const f = QUOTE_FIXTURE_FOR(u);
        return f ? { ok: true, status: 200, body: f, bytes: f.length } : { ok: true, status: 200, body: "", bytes: 0 };
      },
    });
  } finally { console.log = quiet; }
  assert.deepEqual(readdirSync(dir), [], "it parsed, or refused to parse — either way it is not a capture");
  rmSync(dir, { recursive: true, force: true });
});

/* ────────────────────────────────────────────────────────────────────────
   ONE PLATFORM, TWO DOCUMENTS

   AgriCharts serves a MOBILE board and a CASHGRID, and the sweep only ever
   knew the first. Measured 2026-09-03 across the repo's own fixtures: 21 read
   as mobile, 45 as cashgrid. The 45 carry 506 locations — more elevators than
   this repository currently reads at all.
   ──────────────────────────────────────────────────────────────────────── */
import { VERIFIED_BY as CASHGRID_STAMP, extract as extractCashgrid, cashDecimals }
  from "../lib/adapters/agricharts-cashgrid.mjs";
import { buildFile, CASH_ROUNDING } from "../lib/board.mjs";
import { toConfig } from "../lib/sources.mjs";
import { manifestAsRead, AS_READ } from "./listed-agricharts.mjs";

const QUOTES = CONTRACTS;
const fix = (f) => readFileSync(join(ROOT, "fixtures", f), "utf8");
const cashgrids = () => readdirSync(join(ROOT, "fixtures"))
  .filter((f) => /^agricharts-cashgrid-/.test(f)).sort();

test("the operator's name is not '- Cash Bids'", () => {
  /* The mobile board titles itself "Cash Prices - X mobile site"; the cashgrid
     titles itself "X - Cash Bids". Left alone, the name handed to
     joinDirectory() was "AgMark LLC. - Cash Bids", which matches nothing in
     Barchart's directory — all 47 boards would have gone to the unmatched list
     looking like a directory problem. */
  assert.equal(operatorFrom("<title>AgMark LLC.  - Cash Bids</title>"), "AgMark LLC.");
  assert.equal(operatorFrom("<title>Agtegra - Cash Bids</title>"), "Agtegra");
  /* Two of the 47 stack it — an internal template name in the <title>. */
  assert.equal(operatorFrom("<title>Farmward Cooperative Cash Bid JSI - Cash Bids</title>"),
               "Farmward Cooperative");
  assert.equal(operatorFrom("<title>Leiters Grain Cash Bid JSI site - Cash Bids</title>"),
               "Leiters Grain");
});

test("the mobile titles are untouched by that", () => {
  assert.equal(operatorFrom(fix("agricharts-legacyfarmers.html")), "Legacy Farmers Cooperative");
  assert.equal(operatorFrom(fix("agricharts-agplusinc.html")), "Ag Plus, Inc");
  assert.equal(operatorFrom(fix("agricharts-balkgrain.html")), "Balk Grain and Trucking, Inc.");
});

test("every cashgrid capture yields a usable operator name", () => {
  const bad = cashgrids().filter((f) => {
    const o = operatorFrom(fix(f));
    return o && /cash\s*bid|jsi\b/i.test(o);
  });
  assert.deepEqual(bad, [], `these still carry boilerplate: ${bad.join(", ")}`);
});

test("which parser reads a board is decided by the board, never by the URL", () => {
  /* fixtures/agricharts-cashgrid-faasfeed.html is a MOBILE cashprices table
     filed under the cashgrid prefix. It is NOT evidence that faasfeed serves
     mobile bytes at /markets/cashgrid.php — this file used to say that, and it
     was reading the claim off a file name. captureName() keeps the operator
     and drops the path, so the prefix records nothing about which address
     answered; the capture's own <form action="prices.php"> and its nav links
     to /cash/prices.php are the only addresses in the bytes.

     What it does prove is the thing this test is for: hand any URL you like to
     readBoard and the PARSER is still chosen by the page. */
  const faas = readBoard(fix("agricharts-cashgrid-faasfeed.html"),
                         "https://faasfeed.agricharts.com/markets/cashgrid.php", QUOTES);
  assert.equal(faas.kind, "mobile", "read by its shape, not its address");
  const hull = readBoard(fix("agricharts-cashgrid-hullfeed.html"), "https://x/", QUOTES);
  assert.equal(hull.kind, "cashgrid");
  assert.ok(hull.rows.length > 0);
});

test("readBoard says what each parser said when neither reads it", () => {
  const r = readBoard("<html>nothing here at all</html>", "https://x/", QUOTES);
  assert.equal(r.kind, null);
  assert.equal(r.tried.length, 2, "both were tried and both said why");
  assert.ok(r.tried.some((t) => /^mobile:/.test(t)));
  assert.ok(r.tried.some((t) => /^cashgrid:/.test(t)));
});

test("every fixture in the repository is read by one of the two, or refused by both", () => {
  const by = { mobile: 0, cashgrid: 0, refused: [] };
  for (const f of readdirSync(join(ROOT, "fixtures")).filter((x) => /^agricharts-(?!quotes)/.test(x))) {
    const r = readBoard(fix(f), "https://x/", QUOTES);
    if (r.kind) by[r.kind]++; else by.refused.push(f);
  }
  assert.ok(by.cashgrid >= 45, `only ${by.cashgrid} cashgrid boards`);
  assert.ok(by.mobile >= 21, `only ${by.mobile} mobile boards`);
  /* The refusals are named, not counted. Butterfield and Westco publish no
     basis at all; Heartland's cashgrid page has no board on it; Uvalde's
     capture (2026-09-07, the 20:48 sweep) is 6,347 bytes with no board of
     either shape — its own title says "Mobile" and it carries neither a
     writeBidCell call nor a cashprices table. */
  assert.deepEqual(by.refused.sort(), [
    "agricharts-butterfieldgrain.html",
    "agricharts-cashgrid-heartlandcoop.html",
    "agricharts-cashgrid-uvaldecoop.html",
    "agricharts-westco.html",
  ].sort());
});

test("verdictFor knows a cashgrid board is a board", () => {
  const page = (n) => ({ ok: true, status: 200, bytes: 9000,
    body: "function writeBidCell(basis){}" + "writeBidCell(-1,false,0,false,56,'c=1&l=2&d=U26',false);".repeat(n) });
  assert.equal(verdictFor(page(3)).board, true);
  assert.match(verdictFor(page(3)).why, /cashgrid \(3 price cell/);
  /* THE DEFINITION CONTAINS THE STRING TOO. A page carrying the machinery and
     no bids matches once and is not a board. */
  assert.equal(verdictFor(page(0)).board, false);
  assert.match(verdictFor(page(0)).why, /machinery but NO PRICE CELLS/);
  assert.match(kindOf(verdictFor(page(0)).why), /no bids on it/);
  assert.match(kindOf(verdictFor(page(3)).why), /served the board/);
});

test("a cashgrid manifest says cashgrid, and carries the cashgrid stamp", () => {
  const loc = { locationId: "77", label: "Somewhere", rows: 4, commodities: new Set(["Corn"]) };
  const dir = { branch: "SOMEWHERE", city: "Somewhere", state: "IA", zip: "50001", phone: null };
  const m = manifestFor({ id: "x-somewhere", operator: "X Co", website: "https://x.com/",
                          url: "https://x.agricharts.com/markets/cashgrid.php",
                          loc, dir, zipCoord: null, kind: "cashgrid" });
  assert.equal(m.platform, "agricharts-cashgrid");
  assert.equal(m.identityAlternative, CASHGRID_STAMP);
  assert.match(m.note, /cashgrid board at/);
  assert.match(m.note, /true by construction/);
  assert.doesNotMatch(m.note, /futures CHANGE and no futures/, "that is the mobile board's story");
  assert.doesNotMatch(m.note, /Visit Our Main Website/, "the cashgrid has no such link");
});

test("a mobile manifest is exactly what it was", () => {
  const loc = { locationId: "77", label: "Somewhere", rows: 4, commodities: new Set(["Corn"]) };
  const dir = { branch: "SOMEWHERE", city: "Somewhere", state: "IA", zip: "50001", phone: null };
  const m = manifestFor({ id: "x-somewhere", operator: "X Co", website: "https://x.com/",
                          url: "https://x.mobile.agricharts.com/cash/prices.php",
                          loc, dir, zipCoord: null });
  assert.equal(m.platform, "agricharts", "the default is still mobile");
  assert.match(m.note, /mobile board at/);
  assert.match(m.note, /futures CHANGE and no futures/);
  assert.match(m.note, /Visit Our Main Website/);
});

test("the manifests a cashgrid board plans all validate", () => {
  const known = JSON.parse(readFileSync(join(ROOT, "data/known-elevators.json"), "utf8")).elevators;
  const byZip = new Map(JSON.parse(readFileSync(join(ROOT, "geocodes/zip-candidates.json"), "utf8"))
    .zips.map((z) => [z.zip, z]));
  const url = "https://farmerswin.agricharts.com/markets/cashgrid.php";
  const html = fix("agricharts-cashgrid-farmerswin.html");
  const board = readBoard(html, url, QUOTES);
  assert.equal(board.kind, "cashgrid");
  const plan = planBoard({ html, url, site: "https://farmerswin.com/", rows: board.rows,
                           known, byZip, existingIds: new Set(), kind: "cashgrid" });
  assert.ok(plan.ok, plan.why);
  assert.equal(plan.operator, "Farmers Win Cooperative");
  assert.ok(plan.write.length >= 19, `only ${plan.write.length} manifests planned`);
  for (const w of plan.write) {
    assert.equal(w.json.platform, "agricharts-cashgrid");
    assert.equal(validateSource(w.json, new Set()).length, 0,
                 `${w.id}: ${validateSource(w.json, new Set()).join("; ")}`);
    assert.ok(w.json.location && w.json.state && w.json.zip, `${w.id} has no town`);
  }
});

test("the whole capture set plans 253 manifests from an empty repository", () => {
  /* THE NUMBER THIS WORK IS FOR. Recomputed here rather than remembered: if a
     capture, the directory or the join changes, this says so instead of the
     README quietly going stale. */
  const known = JSON.parse(readFileSync(join(ROOT, "data/known-elevators.json"), "utf8")).elevators;
  const byZip = new Map(JSON.parse(readFileSync(join(ROOT, "geocodes/zip-candidates.json"), "utf8"))
    .zips.map((z) => [z.zip, z]));
  /* AN EMPTY SET ON PURPOSE. Seeded from sources/, this test measured the
     DIFFERENCE between the captures and the repository — so the moment run
     91672980386 wrote those 233 manifests, the same captures planned nothing
     and the test that proved the work went red because the work shipped. What
     is worth guarding is what these boards CONTAIN, which does not change when
     the repo catches up. */
  const seen = new Set();
  let write = 0, unmatched = 0;
  for (const f of cashgrids()) {
    const slugName = f.slice("agricharts-cashgrid-".length, -".html".length);
    const url = `https://${slugName}.agricharts.com/markets/cashgrid.php`;
    const html = fix(f);
    const board = readBoard(html, url, QUOTES);
    if (!board.kind) continue;
    const plan = planBoard({ html, url, site: `https://${slugName}.com/`, rows: board.rows,
                             known, byZip, existingIds: seen, kind: board.kind });
    if (!plan.ok) continue;
    for (const w of plan.write) seen.add(w.id);
    write += plan.write.length; unmatched += plan.unmatched.length;
  }
  assert.ok(write >= 250, `only ${write} manifests plannable from the captures`);
  /* The unmatched are a QUEUE, not a rounding error: real elevators posting
     real prices that data/known-elevators.json cannot give a town to. */
  assert.ok(unmatched > 0, "every location matching would be surprising, not good news");
});

test("no two boards plan the same id", () => {
  /* A generated id is an identity. Two boards deriving the same one silently
     overwrite each other's elevator. */
  const known = JSON.parse(readFileSync(join(ROOT, "data/known-elevators.json"), "utf8")).elevators;
  const byZip = new Map();
  const seen = new Set();
  const ids = [];
  for (const f of cashgrids()) {
    const slugName = f.slice("agricharts-cashgrid-".length, -".html".length);
    const url = `https://${slugName}.agricharts.com/markets/cashgrid.php`;
    const board = readBoard(fix(f), url, QUOTES);
    if (!board.kind) continue;
    const plan = planBoard({ html: fix(f), url, site: `https://${slugName}.com/`, rows: board.rows,
                             known, byZip, existingIds: seen, kind: board.kind });
    if (!plan.ok) continue;
    for (const w of plan.write) { ids.push(w.id); seen.add(w.id); }
  }
  assert.equal(new Set(ids).size, ids.length, "duplicate ids across boards");
});

/* ────────────────────────────────────────────────────────────────────────
   THEIR CASH CELL IS ROUNDED, SO THE IDENTITY CAN ONLY HOLD TO THE CENT

   Run 91680376078 polled the 233 new sources and refused 176. Every message
   said the same thing, and the guard diagnosed its own tolerance:

     "Every gap is a whole number of eighths of a cent, the grid their futures
      column is quoted on."

   Measured across all 6,228 testable rows on the 45 captured boards,
   checkIdentity's signedCents took four values and no others:

       -0.5   660      -0.25   329      +0.25  3286      +0.5     6

   None outside +/-0.5. That is basis + a named contract, added up by the
   browser and rounded to the penny.
   ──────────────────────────────────────────────────────────────────────── */

test("a cashgrid manifest declares round-cent; a mobile one declares nothing", () => {
  const loc = { locationId: "7", label: "X", rows: 2, commodities: new Set(["Corn"]) };
  const dir = { branch: "X", city: "X", state: "IA", zip: "50001", phone: null };
  const mk = (kind) => manifestFor({ id: "a-x", operator: "O", website: "w", url: "u",
                                     loc, dir, zipCoord: null, kind });
  assert.equal(mk("cashgrid").cashRounding, "round-cent-either");
  assert.equal(mk("mobile").cashRounding, undefined,
    "the mobile board publishes no futures price and reaches board.mjs by another door");
  assert.match(mk("cashgrid")._pending, /round-cent-either/);
  assert.match(mk("mobile")._pending, /NOT set and must not be guessed/);
});

test("every cashgrid source on disk carries it", () => {
  const missing = readdirSync(join(ROOT, "sources")).filter((f) => f.endsWith(".json"))
    .map((f) => [f, JSON.parse(readFileSync(join(ROOT, "sources", f), "utf8"))])
    .filter(([, s]) => /^agricharts-cashgrid(-browser)?$/.test(s.platform) && s.cashRounding !== "round-cent-either")
    .map(([f]) => f);
  assert.deepEqual(missing, [], `${missing.length} cashgrid sources would refuse on rounding`);
});

test("round-cent is the rule the residuals fit, not a tolerance picked to pass", () => {
  const rule = CASH_ROUNDING["round-cent"];
  /* The four values actually observed, and the counts that make them evidence. */
  for (const r of [-0.5, -0.25, 0, 0.25]) assert.equal(rule(r), true, `${r} should be explained`);
  /* +0.5 is NOT explained, and must not be. It is six rows in 6,228 — CoMark's
     WHEAT HRW at Chisholm Trail and Smoky Hill, 8.16 against 841.5 - 25 =
     816.5, a half-cent TRUNCATED where every other row on that board rounds to
     nearest. A rule widened to swallow its own outlier stops being evidence. */
  assert.equal(rule(0.5), false, "+0.5 must stay a failure");
  /* And nothing near a moved column is explained. */
  for (const r of [-1, 1, 12, -25]) assert.equal(rule(r), false);
});

test("the captured boards publish through the real guard, and refuse without the declaration",
  { concurrency: false }, () => {
  /* END TO END, THROUGH buildFile. Not "does the rule accept these residuals"
     but "does this source publish", which is the question the poll asks. */
  const fixFor = {};
  for (const f of readdirSync(join(ROOT, "fixtures")).filter((x) => /^agricharts-cashgrid-/.test(x)))
    fixFor[f.slice("agricharts-cashgrid-".length, -".html".length)] = f;
  const slugOf = (url) => new URL(url).hostname
    .replace(/\.agricharts\.com$/, "").replace(/^www\./, "")
    .replace(/\.(com|net|org|coop)$/, "").replace(/-/g, "");

  let withRule = 0, withoutRule = 0, tried = 0;
  /* BOARDS THAT PRINT MORE THAN TWO DECIMALS -- 2026-10-27. Since the adapter
     prints what the board prints, a board set to four decimals (New Vision,
     CoMark, FS Grain) posts 12.0650, which balances to the last digit with no
     rounding to explain. Those publish without the declaration and SHOULD; the
     declaration has to do the work on the two-decimal boards, and is counted
     there. */
  let fine = 0, fineWithout = 0;
  /* A CAPTURE'S NAME IS NOT EVIDENCE OF ITS SHAPE, AND THIS TEST LEARNED IT THE
     EXPENSIVE WAY. The pairing above is by HOST SLUG alone, which quietly
     assumes every fixtures/agricharts-cashgrid-<slug>.html is that operator's
     cashgrid board. captureName() builds that name from operatorSlug(url) and
     throws the PATH away, so a capture taken from /cash/prices.php is filed
     under the cashgrid prefix and reads as a cashgrid board to nobody but the
     file listing.

     fixtures/agricharts-cashgrid-faasfeed.html is one: 18,248 bytes, two
     <table class="cashprices"> elements, eight rows across North English and
     Webster/Keswick, and ZERO writeBidCell calls. Its own form posts to
     `prices.php` and its own nav links to /cash/prices.php. It is a MOBILE
     board, and asking the cashgrid parser to read it earns the refusal it
     gets. Counting that refusal against sources/faasfeed-websterkeswick.json
     said "1 still refuse WITH round-cent" about a source whose own board was
     never replayed at all.

     So the capture has to BE a cashgrid board before a cashgrid source is
     replayed against it — decided by readBoard, the same way the sweep decides
     it, never by the file name. Every skip is named and asserted, because a
     silent skip is exactly how a real refusal would be absorbed by this fix. */
  const notItsBoard = new Set();
  const newerThanCapture = [];
  /* Since 2026-12-23 no source reads a cashgrid (owner: the mobile board only);
     the manifests as they were read until then are replayed instead. */
  for (const id of Object.keys(AS_READ).sort()) {
    const s = manifestAsRead(id);
    if (!/^agricharts-cashgrid(-browser)?$/.test(s.platform)) continue;
    const ff = fixFor[slugOf(s.url)];
    if (!ff) continue;
    const bytes = readFileSync(join(ROOT, "fixtures", ff), "utf8");
    const shape = readBoard(bytes, s.url, CONTRACTS).kind;
    if (shape !== "cashgrid") { notItsBoard.add(`${ff} reads as ${shape}`); continue; }
    tried++;
    const html = bytes;
    const opts = (cfg) => ({ now: new Date(), sourceUrl: s.url, source: cfg,
                             extract: (h, u) => extractCashgrid(h, u, { contracts: CONTRACTS }) });
    /* A LOCATION ADDED TO THE BOARD AFTER THE CAPTURE CANNOT BE REPLAYED AGAINST
       IT. 2026-10-01: the sweep wrote agtegra-agpwest and
       archercoopgrain-directshipagpsheldon from the live boards; the committed
       captures predate both locations. That is a stale fixture, not a refusal,
       so it is counted apart and capped, never absorbed into withRule. */
    try { buildFile(html, opts(toConfig(s))); withRule++; }
    /* 2026-10-30: a yard in the capture's selector with no cell is now the
       empty board it is ("posts no current bid", e.empty) rather than "none
       for location". The same ten sources, counted the same way and under the
       same cap: neither message is a rounding verdict. */
    catch (e) { if (e.empty === true || /none for location/.test(e.message)) { tried--; newerThanCapture.push(s.id); continue; } }
    const isFine = cashDecimals(bytes) > 2;
    if (isFine) fine++;
    try { buildFile(html, opts(toConfig({ ...s, cashRounding: undefined })));
          if (isFine) fineWithout++; else withoutRule++; } catch { /* ditto */ }
  }
  assert.deepEqual([...notItsBoard].sort(),
    ["agricharts-cashgrid-faasfeed.html reads as mobile"],
    "a capture under the cashgrid prefix that is not a cashgrid board — declare it here "
    + "with what it actually is, or fix the capture");
  assert.ok(tried > 200, `only ${tried} sources had a capture to replay against`);
  assert.ok(newerThanCapture.length <= 10,
    `${newerThanCapture.length} sources are on boards newer than their capture: ${newerThanCapture.join(", ")}. Refresh the captures.`);
  assert.equal(withRule, tried, `${tried - withRule} still refuse WITH round-cent`);
  assert.ok(withoutRule < (tried - fine) / 4,
    `${withoutRule} of ${tried - fine} two-decimal sources published WITHOUT the declaration — then it is not doing the work`);
  assert.ok(fine > 150, `only ${fine} sources on boards that print more than two decimals`);
  assert.ok(fineWithout > fine * 0.9,
    `${fineWithout} of ${fine} sources on boards that print more than two decimals balanced without a rounding rule`);
});

test("the platform's own host is preferred over the operator's marketing domain", () => {
  /* 46 CoMark sources were written against ceagrain.com; six hours later the
     poll could not reach it at all — "fetch failed", not an HTTP answer, with
     the user-agent that had worked. ceagrain.agricharts.com served the
     identical board. */
  const c = cashgridCandidates("https://www.ceagrain.com/anthonyfarmers");
  assert.equal(c[0], "https://ceagrain.agricharts.com/markets/cashgrid.php");
  assert.ok(c.indexOf("https://ceagrain.com/markets/cashgrid.php") > 0,
    "the vanity domain is still asked, just second");
});

test("no source still points at the host that stopped answering", () => {
  const stale = readdirSync(join(ROOT, "sources")).filter((f) => f.endsWith(".json"))
    .map((f) => [f, JSON.parse(readFileSync(join(ROOT, "sources", f), "utf8"))])
    .filter(([, s]) => /^https:\/\/(www\.)?ceagrain\.com\//.test(s.url || ""))
    .map(([f]) => f);
  assert.deepEqual(stale, []);
});

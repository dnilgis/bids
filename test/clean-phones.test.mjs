/*
 * A GREY PIN'S PHONE COMES FROM A CLEAN SOURCE, SAYS WHICH, AND IS A BUSINESS'S.
 *
 * Owner decision, 2026-12-21 (lib/clean-phones.mjs): the grey pins take a
 * number back only from a state licence roll or the operator's own bid page,
 * matched on state + town + operator, never on a roster number. Real data
 * first, then planted cases for each rule. Planted numbers are 555 numbers.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { licenceNumbers, publishedNumbers, cleanLabels, rollPhone, rosterPinPhones, businessName, licenceLabel }
  from "../lib/clean-phones.mjs";
import { digits10, loadGroups, phoneKeys } from "../lib/roster-phones.mjs";
import { orgKey } from "../lib/orgkey.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const json = (p) => JSON.parse(readFileSync(join(ROOT, p), "utf8"));
const REG = json("data/registries.json");
const places = json("geocodes/places.json");
const PUB = json("geocodes/agricharts-published.json");
const manifests = readdirSync(join(ROOT, "sources")).filter((f) => f.endsWith(".json")).map((f) => json("sources/" + f));

test("the licence rolls: a number printed beside a person's name is never clean", () => {
  const L = licenceNumbers(REG);
  assert.ok(L.size > 300, `${L.size} clean licence numbers`);
  const person = REG.businesses.filter((b) => digits10(b.phone) && licenceLabel(b.source, "x") && !businessName(b.name));
  /* The rolls list a handful of people licensed in their own names. */
  assert.ok(person.length >= 3, `${person.length} licensees named as people`);
  for (const b of person) assert.ok(!L.has(digits10(b.phone)), `${b.source}: a person's number is clean`);
  /* Every clean number is on a state roll, labelled with that state and the read date. */
  const date = REG.generated.slice(0, 10);
  for (const list of L.values()) for (const x of list) assert.match(x.label, new RegExp(` grain licence list, read ${date}$`));
  /* The national warehouse list is not a state roll and labels nothing. */
  assert.equal(licenceLabel("registry-wcmd", date), null);
  assert.ok(businessName("Farmers Cooperative Co") && businessName("A & K Feed & Grain Co., Inc.") && !businessName("Jane Q. Doe"));
});

test("the real roster pins: each number is a same-business, same-town match, and the doubtful stay blank", () => {
  const groups = loadGroups(join(ROOT, "geocodes", "roster-phone-groups.json"));
  const K = phoneKeys(groups, { sources: manifests, registry: places.registry });
  const known = Object.entries(places.known);
  const licence = licenceNumbers(REG);
  const pub = publishedNumbers(PUB, manifests, REG).rows;
  const { fill, counts } = rosterPinPhones({ known, registry: Object.entries(places.registry), licence, published: pub,
    keyOf: (kid) => K.keyOf("known:" + kid), phoneKey: K.digits });
  /* 25 before delivery points were told apart from the operator's own yards (Dec 21), 7 after. */
  assert.ok(counts.filled >= 5, `${counts.filled} roster rows matched`);
  assert.ok(counts.ambiguous >= 10 && counts.vetoed >= 1, "the ambiguous and the vetoed are counted, not filled");
  assert.equal(counts.filled + counts.ambiguous + counts.vetoed + counts.none, known.length);
  const clean = cleanLabels(REG, PUB, manifests);
  assert.ok(fill.size === counts.filled);
  for (const [kid, f] of fill) {
    const k = places.known[kid], d = digits10(f.phone), key = orgKey(k.state, k.location, k.operator);
    assert.ok(clean.get(d)?.has(f.phoneSource), `known:${kid} names a source that does not print its number`);
    /* The same business in the same town prints it: a licence row or one of the operator's own locations. */
    const viaRoll = Object.values(places.registry).some((r) => orgKey(r.state, r.location, r.operator) === key && digits10(r.phone) === d);
    const viaPage = pub.some((p) => p.key === key && p.digits === d);
    assert.ok(viaRoll || viaPage, `known:${kid} matched on something other than its business and town`);
  }
});

test("every licence pin's number is its own roll's", () => {
  const licence = licenceNumbers(REG);
  let filled = 0;
  for (const r of Object.values(places.registry)) {
    const p = rollPhone(r, licence);
    if (!p.phone) continue;
    filled++;
    assert.equal(digits10(p.phone), digits10(r.phone));
    assert.ok(licence.get(digits10(r.phone)).some((x) => x.state === r.state && [r.source, ...(r.sourceAlt ?? [])].includes(x.source)));
  }
  assert.ok(filled > 300, `${filled} licence rows carry a clean number`);
});

/* Real cases, Dec 21: an operator's widget lists delivery points another
   company runs. At Emporia, KS the row is named for the processor and prints
   the processor's own number (its manifest carries it); at Clinton, IA the
   rows are named for the processor and the Iowa licence list prints one of
   those numbers under the processor's name. None of them is an operator's own. */
test("a delivery point on an operator's widget is not the operator's own yard (Emporia KS, Clinton IA)", () => {
  const r = publishedNumbers(PUB, manifests, REG);
  const at = (city, st) => Object.values(PUB.hosts).flatMap((h) => Object.values(h.locations))
    .filter((l) => String(l.city ?? "").toUpperCase() === city && l.state === st && digits10(l.phone));
  for (const [city, st] of [["EMPORIA", "KS"], ["CLINTON", "IA"]]) {
    const rows = at(city, st);
    assert.ok(rows.length >= 1, `${city} ${st} is still on a widget`);
    for (const l of rows) {
      const d = digits10(l.phone);
      assert.ok(!r.rows.some((x) => x.digits === d && x.key.startsWith(st)), `${city} ${st}: a delivery point's number is used as the operator's`);
    }
  }
  assert.ok(r.skipped.namesAnother > 100 && r.skipped.anothersNumber >= 1, JSON.stringify(r.skipped));
});

/* ── planted ─────────────────────────────────────────────────────────── */
const ROLL = { generated: "2026-12-21T07:00:00Z", businesses: [
  { name: "Acme Grain Co", city: "Town", state: "IA", phone: "319-555-0101", source: "registry-ia" },
  { name: "Beta Cooperative", city: "Ville", state: "IA", phone: "319-555-0102", source: "registry-ia" },
  { name: "Beta Cooperative", city: "Ville", state: "IA", phone: "319-555-0103", source: "registry-ia" },
  { name: "John Q. Public", city: "Far", state: "MO", phone: "573-555-0104", source: "registry-mo" },
  { name: "Gamma Grain", city: "Gee", state: "IA", phone: "319-555-0105", source: "registry-ia" },
] };
const pt = { lat: 42, lon: -91, precision: "town" };
const registry = [
  ["IA|acme|town", { ...pt, operator: "Acme Grain Co", location: "Town", state: "IA", phone: "319-555-0101", source: "registry-ia" }],
  ["IA|beta|ville1", { ...pt, operator: "Beta Cooperative", location: "Ville", state: "IA", phone: "319-555-0102", source: "registry-ia" }],
  ["IA|beta|ville2", { ...pt, operator: "Beta Cooperative", location: "Ville", state: "IA", phone: "319-555-0103", source: "registry-wcmd", sourceAlt: ["registry-ia"] }],
  ["MO|public|far", { ...pt, operator: "John Q. Public", location: "Far", state: "MO", phone: "573-555-0104", source: "registry-mo" }],
  ["IA|gamma|gee", { ...pt, operator: "Gamma Grain", location: "Gee", state: "IA", phone: "319-555-0105", source: "registry-ia" }],
  ["IA|delta|dee", { ...pt, operator: "Delta Grain", location: "Dee", state: "IA", phone: "319-555-0199", source: "registry-ia" }],
];
const PUBLISHED = { hosts: { "omega.agricharts.com": { fetched: "2026-10-02T03:51:35Z", locations: {
  1: { name: "Oh", city: "Oh", state: "KS", phone: "620-555-0106" } } } } };
const MANIFESTS = [{ id: "omega-x", operator: "Omega Coop", url: "https://omega.agricharts.com/markets/cash.php" }];

test("planted: a widget row named for another company, or printing another's number, is not the operator's", () => {
  const pub = { hosts: { "omega.agricharts.com": { fetched: "2026-10-02T03:51:35Z", locations: {
    1: { name: "Oh West Terminal", city: "Oh", state: "KS", phone: "620-555-0106" },   // own: town and yard words
    2: { name: "Omega Oh", city: "Oh", state: "KS", phone: "620-555-0107" },           // own: the operator's own word
    3: { name: "BIGPROC OH", city: "Oh", state: "KS", phone: "620-555-0108" },         // names another company
    4: { name: "Pea", city: "Pea", state: "KS", phone: "620-555-0109" },               // another's manifest prints it
    5: { name: "Bee", city: "Bee", state: "IA", phone: "319-555-0110" },               // another's licence row prints it
    6: { name: "Cee", city: "Cee", state: "IA", phone: "319-555-0111" },               // our own licence row prints it
  } } } };
  const man = [...MANIFESTS, { id: "bigproc-pea", operator: "Bigproc Inc", url: "https://bigproc.example/bids", phone: "620-555-0109" }];
  const roll = { businesses: [{ name: "Bigproc, Inc.", phone: "319-555-0110" }, { name: "Omega Cooperative", phone: "319-555-0111" }] };
  const r = publishedNumbers(pub, man, roll);
  assert.deepEqual([...r.byDigits.keys()].sort(), ["3195550111", "6205550106", "6205550107"]);
  assert.deepEqual(r.skipped, { noOperator: 0, namesAnother: 1, anothersNumber: 2 });
  /* A host none of our manifests is on: no operator, so no row is used. */
  assert.equal(publishedNumbers(pub, [], roll).rows.length, 0);
});

test("planted: who gets a number, under which label, and who stays blank", () => {
  const licence = licenceNumbers(ROLL);
  assert.equal(licence.has("5735550104"), false, "a person's own line");
  assert.equal(rollPhone(registry[0][1], licence).phoneSource, "Iowa grain licence list, read 2026-12-21");
  assert.equal(rollPhone(registry[2][1], licence).phoneSource, "Iowa grain licence list, read 2026-12-21", "the roll in sourceAlt");
  assert.equal(rollPhone(registry[3][1], licence).why, "notClean");
  assert.equal(rollPhone(registry[5][1], licence).why, "notClean", "a number the current roll no longer prints");
  assert.equal(licenceNumbers({ ...ROLL, generated: null }).size, 0, "a roll with no read date labels nothing");

  const known = [
    ["K1", { operator: "Acme Grain Company", location: "Town", state: "IA" }],   // one business, one number
    ["K2", { operator: "Beta Coop", location: "Ville", state: "IA" }],           // two numbers: ambiguous
    ["K3", { operator: "Gamma Grain", location: "Gee", state: "IA" }],           // roster said another number: veto
    ["K4", { operator: "Omega Cooperative", location: "Oh", state: "KS" }],      // the operator's own page
    ["K5", { operator: "Gee Elevator", location: "Gee", state: "IA" }],          // shares only a number, never a name
    ["K6", { operator: "Zeta Grain", location: "Zed", state: "IA" }],            // two roster pins, one business: ambiguous
    ["K7", { operator: "Zeta Grain", location: "Zed", state: "IA" }],
  ];
  const reg2 = [...registry, ["IA|zeta|zed", { ...pt, operator: "Zeta Grain", location: "Zed", state: "IA", phone: "319-555-0101", source: "registry-ia" }]];
  const groupOf = { K3: "0000000003", K5: "0000000005" };
  const { fill, counts } = rosterPinPhones({ known, registry: reg2, licence, published: publishedNumbers(PUBLISHED, MANIFESTS).rows,
    keyOf: (k) => groupOf[k], phoneKey: (d) => (d === "3195550105" ? "0000000005" : d) });
  assert.deepEqual([...fill.keys()].sort(), ["K1", "K4"]);
  assert.deepEqual(fill.get("K1"), { phone: "319-555-0101", phoneSource: "Iowa grain licence list, read 2026-12-21", via: "licence" });
  assert.deepEqual(fill.get("K4"), { phone: "620-555-0106", phoneSource: "the elevator's own bid page, read 2026-10-02", via: "ownPage" });
  assert.deepEqual(counts, { pins: 7, filled: 2, licence: 1, ownPage: 1, ambiguous: 3, vetoed: 1, none: 1 });
  /* The guard's table: each clean number and the labels it may carry, and nothing else. */
  const clean = cleanLabels(ROLL, PUBLISHED, MANIFESTS);
  assert.deepEqual([...clean.keys()].sort(), ["3195550101", "3195550102", "3195550103", "3195550105", "6205550106"]);
});

/* The guard, run for real on a scratch tree: a grey pin keeps its licence
   number while the roll prints it, and loses it when the roll cannot be read
   or a roster-only number is planted under the roll's label. */
test("the guard keeps a grey pin's clean number, and drops it when its source cannot vouch for it", async () => {
  const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import("node:fs");
  const { execFileSync } = await import("node:child_process");
  const { tmpdir } = await import("node:os");
  const t = mkdtempSync(join(tmpdir(), "clean-guard-"));
  try {
    const w = (p, s) => { mkdirSync(join(t, p, ".."), { recursive: true }); writeFileSync(join(t, p), typeof s === "string" ? s : JSON.stringify(s, null, 1) + "\n"); };
    for (const f of ["scripts/phone_column_guard.mjs", "lib/phone-column.mjs", "lib/roster-phones.mjs", "lib/clean-phones.mjs",
      "lib/orgkey.mjs", "lib/agricharts-published.mjs",
      /* the phone record (lib/phone-record.mjs) and what it reads with */
      "lib/phone-record.mjs", "lib/own-site-phones.mjs", "lib/own-site-keep.mjs", "lib/area-codes.mjs", "lib/cdp.mjs", "lib/ua.mjs",
      "lib/stopped-hosts.mjs", "lib/elevsites.mjs"]) w(f, readFileSync(join(ROOT, f), "utf8"));
    w("sources/a.json", { id: "a", phone: null });
    const label = "Iowa grain licence list, read 2026-12-21";
    const dir = () => ({ elevators: [
      { id: "reg:IA|acme|town", status: "known", phone: "319-555-0101", phoneSource: label },
      { id: "known:K1", status: "known", phone: "319-555-0101", phoneSource: label },
      { id: "known:K2", status: "known", phone: "319-555-0177", phoneSource: label },
    ] });
    const run = () => { execFileSync(process.execPath, [join(t, "scripts/phone_column_guard.mjs")], { cwd: t, stdio: "pipe" });
      return JSON.parse(readFileSync(join(t, "data/directory.json"), "utf8")).elevators.map((e) => e.phoneSource ? e.phone : null); };
    w("data/registries.json", ROLL);
    w("data/directory.json", dir());
    assert.deepEqual(run(), ["319-555-0101", "319-555-0101", null], "the roll's number stays; a planted roster-only number goes");
    w("data/registries.json", "{ not json");
    w("data/directory.json", dir());
    assert.deepEqual(run(), [null, null, null], "an unreadable roll vouches for nothing");
    /* Valid JSON of the wrong shape: the grey numbers come off and the rest
       of the guard still runs (a manifest's withheld phone leaves the index). */
    w("data/registries.json", { generated: "2026-12-21T07:00:00Z", businesses: 5 });
    w("data/directory.json", dir());
    w("data/index.json", { sources: [{ id: "a", phone: "319-555-0110" }] });
    assert.deepEqual(run(), [null, null, null], "a wrong-shaped roll vouches for nothing");
    assert.equal(JSON.parse(readFileSync(join(t, "data/index.json"), "utf8")).sources[0].phone, null, "the rest of the guard ran");
  } finally { rmSync(t, { recursive: true, force: true }); }
});

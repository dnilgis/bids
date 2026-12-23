/*
 * NO PHONE NUMBER FROM THE BARCHART ROSTER IS PUBLISHED, AND NO PIN MOVES.
 *
 * Owner decision, 2026-12-21: keep the grey "known" pins the roster gave us,
 * publish none of its phone numbers (lib/roster-phones.mjs). Two halves, both
 * held here:
 *
 *   THE GUARD   every public copy of a roster row carries no contact field,
 *               every manifest whose number was the roster's carries none,
 *               and the files the poll copies a manifest's phone into follow
 *               it. Each rule is also run once against a planted case, so a
 *               guard that has gone blind fails here and not in production.
 *   THE MAP     a scratch tree with roster numbers, run through
 *               scripts/strip_roster_phones.mjs and scripts/build_directory.mjs:
 *               every fold, drop and veto the numbers decided is still decided
 *               the same way, and the numbers are nowhere in the tree.
 *
 * Numbers in this file are 555 numbers, never real ones.
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync, mkdtempSync, mkdirSync, writeFileSync, cpSync, rmSync, symlinkSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { rosterContactLeft, ownPhoneCited, COPIED_FROM_ROSTER, operatorPublishes, digits10, isGroupKey, buildGroups, phoneKeys, stripContact }
  from "../lib/roster-phones.mjs";
import { cleanLabels } from "../lib/clean-phones.mjs";
import { ownSiteSourced, numberHash } from "../lib/own-site-phones.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const json = (p) => JSON.parse(readFileSync(join(ROOT, p), "utf8"));
const places = json("geocodes/places.json");
const GROUPS = json("geocodes/roster-phone-groups.json").groups;
const groupOf = new Map();
GROUPS.forEach((g) => g.forEach((id) => groupOf.set(id, g)));

/* ── the guard's rules, as functions, so a planted case can run them ────── */

/* A roster row: no contact field with a value. */
const rosterRowsLeaking = (rows) => rows.filter((r) => rosterContactLeft(r).length).length;

/* A manifest's phone that was the roster's. In a group, so the number was a
   roster number when it left; it may stay only where the note names the
   elevator's own page or a licence roll as its source, or a licence row in the
   same group publishes the very same number (the roll is public). A note that
   says the phone was copied from the roster never keeps one, unless the
   operator's own AgriCharts page for that host and location prints the very
   same number (geocodes/agricharts-published.json), which is the operator
   publishing it, not us copying the roster. */
const PUBLISHED = json("geocodes/agricharts-published.json");
/* An elevator's own website, read once (scripts/own-site-phones.mjs, Dec 22):
   a number with phoneSource kind "own-site" stays only where that run's
   record says it read that very site that day and filled this very board. */
const OWN_SITE = existsSync(join(ROOT, "data/own-site-phones.json")) ? json("data/own-site-phones.json") : { hosts: {} };
function manifestPhoneProblem(m, groupOfId = groupOf, registry = places.registry || {}, published = PUBLISHED, ownSite = OWN_SITE) {
  const d = digits10(m.phone);
  if (!d) return null;
  if (operatorPublishes(m, published)) return null;
  if (ownSiteSourced(m, ownSite)) return null;
  if (COPIED_FROM_ROSTER.test(m.note ?? "") && !ownPhoneCited(m.note)) return "its note says the phone is the roster's";
  const g = groupOfId.get("src:" + m.id);
  if (!g) return null;
  if (ownPhoneCited(m.note)) return null;
  const roll = g.filter((id) => id.startsWith("reg:")).some((id) => digits10(registry[id.slice(4)]?.phone) === d);
  if (roll) return null;
  const regIds = [].concat(m.registryId ?? []).map((r) => String(r).replace(/^reg:/, ""));
  if (regIds.some((r) => digits10(registry[r]?.phone) === d)) return null;
  return "it shared its number with a roster row and names no source of its own for it";
}

const manifests = () => {
  const out = [];
  for (const f of readdirSync(join(ROOT, "sources")).filter((f) => f.endsWith(".json")))
    out.push({ file: "sources/" + f, m: json("sources/" + f) });
  for (const f of readdirSync(ROOT).filter((f) => f.endsWith(".json") && !/^package/.test(f))) {
    let m; try { m = json(f); } catch { continue; }
    if (m && typeof m === "object" && typeof m.id === "string" && "platform" in m) out.push({ file: f, m });
  }
  return out;
};


/* ── what the first poll pass will publish ─────────────────────────────────
 * data/index.json, index.html, data/directory.json, the board files and
 * data/merged/ are rewritten by every poll pass (scripts/one-pass.sh), so this
 * branch leaves them exactly as main has them and the first pass after merge
 * cleans them. These tests read what that pass produces, built here in a
 * scratch tree over the committed sources, two ways:
 *
 *   baked   every writer ran: the guard (standing in for poll.mjs, which puts
 *           each manifest's phone on its index row and board file), then
 *           status.mjs, build_directory.mjs, merge_bids.mjs, then the guard
 *   failed  every bake failed or ran out of time and left main's files; only
 *           scripts/phone_column_guard.mjs ran, as the pass's last step does
 *
 * Inputs are linked, outputs copied, so nothing here writes to the checkout. */
const isPollOutput = (f) =>
  /^(index\.html|data\/(index|directory|merged-index|merged-all|coverage|rounding-residuals)\.json|data\/elevator-ids\.jsonl|data\/merged\/.*)$/.test(f)
  || (/^data\/[^/]+\.json$/.test(f) && existsSync(join(ROOT, "sources", f.slice(5))));
const trees = new Map();
function pollTree(kind) {
  if (trees.has(kind)) return trees.get(kind);
  const t = mkdtempSync(join(tmpdir(), `poll-${kind}-`));
  for (const name of readdirSync(ROOT)) {
    if ([".git", "data", "scripts", "lib", "index.html", "node_modules"].includes(name)) continue;
    symlinkSync(join(ROOT, name), join(t, name));
  }
  cpSync(join(ROOT, "scripts"), join(t, "scripts"), { recursive: true });
  cpSync(join(ROOT, "lib"), join(t, "lib"), { recursive: true });
  cpSync(join(ROOT, "index.html"), join(t, "index.html"));
  mkdirSync(join(t, "data"));
  for (const name of readdirSync(join(ROOT, "data"))) {
    const from = join(ROOT, "data", name), to = join(t, "data", name);
    if (name === "merged") { if (kind === "failed") cpSync(from, to, { recursive: true }); }
    else if (isPollOutput("data/" + name)) cpSync(from, to);
    else symlinkSync(from, to);
  }
  const node = (...a) => execFileSync(process.execPath, a, { cwd: t, stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1 << 26 });
  node("scripts/phone_column_guard.mjs");
  if (kind === "baked") {
    node("scripts/status.mjs");
    node("scripts/build_directory.mjs");
    node("scripts/merge_bids.mjs");
    node("scripts/phone_column_guard.mjs");
  }
  trees.set(kind, t);
  return t;
}
after(() => { for (const t of trees.values()) rmSync(t, { recursive: true, force: true }); });
const readOut = (kind, f) => readFileSync(join(isPollOutput(f) ? pollTree(kind) : ROOT, f), "utf8");
const jsonOut = (kind, f) => JSON.parse(readOut(kind, f));

/* ── the guard, on the committed files ─────────────────────────────────── */

test("the roster's three copies carry no phone, fax, contact or email", () => {
  assert.equal(rosterRowsLeaking(Object.values(places.known || {})), 0, "geocodes/places.json known");
  assert.equal(rosterRowsLeaking(json("data/known-elevators.json").elevators || []), 0, "data/known-elevators.json");
  for (const f of readdirSync(join(ROOT, "data/roster")).filter((f) => f.endsWith(".json")))
    assert.equal(rosterRowsLeaking(json("data/roster/" + f).facilities || []), 0, "data/roster/" + f);
  for (const [p, j] of [["data/known-elevators.json", json("data/known-elevators.json")],
    ...readdirSync(join(ROOT, "data/roster")).filter((f) => f.endsWith(".json")).map((f) => ["data/roster/" + f, json("data/roster/" + f)])])
    if (j.counts && "with_phone" in j.counts) assert.equal(j.counts.with_phone, 0, `${p}: its tally of rows with a phone`);
  /* The same rule, planted: one row with a number is one leak. */
  const planted = [{ operator: "Test Grain", phone: "(319) 555-0100" }, { operator: "Test Grain", phone: null }, { contact: { phone: "" } }];
  assert.equal(rosterRowsLeaking(planted), 1);
  assert.deepEqual(rosterContactLeft({ fax: "319-555-0101" }), ["fax"]);
});

test("the directory's grey roster pins carry no roster phone, and no row carries a group key", () => {
  const d = jsonOut("baked", "data/directory.json");
  const known = d.elevators.filter((e) => String(e.id).startsWith("known:"));
  assert.ok(known.length > 1000, `only ${known.length} roster pins: the grey pins are meant to stay`);
  /* A roster pin may carry a number only from a clean source that still
     prints it under the label it names (test/clean-phones.test.mjs). */
  const clean = cleanLabels(json("data/registries.json"), PUBLISHED, manifests().map(({ m }) => m));
  assert.deepEqual(known.filter((e) => e.phone != null && !clean.get(digits10(e.phone))?.has(e.phoneSource)).map((e) => e.id), [],
    "a roster pin has a phone no clean source prints");
  const grey = d.elevators.filter((e) => e.status === "known" && e.phone != null);
  assert.deepEqual(grey.filter((e) => !clean.get(digits10(e.phone))?.has(e.phoneSource)).map((e) => e.id), [],
    "a grey pin has a phone no clean source prints");
  assert.ok(d.counts.greyPhones.registry.filled > 100, `${d.counts.greyPhones.registry.filled} licence pins carry their roll's number`);
  assert.equal(d.elevators.filter((e) => isGroupKey(digits10(e.phone))).length, 0, "a group key was written as a phone");
  for (const e of d.elevators) for (const m of e.mergedFrom ?? [])
    assert.doesNotMatch(m.why ?? "", /\b0\d{9}\b/, `${e.id}: a group key in a fold's reason`);
  /* The pins: every roster row on the map is still one, and every one the
     dup-merge did not fold is a pin of its own. */
  const ids = new Set(d.elevators.map((e) => e.id));
  const folded = new Set(d.elevators.flatMap((e) => (e.mergedFrom ?? []).map((m) => m.id)));
  assert.equal(known.length, d.counts.knownOnly, "a roster pin went missing between the count and the rows");
  for (const id of folded) assert.ok(!ids.has(id) || !String(id).startsWith("known:"), `${id} is folded and still drawn`);
});

test("a manifest whose number was the roster's publishes no phone", () => {
  const bad = manifests().map(({ file, m }) => [file, manifestPhoneProblem(m)]).filter(([, w]) => w);
  assert.deepEqual(bad.map(([f, w]) => `${f}: ${w}`), []);
  /* Planted: the three ways a roster number gets back onto a board. */
  const g = new Map([["src:t-a", ["known:1", "src:t-a"]], ["src:t-b", ["known:2", "reg:IA|t|b", "src:t-b"]]]);
  const reg = { "IA|t|b": { phone: "319-555-0102" } };
  assert.match(manifestPhoneProblem({ id: "t-a", phone: "319-555-0101", note: "" }, g, reg), /shared its number/);
  assert.match(manifestPhoneProblem({ id: "t-c", phone: "319-555-0103",
    note: "Company, branch, town, state, ZIP and phone are copied verbatim from data/known-elevators.json." }, g, reg), /roster's/);
  /* And the ways it may stay. */
  assert.equal(manifestPhoneProblem({ id: "t-a", phone: null, note: "" }, g, reg), null);
  assert.equal(manifestPhoneProblem({ id: "t-b", phone: "(319) 555-0102", note: "" }, g, reg), null, "the licence roll's own number");
  assert.equal(manifestPhoneProblem({ id: "t-a", phone: "319-555-0101",
    note: "PLACE: Town, state, ZIP, phone and coordinate are the operator's own, as published for location 7." }, g, reg), null);
  const pub = { hosts: { "t.example": { locations: { 7: { phone: "319-555-0103" } } } } };
  const copied = { id: "t-c", url: "https://t.example/bids", locationId: 7, phone: "319-555-0103",
    note: "Company, branch, town, state, ZIP and phone are copied verbatim from data/known-elevators.json." };
  assert.equal(manifestPhoneProblem(copied, g, reg, pub), null, "the operator's own page prints the same number");
  assert.match(manifestPhoneProblem({ ...copied, locationId: 8 }, g, reg, pub), /roster's/, "another location's number");
  /* Read on the elevator's own site: stays where the run's record backs it, and a bare claim does not. */
  const own = { id: "t-a", website: "https://t-a.example/bids", phone: "319-555-0101", note: "",
    phoneSource: { kind: "own-site", url: "https://t-a.example/contact", readOn: "2026-12-22", label: "Grain office" } };
  const rec = { hosts: { "t-a.example": { host: "t-a.example", status: "read", on: "2026-12-22", filled: { "t-a": numberHash("319-555-0101") } } } };
  assert.equal(manifestPhoneProblem(own, g, reg, {}, rec), null, "the number printed on its own site");
  assert.match(manifestPhoneProblem(own, g, reg, {}, { hosts: {} }), /shared its number/, "an own-site claim no run backs");
  assert.match(manifestPhoneProblem({ ...own, note: "Company, branch, town, state, ZIP and phone are copied verbatim from data/known-elevators.json." },
    g, reg, {}, { hosts: { "t-a.example": { ...rec.hosts["t-a.example"], filled: {} } } }), /roster's/, "a roster copy with a claim on top");
});

test("the poll's copies follow a withheld manifest", () => {
  const withheld = manifests().filter(({ file, m }) => file.startsWith("sources/") && m.phone == null && groupOf.has("src:" + m.id))
    .map(({ m }) => m.id);
  /* A withheld board the own-site run since filled from the elevator's own site
     (backed by its record) counts as stripped: the roster's number is gone either way. */
  const ownBacked = manifests().filter(({ file, m }) => file.startsWith("sources/") && groupOf.has("src:" + m.id)
    && m.phone != null && ownSiteSourced(m, OWN_SITE)).length;
  assert.ok(withheld.length + ownBacked > 400, `${withheld.length} withheld and ${ownBacked} own-site manifests: the strip has not run`);
  for (const kind of ["baked", "failed"]) {
  const T = pollTree(kind);
  const index = new Map((jsonOut(kind, "data/index.json").sources || []).map((s) => [s.id, s]));
  const leaks = [];
  for (const id of withheld) {
    if (index.get(id)?.phone != null) leaks.push(`data/index.json ${id}`);
    const p = join(T, "data", id + ".json");
    if (existsSync(p) && JSON.parse(readFileSync(p, "utf8"))?.source?.contact?.phone != null) leaks.push(`data/${id}.json`);
  }
  assert.deepEqual(leaks, [], kind);
  /* A merged place's phone is one of its own sources' (scripts/merge_bids.mjs). */
  const phoneOf = new Map();
  for (const { file, m } of manifests()) if (file.startsWith("sources/") && digits10(m.phone)) phoneOf.set(m.id, digits10(m.phone));
  for (const [id, s] of index) if (digits10(s.phone)) phoneOf.set(id, digits10(s.phone));
  const stray = [];
  for (const f of readdirSync(join(T, "data/merged")).filter((f) => f.endsWith(".json"))) {
    const j = JSON.parse(readFileSync(join(T, "data/merged", f), "utf8"));
    const d = digits10(j.phone);
    if (d && !(j.bids || []).some((b) => phoneOf.get(b.source) === d)) stray.push(f);
  }
  assert.deepEqual(stray, [], `${kind}: a merged place carries a phone none of its sources publishes`);
  }
});

test("urlfinder's ledger and the gap lists carry no roster phone", () => {
  const uf = Object.values(json("data/urlfinder.json").businesses || {});
  assert.equal(uf.filter((b) => b.source === "barchart" && b.phone).length, 0, "data/urlfinder.json");
  const csv = (p) => { const [h, ...rows] = readFileSync(join(ROOT, p), "utf8").trim().split("\n");
    const cols = h.split(","); return rows.map((l) => { const c = []; let cur = "", q = false;
      for (const ch of l) { if (ch === '"') q = !q; if (ch === "," && !q) { c.push(cur); cur = ""; } else cur += ch; }
      c.push(cur); return Object.fromEntries(cols.map((k, i) => [k, (c[i] ?? "").replace(/^"|"$/g, "")])); }); };
  for (const p of ["data/gaps/no-website-on-file.csv", "data/gaps/website-candidates.csv"])
    assert.equal(csv(p).filter((r) => r.source === "barchart" && r.phone).length, 0, p);
  /* Every row of this list is a roster facility. */
  assert.equal(csv("data/gaps/board-not-read.csv").filter((r) => r.phone).length, 0, "data/gaps/board-not-read.csv");
});

test("the code that writes those files takes no phone from a roster row", () => {
  const src = (p) => readFileSync(join(ROOT, p), "utf8");
  assert.doesNotMatch(src("scripts/build_geocodes.py"), /"phone": e\.get\("phone"\), "source": e\.get\("source"\) or default_source/,
    "build_geocodes.py copies the roster's phone into places.json again");
  assert.doesNotMatch(src("scripts/build_known.mjs"), /phone: norm\(r\.phone\)/);
  assert.match(src("scripts/agricharts-sweep.mjs"), /phone: dir\.via === "published" \? phoneOf\(dir\.phone\) : null,/);
  assert.match(src("scripts/gap_lists.mjs"), /county: e\.county \|\| "", phone: "", address/);
  assert.match(src("scripts/urlfinder.mjs"), /rec\.phone = b\.source === "barchart" \? null : b\.phone;/);
  for (const p of ["scripts/cih-manifests.mjs", "scripts/own-board-manifests.mjs"])
    assert.doesNotMatch(src(p), /src: "known"[^\n]*phone: e\.phone/, `${p} copies a roster row's phone`);
  assert.doesNotMatch(src("scripts/stonehedge-manifests.mjs"), /phone: f\.phone \|\| null|zip: e\.zip \|\| null, phone: e\.phone/);
  assert.match(src(".github/workflows/sync_known.yml"), /run: python scripts\/sync_known\.py\n\n(?:\s*#[^\n]*\n)+\s*- name: [^\n]+\n\s*run: node scripts\/strip_roster_phones\.mjs/,
    "a fetch of agsist's directory must be stripped before anything reads it");
});

/* ── the map: a scratch tree, stripped and built ───────────────────────── */

const N = { k1: "(319) 555-0101", k2: "(319) 555-0199", k3: "(319) 555-0303", other: "(319) 555-0404" };
const pt = (lat, lon) => ({ lat, lon, precision: "street", via: "test" });
function tree() {
  const t = mkdtempSync(join(tmpdir(), "roster-phones-"));
  cpSync(join(ROOT, "lib"), join(t, "lib"), { recursive: true });
  for (const d of ["scripts", "sources", "data", "data/roster", "data/gaps", "geocodes"]) mkdirSync(join(t, d), { recursive: true });
  for (const f of ["build_directory.mjs", "strip_roster_phones.mjs"]) cpSync(join(ROOT, "scripts", f), join(t, "scripts", f));
  const src = (id, o) => writeFileSync(join(t, "sources", id + ".json"), JSON.stringify({ id, platform: "test", enabled: true,
    state: "IA", note: "", ...o }, null, 2) + "\n");
  /* A board that copied the roster's number (withheld), and one that prints its own. */
  src("acme-town", { operator: "Acme Grain", location: "Town", phone: N.k1, note: "Company, branch, town, state, ZIP and phone are copied verbatim from data/known-elevators.json." });
  src("zeta-ville", { operator: "Zeta Coop", location: "Ville", phone: N.other, note: "Town, street, phone are the operator's own, as published on their page." });
  const known = {
    /* same number, same town, another name: folds into acme-town on the phone */
    K1: { ...pt(42.0, -91.0), operator: "Town Elevator", location: "Town", state: "IA", phone: N.k1, source: "barchart" },
    /* same name, same town, a different number: the veto keeps it */
    K2: { ...pt(42.2, -91.2), operator: "Acme Grain", location: "Town", state: "IA", phone: N.k2, source: "barchart" },
    /* alone in its town; a licence row shares its number and must be dropped as the same yard */
    K3: { ...pt(43.0, -92.0), operator: "Beta Coop", location: "Third", state: "IA", phone: N.k3, source: "barchart" },
  };
  const registry = { "IA|betacooperative|third": { ...pt(43.01, -92.01), operator: "Beta Cooperative Assn", location: "Third",
    state: "IA", phone: N.k3, licences: ["grain"], source: "registry-ia" } };
  writeFileSync(join(t, "geocodes/places.json"), JSON.stringify({ places: { "acme-town": pt(42.0001, -91.0001),
    "zeta-ville": pt(44.0, -93.0) }, unplaced: {}, known, registry }, null, 1) + "\n");
  writeFileSync(join(t, "data/known-elevators.json"), JSON.stringify({ elevators: Object.entries(known).map(([k, v]) =>
    ({ elevatorId: k, company: v.operator, city: v.location, state: v.state, phone: v.phone })) }, null, 1) + "\n");
  writeFileSync(join(t, "data/roster/barchart-roster-2026-09-24.json"), JSON.stringify({ facilities: Object.entries(known).map(([k, v]) =>
    ({ id: k, operator: v.operator, city: v.location, state: v.state, phone: v.phone })) }, null, 1) + "\n");
  /* Both boards read just now, so both are boards on the map and not grey pins. */
  const now = new Date().toISOString();
  writeFileSync(join(t, "data/index.json"), JSON.stringify({ sources: ["acme-town", "zeta-ville"].map((id) =>
    ({ id, health: "live", status: "ok", checkedAt: now, pricedAt: now })) }));
  return t;
}
const run = (t, s) => execFileSync(process.execPath, [join(t, "scripts", s)], { stdio: "pipe" }).toString();
const allText = (dir) => readdirSync(dir, { recursive: true }).filter((f) => /\.(json|csv)$/.test(f))
  .map((f) => readFileSync(join(dir, f), "utf8")).join("\n");

test("the strip keeps a roster-shared number read on the elevator's own site, only where the run's record backs it", () => {
  const t = tree();
  try {
    const own = (id, phone, site) => writeFileSync(join(t, "sources", id + ".json"), JSON.stringify({ id, platform: "test", enabled: true,
      state: "IA", operator: "Own " + id, location: "Place " + id, note: "", website: `https://${site}/bids`, phone,
      phoneSource: { kind: "own-site", url: `https://${site}/contact`, readOn: "2026-12-22", label: "Grain office" } }, null, 2) + "\n");
    /* Both print a number the roster also carried; one was read by the run, the other only says so. */
    own("own-backed", N.k2, "backed.example");
    own("own-bare", N.k3, "bare.example");
    own("own-changed", N.k1, "changed.example");
    writeFileSync(join(t, "data/own-site-phones.json"), JSON.stringify({ hosts: {
      "backed.example": { host: "backed.example", status: "read", on: "2026-12-22", filled: { "own-backed": numberHash(N.k2) } },
      "changed.example": { host: "changed.example", status: "read", on: "2026-12-22", filled: { "own-changed": numberHash("(319) 555-0177") } },
    } }) + "\n");
    run(t, "strip_roster_phones.mjs");
    const phone = (id) => JSON.parse(readFileSync(join(t, "sources", id + ".json"), "utf8")).phone;
    assert.equal(phone("own-backed"), N.k2, "the number read on its own site, backed by the run, stays");
    assert.equal(phone("own-bare"), null, "a claim no run backs is a roster number like any other");
    assert.equal(phone("own-changed"), null, "a number that is not the one the run wrote is not backed");
  } finally { rmSync(t, { recursive: true, force: true }); }
});

test("stripped and built: every fold, drop and veto the numbers made, and none of the numbers", () => {
  const t = tree();
  try {
    run(t, "strip_roster_phones.mjs");
    run(t, "build_directory.mjs");
    const d = JSON.parse(readFileSync(join(t, "data/directory.json"), "utf8"));
    assert.deepEqual(d.elevators.map((e) => e.id).sort(), ["acme-town", "known:K2", "known:K3", "zeta-ville"]);
    const acme = d.elevators.find((e) => e.id === "acme-town");
    assert.deepEqual((acme.mergedFrom ?? []).map((m) => [m.id, m.rule]), [["known:K1", "phone"]], "K1 folds on the number it no longer carries");
    assert.equal(acme.phone, undefined, "the fold handed the board the roster's number");
    assert.equal(d.counts.knownKeptOnADifferentPhone, 1, "the different-number veto is lost");
    assert.equal(d.counts.registryMergedByPhone, 1, "the licence row sharing a roster number is a second pin again");
    for (const e of d.elevators) if (e.id.startsWith("known:")) assert.equal(e.phone, undefined, e.id);
    /* No roster number anywhere, except the one a licence row publishes itself. */
    const found = new Set([...allText(t).matchAll(/(?<!\d)\(?(\d{3})\)?[-. ]?(\d{3})[-. ]?(\d{4})(?!\d)/g)].map((x) => x[1] + x[2] + x[3]));
    for (const n of [N.k1, N.k2]) assert.ok(!found.has(digits10(n)), `${n} is still in the tree`);
    assert.ok(found.has(digits10(N.other)), "a board's own number was taken too");
    assert.ok(found.has(digits10(N.k3)), "the licence row's own number was taken too");
    /* And the strip is idempotent: a second run changes nothing. */
    const before = allText(t);
    run(t, "strip_roster_phones.mjs");
    assert.equal(allText(t), before);
  } finally { rmSync(t, { recursive: true, force: true }); }
});

test("the groups: one opaque key per number, a public number answers with it, nothing else does", () => {
  const groups = buildGroups({ known: new Map([["K1", N.k1], ["K2", N.k2]]), sources: new Map([["a", N.k1], ["z", N.other]]),
    registry: new Map([["r", N.k2]]), leaving: new Set(["src:a"]) });
  assert.deepEqual(groups, [["known:K1", "src:a"], ["known:K2", "reg:r"]]);
  const keys = phoneKeys(groups, { sources: [{ id: "z", phone: N.other }, { id: "new", phone: N.k2 }], registry: { r: { phone: N.k2 } } });
  assert.ok(isGroupKey(keys.keyOf("known:K1")));
  assert.equal(keys.keyOf("src:a"), keys.keyOf("known:K1"));
  assert.equal(keys.digits(N.k2), keys.keyOf("known:K2"), "a board added later with the licence row's number joins the roster row");
  assert.equal(keys.digits(N.other), digits10(N.other), "a number outside every group is its own ten digits");
  assert.notEqual(keys.keyOf("known:K1"), keys.keyOf("known:K2"));
  const row = { phone: N.k1, fax: N.k2, operator: "x" };
  assert.equal(stripContact(row), 2);
  assert.deepEqual(row, { operator: "x" });
});

/* ── every number, wherever it sits: keys, titles, notes ───────────────────
 * The checks above read `phone` fields. A number can also ride in a ledger
 * key (urlfinder keyed on it once) or a tooltip (the status page printed one
 * per board). The roster itself is no longer in the repo to compare against,
 * so this reads provenance instead: in the files the roster and the poll
 * write, every phone-shaped number must be one a permitted source publishes:
 * a manifest's own phone (own site, or a source with permission), a licence
 * roll, or the operator's own AgriCharts page for that host. Anything else in
 * those files, a key and a title attribute included, fails. Across every
 * other tracked JSON file no key may hold a number, and across every tracked
 * page no title attribute may hold one that is not permitted. Capture
 * folders (fixtures/, debug/) are the pages as fetched and are not published
 * by the site. */
const NUMBER = /(?<![\d.])(?:\+?1[-. ]?)?\(?([2-9]\d{2})\)?[-. ]?([2-9]\d{2})[-. ]?(\d{4})(?![\d.])/g;
const numbersIn = (s) => [...String(s).matchAll(NUMBER)].map((m) => m[1] + m[2] + m[3]);
const CAPTURES = /^(fixtures|debug|test\/fixtures)\//;
const tracked = () => execFileSync("git", ["ls-files", "-z"], { cwd: ROOT, encoding: "utf8" })
  .split("\0").filter((f) => f && !CAPTURES.test(f) && existsSync(join(ROOT, f)));

function permittedNumbers() {
  const P = new Set();
  const add = (p) => { const d = digits10(p); if (d && d.length === 10) P.add(d); };
  const walk = (o) => {
    if (Array.isArray(o)) o.forEach(walk);
    else if (o && typeof o === "object") for (const [k, v] of Object.entries(o)) {
      if (k === "phone" && typeof v === "string") add(v); else walk(v);
    }
  };
  const manifestDirs = [["sources", readdirSync(join(ROOT, "sources"))], [".", readdirSync(ROOT)]];
  for (const [dir, names] of manifestDirs) for (const n of names) {
    if (!n.endsWith(".json")) continue;
    let m; try { m = json(join(dir, n)); } catch { continue; }
    if (m && !Array.isArray(m) && typeof m.phone === "string") add(m.phone);
  }
  walk(places.registry);
  for (const p of ["data/registries.json", "geocodes/agricharts-published.json",
    ...readdirSync(join(ROOT, "data")).filter((n) => /^registry-.*\.json$/.test(n)).map((n) => "data/" + n)])
    if (existsSync(join(ROOT, p))) walk(json(p));
  return P;
}

/* The files the roster and the poll write into. */
const WRITTEN = [/^index\.html$/, /^data\/urlfinder\.json$/, /^data\/directory\.json$/, /^geocodes\/places\.json$/,
  /^data\/known-elevators\.json$/, /^data\/index\.json$/, /^data\/merged\//, /^data\/roster\//, /^data\/gaps\/.*\.csv$/];

/* Unpermitted numbers in one written file. urlfinder rows from a licence
   roll carry that roll's number, which may have changed since. */
function unpermitted(path, text, P) {
  let body = text;
  if (path === "data/urlfinder.json") {
    const u = JSON.parse(text);
    const rows = Object.entries(u.businesses || {}).map(([k, r]) =>
      [k, String(r?.source || "").startsWith("registry-") ? { ...r, phone: null } : r]);
    body = JSON.stringify(rows) + JSON.stringify({ ...u, businesses: undefined });
  }
  return numbersIn(body).filter((d) => !P.has(d)).length;
}
const keyNumbers = (o, P) => {
  let n = 0;
  const walk = (x) => {
    if (Array.isArray(x)) x.forEach(walk);
    else if (x && typeof x === "object") for (const [k, v] of Object.entries(x)) {
      n += numbersIn(k).filter((d) => !P.has(d)).length; walk(v);
    }
  };
  walk(o); return n;
};
const titleNumbers = (html, P) => [...html.matchAll(/\btitle\s*=\s*("[^"]*"|'[^']*')/gi)]
  .reduce((n, m) => n + numbersIn(m[1]).filter((d) => !P.has(d)).length, 0);

test("every number in a written file, a ledger key or a page title is a permitted one", () => {
  const P = permittedNumbers();
  assert.ok(P.size > 100, `the permitted numbers read back (${P.size})`);
  const files = tracked();
  const written = files.filter((f) => WRITTEN.some((re) => re.test(f)));
  for (const must of ["index.html", "data/urlfinder.json", "data/directory.json", "geocodes/places.json", "data/index.json"])
    assert.ok(written.includes(must), `${must} is scanned`);
  /* The poll's outputs are read as the first pass will write them, both when
     every writer ran and when every bake failed; the rest as committed. The
     merged shards are scanned whole, as the merge writes them. */
  for (const kind of ["baked", "failed"]) {
    const T = pollTree(kind);
    const scan = [...new Set([...written.filter((f) => !f.startsWith("data/merged/")),
      ...readdirSync(join(T, "data/merged")).map((n) => "data/merged/" + n)])];
    const bad = [];
    for (const f of scan) { const n = unpermitted(f, readOut(kind, f), P); if (n) bad.push(`${f}: ${n}`); }
    for (const f of files) {
      if (f.endsWith(".json")) {
        let o; try { o = JSON.parse(readOut(kind, f)); } catch { continue; }
        const n = keyNumbers(o, P); if (n) bad.push(`${f}: ${n} in keys`);
      } else if (f.endsWith(".html")) {
        const n = titleNumbers(readOut(kind, f), P); if (n) bad.push(`${f}: ${n} in titles`);
      }
    }
    assert.deepEqual(bad, [], `${kind}: numbers no permitted source publishes (counts only)`);
  }

  /* Planted: a number in a urlfinder key, and in a status-page tooltip. */
  const planted = "5555550142";
  assert.ok(!P.has(planted));
  const u = json("data/urlfinder.json");
  u.businesses[`ia|nowhere|acme ${planted}`] = { source: "barchart", phone: null };
  assert.equal(unpermitted("data/urlfinder.json", JSON.stringify(u), P), 1);
  assert.equal(keyNumbers(u, P), 1);
  const html = readOut("baked", "index.html")
    .replace(/<\/body>/i, `<td class="ct" title="Acme, (555) 555-0142">c</td></body>`);
  assert.equal(unpermitted("index.html", html, P), 1);
  assert.equal(titleNumbers(html, P), 1);
  /* A licence-roll row's own number is not a leak; its key still is. */
  const r = { businesses: { [`mo|x|y ${planted}`]: { source: "registry-mo", phone: "555-555-0142" } } };
  assert.equal(unpermitted("data/urlfinder.json", JSON.stringify(r), P), 1);
});

/* ── the pass's last step, on planted files ─────────────────────────────── */
test("the phone column guard puts each manifest's phone back, and only that", async () => {
  const { manifestPhones, permittedDigits, followIndex, followBoard, followMerged, followDirectory, followStatusPage } =
    await import("../lib/phone-column.mjs");
  const byId = manifestPhones([{ id: "a", phone: "319-555-0110" }, { id: "b", phone: null }]);
  const P = permittedDigits(byId);
  const index = { sources: [{ id: "a", phone: "(319) 555-0110" }, { id: "b", phone: "319-555-0111" }, { id: "gone", phone: "319-555-0112" }, { id: "c", phone: null }] };
  assert.equal(followIndex(index, byId), 2);
  assert.deepEqual(index.sources.map((r) => r.phone), ["(319) 555-0110", null, null, null]);
  const board = { source: { contact: { phone: "319-555-0111", email: null } } };
  assert.equal(followBoard(board, byId.get("b")), 1);
  assert.equal(board.source.contact.phone, null);
  assert.equal(followBoard({ source: { contact: { phone: "319 555 0110" } } }, byId.get("a")), 0);
  const place = { phone: "319-555-0111", bids: [{ source: "a" }, { source: "b" }] };
  assert.equal(followMerged(place, byId), 1);
  assert.equal(followMerged({ phone: "319-555-0110", bids: [{ source: "a" }] }, byId), 0);
  const dir = { elevators: [
    { id: "known:X|Y|Z|IA", phone: "319-555-0110" },
    { id: "a", phone: "319-555-0110" },
    { id: "b", phone: "319-555-0111", mergedFrom: [{ id: "known:Q", why: "dup-merge: phone 3195550111 (4 m)" }] },
  ] };
  followDirectory(dir, P);
  assert.equal("phone" in dir.elevators[0], false, "a grey pin keeps no phone, even one a manifest carries");
  /* A grey pin that names a clean source keeps that source's number, and only that. */
  const roll = "Iowa grain licence list, read 2026-12-21";
  const clean = new Map([["3195550120", new Set([roll])]]);
  const grey = { elevators: [
    { id: "known:R1", status: "known", phone: "319-555-0120", phoneSource: roll },
    { id: "known:R2", status: "known", phone: "319-555-0110", phoneSource: roll },
    { id: "known:R3", status: "known", phone: "319-555-0120", phoneSource: "Missouri grain licence list, read 2026-12-21" },
    { id: "known:R4", status: "known", phone: "319-555-0120" },
    { id: "reg:IA|x|y", status: "known", phone: "(319) 555-0120", phoneSource: roll },
    { id: "a", status: "read", phone: "319-555-0120", phoneSource: roll },
  ] };
  followDirectory(grey, P, clean);
  assert.deepEqual(grey.elevators.map((e) => e.phone ?? null), ["319-555-0120", null, null, null, "(319) 555-0120", null]);
  assert.deepEqual(grey.elevators.map((e) => e.phoneSource ?? null), [roll, null, null, null, roll, null]);
  assert.equal(dir.elevators[1].phone, "319-555-0110");
  assert.equal("phone" in dir.elevators[2], false);
  assert.doesNotMatch(JSON.stringify(dir), /0111/);
  const [html, n] = followStatusPage(`<tr><td class="ct" title="319-555-0111">319-555-0111</td><td class="ct" title="319-555-0110">319-555-0110</td><td>call 319.555.0112</td></tr>`, P);
  assert.equal(n, 2);
  assert.doesNotMatch(html, /0111|0112/);
  assert.match(html, /title="319-555-0110">319-555-0110</);
});

test("the poll pass, barchart and tidy run the guard before they commit, and it never holds the commit back", () => {
  const pass = readFileSync(join(ROOT, "scripts/one-pass.sh"), "utf8");
  const g = pass.indexOf("node scripts/phone_column_guard.mjs"), c = pass.indexOf('commit-and-push.sh" .commit-message');
  assert.ok(g > 0 && c > g, "the guard runs after every bake and before the commit");
  for (const bake of ["scripts/status.mjs", "scripts/build_directory.mjs", "scripts/merge_bids.mjs"])
    assert.ok(pass.indexOf(bake) < g, `${bake} runs before the guard`);
  const step = pass.slice(pass.lastIndexOf("\n", g) + 1, c);
  assert.match(step, /^timeout \d+s node scripts\/phone_column_guard\.mjs --skip-list "\$skip_list" \\\n\s+\|\| echo "::warning/,
    "a guard that dies is a warning, and the pass goes on to the commit");
  assert.doesNotMatch(step, /\bexit\b/, "nothing in the guard's step can end the pass");
  assert.doesNotMatch(pass.slice(pass.lastIndexOf("\n", g), g), /bake/, "the guard is not a bake a deadline can skip");
  for (const wf of ["barchart.yml", "tidy.yml"]) {
    const y = readFileSync(join(ROOT, ".github/workflows", wf), "utf8");
    const gi = y.indexOf("node scripts/phone_column_guard.mjs"), ci = y.indexOf("commit-and-push.sh");
    assert.ok(gi > 0 && ci > gi, `${wf} runs the guard before it commits`);
    assert.match(y.slice(gi, ci), /\|\| echo "::warning/, `${wf}: a guard that dies does not stop the commit`);
    assert.match(y.slice(gi, ci), /git reset -q --/, `${wf}: a file the guard could not read stays out`);
  }
  /* poll.mjs: a row the pass did not reach takes its manifest's phone. */
  const poll = readFileSync(join(ROOT, "scripts/poll.mjs"), "utf8");
  assert.match(poll, /carried\.push\(\{ \.\.\.rest, phone: s\.phone \?\? null,/);
});

/* The pass's own guard step, run for real in a scratch repository: the last
   commit carries roster numbers (as main does before the first pass), this
   pass wrote new prices, one manifest and two merged places are corrupt. */
test("a corrupt manifest or merged place never stops the prices, and no phone gets through", () => {
  const t = mkdtempSync(join(tmpdir(), "phone-pass-"));
  try {
    const w = (p, s) => { mkdirSync(join(t, p, ".."), { recursive: true }); writeFileSync(join(t, p), typeof s === "string" ? s : JSON.stringify(s, null, 1) + "\n"); };
    for (const f of ["scripts/phone_column_guard.mjs", "lib/phone-column.mjs", "lib/roster-phones.mjs", "lib/clean-phones.mjs",
      "lib/orgkey.mjs", "lib/agricharts-published.mjs",
      /* the phone record (lib/phone-record.mjs) and what it reads with */
      "lib/phone-record.mjs", "lib/own-site-phones.mjs", "lib/own-site-keep.mjs", "lib/area-codes.mjs", "lib/cdp.mjs", "lib/ua.mjs",
      "lib/stopped-hosts.mjs", "lib/elevsites.mjs"]) w(f, readFileSync(join(ROOT, f), "utf8"));
    w("sources/a.json", { id: "a", phone: null });
    w("sources/b.json", { id: "b", phone: "319-555-0131" });
    /* c's number is recorded (its note names the operator's own page), so it is published */
    w("sources/c.json", { id: "c", phone: "319-555-0130", note: "Address and phone are the operator's own." });
    w("data/index.json", { sources: [{ id: "a", phone: "319-555-0110", cash: 4.01 }, { id: "b", phone: "319-555-0131", cash: 4.02 },
      { id: "c", phone: "319-555-0130", cash: 4.03 }] });
    w("data/a.json", { source: { contact: { phone: "319-555-0110" } }, cash: 4.01 });
    w("data/b.json", { source: { contact: { phone: "319-555-0131" } }, cash: 4.02 });
    w("data/merged/p1.json", { phone: "319-555-0110", bids: [{ source: "a" }] });
    w("data/merged/p2.json", { phone: "319-555-0131", bids: [{ source: "b" }] });
    w("index.html", `<td class="ct" title="319-555-0110">319-555-0110</td>`);
    const git = (...a) => execFileSync("git", a, { cwd: t, encoding: "utf8" });
    git("init", "-q"); git("-c", "user.name=t", "-c", "user.email=t@t", "add", "-A");
    git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "last pass");
    /* This pass: new prices, then three files go bad. */
    w("data/index.json", { sources: [{ id: "a", phone: "319-555-0110", cash: 5.01 }, { id: "b", phone: "319-555-0131", cash: 5.02 },
      { id: "c", phone: "319-555-0130", cash: 5.03 }] });
    w("data/a.json", { source: { contact: { phone: "319-555-0110" } }, cash: 5.01 });
    w("sources/b.json", "{ not json");
    w("data/merged/p2.json", "{ not json");
    w("data/merged/p3.json", "{ new and not json");
    git("add", "data/");
    const pass = readFileSync(join(ROOT, "scripts/one-pass.sh"), "utf8");
    const step = pass.slice(pass.indexOf('stage "phone column"'), pass.indexOf('stage "commit and push"'));
    const r = spawnSync("bash", ["-c", `set -euo pipefail\nstage() { :; }\n${step}\ngit -c user.name=t -c user.email=t@t commit -qm prices && echo COMMITTED`],
      { cwd: t, encoding: "utf8" });
    assert.equal(r.status, 0, "the pass went on");
    assert.match(r.stdout, /COMMITTED/);
    const shown = (p) => git("show", `HEAD:${p}`);
    assert.deepEqual(JSON.parse(shown("data/index.json")).sources.map((x) => x.cash), [5.01, 5.02, 5.03], "this pass's prices are committed");
    const committed = git("show", "HEAD", "--stat", "--format=") + ["data/index.json", "data/a.json", "data/b.json", "data/merged/p1.json", "data/merged/p2.json", "index.html"].map(shown).join("");
    for (const p of ["data/index.json", "data/a.json", "data/b.json", "data/merged/p1.json", "data/merged/p2.json", "index.html"]) assert.doesNotMatch(shown(p), /0110|0131/, p);
    assert.doesNotMatch(committed, /0110|0131/, "no number its manifest does not carry, and none from a manifest that cannot be read");
    assert.match(shown("data/index.json"), /319-555-0130/, "a readable manifest's own number stays");
    assert.equal(JSON.parse(shown("data/merged/p2.json")).phone, null, "the corrupt merged place was put back from the last commit and checked");
    assert.throws(() => shown("data/merged/p3.json"), "a file that could not be read or put back is left out of the commit");
    assert.match(r.stdout + r.stderr, /left out of this commit/);
    /* And a guard that dies outright: a warning, and the next prices still go in. */
    w("scripts/phone_column_guard.mjs", "throw new Error('boom');\n");
    w("data/c.json", { source: { contact: { phone: "319-555-0130" } }, cash: 6.03 });
    const r2 = spawnSync("bash", ["-c", `set -euo pipefail\nstage() { :; }\n${step}\ngit -c user.name=t -c user.email=t@t commit -qm prices && echo COMMITTED`],
      { cwd: t, encoding: "utf8" });
    assert.equal(r2.status, 0);
    assert.match(r2.stdout, /::warning title=phone column::/);
    assert.equal(JSON.parse(git("show", "HEAD:data/c.json")).cash, 6.03);
  } finally { rmSync(t, { recursive: true, force: true }); }
});

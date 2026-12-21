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
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync, mkdtempSync, mkdirSync, writeFileSync, cpSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { rosterContactLeft, ownPhoneCited, COPIED_FROM_ROSTER, operatorPublishes, digits10, isGroupKey, buildGroups, phoneKeys, stripContact }
  from "../lib/roster-phones.mjs";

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
function manifestPhoneProblem(m, groupOfId = groupOf, registry = places.registry || {}, published = PUBLISHED) {
  const d = digits10(m.phone);
  if (!d) return null;
  if (operatorPublishes(m, published)) return null;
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

/* ── the guard, on the committed files ─────────────────────────────────── */

test("the roster's three copies carry no phone, fax, contact or email", () => {
  assert.equal(rosterRowsLeaking(Object.values(places.known || {})), 0, "geocodes/places.json known");
  assert.equal(rosterRowsLeaking(json("data/known-elevators.json").elevators || []), 0, "data/known-elevators.json");
  for (const f of readdirSync(join(ROOT, "data/roster")).filter((f) => f.endsWith(".json")))
    assert.equal(rosterRowsLeaking(json("data/roster/" + f).facilities || []), 0, "data/roster/" + f);
  /* The same rule, planted: one row with a number is one leak. */
  const planted = [{ operator: "Test Grain", phone: "(319) 555-0100" }, { operator: "Test Grain", phone: null }, { contact: { phone: "" } }];
  assert.equal(rosterRowsLeaking(planted), 1);
  assert.deepEqual(rosterContactLeft({ fax: "319-555-0101" }), ["fax"]);
});

test("the directory's grey roster pins carry no phone, and no row carries a group key", () => {
  const d = json("data/directory.json");
  const known = d.elevators.filter((e) => String(e.id).startsWith("known:"));
  assert.ok(known.length > 1000, `only ${known.length} roster pins: the grey pins are meant to stay`);
  assert.equal(known.filter((e) => e.phone != null).length, 0, "a roster pin has a phone again");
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
});

test("the poll's copies follow a withheld manifest", () => {
  const withheld = manifests().filter(({ file, m }) => file.startsWith("sources/") && m.phone == null && groupOf.has("src:" + m.id))
    .map(({ m }) => m.id);
  assert.ok(withheld.length > 400, `${withheld.length} withheld manifests: the strip has not run`);
  const index = new Map((json("data/index.json").sources || []).map((s) => [s.id, s]));
  const leaks = [];
  for (const id of withheld) {
    if (index.get(id)?.phone != null) leaks.push(`data/index.json ${id}`);
    const p = join(ROOT, "data", id + ".json");
    if (existsSync(p) && JSON.parse(readFileSync(p, "utf8"))?.source?.contact?.phone != null) leaks.push(`data/${id}.json`);
  }
  assert.deepEqual(leaks, []);
  /* A merged place's phone is one of its own sources' (scripts/merge_bids.mjs). */
  const phoneOf = new Map();
  for (const { file, m } of manifests()) if (file.startsWith("sources/") && digits10(m.phone)) phoneOf.set(m.id, digits10(m.phone));
  for (const [id, s] of index) if (digits10(s.phone)) phoneOf.set(id, digits10(s.phone));
  const stray = [];
  for (const f of readdirSync(join(ROOT, "data/merged")).filter((f) => f.endsWith(".json"))) {
    const j = JSON.parse(readFileSync(join(ROOT, "data/merged", f), "utf8"));
    const d = digits10(j.phone);
    if (d && !(j.bids || []).some((b) => phoneOf.get(b.source) === d)) stray.push(f);
  }
  assert.deepEqual(stray, [], "a merged place carries a phone none of its sources publishes");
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
  const bad = [];
  for (const f of written) { const n = unpermitted(f, readFileSync(join(ROOT, f), "utf8"), P); if (n) bad.push(`${f}: ${n}`); }
  for (const f of files) {
    if (f.endsWith(".json")) {
      let o; try { o = json(f); } catch { continue; }
      const n = keyNumbers(o, P); if (n) bad.push(`${f}: ${n} in keys`);
    } else if (f.endsWith(".html")) {
      const n = titleNumbers(readFileSync(join(ROOT, f), "utf8"), P); if (n) bad.push(`${f}: ${n} in titles`);
    }
  }
  assert.deepEqual(bad, [], "numbers no permitted source publishes (counts only)");

  /* Planted: a number in a urlfinder key, and in a status-page tooltip. */
  const planted = "5555550142";
  assert.ok(!P.has(planted));
  const u = json("data/urlfinder.json");
  u.businesses[`ia|nowhere|acme ${planted}`] = { source: "barchart", phone: null };
  assert.equal(unpermitted("data/urlfinder.json", JSON.stringify(u), P), 1);
  assert.equal(keyNumbers(u, P), 1);
  const html = readFileSync(join(ROOT, "index.html"), "utf8")
    .replace(/<\/body>/i, `<td class="ct" title="Acme, (555) 555-0142">c</td></body>`);
  assert.equal(unpermitted("index.html", html, P), 1);
  assert.equal(titleNumbers(html, P), 1);
  /* A licence-roll row's own number is not a leak; its key still is. */
  const r = { businesses: { [`mo|x|y ${planted}`]: { source: "registry-mo", phone: "555-555-0142" } } };
  assert.equal(unpermitted("data/urlfinder.json", JSON.stringify(r), P), 1);
});

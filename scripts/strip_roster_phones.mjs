#!/usr/bin/env node
/*
 * strip_roster_phones.mjs: take every phone number that came from the Barchart
 * roster out of the public files, and keep the map exactly as it was.
 *
 * Owner decision, 2026-12-21: keep the grey "known" pins, publish none of the
 * roster's phone numbers. See lib/roster-phones.mjs for why the numbers leave
 * as groups of ids instead of simply being deleted.
 *
 * What it does, in one pass, while the numbers are still on disk:
 *   1. reads the roster's numbers from its three copies (geocodes/places.json
 *      `known`, data/known-elevators.json, data/roster/barchart-roster-*.json);
 *   2. decides which manifests carry a roster number as their phone: the
 *      number matches the roster and the note does not name the elevator's own
 *      page or a licence roll as its source (lib/roster-phones.mjs OWN_PHONE);
 *   3. writes geocodes/roster-phone-groups.json, the ids that shared each
 *      number that leaves (no digits);
 *   4. removes the contact fields from every roster row, nulls the phone on
 *      those manifests, and blanks a roster number quoted in a manifest's note;
 *   5. carries the same nulls into the files the poll copies a manifest's phone
 *      into (data/index.json, data/<id>.json, data/merged/*.json), by the rule
 *      the poll and scripts/merge_bids.mjs use, so nothing waits for a pass;
 *   6. clears the roster's numbers from data/urlfinder.json and
 *      data/gaps/website-candidates.csv (written by scripts/urlfinder.mjs,
 *      which needs the network).
 * Then run scripts/build_directory.mjs and scripts/gap_lists.mjs.
 *
 * Idempotent: a second run finds no roster number and changes nothing (the
 * groups file is kept when there is nothing left to group).
 *
 * Prints counts only. Never a number.
 *
 *     node scripts/strip_roster_phones.mjs [--dry]
 */
import { readFileSync, writeFileSync, readdirSync, existsSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildGroups, digits10, ownPhoneCited, rosterPhoneCited, stripContact, operatorPublishes } from "../lib/roster-phones.mjs";
import { ownSiteSourced } from "../lib/own-site-phones.mjs";
import { phoneRecordOf } from "../lib/phone-record.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DRY = process.argv.includes("--dry");
const P = (...a) => join(ROOT, ...a);
const readJ = (p) => JSON.parse(readFileSync(p, "utf8"));
const counts = {};
/* Nothing is written until every file has passed its check. */
const pending = [];
const put = (path, txt) => pending.push([path, txt]);
const bump = (k, n = 1) => { counts[k] = (counts[k] ?? 0) + n; };

/* Each file keeps the layout its writer gives it. */
const indentOf = (txt) => (/^\{\n( +)"/.exec(txt)?.[1].length ?? 0);
function writeLike(path, before, obj) {
  const ind = indentOf(before);
  const out = (ind ? JSON.stringify(obj, null, ind) : JSON.stringify(obj)) + (before.endsWith("\n") ? "\n" : "");
  if (out !== before) { bump("filesChanged"); put(path, out); }
}

/* ── 1. the roster's numbers ─────────────────────────────────────────── */
const placesPath = P("geocodes/places.json");
const placesTxt = readFileSync(placesPath, "utf8");
const places = JSON.parse(placesTxt);
const knownElPath = P("data/known-elevators.json");
const knownElTxt = readFileSync(knownElPath, "utf8");
const knownEl = JSON.parse(knownElTxt);
const rosterDir = P("data/roster");
const rosterFiles = existsSync(rosterDir) ? readdirSync(rosterDir).filter((f) => /^barchart-roster-.*\.json$/.test(f)) : [];

const rosterDigits = new Set();
const knownPhone = new Map();
for (const [kid, k] of Object.entries(places.known || {})) {
  const d = digits10(k.phone); if (d) { rosterDigits.add(d); knownPhone.set(kid, d); }
}
for (const e of knownEl.elevators || []) {
  const d = digits10(e.phone); if (!d) continue;
  rosterDigits.add(d);
  const kid = String(e.elevatorId ?? e.locationId ?? "").trim();
  if (kid && !knownPhone.has(kid)) knownPhone.set(kid, d);
}
const rosters = rosterFiles.map((f) => { const t = readFileSync(join(rosterDir, f), "utf8"); return { f, t, j: JSON.parse(t) }; });
for (const r of rosters) for (const x of r.j.facilities || []) { const d = digits10(x.phone); if (d) rosterDigits.add(d); }
counts.rosterNumbers = rosterDigits.size;

/* ── 2. manifests ────────────────────────────────────────────────────── */
const manifests = [];
for (const f of readdirSync(P("sources")).filter((f) => f.endsWith(".json")))
  manifests.push({ path: P("sources", f), where: "sources" });
for (const f of readdirSync(ROOT).filter((f) => f.endsWith(".json") && f !== "package.json" && f !== "package-lock.json"))
  manifests.push({ path: P(f), where: "root" });
for (const m of manifests) {
  m.txt = readFileSync(m.path, "utf8");
  try { m.j = JSON.parse(m.txt); } catch { m.j = null; }
}
const isManifest = (j) => j && typeof j === "object" && !Array.isArray(j) && typeof j.id === "string" && "operator" in j && "platform" in j;
const PUBLISHED = existsSync(P("geocodes/agricharts-published.json")) ? readJ(P("geocodes/agricharts-published.json")) : null;
const OWN_SITE = existsSync(P("data/own-site-phones.json")) ? readJ(P("data/own-site-phones.json")) : { hosts: {} };
const RECORD_CTX = { published: PUBLISHED, ownSite: OWN_SITE, registry: places.registry ?? {},
                     registryOn: /^\d{4}-\d\d-\d\d/.test(String(places.generated ?? "")) ? places.generated.slice(0, 10) : null };
const leaving = new Set();
const sourcePhone = new Map();
for (const m of manifests) {
  if (!isManifest(m.j)) { m.skip = true; continue; }
  const d = digits10(m.j.phone);
  if (m.where === "sources" && d) sourcePhone.set(m.j.id, d);
  /* A licence roll is public and is its own source: a manifest that names its
     licence row (registryId) and carries that row's number keeps it. */
  const rollNumber = [].concat(m.j.registryId ?? [],
    [...String(m.j.note ?? "").matchAll(/registry\["([^"]+)"\]/g)].map((x) => x[1])).some((r) =>
    digits10(places.registry?.[String(r).replace(/^reg:/, "")]?.phone) === d);
  /* Read on the elevator's own website (scripts/own-site-phones.mjs), and the
     run's record backs it: that site, that day, this board, this number. */
  const ownList = operatorPublishes(m.j, PUBLISHED) || ownSiteSourced(m.j, OWN_SITE);
  m.withhold = Boolean(d && rosterDigits.has(d) && !ownPhoneCited(m.j.note) && !rollNumber && !ownList);
  /* The note says the phone is the roster's: withheld even where the roster
     has since dropped or changed that row. */
  if (d && !m.withhold && !ownList && rosterPhoneCited(m.j.note)) { m.withhold = true; bump("manifestPhonesTheNoteSaysAreTheRosters"); }
  /* "N/A" is what the roster printed where it had no number, copied by the
     generators that took the first roster hit. Not a phone either way. */
  if (typeof m.j.phone === "string" && !/\d/.test(m.j.phone)) { m.withhold = true; bump("manifestPlaceholderPhonesCleared"); }
  /* NO RECORDED CLEAN SOURCE AT ALL (2026-12-23, lib/phone-record.mjs): held too,
     roster number or not. The owner's rule is a clean source, recorded. */
  if (d && !m.withhold && !phoneRecordOf(m.j, RECORD_CTX)) {
    m.withhold = true; m.unrecorded = d; bump("manifestPhonesWithNoRecordedSource");
  }
  m.keptOwn = Boolean(d && rosterDigits.has(d) && !m.withhold);
  if (m.withhold && m.where === "sources") leaving.add("src:" + m.j.id);
}

/* ── 3. the groups ───────────────────────────────────────────────────── */
const regPhone = new Map(Object.entries(places.registry || {}).map(([rid, r]) => [rid, r.phone]).filter(([, p]) => digits10(p)));
const groupsPath = P("geocodes/roster-phone-groups.json");
if (knownPhone.size || leaving.size) {
  const fresh = buildGroups({ known: knownPhone, sources: sourcePhone, registry: regPhone, leaving });
  /* A later run sees fewer numbers (the first one took them away), so it adds
     to the groups on file and never replaces them: a member keeps its group. */
  const groups = existsSync(groupsPath) ? readJ(groupsPath).groups.map((g) => [...g]) : [];
  const at = new Map(); groups.forEach((g, i) => g.forEach((id) => at.set(id, i)));
  for (const g of fresh) {
    const i = g.map((id) => at.get(id)).find((x) => x !== undefined);
    if (i === undefined) { groups.push(g); g.forEach((id) => at.set(id, groups.length - 1)); continue; }
    for (const id of g) if (!at.has(id)) { groups[i].push(id); at.set(id, i); }
    groups[i].sort();
  }
  counts.groups = groups.length;
  const body = {
    note: "Ids that shared one telephone number when the Barchart roster's numbers were taken out of the public " +
          "files (2026-12-21). No numbers: each group is one number, and scripts/build_directory.mjs compares the " +
          "members on the group instead of the digits, so the map keeps every pin and every fold it had. " +
          "known:<id> is a roster row, src:<id> a manifest, reg:<key> a licence row. See lib/roster-phones.mjs.",
    groups,
  };
  const before = existsSync(groupsPath) ? readFileSync(groupsPath, "utf8") : "";
  const out = JSON.stringify(body, null, 1).replace(/\[\n\s+("[^"\n]*"(,\n\s+"[^"\n]*")*)\n\s+\]/g,
    (_, inner) => "[" + inner.replace(/,\n\s+/g, ", ") + "]") + "\n";
  if (out !== before) { bump("filesChanged"); put(groupsPath, out); }
} else counts.groups = "kept (nothing left to group)";

/* ── 4. the roster rows and the manifests ────────────────────────────── */
/* The roster's three copies are written by Python (build_geocodes.py,
   sync_known.py) with its own key order and number format, which a JSON
   round trip here would change on thousands of lines. So the contact lines are
   taken out of the text, between `from` and `to`, and the result is checked
   against the same rows stripped as objects: equal, or nothing is written. */
const CONTACT_LINE = /^\s*"(phone|fax|contact|contactName|email|tel)": (null|true|false|-?[\d.]+|"(?:[^"\\]|\\.)*"),?$/;
function stripLines(txt, from = 0, to = Infinity) {
  const lines = txt.split("\n"), out = [];
  let n = 0;
  lines.forEach((l, i) => {
    if (i >= from && i < to && CONTACT_LINE.test(l)) {
      if (!/,$/.test(l) && out.length) out[out.length - 1] = out[out.length - 1].replace(/,$/, "");
      if (!/: null,?$/.test(l) && !/: "",?$/.test(l)) n++;
      return;
    }
    out.push(l);
  });
  return { txt: out.join("\n"), n };
}
const same = (a, b) => JSON.stringify(sortKeys(a)) === JSON.stringify(sortKeys(b));
const sortKeys = (o) => Array.isArray(o) ? o.map(sortKeys)
  : o && typeof o === "object" ? Object.fromEntries(Object.keys(o).sort().map((k) => [k, sortKeys(o[k])])) : o;
function stripFile(path, txt, obj, rowsOf, sectionKey, label) {
  let from = 0, to = Infinity;
  if (sectionKey) {
    const lines = txt.split("\n");
    from = lines.indexOf(` "${sectionKey}": {`);
    if (from < 0) throw new Error(`${path}: no "${sectionKey}" section at the top level`);
    to = lines.findIndex((l, i) => i > from && /^ \},?$/.test(l));
  }
  const { txt: out, n } = stripLines(txt, from, to);
  for (const r of rowsOf(obj)) stripContact(r);
  if (!same(JSON.parse(out), obj)) throw new Error(`${path}: the line edit does not match the object edit; nothing written`);
  bump(label, n);
  if (out !== txt) { bump("filesChanged"); put(path, out); }
}
stripFile(placesPath, placesTxt, places, (j) => Object.values(j.known || {}), "known", "placesKnownFieldsDropped");
stripFile(knownElPath, knownElTxt, knownEl, (j) => j.elevators || [], null, "knownElevatorsFieldsDropped");
for (const r of rosters)
  stripFile(join(rosterDir, r.f), r.t, r.j, (j) => j.facilities || [], null, "rosterFileFieldsDropped");

/* A roster number quoted in a manifest's own words. */
const NUM = /(?<!\d)(?:\+?1[-. ]?)?\(?(\d{3})\)?[-. ]?(\d{3})[-. ]?(\d{4})(?!\d)/g;
const blankRoster = (s, keep) => typeof s !== "string" ? s : s.replace(NUM, (m, a, b, c) => {
  const d = a + b + c;
  if (!rosterDigits.has(d) || d === keep) return m;
  bump("noteNumbersBlanked");
  return "(phone withheld)";
});
const withheldIds = new Set();
/* Manifests are often laid out by hand (bands on one line), so they are edited
   as text too, and checked against the same edit made on the object. */
for (const m of manifests) {
  if (m.skip) continue;
  const obj = JSON.parse(m.txt);
  let txt = m.txt;
  if (m.withhold) {
    obj.phone = null; m.j.phone = null;
    txt = txt.replace(/^(\s*"phone":\s*)"(?:[^"\\]|\\.)*"/m, "$1null");
    bump(m.where === "sources" ? "manifestPhonesWithheld" : "rootManifestPhonesWithheld");
    withheldIds.add(m.j.id);
  } else if (m.keptOwn) bump("manifestPhonesKeptOwnSource");
  const keep = digits10(obj.phone);
  /* Every string in the file (note, retired, _pending, ...), not the phone itself. */
  const walk = (o) => { for (const [k, v] of Object.entries(o)) {
    if (typeof v === "string" && !(k === "phone" && o === obj)) o[k] = blankRoster(v, keep);
    else if (v && typeof v === "object") walk(v); } };
  walk(obj);
  txt = txt.replace(NUM, (mm, a, b, c) => (rosterDigits.has(a + b + c) && a + b + c !== keep ? "(phone withheld)" : mm));
  /* A held number with no recorded source, quoted elsewhere in its own manifest. */
  if (m.unrecorded) {
    const hide = (v) => typeof v === "string" ? v.replace(NUM, (mm, a, b, c) => (a + b + c === m.unrecorded ? (bump("noteNumbersBlanked"), "(phone withheld)") : mm)) : v;
    const walk2 = (o) => { for (const [k, v] of Object.entries(o)) {
      if (typeof v === "string" && !(k === "phone" && o === obj)) o[k] = hide(v);
      else if (v && typeof v === "object") walk2(v); } };
    walk2(obj);
    txt = txt.replace(NUM, (mm, a, b, c) => (a + b + c === m.unrecorded ? "(phone withheld)" : mm));
  }
  if (!same(JSON.parse(txt), obj)) throw new Error(`${m.path}: the text edit does not match the object edit; nothing written`);
  if (txt !== m.txt) { bump("filesChanged"); put(m.path, txt); }
}

/* ── 5. the poll's copies ───────────────────────────────────────────── */
/* Every manifest a group names whose phone is now null, not only the ones
   this run withheld: after a merge of main the poll's copies may hold the old
   number again until its next pass, and this puts them back in step. */
if (existsSync(groupsPath)) {
  const inGroup = new Set(readJ(groupsPath).groups.flat());
  for (const m of manifests)
    if (!m.skip && m.where === "sources" && m.j.phone == null && inGroup.has("src:" + m.j.id)) withheldIds.add(m.j.id);
}
for (const p of pending) if (p[0] === groupsPath) {
  for (const id of JSON.parse(p[1]).groups.flat()) {
    const m = manifests.find((x) => !x.skip && x.where === "sources" && "src:" + x.j.id === id);
    if (m && m.j.phone == null) withheldIds.add(m.j.id);
  }
}
const manifestPhone = new Map();
for (const m of manifests) if (!m.skip && m.where === "sources") manifestPhone.set(m.j.id, m.j.phone ?? null);
const indexPath = P("data/index.json");
let idx = { sources: [] };
if (existsSync(indexPath)) {
  const t = readFileSync(indexPath, "utf8"), j = JSON.parse(t);
  idx = j;
  for (const s of j.sources || []) if (withheldIds.has(s.id) && s.phone != null) { s.phone = null; bump("indexPhonesWithheld"); }
  writeLike(indexPath, t, j);
}
const shardPhone = new Map();
for (const id of manifestPhone.keys()) {
  const p = P("data", id + ".json");
  if (!existsSync(p)) continue;
  const t = readFileSync(p, "utf8");
  let j; try { j = JSON.parse(t); } catch { continue; }
  const c = j?.source?.contact;
  if (c && withheldIds.has(id) && c.phone != null) { c.phone = null; bump("shardPhonesWithheld"); writeLike(p, t, j); }
  shardPhone.set(id, c?.phone ?? j?.source?.phone ?? null);
}
/* scripts/merge_bids.mjs: the index's copy, else the source file's; the first of a place's bids that has one. */
const phoneOf = new Map();
for (const s of idx.sources || []) {
  const ph = String(s.phone || manifestPhone.get(s.id) || "").trim();
  if (ph) phoneOf.set(s.id, ph);
}
const mergedDir = P("data/merged");
if (existsSync(mergedDir)) for (const f of readdirSync(mergedDir).filter((f) => f.endsWith(".json"))) {
  const p = join(mergedDir, f), t = readFileSync(p, "utf8");
  let j; try { j = JSON.parse(t); } catch { continue; }
  if (!j || j.phone == null) continue;
  if (!rosterDigits.has(digits10(j.phone)) && !(j.bids || []).some((b) => withheldIds.has(b.source))) continue;
  const now = (j.bids || []).map((b) => phoneOf.get(b.source)).find(Boolean) || null;
  if (now === j.phone) continue;
  j.phone = now; bump("mergedShardPhonesChanged");
  writeLike(p, t, j);
}

/* ── 6. urlfinder's ledger and its worklist ──────────────────────────── */
const ufPath = P("data/urlfinder.json");
if (existsSync(ufPath)) {
  const t = readFileSync(ufPath, "utf8"), j = JSON.parse(t);
  for (const b of Object.values(j.businesses || {}))
    if (b && b.phone && (b.source === "barchart" || rosterDigits.has(digits10(b.phone))) && !/^registry/.test(b.source || "")) {
      b.phone = null; bump("urlfinderPhonesWithheld");
    }
  writeLike(ufPath, t, j);
}
const wcPath = P("data/gaps/website-candidates.csv");
if (existsSync(wcPath)) {
  const t = readFileSync(wcPath, "utf8");
  const lines = t.split("\n");
  const head = lines[0].split(",");
  const iPhone = head.indexOf("phone"), iSource = head.indexOf("source");
  /* Split on commas outside quotes, and put the line back with the one field blanked. */
  const cells = (l) => { const out = []; let cur = "", q = false;
    for (const ch of l) { if (ch === '"') q = !q; if (ch === "," && !q) { out.push(cur); cur = ""; } else cur += ch; }
    out.push(cur); return out; };
  const out = lines.map((l, i) => {
    if (!i || !l || iPhone < 0) return l;
    const c = cells(l);
    const src = (c[iSource] || "").replace(/"/g, "");
    if (c[iPhone] && (src === "barchart" || (rosterDigits.has(digits10(c[iPhone])) && !/^registry/.test(src)))) {
      c[iPhone] = ""; bump("websiteCandidatePhonesWithheld");
    }
    return c.join(",");
  }).join("\n");
  if (out !== t) { bump("filesChanged"); put(wcPath, out); }
}

if (!DRY) for (const [p, t] of pending) writeFileSync(p, t);
console.log(JSON.stringify(counts, null, 1));

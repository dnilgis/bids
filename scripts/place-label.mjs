/* WHERE A BOARD LABEL IS, WHEN THE ROSTER AND THE DIRECTORY DO NOT SAY.
 *
 * 2026-12-09. The same placement scripts/stonehedge-manifests.mjs has used
 * since 2026-12-08 (placeLabel), for any generator: CIH (cih-manifests.mjs) and
 * the co-ops that render their own board (own-board-manifests.mjs). The rule
 * behind it (STANDING-DECISIONS Nov 10): never drop an elevator because we
 * cannot place it or price it. A label is published, placed by the best
 * evidence on file, and says which:
 *
 *   licence-roll  a licence row of THIS operator names the town, in one of the
 *                 operator's states.
 *   zip-table     the town is a USPS place name (geocodes/zip-towns.json) in
 *                 exactly one of the operator's states. Coordinate: that ZIP's
 *                 centroid (data/zips), only when the town has one ZIP.
 *   directory     a known elevator row (geocodes/places.json known or registry,
 *                 never data/directory.json), in exactly one of the
 *                 operator's states, is at a place of that name, and the board
 *                 marked the label as a place (a generic or compass word). Town
 *                 only; another business's coordinate is never borrowed.
 *   board-label   none of those. Published in the operator's state, needsTown,
 *                 no coordinate.
 *
 * The operator's states come from its own evidence rows (its manifests, its
 * licence rows, its known elevator rows), never from a guess about how far it
 * reaches: a town of the same name 200 miles off in a state the operator has
 * no yard in is not evidence.
 *
 * One reading is added to the StoneX ones: a label that ends in a buyer's name
 * ("Sheffield Bartlett", Bartlett Grain's yard at Sheffield) is also read
 * without it. */
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { operatorKey } from "../lib/orgkey.mjs";
import { labelCores, townSpelling, isCompanyLabel } from "./stonehedge-manifests.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const rd = (p) => readFileSync(ROOT + p, "utf8");
const norm = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "");
const tidy = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
/* Every known and licence row as { operator, location, state }. */
export function knownRows(geo) {
  return [...Object.values(geo.known || {}), ...Object.values(geo.registry || {})]
    .map((v) => ({ operator: v.operator ?? null, location: v.location ?? null, state: v.state ?? null }));
}
export const opKey = (name) => operatorKey(String(name ?? "")).replace(/NONSTOCK$/, "");
const TRAILING = /\s+(grain|elevator)$/i;

let T = null;
function tables() {
  if (T) return T;
  const geo = JSON.parse(rd("geocodes/places.json"));
  const zt = JSON.parse(rd("geocodes/zip-towns.json")).zips || {};
  const zipsOf = new Map();
  for (const [z, [c, st]] of Object.entries(zt)) {
    const k = `${norm(c)}|${st}`;
    if (!zipsOf.has(k)) zipsOf.set(k, []);
    zipsOf.get(k).push(z);
  }
  const zc = {};
  for (const f of readdirSync(ROOT + "data/zips").filter((x) => /^\d\d\.json$/.test(x)))
    Object.assign(zc, JSON.parse(rd("data/zips/" + f)));
  /* THE KNOWN ROWS, FROM THE FILES THAT HOLD THEM, NEVER FROM
     data/directory.json. The directory is rebuilt by every poll, and it files
     each board we publish in place of the known row it matches: a manifest's
     own publication removed the evidence that had decided its reason
     (fivestar-reicksviewmilling, 2026-12-09), and a manifest read back from it
     became its own evidence (cedarcountycoop-gpc, 2026-12-09). These are the
     rows build_directory.mjs starts from: geocodes/places.json `known` (built
     from data/known-elevators.json) and `registry` (from data/registries.json),
     written only by build_geocodes.py in sync_known.yml and registries.yml,
     the two jobs that run scripts/regen-manifests.mjs before they commit. */
  const dir = knownRows(geo);
  const dirTowns = new Map();
  for (const e of dir) {
    if (!e.state || !e.location) continue;
    const k = `${norm(e.location)}|${e.state}`;
    if (!dirTowns.has(k)) dirTowns.set(k, e.location);
  }
  return (T = { geo, zipsOf, zc, dir, dirTowns });
}

/* The states an operator has evidence in: its licence rows and known rows
   (by operatorKey), plus any states the caller already holds (its manifests,
   its roster rows). */
export function evidenceStates(operator, extra = []) {
  const { geo, dir } = tables();
  const key = opKey(operator);
  const st = new Set(extra.filter(Boolean));
  if (key) {
    for (const v of Object.values(geo.registry || {})) if (v.state && opKey(v.operator) === key) st.add(v.state);
    for (const e of dir) if (e.state && e.operator && opKey(e.operator) === key) st.add(e.state);
  }
  return [...st].sort();
}

/* The state most of the given states are, for a label nothing places. */
export function homeState(states) {
  const tally = new Map();
  for (const s of states.filter(Boolean)) tally.set(s, (tally.get(s) ?? 0) + 1);
  return [...tally].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? null;
}

/* Every reading of a label as a town: StoneX's (labelCores), plus the label
   with a trailing buyer's name taken off, plus any the caller adds. */
export function cores(label, operator, more = []) {
  const out = [...labelCores(label, operator)];
  const seen = new Set(out.map((c) => norm(c.core)));
  const add = (core, compass = false) => { const c = tidy(core); if (c && !seen.has(norm(c))) { seen.add(norm(c)); out.push({ core: c, compass }); } };
  const words = tidy(String(label).replace(/\([^)]*\)/g, " ")).split(" ");
  for (let n = 1; n < words.length; n++) {
    const tail = words.slice(words.length - n).join(" ");
    if (isCompanyLabel(tail)) add(words.slice(0, words.length - n).join(" ").replace(TRAILING, ""));
  }
  for (const m of more) add(m);
  return out;
}

/* Where a label is. `states` are the operator's evidence states, `home` the
   state to publish in when nothing places it. Pure; reads the tables only. */
export function placeLabel({ label, operator, states, home, more = [], marked = null }) {
  const t = tables();
  const key = opKey(operator);
  const cs = cores(label, operator, more);
  const unique = (hits) => { const ks = new Set(hits.map((h) => `${norm(h.town)}|${h.state}`)); return ks.size === 1 ? hits : null; };
  let hits = [];
  if (key)
    for (const { core, compass } of cs)
      for (const [rid, v] of Object.entries(t.geo.registry || {}))
        if (opKey(v.operator) === key && states.includes(v.state) && !/\(/.test(v.location) && norm(v.location) === norm(core))
          hits.push({ rid, v, town: v.location, state: v.state, compass });
  if (unique(hits)?.length) return { placedBy: "licence-roll", town: townSpelling(hits[0].town, hits[0].state), state: hits[0].state,
    rows: hits, compass: hits.some((h) => h.compass), zips: t.zipsOf.get(`${norm(hits[0].town)}|${hits[0].state}`) ?? [] };
  hits = [];
  for (const { core, compass } of cs)
    for (const st of states) { const z = t.zipsOf.get(`${norm(core)}|${st}`); if (z) hits.push({ town: core, state: st, zips: z, compass }); }
  if (unique(hits)?.length) return { placedBy: "zip-table", town: townSpelling(hits[0].town, hits[0].state), state: hits[0].state,
    zips: hits[0].zips, compass: hits.some((h) => h.compass) };
  const zipHits = hits;
  /* The directory is read only for a label the board marked as a place (or
     the caller says so). An unmarked label, a buyer's plant above all, is not
     placed by it, so its rows do not change what the manifest says either:
     until 2026-12-09 a known row at "Reicks View Milling", IA made Five Star's
     delivery point say its town "is in more than one of Five Star
     Cooperative's states (IA)", one state, and the line flipped back once the
     poll filed our own board in that row's place. */
  const markedLabel = marked ?? (TRAILING.test(tidy(label)) || cs.some((c) => c.compass));
  hits = [];
  if (markedLabel)
    for (const { core, compass } of cs)
      for (const st of states) { const tw = t.dirTowns.get(`${norm(core)}|${st}`); if (tw) hits.push({ town: tw, state: st, compass }); }
  if (!zipHits.length && unique(hits)?.length) return { placedBy: "directory", town: townSpelling(hits[0].town, hits[0].state), state: hits[0].state,
    zips: [], compass: hits.some((h) => h.compass) };
  return { placedBy: "board-label", town: null, state: home, needsTown: true, zips: [], why: unplacedWhy(zipHits.length ? zipHits : hits, operator, states) };
}

/* Why nothing placed a label, from the hits that were not one town. "More
   than one of the operator's states" only when the hits are in more than one
   state; hits in one state are more than one town there. */
export function unplacedWhy(hits, operator, states) {
  const hitStates = [...new Set(hits.map((h) => h.state))].sort();
  if (hitStates.length > 1) return `the town in the label is in more than one of ${operator}'s states (${states.join(", ")})`;
  if (hits.length) return `the label reads as more than one town in ${hitStates[0]} (${[...new Set(hits.map((h) => tidy(h.town)))].join(", ")})`;
  return `no licence row, ZIP table entry or known elevator row in ${states.join("/") || "the operator's state"} names a town in the label`;
}

/* The ZIP centroid of a town with exactly one ZIP, town precision. */
export function zipCoord(zips) {
  if (!zips || zips.length !== 1) return null;
  const c = tables().zc[zips[0]];
  return Array.isArray(c) ? { lat: c[0], lon: c[1], precision: "town" } : null;
}

/* The words a manifest note uses for a placement. */
export function placedText(at, operator, states) {
  return at.placedBy === "licence-roll" ? `Placed by the licence roll: ${operator}'s own row${at.rows.length > 1 ? "s" : ""} ${at.rows.map((h) => "reg:" + h.rid).join(", ")} name${at.rows.length > 1 ? "" : "s"} ${at.town}, ${at.state}. `
    : at.placedBy === "zip-table" ? `Placed by the ZIP table: ${at.town} is a USPS place name in ${at.state} and in none of the operator's other states (${states.join(", ")}). `
    : at.placedBy === "directory" ? `Placed by a known elevator row: another business's row (Barchart or a licence roll) is at ${at.town}, ${at.state}, the only one of the operator's states with a place of that name. `
    : `NEEDS A TOWN: ${at.why}. Published in ${at.state}, the state the operator's own rows are in. `;
}

/* The ZIPs of a town in a state, from the USPS table. */
export function townZips(town, state) { return tables().zipsOf.get(`${norm(town)}|${state}`) ?? []; }

/*
 * THE PHONE COLUMN FOLLOWS THE MANIFEST, WHATEVER ELSE FAILED.
 *
 * Owner decision, 2026-12-21: no number from the Barchart roster is published
 * (lib/roster-phones.mjs). The manifests in sources/ are the source of truth
 * for a board's phone. Every file a poll pass writes copies that phone, and
 * each of those writers keeps its old file when it fails (the dashboard, the
 * directory and the merge are fail-open so a price always reaches the repo; a
 * board that was not read this pass keeps its last file). A kept file would
 * keep a number the manifest no longer carries.
 *
 * So the pass ends with these rules, run over what is on disk after every
 * bake, succeeded or not:
 *
 *   data/index.json          a row's phone is its manifest's, or null
 *   data/<id>.json           source.contact.phone is the manifest's, or null
 *   data/merged/*.json       a phone none of the place's sources' manifests
 *                            carries is nulled
 *   data/directory.json      a phone no manifest carries is dropped, and a
 *                            grey roster pin keeps none
 *   index.html               a phone cell or title no manifest carries is
 *                            emptied, and any other such number removed
 *
 * Pure functions here; scripts/phone_column_guard.mjs does the reading and
 * writing. Numbers are compared on their last ten digits.
 */
import { digits10 } from "./roster-phones.mjs";

/* Every manifest's phone, by id, as the manifest spells it (null when none). */
export function manifestPhones(manifests) {
  const byId = new Map();
  for (const m of manifests) if (m && typeof m.id === "string") byId.set(m.id, m.phone ?? null);
  return byId;
}

/* The digits every manifest carries, for the files that are not per board. */
export function permittedDigits(byId) {
  const P = new Set();
  for (const p of byId.values()) { const d = digits10(p); if (d && d.length === 10) P.add(d); }
  return P;
}

const same = (a, b) => (digits10(a) || "") === (digits10(b) || "");

/* data/index.json: in place. Returns how many rows changed. A row whose
   manifest is gone keeps no phone. */
export function followIndex(index, byId) {
  let n = 0;
  for (const r of index?.sources ?? []) {
    if (!r || r.phone == null || r.phone === "") continue;
    const want = byId.has(r.id) ? byId.get(r.id) : null;
    if (!same(r.phone, want)) { r.phone = want; n++; }
  }
  return n;
}

/* data/<id>.json: in place. Returns 1 when it changed. */
export function followBoard(board, want) {
  const c = board?.source?.contact;
  if (!c || c.phone == null || c.phone === "") return 0;
  if (same(c.phone, want)) return 0;
  c.phone = want ?? null;
  return 1;
}

/* data/merged/<place>.json: in place. The merge takes the index's copy, else
   the manifest's, from one of the place's own boards; a phone none of those
   boards' manifests carries is nulled. */
export function followMerged(place, byId) {
  const d = digits10(place?.phone);
  if (!d) return 0;
  const ok = (place.bids || []).some((b) => digits10(byId.get(b?.source)) === d);
  if (ok) return 0;
  place.phone = null;
  return 1;
}

/* data/directory.json: in place. */
export function followDirectory(dir, P) {
  let n = 0;
  for (const e of dir?.elevators ?? []) {
    if (!("phone" in e)) continue;
    /* A grey roster pin carries no phone at all (scripts/build_directory.mjs). */
    const d = digits10(e.phone);
    if (String(e.id).startsWith("known:") || !d || !P.has(d)) { delete e.phone; n++; }
  }
  /* A fold's reason names the number it folded on ("dup-merge: phone ...");
     build_directory.mjs writes "on file (a roster number, not published)". */
  const scrub = (x) => {
    if (typeof x === "string") return x.replace(NUMBER, (all, a, b, c) => (P.has(a + b + c) ? all : (n++, "on file (not published)")));
    if (Array.isArray(x)) return x.map(scrub);
    if (x && typeof x === "object") { for (const k of Object.keys(x)) x[k] = scrub(x[k]); return x; }
    return x;
  };
  for (const e of dir?.elevators ?? []) scrub(e);
  return n;
}

/* The phone-shaped numbers the guard tests and this scrub agree on. */
export const NUMBER = /(?<![\d.])(?:\+?1[-. ]?)?\(?([2-9]\d{2})\)?[-. ]?([2-9]\d{2})[-. ]?(\d{4})(?![\d.])/g;

/* index.html: returns [html, changed]. The status page prints a phone as
   <td class="ct" title="PHONE">PHONE</td> (scripts/status.mjs); a cell whose
   number no manifest carries is emptied, and any other unpermitted number left
   on the page is removed. */
export function followStatusPage(html, P) {
  let n = 0;
  const allowed = (s) => [...String(s).matchAll(NUMBER)].every((m) => P.has(m[1] + m[2] + m[3]));
  let out = html.replace(/<td class="ct" title="([^"]*)">([^<]*)<\/td>/g, (all, t, x) => {
    if (allowed(t) && allowed(x)) return all;
    n++;
    return `<td class="ct" title=""></td>`;
  });
  out = out.replace(NUMBER, (all, a, b, c) => (P.has(a + b + c) ? all : (n++, "")));
  return [out, n];
}

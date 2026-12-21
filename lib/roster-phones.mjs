/* NO PHONE NUMBER FROM THE BARCHART ROSTER IS PUBLISHED. 2026-12-21.
 *
 * Owner decision, Dec 21: keep every grey "known" pin the roster gave us, and
 * publish none of the phone numbers that came with it. Nothing drops off the
 * map: same rows, same ids, same pins.
 *
 * THE CATCH. The roster's phone was never only a contact detail here. It is the
 * strongest identity key this project has (scripts/build_directory.mjs,
 * lib/dup-merge.mjs): a roster row that shares ten digits with a board we read
 * is that board, a licence row that shares them with a roster row is a second
 * pin on one yard, and two different numbers veto a name match. Deleting the
 * numbers outright moved 296 pins on the Dec 21 data (263 added, 33 gone).
 *
 * SO THE NUMBERS LEAVE AND THE EQUALITY STAYS. geocodes/roster-phone-groups.json
 * holds, for every number that leaves a public file, the ids that shared it
 * when it left: roster rows ("known:<elevatorId>"), manifests ("src:<id>") and
 * licence rows ("reg:<key>"). No digits. At build time a group becomes one
 * opaque ten-character key ("0" and nine digits: no North American number
 * starts with 0, so a key can never equal a real phone), and every member
 * compares on that key. A licence row or a manifest that still publishes the
 * same number from its own source (a state roll, the elevator's own page)
 * is matched to the group by that public number, so a board added later still
 * joins its roster row.
 *
 * Anyone can see that two ids shared a number. Where one of them still
 * publishes it from its own source the number is public there already; where
 * none does, nothing here says what it was.
 */
import { readFileSync, existsSync } from "node:fs";

/* Contact fields a roster row may carry. None of them is published. */
export const ROSTER_CONTACT_FIELDS = ["phone", "fax", "contact", "contactName", "email", "tel"];

export const digits10 = (p) => {
  const d = String(p ?? "").replace(/\D/g, "").slice(-10);
  return d.length === 10 ? d : "";
};

/* A group key, never a phone: "0" and nine digits. */
export const isGroupKey = (d) => /^0\d{9}$/.test(String(d ?? ""));
export const groupKey = (i) => "0" + String(i + 1).padStart(9, "0");

/* Drop every contact field from one roster row, in place. Returns how many it dropped. */
export function stripContact(row) {
  let n = 0;
  if (!row || typeof row !== "object") return 0;
  for (const f of ROSTER_CONTACT_FIELDS) if (f in row) { if (row[f] != null && row[f] !== "") n++; delete row[f]; }
  return n;
}

/* A row that came from the roster and still carries a contact value: the guard's test. */
export function rosterContactLeft(row) {
  return ROSTER_CONTACT_FIELDS.filter((f) => row && row[f] != null && row[f] !== "" &&
    !(typeof row[f] === "object" && !Object.values(row[f]).some((v) => v != null && v !== "")));
}

/* WHAT A MANIFEST'S NOTE SAYS ABOUT WHERE ITS PHONE CAME FROM.
   Kept only when the note names the elevator's own page or a licence roll as
   the phone's source. Everything else that matches a roster number is
   withheld: a board whose phone happened to be copied from the roster says so
   ("phone are copied verbatim from data/known-elevators.json") or says nothing
   at all (the generators that took the first roster hit). */
export const OWN_PHONE = new RegExp([
  String.raw`(phone|telephone)[^.]{0,60}(are|is) the operator's own`,
  String.raw`telephone are copied from their own site`,
  String.raw`phone from the same row`,
  String.raw`board page prints.{0,200}?row's own street and phone`,
  String.raw`own (contact|locations) page.{0,200}?this board's phone`,
  String.raw`copied from [A-Z][a-z]+'s licence row`,
].join("|"), "i");
export const ownPhoneCited = (note) => OWN_PHONE.test(String(note ?? ""));
/* A note that says the phone IS the roster's, whatever the number is now. */
export const COPIED_FROM_ROSTER = /phone (are|is) copied (verbatim )?from data\/known-elevators\.json|state, ZIP and phone are the roster's|phone are the Barchart roster row/i;
export const rosterPhoneCited = (note) => COPIED_FROM_ROSTER.test(String(note ?? "")) && !ownPhoneCited(note);

/* ── build the groups (scripts/strip_roster_phones.mjs, while the numbers are still on disk) ── */
/**
 * known:    Map(kid -> phone)       every roster row with a number
 * sources:  Map(sourceId -> phone)  every manifest in sources/
 * registry: Map(rid -> phone)       every licence row in geocodes/places.json
 * leaving:  Set of member ids ("src:<id>") whose number is withheld as well
 * Returns sorted groups of member ids, one per number that leaves.
 */
export function buildGroups({ known, sources, registry, leaving = new Set() }) {
  const by = new Map();
  const add = (id, p) => {
    const d = digits10(p);
    if (!d) return;
    if (!by.has(d)) by.set(d, new Set());
    by.get(d).add(id);
  };
  for (const [k, p] of known) add("known:" + k, p);
  for (const [k, p] of sources) add("src:" + k, p);
  for (const [k, p] of registry) add("reg:" + k, p);
  const out = [];
  for (const members of by.values()) {
    const ids = [...members].sort();
    if (ids.some((id) => id.startsWith("known:") || leaving.has(id))) out.push(ids);
  }
  return out.sort((a, b) => a[0].localeCompare(b[0]) || a.length - b.length);
}

/* ── read them back (scripts/build_directory.mjs) ── */
export function loadGroups(path) {
  if (!existsSync(path)) return [];
  try { return JSON.parse(readFileSync(path, "utf8")).groups || []; } catch { return []; }
}

/**
 * groups:   as written by buildGroups
 * sources:  [{ id, phone }]               manifests as they are on disk now
 * registry: { rid: { phone } }            licence rows as they are on disk now
 * Returns { keyOf(memberId) -> key|undefined, digits(phone) -> key or ten digits or "" }.
 * digits() is the same ten-digit test as before, except that a number a group
 * member still publishes answers with the group's key, so it equals the
 * roster rows that no longer carry it.
 */
export function phoneKeys(groups, { sources = [], registry = {} } = {}) {
  const keyOf = new Map();
  groups.forEach((g, i) => { for (const id of g) keyOf.set(id, groupKey(i)); });
  const pub = new Map();
  for (const s of sources) {
    const k = keyOf.get("src:" + s.id), d = digits10(s.phone);
    if (k && d) pub.set(d, k);
  }
  for (const [rid, r] of Object.entries(registry)) {
    const k = keyOf.get("reg:" + rid), d = digits10(r?.phone);
    if (k && d) pub.set(d, k);
  }
  return {
    keyOf: (id) => keyOf.get(id),
    digits: (p) => {
      const d = String(p ?? "").replace(/\D/g, "").slice(-10);
      if (isGroupKey(d)) return d;
      return pub.get(d) ?? d;
    },
    size: groups.length,
    publicNumbers: pub.size,
  };
}

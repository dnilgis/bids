/* A GREY PIN'S PHONE, FROM A CLEAN SOURCE ONLY. 2026-12-21.
 *
 * Owner decision, Dec 21: the grey pins lost the Barchart roster's numbers
 * (lib/roster-phones.mjs). They get a number back only where a clean source
 * publishes it for that business, and every number says where it came from
 * in `phoneSource`:
 *
 *   LICENCE ROLL  the state's own grain dealer / warehouse licence list as
 *                 read into data/registries.json (Iowa and Missouri print a
 *                 phone). A licence row's pin carries its own roll's number;
 *                 a roster pin carries it when the roster row and the licence
 *                 row are the same business in the same town (lib/orgkey.mjs).
 *   OWN PAGE      the location list the operator's own bid page widget
 *                 publishes (geocodes/agricharts-published.json), matched the
 *                 same way, the operator taken from our own manifests on
 *                 that host.
 *
 * Never from the roster, data/known-elevators.json or any other aggregator,
 * and never matched on a roster number: the match is state + town + operator.
 * The roster's number may only veto a match (two different numbers are two
 * yards, the rule the directory has always kept).
 *
 * A business line only. A licensee whose name reads as a person ("Carl D.
 * Ehrlich") keeps no number: that is somebody's own line, not a business's.
 * A roster pin that matches two numbers, or shares its business and town with
 * another roster pin, is ambiguous and stays blank.
 *
 * Pure functions here; scripts/build_directory.mjs fills the pins and
 * lib/phone-column.mjs (the guard) keeps a pin's number only when the same
 * source, under the same label, still publishes it.
 */
import { digits10 } from "./roster-phones.mjs";
import { orgKey, operatorKey } from "./orgkey.mjs";
import { platformHost } from "./agricharts-published.mjs";

const STATE_NAMES = {
  AL: "Alabama", AR: "Arkansas", CO: "Colorado", IA: "Iowa", ID: "Idaho", IL: "Illinois", IN: "Indiana", KS: "Kansas",
  KY: "Kentucky", MI: "Michigan", MN: "Minnesota", MO: "Missouri", MT: "Montana", ND: "North Dakota", NE: "Nebraska",
  OH: "Ohio", OK: "Oklahoma", SD: "South Dakota", TX: "Texas", WA: "Washington", WI: "Wisconsin",
};
/* The rolls that are a state's own licence list. The national warehouse list
   (registry-wcmd) prints no phone and is not one of them. */
const rollState = (src) => { const m = /^registry-([a-z]{2})$/.exec(String(src ?? "")); return m && m[1] !== "wc" ? m[1].toUpperCase() : null; };
export const licenceLabel = (src, date) => {
  const st = rollState(src);
  return st ? `${STATE_NAMES[st] ?? st} grain licence list, read ${date}` : null;
};
export const ownPageLabel = (date) => `the elevator's own bid page, read ${date}`;

/* A NAME THAT READS AS A BUSINESS. Anything else on a licence roll is taken
   to be a person licensed in their own name, and their number is withheld. */
const BUSINESS = new RegExp(String.raw`(?:^|[^a-z])(?:co|coop|co-op|cooperative|company|corp|corporation|inc|incorporated|` +
  String.raw`llc|l\.l\.c|l\.c|ltd|lp|llp|grain|grains|elevators?|feeds?|mills?|milling|farms?|ag|agri|agricultural|` +
  String.raw`agriculture|seeds?|services?|partners|enterprises?|commodit(?:y|ies)|trucking|produce|association|assn|` +
  String.raw`exchange|terminal|ethanol|energy|processing|processors|soy|beans?|marketing|supply|products|international|` +
  String.raw`group|holdings|brothers|bros|sons|storage|equity|organics|rice|crush|corn|plant|industries|resources)(?=$|[^a-z])`, "i");
export const businessName = (name) => /&/.test(String(name ?? "")) || BUSINESS.test(String(name ?? ""));

/**
 * The licence rolls' clean numbers, from data/registries.json.
 * Returns Map(digits -> [{ state, source, label }]). A number any roll prints
 * beside a person's name is left out altogether.
 */
export function licenceNumbers(registriesFile) {
  const date = String(registriesFile?.generated ?? "").slice(0, 10);
  const out = new Map(), person = new Set();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return out;
  for (const b of registriesFile?.businesses ?? []) {
    const d = digits10(b?.phone), label = licenceLabel(b?.source, date);
    if (!d || !label) continue;
    if (!businessName(b.name)) { person.add(d); continue; }
    if (!out.has(d)) out.set(d, []);
    const list = out.get(d);
    if (!list.some((x) => x.source === b.source && x.state === b.state)) list.push({ state: b.state, source: b.source, label });
  }
  for (const d of person) out.delete(d);
  return out;
}

/* WORDS A WIDGET ROW'S NAME MAY CARRY AND STILL BE THE OPERATOR'S OWN YARD:
   a direction, a kind of site, a crop, a state. Anything else in the name
   that is not the town and not a word of the operator's own name is taken to
   name somebody else. */
const YARD_WORDS = new Set(["WEST", "EAST", "NORTH", "SOUTH", "NE", "NW", "SE", "SW", "N", "S", "E", "W", "TERMINAL",
  "ELEVATOR", "ELEV", "PLANT", "MAIN", "OFFICE", "LOCATION", "YARD", "SITE", "FACILITY", "BRANCH", "STATION", "RIVER",
  "CORN", "SOY", "SOYBEAN", "SOYBEANS", "BEANS", "WHEAT", "GRAIN", "NEW", "OLD", "THE", "AND", "OF", "AT", "CITY",
  ...Object.keys(STATE_NAMES)]);
const words = (s) => String(s ?? "").toUpperCase().replace(/&/g, " ").replace(/[^A-Z0-9]+/g, " ").trim().split(/\s+/).filter(Boolean);

/**
 * The operators' own published numbers, from geocodes/agricharts-published.json.
 * An operator's widget also lists DELIVERY POINTS another company runs (a row
 * named for a processor in that town, with that processor's number). A row is
 * the operator's own only when
 *   - its name, less the town and the yard words above, is empty or shares a
 *     word with the operator's name (every word of it must, or it is skipped), and
 *   - no manifest of another operator, and no licence row of another business,
 *     prints the same number.
 * A host with no manifest of ours has no known operator, and none of its rows
 * is used.
 * manifests:      [{ url, operator, phone }] as on disk (phones as published)
 * registriesFile: data/registries.json
 * Returns [{ key, digits, label }], one per location and operator, Map(digits
 * -> Set(label)) for the guard, and counts of the rows skipped.
 */
export function publishedNumbers(published, manifests, registriesFile) {
  const operatorsOf = new Map();
  const othersOf = new Map();   // digits -> Set(operatorKey) of manifests and licence rows printing it
  const note = (d, op) => { const k = operatorKey(op); if (!d || !k) return; if (!othersOf.has(d)) othersOf.set(d, new Set()); othersOf.get(d).add(k); };
  for (const m of manifests ?? []) {
    note(digits10(m?.phone), m?.operator);
    /* a board listed, not read (2026-12-23) keeps the host it was read from */
    const h = platformHost(m?.url ?? (m?.readFrom?.host ? `https://${m.readFrom.host}/` : null));
    if (!h || !m.operator) continue;
    if (!operatorsOf.has(h)) operatorsOf.set(h, new Set());
    operatorsOf.get(h).add(m.operator);
  }
  for (const b of registriesFile?.businesses ?? []) note(digits10(b?.phone), b?.name);
  const rows = [], byDigits = new Map();
  const skipped = { noOperator: 0, namesAnother: 0, anothersNumber: 0 };
  for (const [host, h] of Object.entries(published?.hosts ?? {})) {
    const date = String(h?.fetched ?? "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const label = ownPageLabel(date);
    const ops = [...(operatorsOf.get(host) ?? [])];
    const opWords = new Set(ops.flatMap((op) => words(op)));
    const opKeys = new Set(ops.map((op) => operatorKey(op)).filter(Boolean));
    for (const l of Object.values(h.locations ?? {})) {
      const d = digits10(l?.phone);
      if (!d) continue;
      if (!ops.length) { skipped.noOperator++; continue; }
      const town = new Set(words(l.city));
      const rest = words(l.name).filter((w) => !town.has(w) && !YARD_WORDS.has(w) && !/^\d+$/.test(w));
      if (rest.some((w) => !opWords.has(w))) { skipped.namesAnother++; continue; }
      if ([...(othersOf.get(d) ?? [])].some((k) => !opKeys.has(k))) { skipped.anothersNumber++; continue; }
      if (!byDigits.has(d)) byDigits.set(d, new Set());
      byDigits.get(d).add(label);
      for (const op of ops) {
        const key = orgKey(l.state, l.city, op);
        if (key) rows.push({ key, digits: d, label });
      }
    }
  }
  return { rows, byDigits, skipped };
}

/* Every clean number and the labels it may carry: what the guard checks a
   grey pin's phone against. */
export function cleanLabels(registriesFile, published, manifests) {
  const M = new Map();
  for (const [d, list] of licenceNumbers(registriesFile)) M.set(d, new Set(list.map((x) => x.label)));
  for (const [d, labels] of publishedNumbers(published, manifests, registriesFile).byDigits) {
    if (!M.has(d)) M.set(d, new Set());
    for (const l of labels) M.get(d).add(l);
  }
  return M;
}

/* A licence row's own number: the row's phone, when a roll the row came from
   (source or sourceAlt) prints it for a business in the same state. */
export function rollPhone(r, licence) {
  const d = digits10(r?.phone);
  if (!d) return { why: "none" };
  const from = new Set([r.source, ...(r.sourceAlt ?? [])]);
  const hit = (licence.get(d) ?? []).find((x) => x.state === r.state && from.has(x.source));
  if (!hit) return { why: "notClean" };
  return { phone: r.phone, phoneSource: hit.label, digits: d };
}

/**
 * Roster pins to clean numbers.
 * known:     [[kid, { state, location, operator }]]  the roster pins on the map
 * registry:  [[rid, row]]                             every licence row in geocodes/places.json
 * published: rows from publishedNumbers
 * keyOf:     kid -> the roster row's group key, or undefined
 * phoneKey:  digits -> group key or the digits (lib/roster-phones.mjs phoneKeys().digits)
 * Returns { fill: Map(kid -> { phone, phoneSource, via }), counts }.
 */
export function rosterPinPhones({ known, registry, licence, published = [], keyOf = () => undefined, phoneKey = (d) => d }) {
  const cand = new Map();     // orgKey -> [{ digits, phone, label, via }]
  const add = (key, c) => { if (!key) return; if (!cand.has(key)) cand.set(key, []); cand.get(key).push(c); };
  for (const [, r] of registry) {
    const p = rollPhone(r, licence);
    if (p.phone) add(orgKey(r.state, r.location, r.operator), { digits: p.digits, phone: p.phone, label: p.phoneSource, via: "licence" });
  }
  for (const p of published) add(p.key, { digits: p.digits, phone: null, label: p.label, via: "ownPage" });

  const perKey = new Map();
  for (const [kid, k] of known) { const key = orgKey(k.state, k.location, k.operator); if (key) perKey.set(key, (perKey.get(key) ?? 0) + 1); }

  const fill = new Map();
  const counts = { pins: known.length, filled: 0, licence: 0, ownPage: 0, ambiguous: 0, vetoed: 0, none: 0 };
  for (const [kid, k] of known) {
    const key = orgKey(k.state, k.location, k.operator);
    const cs = key ? cand.get(key) ?? [] : [];
    if (!cs.length) { counts.none++; continue; }
    const distinct = [...new Set(cs.map((c) => c.digits))];
    if (distinct.length > 1 || perKey.get(key) > 1) { counts.ambiguous++; continue; }
    /* The roster's own number may veto: a different number is a different yard. */
    const g = keyOf(kid), pk = phoneKey(distinct[0]);
    if (g && pk !== g && (cs.some((c) => c.via === "licence") || /^0\d{9}$/.test(pk))) { counts.vetoed++; continue; }
    /* One number. A licence row's spelling and label first; the own page's otherwise. */
    const c = cs.find((x) => x.via === "licence") ?? cs[0];
    const d = c.digits;
    fill.set(kid, { phone: c.phone ?? `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}`, phoneSource: c.label, via: c.via });
    counts.filled++; counts[c.via]++;
  }
  return { fill, counts };
}

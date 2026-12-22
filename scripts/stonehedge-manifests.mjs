/* THE STONEHEDGE MANIFESTS, DERIVED FROM CAPTURES AND NOTHING ELSE.
 *
 *     node scripts/stonehedge-manifests.mjs            report only
 *     node scripts/stonehedge-manifests.mjs --write    write sources/<site>-<location>.json
 *
 * A manifest exists only for a location that is (1) on a CAPTURED board with at
 * least one real bid on it (a cash AND a basis, not "--"), and (2) identified by
 * the repository's own evidence: the frozen Barchart roster
 * (data/roster/barchart-roster-2026-09-24.json) or data/known-elevators.json,
 * which say which operator, which town and which STATE the board's label is.
 * The coordinate is the roster's town-precision one for that operator's town.
 *
 * A board label with no identity is REPORTED AND NOT WRITTEN. A label is not a
 * place: "Atlanta" is on Ag Valley's board and only known-elevators says it is
 * Atlanta, NE. Nothing here looks up a town, and nothing invents a coordinate:
 * where the evidence has no coordinate, or two towns share one (which is a
 * geocoder collision, not a fact), lat and lon are BOTH null, which is the
 * repository's documented path (lib/sources.mjs warnSource: read and published,
 * kept off the distance-sorted map).
 */
import { readFileSync, writeFileSync, readdirSync } from "node:fs";
import { operatorKey, operatorWords } from "../lib/orgkey.mjs";
import { fileURLToPath } from "node:url";
import { keepOwnSite } from "../lib/own-site-keep.mjs";
import { parseDocument, layoutOf, VERIFIED_NAMED, VERIFIED_FIT, WIDGET_URL } from "../lib/adapters/stonehedge.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const rd = (p) => readFileSync(ROOT + p, "utf8");

/* site slug -> the operator's name in the roster, and the page that embeds the
   widget (data/gaps/stonehedge-probe.json: the page with componentSeen).
   Cendak and United Cooperative are on captured boards and NOT in the roster
   under these names. Until 2026-10-18 they stayed unwritten for that reason.

   `registry` (added 2026-10-18) is the second kind of identity evidence: the
   licence rolls build_directory.mjs already turns into grey pins
   (geocodes/places.json `registry`, USDA's warehouse list and the state rolls).
   A roll row names the operator, the town and the STATE, which is exactly what
   the roster supplies. It is read only for the operator spelled exactly as the
   roll spells it and only in the states listed, because "United Cooperative"
   is also a different co-op in Iowa. A label then names a place only when it
   is that town, or that town followed by one generic word ("Belmont Grain",
   "Esmond Elevator"), and no other label on the board names the same town:
   Ripon North and Ripon South are two yards the roll lists once, so neither is
   written. The manifest claims the roll row it matched (registryId) and the
   Barchart row it is (sameAsKnown), so its grey pin goes rather than sitting
   beside the live one. */
export const SITES = {
  agvalley:            { roster: "Ag Valley Co-op",          known: "Ag Valley Co-op",          home: "https://agvalley.com/" },
  cedarcountycoop:     { roster: "Cedar County Coop",        known: "Cedar County Coop",        home: "https://cedarcountycoop.com/" },
  cendakcooperative:   { roster: null,                       known: "CenDak Cooperative",       home: "https://cendakcooperative.com/",
                         registry: { operator: "CenDak Cooperative", states: ["ND"] } },
  frontiercooperative: { roster: "Frontier Cooperative",     known: "Frontier Cooperative",     home: "https://frontiercooperative.com/" },
  fullcircleag:        { roster: "Full Circle Ag",           known: "Full Circle Ag",           home: "https://fullcircleag.com/" },
  milnorgrain:         { roster: "Milnor Grain Company",     known: "Milnor Grain Company",     home: "https://milnorgrain.com/" },
  mrga:                { roster: "Maple River Grain",        known: "Maple River Grain",        home: "https://mrga.com/" },
  rivervalleycoop:     { roster: "River Valley Cooperative", known: "River Valley Cooperative", home: "https://rivervalleycoop.com/" },
  scottequityexchange: { roster: "Scott Equity Exchange",    known: "Scott Equity Exchange",    home: "https://scottequityexchange.com/" },
  unitedcooperative:   { roster: null,                       known: "United Cooperative",       home: "https://unitedcooperative.com/",
                         registry: { operator: "United Cooperative", states: ["WI"] } },
};

const norm = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "");
const slug = norm;
const tidy = (s) => String(s ?? "").replace(/\s+/g, " ").trim();

export function pageFor(site) {
  const probe = JSON.parse(rd("data/gaps/stonehedge-probe.json"));
  const s = probe.sites.find((x) => x.site === `${site}.com`);
  const p = (s?.pages ?? []).find((x) => x.componentSeen);
  return p?.url ?? SITES[site].home;
}

/* LATER CAPTURES (2026-12-09). The saved boards are from 2026-09-26. On Dec 9
   Frontier's board carried ten locations the saved copy does not (ADM Columbus,
   ADM Fremont, ADM Lincoln, AGP - David City, Bunge CB, Cargill Blair, E-Energy
   Adams, Green Plains CC, Martell, Norfolk Crush) and Ag Valley's one (AGP).
   stonehedge-probe.yml captured both boards again (side branch fx/frontier-live,
   refresh on) and the rendered documents are kept beside the old ones under the
   capture date. A location on a later capture and not on the saved board is
   written from the later capture and says so; everything on the saved board is
   still written from it, unchanged. */
export const LATER = {
  frontiercooperative: "2026-12-09",
  agvalley: "2026-12-09",
};
/* A buyer's plant on a co-op's board is a delivery point, not the co-op's yard.
   Marked on the locations written from a later capture (deliveryPoint), by
   the buyer's own name at the front of the label; nothing else is inferred. */
export const BUYERS = [["ADM", /^adm\b/i], ["AGP", /^agp\b/i], ["Bunge", /^bunge\b/i], ["Cargill", /^cargill\b/i],
  ["E Energy Adams", /^e-energy\b/i], ["Green Plains", /^green plains\b/i], ["Norfolk Crush", /^norfolk crush\b/i]];
export const buyerOf = (label) => BUYERS.find(([, re]) => re.test(tidy(label)))?.[0] ?? null;
export const fixtureOf = (site, date = null) => `fixtures/stonehedge-${site}-component-rendered${date ? `-${date}` : ""}.html`;
const capturedOn = (p) => p.captured ?? "2026-09-26";
const fromText = (site, p) => `GENERATED by scripts/stonehedge-manifests.mjs from ${fixtureOf(site, p.captured ?? null)}, the widget's own rendered document captured ${capturedOn(p)} (`
  + (p.captured ? `stonehedge-probe.yml, refresh on; the saved 2026-09-26 board does not carry this location). `
      + (p.kindFromSaved ? `That night's page drew its tables in a column set the adapter does not read, so the layout is the saved board's, which every location on it shares and which the poller reads today. ` : "")
    : `data/gaps/stonehedge-probe.json). `);

/** Every place in a rendered board, with whether it carries a real bid.
    With `date`, the later capture of that day (LATER). */
export function boardPlaces(site, date = null) {
  const html = rd(fixtureOf(site, date));
  const doc = parseDocument(html);
  const byName = new Map(doc.picker.options.map((o) => [norm(o.name), o.id]));
  const out = [];
  for (const g of doc.groups) {
    let bids = 0, kinds = new Set(), unreadLayout = false;
    for (const t of g.tables) {
      /* A later capture (LATER) proves the location is on the board; its
         column set is whatever the operator's page drew that night. Frontier's
         Dec 9 page drew [name, basis, cash, change], which the adapter refuses
         (a layout nobody has looked at), while the poller's own request read
         821 rows of that board in the saved layout 40 minutes later. So a
         later capture's layout is never guessed: the board's kind comes from
         the saved capture (build(), kindFromSaved). */
      if (date) { try { kinds.add(layoutOf(t).kind); } catch { unreadLayout = true; } }
      else kinds.add(layoutOf(t).kind);
      for (const r of t.rows) {
        const c = r.cells;
        if (/^-?\d/.test(c.cash ?? "") && /^-?\d/.test(c.basis ?? "")) bids++;
      }
    }
    out.push({ name: tidy(g.name), id: byName.get(norm(g.name)) ?? null, bids, kind: unreadLayout ? null : [...kinds].join("+"),
               ...(date ? { captured: date } : {}), ...(unreadLayout ? { unreadLayout: true } : {}) });
  }
  return { html, places: out, picker: doc.picker.present };
}

/** Identity and coordinate evidence for one operator. */
export function evidence(site) {
  const cfg = SITES[site];
  if (cfg.registry) return registryEvidence(cfg);
  if (!cfg.roster) return { rows: [] };
  const roster = JSON.parse(rd("data/roster/barchart-roster-2026-09-24.json")).facilities
    .filter((f) => f.operator === cfg.roster)
    .map((f) => ({ src: "roster", id: f.id, branch: tidy(f.branch), city: tidy(f.city), state: f.state,
                   zip: f.zip || null, lat: f.lat ?? null, lon: f.lon ?? null,
                   precision: f.coord_precision ?? null, phone: null, website: f.website || null }));
  const known = JSON.parse(rd("data/known-elevators.json")).elevators
    .filter((e) => (e.facility === cfg.known || e.company === cfg.known) && e.state)
    .map((e) => ({ src: "known", branch: tidy(e.branch), city: tidy(e.city), state: e.state,
                   zip: e.zip || null, phone: null }));
  return { rows: [...roster, ...known] };
}

/* The licence-roll evidence for an operator the roster does not carry (see
   SITES). Two kinds of row, both already in this repository:
     registry  geocodes/places.json `registry`: the roll's own operator, town,
               state, and the coordinate build_directory.mjs draws for it.
     known     geocodes/places.json `known`, the Barchart facility list,
               joined to data/known-elevators.json by elevatorId; its
               `location` is the branch label ("Maddock Elevator").
   A coordinate is kept only at street or town precision. A county centroid is
   not a town. */
export function registryEvidence(cfg) {
  const geo = JSON.parse(rd("geocodes/places.json"));
  const { operator, states } = cfg.registry;
  const coord = (v) => (v.lat != null && v.lon != null && (v.precision === "street" || v.precision === "town"))
    ? { lat: v.lat, lon: v.lon, precision: v.precision } : null;
  const rows = [];
  for (const [rid, v] of Object.entries(geo.registry || {})) {
    if (v.operator !== operator || !states.includes(v.state)) continue;
    rows.push({ src: "registry", rid, branch: null, city: tidy(v.location), state: v.state,
                zip: null, phone: v.phone || null, coord: coord(v), roll: v.source });
  }
  const knownIds = new Map(JSON.parse(rd("data/known-elevators.json")).elevators
    .filter((e) => e.company === cfg.known && states.includes(e.state))
    .map((e) => [String(e.elevatorId), e]));
  for (const [kid, v] of Object.entries(geo.known || {})) {
    const e = knownIds.get(kid);
    if (!e || v.operator !== cfg.known || v.state !== e.state) continue;
    rows.push({ src: "known", kid, branch: tidy(v.location), city: tidy(e.city), state: e.state,
                zip: e.zip || null, phone: null, coord: coord(v) });
  }
  return { rows };
}

/* One generic word a board puts after the town: "Belmont Grain". */
const TRAILING = /\s+(grain|elevator)$/i;

/* identify() for licence-roll evidence. The label is a branch, or the town,
   or the town plus one generic word; and the answer is one town. */
export function identifyRegistry(name, rows, operator = null) {
  const tries = [tidy(name), tidy(name).replace(TRAILING, "")];
  /* "United Energy Necedah": the operator's own name, one plant word, then the
     town (added 2026-12-08). The ethanol plants on United Cooperative's board
     are labelled this way, and the plant in Necedah sat unread for it while the
     licence roll lists United Cooperative at NECEDAH. Only the operator's whole
     name in front, then only one word from PLANT_WORD. */
  if (operator) { const t = stripOperator(tidy(name), operator); if (t !== tidy(name)) tries.push(t); }
  for (const t of tries) {
    const n = norm(t);
    const byBranch = rows.filter((r) => r.branch && norm(r.branch) === n);
    const hits = byBranch.length ? byBranch : rows.filter((r) => norm(r.city) === n);
    if (!hits.length) continue;
    const towns = new Set(hits.map((r) => `${norm(r.city)}|${r.state}`));
    if (towns.size !== 1) return { ambiguous: [...towns] };
    /* every row of that town, not only the ones the label hit: the roll row and
       the Barchart row of one yard are both claimed */
    const k = [...towns][0];
    const all = rows.filter((r) => `${norm(r.city)}|${r.state}` === k);
    return { how: byBranch.length ? "branch" : t === tidy(name) ? "town" : t === tidy(name).replace(TRAILING, "") ? "town+word" : "operator+plant+town",
             city: all.find((r) => r.src === "known")?.city ?? all[0].city, state: all[0].state, hits: all };
  }
  return null;
}

/* A label names a place when it IS a facility's branch, or - only when no
   branch says so - when it is the town of exactly one (city, state) the
   operator has. Two different answers is no answer. */
export function identify(name, rows) {
  const n = norm(name);
  let hits = rows.filter((r) => r.branch && norm(r.branch) === n);
  let how = "branch";
  if (!hits.length) {
    const byCity = rows.filter((r) => norm(r.city) === n);
    const towns = new Set(byCity.map((r) => `${norm(r.city)}|${r.state}`));
    if (towns.size === 1) { hits = byCity; how = "town"; }
  }
  if (!hits.length) return null;
  const towns = new Set(hits.map((r) => `${norm(r.city)}|${r.state}`));
  if (towns.size !== 1) return { ambiguous: [...towns] };
  return { how, city: hits[0].city, state: hits[0].state, hits };
}

export function build() {
  const manifests = [], skipped = [];
  for (const site of Object.keys(SITES)) {
   const saved = boardPlaces(site);
   const boards = [saved];
   if (LATER[site]) {
     const later = boardPlaces(site, LATER[site]);
     const onSaved = new Set(saved.places.map((p) => p.name));
     /* kindFromSaved: the one kind every location on the saved board has */
     const savedKinds = [...new Set(saved.places.filter((p) => p.bids).map((p) => p.kind))];
     for (const p of later.places) if (p.unreadLayout && savedKinds.length === 1) { p.kind = savedKinds[0]; p.kindFromSaved = true; }
     boards.push({ ...later, only: new Set(later.places.filter((p) => !onSaved.has(p.name)).map((p) => p.name)) });
   }
   for (const { places, picker, only } of boards) {
    const cfg = SITES[site];
    const ev = evidence(site);
    /* Coordinates by town, from the roster only, and a coordinate two different
       towns of one operator share is a geocoder collision. */
    const coordOf = new Map();
    for (const r of ev.rows.filter((x) => x.src === "roster" && x.lat != null && x.lon != null)) {
      const k = `${norm(r.city)}|${r.state}`;
      if (!coordOf.has(k)) coordOf.set(k, { lat: r.lat, lon: r.lon, precision: r.precision });
    }
    const owners = new Map();
    for (const [k, c] of coordOf) { const key = `${c.lat},${c.lon}`; owners.set(key, [...(owners.get(key) ?? []), k]); }

    for (const p of places) {
      if (only && !only.has(p.name)) continue;
      const tag = `${site}: ${p.name}`;
      /* NOTHING ON A BOARD IS DROPPED (Sig, 2026-12-08, the Nov 10 rule: never
         drop an elevator because we cannot get a price). A label that is not a
         location at all, or that the owner has to rule on, is listed in
         NOT_A_LOCATION / ASK_OWNER with its reason, and the guard test in
         test/stonehedge-every-location.test.mjs fails on any label in neither a
         manifest nor those two lists. Everything else is written: a location
         with no bid today too, which the poller then reports as posting nothing. */
      const held = NOT_A_LOCATION[`${site}: ${p.name}`] ?? ASK_OWNER[`${site}: ${p.name}`];
      if (held) { skipped.push({ tag, why: held, held: true }); continue; }
      const anyway = (why) => { const r = placedAnyway(site, cfg, p, places, picker, why); if (r.skip) skipped.push({ tag, why: r.skip }); else manifests.push(r); };
      if (cfg.registry) { const r = registryManifest(site, cfg, p, places, ev, picker); if (r.skip) anyway(r.skip); else manifests.push(r); continue; }
      if (!cfg.roster) { anyway(`${site} is not in the roster or known-elevators under any operator name`); continue; }
      const id = identify(p.name, ev.rows);
      if (!id) { anyway("no roster or known-elevators row carries this label as a branch or as its only town"); continue; }
      if (id.ambiguous) { anyway(`the label matches more than one town: ${id.ambiguous.join(", ")}`); continue; }
      if (!p.id && picker) { skipped.push({ tag, why: "not in the widget's own location list" }); continue; }

      const k = `${norm(id.city)}|${id.state}`;
      let coord = coordOf.get(k) ?? null, coordWhy = null;
      if (!coord) coordWhy = "the roster has no coordinate for this town";
      else if ((owners.get(`${coord.lat},${coord.lon}`) ?? []).length > 1)
        { coordWhy = `the roster gives ${id.city}, ${id.state} the same coordinate as ${owners.get(`${coord.lat},${coord.lon}`).filter((x) => x !== k).join(", ")}, which is a geocoder collision, not a fact`; coord = null; }
      const roster = id.hits.find((h) => h.src === "roster") ?? id.hits[0];
      const zip = id.hits.map((h) => h.zip).find(Boolean) ?? null;
      const phone = id.hits.map((h) => h.phone).find(Boolean) ?? null;
      const kind = p.kind;
      /* The one-location embed draws no picker; its id is the embed's own locs= value. */
      let locationId = p.id;
      let idNote = p.id;
      if (locationId == null && !picker) {
        const l = embedLocs(site);
        if (l.length !== 1) { skipped.push({ tag, why: "the widget draws no location list and the customer's page does not name exactly one locs= id" }); continue; }
        locationId = l[0];
        idNote = `${l[0]} (the embed's own locs= value on ${pageFor(site)}; the widget draws no picker for one location)`;
      }
      const m = {
        id: `${site}-${slug(p.name)}`,
        operator: cfg.roster,
        location: p.name,
        state: id.state,
        platform: "stonehedge",
        url: WIDGET_URL,
        browserPage: pageFor(site),
        locationId,
        ...(kind === "named" ? { identityAlternative: VERIFIED_NAMED } : {}),
        ...(kind === "bare" ? { identityAlternative: VERIFIED_FIT } : {}),
        bands: { corn: [2, 12], soybean: [6, 32], wheat: [3, 20] },
        cadence: "grain-day",
        provenance: "scraped",
        enabled: true,
        ...(kind === "priced" ? { cashRounding: "round-cent-both" } : {}),
        note: null,
        publicNote: "Their publicly posted cash board, read from the widget their own website embeds. Cash and basis are their own commercial numbers. "
          + (kind === "priced"
            ? "The futures price is theirs too and is carried only so a consumer can re-check cash minus basis."
            : "This board prints no futures price, so none is republished; the CBOT quote is used only to check that the two columns were read correctly."),
        address: null,
        zip,
        lat: coord ? coord.lat : null,
        lon: coord ? coord.lon : null,
        ...(coord ? { latPrecision: coord.precision ?? "town" } : {}),
        phone,
        email: null,
        website: cfg.home,
        inMerge: true,
      };
      m.note = fromText(site, p)
        + `PROOF THE LOCATION IS ON THE BOARD: the document ${picker ? `names "${p.name}" in its own location list as id` : `has "${p.name}" as its only location heading; its id is`} ${idNote} and carries ${p.bids} real bid row(s) under it. `
        + `IDENTITY: ${id.how === "branch" ? `the board's label is the branch of a ${roster.src === "roster" ? "Barchart roster row" : "data/known-elevators.json row"} for ${cfg.roster}` : `the board's label is the only town ${cfg.roster} has in the roster and known-elevators`}: ${id.city}, ${id.state}${zip ? ` ${zip}` : ""}. `
        + (coord ? `Coordinate is the roster's own for ${id.city}, ${id.state} (${coord.precision ?? "town"} precision, not the yard). ` : `NO COORDINATE: ${coordWhy}. lat and lon are null on purpose, so it is read and published and kept off the distance map. `)
        + (kind === "priced"
          ? `The board prints a futures PRICE, so board.mjs's cash - basis = futures runs on every row; cashRounding round-cent-both was measured across 1,208 priced rows on four boards (residuals -0.5 to +0.75 cents).`
          : `The board prints ${kind === "named" ? "the contract MONTH and no price" : "cash and basis and no contract at all"}, so it publishes on identityAlternative "${kind === "named" ? VERIFIED_NAMED : VERIFIED_FIT}", which the adapter stamps only after the shared CBOT quote check passes on the whole board.`);
      const fix = ZIP_FIX[m.id];
      if (fix && m.zip === fix.from) {
        m.zip = fix.zip;
        m.note += `\n\nLOCATED (${fix.on}): ZIP ${fix.from} -> ${fix.zip}. ${fix.why}`;
      }
      manifests.push({ site, place: p, manifest: m, coordWhy });
    }
   }
  }
  for (const x of manifests) {
    const b = x.place?.captured ? buyerOf(x.manifest.location) : null;
    if (b) x.manifest.deliveryPoint = b;
  }
  for (const x of manifests) x.manifest = keepOwnSite(x.manifest, ROOT);
  return { manifests, skipped };
}

/* One manifest from licence-roll evidence, or the reason there is none. */
function registryManifest(site, cfg, p, places, ev, picker) {
  const id = identifyRegistry(p.name, ev.rows, cfg.registry.operator);
  if (!id) return { skip: `no ${cfg.registry.operator} licence row in ${cfg.registry.states.join("/")} names this label's town` };
  if (id.ambiguous) return { skip: `the label matches more than one town: ${id.ambiguous.join(", ")}` };
  const k = `${norm(id.city)}|${id.state}`;
  const rivals = places.filter((q) => q !== p && q.bids).filter((q) => {
    const o = identifyRegistry(q.name, ev.rows, cfg.registry.operator);
    return o && !o.ambiguous && `${norm(o.city)}|${o.state}` === k;
  });
  if (rivals.length) return { skip: `${rivals.map((q) => q.name).join(", ")} names the same town (${id.city}, ${id.state}), and the roll lists it once: which yard is which is not on file` };
  if (!p.id && picker) return { skip: "not in the widget's own location list" };
  if (!p.id) return { skip: "the widget draws no location list; a licence-roll site is only written from its own picker" };

  /* The coordinate: a Barchart street address first, then the roll's town centroid. */
  const best = [...id.hits].sort((a, b) => (b.coord?.precision === "street") - (a.coord?.precision === "street"))
    .find((h) => h.coord);
  let coord = best ? best.coord : null, coordWhy = coord ? null : "no licence or Barchart row for this town carries a street or town coordinate";
  if (coord) {
    const same = ev.rows.filter((r) => r.coord && r.coord.lat === coord.lat && r.coord.lon === coord.lon
      && `${norm(r.city)}|${r.state}` !== k);
    if (same.length) { coordWhy = `${id.city}, ${id.state} has the same coordinate as ${[...new Set(same.map((r) => r.city))].join(", ")}, which is a geocoder collision, not a fact`; coord = null; }
  }
  const regs = id.hits.filter((h) => h.src === "registry").map((h) => "reg:" + h.rid).sort();
  const kids = id.hits.filter((h) => h.src === "known").map((h) => h.kid).sort();
  /* A label that is not the town gets the town's ZIP, when it has one, so the
     town shows from the first merge (merge_bids.mjs displayTown). */
  const tz = id.how === "operator+plant+town" ? (tables().zipsOf.get(`${norm(id.city)}|${id.state}`) ?? []) : [];
  const zip = id.hits.map((h) => h.zip).find(Boolean) ?? (tz.length === 1 ? tz[0] : null);
  const phone = id.hits.map((h) => h.phone).find(Boolean) ?? null;
  const kind = p.kind;
  const m = {
    id: `${site}-${slug(p.name)}`,
    operator: cfg.registry.operator,
    location: p.name,
    state: id.state,
    platform: "stonehedge",
    url: WIDGET_URL,
    browserPage: pageFor(site),
    locationId: p.id,
    ...(kind === "named" ? { identityAlternative: VERIFIED_NAMED } : {}),
    ...(kind === "bare" ? { identityAlternative: VERIFIED_FIT } : {}),
    bands: { corn: [2, 12], soybean: [6, 32], wheat: [3, 20] },
    cadence: "grain-day",
    provenance: "scraped",
    enabled: true,
    ...(kind === "priced" ? { cashRounding: "round-cent-both" } : {}),
    note: null,
    publicNote: "Their publicly posted cash board, read from the widget their own website embeds. Cash and basis are their own commercial numbers. "
      + (kind === "priced"
        ? "The futures price is theirs too and is carried only so a consumer can re-check cash minus basis."
        : "This board prints no futures price, so none is republished; the CBOT quote is used only to check that the two columns were read correctly."),
    address: null,
    zip,
    lat: coord ? coord.lat : null,
    lon: coord ? coord.lon : null,
    ...(coord ? { latPrecision: coord.precision } : {}),
    phone,
    email: null,
    website: cfg.home,
    inMerge: true,
    ...(regs.length ? { registryId: regs.length === 1 ? regs[0] : regs } : {}),
    ...(kids.length ? { sameAsKnown: kids } : {}),
    /* The town to show beside a label that is not a town ("United Energy
       Necedah"). merge_bids.mjs displayTown() reads it first. */
    ...(id.how === "operator+plant+town" ? { town: townSpelling(id.city, id.state), placedBy: "licence-roll" } : {}),
  };
  const rolls = [...new Set(id.hits.filter((h) => h.src === "registry").map((h) => h.roll))];
  m.note = fromText(site, p)
    + `PROOF THE LOCATION IS ON THE BOARD: the document names "${p.name}" in its own location list as id ${p.id} and carries ${p.bids} real bid row(s) under it. `
    + `IDENTITY: ${cfg.registry.operator} is not in the Barchart roster under that name; the licence roll${rolls.length ? ` (${rolls.join(", ")})` : ""} and the Barchart facility list in geocodes/places.json are. `
    + (id.how === "branch" ? `The board's label is the branch of Barchart facility ${kids.join(", ")}` : id.how === "town" ? `The board's label is the town` : id.how === "town+word" ? `The board's label is the town plus one generic word` : `The board's label is the operator's own name and one plant word in front of the town`)
    + ` of ${[...regs, ...kids.map((x) => "known:" + x)].join(", ")}: ${id.city}, ${id.state}${zip ? ` ${zip}` : ""}, and no other label on this board names that town. `
    + (coord ? `Coordinate is ${coord.precision === "street" ? "Barchart's street-level one" : "the town centroid the directory already draws for the licence row"} (${coord.precision} precision). ` : `NO COORDINATE: ${coordWhy}. lat and lon are null on purpose, so it is read and published and kept off the distance map. `)
    + (kind === "priced"
      ? `The board prints a futures PRICE, so board.mjs's cash - basis = futures runs on every row; cashRounding round-cent-both was measured across 1,208 priced rows on four boards (residuals -0.5 to +0.75 cents).`
      : `The board prints ${kind === "named" ? "the contract MONTH and no price" : "cash and basis and no contract at all"}, so it publishes on identityAlternative "${kind === "named" ? VERIFIED_NAMED : VERIFIED_FIT}", which the adapter stamps only after the shared CBOT quote check passes on the whole board.`);
  return { site, place: p, manifest: m, coordWhy };
}


/* ── EVERY LOCATION ON A BOARD IS PUBLISHED (2026-12-08) ─────────────────────
 *
 * A farmer called: no prices on his phone for the ethanol plant in Necedah,
 * Wisconsin. United Cooperative's board carries it ("United Energy Necedah",
 * live corn bids) and this file refused it, because its label is not a town.
 * Seven more labels on that one board were refused the same way, and 46 on the
 * other nine. Sig's rule (STANDING-DECISIONS, Nov 10): never drop an elevator.
 *
 * So a label the roster or the licence roll cannot identify is still written,
 * placed by the best evidence on file, and says which:
 *
 *   licence-roll  a licence row of THIS operator (operatorKey, the trailing
 *                 "Non-Stock" of a Nebraska or Kansas co-op folded) names the
 *                 town, in one of the operator's states. The states are the
 *                 operator's own: its manifests' states and its licence rows'.
 *   zip-table     the town is a USPS place name (geocodes/zip-towns.json) in
 *                 exactly one of the operator's states. Coordinate: that ZIP's
 *                 centroid (data/zips), only when the town has one ZIP.
 *   directory     another row in data/directory.json, in exactly one of the
 *                 operator's states, is at a place of that name. Town only;
 *                 another business's coordinate is never borrowed.
 *   board-label   none of those. Published in the operator's state (stated in
 *                 stateDerivedBy), `needsTown: true`, no coordinate, and the
 *                 town is the board's own word when the label has one that is
 *                 not ambiguous between the operator's states.
 *
 * The town is read from the label with the same words this file already
 * strips: one generic trailing word (Grain, Elevator), the operator's whole
 * name and one plant word in front ("United Energy"), a compass word at either
 * end ("Ripon North", "South Beaver Dam") and each piece of a label joined by a
 * dash ("Cargill - Muscatine"). A compass word means the board has more than
 * one yard there, so such a label never claims the licence row, and a street
 * coordinate is swapped for the town centre. Two labels that land on one town
 * claim nothing either: which yard the roll means is not on file. */

/* Words that make a label not a location at all. */
export const NOT_A_LOCATION = {
  "cedarcountycoop: FUTURES ONLY": "not a location: the board's futures quote rows, no cash and no basis",
  "cendakcooperative: Futures Only": "not a location: the board's futures quote rows, no cash and no basis",
};

/* BUYER PLANTS A LABEL NAMES BY THE BUYER ALONE (the same table as
   cih-manifests.mjs DELIVERY). A delivery point at another business's yard,
   placed at that yard's town from the buyer's own rows. No coordinate is taken
   here; a town with one ZIP gets that ZIP, and build_geocodes.py places it at
   the ZIP's centre, town precision. Read only for a label the roster and the
   licence roll could not identify, and never by placeLabel(), so it cannot
   make another label on the board a rival for the same town. */
export const DELIVERY = {
  /* 2026-12-11. Was pinned at Bartlett, IL, a Chicago suburb: the geocoder
     read the town out of the company name. Corrected in both places. */
  "rivervalleycoop: Bartlett Grain": { town: "Sheffield", state: "IL", buyer: "Bartlett Grain Company",
    why: "the board files it in its own IL position group as a direct-ship point (fcmLocationId \"DS Bartlett Grain\", fixtures/stonehedge-rivervalleycoop-delivery-periods-c0ad25a1.json) and names no town. Bartlett Grain Company, LLC's own licence rows hold two Illinois warehouses, Jacksonville (Morgan County) and Sheffield (Bureau County) (data/registries.json). Sheffield is one of River Valley's own yards on this board, with Manlius and Mineral within 10 km; River Valley's nearest yard to Jacksonville is 106 km away. The bids agree: on 2026-12-09, 12-10 and 12-11, every corn month this board and Ladd Elevator's \"Sheffield Bartlett\" (Bartlett Grain's Sheffield yard) both posted differed by 2 or 3 cents, while Russell Grain's Bartlett, which its own board puts at Jacksonville, differed from it by 3 to 23 cents. Bartlett, IL is a Chicago suburb with no Bartlett Grain row; the old pin there came from reading the town out of the company name and is corrected 2026-12-11" },
};

/* Labels the owner rules on (internal-only or not a place a farmer delivers).
   Listed in the report and in the PR, never guessed. */
export const ASK_OWNER = {
  "cedarcountycoop: T/WB - From Storage": "ask the owner: a price for grain already in Cedar County Coop's storage (Tipton/West Branch), not a delivery point",
};

const PLANT_WORD = /^(energy|ethanol|renewables?|biofuels?|processing)$/i;
const COMPASS = /^(north|south|east|west|n|s|e|w)$/i;
const OP_FILLER = new Set(["COOP", "CO", "INC", "LLC", "AND", "THE", "COMPANY", "ASSN", "NONSTOCK", "NON", "STOCK"]);

/* "United Energy Necedah" -> "Necedah". Only the operator's whole name in
   front, then at most one plant word; the label unchanged otherwise. */
export function stripOperator(label, operator) {
  const ow = operatorWords(operator).filter((w) => !OP_FILLER.has(w));
  const words = tidy(label).split(" ");
  if (!ow.length || words.length <= ow.length) return tidy(label);
  for (let i = 0; i < ow.length; i++) if (words[i].toUpperCase().replace(/[^A-Z0-9]/g, "") !== ow[i]) return tidy(label);
  let rest = words.slice(ow.length);
  if (rest.length > 1 && PLANT_WORD.test(rest[0])) rest = rest.slice(1);
  return rest.join(" ");
}

/* A piece of a label that is a business's name, not a town: "Bartlett Grain"
   is Bartlett Grain Company (its licence row is at Sheffield, IL), not the
   Chicago suburb of Bartlett. Any operator in the directory or the licence
   rolls, by operatorKey, against the piece as written and with "Grain". */
let COMPANIES = null;
export function isCompanyLabel(piece) {
  if (!COMPANIES) {
    COMPANIES = new Set();
    /* The known (Barchart) and licence rows, never data/directory.json, which every poll rebuilds. */
    const geo = JSON.parse(rd("geocodes/places.json"));
    for (const v of [...Object.values(geo.known || {}), ...Object.values(geo.registry || {})]) if (v.operator) COMPANIES.add(opKey(v.operator));
  }
  return COMPANIES.has(opKey(piece)) || COMPANIES.has(opKey(piece + " Grain"));
}

/* Every reading of a label as a town: [{core, compass}]. */
export function labelCores(label, operator) {
  const base = tidy(String(label).replace(/\([^)]*\)/g, " "));
  const pieces = [base, ...base.split(/\s*[-–\/]\s*/).map(tidy)].filter(Boolean).filter((x) => !isCompanyLabel(x));
  const out = [], seen = new Set();
  const add = (core, compass) => {
    if (!core || seen.has(norm(core))) return;
    seen.add(norm(core));
    out.push({ core, compass });
  };
  /* "ADM Cedar Rapids": a buyer's name as the first word, the town after it. */
  for (const piece of [...pieces]) {
    const w = piece.split(" ");
    if (w.length > 1 && isCompanyLabel(w[0]) && !pieces.includes(w.slice(1).join(" "))) pieces.push(w.slice(1).join(" "));
  }
  for (const piece of pieces) {
    const t = stripOperator(piece, operator).replace(TRAILING, "");
    /* The words as written first: "West Branch" is a town, not "Branch". */
    add(t, false);
    const words = t.split(" ").filter(Boolean);
    while (words.length > 1 && COMPASS.test(words[0])) words.shift();
    while (words.length > 1 && COMPASS.test(words[words.length - 1])) words.pop();
    add(words.join(" "), true);
  }
  return out;
}

const opKey = (name) => operatorKey(name).replace(/NONSTOCK$/, "");
let TABLES = null;
function tables() {
  if (TABLES) return TABLES;
  const geo = JSON.parse(rd("geocodes/places.json"));
  const zt = JSON.parse(rd("geocodes/zip-towns.json")).zips || {};
  const zipsOf = new Map(), spell = new Map();
  for (const [z, [c, st]] of Object.entries(zt)) {
    const k = `${norm(c)}|${st}`;
    if (!zipsOf.has(k)) zipsOf.set(k, []);
    zipsOf.get(k).push(z);
    if (!spell.has(k)) spell.set(k, c);
  }
  const zc = {};
  for (const f of readdirSync(ROOT + "data/zips").filter((x) => /^\d\d\.json$/.test(x)))
    Object.assign(zc, JSON.parse(rd("data/zips/" + f)));
  const dirTowns = new Map();
  /* THE KNOWN ROWS, NOT data/directory.json (2026-12-09). The directory is
     rebuilt by every poll and files each manifest this file writes in place of
     the known row it matches, so reading it made a manifest its own evidence
     (cedarcountycoop-gpc) and let a poll change what the next run writes. The
     rows build_directory.mjs starts from are read instead: geocodes/places.json
     `known` and `registry`, built from data/known-elevators.json and
     data/registries.json by the two jobs that run regen-manifests.mjs. */
  for (const v of [...Object.values(geo.known || {}), ...Object.values(geo.registry || {})]) {
    if (!v.state || !v.location) continue;
    const k = `${norm(v.location)}|${v.state}`;
    if (!dirTowns.has(k)) dirTowns.set(k, v.location);
  }
  const manifestStates = new Map();
  for (const f of readdirSync(ROOT + "sources").filter((x) => x.endsWith(".json"))) {
    const site = f.split("-")[0];
    if (!SITES[site]) continue;
    try { const st = JSON.parse(rd("sources/" + f)).state; if (st) { if (!manifestStates.has(site)) manifestStates.set(site, []); manifestStates.get(site).push(st); } } catch { /* validation's job */ }
  }
  return (TABLES = { geo, zipsOf, spell, zc, dirTowns, manifestStates });
}

/* The table's own spelling ("NECEDAH" -> "Necedah"), else title case. */
export function townSpelling(town, state) {
  const t = tables().spell.get(`${norm(town)}|${state}`);
  if (t) return t;
  return tidy(town).toLowerCase().replace(/(^|[\s.'-])([a-z])/g, (m, a, b) => a + b.toUpperCase());
}

const operatorOf = (cfg) => cfg.registry?.operator ?? cfg.roster ?? cfg.known;

/* The operator's states: explicit for a licence-roll site, otherwise its
   manifests' states and its own licence rows' states. Also the state it is
   mostly in, for a label nothing places. */
const OPSTATES = new Map();
export function operatorStates(site) {
  if (!OPSTATES.has(site)) OPSTATES.set(site, operatorStatesUncached(site));
  return OPSTATES.get(site);
}
function operatorStatesUncached(site) {
  const cfg = SITES[site], T = tables();
  if (cfg.registry) return { states: [...cfg.registry.states], home: cfg.registry.states[0] };
  const key = opKey(operatorOf(cfg));
  const st = new Set(T.manifestStates.get(site) ?? []);
  for (const v of Object.values(T.geo.registry || {})) if (opKey(v.operator) === key && v.state) st.add(v.state);
  const tally = new Map();
  for (const s of T.manifestStates.get(site) ?? []) tally.set(s, (tally.get(s) ?? 0) + 1);
  const home = [...tally].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? [...st][0] ?? null;
  return { states: [...st].sort(), home };
}

/* Where a label is, by the tiers above. Pure; reads the tables only. */
const PLACED = new Map();
export function placeLabel(site, label) {
  const k = `${site}\u0000${label}`;
  if (!PLACED.has(k)) PLACED.set(k, placeLabelUncached(site, label));
  return PLACED.get(k);
}
function placeLabelUncached(site, label) {
  const cfg = SITES[site], T = tables();
  const { states, home } = operatorStates(site);
  const key = opKey(operatorOf(cfg));
  const cores = labelCores(label, operatorOf(cfg));
  const unique = (hits) => { const ks = new Set(hits.map((h) => `${norm(h.town)}|${h.state}`)); return ks.size === 1 ? hits : null; };
  /* licence-roll */
  let hits = [];
  for (const { core, compass } of cores)
    for (const [rid, v] of Object.entries(T.geo.registry || {}))
      if (opKey(v.operator) === key && states.includes(v.state) && norm(String(v.location).replace(/\([^)]*\)/g, "")) === norm(core)
          && !/\(/.test(v.location))
        hits.push({ rid, v, town: v.location, state: v.state, compass });
  if (unique(hits)?.length) return { placedBy: "licence-roll", town: townSpelling(hits[0].town, hits[0].state), state: hits[0].state,
    rows: hits, compass: hits.some((h) => h.compass) };
  /* zip-table */
  hits = [];
  for (const { core, compass } of cores)
    for (const st of states) { const z = T.zipsOf.get(`${norm(core)}|${st}`); if (z) hits.push({ town: core, state: st, zips: z, compass }); }
  if (unique(hits)?.length) return { placedBy: "zip-table", town: townSpelling(hits[0].town, hits[0].state), state: hits[0].state,
    zips: hits[0].zips, compass: hits.some((h) => h.compass) };
  const zipAmbiguous = hits.length > 0;
  const zipHits = hits;
  /* directory */
  hits = [];
  for (const { core, compass } of cores)
    for (const st of states) { const t = T.dirTowns.get(`${norm(core)}|${st}`); if (t) hits.push({ town: t, state: st, compass }); }
  /* Only for a label the board marked as a place (a generic word or a compass
     word around it): directory locations are often labels themselves ("ADM
     Cedar Rapids"), and a bare one would become a town called that. */
  const markedLabel = TRAILING.test(tidy(label)) || cores.some((c) => c.compass);
  if (!zipAmbiguous && markedLabel && unique(hits)?.length) return { placedBy: "directory", town: townSpelling(hits[0].town, hits[0].state), state: hits[0].state,
    compass: hits.some((h) => h.compass) };
  /* board-label. The label's own word is a town only when the board marked it
     as one: a generic word after it ("Auroraville North Grain") or a compass
     word beside it. A bare word ("Ingredion", "CHS", "Tarnov") is left null:
     nothing here tells a hamlet from a company. */
  const pick = cores.some((c) => c.compass) ? cores.filter((c) => c.compass) : cores;
  const word = pick.length === 1 && markedLabel && !zipAmbiguous && !hits.length && /^[A-Za-z][A-Za-z .']+$/.test(pick[0].core)
    ? pick[0].core : null;
  return { placedBy: "board-label", town: word, state: home, needsTown: true,
    why: unplacedWhyHere(zipAmbiguous ? zipHits : hits, !zipAmbiguous && !markedLabel, cfg.registry?.operator ?? operatorOf(cfg), states) };
}

/* Why nothing placed a label. The same rule as unplacedWhy in place-label.mjs
   (which imports this file, so it is not imported back): "more than one of the
   operator's states" only when the hits are in more than one state (2026-12-09,
   Five Star's "Reicks View Milling" said that of one state, IA). */
function unplacedWhyHere(hits, unmarkedDir, operator, states) {
  const hitStates = [...new Set(hits.map((h) => h.state))].sort();
  if (hitStates.length > 1) return `the town in the label is in more than one of ${operator}'s states (${states.join(", ")})`;
  const towns = [...new Set(hits.map((h) => tidy(h.town)))];
  if (hits.length && unmarkedDir && towns.length === 1) return `a known elevator row in ${hitStates[0]} is at a place named ${towns[0]}, but the board did not mark the label as a place, so it is not taken as the town`;
  if (hits.length) return `the label reads as more than one town in ${hitStates[0]} (${towns.join(", ")})`;
  return `no licence row, ZIP table entry or known elevator row in ${states.join("/")} names a town in the label`;
}

/* One manifest for a label the roster and the roll could not identify. */
function placedAnyway(site, cfg, p, places, picker, firstWhy) {
  if (!p.id && picker) return { skip: "not in the widget's own location list, so there is no id to read it by" };
  let locationId = p.id;
  if (locationId == null) {
    const l = embedLocs(site);
    if (l.length !== 1) return { skip: "the widget draws no location list and the customer's page does not name exactly one locs= id" };
    locationId = l[0];
  }
  const T = tables();
  const d = DELIVERY[`${site}: ${p.name}`];
  const at = d ? { placedBy: "buyer-directory", town: d.town, state: d.state, buyer: d.buyer, why: d.why,
    zips: d.zip ? [d.zip] : (T.zipsOf.get(`${norm(d.town)}|${d.state}`) ?? []) } : placeLabel(site, p.name);
  const k = at.town && !d ? `${norm(at.town)}|${at.state}` : null;
  const rivals = !k ? [] : places.filter((q) => q !== p && !NOT_A_LOCATION[`${site}: ${q.name}`] && !ASK_OWNER[`${site}: ${q.name}`])
    .filter((q) => { const o = placeLabel(site, q.name); return o.town && `${norm(o.town)}|${o.state}` === k; });
  let coord = null, claim = [], coordWhy = null, zip = null;
  const zipCoord = (zips) => {
    if (!zips || zips.length !== 1) return null;
    const c = T.zc[zips[0]];
    return Array.isArray(c) ? { lat: c[0], lon: c[1], precision: "town" } : null;
  };
  if (at.placedBy === "licence-roll") {
    const row = at.rows.find((h) => h.v.lat != null && (h.v.precision === "street" || h.v.precision === "town"))?.v ?? null;
    const zips = T.zipsOf.get(k) ?? null;
    zip = zips && zips.length === 1 ? zips[0] : null;
    if (at.compass || rivals.length) {
      /* more than one yard at that town: the town centre, never a yard's street point, and no claim */
      coord = row?.precision === "town" ? { lat: row.lat, lon: row.lon, precision: "town" } : zipCoord(zips);
    } else {
      coord = row ? { lat: row.lat, lon: row.lon, precision: row.precision } : null;
      claim = [...new Set(at.rows.map((h) => "reg:" + h.rid))].sort();
    }
  } else if (at.placedBy === "zip-table") {
    zip = at.zips.length === 1 ? at.zips[0] : null;
    coord = zipCoord(at.zips);
    if (!coord) coordWhy = `${at.town}, ${at.state} has ${at.zips.length} ZIPs, so no one centre stands for it`;
  } else if (at.placedBy === "buyer-directory") {
    zip = at.zips.length === 1 ? at.zips[0] : null;
    coordWhy = "a delivery point at a buyer's yard; no coordinate is taken for it";
  }
  if (!coord && !coordWhy) coordWhy = at.placedBy === "directory"
    ? "a known elevator row names the place but another business's coordinate is not borrowed"
    : "nothing on file places it";
  const kind = p.kind;
  const m = {
    id: `${site}-${slug(p.name)}`,
    operator: operatorOf(cfg),
    location: p.name,
    state: at.state,
    platform: "stonehedge",
    url: WIDGET_URL,
    browserPage: pageFor(site),
    locationId,
    ...(kind === "named" ? { identityAlternative: VERIFIED_NAMED } : {}),
    ...(kind === "bare" ? { identityAlternative: VERIFIED_FIT } : {}),
    bands: { corn: [2, 12], soybean: [6, 32], wheat: [3, 20] },
    cadence: "grain-day",
    provenance: "scraped",
    enabled: true,
    ...(kind === "priced" ? { cashRounding: "round-cent-both" } : {}),
    note: null,
    publicNote: "Their publicly posted cash board, read from the widget their own website embeds. Cash and basis are their own commercial numbers. "
      + (kind === "priced"
        ? "The futures price is theirs too and is carried only so a consumer can re-check cash minus basis."
        : "This board prints no futures price, so none is republished; the CBOT quote is used only to check that the two columns were read correctly."),
    address: null,
    zip,
    lat: coord ? coord.lat : null,
    lon: coord ? coord.lon : null,
    ...(coord ? { latPrecision: coord.precision } : {}),
    phone: null,
    email: null,
    website: cfg.home,
    inMerge: true,
    ...(claim.length ? { registryId: claim.length === 1 ? claim[0] : claim } : {}),
    town: at.town,
    placedBy: at.placedBy,
    ...(at.buyer ? { deliveryPoint: at.buyer } : {}),
    ...(at.needsTown ? { needsTown: true, stateDerivedBy: `the operator's own state: ${at.why}; it has most of its read yards in ${at.state}` } : {}),
  };
  m.note = fromText(site, p)
    + `PROOF THE LOCATION IS ON THE BOARD: the document names "${p.name}" ${p.id ? `in its own location list as id ${p.id}` : `as its only location (locs= ${locationId})`} and carries ${p.bids} real bid row(s) under it. `
    + `PUBLISHED, NOT DROPPED (2026-12-08, never drop an elevator): the roster and licence-roll identity did not hold (${firstWhy}). `
    + (at.placedBy === "licence-roll" ? `Placed by the licence roll: ${operatorOf(cfg)}'s own row${at.rows.length > 1 ? "s" : ""} ${at.rows.map((h) => "reg:" + h.rid).join(", ")} name${at.rows.length > 1 ? "" : "s"} ${at.town}, ${at.state}. `
        + (claim.length ? "No other label on this board names that town, so the row is claimed. " : `${at.compass ? "The label carries a compass word" : `${rivals.map((q) => q.name).join(", ")} name${rivals.length > 1 ? "" : "s"} the same town`}, so which yard the roll means is not on file and nothing is claimed. `)
      : at.placedBy === "zip-table" ? `Placed by the ZIP table: ${at.town} is a USPS place name in ${at.state} and in none of the operator's other states (${operatorStates(site).states.join(", ")}). `
      : at.placedBy === "directory" ? `Placed by a known elevator row: another business's row (Barchart or a licence roll) is at ${at.town}, ${at.state}, the only one of the operator's states with a place of that name. `
      : at.placedBy === "buyer-directory" ? `A DELIVERY POINT at ${at.buyer}'s yard, not a ${operatorOf(cfg)} yard: ${at.why}. Placed at ${at.town}, ${at.state}. `
      : `NEEDS A TOWN: ${at.why}. Published in ${at.state}, the state the operator has most of its yards in${at.town ? `, at the town the board itself names (${at.town})` : ""}. `)
    + (coord ? `Coordinate: ${coord.precision} precision${at.compass || rivals.length ? ", the town centre, not the yard" : ""}. `
      : at.placedBy === "buyer-directory" && zip ? `NO COORDINATE HERE: ${coordWhy}. lat and lon are null on purpose; scripts/build_geocodes.py places it at the centre of ZIP ${zip} (${at.town}), town precision, where the town is and not the yard. `
      : `NO COORDINATE: ${coordWhy}. lat and lon are null on purpose, so it is read and published and kept off the distance map. `)
    + (kind === "priced"
      ? `The board prints a futures PRICE, so board.mjs's cash - basis = futures runs on every row.`
      : kind ? `The board prints ${kind === "named" ? "the contract MONTH and no price" : "cash and basis and no contract at all"}, so it publishes on identityAlternative "${kind === "named" ? VERIFIED_NAMED : VERIFIED_FIT}", which the adapter stamps only after the shared CBOT quote check passes on the whole board.`
      : `No bid on the board today; the poller reports it as posting nothing until one appears.`);
  return { site, place: p, manifest: m, coordWhy: coord ? null : coordWhy };
}

/* A ZIP THE ROW CARRIES THAT IS NOT A ZIP. Added 2026-10-08. Applied only while
   the row still says `from`, so a corrected row wins. */
export const ZIP_FIX = {
  "frontiercooperative-stmary": { on: "2026-10-08", from: "68432", zip: "68443",
    why: "68432 is not a ZIP in the USPS table this repository uses (geocodes/zip-towns.json, data/zips), so nothing could place this yard. Nebraska's warehouse capacity report lists Frontier Cooperative Company at Saint Mary, Johnson County, and the USPS city table (the zipcodes package behind geocodes/zip-towns.json) lists Saint Mary as a place name of ZIP 68443 (Sterling) and of no other Nebraska ZIP. No street address was found, so no coordinate is set." },
};

/* The one-location embed draws no picker, so its id is the embed's own `locs=`
   value on the customer's page. */
export function embedLocs(site) {
  const html = rd(`fixtures/stonehedge-${site}-page.html`);
  const m = /component\/bids\?[^"'\s]*?locs=([A-Z0-9,%C]+)/.exec(html.replace(/&amp;/g, "&"));
  return m ? decodeURIComponent(m[1]).split(",") : [];
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { manifests, skipped } = build();
  const bySite = {};
  for (const x of manifests) bySite[x.site] = (bySite[x.site] ?? 0) + 1;
  console.log(`manifests: ${manifests.length}`, bySite);
  console.log(`not written: ${skipped.length}`);
  for (const s of skipped) console.log(`  ${s.tag} -- ${s.why}`);
  for (const x of manifests) if (x.coordWhy) console.log(`  null coordinate: ${x.manifest.id} -- ${x.coordWhy}`);
  if (process.argv.includes("--write"))
    for (const x of manifests)
      writeFileSync(`${ROOT}sources/${x.manifest.id}.json`, JSON.stringify(x.manifest, null, 2) + "\n");
}

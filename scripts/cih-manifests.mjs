/* THE CIH MANIFESTS, DERIVED FROM CAPTURES AND NOTHING ELSE.
 *
 *     node scripts/cih-manifests.mjs            report only
 *     node scripts/cih-manifests.mjs --write    write sources/<site>-<location>.json
 *
 * Same contract as scripts/stonehedge-manifests.mjs. A manifest exists only for
 * a location that is (1) a card on a CAPTURED CIH board (fixtures/cih-*.json,
 * capture.yml run 36954854588) with at least one row lib/adapters/cih.mjs reads,
 * and (2) identified by the repository's own evidence, data/known-elevators.json
 * or the frozen Barchart roster: which operator, which town, which STATE.
 *
 * IDENTITY, two ways and no third:
 *   branch  the card's label is the branch of a directory row for this operator;
 *   sole    the board carries ONE card and the operator has exactly ONE town in
 *           the directory. Most CIH customers are single plants (an ethanol plant,
 *           a soybean crusher) and title their one card with their own name.
 * A label with neither is REPORTED AND NOT WRITTEN.
 *
 * The coordinate is the roster's town-precision one, and only the roster's: a
 * town no roster row carries, or two towns sharing one point (a geocoder
 * collision), leaves lat and lon null, which lib/sources.mjs reads as "publish,
 * keep off the distance map".
 *
 * ROUNDING is measured here, on the captured rows, never assumed: every residual
 * futures - (cash - basis) must sit inside round-cent-both's open (-1, +1) cent
 * bound or the manifest is held disabled with the numbers in _pending. */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { keepOwnSite } from "../lib/own-site-keep.mjs";
import { extract, widgetUrl, legacyUrl } from "../lib/adapters/cih.mjs";
import { placeLabel, evidenceStates, homeState, zipCoord, placedText, townZips } from "./place-label.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const rd = (p) => readFileSync(ROOT + p, "utf8");
const CAPTURED = "2026-10-02";

/* site slug -> the CIH site number on the customer's page, the operator's name
   exactly as the directory spells it, and the page that embeds the widget.
   Ladd Elevator and Russell Grain have no roster or known-elevators identity
   for their cards; since 2026-12-09 their cards are placed by scripts/place-label.mjs
   like every other label nothing identifies (never drop an elevator). Ladd's
   operator name is its own licence row's (geocodes/places.json
   IL|laddelevatorcompany|northladd, data/directory.json "Ladd Elevator Company"). */
export const SITES = {
  alcorn:                    { siteId: "239483", operator: "Al-Corn Clean Fuel",               page: "https://al-corn.com/cash-bids/" },
  bushmillsethanol:          { siteId: "110773", operator: "Bushmills Ethanol Inc.",           page: "https://bushmillsethanol.com/corn-procurement-and-pricing/" },
  cvec:                      { siteId: "23921",  operator: "CVEC",                             page: "https://cvec.com/cash-bids/" },
  dencollc:                  { siteId: "98356",  operator: "Denco II LLC",                     page: "https://dencollc.com/" },
  eliteoctane:               { siteId: "22641",  operator: "Elite Octane",                     page: "https://eliteoctane.net/" },
  ggecorn:                   { siteId: "98951",  operator: "Golden Grain Energy",              page: "https://ggecorn.com/" },
  granitefallsenergy:        { siteId: "15460",  operator: "Granite Falls Energy LLC",         page: "https://granitefallsenergy.com/" },
  homelandenergysolutions:   { siteId: "15563",  operator: "Homeland Energy Solutions",        page: "https://www.homelandenergysolutions.com/grain-bids/" },
  huskerag:                  { siteId: "106378", operator: "Husker Ag, LLC",                   page: "https://huskerag.com/cash-bids/" },
  laddelevator:              { siteId: "25584",  operator: "Ladd Elevator Company",                             page: "https://laddelevator.com/bids/" },
  lincolnwayenergy:          { siteId: "106377", operator: "Lincolnway Energy LLC",            page: "https://lincolnwayenergy.com/corn-bids/" },
  littlesiouxcornprocessors: { siteId: "15569",  operator: "Little Sioux Corn Processors",     page: "https://littlesiouxcornprocessors.com/" },
  norfolkcrush:              { siteId: "132225", operator: "Norfolk Crush",                    page: "https://norfolkcrush.com/bid-offers-soybeans/" },
  redriverenergy:            { siteId: "22569",  operator: "Red River Energy",                 page: "https://redriverenergy.com/" },
  russellgrain:              { siteId: "23074",  operator: "Russell Grain, Inc.",              page: "https://russellgrain.com/" },
  stamills:                  { siteId: "213009", legacy: true, operator: "St. Ansgar Mills",  page: "https://stamills.net/" },
  whitewatermilling:         { siteId: "1244",   legacy: true, operator: "Whitewater Milling LLC", page: "https://whitewatermilling.com/" },
  sandhillsrenewables:       { siteId: "146145", operator: "Sandhills Renewable Energy, LLC",  page: "https://sandhillsrenewables.com/current-cash-bids/" },
  shellrocksoyprocessing:    { siteId: "113526", operator: "Shell Rock Soy Processing LLC",    page: "https://shellrocksoyprocessing.com/soybean-bids/" },
  siouxlandethanol:          { siteId: "15601",  operator: "Siouxland Ethanol LLC",            page: "https://siouxlandethanol.com/" },
  tremont:                   { siteId: "23103",  operator: "Tremont Co-operative Grain Co.",   page: "https://tremont.coop/" },
  uwgp:                      { siteId: "15603",  operator: "United Wisconsin Grain Producers", page: "https://uwgp.com/cash-bids/" },
  /* 2026-10-18, from the elevsites capture (bids branch elevsites, capture.yml
     run 39090126520). Chief Ethanol (two cards, no directory branch for
     either), Mogler Farms (two cards) and Guardian Lima (no directory row) are
     captured too and do not identify, so they are not listed. */
  nebraskacornprocessing:    { siteId: "15591",  operator: "Nebraska Corn Processing", captured: "2026-10-18", page: "https://nebraskacornprocessing.com/grain-bids/" },
  /* 2026-12-10. ZFS Riga's merchandiser asked to be listed; Sig approved it the
     same day. Their grain-bids page embeds the CIH widget for site 205082 with
     one card, "ZFS Riga", corn only (capture.yml run 48573453410 on bids branch
     fx/zfs-riga-bids). The reader asks cihedging.com, never their own site.
     No directory, roster or licence row names them, so two facts from their own
     site go in: `states`, the state of the address their footer prints
     (7025 Silberhorn Hwy, Blissfield, MI 49228), and `more`, the town their
     label names once the ZFS brand is set aside ("ZFS Riga" -> "Riga"; their
     page says the facility is "located in Riga, MI"). place-label.mjs then
     places it from the ZIP table: Riga, MI is one ZIP, 49276, whose centroid
     (41.7953, -83.8011) is also the point agsist data/buyers.json gives
     "ZFS Riga LLC". */
  zfsriga:                   { siteId: "205082", operator: "ZFS Riga LLC",                     captured: "2026-12-10", page: "https://zfsriga.com/grain-bids/",
                               states: ["MI"], more: ["Riga"] },
};

/* NOTHING ON A BOARD IS DROPPED (2026-12-09, the Nov 10 rule). A card that is
   not a place a farmer delivers to is listed here with its reason, and
   test/no-dropped-locations.test.mjs counts everything else. */
export const HELD = {
  "russellgrain: Picked Up": "ask the owner: a price for grain Russell Grain picks up at the farm, not a delivery point",
};

/* BUYER PLANTS THE LABEL NAMES BY THE BUYER ALONE. A delivery point at another
   business's plant, placed at that plant's town from the buyer's own directory
   row. No coordinate is taken: the town is the buyer's, the pin would be a guess.
   `zip`, when given, is the ZIP of the buyer's own row at that town, for a town
   with more than one ZIP; build_geocodes.py then places it at that ZIP's
   centre, town precision. */
export const DELIVERY = {
  "laddelevator: Marquis": { town: "Hennepin", state: "IL", buyer: "Marquis Energy",
    why: "Marquis Energy's own row in data/directory.json is at Hennepin, IL, and the Marquis delivery rows of four other Illinois buyers there (FS Grain, River Valley Cooperative, Seatonville Elevator, Tettens Grain) sit on the same Hennepin coordinate" },
  /* 2026-12-11. Was pinned at Bartlett, IL, a Chicago suburb: the geocoder
     read the town out of the company name. Corrected in both places. */
  "russellgrain: BARTLETT GRAIN": { town: "Jacksonville", state: "IL", buyer: "Bartlett Grain Company", zip: "62650",
    why: "Russell Grain's own board says so: the hours box in the same CIH widget response lists \"Bartlett\" with \"Jacksonville: M-F 7a-9p Sat 7a-9p Sun 10a-7p\" (fixtures/cih-russellgrain-2026-10-02.json). Bartlett Grain Company, LLC's own rows agree: the licence roll holds its Illinois warehouses at Jacksonville, Morgan County, and Sheffield, Bureau County (data/registries.json), and its Barchart directory row for the Jacksonville branch gives South Jacksonville, IL 62650, (phone withheld) (data/known-elevators.json), the ZIP used here. Bartlett, IL is a Chicago suburb with no Bartlett Grain row; the old pin there came from reading the town out of the company name and is corrected 2026-12-11" },
};

const norm = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "");
const tidy = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
const fixture = (site) => `fixtures/cih-${site}-${SITES[site]?.captured ?? CAPTURED}.json`;

/** Directory rows for one operator: known-elevators and the roster. */
export function evidence(operator) {
  if (!operator) return [];
  const known = JSON.parse(rd("data/known-elevators.json")).elevators
    .filter((e) => (e.facility === operator || e.company === operator) && e.state)
    .map((e) => ({ src: "known", branch: tidy(e.branch), city: tidy(e.city), state: e.state, zip: e.zip || null, phone: null }));
  const roster = JSON.parse(rd("data/roster/barchart-roster-2026-09-24.json")).facilities
    .filter((f) => f.operator === operator)
    .map((f) => ({ src: "roster", branch: tidy(f.branch), city: tidy(f.city), state: f.state, zip: f.zip || null,
                   phone: null, lat: f.lat ?? null, lon: f.lon ?? null, precision: f.coord_precision ?? null }));
  return [...roster, ...known];
}

/** Identify one card. null when the evidence does not say. */
export function identify(label, rows, cardCount) {
  const towns = (hs) => [...new Set(hs.map((r) => `${norm(r.city)}|${r.state}`))];
  const byBranch = rows.filter((r) => r.branch && norm(r.branch) === norm(label));
  if (byBranch.length) {
    const t = towns(byBranch);
    return t.length === 1 ? { how: "branch", city: byBranch[0].city, state: byBranch[0].state, hits: byBranch } : { ambiguous: t };
  }
  if (cardCount === 1) {
    const t = towns(rows);
    if (t.length === 1) return { how: "sole", city: rows[0].city, state: rows[0].state, hits: rows };
    if (t.length > 1) return { ambiguous: t };
  }
  return null;
}

/** Residuals in cents for one location's rows: futures - (cash - basis). */
export function residuals(rows) {
  return rows.map((r) => Math.round((r.futuresPrice - (r.cash - r.basis) * 100) * 10000) / 10000);
}

export function build() {
  const manifests = [], skipped = [];
  for (const [site, cfg] of Object.entries(SITES)) {
    if (!existsSync(ROOT + fixture(site))) { skipped.push({ tag: site, why: `no capture at ${fixture(site)}` }); continue; }
    const url = cfg.legacy ? legacyUrl(cfg.siteId) : widgetUrl(cfg.siteId);
    let rows;
    try { rows = extract(rd(fixture(site)), url); }
    catch (e) { skipped.push({ tag: site, why: `the capture does not read: ${e.message}` }); continue; }
    const byLoc = new Map();
    for (const r of rows) { if (!byLoc.has(r.locationId)) byLoc.set(r.locationId, { name: r.location, rows: [] }); byLoc.get(r.locationId).rows.push(r); }
    const ev = evidence(cfg.operator);

    const coordOf = new Map();
    for (const r of ev.filter((x) => x.src === "roster" && x.lat != null && x.lon != null)) {
      const k = `${norm(r.city)}|${r.state}`;
      if (!coordOf.has(k)) coordOf.set(k, { lat: r.lat, lon: r.lon, precision: r.precision });
    }
    const owners = new Map();
    for (const [k, c] of coordOf) { const key = `${c.lat},${c.lon}`; owners.set(key, [...(owners.get(key) ?? []), k]); }

    for (const [locationId, loc] of byLoc) {
      const tag = `${site}: ${loc.name}`;
      if (HELD[tag]) { skipped.push({ tag, why: HELD[tag], held: true }); continue; }
      let id = identify(loc.name, ev, byLoc.size), firstWhy = null;
      if (!id) firstWhy = `"${loc.name}" is not a branch of ${cfg.operator} in the directory, and the board has ${byLoc.size} cards, so the sole-location rule does not apply`;
      else if (id.ambiguous) firstWhy = `"${loc.name}" matches more than one town: ${id.ambiguous.join(", ")}`;
      let at = null;
      if (firstWhy) {
        /* PUBLISHED, NOT DROPPED (2026-12-09): placed by scripts/place-label.mjs. */
        const states = evidenceStates(cfg.operator, [...ev.map((r) => r.state), ...(cfg.states ?? [])]);
        const d = DELIVERY[tag];
        at = d ? { placedBy: "buyer-directory", town: d.town, state: d.state, zips: d.zip ? [d.zip] : townZips(d.town, d.state), buyer: d.buyer, why: d.why }
          : placeLabel({ label: loc.name, operator: cfg.operator, states, home: homeState(states), more: cfg.more ?? [] });
        at.states = states;
        id = { how: "placed", city: at.town, state: at.state, hits: [] };
      }

      const k = `${norm(id.city)}|${id.state}`;
      let coord = at ? null : coordOf.get(k) ?? null, coordWhy = null;
      if (at) {
        const row = at.placedBy === "licence-roll" && !at.compass
          ? at.rows.find((h) => h.v.lat != null && (h.v.precision === "street" || h.v.precision === "town"))?.v : null;
        coord = row ? { lat: row.lat, lon: row.lon, precision: row.precision }
          : at.placedBy === "licence-roll" || at.placedBy === "zip-table" ? zipCoord(at.zips) : null;
        if (!coord) coordWhy = at.placedBy === "buyer-directory" ? "a delivery point at a buyer's plant; no coordinate is taken for it"
          : at.placedBy === "zip-table" || at.placedBy === "licence-roll" ? `${at.town}, ${at.state} has ${at.zips.length} ZIPs, so no one centre stands for it`
          : at.placedBy === "directory" ? "a known elevator row names the place but another business's coordinate is not borrowed"
          : "nothing on file places it";
      }
      else if (!coord) coordWhy = "the roster has no coordinate for this town";
      else if ((owners.get(`${coord.lat},${coord.lon}`) ?? []).length > 1) {
        coordWhy = `the roster gives ${id.city}, ${id.state} the same coordinate as ${owners.get(`${coord.lat},${coord.lon}`).filter((x) => x !== k).join(", ")}, a geocoder collision, not a fact`;
        coord = null;
      }
      const res = residuals(loc.rows);
      const lo = Math.min(...res), hi = Math.max(...res);
      const roundingOk = res.every((x) => Math.abs(x) < 1);
      const zip = id.hits.map((h) => h.zip).find(Boolean) ?? (at?.zips?.length === 1 ? at.zips[0] : null);
      const phone = id.hits.map((h) => h.phone).find(Boolean) ?? null;
      const commodities = [...new Set(loc.rows.map((r) => r.commodity))];
      const m = {
        id: `${site}-${norm(loc.name)}`,
        operator: cfg.operator,
        location: loc.name,
        state: id.state,
        platform: "cih",
        url,
        locationId,
        siteId: cfg.siteId,
        bands: { corn: [2, 12], soybean: [6, 32], wheat: [3, 20] },
        cadence: "grain-day",
        provenance: "scraped",
        enabled: roundingOk,
        ...(roundingOk ? { cashRounding: "round-cent-both" } : {}),
        note: null,
        publicNote: "Their publicly posted cash board, read from the CIH widget their own website embeds. Cash and basis are their own commercial numbers. "
          + "The futures price is printed on their board too and is carried only so a consumer can re-check cash minus basis.",
        address: null,
        zip,
        lat: coord ? coord.lat : null,
        lon: coord ? coord.lon : null,
        ...(coord ? { latPrecision: coord.precision ?? "town" } : {}),
        phone,
        email: null,
        website: new URL(cfg.page).origin + "/",
        inMerge: true,
        ...(at ? { town: at.town, placedBy: at.placedBy } : {}),
        ...(at?.buyer ? { deliveryPoint: at.buyer } : {}),
        ...(at?.needsTown ? { needsTown: true, stateDerivedBy: `the operator's own state: ${at.why}; its own rows are in ${at.states.join(", ")}` } : {}),
      };
      m.note = `GENERATED by scripts/cih-manifests.mjs from ${fixture(site)}, the CIH widget response their page at ${cfg.page} asked for, `
        + `captured ${cfg.captured ?? CAPTURED} by capture.yml. PROOF THE LOCATION IS ON THE BOARD: a card "${loc.name}" with data-location-i-d ${locationId} and ${loc.rows.length} readable row(s) (${commodities.join(", ")}). `
        + (at ? `PUBLISHED, NOT DROPPED (2026-12-09, never drop an elevator): the roster and directory identity did not hold (${firstWhy}). `
            + (at.placedBy === "buyer-directory" ? `A DELIVERY POINT at ${at.buyer}'s plant, not a ${cfg.operator} yard: ${at.why}. Placed at ${at.town}, ${at.state}. ` : placedText(at, cfg.operator, at.states))
          : `IDENTITY: ${id.how === "branch"
            ? `the card's label is the branch of a ${id.hits[0].src === "roster" ? "Barchart roster row" : "data/known-elevators.json row"} for ${cfg.operator}`
            : `the board carries one card and ${cfg.operator} has exactly one town in the directory`}: ${id.city}, ${id.state}${zip ? ` ${zip}` : ""}. `)
        + (coord && at ? `Coordinate: ${at.placedBy === "zip-table" || !at.rows?.some((h) => h.v.lat === coord.lat) ? "the ZIP centroid of the town" : "the licence row's own"} (${coord.precision} precision, not the plant). `
          : at?.placedBy === "buyer-directory" && DELIVERY[tag]?.zip ? `NO COORDINATE HERE: ${coordWhy}. lat and lon are null on purpose; scripts/build_geocodes.py places it at the centre of ZIP ${zip} (${at.town}), town precision, where the town is and not the plant. `
          : coord ? `Coordinate is the roster's own for ${id.city}, ${id.state} (${coord.precision ?? "town"} precision, not the plant). `
                 : `NO COORDINATE: ${coordWhy}. lat and lon are null on purpose, so it is read and published and kept off the distance map. `)
        + `ROUNDING, measured on the capture: futures - (cash - basis) runs ${lo} to ${hi} cents across ${res.length} row(s)`
        + (roundingOk ? `, all inside round-cent-both's open (-1, +1) bound, because the bid is posted to the cent against a four-decimal quote.`
                      : `, OUTSIDE round-cent-both. Held disabled.`);
      if (!roundingOk) m._pending = `HELD DISABLED: residuals ${lo} to ${hi} cents on the ${cfg.captured ?? CAPTURED} capture do not fit round-cent-both.`;
      manifests.push({ site, manifest: keepOwnSite(m, ROOT), coordWhy });
    }
  }
  return { manifests, skipped };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { manifests, skipped } = build();
  console.log(`manifests: ${manifests.length}`);
  for (const x of manifests) console.log(`  + ${x.manifest.id.padEnd(46)} ${x.manifest.location} -> ${x.manifest.state} ${x.manifest.enabled ? "" : "(HELD)"}${x.coordWhy ? "  [no coordinate]" : ""}`);
  console.log(`not written: ${skipped.length}`);
  for (const s of skipped) console.log(`  - ${s.tag} -- ${s.why}`);
  if (process.argv.includes("--write"))
    for (const x of manifests) {
      const p = `${ROOT}sources/${x.manifest.id}.json`;
      if (existsSync(p)) { console.log(`  = ${x.manifest.id}: a manifest already exists, left alone`); continue; }
      writeFileSync(p, JSON.stringify(x.manifest, null, 2) + "\n");
    }
}

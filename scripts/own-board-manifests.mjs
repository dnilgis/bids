/* MANIFESTS FOR THE CO-OPS THAT RENDER THEIR OWN BOARD, FROM CAPTURES ONLY.
 *
 *     node scripts/own-board-manifests.mjs            report only
 *     node scripts/own-board-manifests.mjs --write    write sources/<site>-<location>.json
 *
 * NEW Cooperative (lib/adapters/newcoop.mjs) and Nexus Cooperative
 * (lib/adapters/nexus.mjs) each publish every location on one page of their
 * own. Same contract as scripts/stonehedge-manifests.mjs and cih-manifests.mjs:
 * a manifest only for a location on a CAPTURED board with readable rows, whose
 * town and state the repository's own evidence settles.
 *
 * EVIDENCE: data/known-elevators.json, the frozen Barchart roster, and the state
 * licence rows in data/registries.json (Iowa's warehouse list names every NEW
 * Cooperative yard: 69 rows for 69 board locations). A label is placed when
 *   1. it IS a branch, or the town, of one of this operator's rows, in exactly
 *      one state; a trailing yard number ("Creston 1") is set aside for the
 *      match and kept in the label; or
 *   2. it writes its own "Town, ST" and is not a buyer's plant.
 * A label naming a BUYER (AGP, Cargill, POET, Valero, ADM, Golden Grain) is a
 * delivery point, not this co-op's yard. It is written only when the label
 * itself prints "Buyer Town, ST", and then with NO coordinate: the directory
 * files some of these at the co-op's own office (Nexus's "AGP Manning, IA" is
 * filed at Charles City), which would put a Manning bid 100 miles away.
 *
 * Coordinates are the roster's own town-precision ones for this operator, never
 * looked up. Rounding is measured per location on the capture. */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { keepOwnSite } from "../lib/own-site-keep.mjs";
import { loadPhoneContext, phoneRecordOf } from "../lib/phone-record.mjs";
import { extract as newcoop, BOARD_URL as NEWCOOP_URL } from "../lib/adapters/newcoop.mjs";
import { extract as nexus, BOARD_URL as NEXUS_URL } from "../lib/adapters/nexus.mjs";
import { bidsUrl as landusUrl, VERIFIED_BY as LANDUS_VERIFIED } from "../lib/adapters/landus.mjs";
const LANDUS_PAGE = "https://www.landus.ag/businesses/grain/grain-bids";
import { extract as cpicoop, BOARD_URL as CPI_URL } from "../lib/adapters/cpicoop.mjs";
import { placeLabel, evidenceStates, homeState, placedText, townZips, zipCoord } from "./place-label.mjs";
import { parseTable as fivestarTable, BOARD_URL as FIVESTAR_URL, VERIFIED_BY as FIVESTAR_VERIFIED } from "../lib/adapters/fivestar.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const rd = (p) => readFileSync(ROOT + p, "utf8");
const CAPTURED = "2026-10-02";

export const SITES = {
  newcoop: { platform: "newcoop", url: NEWCOOP_URL, extract: newcoop, fixture: `fixtures/newcoop-cashbids-${CAPTURED}.html`,
             names: ["NEW Cooperative, Inc.", "New Cooperative, Inc."], operator: "NEW Cooperative, Inc.", website: "https://www.newcoop.com/", homeStates: ["IA"],   /* no browserPage: its browser read ended 2026-12-22 (a 403 is a no) */
             /* The 2026-10-02 fixture was captured at www.newcoop.com/cash-bids. Since 2026-11-18 the board is read
                at newcoop.com/cash-bids (no www, see lib/adapters/newcoop.mjs), so a note names the address the
                capture really came from, not the one read now. */
             capturedAt: "https://www.newcoop.com/cash-bids",
             /* THREE LOCATIONS THE REPOSITORY'S OWN LISTS DO NOT SETTLE (2026-11-12). The board has printed
                "Cainsville", "Morton Mills" and "Mt. Ayr" since the 2026-10-02 capture and they sat in "not
                written". Source: NEW Cooperative's own locations page (newcoop.com/locations), read by the
                owner on 2026-11-12; the addresses are in LOCATED below.
                `placed` names the town and state for a heading no directory row or licence row places:
                Morton Mills (Barchart's row files it at "Villisca, IL" with ZIP 50864, and 50864 is Villisca,
                IA, so that row places nothing) and Mt. Ayr (the licence roll spells the town "Mount Ayr" and
                names no NEW Cooperative yard there). Cainsville needs no entry: the Missouri licence roll
                has NEW Cooperative at 1301 E. Main Street, Cainsville, Harrison County, MO 64632.
                `zipPins` is the ZIP-table centroid of the town, from the `zipcodes` table scripts/build_geocodes.py
                reads (64632 Cainsville MO, 50854 Mount Ayr IA), town precision. Morton Mills has none on
                purpose: its ZIP is Villisca's, so its centroid is newcoop-villisca's pin and two yards would
                share one point (the same geocoder-collision rule as below). */
             placed: { "Morton Mills": { city: "Villisca", state: "IA", noCoordWhy: "its ZIP, 50864, is Villisca's, so a pin taken from its ZIP would be the pin of newcoop-villisca, a different yard; two yards on one point is a geocoder collision" },
                       "Mt. Ayr": { city: "Mount Ayr", state: "IA" } },
             zipPins: { "newcoop-cainsville": { lat: 40.4578, lon: -93.759, city: "Cainsville", state: "MO", zip: "64632" },
                        "newcoop-mtayr": { lat: 40.7142, lon: -94.2321, city: "Mount Ayr", state: "IA", zip: "50854" } } },
  nexus:   { platform: "nexus", url: NEXUS_URL, extract: nexus, fixture: `fixtures/nexus-cashbids-${CAPTURED}.html`,
             names: ["Nexus Cooperative"], operator: "Nexus Cooperative", website: "https://www.nexus.coop/", homeStates: ["IA", "MN"] },
  /* Cooperative Producers, Inc. bids milo per bushel as well, so its manifests carry a milo band. */
  cpicoop: { platform: "cpicoop", url: CPI_URL, extract: cpicoop, fixture: `fixtures/cpicoop-bids-${CAPTURED}.html`,
             names: ["Cooperative Producers, Inc.", "Cooperative Producers Inc", "Cooperative Producers, Inc"], operator: "Cooperative Producers, Inc.",
             website: "https://www.cpicoop.com/", homeStates: ["NE", "KS"], extraBands: { milo: [1.5, 12] },
             /* A LICENCE ROW SPELLED WRONG, READ AS IT WAS MEANT (2026-10-27). The
                federal warehouse list files CPI's Adams County yard as "Junita, NE"
                (data/registries.json, registry-wcmd, 2,368,000 bu). Juniata is the
                Adams County village; no Nebraska place is spelled Junita. The board
                prints "Juniata". Only a registry row, only for this operator, only
                this one spelling: a respelling is a decision with its evidence, not
                a fuzzy match. */
             respell: { Junita: { city: "Juniata", state: "NE", county: "Adams" } } },
  /* Five Star prints cash and basis and NO futures: its rows publish on the
     board-agreement + quote-fit checks (lib/adapters/fivestar.mjs), so the
     generator measures agreement instead of cash - basis = futures. */
  fivestar: { platform: "fivestar", url: FIVESTAR_URL, verified: FIVESTAR_VERIFIED,
              extract: (html, url) => fivestarTable(html).filter((r) => r.locationId && r.cash != null && r.basis != null)
                .map((r) => ({ ...r, impliedFuturesCents: Math.round((r.cash - r.basis) * 1000000) / 10000 })),
              fixture: "fixtures/fivestar-bids-2026-10-01.html",
              names: ["Five Star Cooperative", "Five Star Coop", "Five Star Co-op"], operator: "Five Star Cooperative",
              website: "https://www.fivestarcoop.com/", homeStates: ["IA", "MN"] },
};

const norm = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "");

/* THE ZIP TABLE, AS geocodes/places.json ALREADY HOLDS IT -- added 2026-10-02.
 * scripts/build_geocodes.py resolves every source's town through the bundled
 * `zipcodes` table and files the centroid under the source's id, saying which
 * town it resolved. Used here only when the roster has no coordinate, only
 * when the entry came from the ZIP table itself (via "zip-centroid", never a
 * copy of this manifest's own earlier value), and only when the town it
 * resolved is the town this manifest names. Town precision, and the note says
 * so. Until 2026-10-02 these manifests wrote "NO COORDINATE", which
 * scripts/geocode-fill.mjs rightly reads as "do not centroid this", so 72
 * Landus and CPI yards sat off the distance map with a confirmed town. */
const PLACES = existsSync(ROOT + "geocodes/places.json") ? JSON.parse(rd("geocodes/places.json")).places ?? {} : {};
const coordText = (c, p) => c.pinned
  ? `Coordinate is the ZIP-table centroid of ${p.city}, ${p.state} ${c.pinned} (the \`zipcodes\` table scripts/build_geocodes.py reads; town precision, which can be miles from the yard). The roster has none for it. `
  : c.via === "zip"
  ? `Coordinate is the ZIP-table centroid of ${p.city}, ${p.state} (geocodes/places.json, from scripts/build_geocodes.py; town precision, which can be miles from the yard). The roster has none for it. `
  : `Coordinate is the roster's own for ${p.city}, ${p.state} (${c.precision ?? "town"} precision). `;
export function zipCentroid(id, city) {
  const e = PLACES[id];
  if (!e || e.via !== "zip-centroid" || e.precision !== "town") return null;
  if (norm(e.resolvedFrom) !== norm(city)) return null;
  if (!(e.lat > 24 && e.lat < 50 && e.lon > -125 && e.lon < -66)) return null;
  return { lat: e.lat, lon: e.lon, precision: "town", via: "zip" };
}
const tidy = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
const title = (s) => tidy(s).toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());
/* 2026-10-02, Five Star: GGE (Golden Grain Energy), Green Plains, Shell Rock Soy
   Processing, Reicks View Milling and Christensen Farms feed mill are delivery
   points at other businesses' plants. The roster files them as Five Star
   "branches"; they are not Five Star yards. */
export const BUYER = /\b(agp|cargill|poet|valero|adm|golden grain|gge|green plains|soy processing|reicks|christensen farms|bunge|cgb)\b/i;
const STATES = new Set("AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY".split(" "));

/* A ROW THAT CONTRADICTS ITSELF PLACES NOTHING. The 2026-10-18 directory sync
   brought in NEW Cooperative "Morton Mills" at Villisca, IL, ZIP 50864, and
   50864 is Villisca, IA in the USPS table (geocodes/zip-towns.json). Counted,
   that one row made "Villisca" match this operator in two states and dropped
   newcoop-villisca, a yard the roster, the directory and the licence roll all
   put in Iowa. A row whose own ZIP sits in another state is not evidence of
   either state, so it is left out; a row with no ZIP, or a ZIP the table does
   not hold, is kept as it was. */
let ZIP_STATE = null;
export function zipContradicts(r) {
  ZIP_STATE ??= JSON.parse(rd("geocodes/zip-towns.json")).zips;
  const z = String(r.zip ?? "").slice(0, 5);
  const hit = ZIP_STATE[z];
  return Boolean(hit && r.state && hit[1] !== r.state);
}

export function evidence(names) {
  const rows = rawEvidence(names);
  return rows.filter((r) => !zipContradicts(r));
}

function rawEvidence(names) {
  const want = new Set(names.map(norm));
  const known = JSON.parse(rd("data/known-elevators.json")).elevators
    .filter((e) => want.has(norm(e.facility || e.company)) && e.state)
    .map((e) => ({ src: "known", branch: tidy(e.branch), city: tidy(e.city), state: e.state, zip: e.zip || null, phone: null }));
  const roster = JSON.parse(rd("data/roster/barchart-roster-2026-09-24.json")).facilities
    .filter((f) => want.has(norm(f.operator)))
    .map((f) => ({ src: "roster", branch: tidy(f.branch), city: tidy(f.city), state: f.state, zip: f.zip || null,
                   phone: null, lat: f.lat ?? null, lon: f.lon ?? null, precision: f.coord_precision ?? null }));
  const reg = JSON.parse(rd("data/registries.json")).businesses
    .filter((b) => want.has(norm(b.name)) && b.state && b.city)
    .map((b) => ({ src: `registry (${b.source})`, branch: null, city: title(b.city), state: b.state, county: b.county || null, zip: b.zip || null, phone: b.phone || null }));
  return [...roster, ...known, ...reg];
}

/** A registry row whose town is a known misspelling, read as the town it names.
    Matches the filed spelling, state and county exactly; anything else is left as filed. */
export function respelled(rows, map) {
  if (!map) return rows;
  return rows.map((r) => {
    const fix = Object.entries(map).find(([bad]) => norm(bad) === norm(r.city))?.[1];
    if (!fix || !String(r.src).startsWith("registry") || r.state !== fix.state || r.county !== fix.county) return r;
    return { ...r, city: fix.city, src: `${r.src}, filed as "${r.city}"` };
  });
}

/** Place one board label. */
export function place(label, rows) {
  const m = /^(.*?),\s*([A-Z]{2})$/.exec(tidy(label));
  const town = m && STATES.has(m[2]) ? tidy(m[1]) : tidy(label);
  const st = m && STATES.has(m[2]) ? m[2] : null;
  if (BUYER.test(label)) {
    if (!st) return { skip: `"${label}" names a buyer's plant and prints no "Town, ST", so there is no town to write` };
    const t = tidy(town.replace(BUYER, ""));
    if (!t) return { skip: `"${label}" names a buyer's plant and no town` };
    return { how: "destination", city: title(t), state: st, hits: [], destination: true };
  }
  const core = town.replace(/\s+\d+$/, "");
  const match = (r) => (r.branch && (norm(r.branch) === norm(label) || norm(r.branch) === norm(town) || norm(r.branch) === norm(core)))
                       || norm(r.city) === norm(core);
  let hits = rows.filter((r) => match(r) && (!st || r.state === st));
  const states = [...new Set(hits.map((r) => r.state))];
  if (hits.length && states.length === 1) {
    const cities = [...new Set(hits.map((r) => norm(r.city)))];
    if (cities.length === 1) return { how: "directory", city: hits[0].city, state: states[0], hits };
    const exact = hits.filter((r) => norm(r.city) === norm(core));
    if (exact.length) return { how: "directory", city: exact[0].city, state: states[0], hits: exact };
    return { skip: `"${label}" matches rows in more than one town: ${cities.join(", ")}` };
  }
  if (states.length > 1) return { skip: `"${label}" matches this operator in ${states.join(" and ")}` };
  if (st) return { how: "label", city: title(core), state: st, hits: [] };
  return { skip: `"${label}" is not a town or branch of this operator in the directory or the licence lists, and prints no state` };
}

/* LANDUS publishes its own list of locations, each with its town and state
   (/api/locations, fixtures/landus-locations-2026-10-02.json), and one bids
   request per location. Its manifests come from that list, not from rows: a
   location is written when its name and state place it by the same rules as
   the others. Only location 109 (Adair) has a captured bids response to build
   through the guards; the rest are verified by the first live poll. */
export const LANDUS = { fixture: `fixtures/landus-locations-${CAPTURED}.json`, names: ["Landus Cooperative", "Landus"],
  operator: "Landus Cooperative", website: "https://www.landus.ag/", homeStates: ["IA", "MN"] };

export function buildLandus() {
  const manifests = [], skipped = [];
  if (!existsSync(ROOT + LANDUS.fixture)) return { manifests, skipped: [{ tag: "landus", why: `no capture at ${LANDUS.fixture}` }] };
  const list = JSON.parse(rd(LANDUS.fixture));
  const ev = evidence(LANDUS.names);
  const coordOf = new Map();
  for (const r of ev.filter((x) => x.src === "roster" && x.lat != null && x.lon != null)) {
    const k = `${norm(r.city)}|${r.state}`; if (!coordOf.has(k)) coordOf.set(k, { lat: r.lat, lon: r.lon, precision: r.precision });
  }
  const owners = new Map();
  for (const [k, c] of coordOf) { const key = `${c.lat},${c.lon}`; owners.set(key, [...(owners.get(key) ?? []), k]); }
  for (const l of list) {
    const label = `${tidy(l.locationName)}, ${l.state}`;
    const tag = `landus: ${label}`;
    const p = place(label, ev);
    if (p.skip) { skipped.push({ tag, why: p.skip }); continue; }
    const k = `${norm(p.city)}|${p.state}`;
    let coord = p.destination ? null : coordOf.get(k) ?? null, coordWhy = null;
    if (!coord) coordWhy = `the roster has no coordinate for ${p.city}, ${p.state} under this operator`;
    else if ((owners.get(`${coord.lat},${coord.lon}`) ?? []).length > 1) { coordWhy = "a coordinate the roster gives two towns"; coord = null; }
    if (!coord && !coordWhy?.startsWith("a coordinate the roster gives two towns")) {
      const z = zipCentroid(`landus-${norm(l.locationName)}`, p.city);
      if (z) { coord = z; coordWhy = null; }
    }
    /* THE ZIP A ZIP-TABLE COORDINATE IS THE CENTRE OF (2026-12-09, after #52).
       The coordinate above is filed in geocodes/places.json as the centroid of
       a ZIP. When the USPS table gives the town exactly one ZIP and that ZIP's
       centre is the very point used, the ZIP is the same evidence and is
       published with it. Until #52 the town was placed through the outside-home
       branch below, which sets it; the places.json route skipped that and
       Mcleansboro, IL lost its 62859 (no licence row carries a ZIP for it). */
    let pinnedZip = null;
    if (coord && coord.via === "zip" && !coord.pinned) {
      const zs = townZips(p.city, p.state), zc = zipCoord(zs);
      if (zc && Math.abs(zc.lat - coord.lat) < 1e-3 && Math.abs(zc.lon - coord.lon) < 1e-3) pinnedZip = zs[0];
    }
    /* OUTSIDE HOME WITH NO COORDINATE (2026-12-09, never drop an elevator).
       Until then it was refused, because a pin there could not be checked.
       Landus's own list names the town and state, so it is published at the
       ZIP-table centre of that town when the town has exactly one ZIP, and
       declared in test/state-outliers.test.mjs like Rushville, IN. */
    if (!coord && !LANDUS.homeStates.includes(p.state)) {
      const zs = townZips(p.city, p.state), z = zipCoord(zs);
      if (z) { coord = { ...z, via: "zip", pinned: zs[0] }; pinnedZip = zs[0]; coordWhy = null; }
      else coordWhy = `${p.city}, ${p.state} is outside ${LANDUS.homeStates.join("/")} and has no one ZIP centre, so no pin is drawn`;
    }
    const zip = p.hits.map((h) => h.zip).find(Boolean) ?? pinnedZip;
    const phone = p.hits.map((h) => h.phone).find(Boolean) ?? null;
    const m = {
      id: `landus-${norm(l.locationName)}`,
      operator: LANDUS.operator, location: tidy(l.locationName), state: p.state,
      platform: "landus", url: landusUrl(l.locationNumber), locationId: String(l.locationNumber),
      identityAlternative: LANDUS_VERIFIED,
      bands: { corn: [2, 12], soybean: [6, 32], wheat: [3, 20] },
      cadence: "grain-day", provenance: "scraped",
      /* A PLAIN REQUEST, FIVE A PASS. The first live poll (run 36964162657)
         asked all 50 with a plain request and www.landus.ag answered all 100
         attempts HTTP 429. From 2026-10-02 to 2026-12-21 the reader loaded
         their page in a browser and fetched from inside it to get past that.
         A 429 is the site saying no, so since 2026-12-21 it is a plain request
         again and a 429 ends that run (lib/breaker.mjs refusal hold).
         PLATFORM_PACE limits a pass to five Landus locations. */
      enabled: true,
      note: null,
      publicNote: "Their publicly posted cash board, read from the feed their own website reads. Cash and basis are their own commercial numbers. "
        + "Their board names the futures contract and prints no price, so no futures price is republished; the CBOT quote is used only to check that the two columns were read correctly.",
      address: null, zip, lat: coord ? coord.lat : null, lon: coord ? coord.lon : null,
      ...(coord ? { latPrecision: coord.precision ?? "town" } : {}),
      phone, email: null, website: LANDUS.website, inMerge: true,
    };
    m.note = `GENERATED by scripts/own-board-manifests.mjs from ${LANDUS.fixture}, Landus's own location list (www.landus.ag/api/locations, captured ${CAPTURED}): `
      + `"${l.locationName}", ${l.state}, location number ${l.locationNumber}. Bids: ${m.url}. `
      + `PLACE: ${p.how === "directory" ? `matches ${p.hits.length} row(s) for Landus (${[...new Set(p.hits.map((h) => h.src))].join(", ")}) at ${p.city}, ${p.state}` : `Landus's own list names the town and state; no directory row for it, so no ZIP is taken`}. `
      + (coord ? coordText(coord, p) : `NO COORDINATE: ${coordWhy}. Read and published, kept off the distance map. `)
      + `IDENTITY: the board names its basis month and prints no futures price, so it publishes on identityAlternative "${LANDUS_VERIFIED}": `
      + `each row's cash - basis must land within 5c of the CBOT quote for the contract it names, from the shared quote pages. `
      + `TRANSPORT: a plain request for this location's /api/cash-bids, the request their own page at ${LANDUS_PAGE} makes. `
      + `Their server answered plain requests HTTP 429 (all 100 attempts of the first poll, 2026-10-02); a 429 is taken as a no for that run, `
      + `and nothing is done to get past it. Five Landus locations are asked a pass, least recently asked first.`;
    manifests.push({ site: "landus", manifest: m, coordWhy });
  }
  return { manifests, skipped };
}

export function build() {
  const r = buildRaw();
  const phoneCtx = loadPhoneContext(ROOT);
  return { ...r, manifests: r.manifests.map((x) => ({ ...x, manifest: keepOwnSite(heldUnrecorded(withLocated(withDecisions(x.manifest)), phoneCtx), ROOT) })) };
}

/* WHERE A YARD IS, WHEN THE EVIDENCE ABOVE DOES NOT SAY. Added 2026-10-08.
 * place() takes a ZIP only from a directory row for this operator in the named
 * town, so a hamlet with no post office of its own (Yetter, Knoke, Ulmer), a
 * numbered yard ("Creston 1") and a buyer's plant came out with no ZIP, and
 * nothing could put them on a town page. Each entry here is a street address
 * and ZIP looked up for that one location and says where it was read. Only the
 * address and ZIP are set: a coordinate still comes only from the rules above,
 * and a buyer's plant still gets none. */
const LOCATED_ON = "2026-10-08";
export const LOCATED = {
  "landus-sulphursprings": { address: "6173 158th Ave, Storm Lake, IA 50588", zip: "50588",
    why: "Landus's own location listing gives Sulphur Springs at 6173 158th Ave, Storm Lake, IA 50588, (712) 732-2768. The USDA warehouse licence list in data/registries.json (registry-wcmd) has Landus licensed at Sulphur Springs, Buena Vista County." },
  "landus-ulmer": { address: "3231 358th St, Lake View, IA 51450", zip: "51450",
    why: "Landus's own Ulmer location page (landuscooperative.com/about-us/locations/ulmer) gives 3231 358th St, Lake View, IA 51450, (712) 657-8770; the World Grain directory gives the same street and phone, and the Iowa DNR facility list puts the Ulmer site at 3231 358th Street, Sac County." },
  "landus-yetter": { address: "3265 Durant Ave, Yetter, IA 51433", zip: "51433",
    why: "Landus's own Yetter location page (landuscooperative.com/about-us/locations/yetter) gives 3265 Durant Ave, Yetter, IA 51433, (712) 464-3688. The USPS city table this repository uses (the zipcodes package behind geocodes/zip-towns.json) lists Yetter as a place name of ZIP 51433 (Auburn)." },
  "newcoop-cainsville": { address: "1301 E Main St, Cainsville, MO 64632", zip: "64632", on: "2026-11-12",
    why: "NEW Cooperative's own locations page (newcoop.com/locations), read by the owner on 2026-11-12, gives Cainsville at 1301 E Main St, Cainsville, Harrison County, MO 64632 (county FIPS 29081). The Missouri licence roll in data/registries.json (registry-mo) has NEW Cooperative at 1301 E. Main Street, Cainsville, Harrison, MO 64632, (phone withheld)." },
  "newcoop-mortonmills": { address: "3107 155th St, Villisca, IA 50864", zip: "50864", on: "2026-11-12",
    why: "NEW Cooperative's own locations page (newcoop.com/locations), read by the owner on 2026-11-12, gives Morton Mills at 3107 155th St, Villisca, Montgomery County, IA 50864 (county FIPS 19137). Barchart's row for the Morton Mills branch in data/known-elevators.json files it at Villisca with ZIP 50864 (it writes the state as IL, which 50864 contradicts)." },
  "newcoop-mtayr": { address: "403 E South St, Mount Ayr, IA 50854", zip: "50854", on: "2026-11-12",
    why: "NEW Cooperative's own locations page (newcoop.com/locations), read by the owner on 2026-11-12, gives Mt. Ayr at 403 E South St, Mount Ayr, Ringgold County, IA 50854 (county FIPS 19159)." },
  "newcoop-creston1": { address: "1000 East Mills Street, Creston, IA 50801", zip: "50801",
    why: "NEW Cooperative's own locations list gives Creston 1 at 1000 East Mills Street, Creston, IA 50801, (641) 782-7202, with grain services." },
  "newcoop-creston2": { address: "1405 East Howard, Creston, IA 50801", zip: "50801",
    why: "NEW Cooperative's own locations list gives Creston 2 at 1405 East Howard, Creston, IA 50801, (641) 782-9495, with grain services (its Creston 2 feed-mill page prints 1408 East Howard, same phone and ZIP)." },
  "newcoop-knoke": { address: "1767 Knoke Drive, Pomeroy, IA 50575", zip: "50575",
    why: "NEW Cooperative's own locations list gives Knoke at 1767 Knoke Drive, Pomeroy, IA 50575, (712) 468-3153; the USPS city table lists Knoke as a place name of ZIP 50575." },
  "newcoop-langdon": { address: "2980 253rd Ave, Spencer, IA 51301", zip: "51301",
    why: "NEW Cooperative's own Langdon page (newcoop.com/locations/langdon) gives 2980 253rd Ave., Langdon, IA 51301, 712-262-3102; its locations list gives the same street and ZIP under Spencer, the post office for 51301." },
  "newcoop-rands": { address: "2784 320th Street, Rockwell City, IA 50579", zip: "50579",
    why: "data/known-elevators.json has the Barchart row for NEW Cooperative's \"Rands\" branch at Rockwell City, IA 50579, (phone withheld), and the Farmbucks directory lists Rands at 2784 320th Street, Rockwell City, IA 50579 with the same phone." },
  "nexus-oaklandmn": { phone: "507-437-3219", address: "89096 Oakland Avenue, Oakland, MN 56007", zip: "56007",
    why: "the ZIP that was on file, 56076, came from the Barchart row and is not a ZIP in the USPS table (geocodes/zip-towns.json, data/zips). Nexus Cooperative's own locations page (nexus.coop/locations) gives 89096 Oakland Avenue, Oakland, MN 56007, 507-437-3219 -- this board's phone -- and the USPS city table lists Oakland as a place name of ZIP 56007 (Albert Lea)." },
  "nexus-agpeaglegroveia": { address: "601-699 Eagle Ave, Eagle Grove, IA 50533", zip: "50533",
    why: "AGP's Eagle Grove plant. Four Barchart rows in data/known-elevators.json file this plant at Eagle Grove, IA 50533 (AGP's own, Gold-Eagle's, Innovative Ag's and Pro Cooperative's, the last with the street 601-699 Eagle Ave). Nexus's own row files it under its Charles City office, which is why no ZIP was taken before." },
  "nexus-agpmanningia": { address: "1000 300th St, Manning, IA 51455", zip: "51455",
    why: "AGP's Manning plant. Three Barchart rows in data/known-elevators.json (21st Century Coop, Aspinwall Coop, FAC Coop) give 1000 300th St, Manning, IA 51455. Nexus's own row files it under its Charles City office." },
  "nexus-agpmasoncityia": { address: "1605 19th Street SW, Mason City, IA 50401", zip: "50401",
    why: "AGP's Mason City plant. Barchart rows in data/known-elevators.json from AGP, Farmers Win, Five Star, Gold-Eagle and Innovative Ag all file it at Mason City, IA 50401; Gold-Eagle's gives the street, 1605 19th Street SW. Nexus's own row files it under its Charles City office." },
  "nexus-cargilliowafallsia": { address: null, zip: "50126",
    why: "Cargill's Iowa Falls plant. Barchart rows in data/known-elevators.json from Cargill itself (\"Iowa Falls, GOS\"), Buckingham Coop, Key Cooperative and Mid-Iowa Cooperative all file it at Iowa Falls, IA 50126. No street address was found." },
  "nexus-poetfairbankia": { address: null, zip: "50629",
    why: "POET's Fairbank biorefinery. POET's own Barchart row in data/known-elevators.json (\"POET Biorefining\", Fairbank, IA 50629, (phone withheld)), and those of Farmers Win, Innovative Ag and Mid-Iowa Cooperative, file it at Fairbank, IA 50629. No street address was found." },
  "nexus-valerocharlescityia": { address: null, zip: "50616",
    why: "Valero's Charles City ethanol plant. Farmers Win Coop's Barchart row in data/known-elevators.json files it at Charles City, IA 50616 (Five Star's row prints 50516, a transposition: 50516 is Badger, IA). No street address was found." },
};
/* A PHONE WITH NO RECORDED CLEAN SOURCE IS HELD (2026-12-23, lib/phone-record.mjs): a
   number a directory row gave is not the operator's own page unless something says so.
   An own-site number read since (lib/own-site-keep.mjs) comes back with its record. */
export function heldUnrecorded(m, ctx) {
  return m.phone && !phoneRecordOf(m, ctx) ? { ...m, phone: null } : m;
}
export function withLocated(m) {
  const x = LOCATED[m.id];
  if (!x) return m;
  /* phone: only a number the operator's own page gives (2026-12-21: the roster's is not published). */
  return { ...m, address: x.address ?? m.address, zip: x.zip, ...(x.phone ? { phone: x.phone } : {}),
    note: `${m.note}\n\nLOCATED (${x.on ?? LOCATED_ON}): ${x.why[0].toUpperCase()}${x.why.slice(1)}` };
}
/* BUYER PLANTS A LABEL NAMES BY THE BUYER ALONE, placed at the buyer's own town. */
export const DELIVERY = {
  "nexus: GOLDEN GRAIN, IA": { town: "Mason City", state: "IA", buyer: "Golden Grain Energy",
    why: "Golden Grain Energy's own board (sources/ggecorn-goldengrainenergy.json, ZIP 50401) and its row in data/directory.json put its one plant at Mason City, IA" },
};

/* A label place() refuses, placed by scripts/place-label.mjs in the operator's
   own evidence states. A label that prints "Town, ST" is placed in that state
   only. A buyer's name is set aside for the town and kept as the delivery point;
   the directory tier is not used for it, because a buyer's plant is filed there
   under its own name ("Reicks View Milling"), which is not a town. */
export function placeOwn(site, cfg, label, ev) {
  const d = DELIVERY[`${site}: ${label}`];
  if (d) return { placedBy: "buyer-directory", town: d.town, state: d.state, zips: townZips(d.town, d.state), destination: true, buyer: d.buyer, why: d.why, states: [d.state] };
  const m = /^(.*?),\s*([A-Z]{2})$/.exec(tidy(label));
  const st = m && STATES.has(m[2]) ? m[2] : null;
  const bare = st ? tidy(m[1]) : tidy(label);
  const buyer = BUYER.exec(bare)?.[0] ?? null;
  const states = st ? [st] : evidenceStates(cfg.operator, ev.map((r) => r.state));
  const more = buyer ? [tidy(bare.replace(new RegExp(BUYER.source, "gi"), " "))] : [];
  const at = placeLabel({ label: bare, operator: cfg.operator, states, home: st ?? homeState(ev.map((r) => r.state)), more, marked: buyer ? false : null });
  return { ...at, states, destination: Boolean(buyer), buyer: buyer ? bare : null };
}

function buildRaw() {
  const manifests = [], skipped = [];
  { const l = buildLandus(); manifests.push(...l.manifests); skipped.push(...l.skipped); }
  for (const [site, cfg] of Object.entries(SITES)) {
    if (!existsSync(ROOT + cfg.fixture)) { skipped.push({ tag: site, why: `no capture at ${cfg.fixture}` }); continue; }
    const rows = cfg.extract(rd(cfg.fixture), cfg.url);
    const ev = respelled(evidence(cfg.names), cfg.respell);
    const coordOf = new Map();
    for (const r of ev.filter((x) => x.src === "roster" && x.lat != null && x.lon != null)) {
      const k = `${norm(r.city)}|${r.state}`;
      if (!coordOf.has(k)) coordOf.set(k, { lat: r.lat, lon: r.lon, precision: r.precision });
    }
    const owners = new Map();
    for (const [k, c] of coordOf) { const key = `${c.lat},${c.lon}`; owners.set(key, [...(owners.get(key) ?? []), k]); }
    const byLoc = new Map();
    for (const r of rows) { if (!byLoc.has(r.locationId)) byLoc.set(r.locationId, { name: r.location, rows: [] }); byLoc.get(r.locationId).rows.push(r); }
    const usedIds = new Set();
    for (const [locationId, loc] of byLoc) {
      const tag = `${site}: ${loc.name}`;
      const owned = cfg.placed?.[loc.name];
      let p = owned ? { how: "owner", city: owned.city, state: owned.state, hits: [] } : place(loc.name, ev);
      let at = null, firstWhy = null;
      if (p.skip) {
        /* PUBLISHED, NOT DROPPED (2026-12-09): placed by scripts/place-label.mjs. */
        firstWhy = p.skip;
        at = placeOwn(site, cfg, loc.name, ev);
        p = { how: "placed", city: at.town, state: at.state, hits: [], destination: at.destination };
      }
      const k = `${norm(p.city)}|${p.state}`;
      let coord = p.destination ? null : coordOf.get(k) ?? null, coordWhy = null;
      if (p.destination) coordWhy = "a delivery point named for a buyer's plant; no coordinate is taken for it";
      else if (at) { coord = null; coordWhy = at.placedBy === "board-label" ? "nothing on file places it" : "placed from the label alone; no row for this operator stands at that town, so no pin is taken"; }
      else if (!coord) coordWhy = `the roster has no coordinate for ${p.city}, ${p.state} under this operator`;
      else if ((owners.get(`${coord.lat},${coord.lon}`) ?? []).length > 1) {
        coordWhy = `the roster gives ${p.city}, ${p.state} the same coordinate as ${owners.get(`${coord.lat},${coord.lon}`).filter((x) => x !== k).join(", ")}, a geocoder collision`;
        coord = null;
      }
      /* AN OUT-OF-STATE YARD WITH NO COORDINATE CANNOT BE CHECKED. test/state-outliers
         measures every source's distance from its operator's other locations;
         one with no coordinate outside the operator's home state is exactly the
         unverifiable pin that test exists to refuse. Reported, not written. */
      /* Only where a row names this operator in that town: a label alone confirms nothing. */
      if (!coord && !p.destination && p.how === "directory" && !coordWhy?.includes("geocoder collision")) {
        const z = zipCentroid(`${site}-${norm(loc.name)}`, p.city);
        if (z) { coord = z; coordWhy = null; }
      }
      /* The owner-placed headings never take the roster's pin for the town (Morton Mills would sit on
         Villisca's); a ZIP-table pin is kept for the ones that have one (cfg.zipPins). */
      if (owned) { coord = null; coordWhy = owned.noCoordWhy ?? `the roster has no coordinate for ${p.city}, ${p.state} under this operator`; }
      const pin = cfg.zipPins?.[`${site}-${norm(loc.name)}`];
      if (!coord && pin && !owned?.noCoordWhy && norm(pin.city) === norm(p.city) && pin.state === p.state) {
        coord = { lat: pin.lat, lon: pin.lon, precision: "town", via: "zip", pinned: pin.zip }; coordWhy = null;
      }
      const home = cfg.homeStates;
      /* Outside home with no coordinate: published, kept off the map (2026-12-09). */
      if (!coord && home && !home.includes(p.state))
        coordWhy = `${coordWhy}; ${p.city}, ${p.state} is outside ${cfg.operator}'s home state(s) (${home.join(", ")}), so no pin could be checked anyway`;
      /* A board with no futures column is measured against ITSELF: each row's
         implied futures against the median of its commodity/delivery group across
         the whole board, the check its adapter runs (MAX 3c). */
      const groupMid = cfg.verified ? (() => { const g = new Map();
        for (const r of rows) { const k = `${r.commodity}|${r.delivery}`; (g.get(k) ?? g.set(k, []).get(k)).push(r.impliedFuturesCents); }
        const mid = new Map(); for (const [k, v] of g) { v.sort((a, b) => a - b); mid.set(k, v[Math.floor(v.length / 2)]); } return mid; })() : null;
      const res = cfg.verified
        ? loc.rows.map((r) => Math.round((r.impliedFuturesCents - groupMid.get(`${r.commodity}|${r.delivery}`)) * 10000) / 10000)
        : loc.rows.map((r) => Math.round((r.futuresPrice - (r.cash - r.basis) * 100) * 10000) / 10000);
      const lo = Math.min(...res), hi = Math.max(...res);
      const roundingOk = cfg.verified ? res.every((x) => Math.abs(x) <= 3) : res.every((x) => Math.abs(x) < 1);
      const zip = p.hits.map((h) => h.zip).find(Boolean) ?? (at?.zips?.length === 1 ? at.zips[0] : null);
      const phone = p.hits.map((h) => h.phone).find(Boolean) ?? null;
      let id = `${site}-${norm(loc.name)}`;
      if (usedIds.has(id)) { skipped.push({ tag, why: `id ${id} would collide with another location` }); continue; }
      usedIds.add(id);
      const how = p.how === "directory"
        ? `the label matches ${p.hits.length} row(s) for ${cfg.operator} (${[...new Set(p.hits.map((h) => h.src))].join(", ")}) at ${p.city}, ${p.state}`
        : p.how === "owner" ? `no directory or licence row places the heading "${loc.name}"; NEW Cooperative's own locations page (newcoop.com/locations, read by the owner 2026-11-12) puts it at ${p.city}, ${p.state}`
        : p.how === "label" ? `the board's own label writes "${loc.name}"; no row for this operator names that town, so no ZIP and no coordinate are taken`
        : p.how === "placed" ? `PUBLISHED, NOT DROPPED (2026-12-09, never drop an elevator): ${firstWhy}. `
          + (at.destination ? `A DELIVERY POINT at ${at.buyer}'s plant, not a ${cfg.operator} yard. ` : "")
          + (at.placedBy === "buyer-directory" ? `${at.why}. Placed at ${at.town}, ${at.state}` : placedText(at, cfg.operator, at.states).trim().replace(/\.$/, ""))
        : `DESTINATION: the label names a buyer's plant and its town, "${loc.name}". It is where the grain goes, not a ${cfg.operator} yard`;
      const m = {
        id,
        operator: cfg.operator,
        location: loc.name,
        state: p.state,
        platform: cfg.platform,
        url: cfg.url,
        ...(cfg.browserPage ? { browserPage: cfg.browserPage } : {}),
        locationId,
        bands: { corn: [2, 12], soybean: [6, 32], wheat: [3, 20], ...(cfg.extraBands ?? {}) },
        cadence: "grain-day",
        provenance: "scraped",
        enabled: roundingOk,
        ...(cfg.verified ? { identityAlternative: cfg.verified } : roundingOk ? { cashRounding: "round-cent-both" } : {}),
        note: null,
        publicNote: `Their publicly posted cash board, read from their own website. Cash and basis are their own commercial numbers. `
          + (cfg.verified ? `Their board prints no futures price, so none is republished; CBOT quotes are used only to check that the columns were read correctly.`
            : `The futures price is printed on their board too and is carried only so a consumer can re-check cash minus basis.`),
        address: null,
        zip,
        lat: coord ? coord.lat : null,
        lon: coord ? coord.lon : null,
        ...(coord ? { latPrecision: coord.precision ?? "town" } : {}),
        phone,
        email: null,
        website: cfg.website,
        inMerge: true,
        ...(at ? { town: at.town, placedBy: at.placedBy } : {}),
        ...(at?.destination ? { deliveryPoint: at.buyer } : {}),
        ...(at?.needsTown ? { needsTown: true, stateDerivedBy: `the operator's own state: ${at.why}; its own rows are in ${at.states.join(", ")}` } : {}),
      };
      m.note = `GENERATED by scripts/own-board-manifests.mjs from ${cfg.fixture}, their own page ${cfg.capturedAt ?? cfg.url} captured ${CAPTURED} by capture.yml. `
        + `PROOF THE LOCATION IS ON THE BOARD: "${loc.name}" (locationId ${locationId}) with ${loc.rows.length} readable row(s). `
        + `PLACE: ${how}. `
        + (coord ? coordText(coord, p) : `NO COORDINATE: ${coordWhy}. Read and published, kept off the distance map. `)
        + (cfg.verified
          ? `IDENTITY: the board names no contract and prints no futures price, so it publishes on identityAlternative "${cfg.verified}": `
            + `each commodity/delivery group must imply one futures price across the whole board (within 3c), and each row must sit within 5c of a quoted CBOT contract. `
            + `On the capture this location's rows sit ${lo} to ${hi} cents from their group's board-wide figure across ${res.length} row(s)`
            + (roundingOk ? `.` : `. Held disabled.`)
          : `ROUNDING, measured on the capture: futures - (cash - basis) runs ${lo} to ${hi} cents across ${res.length} row(s)`
            + (roundingOk ? `, inside round-cent-both's open (-1, +1) bound.` : `, outside round-cent-both. Held disabled.`));
      if (!roundingOk) m._pending = `HELD DISABLED: residuals ${lo} to ${hi} cents on the ${CAPTURED} capture.`;
      manifests.push({ site, manifest: m, coordWhy });
    }
  }
  return { manifests, skipped };
}

/* A PERSON'S DECISIONS SURVIVE A REGENERATION. data/same-yard-decisions.json
 * records Barchart roster rows Sig confirmed are the same elevator as one of
 * ours (Same Yard Review, 2026-10-02). They are applied here as sameAsKnown,
 * with a note, so a rebuilt manifest keeps them. */
const DECISIONS = existsSync(ROOT + "data/same-yard-decisions.json") ? JSON.parse(rd("data/same-yard-decisions.json")) : { sources: {} };
export function withDecisions(m) {
  const kids = DECISIONS.sources?.[m.id];
  if (!kids?.length) return m;
  return { ...m, sameAsKnown: [...kids],
    note: `${m.note}\n\nSAME AS KNOWN (${DECISIONS.decided}): Sig confirmed in the Same Yard Review page that the Barchart roster row(s) ${kids.join(", ")} are this elevator (data/same-yard-decisions.json), so build_directory.mjs does not draw them as a second, grey pin.` };
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { manifests, skipped } = build();
  const by = {}; for (const x of manifests) by[x.site] = (by[x.site] ?? 0) + 1;
  console.log(`manifests: ${manifests.length}`, by);
  for (const x of manifests) console.log(`  + ${x.manifest.id.padEnd(36)} ${x.manifest.location.padEnd(28)} ${x.manifest.state} ${x.manifest.lat != null ? "coord" : "     "} ${x.manifest.enabled ? "" : "HELD"}`);
  console.log(`not written: ${skipped.length}`);
  for (const s of skipped) console.log(`  - ${s.tag} -- ${s.why}`);
  if (process.argv.includes("--write"))
    for (const x of manifests) {
      const p = `${ROOT}sources/${x.manifest.id}.json`;
      if (existsSync(p)) { console.log(`  = ${x.manifest.id}: exists, left alone`); continue; }
      writeFileSync(p, JSON.stringify(x.manifest, null, 2) + "\n");
    }
}

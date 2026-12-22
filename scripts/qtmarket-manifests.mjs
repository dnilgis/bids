#!/usr/bin/env node
/* MANIFESTS FOR QT MARKET CENTER BOARDS (lib/adapters/qtmarket.mjs).
 *
 *     node scripts/qtmarket-manifests.mjs           report
 *     node scripts/qtmarket-manifests.mjs --write   write sources/<id>.json (never overwrites)
 *
 * One loc is one yard. Each entry names the Barchart roster row (geocodes/
 * places.json known) that IS that yard, and why: the town, the street and the
 * coordinate are copied from that row; nothing is looked up or derived. */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { keepOwnSite } from "../lib/own-site-keep.mjs";
import { scriptUrl, VERIFIED_BY } from "../lib/adapters/qtmarket.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const places = JSON.parse(readFileSync(ROOT + "geocodes/places.json", "utf8"));
const known = places.known ?? {}, registry = places.registry ?? {};
const title = (s) => String(s ?? "").toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());

export const SITES = [
  { id: "christiancountygrain-pembroke", loc: "441", knownId: "2681", website: "https://www.christiancountygrain.com/",
    page: "https://www.christiancountygrain.com/cash-bids/",
    why: "Christian County Grain Co has one row in the Barchart roster, Pembroke, KY (214 Duffy St, (phone withheld)). The board page prints 270-475-4216, the next number on the same exchange, and asks for calls about \"bids into other locations\": it is one yard's board." },
  { id: "hudsongrain-franklin", loc: "438", knownId: "3143", website: "https://www.hudsongraincompany.com/",
    page: "https://www.hudsongraincompany.com/cash-bids/",
    phone: "(270) 586-4412", why: "The board page prints Hudson Grain Company, 1865 Springfield Road, Franklin, KY 42134, (270) 586-4412: the Barchart roster row's own street and phone." },
  /* 2026-10-02: the next four QT sites (capture.yml run 37084029562). Each loc is
     named by the heading above its table on the operator's own page; the row is
     the Barchart roster (known) or a state licence roll (registry) entry for that
     operator in that town, the most precise one available. Not written: Premier's
     "Buckley Elevator" (no row), Home City's "Falls City / Dawson, NE" (two towns)
     and "AGP - St. Joseph, MO" (a buyer's plant). */
  { id: "premiergrain-melvin", operator: "Premier Grain, LLC", loc: "442", registryId: "OH|premiergrainllc|melvin", website: "https://premiergrainllc.com/",
    page: "https://premiergrainllc.com/cash-bids/", location: "Melvin",
    why: "The page heads this table \"Melvin Elevator\"; Ohio's licence roll lists Premier Grain, LLC at 238 Melvin Road, Melvin (county-precision coordinate). The Barchart roster files this branch under Wilmington, so it is not declared the same row: a declaration must name the elevator's own town (test/declared-same.test.mjs).",
    zip: "45177", zipWhy: "238 Melvin Road is in ZIP 45177: the census geocoder resolved it as \"238 MELVIN RD, WILMINGTON, OH, 45177\" (geocodes/places.json places[\"premiergrain-melvin\"]), and the Barchart roster row for this branch (data/known-elevators.json) gives Wilmington, 45177." },
  { id: "premiergrain-sabina", operator: "Premier Grain, LLC", loc: "443", knownId: "Premier Grain, LLC|SABINA|Sabina|OH", website: "https://premiergrainllc.com/",
    page: "https://premiergrainllc.com/cash-bids/", why: "The page heads this table \"Sabina Elevator\"; the Barchart roster lists Premier Grain, LLC at Sabina, OH." },
  { id: "premiergrain-leesburg", operator: "Premier Grain, LLC", loc: "444", registryId: "OH|premiergrainllc|leesburg", website: "https://premiergrainllc.com/",
    page: "https://premiergrainllc.com/cash-bids/", why: "The page heads this table \"Leesburg Elevator\"; Ohio's licence roll lists Premier Grain, LLC at 116 South Fairfield Street, Leesburg." },
  { id: "premiergrain-jamestown", operator: "Premier Grain, LLC", loc: "445", registryId: "OH|premiergrainllc|jamestown", website: "https://premiergrainllc.com/",
    page: "https://premiergrainllc.com/cash-bids/", why: "The page heads this table \"Jamestown Elevator\"; Ohio's licence roll lists Premier Grain, LLC at 25 South Church Street, Jamestown (the roster lists Jamestown too)." },
  { id: "premiergrain-lyndon", operator: "Premier Grain, LLC", loc: "446", knownId: "2881", website: "https://premiergrainllc.com/",
    page: "https://premiergrainllc.com/cash-bids/", why: "The page heads this table \"Lyndon Elevator\"; the Barchart roster lists Premier Grain, LLC at 3540 OH-28, Lyndon, with the page's own (phone withheld).",
    zip: "45681", zipWhy: "the same Barchart row in data/known-elevators.json (elevatorId 2881) gives 3540 OH-28 the mailing town South Salem, OH 45681." },
  { id: "qualityroasting-valders", operator: "Quality Roasting, Inc.", loc: "454", registryId: "WI|qualityroastinginc|valders", website: "https://qualityroasting.com/",
    page: "https://www.qualityroasting.com/cash-bids/", why: "The page heads this table \"Valders\"; Wisconsin's licence roll lists Quality Roasting, Inc. at 2514 Marken Rd., Valders." },
  { id: "qualityroasting-owen", operator: "Quality Roasting, Inc.", loc: "455", knownId: "Quality Roasting, Inc.|Owen|Owen|WI", website: "https://qualityroasting.com/",
    page: "https://www.qualityroasting.com/cash-bids/", why: "The page heads this table \"Owen\"; the Barchart roster and Wisconsin's licence roll both list Quality Roasting, Inc. at Owen, WI." },
  { id: "qualityroasting-reese", operator: "Quality Roasting, Inc.", loc: "453", knownId: "2719", website: "https://qualityroasting.com/",
    page: "https://www.qualityroasting.com/cash-bids/", why: "The page heads this table \"Reese\"; the Barchart roster lists Quality Roasting, Inc. at 135 S Bradleyville Road, Reese, MI, with the page's own (phone withheld)." },
  { id: "homecitygrain-home", operator: "Home City Grain, Inc.", loc: "449", registryId: "KS|homecitygraininc|home", website: "https://homecitygrain.com/",
    page: "https://www.homecitygrain.com/cash-bids/", why: "The page heads this table \"Home, KS\"; Kansas's licence roll lists Home City Grain, Inc. at Home." },
  { id: "homecitygrain-wakefield", operator: "Home City Grain, Inc.", loc: "450", knownId: "Home City Grain, Inc.|WAKEFIELD, KS|Wakefield|KS", website: "https://homecitygrain.com/",
    page: "https://www.homecitygrain.com/cash-bids/", why: "The page heads this table \"Wakefield, KS\"; the Barchart roster lists Home City Grain, Inc. at Wakefield, KS." },
  { id: "centralmissouriagriservice-marshall", operator: "Central Missouri AgriService, LLC", loc: "cmas001", registryId: "MO|centralmissouriagriservicellc|marshall", website: "https://cm-as.com/",
    page: "https://cm-as.com/cash-bids/", why: "The page's one board is headed \"CMAS LOCATION\" and prints 660-886-6976; Missouri's licence roll lists Central Missouri AgriService at 211 N Lyon, Marshall, with that phone." },
  /* 2026-10-18: two more from the elevsites capture (bids branch elevsites,
     caps/2026-10-18-39090126520). Each page loads one loc and prints one yard's
     address beside it, and that address is the Barchart row's. */
  { id: "centralgrain-saukcentre", run: "39090126520", operator: "Central Grain Sauk Centre", loc: "437", knownId: "2941", website: "https://www.centralgrainsaukcentre.com/",
    page: "https://www.centralgrainsaukcentre.com/grain/cash-bids/",
    phone: "320-352-3474", why: "The board page prints Central Grain Sauk Centre, 15180 Stearns Line Rd, Sauk Centre, MN 56378, phone 320-352-3474: the Barchart roster row's own street and phone.",
    zip: "56378", zipWhy: "the operator's own page prints the mailing and physical address 15180 Stearns Line Rd, Sauk Centre, MN 56378." },
  { id: "pridegrain-longpine", run: "39090126520", operator: "Pride Grain", loc: "439", location: "Long Pine", knownId: "2205", website: "https://www.pridegrain.com/",
    page: "https://www.pridegrain.com/grain/cash-bids/",
    phone: "402-273-4468", why: "The board page prints its one location, 44075 US Hwy 20, Long Pine, NE 69217, 402-273-4468: the Barchart roster row's own street and phone.",
    zip: "69217", zipWhy: "the operator's own page prints 44075 US Hwy 20, Long Pine, NE 69217." },
];

export function build() {
  return SITES.map((x) => {
    const k = x.knownId ? known[x.knownId] : registry[x.registryId];
    if (!k) throw new Error(`${x.id}: ${x.knownId ? `known["${x.knownId}"]` : `registry["${x.registryId}"]`} is not in geocodes/places.json any more`);
    const rowRef = x.knownId ? `geocodes/places.json known["${x.knownId}"]` : `geocodes/places.json registry["${x.registryId}"]`;
    return {
      id: x.id, operator: x.operator ?? k.operator, location: x.location ?? (k.location === k.location?.toUpperCase() ? title(k.location) : k.location), state: k.state,
      platform: "qtmarket", url: scriptUrl(x.loc), locationId: x.loc,
      identityAlternative: VERIFIED_BY,
      bands: { corn: [2, 12], soybean: [6, 32], wheat: [3, 20] },
      cadence: "grain-day", provenance: "scraped", enabled: true,
      note: `GENERATED by scripts/qtmarket-manifests.mjs. Read from ${scriptUrl(x.loc)}, the QT Market Center script their own page ${x.page} loads (capture.yml run ${x.run ?? "37051659428"}). `
        + `PLACE: ${x.why} Town, street, phone and coordinate are copied from that row (${rowRef}, ${k.precision} precision${k.precision === "street" || k.precision === "town" ? "" : "; not street or town, so no coordinate is taken and it stays off the distance map"}). `
        + `IDENTITY: the board names its futures month and prints no price, so it publishes on identityAlternative "${VERIFIED_BY}": each row's cash - basis must land within 5c of the CBOT quote for the contract it names. `
        + (x.loc === "441" || x.loc === "438" ? `On the capture, corn and soybean rows sat -0.25 to +0.5c from quotes printed on DTN boards 35 minutes earlier.` : `Its first live poll is the check.`)
        + (x.zip ? `\n\nLOCATED (2026-10-08): ZIP ${x.zip}: ${x.zipWhy}` : ""),
      publicNote: "Their publicly posted cash board. Cash and basis are their own commercial numbers. Their board prints no futures price, so none is republished; CBOT quotes are used only to check that the columns were read correctly.",
      /* Only a street or town fix goes on the map (test/geocodes.test.mjs). A
         county-precision row gives the town and no pin. */
      /* A ZIP only where the entry above names one and says where it came from
         (added 2026-10-08: a yard with no ZIP could not be put on a town page). */
      address: k.address ?? null, zip: x.zip ?? null,
      ...(k.lat != null && (k.precision === "street" || k.precision === "town")
        ? { lat: k.lat, lon: k.lon, latPrecision: k.precision } : { lat: null, lon: null }),
      /* The roster's phone is not published (2026-12-21, lib/roster-phones.mjs): a
         licence row's own number, or the number the board page itself prints. */
      phone: (x.registryId ? k.phone : x.phone) ?? null, email: null, website: x.website, inMerge: true,
      ...(x.knownId ? { sameAsKnown: [x.knownId] } : {}),
    };
  }).map((m) => keepOwnSite(m, ROOT));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const m of build()) {
    const p = `${ROOT}sources/${m.id}.json`;
    console.log(`  ${existsSync(p) ? "=" : "+"} ${m.id}  ${m.location}, ${m.state}  loc ${m.locationId}`);
    if (process.argv.includes("--write") && !existsSync(p)) writeFileSync(p, JSON.stringify(m, null, 2) + "\n");
  }
}

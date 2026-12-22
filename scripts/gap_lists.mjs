#!/usr/bin/env node
/* THE TWO LISTS OF WHAT WE DO NOT HAVE.
 *
 * Sig: "I want a list of elevators that don't publish bids online and also a
 * list of elevators with no associated website."
 *
 * These are the honest other half of the map. A green pin says we read a board;
 * a grey pin says we know the elevator exists. Neither says WHY a grey one is
 * grey, and there are two completely different reasons:
 *
 *   NO WEBSITE ON FILE    We have a name, a town and usually a phone, and no
 *                         URL at all. Every state registry entry is like this —
 *                         states publish licensees, not websites. Nothing can be
 *                         scraped until somebody finds the site, and for many of
 *                         these there may not be one. This is a phone-call list.
 *
 *   PUBLISHES NO BOARD    We have the website, a browser loaded it, followed the
 *                         operator's own Cash Bids link where there was one, and
 *                         no board came back. Some of these genuinely do not post
 *                         bids online; some put them behind a login, an image or
 *                         a PDF. Either way this is NOT a scraping backlog — it
 *                         is a finding, and it is the one that says how much of
 *                         the country is reachable at all.
 *
 * Writing them out as CSV because they are worklists, not dashboards: they get
 * sorted, filtered, split between people and phoned.
 *
 *   node scripts/gap_lists.mjs
 */
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname;
const read = (p, d) => (existsSync(join(ROOT, p)) ? JSON.parse(readFileSync(join(ROOT, p), "utf8")) : d);

const directory = read("data/directory.json", { elevators: [] }).elevators;
const registries = read("data/registries.json", { businesses: [] }).businesses;
const known = read("data/known-elevators.json", { elevators: [] }).elevators;
const platforms = read("data/platforms.json", { sites: {} }).sites;

const bare = (u) => String(u || "").trim().toLowerCase()
  .replace(/^https?:\/\//, "").split("/")[0].replace(/^www\./, "");

/* Barchart's directory is the only source that carries an operator URL, so a
   host is "known" only if it appears there or in a source file we read. */
const urlFor = new Map();
for (const e of known) {
  const h = bare(e.url);
  if (h) urlFor.set(`${(e.company || "").toLowerCase()}|${(e.city || "").toLowerCase()}`, h);
}

/* WHAT THESE FILES ARE, AND WHAT THEY ARE NOT.
 *
 * Both were first written under names that claimed more than the data supports,
 * and Sig audited them and was right both times.
 *
 * no-website.csv said "no website". 288 of its 1,930 rows are ADM, Bunge,
 * Cargill, CHS, MFA and Landus. They obviously have websites — the STATE
 * REGISTRY does not publish one, which is a fact about our data and not about
 * the company. It is no-website-ON-FILE now.
 *
 * no-board-published.csv said the operator publishes no bids. Twelve rows were
 * checked by hand: ONE was a genuine negative (a barge terminal with no grain
 * marketing at all), one publishes only behind a customer login, and NINE have
 * a correctly named cash-bids page with commodity, basis and cash-price column
 * headers, live delayed-quote timestamps and Barchart disclaimers — everything
 * except the numbers, which arrive by JavaScript. It is board-NOT-READ now,
 * because that is all we know.
 *
 * A file name is a claim. These two are worklists about our own coverage, and
 * naming them after somebody else's business was the error.
 */
/* THIS FILE OWNS data/gaps/README.md — the whole directory's index, not just
   the two lists below. Six scripts write into data/gaps now and only one may
   write its README, or the last one to run wins. If you add a list, document it
   HERE; editing the .md by hand is overwritten on the next registries run.
   Found the hard way 2026-09-08, editing the output. */
const README = `# data/gaps

Worklists about OUR coverage and OUR manifests. None of them is a claim about
anyone's business.

Every file here is REGENERATED WHOLESALE, which is why .gitattributes declares
data/gaps/* as merge=generated. The two below come from scripts/gap_lists.mjs;
the rest name their own generator in their section.

## no-website-on-file.csv
Businesses we know of with no URL in our data. Every state registry entry is
here, because states publish LICENSEES, not websites — so ADM, Bunge, Cargill,
CHS, MFA and Landus are all in this file. They plainly have websites. Nobody has
looked one up yet. The rows carrying a phone are the callable list.

## board-not-read.csv
Sites we have, loaded in a browser, and came away from without a board. As of
the first hand audit of twelve rows: one genuine negative, one behind a customer
login, and nine that publish a board this sweep could not read. Treat every row
as UNRESOLVED until somebody opens it.

Two mechanical reasons a row lands here and means nothing about the operator:
  * the price rows are injected by JavaScript into a server-rendered skeleton;
  * the data path is disallowed by the site's robots.txt — AgriCharts sites put
    the real table under /markets/*.php, which is disallowed, and we do not
    fetch what a site tells crawlers not to.

Generated by scripts/gap_lists.mjs. Do not edit by hand.

## website-candidates.csv
Sites scripts/urlfinder.mjs found, that name the business's town and state and a
word of its name, and that carry NEITHER the phone NOR the street address on
file. That is resemblance, not identity, so none of them is written in as a
website — build_directory.mjs: "a town match alone is not identity: a town can
hold three elevators". One person opening one of these settles it.

The ones it DID prove are not here; they are in probe-lists/urlfinder-found.txt,
which is the input to scripts/discover.mjs --list. Generated by
scripts/urlfinder.mjs --write. Do not edit by hand.

## rounding-disagreement.csv
Locations of ONE operator, reading ONE board on ONE platform, that declare
DIFFERENT \`cashRounding\`. Six operator groups, 70 sources on 2026-09-08.

Not a defect list. A co-op can genuinely run two site configurations, and a board
rounds only on the days its futures quote lands on a fraction of a cent —
Riceland's Weiner published exact rows on 2026-09-04 and needed \`round-cent\` by
2026-09-08. A row here means "these two ought to agree and nobody has checked".

The rows that ARE wrong are caught by test/declared-rounding.test.mjs, which fails
when a manifest declares a mode the source's own committed capture refutes. That
found nine on 2026-09-08, eight of them claiming \`floor-cent\` — the claim that a
residual is never negative — on boards carrying −0.25c rows. Nothing was red,
because a minority of failing rows publishes as \`lagging\`.

\`this_capture_supports\` is empty when the source's own rows do not settle the
question by the margin lib/rounding.mjs requires before a mode may be stated.
Generated by scripts/rounding_audit.mjs --write. Do not edit by hand.
`;

const csv = (rows, cols) =>
  [cols.join(","), ...rows.map((r) => cols.map((c) => {
    const v = r[c] ?? "";
    return /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v);
  }).join(","))].join("\n") + "\n";

/* ── 1. no website on file ─────────────────────────────────────────────── */
const noSite = [];   // "on file" — see README: a statement about OUR data
for (const b of registries) {
  const key = `${(b.name || "").toLowerCase()}|${(b.city || "").toLowerCase()}`;
  if (urlFor.has(key)) continue;                       // Barchart knows its site
  noSite.push({
    name: b.name, city: b.city, state: b.state || "", county: b.county || "",
    phone: b.phone || "", address: b.address || "",
    licences: (b.licences || []).join("+"),
    capacity: b.capacity || "",
    licensedBy: b.licensedBy || "",
    outOfState: b.outOfState ? "yes" : "",
    source: b.source || "",
  });
}
/* Barchart facilities that carry no url either — a smaller, different group:
   somebody sold their data and still has no site. */
for (const e of known) {
  if (bare(e.url)) continue;
  noSite.push({
    /* `facility` FIRST, AND THAT IS WHERE THE NAME WAS GOING — 2026-09-08.
       data/known-elevators.json writes its records as
       {facility, branch, city, state, zip, phone, source}. This read
       `e.company || e.location`, and NEITHER KEY EXISTS in that file, so every
       one of the 1,804 Barchart rows landed in this CSV with an EMPTY NAME —
       1,585 of them carrying a good phone number and nothing to attach it to.
       "Agrex Inc, Montgomery AL" was written out as ",Montgomery,AL".
       Nothing was red; the row count was right and the column was blank.
       scripts/build_directory.mjs already carries the same lesson about the
       same file two comments long. The old keys are kept behind it because a
       shape that changed once will change again. */
    name: e.facility || e.company || e.location || "", city: e.city, state: e.state || "",
    /* The roster's phone is not published (2026-12-21, lib/roster-phones.mjs). */
    county: e.county || "", phone: "", address: e.address || "",
    licences: "", capacity: "", licensedBy: "", outOfState: "",
    source: "barchart",
  });
}

/* ── 2. has a website, publishes no board ──────────────────────────────── */
const noBoard = [];
for (const [url, v] of Object.entries(platforms)) {
  if (v.status !== "no-platform") continue;            // unreachable is a retry
  const host = bare(url);
  const facilities = known.filter((e) => bare(e.url) === host);
  noBoard.push({
    website: url,
    operator: facilities[0]?.company || "",
    city: facilities[0]?.city || "",
    state: facilities[0]?.state || "",
    phone: "",
    facilities: facilities.length,
    boardPageTried: (v.triedBoardPages || []).join(" | "),
    /* The hosts the page did serve. This is the evidence for whether it is a
       site with no bids or a platform we have no signature for yet. */
    servedHosts: (v.hosts || []).slice(0, 6).join(" "),
    lastAsked: v.seenAt || "",
  });
}

mkdirSync(join(ROOT, "data/gaps"), { recursive: true });
writeFileSync(join(ROOT, "data/gaps/no-website-on-file.csv"),
  csv(noSite.sort((a, b) => (a.state + a.name).localeCompare(b.state + b.name)),
      ["name", "city", "state", "county", "phone", "address", "licences", "capacity",
       "licensedBy", "outOfState", "source"]));
writeFileSync(join(ROOT, "data/gaps/board-not-read.csv"),
  csv(noBoard.sort((a, b) => a.website.localeCompare(b.website)),
      ["website", "operator", "city", "state", "phone", "facilities",
       "boardPageTried", "servedHosts", "lastAsked"]));

const withPhone = noSite.filter((r) => r.phone).length;
console.log(`no website ON FILE       ${String(noSite.length).padStart(5)}  ` +
            `(${withPhone} carry a phone — the callable list)`);
console.log(`                               ours to look up, not theirs to lack: ADM, Bunge,`);
console.log(`                               Cargill, CHS and MFA are all in this file`);
console.log(`site we could not read  ${String(noBoard.length).padStart(5)}  ` +
            `of ${Object.keys(platforms).length} asked so far — UNRESOLVED, not a negative:`);
console.log(`                               a hand audit of twelve found one genuine "no bids"`);
console.log(`                               and nine that publish a board we failed to read`);
writeFileSync(join(ROOT, "data/gaps/README.md"), README);
console.log(`\nwrote data/gaps/no-website-on-file.csv and data/gaps/board-not-read.csv`);

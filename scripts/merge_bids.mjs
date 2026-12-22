#!/usr/bin/env node
/* ONE FEED. THE SCRAPED BOARDS AND BARCHART, IN ONE SHAPE, WITH THE SEAMS VISIBLE.
 *
 * WHY. AGSIST had two bid pipelines: this repository's scraped boards, and its own
 * Barchart fetch whose parsing was under written orders to "stay in lockstep with
 * cash-bids.html". Two copies of a rule that must agree is a defect with a date on
 * it. Sig asked for a single point of reference. This builds it.
 *
 * WHY IT LIVES HERE AND NOT IN AGSIST. Measured 2026-09-01: geocodes/places.json
 * already holds 1,806 Barchart facilities, every one geocoded, keyed
 * operator|branch|location|state — the exact four fields a Barchart row carries.
 * 413 of the 440 committed Barchart rows key into it exactly. The hard half of a
 * merge is knowing that two rows are the same elevator, and this repository had
 * already solved it. AGSIST becomes a consumer of one file.
 *
 * WHAT IT REFUSES TO DO
 *
 *   - It does not average. Nearby basis and deferred basis are different markets.
 *     AGSIST's basis map averages every period a location quotes into one dot;
 *     ADM Grain's corn runs +0.05 to +1.00, a 95c spread flattened to a point.
 *     Every row here keeps its own period key so a consumer can group like with
 *     like, and the map can stop averaging.
 *   - It does not trust an incoming label. Barchart returns "Soybean Meal" with
 *     category "soybeans"; meal is sold by the ton and would win "best soybean
 *     bid" outright. lib/crop.mjs re-derives the bucket for every row from
 *     whichever feed.
 *   - It does not invent a period, a coordinate, a state or a price. Anything
 *     unreadable is DROPPED AND COUNTED, and the counts are published in the
 *     file so a reader can see the size of what is missing.
 *   - It does not publish Barchart's deliveryStart. Eight of 440 rows carry a
 *     2012 date against a 2026 bid — a 5,509-day window. That field is when the
 *     bid opened, not when delivery starts. deliveryEnd's month matches the
 *     contract month on 440 of 440, so the contract month is what is carried.
 *
 * USAGE
 *     node scripts/merge_bids.mjs [--barchart data/barchart.json] [--out data/merged.json]
 *     node scripts/merge_bids.mjs --no-barchart     # scraped boards only
 *
 * The --no-barchart switch is the one gate the whole Barchart half hangs on. If
 * the licence position ever changes, this is the flag, not a rebuild.
 */
import { readFileSync, writeFileSync, readdirSync, existsSync, mkdirSync, statSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { crop, ppu, plausible, basisCents, basisDollars, PPU_BAND } from "../lib/crop.mjs";
import { delivery } from "../lib/delivery.mjs";
import { centralMonth } from "../lib/central.mjs";
import { feedVerdict, WITHDRAW_H, withdrawHFor, agingStamp } from "../lib/freshness.mjs";
import { resolveCurrency, countryOfCurrency } from "../lib/currency.mjs";
import { yardLosers } from "../lib/same-yard.mjs";
import { withholdRows } from "../lib/ds45.mjs";

/* --root, SO THE MERGE CAN BE RUN END TO END AGAINST A SCRATCH TREE.
 *
 * test/merge.test.mjs imports the pure functions out of this file and tests
 * them thoroughly. It never runs the script. That is why changing the one line
 * that decides whether a source reaches the feed at all -- line 246, the
 * status gate -- broke none of 1,141 assertions in either direction.
 *
 * A build step that can only be exercised by committing to main is a build step
 * nobody tests. One flag fixes that. Default unchanged. */
const argv = process.argv;
const rootFlag = (() => { const i = argv.indexOf("--root"); return i === -1 ? null : argv[i + 1]; })();
const ROOT = rootFlag
  ? resolve(rootFlag)
  : join(dirname(fileURLToPath(import.meta.url)), "..");
const SCHEMA = "agsist-merged-index/1";
const SHARD_SCHEMA = "agsist-merged-place/1";

/* A FILE NAME MUST NOT COLLIDE AND MUST NOT SURPRISE.
 * A place key is "Operator|Branch|Town|ST" and can hold slashes, quotes, accents
 * and non-ASCII. Slugging alone would let "A/B" and "A-B" land on one file and
 * silently merge two elevators, so the slug is followed by a short hash of the
 * FULL key: readable in a directory listing, and unique because the hash is. */
const shardName = (place) => {
  const slug = place.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);
  return `${slug || "place"}-${createHash("sha1").update(place).digest("hex").slice(0, 8)}`;
};

const arg = (name, dflt) => {
  const i = process.argv.indexOf(name);
  return i === -1 ? dflt : process.argv[i + 1];
};
const has = (name) => process.argv.includes(name);

/* data/ HOLDS BOARDS AND ALSO SIX THINGS THAT ARE NOT BOARDS.
 * This list was written when there were four. Adding data/barchart-grid.json,
 * data/known-elevators.json and data/merged-index.json in this same package and
 * NOT adding them here is how they came to be reported as "board file with no
 * entry in index.json" — my own files, blamed on the index. A denylist that the
 * author of a new file has to remember is a denylist that goes stale, so the
 * unexpected case below reports rather than assumes, and this list only keeps
 * the noise down for files we put there on purpose. */
/* A LIST OF NAMES IS NOT A RULE, AND THIS ONE PROVED IT -- 2026-09-14.
 *
 * data/ holds the board files, data/<source-id>.json, and it also holds every
 * other .json this repository generates. This set named the ones to skip, and
 * a file not on it was reported as "board file with no entry in index.json --
 * the poller did not reach this source and its bids are being dropped".
 *
 * Which is a real failure with a real cost -- 266 sources and 3,340 bid rows on
 * 2026-09-13 -- and on 2026-09-14 the merge printed it about
 * data/barchart-coverage.json, a COVERAGE REPORT written twenty seconds earlier
 * by the step above it in the same job. Four more were already sitting in the
 * tally under the same reason: coverage.json, grid-50.json,
 * rounding-residuals.json and urlfinder.json. None of them is an elevator. The
 * signal that says "bids are being thrown away" had five entries and zero bids
 * behind it.
 *
 * That is what a denylist does: it has to be edited by whoever next writes a
 * file into data/, and nobody will, because nothing tells them to.
 *
 * SO THE RULE IS NOW THE SHAPE, and it is asked of the file itself. A board
 * file carries a `bids` ARRAY and a `checkedAt`; every one of the 974 on disk
 * does, including the ones whose index row says refused or broken -- the poller
 * leaves the last good board in place and records the status in the index, so
 * there is no board file that lacks them. A file without both is not an
 * elevator and never was, so it is skipped in silence rather than counted as a
 * loss.
 *
 * THIS SET SURVIVES AS A CACHE, NOT AS THE RULE. Skipping directory.json and
 * registries.json by name costs nothing; parsing 8.7 MB of them 144 times a day
 * to reach the same answer costs something. A name missing from here now costs
 * one parse, which is what it should always have cost -- not a wrong report. */
const NOT_A_BOARD = new Set([
  "index.json", "directory.json", "platforms.json", "registries.json",
  "registry-ia.json", "registry-survey.json", "us-states.json",
  "known-elevators.json", "barchart-grid.json", "merged-index.json", "merged-all.json", "merged.json",
]);

/** Is this parsed file a board? The only question that decides whether a file
 *  in data/ can be an elevator we failed to publish. */
export const isBoardFile = (j) =>
  !!j && typeof j === "object" && !Array.isArray(j)
  && Array.isArray(j.bids) && typeof j.checkedAt === "string" && j.checkedAt.length > 0;
const norm = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
const r5 = (n) => (typeof n === "number" ? Math.round(n * 1e5) / 1e5 : null);

/* THE JOIN KEY IS THE ONE places.json ALREADY USES. Not a new one — the same
 * operator|branch|location|state the geocoder wrote, so a Barchart row and a
 * geocoded place meet without a translation layer in between. */
const placeKey = (operator, branch, location, state) =>
  [norm(operator), norm(branch), norm(location), norm(state).toUpperCase()].join("|");

/* Every drop is counted under a reason a person can act on. A tally of
 * "dropped: 214" tells the next reader nothing about whether that is a bug. */
class Tally {
  constructor() { this.n = {}; this.eg = {}; }
  drop(why, example) {
    this.n[why] = (this.n[why] || 0) + 1;
    if (!this.eg[why]) this.eg[why] = example;
  }
  get total() { return Object.values(this.n).reduce((a, b) => a + b, 0); }
  report(label) {
    if (!this.total) { console.log(`  ${label}: nothing dropped`); return; }
    console.log(`  ${label}: ${this.total} rows dropped`);
    for (const [why, n] of Object.entries(this.n).sort((a, b) => b[1] - a[1])) {
      console.log(`     ${String(n).padStart(5)}  ${why}`);
      if (this.eg[why]) console.log(`            e.g. ${this.eg[why]}`);
    }
  }
}

/* NO RUN TIMESTAMP IN A SHARD, AND THIS COST ME THE WHOLE POINT OF SHARDING.
 *
 * The comment above says a shard is only rewritten when its bids change, so
 * a quiet board makes no new git object — which is the entire reason 300-odd
 * files at a ten-minute cadence are affordable. Then this line put the RUN's
 * `generated` inside every shard, so all 310 changed on every pass whatever
 * the market did. Measured: two runs a second apart, no data movement,
 * different md5 on every file. "0 unchanged" in the run output said so
 * plainly and I read past it twice.
 *
 * The shard carries the board's OWN clocks instead — pricedAt and checkedAt,
 * which are already on every row and only move when the board does. When the
 * feed is when the shard was built, ask data/merged-index.json: it has one
 * `generated` for the run, which is the honest place for it. */
/* THE NEAREST STILL-OPEN WINDOW PER CROP.
 *
 * `best` on a place row is the top cash across every period it quotes, and the
 * comment where it is built says why that is the only thing it can honestly
 * be. It is also the wrong number for any surface whose heading says "prices
 * today", because carry pays. Measured on the live file the day this was
 * written: 1,590 of 2,239 place/crop rows have `best` and `now` naming
 * DIFFERENT periods. Abbyville's best wheat is $7.185 for June-July 2027; the
 * soonest window a grower can actually deliver into is $7.05 for September to
 * November 2026. Thirteen cents and nine months apart.
 *
 * Published here so consumers read a field. "Nearest delivery first, best
 * price inside it" is already implemented three times across AGSIST --
 * _bid_order in fetch_bids.py, bidWhen in the three futures pages,
 * deliveryRank in cash-bids.html -- and they have disagreed before.
 *
 * OPEN IS `periodPast === false` AND IS NOT RE-DECIDED HERE. lib/delivery.mjs
 * sets it per bid, and its own comment says why: "so a consumer does not have
 * to re-derive today from the key, which is how 37 rows reached three
 * different AGSIST surfaces and were shown as prices a grower could take."
 *
 * NEAREST IS THE END OF THE WINDOW, NOT THE START, matching every other
 * ordering in the project. `period` is "YYYY-MM/YYYY-MM" or a bare "YYYY-MM",
 * so the half after the slash compares as a plain string. A row with no
 * readable period is not a candidate: it cannot be shown as the nearest
 * anything.
 */
const periodEnd = (p) => String(p).split("/").pop();

/* THE MONTH A PERIOD CAN BE DELIVERED IN, AS SEEN FROM `asOf`.
 *
 * Comparing raw keys as strings put "2027-01" before "newcrop-2026" ("2" sorts
 * before "n"), so Allied Cooperative's ten-odd Wisconsin boards, which quote
 * exactly those two, published their January forward ($4.46) as today's cash
 * on 2026-10-06 while the harvest bid sat beside it. Every key is turned into
 * a month first, then compared:
 *
 *   YYYY-MM, YYYY-MM/YYYY-MM   the month, or the end of the window (as before)
 *   spot                       the current month
 *   newcrop-YYYY               harvest: Sep-Dec for corn, soybeans and sorghum,
 *                              Jun-Sep for wheat. Inside it, the current month;
 *                              before it, its first month; after it, expired.
 *   oldcrop-YYYY               the crop harvested in YYYY, inside its crop year:
 *                              Jun YYYY to May YYYY+1 for wheat, oats and barley,
 *                              Sep YYYY to Aug YYYY+1 for everything else. Inside
 *                              it, the current month; before it, its first
 *                              month; after it, expired. (Rewritten 2026-10-06;
 *                              it was "the current month until YYYY-09", which
 *                              dropped ADM Plains KS's old-crop HRW wheat
 *                              on 2026-10-06 as expired.)
 *
 * WHAT YYYY MEANS IN oldcrop-YYYY: THE HARVEST YEAR. Measured 2026-10-06 on the
 * raw boards, not assumed:
 *   - Cooperative Elevator Co. (Bushel) names the crop year in its commodity:
 *     "Corn 2025" is its O/C Corn and "Corn 2026" its N/C Corn; "White Wheat
 *     2026" and "Red Wheat 2026" are O/C, the 2027s are N/C. Old crop in
 *     October 2026 is the 2025 corn and the 2026 wheat -- the year it was cut.
 *   - FMN1 (London, Burgessville ON) posts "HRW Old Crop Wheat" and "SRW Old
 *     Crop Wheat" for delivery 10/01/2026: 2026 wheat, called old crop in Oct.
 *   - ADM Plains KS posts "Old Crop Wheat (2026-12)" on 2026-10-06 beside
 *     "2027 HRW Wheat (2027-07)". The one oldcrop key in merged-all.json that
 *     day is this row, oldcrop-2026, and it is the 2026 harvest.
 * So a year-the-window-ends reading would call 2026 wheat "oldcrop-2027"; no
 * board writes that, and the old rule expired the real one.
 *
 * AN EXPLICIT DELIVERY MONTH IS ALREADY THE KEY. A board that names a month
 * ("Nov26 Soybeans", "01 Jun 2027 to 31 Jul 2027") gets a YYYY-MM key from
 * lib/delivery.mjs and never reaches the season rules. THE "(YYYY-MM)" SUFFIX
 * ON A GRADABLE LABEL IS NOT A DELIVERY MONTH: lib/adapters/gradable.mjs builds
 * it from `contract_month`, the futures contract. Measured: 1,458 merged rows
 * carry the suffix and on 734 of them it is not a month of the delivery key
 * ("Feb 2027 (2027-03)", "October (2026-12)"), and the POET fixture's "Sept 26"
 * row is delivery 2026-09-01..30 on contract 2026-12-01. So it is not read as
 * one here. Only a real start/end on the row (`start`/`end`, ISO dates, which
 * no merged row carries today) would override a season.
 *
 * Anything that lands before the current month is not a candidate. null means
 * "cannot be placed", and a row that cannot be placed is not the nearest
 * anything. */
const NEWCROP = { wheat: [6, 9] };
const NEWCROP_DEFAULT = [9, 12];
/* The month a crop year begins: June for the small grains, September for the
   row crops (and anything unnamed, as NEWCROP_DEFAULT does). */
const CROP_YEAR_START = { wheat: 6, oats: 6, barley: 6 };
const CROP_YEAR_START_DEFAULT = 9;
const ISO_MONTH = /^(\d{4}-\d{2})(-\d{2})?$/;
const ym = (y, m) => `${y}-${String(m).padStart(2, "0")}`;

/* `curMonth` ("YYYY-MM"): the current month as the caller reckons it. nearestOpen passes the
   Central month (centralMonth), the month agsist reads; without it the month is read in UTC.
   The two differ from 18:00 Central (19:00 in summer) on a month's last day: at 20:00 CST on
   Nov 30 UTC is already December, and a UTC reading dropped the plain November row as closed. */
export function deliveryMonth(period, cropName, asOf, row = null, curMonth = null) {
  const d = asOf instanceof Date ? asOf : new Date(asOf ?? Date.now());
  if (Number.isNaN(d.getTime())) return null;
  const cur = typeof curMonth === "string" && /^\d{4}-\d{2}$/.test(curMonth)
    ? curMonth : ym(d.getUTCFullYear(), d.getUTCMonth() + 1);
  const p = String(period ?? "");
  let m = null;
  /* A real delivery window on the row wins over any key: its end month, as
     a YYYY-MM/YYYY-MM key is read. */
  const xs = ISO_MONTH.exec(String(row?.start ?? "")), xe = ISO_MONTH.exec(String(row?.end ?? ""));
  if (xe || xs) {
    m = (xe || xs)[1];
    return m >= cur ? m : null;
  }
  if (p === "spot") m = cur;
  else if (/^\d{4}-\d{2}(\/\d{4}-\d{2})?$/.test(p)) m = periodEnd(p);
  else {
    const s = /^(newcrop|oldcrop)-(\d{4})$/.exec(p);
    if (!s) return null;
    const y = +s[2];
    if (s[1] === "oldcrop") {
      const a = CROP_YEAR_START[cropName] || CROP_YEAR_START_DEFAULT;
      const start = ym(y, a), end = ym(y + 1, a - 1);
      m = cur < start ? start : cur <= end ? cur : null;
    } else {
      const [a, b] = NEWCROP[cropName] || NEWCROP_DEFAULT;
      const start = ym(y, a), end = ym(y, b);
      m = cur < start ? start : cur <= end ? cur : null;
    }
  }
  return m != null && m >= cur ? m : null;
}

/** Hours a skipped (not asked) board's last good read still counts in `now`. */
export const HELD_SKIP_H = 6;

/* `now` IS THE PLAIN CURRENT BID (agsist, Nov 20, 2026). Every agsist page that
   says "best" or "top" reads `now`, and two kinds of row were landing in it:
     - A PREMIUM GRADE in the same month as the plain bid. Yoder Grain, Bluffton
       IN posts "Soybeans" $11.98 and "Plenish Soybean" $13.23 for November; the
       better price won the tie, so the plain row never reached any consumer and
       the home page, the Daily and /daily called Plenish the top soybean bid.
     - A DELIVERY FAR OUT when nothing nearer is posted. Adell Cooperative WI
       posts only "27 New Crop" (newcrop-2027, Sep 2027), and /cash-bids called
       its $4.25 the best corn beside current bids of $3.70 to $3.80.
   So a premium row (SPECIAL_GRADE, the same word list as agsist's
   components/bid-filter.js) never enters `now`; it goes to `nowSpecial`, the
   nearest premium row per crop. A row whose delivery month is more than
   NOW_MAX_MONTHS past the current month never enters `now` either; it goes to
   `nowLater`. Both are filled only when `side` is passed, and the index carries
   them only for a place that has one. The index keeps `nowLater` only for a crop
   with no `now` row (laterOnly): on Nov 24, 2026 the nearest far-out row was on
   744 of 855 places, almost all beside a current bid for the same crop, and
   keeping it there grew the index by about 18% (18.0 to 18.5% across six Nov 24
   snapshots, measured on the shipped file); a reader that has a
   current bid reads `now`, and the board's later bids are in `best` and the shard.
   `nowSpecial` is NOT bounded by NOW_MAX_MONTHS: it is the nearest premium row
   however far out. No reader takes it for the plain current bid (it is labelled
   a premium wherever it shows), and premium programs are often contracted months
   ahead (Yoder Grain's Plenish soybeans run Mar-Aug 2027), so a 2-month cap would
   hide a board's only premium row. The premium test comes first for that reason. */
export const SPECIAL_GRADE = /non[- ]?gmo|nongmo|organic|plenish|\bip\b|identity[- ]?pres|high[- ]?oleic|food[- ]?grade|\bfood\b|waxy|popcorn|conventional|vistive|clear hilum|tofu|natto|\bwhite\b|\bfeed\b|durum|\bsww\b|spring|\bhrs\b|\bdns\b|dark northern|mgex/i;
export const NOW_MAX_MONTHS = 2;
export { centralMonth };
const monthsAhead = (from, to) => (+to.slice(0, 4) - +from.slice(0, 4)) * 12 + (+to.slice(5, 7) - +from.slice(5, 7));
/* The spring and white wheat classes are a class, not a premium, where wheat is
   kept by class: a "Spring Wheat" board in North Dakota has a plain wheat bid. */
const WHEAT_CLASS = /spring|\bhrs\b|\bdns\b|dark northern|mgex|\bsww\b|soft white|hard white|white wheat|\bwhite\b|durum/ig;
export function isPremium(b) {
  const c = String(b?.commodity ?? "");
  if (!SPECIAL_GRADE.test(c)) return false;
  return !(b?.crop === "wheat" && !SPECIAL_GRADE.test(c.replace(WHEAT_CLASS, " ")));
}

/* `best` per crop, from plain rows only (agsist, Nov 20, 2026: its cards read `best` as the board's
   own later bid, and ADM Jackson TN's top corn row is white corn, so a yellow-corn card printed a
   carry to a white-corn price). A premium row's top goes to `bestSpecial`, only for a crop where
   it is higher than every plain row or the only row. */
export function bestOf(bids) {
  const best = {}, bestSpecial = {};
  for (const b of bids || []) {
    if (b.cash == null) continue;
    const tgt = isPremium(b) ? bestSpecial : best, cur = tgt[b.crop];
    if (!cur || b.cash > cur.cash) {
      tgt[b.crop] = { cash: b.cash, basis: b.basis, basisCents: b.basisCents,
                      period: b.period, commodity: b.commodity, delivery: b.delivery };
    }
  }
  for (const c of Object.keys(bestSpecial)) if (best[c] && best[c].cash >= bestSpecial[c].cash) delete bestSpecial[c];
  return { best, bestSpecial };
}

/* The `nowLater` rows the index keeps: only for a crop with nothing in `now`
   (Adell Cooperative WI posts only Harvest 2027; ADM Attica IN has November
   corn, so its February corn stays in the shard). */
export function laterOnly(now, later) {
  const out = {};
  for (const [crop, row] of Object.entries(later || {})) if (!(now && now[crop])) out[crop] = row;
  return out;
}

export function nearestOpen(bids, asOf = Date.now(), side = null) {
  const out = {};
  const when = new Map(), sideWhen = new Map();
  const d0 = asOf instanceof Date ? asOf : new Date(asOf ?? Date.now());
  /* the month in Central time, as agsist reads it (components/bid-filter.js nowMonth) */
  const curMonth = Number.isNaN(d0.getTime()) ? null : centralMonth(d0);
  for (const b of bids || []) {
    if (b.cash == null || b.period == null || b.periodPast === true) continue;
    /* AN UNCONFIRMED PRICE IS NOT TODAY'S CASH. A board this repo could not
       read on the current pass republishes its last-known price with
       `stale: true` and a sourceStatus of "broken" or "refused" -- 268 and 268
       rows respectively in the live file. agsist's own merge already drops
       exactly these before selecting, and its comment gives the reason:
       "merging that would show an unconfirmed price as today's cash." A field
       published for a consumer to select from has to have made the same
       decision, or every consumer makes it again and one of them forgets.
       CURRENCY IS NOT FILTERED HERE. A Canadian board publishing in CAD is
       correct, not stale; whether a given page can render it is that page's
       question, and `currency` is on the place row for it to ask. */
    /* A PASS NOT ASKED IS NOT A FAILED READ (agsist, 2026-10-17). "skipped"
       means this pass did not ask the board (PLATFORM_PACE, a bot check, the
       pass budget), not that a read failed. A skipped row whose last good read
       is within HELD_SKIP_H counts, as agsist's pages and ZIP feed now take it
       (scripts/fetch_bids.py held_skip_row). Refused and broken never do. */
    const heldSkip = b.sourceStatus === "skipped" && b.checkedAt &&
      (() => { const h = (new Date(asOf).getTime() - Date.parse(b.checkedAt)) / 3.6e6; return h >= -0.25 && h <= HELD_SKIP_H; })();
    if (b.stale === true && !heldSkip) continue;
    if ((b.sourceStatus || "ok") !== "ok" && !heldSkip) continue;
    const m = deliveryMonth(b.period, b.crop, asOf, b, curMonth);
    if (m == null) continue;
    /* a range not open yet is judged by its START month, as a single month is (agsist's windowKey):
       2027-01/2027-03 and 2027-01 are both 2 months past November */
    const p0 = String(b.period), rs = /^(\d{4}-\d{2})\/\d{4}-\d{2}$/.exec(p0);
    const fm = rs && curMonth != null && rs[1] > curMonth ? rs[1] : m;
    const premium = isPremium(b), far = curMonth != null && monthsAhead(curMonth, fm) > NOW_MAX_MONTHS;
    if (premium || far) {
      const tgt = side && (premium ? side.special : side.later);
      if (!tgt) continue;
      const k = (premium ? "s|" : "l|") + b.crop, sc = tgt[b.crop], sm = sideWhen.get(k);
      if (!sc || m < sm || (m === sm && b.cash > sc.cash)) {
        tgt[b.crop] = { cash: b.cash, basis: b.basis, basisCents: b.basisCents,
                        period: b.period, commodity: b.commodity, delivery: b.delivery };
        sideWhen.set(k, m);
      }
      continue;
    }
    const cur = out[b.crop], cm = when.get(b.crop);
    if (!cur || m < cm || (m === cm && b.cash > cur.cash)) {
      out[b.crop] = { cash: b.cash, basis: b.basis, basisCents: b.basisCents,
                      period: b.period, commodity: b.commodity, delivery: b.delivery };
      when.set(b.crop, m);
    }
  }
  return out;
}

export function shardOf(place, bids, town = null, phone = null, info = null, ids = null) {
  const f = bids[0];
  return { schema: SHARD_SCHEMA, place,
           /* JOIN KEYS (2026-10-18): the permanent elevator id and the county,
              from data/directory.json. See idsFromDirectory(). */
           ...(ids ? { elevId: ids.elevId ?? null, fips: ids.fips ?? null,
                       fipsVia: ids.fipsVia ?? null, fipsSure: ids.fipsSure ?? null } : {}),
           operator: f.operator, branch: f.branch ?? null, phone: phone || null,
           /* The board's reader family, from its first row (one board per
              yard: every row of a shard is one source). null on a Barchart
              shard, which has none. */
           platform: bids.find((b) => b.platform)?.platform ?? null,
           city: f.city, town: town?.town ?? null,
           townVia: town?.townVia ?? null, state: f.state,
           lat: f.lat, lon: f.lon,
           /* An elevator that keeps its own listing on agsist.com: hours,
              contact name, note, closed-until. Only on those shards, so every
              other shard is byte-identical to before. */
           ...(info ? { info } : {}),
           pricedAt: f.pricedAt, checkedAt: f.checkedAt, bids };
}

/* ── ONE ROW SHAPE ───────────────────────────────────────────────────────────
 * The board's own words are never overwritten: `commodity` and `delivery` are
 * verbatim. `crop` and `period` are ADDED beside them for anything that has to
 * select or group. `via` says which reader produced the row, and every row has
 * one — there is no such thing as an anonymous row in this file. */
function row(o) {
  const c = crop(o.commodity);
  const d = delivery(o.delivery, o.asOf);
  const cash = ppu(o.cash);
  return {
    place: o.place,
    operator: o.operator, branch: o.branch || null,
    city: o.city || null, state: o.state || null, zip: o.zip || null,
    /* Display only, filled per place in main() -- see displayTown(). null
       unless `city` is an elevator's name and a table names the town. */
    town: null,
    lat: r5(o.lat), lon: r5(o.lon), precision: o.precision || null,

    /* WHICH MONEY, AND HOW WE KNOW -- 2026-09-06. `cash` and `basis` below are
       numbers in THIS currency and in no other. Nothing here converts: there is
       no FX rate in this repository and a converted price is one the elevator
       never posted. A consumer showing two currencies in one list has to say
       so, and a consumer comparing them has to convert them itself, with a rate
       it can name. */
    currency: o.currency ?? null,
    country: countryOfCurrency(o.currency),
    currencyVia: o.currencyVia ?? null,

    commodity: o.commodity ?? null,      // verbatim, the board's own words
    crop: c,                             // derived here, never taken from a feed
    delivery: o.delivery ?? null,        // verbatim
    period: d.key,                       // comparable; null if unreadable
    periodVia: d.via,                    // how the period was arrived at
    /* TRUE when that month had already gone when the board was read. The row
       is kept and the price is the board's -- dropping somebody's posted bid
       on our own judgement is the bigger sin -- but a consumer ranking bids by
       nearest delivery needs to know, and until now had to work it out. */
    periodPast: d.past === true,

    cash: cash == null ? null : Math.round(cash * 1e4) / 1e4,

    /* THE FEED'S OWN NUMBER, ALWAYS, UNTOUCHED. Every conversion below can be
       audited against this, and a consumer that distrusts our arithmetic can do
       its own. */
    basisRaw: Number.isFinite(o.basis) ? o.basis : null,

    /* THE CENTS-OR-DOLLARS HEURISTIC IS |b| < 5, AND IT IS ONLY SOUND PER BUSHEL.
       Barchart returns Soybean Meal with basis -13.0. Meal trades near $300 a
       TON, so -13.0 is thirteen dollars a ton — and the heuristic read it as
       thirteen cents and published -0.13, a number the feed never said. Per-ton
       commodities are exactly the ones with no per-bushel band, so the band is
       the test: where we do not know the unit, the converted fields stay null
       and basisRaw carries the truth. Nothing invented, nothing lost. */
    basis: PPU_BAND[c] ? basisDollars(o.basis) : null,
    basisCents: PPU_BAND[c] ? basisCents(o.basis) : null,
    basisUnit: PPU_BAND[c] ? "per-bushel" : "unknown",
    futuresMonth: o.futuresMonth ?? null,
    futuresCents: o.futuresCents ?? null,

    /* Everything needed to draw it. False is an honest "we do not know where
       this is", not a claim that the price is doubtful. */
    mappable: r5(o.lat) != null && r5(o.lon) != null && !!norm(o.state),

    via: o.via, source: o.source,
    /* WHICH READER FAMILY THE SOURCE IS (sources/<id>.json `platform`, e.g.
       "emmert-cash-bids", "bunge-email"), so a consumer can tell a board that
       posts on its own clock from one read on the schedule without fetching
       data/index.json. Only on rows that have one: a Barchart row has no
       platform in this repository and gets none invented; `via` says what it
       is. Kept off the other 20,000 rows' worth of nulls in merged-all.json. */
    ...(o.platform ? { platform: o.platform } : {}),
    /* A board Sig pasted by hand from the elevator's own public page: when, and
       the words a page prints beside it. Only on those rows. */
    ...(o.pasted === true ? { pasted: true, pastedAt: o.pastedAt ?? null, postedFrom: o.postedFrom ?? null } : {}),

    /* WHY A CONSUMER CAN TRUST THIS ROW, IN TWO FIELDS.
       `stale` is the one a renderer needs: true means the read failed and this
       is the last good price, still inside the withdrawal window. `ageHours`
       is how stale, so a consumer with a tighter threshold than ours can apply
       it without re-deriving the age from checkedAt and our clock. A live row
       carries stale:false and its real age, not null -- a field that is only
       present when something is wrong is a field nobody writes code against. */
    sourceStatus: o.sourceStatus ?? "ok",
    stale: !!o.stale,
    ageHours: Number.isFinite(o.ageHours) ? Math.round(o.ageHours * 10) / 10 : null,

    pricedAt: o.pricedAt || null, checkedAt: o.checkedAt || null,
  };
}

/* ── THE SCRAPED BOARDS ─────────────────────────────────────────────────────*/
/* THE COORDINATE HAS ONE OWNER, AND IT IS geocodes/places.json.
 * index.json carries a lat/lon as a convenience copy, but it is written by the
 * poller and the geocoder is a different job on a different schedule — so the
 * index can be missing a coordinate the geocoder already has. Reading the index
 * alone dropped 473 scraped bids on the first run, 22 sources' worth of which
 * were geocoded all along. places{} is asked first, and the index is the
 * fallback, not the other way round. */
function coordOf(s, places) {
  const p = (places.places || {})[s.id];
  if (p && typeof p.lat === "number") {
    return { lat: p.lat, lon: p.lon, precision: p.precision || null, via: p.via || "places.json" };
  }
  if (typeof s.lat === "number") {
    return { lat: s.lat, lon: s.lon, precision: s.latPrecision || null, via: "index.json" };
  }
  return { lat: null, lon: null, precision: null, via: null };
}

/* ── A TOWN TO SHOW, BESIDE A `city` THAT IS AN ELEVATOR'S NAME ─────────────
 * 2026-10-06. About 150 places carry the vendor's location label in `city`:
 * "Walsh Grain" (Mauston), "Melrose Farm Service", "Cadott Grain", "Cushing
 * Coop". `city` is part of the place key and the shard filename, so it is not
 * touched. `town` is added beside it, for display only, and only from a table:
 *
 *   1. "geocode-zip"   geocodes/places.json resolved this source from its ZIP
 *                      and wrote the ZIP's town: resolvedFrom "54642 (Melrose)".
 *   2. "zip"           the place's own ZIP in geocodes/zip-towns.json (the same
 *                      `zipcodes` table), in the same state, AND the reverse
 *                      lookup agrees: when the place has a pin, that ZIP's
 *                      centroid is the nearest ZIP centroid to it, or within
 *                      TOWN_ZIP_SLACK_KM of the nearest, or the nearest is
 *                      another ZIP of the same town (Rapid City has several). A head-office ZIP on
 *                      a branch board is the failure this guards. Measured
 *                      2026-10-06: Farmward's Clements board carries Wabasso's
 *                      ZIP (pin 6.4 km from Clements' centroid, 10.8 from
 *                      Wabasso's); Hedrick IA carries Fremont's (2.9 km from
 *                      North English's, 42.9 from Fremont's). Both refused.
 *   3. "geocode-town"  places.json placed it on a town centroid by name and
 *                      says which town matched ("Cadott" for "Cadott Grain").
 *
 * Anything else leaves `town` null with the reason in `townWhy`. Nothing is
 * read out of the name itself.
 *
 * ONLY A NAME GETS ONE. The rule is the words, nothing cleverer. The other
 * reading offered -- "city does not match the geocoded town" -- was measured on
 * 2026-10-06 and refused: 254 places differ from their ZIP's town and most are
 * real hamlets on a neighbour's post office (Pauline KS on a Topeka ZIP,
 * Edgerton IN on Woodburn's). Swapping those would print the wrong town. */
export const NAMEY_CITY = /\b(grains?|co-?op|cooperative|elevators?|farm\s+service|mills?|feed|supply|llc|inc)\b/i;
const normTown = (x) => String(x ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
function kmApart(a, b, c, d) {
  const R = 6371, r = Math.PI / 180;
  const x = Math.sin((c - a) * r / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin((d - b) * r / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}
export const TOWN_ZIP_SLACK_KM = 1;

/** @param f   a place's first row (city, state, zip, lat, lon, via, source)
 *  @param geo geocodes/places.json, parsed
 *  @param t   { zipTown(zip) -> [town, state]|null, zipCoord(zip) -> [lat, lon]|null,
 *               nearestZip(lat, lon) -> {zip, km}|null, canon(town, state) -> string|null }
 *  @returns {{town:string|null, townVia:string|null, townWhy:string|null}} */
export function displayTown(f, geo, t = {}) {
  const none = (why) => ({ town: null, townVia: null, townWhy: why });
  const city = String(f?.city ?? "").trim();
  const st = String(f?.state ?? "").toUpperCase();
  /* 0. "manifest": the source file states the town, with the evidence for it
        in its own note (placedBy). Read before the NAMEY_CITY gate, because
        "United Energy Necedah" names no grain word and is still not a town. */
  const mt = f?.via === "scrape" && t.manifestTown ? t.manifestTown(f.source) : null;
  if (mt && city) {
    const tn = (t.canon && t.canon(mt, st)) || mt;
    if (normTown(tn) !== normTown(city)) return { town: tn, townVia: "manifest", townWhy: null };
  }
  if (!city || !NAMEY_CITY.test(city)) return none(null);
  const g = f.via === "scrape" ? (geo?.places || {})[f.source] : null;
  const rf = String(g?.resolvedFrom ?? "");
  const ok = (town, via) => {
    const raw = String(town).trim();
    const tn = (t.canon && t.canon(raw, st)) || raw;
    if (!tn || normTown(tn) === normTown(city)) return null;
    return { town: tn, townVia: via, townWhy: null };
  };
  let hit = null;
  const why = [];
  const zn = /^(\d{5}) \((.+)\)$/.exec(rf);
  if (zn) hit = ok(zn[2], "geocode-zip");
  const z5 = String(f.zip ?? "").replace(/\D/g, "").slice(0, 5);
  if (!hit) {
    if (z5.length !== 5) why.push("no US ZIP on file");
    else {
      const zt = t.zipTown ? t.zipTown(z5) : null;
      if (!zt) why.push(`ZIP ${z5} is not in the ZIP table`);
      else if (zt[1] !== st) why.push(`ZIP ${z5} is in ${zt[1]}, the place is in ${st || "no state"}`);
      else {
        const pin = typeof f.lat === "number" && typeof f.lon === "number";
        const zc = pin && t.zipCoord ? t.zipCoord(z5) : null;
        const near = pin && t.nearestZip ? t.nearestZip(f.lat, f.lon) : null;
        const dz = zc ? kmApart(f.lat, f.lon, zc[0], zc[1]) : null;
        if (pin && (!zc || !near)) why.push(`ZIP ${z5} has no centroid to check against the pin`);
        else if (pin && dz - near.km > TOWN_ZIP_SLACK_KM
                 && (t.zipTown(near.zip) || [])[0] !== zt[0]) {
          const nt = t.zipTown(near.zip);
          why.push(`ZIP ${z5} (${zt[0]}) is ${dz.toFixed(1)} km from the pin; ${near.zip}`
            + `${nt ? ` (${nt[0]})` : ""} is ${near.km.toFixed(1)} km`);
        } else hit = ok(zt[0], "zip");
      }
    }
  }
  if (!hit && g?.via === "zip-centroid" && rf && !zn) {
    hit = ok(rf.replace(/[\s\-–,\/]+$/, ""), "geocode-town");
  }
  if (hit) return hit;
  if (!g) why.unshift(f.via === "scrape" ? "not in geocodes/places.json" : `a ${f.via} place, no geocode note`);
  else if (!rf) why.unshift(`geocode is ${g.via} with no town note`);
  return none(why.join("; ") || "no table names a town");
}

/* The tables displayTown reads, loaded once. A missing file is not an error:
   every place then falls back to the geocode note or to null. */
function townTables() {
  let zt = {};
  try { zt = JSON.parse(readFileSync(join(ROOT, "geocodes", "zip-towns.json"), "utf8")).zips || {}; }
  catch { /* no table: step 2 names nothing */ }
  const coords = {};
  const zdir = join(ROOT, "data", "zips");
  if (existsSync(zdir)) {
    for (const f of readdirSync(zdir).filter((x) => /^\d\d\.json$/.test(x))) {
      try { Object.assign(coords, JSON.parse(readFileSync(join(zdir, f), "utf8"))); } catch { /* skip */ }
    }
  }
  const pts = Object.entries(coords);
  /* The table's own spelling of a town ("HERNDON" -> "Herndon"), when the
     geocode note echoed a manifest's capitals. Same table, nothing new. */
  const canonMap = new Map();
  for (const [, [c, s]] of Object.entries(zt)) {
    const k = `${normTown(c)}|${s}`;
    if (!canonMap.has(k)) canonMap.set(k, c);
  }
  return {
    zipTown: (z) => zt[z] || null,
    zipCoord: (z) => coords[z] || null,
    nearestZip: (lat, lon) => {
      let best = null, bd = Infinity;
      for (const [z, c] of pts) {
        if (Math.abs(c[0] - lat) > 1.5) continue;
        const d = kmApart(lat, lon, c[0], c[1]);
        if (d < bd) { bd = d; best = z; }
      }
      return best ? { zip: best, km: bd } : null;
    },
    canon: (town, st) => canonMap.get(`${normTown(town)}|${st}`) || null,
    /* The town a generated manifest states for a label that is not one
       (scripts/stonehedge-manifests.mjs, 2026-12-08: "United Energy Necedah"
       -> Necedah, from the licence roll that names it). */
    manifestTown: (() => {
      const files = sourceFiles();
      return (id) => { const t = files.get(id)?.town; return typeof t === "string" && t.trim() ? t.trim() : null; };
    })(),
  };
}

/* Ids whose source file says they are retired or switched off. Read here so
   the drop above can tell a leftover file apart from a source the poll missed;
   an unreadable sources/ simply means every orphan is reported as the bug,
   which is the safe direction. */
function retiredSourceIds(files = sourceFiles()) {
  const out = new Set();
  for (const d of files.values()) {
    if (d.retired || d.enabled === false || d.inMerge === false) out.add(d.id);
  }
  return out;
}

/* Every sources/<id>.json, parsed once, by id. The index is the poller's copy
   of a few of these fields; the source file is the owner of the rest
   (locationId, the market page, the phone). */
function sourceFiles() {
  const dir = join(ROOT, "sources");
  const out = new Map();
  if (!existsSync(dir)) return out;
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".json"))) {
    try {
      const d = JSON.parse(readFileSync(join(dir, f), "utf8"));
      if (d && d.id) out.set(d.id, d);
    } catch { /* a malformed source file is validation's problem, not this one's */ }
  }
  return out;
}

function readScraped(index, places, tally, nowMs, withdrawn = [], files = sourceFiles()) {
  const byId = new Map(index.sources.map((s) => [s.id, s]));
  const retiredIds = retiredSourceIds(files);
  const branches = facilityBranches(index.sources, files);
  const out = [];
  for (const f of readdirSync(join(ROOT, "data")).filter((x) => x.endsWith(".json"))) {
    if (NOT_A_BOARD.has(f)) continue;
    const id = f.replace(/\.json$/, "");
    const s = byId.get(id);
    if (!s) {
      /* A SHARD IS NOT A BOARD, AND IT SAYS SO IN ITS OWN SCHEMA.
         On 2026-09-01 an upload of this package put 29 of its 323 shards in
         data/ instead of data/merged/ — a browser upload split a folder, which
         is a thing browser uploads do. They fell into this branch and were
         reported as "no entry in index.json", which is TRUE and USELESS: it
         points at the index when the fix is to move a file. The schema on the
         file says exactly what it is, so it is asked before blame is assigned.
         The order matters and is the whole bug: this test used to run before
         the file was ever opened. */
      let peek = null;
      try { peek = JSON.parse(readFileSync(join(ROOT, "data", f), "utf8")); } catch { /* not JSON */ }
      if (peek && peek.schema === SHARD_SCHEMA) {
        tally.drop("a merged shard filed in data/ instead of data/merged/ — move or delete it", f);
      } else if (!isBoardFile(peek)) {
        /* NOT AN ELEVATOR. See the note on NOT_A_BOARD: a report, an index, a
           registry or a grid that happens to live in data/ is not a board that
           went unpolled, and calling it one puts noise in the one tally that
           means bids were thrown away. Silent on purpose -- there is nothing
           here for anyone to fix. */
        continue;
      } else if (retiredIds.has(id)) {
        /* TWO VERY DIFFERENT THINGS WERE WEARING ONE REASON.
           A retired source leaves its last board file behind, and dropping
           that is correct — nothing to fix, nothing to alarm on. A source the
           POLLER DID NOT REACH also lands here, and that is a bug: its bids
           were fetched and are being thrown away. On 2026-09-13 the tally read
           286 under the single reason, 266 of them the second kind and 3,340
           bid rows, and the count told nobody which. */
        tally.drop("leftover board file from a retired or disabled source", id);
      } else {
        tally.drop("board file with no entry in index.json — the poller did not "
                   + "reach this source and its bids are being dropped", id);
      }
      continue;
    }
    /* inMerge is this repository's existing switch: "read this board" and "put it
     * on the map" are deliberately two different questions. A board read without
     * a state is harmless; a published row whose state says SET THIS is a wrong
     * answer in front of somebody. That decision is respected here, not re-made. */
    if (s.inMerge === false) { tally.drop("inMerge is false on the source", id); continue; }
    let j;
    try { j = JSON.parse(readFileSync(join(ROOT, "data", f), "utf8")); }
    catch { tally.drop("board file would not parse", f); continue; }
    /* A SHARD IS NOT A BOARD, AND IT SAYS SO IN ITS OWN SCHEMA.
       On 2026-09-01 an upload of this package put 29 of its 323 shards in data/
       instead of data/merged/ — a browser upload split a folder, which is a
       thing browser uploads do. They then read as boards with no entry in
       index.json and were dropped under that reason, which is TRUE and USELESS:
       it points at the index when the fix is to move a file. Named for what
       they are, and counted apart, so the message says what to do. */
    if (j && j.schema === SHARD_SCHEMA) {
      tally.drop("a merged shard filed in data/ instead of data/merged/ — move or delete it", f);
      continue;
    }
    /* WITHDRAW ON AGE, NOT ON STATUS. See lib/freshness.mjs for the run that
       forced this. In short: this line used to read `if (s.status !== "ok")`,
       which threw a source out of the feed the instant one read failed --
       while its last good file, minutes old, sat on disk untouched. That is
       the "withdraw" half of poll.mjs's "hold, then withdraw" with the "hold"
       half missing. On 2026-09-02 it cost the feed 1,706 bids from 151 sources
       whose held prices were 6.2-6.7 hours old, against a 14h policy the
       Emmert Worker has honoured all along.

       A held price is published and FLAGGED. Flagged, not hidden: a consumer
       that wants only live prices filters on `stale`, and one that would
       rather show this morning's bid than an empty cell can. Hiding it makes
       that choice for them and makes it wrongly, because an empty cell reads
       as "this elevator has no bid" and the elevator does. */
    /* ONE SOURCE, ITS OWN LINE, ITS OWN CLOCK. withdrawHFor reads the
       manifest (sources/<id>.json) first, so the line is what the source says
       today; the index row only stands in when the manifest is gone. Flash
       Grain says 2 hours, the line its own page withholds cash at, and nothing
       can say more than WITHDRAW_H. The age is the older of our checkedAt and
       the feed's own `observed` (the index row's observedAt): a frozen feed that
       still answers every poll keeps checkedAt fresh, and only its own stamp
       stops moving. lib/freshness.mjs. */
    /* A BOARD SIG PASTED BY HAND (the index row says `pasted`) is aged by the
       paste and held for PASTED_WITHDRAW_H (lib/freshness.mjs), not 14 h. */
    const pasted = s.pasted === true;
    const fv = feedVerdict(s.status, agingStamp(j.checkedAt ?? j.pricedAt, s.observedAt), nowMs,
                           withdrawHFor(files.get(id) ?? s),
                           /* A source on the two-read schedule is held to the scheduled line
                              (lib/schedule.mjs, lib/freshness.mjs scheduledPublishes). */
                           { pasted, platform: (files.get(id) ?? s).platform ?? s.platform ?? null });
    if (!fv.publish) {
      tally.drop(`${s.status}: ${fv.why ?? "withdrawn"}`, id);
      /* A WITHDRAWAL IS THE LOUDEST THING THIS SCRIPT DOES, AND IT USED TO BE
         SILENT. On 2026-09-02 twenty-six CHS elevators left the feed because
         their co-op merged and the old domain started redirecting to a
         homepage. Every read spent its 45-second timeout, every source aged
         past fourteen hours, and they dropped out — and the run stayed GREEN,
         because a withdrawal was a counted line in a tally nobody reads. The
         first anybody knew was Sig looking at the board seventeen hours later.
         Withdrawn means a farmer opens the page and sees nothing for that
         elevator. It gets an annotation. */
      withdrawn.push({ id, operator: s.operator ?? "—", why: fv.why ?? "withdrawn" });
      continue;
    }
    const g = coordOf(s, places);
    /* THE BOARD FILE FIRST, THE MANIFEST SECOND. On the day this shipped every
       committed board file predated the currency key, so the manifest's own
       state is what carried 949 of the 973 sources through the first merge.
       Each board picks up its stated currency on its next poll and stops
       needing the fallback. */
    const cur = j.currency
      ? { currency: j.currency, currencyVia: j.currencyVia || "file" }
      : resolveCurrency({ id, state: s.usState, currency: s.currency ?? null }, []);
    for (const b of j.bids || []) {
      out.push(row({
        currency: cur.currency, currencyVia: cur.currencyVia,
        place: placeKey(s.operator, branches.get(id) ?? branchOf(s), s.location, s.usState),
        operator: s.operator, branch: (branches.get(id) ?? branchOf(s)) || null,
        city: s.location, state: s.usState, zip: s.zip,
        lat: g.lat, lon: g.lon, precision: g.precision,
        commodity: b.commodity, delivery: b.delivery,
        cash: b.cash, basis: b.basisDollars ?? b.basisCents,
        futuresMonth: b.futuresMonth, futuresCents: b.futuresPriceCents,
        /* Still "scrape": a paste is the elevator's own public board, first
           party, read by Sig instead of by us. `pasted` says how it came. */
        via: "scrape", source: id,
        /* The same value feedVerdict was handed above: the board file's
           manifest first, the index row second. */
        platform: (files.get(id) ?? s).platform ?? s.platform ?? null,
        ...(pasted ? { pasted: true, pastedAt: s.pastedAt ?? s.observedAt ?? j.checkedAt,
                       postedFrom: s.pastedFrom ?? "posted from the elevator's public bid page" } : {}),
        sourceStatus: s.status, stale: fv.stale, ageHours: fv.ageH,
        pricedAt: j.pricedAt, checkedAt: j.checkedAt, asOf: j.pricedAt || j.checkedAt,
      }));
    }
  }
  return oneBoardPerYard(out, files, tally);
}

/* A BOARD THAT POSTS THE FUTURES PRICE AS ITS CASH PRICE IS NOT BIDDING -- 2026-12-13.
 *
 * An AgriCharts board can carry writeBidCell(0, ..., quotes['ZCH27']) on every
 * cell: basis zero, so the page prints the futures price in the cash column.
 * WF Ware Company (Trenton KY, wfware-wfwarecompanyinc) posted 7 rows that way
 * across corn, white corn, soybeans and wheat, cash 4.44 against ZCH27 444, and
 * the map pinned it as a bid. Valley United's Buxton yard (valleyunited-buxton)
 * did the same on Dec 8 (corn 4.57 against ZCH27 456.5), 84c over its
 * neighbours. Every guard passed, because cash - basis = futures holds exactly.
 *
 * So a board whose EVERY row has a basis of exactly 0, on two or more contracts, is held: its rows stay in
 * the feed and the shard (the elevator stays listed and on its town page), but
 * sourceStatus is "held" and heldWhy says why, so no consumer takes it for a
 * cash bid (agsist's merge and nearestOpen() take only sourceStatus "ok"). The
 * hold lifts by itself on the first read where any row differs from futures.
 *
 * A PERSON CAN HOLD ONE CROP OF A BOARD TOO, with the evidence written in the
 * manifest: `holdCrops: { soybeans: "<why>" }`. Same effect, same lift (delete
 * the line). Used where a price the board labels plain reads like a premium
 * program nobody has confirmed, so it is not ranked as the best plain bid. */
export const FUTURES_ONLY_WHY = "cash equals futures on every row of this board (basis exactly 0 on all crops): "
  + "that is the futures price, not a bid. Held until the board posts a basis that differs.";
/** Cash null on every row held as a futures panel (FUTURES_ONLY_WHY), in place. How many. */
export function withholdPanelCash(rows) {
  let n = 0;
  for (const r of rows ?? []) if (r && r.heldWhy === FUTURES_ONLY_WHY && r.cash != null) { r.cash = null; n++; }
  return n;
}
export function holdNotRealBids(rows, files) {
  const bySource = new Map();
  for (const r of rows) {
    if (!bySource.has(r.source)) bySource.set(r.source, []);
    bySource.get(r.source).push(r);
  }
  for (const [id, rs] of bySource) {
    /* Two or more contracts, every one at exactly 0: a basis does not sit at even on every contract
       at once, so that is a futures panel. One row at 0 can be a real even bid and is left alone
       (Atkinson Grain Hennepin IL, Dec 11: soybeans even on ZSF27, its only row). */
    const futuresOnly = rs.every((r) => typeof r.basis === "number" && r.basis === 0)
      && new Set(rs.map((r) => r.futuresMonth).filter(Boolean)).size >= 2;
    const crops = files?.get(id)?.holdCrops;
    for (const r of rs) {
      const why = futuresOnly ? FUTURES_ONLY_WHY
        : (crops && typeof crops === "object" && typeof crops[r.crop] === "string" && crops[r.crop].trim())
          ? `held by hand: ${crops[r.crop].trim()}` : null;
      if (!why) continue;
      if ((r.sourceStatus ?? "ok") === "ok") r.sourceStatus = "held";
      r.heldWhy = why;
    }
  }
  return rows;
}

/* ONE YARD, ONE BOARD. Two sources that claim the same licence row
   (registryId) are one elevator reached two ways -- Bunge Ladoga's own portal
   posting and Bunge's morning email. Of the boards still being published, the
   one priced most recently speaks for the yard and the other's rows are set
   aside and counted. See lib/same-yard.mjs. */
export function oneBoardPerYard(rows, files, tally) {
  const pricedOf = new Map();
  for (const r of rows) if (!pricedOf.has(r.source)) pricedOf.set(r.source, r.pricedAt ?? null);
  const losers = yardLosers([...pricedOf].map(([id, pricedAt]) =>
    ({ id, pricedAt, registryId: files.get(id)?.registryId ?? null, sameYardAs: files.get(id)?.sameYardAs ?? null })));
  if (!losers.size) return rows;
  return rows.filter((r) => {
    const w = losers.get(r.source);
    if (!w) return true;
    tally.drop("same yard as a source that posted more recently (shared registryId); its board speaks for the yard",
      `${r.source} gives way to ${w}`);
    return false;
  });
}

/* ── THE BRANCH THE SOURCE FILE ALREADY KNEW ────────────────────────────────
 *
 * This used to pass "" as the branch for every scraped source, so two sources
 * with the same operator and the same town collided on one place key and ONE
 * OF THEM LOST ITS ROWS — silently, with no entry in `dropped` and `collisions`
 * reading zero.
 *
 * Measured 2026-09-13 on the live tree: 16 sources collided that way. Nine were
 * genuinely the same elevator filed twice (identical AgriCharts locationId) and
 * dropping one of those is correct. The other SEVEN were different facilities in
 * one town, and 23 bid rows that had been fetched cleanly were published
 * nowhere:
 *
 *     CHS High Plains   Stateline + Holyoke Shuttle -> both lost to Holyoke
 *     CHS Holdrege      Holdrege West               -> lost to Holdrege Shuttle
 *     CHS United Plains Kanco                       -> lost to Tribune
 *
 * The name that tells them apart was in the source file the whole time.
 * `labelInFeed` reads "Stateline", "Holyoke Shuttle", "Kanco" — CHS's own name
 * for the facility — and nothing read it.
 *
 * ONLY WHEN IT SAYS SOMETHING THE TOWN DOES NOT. 93 of the 111 sources carrying
 * a labelInFeed simply repeat their town ("Holyoke"/"Holyoke"), and one differs
 * by case alone ("St. John"/"ST JOHN"). Those keep a null branch, so every place
 * that works today keeps its key, its shard name and its URL. 17 sources gain a
 * branch, all of them CHS, which is the operator that names its facilities
 * separately from their towns. */
const strongNorm = (x) => String(x ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const branchOf = (s) => {
  const label = String(s.labelInFeed ?? "").trim();
  if (!label) return "";
  return strongNorm(label) === strongNorm(s.location) ? "" : label;
};

/* ── SAME OPERATOR, SAME TOWN, DIFFERENT FACILITY, NO LABEL ───────────────
 *
 * 2026-10-07. branchOf() above only reads labelInFeed, and the gradable boards
 * carry none. ADM files three different facilities at Fremont NE -- the
 * elevator, the soy plant and Lincoln Premium Poultry, three market ids -- and
 * all three keyed to "ADM||Fremont|NE". dedupe() then kept whichever board was
 * read first for each crop and period and dropped the others without a word:
 * Lincoln Premium Poultry's Dec corn was lost behind the elevator's, and the
 * soy plant's Dec beans went the same way. Twelve
 * towns, 31 boards (Fremont, Mendota, Ottawa, St. Louis, Mt Vernon IN, ...).
 *
 * THE TEST IS THE VENDOR'S OWN ID. Two sources in one key whose source files
 * carry DIFFERENT locationIds are different facilities, and every one of them
 * gets a branch. The same locationId twice is one elevator filed twice
 * (AgMark LLC / AgMark RESP, FS Grain / Northern Grain Marketing) and is left
 * alone: dropping the copy is correct. A source with no locationId cannot be
 * told apart, so its group is left alone too.
 *
 * THE BRANCH IS THEIR NAME FOR IT, from their own market page address:
 * ".../market/Fremont--NE-Lincoln-Premium-Poultry" -> "Lincoln Premium Poultry",
 * ".../market/Mendota-Wheat-Milling" -> "Wheat Milling", ".../Country-Store--KS"
 * -> "Country Store". Nothing is made up. A page whose address says nothing
 * more than the town ("Copeland--KS") keeps the plain town key, and if two in
 * one group say nothing more, or say the same thing, the source id is used so
 * the rows are at least not lost. */
export function facilityName(src, location) {
  const town = strongNorm(location);
  for (const u of [src?.browserPage, src?.website]) {
    let seg = "";
    try { seg = decodeURIComponent(new URL(String(u)).pathname.split("/").filter(Boolean).pop() || ""); }
    catch { continue; }
    if (!seg) continue;
    const [head, ...rest] = seg.split("--");
    let words;
    if (rest.length) {
      words = rest.join("-").split("-").filter(Boolean);
      if (words.length && /^[A-Z]{2}$/.test(words[0])) words.shift();
      if (!words.length && strongNorm(head) !== town) words = head.split("-").filter(Boolean);
    } else {
      words = seg.split("-").filter(Boolean);
      /* Drop the town from the front, however many words it takes. */
      for (let n = words.length; n > 0; n--) {
        if (strongNorm(words.slice(0, n).join("")) === town) { words = words.slice(n); break; }
      }
    }
    const name = words.join(" ").trim();
    if (name && strongNorm(name) !== town) return name;
  }
  return "";
}

export function facilityBranches(indexSources, files) {
  const groups = new Map();
  for (const s of indexSources || []) {
    if (s.inMerge === false) continue;
    const k = placeKey(s.operator, branchOf(s), s.location, s.usState);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(s);
  }
  const out = new Map();
  for (const members of groups.values()) {
    if (members.length < 2) continue;
    const ids = members.map((s) => files.get(s.id)?.locationId ?? null);
    if (ids.some((x) => x == null || x === "")) continue;
    if (new Set(ids.map(String)).size < 2) continue;
    const named = members.map((s) => [s, facilityName(files.get(s.id), s.location)]);
    /* Two facilities must not end up sharing a name either. */
    const seen = new Map();
    for (const [, n] of named) seen.set(strongNorm(n), (seen.get(strongNorm(n)) || 0) + 1);
    for (const [s, n] of named) {
      const lbl = branchOf(s);
      const name = seen.get(strongNorm(n)) > 1 ? s.id : n;
      out.set(s.id, lbl && name ? `${lbl} ${name}` : (lbl || name));
    }
  }
  return out;
}

/* ── BARCHART ───────────────────────────────────────────────────────────────*/
function readBarchart(bc, places, tally) {
  const known = places.known || {};
  const out = [];
  const unknownPlaces = new Map();
  for (const r of bc.bids || []) {
    const k = placeKey(r.facility, r.branch, r.city, r.state);
    const p = known[k];
    if (!p) {
      /* A facility the directory has not caught up with. NOT geocoded from the
       * ZIP here — that would be a second, weaker geocoder running in a merge
       * step, and a coordinate has one owner in this repository. It is named so
       * the directory job can pick it up. */
      unknownPlaces.set(k, (unknownPlaces.get(k) || 0) + 1);
      tally.drop("facility not yet in the geocoded directory", k);
      continue;
    }
    out.push(row({
      /* Barchart OnDemand's cash-bid product covers US elevators and quotes
         them in US dollars. Stated as `platform` rather than `payload`: the
         response carries no currency field, so this is our reading of what the
         product is, not something the feed said. */
      currency: "USD", currencyVia: "platform",
      place: k,
      operator: r.facility, branch: r.branch,
      city: r.city || p.location, state: r.state || p.state, zip: r.zip,
      lat: p.lat, lon: p.lon, precision: p.precision,
      commodity: r.commodity, delivery: r.deliveryMonth,
      cash: r.cashPrice, basis: r.basis,
      futuresMonth: r.symbol, futuresCents: null,
      via: "barchart", source: `barchart:${r.sourceZip || "?"}`,
      pricedAt: bc.fetched, checkedAt: bc.fetched, asOf: bc.fetched,
    }));
  }
  return { out, unknownPlaces };
}

/* ── THE GUARDS EVERY ROW PASSES, WHOEVER SENT IT ───────────────────────────*/
/* A MISSING COORDINATE IS NOT A MISSING PRICE.
 * The first cut dropped 293 bids for having no coordinate and 49 for having no
 * state. But only the maps need a coordinate — the futures pages and the
 * homepage card need a number and a town name, and those rows had both. Throwing
 * away a real bid from a real elevator because we cannot draw it is a silent
 * withholding, and a consumer that needs a pin can filter on `mappable` in one
 * line. So they are KEPT and FLAGGED, and the count of unmappable rows is
 * published so nobody mistakes the map for the whole feed. */
function keepable(b, tally) {
  if (b.cash == null && b.basis == null) { tally.drop("no cash and no basis", `${b.place} ${b.commodity}`); return false; }
  /* A PRICE WITH NO CURRENCY IS NOT A PRICE -- 2026-09-06.
   *
   * This file is where 824 places are put in one list and sorted by distance,
   * so this is where a number in the wrong money does its damage. A board that
   * could not establish its own currency publishes nothing here and is counted,
   * because a counted number gets fixed and a silent one does not. See
   * lib/currency.mjs for why the read itself does not refuse. */
  if (!b.currency) {
    tally.drop("no currency established for this board — see lib/currency.mjs",
      `${b.place} ${b.commodity}`);
    return false;
  }
  if (b.period == null) { tally.drop(`delivery unreadable (${b.periodVia})`, JSON.stringify(b.delivery)); return false; }
  /* The FJ Krob band. A per-ton row rescaled by ppu() comes out absurdly cheap
   * and would otherwise win its crop outright. Withheld and counted, never
   * rescaled until it looks sensible. */
  if (b.cash != null && !plausible(b.cash, b.crop)) {
    tally.drop(`cash outside the plausible band for ${b.crop}`, `${b.place} ${b.commodity} ${b.cash}`);
    return false;
  }
  /* A basis more than $3 from the board is a unit error, not a market. This is
   * AGSIST's own existing limit, applied to both feeds rather than one. */
  if (b.basis != null && Math.abs(b.basis) > 3.0) {
    tally.drop("basis more than $3.00 from the board — a unit error, not a market",
      `${b.place} ${b.commodity} ${b.basis}`);
    return false;
  }
  /* An unbanded row has no converted basis to test, so the $3 rule cannot speak
     for it. That is stated rather than papered over: the row is published with
     basisUnit "unknown" and a consumer selecting on basis must skip it. */
  return true;
}

/* TWO FEEDS CAN QUOTE THE SAME ELEVATOR FOR THE SAME THING. Nine towns and one
 * operator overlap between them, so this is rare — but where it happens the
 * FIRST-PARTY READ WINS. We read that board off the elevator's own page; Barchart
 * is a redistributor and can be a refresh behind. The loser is kept in the file
 * under `supersededBy` rather than deleted, because a silently discarded
 * disagreement is the one nobody ever finds. */
/* A DROP INSIDE ONE FEED WAS THE SILENT ONE -- 2026-10-07. Only a drop
 * between the two feeds was recorded, so when two scraped boards shared a key
 * (ADM's three Fremont facilities, before facilityBranches()) the loser's row
 * vanished with `collisions` reading zero. Every same-feed drop is now listed
 * in `sameFeed` with both sources and both prices, so a key that still joins
 * two boards shows up in the run instead of on a farmer's screen. */
/* A WEEK OR HALF-MONTH IS NOT THE MONTH -- 2026-10-16. ADM Cedar Rapids posts
 * corn "Oct wk 2" at even and "October" at -23c. Both read as period 2026-10,
 * so the key joined them and the first row listed won: the card showed October
 * at even, 23c better than a load delivered on the October contract gets. 797
 * rows were dropped this way in one run (FH/LH November too). The window the
 * label names is now part of the key, so each is its own row; and a week or
 * half-month of the CURRENT month whose last day has passed (Central time) is
 * dropped as ended and counted, never left to stand in for the month.
 * Weeks are read as calendar sevens from the 1st (wk 2 = 8th-14th): the board
 * gives no dates, so a week is only called ended once its latest possible day
 * under that reading has gone. */
const MONTH_DAYS = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
export function subWindow(label) {
  const t = String(label ?? "").replace(/\(\d{4}-\d{2}\)\s*$/, "").trim();
  let m = /\b(?:wk|week)\.?\s*(\d)\b/i.exec(t);
  if (m) return { tag: `wk${m[1]}`, lastDay: Math.min(7 * Number(m[1]), 31) };
  /* "FH December", and "FHNovember" with no space (ADM writes both) */
  if (/^\s*FH(?=[\sA-Z]|$)/.test(t) || /\bfirst\s+half\b/i.test(t)) return { tag: "fh", lastDay: 15 };
  if (/^\s*LH(?=[\sA-Z]|$)/.test(t) || /\b(?:last|second)\s+half\b/i.test(t)) return { tag: "lh", lastDay: null };
  return { tag: "", lastDay: null };
}
function ctToday(nowMs) {
  const s = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric",
    month: "2-digit", day: "2-digit" }).format(new Date(nowMs));
  return { ym: s.slice(0, 7), day: Number(s.slice(8, 10)) };
}
function dedupe(rows, nowMs = Date.now()) {
  const seen = new Map();
  const collisions = [];
  const sameFeed = [];
  const endedWindows = [];
  const today = ctToday(nowMs);
  for (const b of rows) {
    const w = subWindow(b.delivery);
    if (w.tag && b.period === today.ym) {
      const [y, mo] = today.ym.split("-").map(Number);
      const last = w.lastDay == null ? MONTH_DAYS(y, mo) : Math.min(w.lastDay, MONTH_DAYS(y, mo));
      if (today.day > last) {
        endedWindows.push({ place: b.place, crop: b.crop, period: b.period, delivery: b.delivery,
                            source: b.source, cash: b.cash });
        continue;
      }
    }
    const k = [b.place, b.crop, b.period, b.commodity, w.tag].join("␟");
    const prev = seen.get(k);
    if (!prev) { seen.set(k, b); continue; }
    const [win, lose] = prev.via === "scrape" ? [prev, b] : [b, prev];
    if (prev.via !== b.via) {
      collisions.push({ place: b.place, crop: b.crop, period: b.period,
                        kept: win.via, dropped: lose.via,
                        keptCash: win.cash, droppedCash: lose.cash });
    } else {
      sameFeed.push({ place: b.place, crop: b.crop, period: b.period, commodity: b.commodity,
                      kept: win.source, dropped: lose.source,
                      keptCash: win.cash, droppedCash: lose.cash });
    }
    seen.set(k, win);
  }
  return { rows: [...seen.values()], collisions, sameFeed, endedWindows };
}

export function summariseSameFeed(sameFeed) {
  const by = new Map();
  for (const c of sameFeed) {
    const k = [c.place, c.kept, c.dropped].join("␟");
    const e = by.get(k) || { place: c.place, kept: c.kept, dropped: c.dropped, rows: 0, priceDiffers: 0 };
    e.rows++;
    if (c.keptCash !== c.droppedCash) e.priceDiffers++;
    by.set(k, e);
  }
  return [...by.values()].sort((a, b) => b.priceDiffers - a.priceDiffers || b.rows - a.rows);
}

/* THE JOIN KEYS COME FROM THE DIRECTORY, NOT FROM HERE.
 * scripts/build_directory.mjs gives every elevator its permanent elevId
 * (lib/elevid.mjs, ledger data/elevator-ids.jsonl) and its county FIPS
 * (lib/county.mjs). This only copies them by source id, so the feed and the
 * map can never name one yard two ways. A source the directory does not hold
 * yet (added since the last directory build) gets nulls, not an id made up
 * here: an id minted twice in two places is how permanent ids stop being. */
export function idsFromDirectory(dir) {
  const out = new Map();
  for (const e of dir?.elevators ?? [])
    if (e && e.id && e.elevId)
      out.set(e.id, { elevId: e.elevId, fips: e.fips ?? null, fipsVia: e.fipsVia ?? null, fipsSure: e.fipsSure ?? null });
  return out;
}

/* ── EVERY LOCATION WE KNOW IS LISTED, PRICED OR NOT (2026-12-09) ──────────
 * Sig's rule (STANDING-DECISIONS Nov 10): never drop an elevator because we
 * cannot get a price; keep it listed and its town page indexed. Until today a
 * board that posted no current bid (data/index.json emptyBoard, e.g.
 * fsgrain-sycamore), a board withdrawn past its window, a board not asked this
 * pass with no good file, and a manifest not yet polled all left this feed
 * entirely, so agsist could not name them.
 *
 * `listed` in merged-all.json names each such location once: where it is
 * (the same place key, town and pin rules as a priced row) and why it has no
 * row here. It carries NO price, so nothing that counts, ranks or takes a
 * middle can read one from it. `noBid` says why, in one of three words:
 *   "no-current-bid"  read, and the board posts no bid that is still open
 *   "not-read"        not read lately (site down, refused, not asked, withdrawn)
 *   "not-read-yet"    a manifest the poller has not reached yet
 * `lastPricedAt` is the last time it posted a price we read, when we have one.
 * A relay (a board that posts another board's bids) says so in `sameBidsAs`. */
export function listedLocations({ index, kept, files, places, idsOf = new Map(), tt = null }) {
  const priced = new Set(kept.map((b) => b.source));
  const pricedPlaces = new Set(kept.map((b) => `${b.state}|${b.place}`));
  /* One yard read two ways (oneBoardPerYard) or one place on two boards
     (dedupe) is already listed by the board that priced it. */
  const regs = (f) => [].concat(f?.registryId ?? []).filter(Boolean);
  const pricedRegs = new Set([...priced].flatMap((id) => regs(files.get(id))));
  const retired = retiredSourceIds(files);
  const branches = facilityBranches(index.sources, files);
  const out = [];
  const seen = new Set();
  const add = (id, s, noBid) => {
    const f = files.get(id) ?? {};
    const state = s.usState ?? f.state ?? null;
    if (regs(f).some((r) => pricedRegs.has(r))) return;
    const g = coordOf({ id, lat: s.lat ?? f.lat ?? null, lon: s.lon ?? f.lon ?? null, latPrecision: f.latPrecision ?? null }, places);
    const branch = (branches.get(id) ?? branchOf(s)) || null;
    if (pricedPlaces.has(`${state}|${placeKey(s.operator, branch, s.location, state)}`)) return;
    const town = tt ? displayTown({ city: s.location, state, zip: s.zip ?? f.zip ?? null, lat: g.lat, lon: g.lon, via: "scrape", source: id }, places, tt) : { town: null };
    out.push({
      source: id, place: placeKey(s.operator, branch, s.location, state),
      operator: s.operator ?? null, branch, city: s.location ?? null, town: town.town ?? null, state,
      zip: s.zip ?? f.zip ?? null, lat: g.lat, lon: g.lon, precision: g.precision,
      noBid, status: s.status ?? null,
      lastPricedAt: s.pricedAt ?? null, checkedAt: s.checkedAt ?? null,
      elevId: idsOf.get(id)?.elevId ?? null, fips: idsOf.get(id)?.fips ?? null,
      ...(f.needsTown ? { needsTown: true } : {}),
      ...(f.placedBy ? { placedBy: f.placedBy } : {}),
      ...(f.deliveryPoint ? { deliveryPoint: f.deliveryPoint } : {}),
      ...(f.sameBidsAs ? { sameBidsAs: f.sameBidsAs } : {}),
    });
    seen.add(id);
  };
  for (const s of index.sources) {
    if (priced.has(s.id) || seen.has(s.id)) continue;
    if (s.inMerge === false || retired.has(s.id)) continue;
    const empty = s.emptyBoard === true || (s.status === "ok" && !s.rows);
    add(s.id, s, empty ? "no-current-bid" : s.status === "ok" ? "no-current-bid" : "not-read");
  }
  for (const [id, f] of files) {
    if (seen.has(id) || priced.has(id) || retired.has(id) || f.inMerge !== true) continue;
    if (index.sources.some((s) => s.id === id)) continue;
    add(id, { id, operator: f.operator, location: f.location, usState: f.state, zip: f.zip, lat: f.lat, lon: f.lon }, "not-read-yet");
  }
  /* A BOARD WE STOPPED READING STAYS LISTED (2026-12-21). The owner stopped
     reading every board on one host (#61: 157 ADM, POET Grain and Bacres Grain
     sources, enabled false) and kept every location on the site. A source
     switched off with keepListed: true is listed "not-read" from its own
     manifest, with NO lastPricedAt: nothing read from that board is carried,
     not even when it last posted. Its leftover board file is still dropped
     (retiredSourceIds), so no old price reaches the feed. */
  for (const [id, f] of files) {
    if (f.enabled !== false || f.keepListed !== true || f.retired || seen.has(id) || priced.has(id)) continue;
    add(id, { id, operator: f.operator, location: f.location, usState: f.state, zip: f.zip, lat: f.lat, lon: f.lon }, "not-read");
  }
  return out.sort((a, b) => a.source.localeCompare(b.source));
}

function main() {
  const idxPath = join(ROOT, "data", "index.json");
  const plPath = join(ROOT, "geocodes", "places.json");
  for (const [p, what] of [[idxPath, "data/index.json"], [plPath, "geocodes/places.json"]]) {
    if (!existsSync(p)) { console.error(`missing ${what} — this build reads it, it does not create it`); process.exit(1); }
  }
  const index = JSON.parse(readFileSync(idxPath, "utf8"));
  const places = JSON.parse(readFileSync(plPath, "utf8"));

  /* NOW IS THE RUN'S CLOCK, NOT THE INDEX'S STAMP.
     `index.generated` is when the poll finished. Ages measured against it
     would freeze the moment the poller stopped -- so a reader that has been
     dead for a day would judge every held price to be seconds old and publish
     all of it. --now is for tests, which need a fixed clock; the default is
     the real one, and Rule 8 applies to the clock too. */
  const nowArg = arg("--now", null);
  const nowMs = nowArg ? Date.parse(nowArg) : Date.now();
  if (!Number.isFinite(nowMs)) { console.error(`--now ${nowArg} is not a date`); process.exit(1); }

  const scrapeTally = new Tally(), bcTally = new Tally(), keepTally = new Tally();
  console.log("reading the scraped boards…");
  const withdrawn = [];
  const files = sourceFiles();
  let rows = readScraped(index, places, scrapeTally, nowMs, withdrawn, files);
  /* Kept, flagged, never dropped: see holdNotRealBids(). */
  rows = holdNotRealBids(rows, files);
  /* THE PHONE IS A FACT ABOUT THE ELEVATOR, NOT ABOUT A BID, so it rides on
     the shard header, never on 20,000 rows -- and not on the index either:
     merged-index.json is the one file every phone downloads before it can draw
     anything, and 1,000 phone numbers cost it 8 KB gzipped for a field no
     index reader needs. The index carries the poller's copy; the source file
     is the owner and fills a gap. */
  const phoneOf = new Map();
  /* The same idea for a portal elevator's listing facts: the source file owns
     them (scripts/portal-sources.mjs writes it from the agsist feed). */
  const infoOf = new Map();
  const dirPath = join(ROOT, "data", "directory.json");
  let idsOf = new Map();
  try { idsOf = idsFromDirectory(JSON.parse(readFileSync(dirPath, "utf8"))); }
  catch { console.log("  data/directory.json not readable: elevId and fips are null this run"); }
  for (const s of index.sources) {
    const ph = String(s.phone || files.get(s.id)?.phone || "").trim();
    if (ph) phoneOf.set(s.id, ph);
    const pi = files.get(s.id)?.portal ?? s.portal;
    if (pi && typeof pi === "object") infoOf.set(s.id, pi);
  }
  const liveBoards = index.sources.filter((s) => s.status === "ok").length;
  const held = new Set(rows.filter((r) => r.stale).map((r) => r.source)).size;
  console.log(`  ${rows.length} bids from ${liveBoards} live boards` +
    (held ? ` + ${held} held boards (last good price, inside the ${WITHDRAW_H}h window)` : ""));
  scrapeTally.report("scrape");
  const heldRows = rows.filter((r) => r.sourceStatus === "held");
  if (heldRows.length)
    console.log(`  ${heldRows.length} rows on ${new Set(heldRows.map((r) => r.source)).size} board(s) kept but held `
      + `(not a real bid, or held by hand): ${[...new Set(heldRows.map((r) => r.source))].slice(0, 6).join(", ")}`);

  /* SAID WHERE IT WILL BE SEEN, GROUPED BY OPERATOR.
     One annotation, not thirty-nine: a run summary with thirty-nine warnings on
     it is a run summary nobody reads either. Operators first, biggest first,
     because "CHS High Plains, 19 locations" is a thing to go and fix and
     "chshighplains-akron" is not. */
  if (withdrawn.length) {
    const byOp = new Map();
    for (const w of withdrawn) byOp.set(w.operator, (byOp.get(w.operator) ?? 0) + 1);
    const named = [...byOp.entries()].sort((a, b) => b[1] - a[1])
      .map(([op, n]) => `${op} (${n})`);
    console.error(`::warning title=${withdrawn.length} source(s) withdrawn from the feed`
      + `::Their last good price is past the ${WITHDRAW_H}h window, so nothing is published for `
      + `them at all: ${named.slice(0, 8).join(", ")}`
      + `${named.length > 8 ? ` and ${named.length - 8} more operator(s)` : ""}. `
      + `Example: ${withdrawn[0].id} — ${withdrawn[0].why}.`);
  }

  let unknownPlaces = new Map(), barchartRead = 0;
  const bcPath = arg("--barchart", join(ROOT, "data", "barchart.json"));
  if (has("--no-barchart")) {
    console.log("\n--no-barchart: the Barchart half is switched off for this run.");
  } else if (!existsSync(bcPath)) {
    console.log(`\nno Barchart file at ${bcPath} — building from the scraped boards alone.`);
    console.log("  (this is a smaller feed, not a broken one; the count below says so)");
  } else {
    console.log("\nreading Barchart…");
    const bc = JSON.parse(readFileSync(bcPath, "utf8"));
    if (bc.full === false) {
      console.error("REFUSED: that Barchart file is the slim browser copy, not the full run.");
      console.error("  It carries only the rows a page needed. Merging it would publish a");
      console.error("  fraction of the feed while reporting a whole one. Point --barchart at");
      console.error("  the complete output of fetch_barchart.mjs.");
      process.exit(1);
    }
    const r = readBarchart(bc, places, bcTally);
    barchartRead = r.out.length; unknownPlaces = r.unknownPlaces;
    rows = rows.concat(r.out);
    console.log(`  ${barchartRead} bids matched to a geocoded place`);
    bcTally.report("barchart");
  }

  const misfiled = Object.entries(scrapeTally.n)
    .filter(([k]) => k.startsWith("a merged shard filed in data/"))
    .reduce((a, [, n]) => a + n, 0);
  if (misfiled) {
    console.log(`\n${misfiled} MERGED SHARD(S) SIT IN data/ RATHER THAN data/merged/.`);
    console.log("  Harmless to the feed — they are skipped — but they clutter the board");
    console.log("  directory and every run from here will report them. Delete them: they");
    console.log(`  are the files directly in data/ whose schema is "${SHARD_SCHEMA}".`);
    console.log("  scripts/tidy_shards.mjs --write does it in one pass.");
  }

  console.log("\nguards…");
  rows = rows.filter((b) => keepable(b, keepTally));
  keepTally.report("guards");

  const { rows: kept, collisions, sameFeed, endedWindows } = dedupe(rows, nowMs);
  console.log(`\ndedupe: ${rows.length} -> ${kept.length}`);
  /* NO FUTURES PRICE IN THE FEED (CME DS-45, 2026-12-21; lib/ds45.mjs). Every
     row keeps its cash, basis and futuresMonth; futuresCents is written null,
     whatever the board file still carries. After every check above that reads it. */
  const withheldFutures = withholdRows(kept);
  if (withheldFutures) console.log(`  futures price withheld on ${withheldFutures} row(s) (exchange display rule)`);
  /* A board held because its "cash" is the futures price publishes no price
     for those rows (owner, 2026-12-22): the rows, the place and heldWhy stay. */
  const panelRows = withholdPanelCash(kept);
  if (panelRows) console.log(`  no price on ${panelRows} row(s) of boards whose cash is the futures price`);
  if (endedWindows.length) {
    console.log(`  ${endedWindows.length} week or half-month row(s) of this month dropped as ended, e.g.`);
    for (const e of endedWindows.slice(0, 5)) console.log(`     ${e.place} ${e.crop} "${e.delivery}" ${e.cash}`);
  }
  if (sameFeed.length) {
    const otherBoard = sameFeed.filter((c) => c.kept !== c.dropped);
    console.log(`  ${sameFeed.length} row(s) dropped inside one feed (same place, crop, period and label); `
      + `${otherBoard.length} of them from a DIFFERENT board than the one kept:`);
    for (const c of otherBoard.slice(0, 10)) {
      console.log(`     ${c.place} ${c.commodity} ${c.period}  kept ${c.kept} ${c.keptCash} over ${c.dropped} ${c.droppedCash}`);
    }
  }
  if (collisions.length) {
    console.log(`  ${collisions.length} place/crop/period quoted by BOTH feeds; the first-party read wins:`);
    for (const c of collisions.slice(0, 10)) {
      console.log(`     ${c.place} ${c.crop} ${c.period}  kept ${c.kept} ${c.keptCash} over ${c.dropped} ${c.droppedCash}`);
    }
  }

  const byCrop = {}, byVia = {}, byState = {}, byPeriodVia = {};
  /* Published so nobody has to trust that the network is all in one money.
     `byCurrencyVia` is the more useful of the two: it says how much of the
     feed's currency was READ off the elevator's own payload and how much was
     taken from which side of a border it sits on. */
  const byCurrency = {}, byCurrencyVia = {};
  const placesSeen = new Set();
  let unmappable = 0, noState = 0, noCoord = 0;
  /* Boards posting a month that has gone. Not an error here and not dropped:
     published so the number is visible in the run instead of being discovered
     downstream by somebody reading a price he cannot take. */
  let pastPeriod = 0; const pastPeriodLabels = {};
  for (const b of kept) {
    if (!b.mappable) {
      unmappable++;
      if (!b.state) noState++;
      if (b.lat == null) noCoord++;
    }
    byCrop[b.crop] = (byCrop[b.crop] || 0) + 1;
    byVia[b.via] = (byVia[b.via] || 0) + 1;
    byState[b.state] = (byState[b.state] || 0) + 1;
    byPeriodVia[b.periodVia] = (byPeriodVia[b.periodVia] || 0) + 1;
    if (b.periodPast) { pastPeriod++; pastPeriodLabels[b.delivery] = (pastPeriodLabels[b.delivery] || 0) + 1; }
    byCurrency[b.currency] = (byCurrency[b.currency] || 0) + 1;
    byCurrencyVia[b.currencyVia] = (byCurrencyVia[b.currencyVia] || 0) + 1;
    placesSeen.add(b.place);
  }

  const out = {
    schema: SCHEMA,
    generated: new Date().toISOString().replace(/\.\d+Z$/, "Z"),
    note: "One row per elevator, crop, delivery period and commodity label. `commodity` and "
        + "`delivery` are the board's own words, never rewritten. `crop` and `period` are derived "
        + "here so a consumer can group like with like — `periodVia` says how each period was "
        + "arrived at, and an inferred year says so. Nothing is averaged. Rows that could not be "
        + "read are dropped and counted under `dropped`, never quietly omitted.",
    sources: {
      scrape: { rows: byVia.scrape || 0, boards: index.sources.filter((s) => s.status === "ok").length,
                generated: index.generated },
      barchart: { rows: byVia.barchart || 0, matched: barchartRead,
                  facilitiesNotYetInDirectory: unknownPlaces.size },
    },
    counts: {
      rows: kept.length, places: placesSeen.size,
      byCrop, byVia, byState, byPeriodVia, byCurrency, byCurrencyVia,
      collisionsBetweenFeeds: collisions.length,
      /* See dedupe(). Rows dropped because another row of the SAME feed held
         the same place, crop, period and label; listed in `sameFeedDrops`. */
      droppedSameFeed: sameFeed.length,
      /* See dedupe(): a week or half-month of this month that has ended. */
      droppedEndedWindows: endedWindows.length,
      /* Rows whose delivery month had already gone when the board was read.
         The label is the board's own words, so a repeat offender is named. */
      periodAlreadyPast: pastPeriod,
      periodAlreadyPastLabels: Object.fromEntries(
        Object.entries(pastPeriodLabels).sort((a, b) => b[1] - a[1]).slice(0, 25)),
      /* Real prices that cannot go on a map. Published so the map is never
         mistaken for the whole feed. */
      unmappable, unmappableNoCoordinate: noCoord, unmappableNoState: noState,
    },
    dropped: { scrape: scrapeTally.n, barchart: bcTally.n, guards: keepTally.n },
    collisions,
    /* One line per pair of boards, not per row: this file is what a phone
       downloads, and 818 rows of detail cost it 20 KB gzipped. The rows count
       and how many disagreed on price say whether a pair is one elevator filed
       twice (every price equal) or two elevators wrongly sharing a key. */
    sameFeedDrops: summariseSameFeed(sameFeed),
    /* Named so the directory job can pick them up. A facility Barchart prices
     * that we cannot place is a gap with an address, not a mystery. */
    facilitiesNotYetInDirectory: [...unknownPlaces.entries()]
      .sort((a, b) => b[1] - a[1]).map(([place, rows]) => ({ place, rows })),
    bids: kept,
  };

  /* ── ONE FILE WAS THE WRONG SHAPE, AND THE ARITHMETIC SAYS SO ──────────────
   *
   * The first cut wrote every bid into data/merged.json. Measured against the
   * committed sample: 701 bytes a row, 43.7 bids per facility, and a grid that
   * reaches 1,802 facilities.
   *
   *      1,802 x 43.7 x 701  =  about 55 MB, in one file
   *
   * GitHub warns over 50 MB and refuses over 100, and raw.githubusercontent.com
   * would be handing that to a browser to draw a map with. It was fine at the
   * 3,274 scraped rows it was built against and would have failed the week the
   * grid was switched on — the worst kind of defect, because the small case
   * works.
   *
   * SO IT IS SPLIT THE WAY THIS REPOSITORY ALREADY SPLITS THINGS: an index
   * beside per-item detail, exactly as data/index.json sits beside the 356
   * board files.
   *
   *   data/merged-index.json     one row per place, the best bid per crop,
   *                              about 1 MB at 2,500 places. A map, a "near me"
   *                              card and a state roll-up need nothing else.
   *   data/merged/<place>.json   that place's every bid, about 30 KB, fetched
   *                              when somebody clicks the pin.
   *
   * A shard is only rewritten when its contents change, so a place whose board
   * did not move makes no new git object — which is the same reason the 356
   * board files are affordable at a ten-minute cadence. */
  const outDir = arg("--shard-dir", join(ROOT, "data", "merged"));
  mkdirSync(outDir, { recursive: true });

  const byPlace = new Map();
  for (const b of kept) {
    if (!byPlace.has(b.place)) byPlace.set(b.place, []);
    byPlace.get(b.place).push(b);
  }

  const placeRows = [];
  let shardsWritten = 0, shardsUnchanged = 0, phonesSet = 0;
  const tt = townTables();
  const townLog = { set: [], empty: [] };
  for (const [place, bids] of byPlace) {
    /* BEST IS PER CROP AND PER PLACE, AND IT IS NOT A COMPARISON ACROSS
       PERIODS. A October bid and a July-next-year bid are different markets;
       picking the higher number across them would recreate the averaging fault
       this whole file exists to avoid. So `best` carries the top cash bid for
       each crop AND the period it is for, and a consumer that needs one period
       reads the shard. */
    const { best, bestSpecial } = bestOf(bids);

    /* See nearestOpen() above for why this is not `best`, and why a premium
       grade or a delivery far out is never in it. */
    const nowSide = { special: {}, later: {} };
    const now = nearestOpen(bids, nowMs, nowSide);
    nowSide.later = laterOnly(now, nowSide.later);

    const f = bids[0];
    const slug = shardName(place);
    const town = displayTown(f, places, tt);
    /* On every row as well, so merged-all.json and the shard rows carry it:
       agsist's build reads merged-all.json, not the index. */
    for (const b of bids) b.town = town.town;
    if (town.town) townLog.set.push(`${f.city}, ${f.state} -> ${town.town} (${town.townVia})`);
    else if (town.townWhy) townLog.empty.push(`${f.city}, ${f.state}: ${town.townWhy}`);
    const phone = bids.map((b) => phoneOf.get(b.source)).find(Boolean) || null;
    if (phone) phonesSet++;
    placeRows.push({
      place, shard: `merged/${slug}.json`,
      operator: f.operator, branch: f.branch, city: f.city,
      /* For display only; see displayTown(). null unless `city` is a name. */
      town: town.town, townVia: town.townVia, state: f.state,
      lat: f.lat, lon: f.lon, precision: f.precision, mappable: f.mappable,
      via: f.via, source: f.source,
      /* Permanent id and county (see idsFromDirectory). Two fields only: the
         index is what every phone downloads first; how the county was found
         is in the shard. */
      elevId: idsOf.get(f.source)?.elevId ?? null, fips: idsOf.get(f.source)?.fips ?? null,
      bids: bids.length,
      /* FOR A CONSUMER THAT RENDERS A DOLLAR SIGN. 16 of the 11,797 rows in
         the live file are CAD. A page drawing "$" + number in front of a
         reader in Michigan must be able to tell, and asking it to fetch the
         place shard to find out defeats the point of the index. */
      currency: f.currency || null,
      zip: f.zip || null,
      crops: [...new Set(bids.map((b) => b.crop))].sort(),
      periods: [...new Set(bids.map((b) => b.period))].sort(),
      best, now, pricedAt: f.pricedAt, checkedAt: f.checkedAt,
      ...(Object.keys(bestSpecial).length ? { bestSpecial } : {}),
      ...(Object.keys(nowSide.special).length ? { nowSpecial: nowSide.special } : {}),
      ...(Object.keys(nowSide.later).length ? { nowLater: nowSide.later } : {}),
    });
    const info = bids.map((b) => infoOf.get(b.source)).find(Boolean) || null;
    const shard = shardOf(place, bids, town, phone, info, idsOf.get(f.source) ?? { elevId: null, fips: null });
    const path = join(outDir, `${slug}.json`);
    const text = JSON.stringify(shard, null, 1);
    /* Compare before writing. An identical rewrite still updates the mtime and
       still shows as a change to anything watching the tree. */
    if (existsSync(path) && readFileSync(path, "utf8") === text) { shardsUnchanged++; continue; }
    writeFileSync(path, text);
    shardsWritten++;
  }
  placeRows.sort((a, b) => a.place.localeCompare(b.place));

  /* A SHARD FOR A PLACE THAT NO LONGER HAS BIDS IS A LIE WITH A DATE ON IT.
     Named, not deleted — this script does not remove files it did not make in
     this run, and a stale shard the index does not point at is harmless until
     somebody has looked at why it went quiet. */
  const live = new Set([...byPlace.keys()].map(shardName));
  const orphanShards = existsSync(outDir)
    ? readdirSync(outDir).filter((f) => f.endsWith(".json") && !live.has(f.replace(/\.json$/, "")))
    : [];

  out.shards = { dir: "data/merged", written: shardsWritten, unchanged: shardsUnchanged,
                 orphaned: orphanShards };
  /* Every display town named, and every name left without one and why, so the
     list can be read without re-running anything. */
  out.counts.displayTown = { set: townLog.set.length, empty: townLog.empty.length };
  out.counts.placesWithPhone = phonesSet;
  out.displayTown = { set: townLog.set.sort(), empty: townLog.empty.sort() };
  console.log(`\ndisplay town: ${townLog.set.length} place(s) whose city is a name got a town; `
    + `${townLog.empty.length} left empty`);
  const indexOut = { ...out, bids: undefined, places: placeRows };
  delete indexOut.bids;

  /* THE BULK FILE, FOR A CONSUMER THAT NEEDS EVERY ROW ONCE.
   *
   * The index-plus-shards split above is right for a browser: cash-bids.html
   * fetches the handful of shards near one ZIP and nothing else. It is wrong
   * for a BUILD. agsist's fetch_bids.py merges this whole network into the
   * feed its basis map and futures cards read, every half hour, server side --
   * and against shards that is 1,056 HTTPS requests a run (~10 MB, ~14 GB of
   * Pages bandwidth a month) with no way to bound it.
   *
   * The index cannot serve that consumer either, and this is the measurable
   * reason: `best` above is the top CASH bid per crop, deliberately not a
   * comparison across periods -- so 1,467 of the best rows are 2027 contracts.
   * A card built from them shows a deferred price as today's cash, which is
   * exactly the fault the shards exist to let a consumer avoid. Measured
   * 2026-09-22: `best` was the highest-priced row in 112 of 112 place/crop
   * pairs and the nearest delivery in 15 of them.
   *
   * So: one flat file, every row, the same field names the shards use, so a
   * consumer reads one shape whichever it fetches. 3 MB raw and about 170 KB
   * gzipped -- the same order as merged-index.json, which is already rewritten
   * every run, and git deltas successive versions of it cheaply. */
  const listed = listedLocations({ index, kept, files, places, idsOf, tt });
  const listedBy = {};
  for (const l of listed) listedBy[l.noBid] = (listedBy[l.noBid] ?? 0) + 1;
  console.log(`\nlisted with no row: ${listed.length} location(s)`, listedBy);
  const allOut = {
    schema: "agsist-merged-all/1",
    generated: out.generated,
    note: "Every merged bid row, flat, for a server-side consumer that needs "
        + "all of them in one request. Same field names as data/merged/*.json. "
        + "A browser should read merged-index.json plus the shards it needs "
        + "instead -- see the header of scripts/merge_bids.mjs.",
    counts: { ...out.counts, listed: listed.length, listedBy },
    /* source -> { elevId, fips, fipsVia, fipsSure } for every source with a
       row here, so a server-side join need not fetch the directory. */
    elevators: Object.fromEntries([...new Set(kept.map((b) => b.source))].sort()
      .filter((sid) => idsOf.has(sid)).map((sid) => [sid, idsOf.get(sid)])),
    bids: kept,
    /* Every location with no row above, and why (listedLocations). No price. */
    listed,
  };
  const allPath = arg("--out-all", join(ROOT, "data", "merged-all.json"));
  writeFileSync(allPath, JSON.stringify(allOut));
  console.log(`\nwrote ${allPath}`);
  console.log(`  ${kept.length} rows, ${(statSync(allPath).size / 1048576).toFixed(2)} MB`);

  const outPath = arg("--out", join(ROOT, "data", "merged-index.json"));
  writeFileSync(outPath, JSON.stringify(indexOut, null, 1));
  console.log(`\nwrote ${outPath}`);
  console.log(`  ${placeRows.length} places, ${(statSync(outPath).size / 1048576).toFixed(2)} MB`);
  console.log(`  shards: ${shardsWritten} written, ${shardsUnchanged} unchanged`
            + `${orphanShards.length ? `, ${orphanShards.length} orphaned (named, not deleted)` : ""}`);
  if (orphanShards.length) for (const o of orphanShards.slice(0, 8)) console.log(`     ${o}`);
  console.log(`  ${kept.length} bids across ${placesSeen.size} places in ${Object.keys(byState).length} states`);
  console.log(`  by crop:`, byCrop);
  console.log(`  by feed:`, byVia);
  if (unmappable) {
    console.log(`  ${unmappable} rows carry a price but cannot be mapped `
      + `(${noCoord} without a coordinate, ${noState} without a state). Kept, flagged, counted.`);
  }
  return 0;
}

if (import.meta.url === `file://${process.argv[1]}`) process.exit(main());
export { placeKey, row, keepable, dedupe, Tally, shardName };

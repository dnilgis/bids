/* BUSHEL'S 8.0.0 FRONT END, AND THE PUBLIC BID LIST IT ASKS FOR -- 2026-12-28.
 *
 * From Dec 23 the CHS regions' and Michigan Ag's Bushel pages load the 8.0.0
 * front end. It asks GetPublicBidsList and never GetBidsList, so the reader
 * waited 45 seconds a page for an address the page no longer asks, and on
 * Dec 28 139 Bushel boards were broken. River Country, Synergy, Northside and
 * Meyer Brothers still read on GetBidsList with priced rows that day, so both
 * addresses are listened for. Nothing refused us.
 *
 * WHAT IS REAL HERE AND WHAT IS NOT.
 *   - The request list is the one poll run 52372529341 printed for
 *     chs-texoma-frederick at 19:51 UTC Dec 28, copied as it was.
 *   - The body's SHAPE is the one bushel probe run 52407689647 printed for CHS
 *     Texoma's page (keys and types, values taken out): the GetBidsList levels
 *     key for key, with futuresPrice, futuresChange and futuresChangeSign null
 *     on every bid and futuresSymbol present.
 *   - The prices are synthetic. No exchange futures price may be committed
 *     (lib/ds45.mjs), and the quotes this check needs are futures prices, so
 *     the quotes and the cash they are checked against are made up together,
 *     the way test/ds45.test.mjs does it.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { extract, checkNamed, parseSymbol, VERIFIED_NAMED } from "../lib/adapters/bushel.mjs";
import { BushelRefused } from "../lib/adapters/bushel-refused.mjs";
import { matchesTarget } from "../lib/cdp.mjs";
import { targetsOf, toConfig, PLATFORM_ALSO_ASKS } from "../lib/sources.mjs";
import { buildFile, Refused } from "../lib/board.mjs";
import { adapterFor, SHARED_PAGES } from "../lib/adapters/index.mjs";
import { sharedWarnings } from "../lib/quotes.mjs";

const OLD = "https://api.bushelpowered.com/api/markets/aggregator/bids/v1/GetBidsList";
const NEW = "https://api.bushelpowered.com/api/markets/aggregator/bids/v1/GetPublicBidsList";
const manifest = (id) => JSON.parse(readFileSync(new URL(`../sources/${id}.json`, import.meta.url), "utf8"));

/* poll run 52372529341, chs-texoma-frederick, the hosts and paths it printed
   (the log keeps host + path; the scheme is put back as the browser saw it). */
const SEEN_DEC28 = [
  "cdn.cookielaw.org/scripttemplates/otSDKStub.js",
  "bushel-web-offers-prod-assets.cdn.bushelops.com/8.0.0/cash-bids-front-end.DBcZgXYG.js",
  "cdn.cookielaw.org/consent/31e3af97-66fc-4a80-8077-76565b09f166/OtAutoBlock.js",
  "bushel-web-offers-prod-assets.cdn.bushelops.com/8.0.0/assets/rolldown-runtime-BWaJ3C7D.js",
  "bushel-web-offers-prod-assets.cdn.bushelops.com/8.0.0/assets/useFrontEndProps-C7NPwwai.js",
  "bushel-web-offers-prod-assets.cdn.bushelops.com/8.0.0/assets/vendor-CPNQL49Y.js",
  "geolocation.onetrust.com/cookieconsentpub/v1/geo/location",
  "api.bushelpowered.com/api/markets/aggregator/config/v1/GetMarketsConfig",
  "cdn.cookielaw.org/scripttemplates/202611.1.0/otBannerSdk.js",
  "api.bushelpowered.com/api/markets/aggregator/bids/v1/GetPublicBidsList",
].map((u) => `https://${u}`);

test("Dec 28: the page asked GetPublicBidsList, which the old target never matched", () => {
  const src = manifest("chs-texoma-frederick");
  assert.equal(src.url, OLD);
  assert.equal(SEEN_DEC28.filter((u) => matchesTarget(u, src.url)).length, 0,
    "the old target matched something on the Dec 28 page: this test no longer describes the failure");
  const hit = SEEN_DEC28.filter((u) => matchesTarget(u, targetsOf(src)));
  assert.deepEqual(hit, [NEW], "the new target list must match the public list and nothing else on the page");
});

test("a page still on GetBidsList is read too, and a plain target is matched as before", () => {
  const src = manifest("chs-texoma-frederick");
  assert.ok(matchesTarget(`${OLD}?x=1`, targetsOf(src)));
  assert.ok(!matchesTarget("https://evil.test/api/markets/aggregator/bids/v1/GetPublicBidsList", targetsOf(src)));
  assert.ok(!matchesTarget(NEW, OLD), "a string target is exact, as it always was");
  /* Only Bushel's first-generation address has a second one. */
  assert.equal(targetsOf({ platform: "bushel", url: "https://futures.bushelops.com/api/v1/cash-bids" }),
    "https://futures.bushelops.com/api/v1/cash-bids");
  assert.equal(targetsOf({ platform: "dtn-cs", url: OLD }), OLD);
  assert.deepEqual(Object.keys(PLATFORM_ALSO_ASKS), ["bushel"]);
});

/* ── the body ─────────────────────────────────────────────────────────── */

const FREDERICK = "4b83c408-7651-41ea-93c2-46d48cfc5531";
const HINTON = "5dfe644d-d55b-4075-9ef4-6ed071a91cc9";
/* Synthetic quotes, in the shape lib/quotes.mjs hands an adapter. */
const QUOTES = [
  { symbol: "ZCH27", root: "ZC", grain: "corn", lastCents: 450, priced: true, source: "agricharts-feed" },
  { symbol: "ZCK27", root: "ZC", grain: "corn", lastCents: 460, priced: true, source: "agricharts-feed" },
  { symbol: "KEH27", root: "KE", grain: "wheat", lastCents: 550, priced: true, source: "agsist" },
  { symbol: "ZSF27", root: "ZS", grain: "soybeans", lastCents: 1050, priced: true, source: "agricharts-feed" },
];
const bid = (description, bidPrice, basisPrice, futuresSymbol) => ({
  id: `b-${description}-${futuresSymbol}`, bidType: "cash", description, bidPrice, basisPrice,
  futuresPrice: null, futuresChange: null, futuresChangeSign: null, futuresSymbol, operations: { makeOffer: false },
});
const group = (displayName, bids) => ({
  id: displayName, displayName, commodity: { id: displayName, name: displayName },
  bidPriceUoM: "bu", bidPriceCurrency: "USD", basisPriceUoM: "bu", basisPriceCurrency: "USD",
  futuresPriceUoM: "bu", futuresPriceCurrency: "USD", bids,
});
/* Floor-cent cash against the synthetic quotes, as Bushel prices it. */
const body = (over = {}) => JSON.stringify({
  type: "bids",
  locations: [
    { id: FREDERICK, name: "Frederick", groups: over.frederick ?? [
      group("Milo", [bid("Jan 2027", "3.70", "-0.80", "ZCH27"), bid("Apr 2027", "3.85", "-0.75", "ZCK27")]),
      group("Wheat HRW", [bid("Jan 2027", "4.70", "-0.80", "KEH27"), bid("Jun 2027", "4.60", "-0.90", "KEH27")]),
    ] },
    { id: HINTON, name: "Hinton", groups: [
      group("Milo", [bid("Jan 2027", "3.75", "-0.75", "ZCH27")]),
      group("Soybeans", [bid("Jan 2027", "9.50", "-1.00", "ZSF27")]),
    ] },
  ],
  meta: { lastUpdated: "2026-12-28T19:45:00Z" },
});

test("the public list's rows read: contract named, no futures price, each stamped by the check", () => {
  const rows = extract(body(), NEW, { contracts: QUOTES });
  assert.equal(rows.length, 6);
  for (const r of rows) {
    assert.equal(r.futuresPrice, null, "no futures price may be put on a row the board did not price");
    assert.equal(r.verifiedBy, VERIFIED_NAMED);
    assert.match(r.futures, /^(ZC|KE|ZS)[FHK]27$/);
    assert.ok(r.quoteSource);
  }
  assert.deepEqual(rows.unreconciled ?? [], []);
});

test("without quotes the rows wait, and the refusal says why", () => {
  assert.throws(() => extract(body(), NEW), (e) => e instanceof BushelRefused
    && /name a futures contract and print no futures price/.test(e.message) && /no CBOT quotes/.test(e.message));
  assert.throws(() => extract(body(), NEW, { contracts: [] }), BushelRefused);
});

test("the manifest declares the alternative, so the board publishes; undeclared, it refuses as before", () => {
  const src = toConfig(manifest("chs-texoma-frederick"));
  assert.equal(src.identityAlternative, VERIFIED_NAMED);
  const built = buildFile(body(), { now: new Date("2026-12-28T19:51:00Z"), sourceUrl: NEW, source: src,
    extract: adapterFor("bushel", { contracts: QUOTES }) });
  assert.equal(built.file.bids.length, 4, "Frederick's four rows");
  assert.ok(built.file.bids.every((b) => b.futuresPriceCents === null && /^(ZC|KE)[HK]27$/.test(b.futuresMonth)));
  assert.deepEqual(built.quoteSources, { "agricharts-feed": 2, agsist: 2 }, "each row names the quote source that checked it");
  assert.throws(() => buildFile(body(), { now: new Date("2026-12-28T19:51:00Z"), sourceUrl: NEW,
    source: { ...src, identityAlternative: null }, extract: adapterFor("bushel", { contracts: QUOTES }) }),
  (e) => e instanceof Refused && /one structural guard off/.test(e.message));
});

test("a row is refused by name when its contract is the wrong grain, unquoted, or off the quote", () => {
  const frederick = [
    group("Milo", [bid("Jan 2027", "3.70", "-0.80", "ZCH27"), bid("Apr 2027", "3.85", "-0.75", "ZCK27"),
      bid("May 2027", "3.70", "-0.80", "ZSH27")]),                    // milo on a soybean contract
    group("Wheat HRW", [bid("Jan 2027", "4.70", "-0.80", "KEH27"), bid("Jun 2027", "4.60", "-0.90", "KEH27"),
      bid("Sep 2027", "4.70", "-0.80", "KEU27"),                         // not in the quotes
      bid("Jul 2027", "4.60", "-0.80", "KEH27")]),                       // 10c off the quote
  ];
  const rows = extract(body({ frederick }), NEW, { contracts: QUOTES });
  const why = rows.unreconciled.map((u) => u.why);
  assert.equal(rows.length, 6);
  assert.equal(why.length, 3, why.join(" | "));
  assert.ok(why.some((w) => /names ZSH27, which is not a ZC contract/.test(w)));
  assert.ok(why.some((w) => /names KEU27, which this pass's quotes do not price/.test(w)));
  assert.ok(why.some((w) => /does not land within 5c of KEH27/.test(w)));
  /* The run log is public and carries no futures price: a reason states the
     limit and the contract, never a quote or an implied figure. */
  for (const w of why) assert.doesNotMatch(w.replace(/\b\d+c\b/g, "").replace(/[A-Z]{2}[FGHJKMNQUVXZ]\d{2}/g, ""), /\d/, w);
});

test("most rows failing is a bad read, and the whole board is refused", () => {
  const wrong = QUOTES.map((q) => ({ ...q, lastCents: q.lastCents + 40 }));
  assert.throws(() => extract(body(), NEW, { contracts: wrong }),
    (e) => e instanceof BushelRefused && /6 of 6 row\(s\) on this board \(6 that name a contract and print no price\) do not fit/.test(e.message));
});

test("rows on one contract must agree with each other", () => {
  const rows = [
    { location: "A", commodity: "Corn", delivery: "Jan", cash: 3.70, basis: -0.80, perBushel: true, currency: "USD", futures: "ZCH27", impliedFuturesCents: 450 },
    { location: "B", commodity: "Corn", delivery: "Jan", cash: 3.71, basis: -0.80, perBushel: true, currency: "USD", futures: "ZCH27", impliedFuturesCents: 451 },
    { location: "C", commodity: "Corn", delivery: "Jan", cash: 3.75, basis: -0.80, perBushel: true, currency: "USD", futures: "ZCH27", impliedFuturesCents: 455 },
  ];
  const kept = checkNamed(rows, QUOTES);
  assert.equal(kept.length, 2);
  assert.match(kept.unreconciled[0].why, /disagrees with the other 2 row\(s\) on ZCH27 by more than 3c/);
});

test("a non-bushel or non-dollar row is never checked against a per-bushel dollar quote", () => {
  const base = { location: "A", delivery: "Jan", cash: 3.70, basis: -0.80, futures: "ZCH27", impliedFuturesCents: 450 };
  const kept = checkNamed([
    { ...base, commodity: "Corn", perBushel: true, currency: "USD" },
    { ...base, commodity: "Corn", perBushel: true, currency: "USD" },
    { ...base, commodity: "Corn (cwt)", perBushel: false, currency: "USD" },
  ], QUOTES);
  assert.equal(kept.length, 2);
  assert.match(kept.unreconciled[0].why, /not bid per bushel/);
  const cad = checkNamed([{ ...base, commodity: "Corn", perBushel: true, currency: "USD" },
    { ...base, commodity: "Corn", perBushel: true, currency: "USD" },
    { ...base, commodity: "Corn", perBushel: true, currency: "CAD" }], QUOTES);
  assert.match(cad.unreconciled[0].why, /bid in CAD/);
});

test("a board that still prints a futures price is untouched, and publishes without quotes", () => {
  const real = readFileSync(new URL("../fixtures/bushel-chsfarmersalliance.json", import.meta.url), "utf8");
  const a = extract(real, OLD), b = extract(real, OLD, { contracts: QUOTES });
  assert.deepEqual(b, a);
  assert.ok(a.every((r) => typeof r.futuresPrice === "number" && !r.verifiedBy));
  /* Priced and unpriced rows on one board, no quotes: the priced ones read,
     the unpriced ones are refused by name. */
  const mixed = JSON.parse(real);
  mixed.locations[0].groups[0].bids[0].futuresPrice = null;
  const rows = extract(JSON.stringify(mixed), OLD);
  assert.equal(rows.length, 23);
  assert.equal(rows.unreconciled.length, 1);
  assert.match(rows.unreconciled[0].why, /no CBOT quotes were supplied/);
});

test("symbols are read strictly", () => {
  assert.deepEqual(parseSymbol("ZCH27"), { root: "ZC", code: "H", yy: "27", symbol: "ZCH27" });
  assert.equal(parseSymbol("ZC H27"), null);
  assert.equal(parseSymbol("ZCA27"), null);
  assert.equal(parseSymbol(""), null);
});

test("every manifest on Bushel's first-generation address declares the named-contract check", () => {
  const dir = new URL("../sources/", import.meta.url);
  const on = readdirSync(dir).filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(readFileSync(new URL(f, dir), "utf8")))
    .filter((s) => s.platform === "bushel" && s.url === OLD);
  assert.ok(on.length >= 150, `only ${on.length} manifests on ${OLD}`);
  const missing = on.filter((s) => s.identityAlternative !== VERIFIED_NAMED).map((s) => s.id);
  assert.deepEqual(missing, []);
});

test("Bushel reads the shared quote pages, and says plainly what happens when none come back", () => {
  const spec = SHARED_PAGES.bushel;
  assert.ok(spec && spec.urls.length && spec.optional);
  const [line] = sharedWarnings("bushel", spec, ["HTTP 503"], null);
  assert.match(line, /boards that only name their contract refuse rather than publish unchecked/);
  assert.doesNotMatch(line, /every bushel source will refuse/);
});

test("one bad unpriced row on a priced board is refused by itself, not the board (checker repro, Dec 29)", () => {
  const real = readFileSync(new URL("../fixtures/bushel-chsfarmersalliance.json", import.meta.url), "utf8");
  const mixed = JSON.parse(real);
  mixed.locations[0].groups[0].bids[0].futuresPrice = null;
  const rows = extract(JSON.stringify(mixed), OLD, { contracts: [{ symbol: "ZCZ99", lastCents: 1, priced: true }] });
  assert.equal(rows.length, 23, "the 23 priced rows still read");
  assert.ok(rows.every((r) => typeof r.futuresPrice === "number"));
  assert.equal(rows.unreconciled.length, 1);
  assert.match(rows.unreconciled[0].why, /this pass's quotes do not price/);
  /* most of a board failing still refuses it, priced rows counted */
  const all = JSON.parse(real);
  for (const l of all.locations) for (const g of l.groups) for (const b of g.bids) b.futuresPrice = null;
  assert.throws(() => extract(JSON.stringify(all), OLD, { contracts: [{ symbol: "ZCZ99", lastCents: 1, priced: true }] }),
    (e) => e instanceof BushelRefused && /24 of 24 row\(s\) on this board/.test(e.message));
});

test("an unpriced row that states no currency is not taken to be in dollars", () => {
  const base = { location: "A", commodity: "Corn", delivery: "Jan", cash: 3.70, basis: -0.80, perBushel: true,
    futures: "ZCH27", impliedFuturesCents: 450 };
  const kept = checkNamed([{ ...base, currency: "USD" }, { ...base, currency: "USD" }, { ...base, currency: null }], QUOTES);
  assert.equal(kept.length, 2);
  assert.match(kept.unreconciled[0].why, /no currency is stated/);
  const nogroup = JSON.parse(body());
  for (const l of nogroup.locations) for (const g of l.groups) delete g.bidPriceCurrency;
  assert.throws(() => extract(JSON.stringify(nogroup), NEW, { contracts: QUOTES }),
    (e) => e instanceof BushelRefused && /no currency is stated/.test(e.message));
});

#!/usr/bin/env node
/* WHAT BOARD IS THIS CO-OPERATIVE RUNNING, AND WHAT DOES IT NEED FROM US?
 *
 * RECON. It writes nothing into data/ and publishes no number. The output is
 * the log.
 *
 * WHY THIS AND NOT dtn-probe.mjs
 *
 * dtn-probe answers "what is behind THIS DTN site id" and needs the site id
 * before it can ask. That was fine for one co-operative found by reading a
 * DevTools panel over Sig's shoulder. It does not scale to the ninety-two
 * operators the 2026-08-20 sweep turned up, and it only speaks DTN.
 *
 * This asks the prior question -- what does this page actually call? -- for a
 * LIST of pages in ONE run. The site id, the slug, the StoneX key, the AgHost
 * cid: all of them stop being inputs and become outputs.
 *
 * IT RUNS ON THE RUNNER. The workspace this was written in sits behind an
 * allowlist proxy that answers nothing for every elevator on earth; measured
 * 2026-08-20, curl to premiercooperative.com, api.dtn.com and agpartners.net
 * all returned 000. GitHub Actions has no such limit, and it already has the
 * Chromium this needs.
 *
 *   node scripts/discover.mjs <url> [url...]
 *   node scripts/discover.mjs --list probe-lists/discover-candidates.txt
 *
 * ONE PAGE AT A TIME, DELIBERATELY. These are other people's websites and the
 * point is to read a board they publish, not to be a load generator.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { captureAll, looksLikeData } from "../lib/cdp.mjs";
import { mayRead } from "../lib/robots.mjs";
import { stoppedHostOf } from "../lib/stopped-hosts.mjs";

/* HOW A PLATFORM IS RECOGNISED, and what it needs before it can be a source.
 *
 * `id` pulls the ONE fact a manifest cannot be written without. Where that is
 * absent the platform still matches -- knowing a board is Barchart and not
 * knowing its key is a better answer than "unknown", because it says which
 * adapter to write next. */
/* Flags that consume the argument after them. Anything here is not a URL. */
/* HOW HARD THIS SWEEP CURRENTLY TRIES. Bump it whenever the asking gets better
 * — a new fallback path, a smarter link scan, a longer wait — and every
 * "no-platform" verdict recorded under a lower number is asked again.
 *
 * This is the second time an improvement has invalidated old negatives. The
 * first was the follow-the-link change, patched by hand with a check for
 * triedBoardPages. The second was Sig auditing the very first row of the list I
 * gave him: Assumption Coop publishes a full board at /cashbids, a path the
 * fallback list did not contain, and the site's own link was missed because a
 * redirect meant the page body was never kept. Both were filed as "publishes no
 * bids online" — a claim about somebody's business, made from a bug.
 *
 * A negative is only as good as the test that produced it, so the test now
 * carries a number and the ledger remembers which one it used.
 *
 *   1  first sweep: home page only
 *   2  follow the operator's own Cash Bids link; conventional paths
 *   3  keep any same-site HTML (redirect-proof); /cashbids and eight more paths
 *   4  (2026-08-27 to 2026-12-21) a desktop Chrome label, because the default
 *      carried "HeadlessChrome" and sites served us a stripped page for it. Since
 *      2026-12-22 the browser says only AGSIST/1.0 (lib/ua.mjs, B16), and a site's
 *      robots.txt is asked before its page (lib/robots.mjs). acoop2.com answered with TWO responses
 *      and no third-party host at all; the same page in a browser is a full
 *      board. Every negative below this was possibly asked of a page nobody else
 *      is served.
 */
/* v5 — 2026-09-07. THE TEST GOT WIDER, SO THE NEGATIVES GET RE-ASKED.
 *
 * This file's own rule: "A VERDICT REACHED BY A WEAKER TEST IS NOT A VERDICT."
 * Two things changed that make a v4 `no-platform` weaker than a v5 one.
 *
 *   1. aghost has a `family` now, so a page calling api.aghost.net can report a
 *      near miss instead of a shrug. sunriseco-op.com called TWO aghost hosts
 *      and its record reads "no known platform".
 *   2. `--follow` exists. FALLBACK_PATHS has eleven conventional paths and a
 *      bare `.slice(0, 2)` asked two of them. Measured across the 268 sites
 *      filed no-platform: /cash-bids/ 180, /cashbids 172, /cash-bids 58, and
 *      not one of the other eight anywhere. Those 268 verdicts were reached
 *      without asking nine pages somebody had already written down.
 *
 * Bumping this is what makes them come round again, and it is the whole reason
 * the field exists. It costs a re-ask of 268 sites at up to --patience seconds
 * each, spread over the sweep's own budget; it does not touch a site already
 * identified, because finding a board is not made wrong by looking harder. */
/* v6 — 2026-09-07, hours after v5. A `gradable` signature exists now. The ten
 * poetgrain.com sites the v5 sweep re-filed as "no known platform" in run
 * 92318597788 were calling poet.gradable.com the whole time, four endpoints
 * each, and this probe had no name for it. Same rule as every bump before it:
 * a verdict reached by a weaker test is not a verdict. */
/* v7 — 2026-10-02. The cashbidssingle vendor's sites that publish at /cash-bids
 * load no "cashbidssingle" path, only the vendor stylesheet, which findFeeds
 * threw away with every other stylesheet. Eleven of the 259 "no-platform" sites
 * were this vendor when captured (runs 37051023446, 37051659428); five of them
 * now publish. Same rule as every bump: a verdict reached by a weaker test is
 * not a verdict, so the remaining no-platform sites are asked again. */
export const PROBE_VERSION = 7;

const VALUE_FLAGS = new Set(["--dump", "--patience", "--start", "--limit",
                             "--budget", "--list", "--ledger", "--follow",
                             "--dump-max"]);

export const SIGNATURES = [
  { platform: "dtn-cs", adapter: "lib/adapters/dtn-cs.mjs", family: /(^|\.)dtn\.com$/,
    test: (u) => /(^|\.)api\.dtn\.com$/.test(host(u)) && /\/markets\/sites\/[^/]+\/cash-bids/.test(path(u)),
    id: (u) => ({ siteId: path(u).match(/\/markets\/sites\/([^/]+)\/cash-bids/)?.[1] ?? null }) },

  { platform: "graindesk", adapter: "lib/adapters/graindesk.mjs", family: /graindiscovery\.com$/,
    test: (u) => /graindiscovery\.com$/.test(host(u)) && /\/api\/public-sites\//.test(path(u)),
    id: (u) => ({ slug: path(u).match(/\/api\/public-sites\/([^/]+)/)?.[1] ?? null }) },

  /* `family` IS WHAT LETS A NEAR MISS BE REPORTED, and three signatures did not
     have one — 2026-09-07. verdict() skips any signature without a family, so
     aghost, cashbidssingle and fragment could never produce a LEAD however
     plainly their vendor was on the page.
     sunriseco-op.com is the case. It called api.aghost.net AND charts.aghost.net
     and the 2026-08-28 run reported NO KNOWN PLATFORM, its only lead a dtn-cs
     one from content-services.dtn.com. AgHost is also a co-op website CMS, so
     the host does not prove a board is published there and this must NOT become
     a classification — which is exactly what a lead is: a line in the log saying
     which vendor they run, for a person to accept or dismiss in a glance. */
  { platform: "aghost", adapter: "lib/adapters/aghost.mjs", family: /aghost\.net$/,
    test: (u) => /aghost\.net$/.test(host(u)) || /\/index\.cfm/i.test(path(u)),
    id: (u) => ({ cid: param(u, "cid"), sid: param(u, "sid"), mid: param(u, "mid") }) },

  /* NO FAMILY, DELIBERATELY. A family is matched against a HOST, and this
     signature is a PATH — bigriverbids.com/cashbidssingle-2121 — so there is no
     vendor domain to lead on. Same for `fragment` below, whose signature is
     /ajax/. Stating it here so the next reader does not read the absence as the
     oversight it was for aghost. */
  { platform: "cashbidssingle", adapter: "lib/parse.mjs",
    /* The same vendor's stylesheet-only sites are recognised in findFeeds. */
    test: (u) => /cashbidssingle/i.test(path(u)),
    id: (u) => ({ board: path(u).match(/cashbidssingle-?(\w+)?/i)?.[1] ?? null }) },

  { platform: "fragment", adapter: "lib/adapters/fragment.mjs",
    test: (u) => /\/ajax\/.*(cash-bids|dtn)/i.test(path(u)),
    id: () => ({}) },

  /* BELOW THIS LINE THERE IS NO ADAPTER YET. Naming them is the point: the
     sweep found these families on dozens of co-operatives each, so the next
     adapter written should be the one with the most towns behind it, and that
     is a question this log can answer instead of a guess. */
  /* THE ENDPOINT IS PART OF THE IDENTITY HERE TOO, AND LEAVING IT OUT HID THE
   * BOARD — the same fault, in the same file, that the Bushel note below
   * describes, repeated on a different vendor.
   *
   * `key` is present on `stonehedge.stonex.com/component/bids` and absent on
   * every `api.stonehedge.stonex.com/...` call the app makes afterwards. So
   * every one of those collapsed to a single `{key: null}` entry in dedupe(),
   * and a page that asked for six things reported one.
   *
   * Measured 2026-08-23 on United Cooperative, Beaver Dam: 151 responses, and
   * the log showed exactly two distinct StoneX URLs. `component/bids` turned
   * out to be a REACT APP SHELL — 21,050 bytes with no table, no row and no
   * price in it — so the board is whatever that app fetches once it boots, and
   * that is precisely what was being deduped away. */
  { platform: "stonehedge", adapter: null, family: /stonex\.com$/,
    test: (u) => /stonehedge\.stonex\.com$/.test(host(u)) || /stonex/i.test(host(u)),
    id: (u) => ({ key: param(u, "key") ? "<present>" : null, endpoint: endpointOf(u) }) },

  { platform: "barchart", adapter: null, family: /barchart\.com$/,
    test: (u) => /barchart\.com$/.test(host(u)),
    /* Same reasoning: `id: () => ({})` made every Barchart response on a page
       one response. Their widgets are addressed by a `module` query parameter,
       so that is the fact worth keeping. */
    id: (u) => ({ module: param(u, "module"), endpoint: endpointOf(u) }) },

  /* THE ADAPTER HAS EXISTED SINCE 2026-08-21 AND THIS LINE STILL SAID null.
   *
   * lib/adapters/bushel.mjs is written, wired into lib/adapters/index.mjs,
   * carries a fixture, and reads it: 24 rows across Mitchell, Chamberlain,
   * Corsica and Wagner, every row with a futures price, so the identity guard
   * runs. sources/chsfarmersalliance-mitchell.json is built from it.
   *
   * Because this said null, the 2026-08-23 sweep filed FORTY-SEVEN Bushel feeds
   * under "no adapter; this is the queue" — the largest pile in the tally, and
   * the one thing on it that was already finished. A stale flag reads exactly
   * like unfinished work, and that is expensive: it is the difference between
   * "the biggest job left" and "wire the source files". */
  { platform: "bushel", adapter: "lib/adapters/bushel.mjs",
    /* bushelops.com TOO. The 2026-08-20 run watched Gateway FS call
       centre.bushelops.com and futures.bushelops.com and reported "no known
       platform", because this line listed only the two hostnames we had
       already seen. Three brands, one company. */
    test: (u) => /(bushelpowered|bushelsites|bushelops)\.com$/.test(host(u)),
    family: /(bushelpowered|bushelsites|bushelops)\.com$/,
    /* THE ENDPOINT IS PART OF THE IDENTITY, AND LEAVING IT OUT HID THE BOARD.
     *
     * `id: () => ({})` made every Bushel response on a page collapse to one in
     * dedupe(), which keys on the platform plus its identifying facts. On the
     * 2026-08-21 run all ten pages reported a single Bushel "feed": the
     * 899-byte GetMarketsConfig, carrying a CME logo and the sentence "Quotes
     * delayed a minimum of ten minutes". The board -- 81,051 bytes of it from
     * CHS Illinois -- was a sibling response that deduped away silently.
     *
     * Two generations are in use and both are real:
     *   api.bushelpowered.com/api/markets/aggregator/bids/v1/GetBidsList
     *   futures.bushelops.com/api/v1/cash-bids
     * Keying on the final path segment keeps them apart from each other and
     * from the config, so a page shows what it actually asked for. */
    id: (u) => { try { return { endpoint: new URL(u).pathname.split("/").filter(Boolean).pop() ?? null }; }
                 catch { return { endpoint: null }; } } },

  /* GRADABLE — POET AND ADM, FOUND IN THE SWEEP OF 2026-09-07, run 92318597788.
   *
   * Ten poetgrain.com sites had sat in the ledger as "no known platform" since
   * 2026-08-29. Every one of them calls the same four endpoints on
   * poet.gradable.com, and adm.gradable.com answers the identical shape:
   *
   *   /api/commodities/v2/merchandising/instruments/market/<id>?offer_type=public
   *                                    6,281 - 24,398 B, one per market  <- the board
   *   /api/commodities/v2/merchandising/market/<id>/hours      ~1,200 B
   *   /api/commodities/merchandising/bootstrap        202,657 B, byte-identical
   *                                                   on all ten POET sites
   *   /api/commodities/profit-center/commodities       46,114 B, byte-identical
   *                                                   on all ten, and on ADM too
   *
   *   big.poetgrain.com  market 900107091   poet.gradable.com/market/Big-Stone-City--SD
   *   bin.poetgrain.com  market 900128364   /market/Bingham-Lake--MN
   *   cha.poetgrain.com  market 900133429   /market/Chancellor--SD
   *   gle.poetgrain.com  market 900233716   /market/Albert-Lea--MN
   *   gro.poetgrain.com  market 900156728   /market/Groton--SD
   *   hud.poetgrain.com  market 900153689   /market/Hudson--SD
   *   jwl.poetgrain.com  market 900168884   /market/Jewell--IA
   *   lak.poetgrain.com  market 900158754   /market/Lake-Crystal--MN
   *   mit.poetgrain.com  market 900195222   /market/Mitchell--SD
   *   pre.poetgrain.com  market 900150650   /market/Preston--MN
   *   adm.gradable.com   market 900247898   /market
   *
   * THE MARKET ID IS THE IDENTITY, and it is in the path. Without it a
   * platform names an adapter and still cannot produce a source file — the
   * lesson stonehedge and barchart are both commented for below. `endpoint` is
   * kept alongside it for the same reason bushel needs it: four sibling calls
   * on one page collapse to one in dedupe() otherwise, and the 202 KB bootstrap
   * is not the same finding as the 6 KB board.
   *
   * NO ADAPTER YET, DELIBERATELY. Nothing here has read a gradable payload; the
   * sizes and ids above are what the browser recorded, and a parser written
   * against a shape nobody has seen is a guess. `--dump` on one of these prints
   * a whole body, and that is the next step, not this. */
  { platform: "gradable", adapter: null, family: /gradable\.com$/,
    test: (u) => /gradable\.com$/.test(host(u)),
    id: (u) => ({ market: path(u).match(/\/market\/(\d+)/)?.[1] ?? null,
                  endpoint: endpointOf(u) }) },

  { platform: "agricharts", adapter: null, family: /agricharts\.com$/,
    test: (u) => /agricharts\.com$/.test(host(u)) || /\/markets\/cashgrid\.php/i.test(path(u)),
    id: () => ({}) },
];

/* THE HOME PAGE IS NOT THE BOARD.
 *
 * The first live batch asked 45 operators and 28 "loaded but recognised
 * nothing" — including adm.com, whose front page was never going to call a
 * cash-bids API. Barchart's directory gives the operator's WEBSITE and nothing
 * deeper, so probing that URL alone asks the wrong page of most of the list.
 *
 * Rather than guess at /cash-bids and a dozen spellings, use the site's own
 * navigation: find the link it publishes to its own board and follow that one.
 * A guessed path 404s silently; a link the operator wrote is the page they
 * mean. Conventional paths are only tried when there is no such link.
 *
 * MOVED OUT OF main() AND EXPORTED — 2026-09-07. This is the most consequential
 * decision in the file — which page gets asked at all — and it was sealed
 * inside a 400-line function where no test could reach it. 268 sites are filed
 * "no known platform" on the strength of it.
 */
const BID_LINK = /cash[\s_-]*bids?|grain[\s_-]*bids?|\bbids?\b|market[\s_-]*(?:prices|zone)/i;
/* UNHYPHENATED FIRST. The list had /cash-bids and /cash-bids/ and not
   /cashbids — the single most obvious spelling, and the one Assumption Coop
   actually uses. Guessed paths are the fallback for sites that publish no
   link; a fallback list missing the commonest spelling is barely a fallback. */
export const FALLBACK_PATHS = ["/cashbids", "/cash-bids/", "/cashbids/", "/grain/cash-bids/",
                        "/markets/cash-bids/", "/cash-bids", "/grainbids",
                        "/grain-bids", "/bids", "/markets/", "/grain/"];

/* HOW MANY PAGES ONE SITE IS WORTH, AND WHY IT IS NOW A KNOB.
 *
 * This was a bare `.slice(0, 2)` with no comment. ELEVEN conventional paths are
 * written down above and only the first two were ever asked; measured across
 * the 268 sites in data/platforms.json filed "no-platform", the tried paths are
 * /cash-bids/ 180 times, /cashbids 172 and /cash-bids 58, and NOT ONE of the
 * other eight appears. Nine paths somebody wrote down, discarded silently on
 * every run since.
 *
 * There is a real cost behind the cap — each follow is a full browser page load
 * of up to `--patience` seconds — but the run is ALREADY protected by
 * `--budget`, which stops the loop on the clock and reports where it got to. A
 * second, unstated cap on top of a working one is how nine paths go missing.
 *
 * Default stays 2, so no existing run changes. `--follow 11` asks the lot. */
export const DEFAULT_FOLLOW = 2;

/* THE OPERATOR'S OWN DOMAIN, NOT THE OPERATOR'S OWN HOSTNAME.
 *
 * This compared hostnames with only `www.` stripped, so a "Cash Bids" link from
 * heartlandcoop.com to myaccount.heartlandcoop.com was rejected as "a third
 * party". It is not a third party. It is the same co-op on its own portal, and
 * the rejection was invisible: the sweep filed heartlandcoop.com as
 * `platform: agricharts, adapter: null` off a Barchart WEATHER widget on the
 * marketing page and never saw the board at all.
 *
 * Heartland Coop is 45 facilities — the single largest operator in the Barchart
 * cut-over gap — and it was structurally unreachable for this one comparison.
 * A co-op that puts its board on bids.<them> or myaccount.<them> or
 * grain.<them> could never be found by a sweep that only walks one hostname.
 *
 * REGISTRABLE DOMAIN, AND DELIBERATELY THE CRUDE VERSION OF IT. The last two
 * labels. That is exact for .com/.net/.coop/.ca, which is every host this
 * project has met, and it is the WRONG answer for a multi-part suffix like
 * .co.uk — where it would treat two unrelated British companies as one site.
 * No elevator in scope sits on one, and when one does this needs a real public
 * suffix list rather than a wider guess. Said here so the next reader knows it
 * is a bounded shortcut and not an oversight.
 *
 * barchart.com, agricharts.com and dtn.com still fail this, which is the whole
 * point of the check. */
export const registrable = (h) => {
  const parts = String(h || "").toLowerCase().replace(/^www\./, "").split(".");
  return parts.length <= 2 ? parts.join(".") : parts.slice(-2).join(".");
};

const sameSite = (a, b) => {
  try {
    return registrable(new URL(a).hostname) === registrable(new URL(b).hostname);
  } catch { return false; }
};

export const bidLink = (result, pageUrl, follow = DEFAULT_FOLLOW) => {
  const home = new URL(pageUrl);
  /* THE MAIN DOCUMENT, PREFERRED BY URL. An arbitrary size floor here (500
     bytes) skipped small pages entirely, and plenty of co-operative front
     pages are small. Match the page we asked for; fall back to the first
     HTML with anchors in it. */
  /* Every same-site document, richest first — a redirect, a frameset or a
     nav loaded separately all put the links somewhere other than the exact
     URL we asked for. */
  const html = (result?.responses ?? [])
    .filter((r) => r.body && /html/i.test(r.mime || "") && sameSite(r.url, pageUrl))
    .sort((a, b) => b.body.length - a.body.length);
  const docs = html.filter((r) => /<a\b/i.test(r.body));
  if (!docs.length) return [];
  const out = [];
  for (const m of docs.map((d) => d.body).join("\n").matchAll(/<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]{0,120}?)<\/a>/gi)) {
    const [, href, text] = m;
    const label = text.replace(/<[^>]+>/g, " ");
    if (!BID_LINK.test(label) && !BID_LINK.test(href)) continue;
    let u;
    try { u = new URL(href, pageUrl); } catch { continue; }
    /* SAME SITE ONLY. A "Cash Bids" link pointing at a third party is a
       finding about somebody else's board, not this operator's. */
    if (registrable(u.hostname) !== registrable(home.hostname)) continue;
    if (u.href === pageUrl) continue;
    /* An explicit "cash bids" beats a bare "bids" beats "markets". */
    const rank = /cash[\s_-]*bids?/i.test(label + href) ? 0
               : /grain[\s_-]*bids?/i.test(label + href) ? 1
               : /\bbids?\b/i.test(label + href) ? 2 : 3;
    out.push({ url: u.href, rank });
  }
  out.sort((a, b) => a.rank - b.rank);
  return [...new Set(out.map((o) => o.url))].slice(0, follow);
};

/** Which pages to ask after the home page said nothing, and whether they are
    the operator's own links or our guesses. Their links always win: a guessed
    path 404s silently, a link they wrote is the page they mean. */
export function boardPagesToTry(result, pageUrl, follow = DEFAULT_FOLLOW) {
  const links = bidLink(result, pageUrl, follow);
  if (links.length) return { pages: links, theirs: true, skipped: 0 };
  const all = FALLBACK_PATHS.map((p) => { try { return new URL(p, pageUrl).href; } catch { return null; } })
                            .filter(Boolean);
  return { pages: all.slice(0, follow), theirs: false, skipped: Math.max(0, all.length - follow) };
}

export function fingerprint(url) {
  for (const s of SIGNATURES) {
    let hit = false;
    try { hit = s.test(url); } catch { hit = false; }
    if (hit) return { platform: s.platform, adapter: s.adapter, ...s.id(url) };
  }
  return null;
}

/* WHICH RESPONSES ON THIS PAGE ARE THE BOARD?
 *
 * A page calls its analytics, its consent banner and its font CDN too. This
 * keeps only responses a SIGNATURE claims, so an operator running two boards
 * (it happens -- a co-op that merged) shows both instead of the first one. */
/* A STYLESHEET IS NOT A BOARD.
 *
 * Keeping the endpoint in the identity stopped sibling calls deduping away and
 * immediately let one through that should never have counted:
 * `shared.websol.barchart.com/css/barchart-bootstrap.css` was reported as a
 * Barchart feed on 2026-08-23, with its own line and its own "locations in
 * payload". It matched because the signature claims the whole barchart.com
 * family, and before the endpoint went into the identity it had quietly
 * collapsed into the real one.
 *
 * Scripts are NOT excluded. Barchart's widget is served as text/javascript and
 * a JSONP body is a real board; dropping those would lose the thing we are
 * looking for. Only the things that cannot carry a price are refused. */
/* A FRAMEWORK'S OWN BUILD OUTPUT IS NOT A BOARD -- 2026-08-26.
 *
 * Measured on the first national sweep. One 60-page run reported "587 barchart"
 * in its tally and the queue looked like the biggest job in the repository. It
 * was not. Barchart's marketplace is a Next.js app, and the signature claims
 * the whole barchart.com family, so EVERY hashed chunk under /_next/static/
 * counted as a feed: turbopack-0gbhr29l6e26t.js, 0yt~xtmvnzeiu.js, and
 * hundreds more. The real surface was TEN responses to one endpoint,
 * connect.api.barchart.com/graphql.
 *
 * A tally that says 587 when the answer is 10 is worse than no tally: it is
 * the number a person uses to decide what to work on next.
 *
 * Scripts stay eligible in general and that is deliberate -- Barchart's own
 * widget is served as text/javascript and a JSONP body is a real board, so
 * excluding scripts wholesale would drop the thing we are hunting. What is
 * excluded here is narrower and cannot be anything else: a bundler's
 * content-hashed output and its manifests, which are emitted by the build and
 * never carry a price. */
export const isBuildArtefact = (url) =>
  /\/_next\/static\//.test(String(url)) ||
  /\/_(build|ssg|clientMiddleware)Manifest\.js(\?|$)/.test(String(url)) ||
  /\/turbopack-[a-z0-9]+\.js(\?|$)/i.test(String(url));

export const isAsset = (url, mime = "") =>
  /^(image|font|video|audio)\//.test(mime) || /text\/css/.test(mime) ||
  isBuildArtefact(url) ||
  /\.(css|woff2?|ttf|otf|png|jpe?g|svg|gif|ico|map)(\?|$)/i.test(String(url));

export function findFeeds(result) {
  const out = [];
  for (const r of result.responses ?? []) {
    /* THE VENDOR'S OWN STYLESHEET, AS A MARKER -- 2026-10-02. A stylesheet is
       not a board (see above), but this vendor's sites that publish the table
       at /cash-bids load no "cashbidssingle" path at all, only
       /style/templates/controls/(main|side)CashbidsResponsive.css. Ten of the
       259 "no-platform" sites were this vendor (capture.yml run 37051659428).
       The marker names the platform and points at the page the sweep reads; it
       carries no body and claims none. */
    const vm = /^(https?:\/\/[^/]+)\/style\/templates\/controls\/(main|side)cashbidsresponsive\.css(\?|$)/i.exec(String(r.url));
    if (vm) {
      out.push({ platform: "cashbidssingle", adapter: "lib/parse.mjs", board: null, url: `${vm[1]}/cash-bids`,
                 status: null, mime: null, bytes: null, truncated: false, body: null,
                 bodyError: null, bodyNote: "vendor stylesheet seen; the board page is inferred, not fetched", rescue: null });
      continue;
    }
    const f = fingerprint(r.url);
    if (!f) continue;
    if (isAsset(r.url, r.mime)) continue;
    /* bytes IS NULL WHEN THERE IS NO BODY, and 0 only when the body was read
       and was empty. The 2026-08-20 run printed "0B" for StoneHedge, Barchart
       and Pearl City alike; three of those never handed a body over and one
       answered 403, and the log made them look like the same finding. This is
       the null-is-not-zero rule that countLocations already follows. */
    out.push({ ...f, url: r.url, status: r.status, mime: r.mime,
               bytes: r.body == null ? null : r.body.length,
               truncated: r.truncated === true, body: r.body ?? null,
               /* AND WHY THERE IS NO BODY, when there is none. Carried up from
                  cdp.mjs, which used to swallow the reason: on 2026-08-22 all
                  three StoneHedge pages reported no body and nothing said
                  whether the response was empty, evicted, or refused. Those
                  need different next moves and read identically in the log. */
               bodyError: r.bodyError ?? null, bodyNote: r.bodyNote ?? null,
               rescue: r.rescue ?? null });
  }
  return dedupe(out);
}

/* One page load asks the same endpoint more than once -- a widget that
   refreshes, a retry after a 401. Reporting it three times reads as three
   boards. Keyed on the platform and its identifying facts, NOT on the URL,
   because the URL carries a cache-buster. */
function dedupe(feeds) {
  const seen = new Map();
  for (const f of feeds) {
    /* rescue, bodyError and bodyNote are DIAGNOSTICS, not identity.
     *
     * They were added to the feed record on 2026-08-23 and landed in `key` by
     * accident, because this destructure names what to EXCLUDE. The effect
     * showed up on CHS Illinois the same night: one GetBidsList and one
     * GetMarketsConfig each appeared TWICE in the tally, once as itself and
     * once as its own rescued copy, and a page that asked for two things
     * reported four. */
    const { url, status, mime, bytes, body, rescue, bodyError, bodyNote, ...key } = f;
    const k = JSON.stringify(key);

    /* PREFER THE COPY WITH THE MOST BODY, not merely the first one that has any.
     *
     * This asked "does the incumbent lack a body and the challenger have one",
     * which was right when the only choice was something or nothing. The rescue
     * made a third case: on CHS Illinois the rescued GetBidsList came back as a
     * 288-byte "Whitelabel Error Page" — a body, and the wrong one — while the
     * real board was 80,009 bytes. Whichever arrived first would have won.
     * A board is not smaller than its own error page. */
    const prev = seen.get(k);
    const size = (r) => (r?.body == null ? -1 : r.body.length);
    if (!prev || size(f) > size(prev)) seen.set(k, f);
  }
  return [...seen.values()];
}

/* WHAT DID THIS PAGE ACTUALLY TELL US?
 *
 * Three outcomes, and collapsing any two of them loses the batch's value:
 *
 *   feeds        we can name the platform; write or reuse an adapter
 *   no-platform  the page loaded and runs something we do not recognise --
 *                THIS IS THE QUEUE, and the hosts it did call are the lead
 *   unreachable  the page never loaded; this says nothing about the operator
 *                and belongs in a retry, not in a finding
 *
 * `no-platform` and `unreachable` both present as zero feeds, which is exactly
 * why this is a function with a test rather than an `if` in a print statement.
 */
/* A BYTE COUNT IS NOT EVIDENCE.
 *
 * The 2026-08-20 sweep found ten Bushel operators -- seven of them CHS regions,
 * the largest single win left -- and reported each one as
 * `200 application/json 899B  .../GetMarketsConfig`. Eight hundred and
 * ninety-nine bytes that we captured, held, and threw away. A config that small
 * is almost certainly naming the endpoint that carries the board, which is the
 * one thing we needed and the one thing the log did not say.
 *
 * So: when a feed's body taught us nothing structural -- no location count, no
 * roster -- and it is small enough to read, print it. Bounded hard, because the
 * point is to name the next request and not to paste a page into a log.
 */
/* Is this body worth printing?
 *
 * Only when it taught us NOTHING structural — no location count, no roster —
 * because those are the answer and the body is only ever a lead. And only when
 * it is small: a config that names the next request is hundreds of bytes, a
 * board is tens of thousands, and pasting a board into a log helps nobody.
 *
 * Extracted from the reporting block because a decision inside a `for` loop in
 * a runnable script is a decision no test can reach — it survived mutation
 * until it was pulled out here. */
/* SHOULD WE LIST WHAT ELSE THE PAGE ASKED FOR?
 *
 * `candidates` was only printed when NOTHING was recognised, and that hid it
 * exactly where it was needed. The ten Bushel pages each made 33 requests and
 * matched exactly one "feed" -- an 899-byte GetMarketsConfig carrying
 * disclaimer text and a CME logo. So the page counted as recognised, the
 * candidate list stayed silent, and the board sat unnamed among the other 32.
 *
 * Recognising the WRONG thing is worse than recognising nothing, because it
 * suppresses the evidence. The real question is not "did a signature match"
 * but "did we come away knowing where the board is" -- a roster or a location
 * count. Without one of those, show the page's other traffic whatever matched. */
/* WHAT SHAPE IS THIS, WITHOUT PASTING IT INTO THE LOG?
 *
 * The Bushel board from CHS Illinois is 81,051 bytes. Nobody can write an
 * adapter without seeing its structure, and nobody wants eighty kilobytes in a
 * run log. What an adapter author actually needs is small: is it an array or
 * an object, how many entries, what keys does an entry have, and what does one
 * value of each look like.
 *
 * Values are TRUNCATED HARD and only scalars are shown, so a board's prices
 * appear as evidence of a column's type and never as a redistributed quote. */
/* HAND BACK ONE REAL BODY, ON PURPOSE AND ON REQUEST.
 *
 * `shape` is enough to see a board's columns and NOT enough to write an
 * adapter against. Bushel's first visible row reads cash 4.52, basis -0.22,
 * futures 4.7525 -- and 4.7525 - 0.22 is 4.5325, which neither floors nor
 * rounds to 4.52. That is a unit conversion, a different contract on that row,
 * or a column read wrongly, and the difference decides what the adapter does.
 * Guessing which would be inventing a number.
 *
 * So: `--dump <substring>` prints the WHOLE body of a matching feed, once,
 * because somebody asked for it. Keys are redacted. Aim it at a small board --
 * CHS Farmers Alliance is nine kilobytes against CHS Illinois' eighty -- and
 * pair it with `--limit 1` so one page answers and the log stays readable. */
/** The byte ceiling a run asked for, or the default.
 *
 *  Its own function so the CALL SITE is testable. Written inline first, and a
 *  mutation that hardcoded the ceiling back to 250000 left the suite green:
 *  the tests were calling dumpable() with an explicit third argument and never
 *  touching the wiring from the flag. A knob nothing proves is connected is a
 *  knob that silently stops working. Anything not a positive finite number --
 *  blank, "abc", 0, -1 -- is not a ceiling and falls back rather than
 *  disabling the guard.
 */
export function dumpCeiling(raw, fallback = 250000) {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export function dumpable(feeds, want, maxBytes = 250000) {
  if (!want) return [];
  return (feeds ?? []).filter((f) =>
    f.body != null && f.body.length > 0 && f.body.length <= maxBytes &&
    `${f.url} ${f.endpoint ?? ""}`.toLowerCase().includes(String(want).toLowerCase()));
}

export function shape(body, { maxKeys = 40, sample = 28 } = {}) {
  let v;
  try { v = JSON.parse(String(body)); } catch { return null; }
  /* A BARE SCALAR IS NOT A SHAPE. `String(null)` is the valid JSON document
     `null`, which parses happily and used to be reported as `: null` -- a
     shape for a body that does not exist. Same for a response that is just a
     number or a quoted string. */
  if (v === null || typeof v !== "object") return null;

  const scalar = (x) => {
    if (x === null) return "null";
    if (typeof x === "string") return JSON.stringify(x.length > sample ? x.slice(0, sample) + "…" : x);
    if (typeof x === "object") return Array.isArray(x) ? `[${x.length}]` : `{${Object.keys(x).length}}`;
    return String(x);
  };
  const describe = (o, path, out) => {
    if (Array.isArray(o)) {
      out.push(`${path || "(root)"}: array of ${o.length}`);
      if (o.length) describe(o[0], `${path}[0]`, out);
      return;
    }
    if (o && typeof o === "object") {
      const keys = Object.keys(o);
      out.push(`${path || "(root)"}: object, ${keys.length} key(s)`);
      for (const k of keys.slice(0, maxKeys)) {
        const val = o[k];
        if (Array.isArray(val) && val.length && typeof val[0] === "object")
          describe(val[0], `${path}.${k}[0]`, out);
        else out.push(`  ${path ? path + "." : ""}${k} = ${scalar(val)}`);
      }
      if (keys.length > maxKeys) out.push(`  … and ${keys.length - maxKeys} more key(s)`);
      return;
    }
    out.push(`${path}: ${scalar(o)}`);
  };
  const out = [];
  describe(v, "", out);
  return out;
}

export function shouldListCandidates(feeds, towns, rosters) {
  if (!feeds || !feeds.length) return true;
  const learned = (towns ?? []).some((t) => t != null) ||
                  (rosters ?? []).some((r) => r && r.length);
  return !learned;
}

export function shouldPeek({ towns, names, bytes, maxBytes = 4000 }) {
  if (towns != null) return false;
  if (names && names.length) return false;
  if (bytes == null) return false;
  return bytes > 0 && bytes <= maxBytes;
}

export function peek(body, limit = 1400) {
  if (body == null) return null;
  const flat = String(body).replace(/\s+/g, " ").trim();
  if (!flat) return null;
  const clean = redactBody(flat);
  return clean.length > limit ? `${clean.slice(0, limit)}… [+${clean.length - limit} more]` : clean;
}

/* Their key is public in their own page, and it still does not go in our log.
 * Same reasoning as redactUrl in cdp.mjs, applied to a body.
 *
 * IT LET ONE THROUGH, AND A PUBLIC ACTIONS LOG IS WHERE IT LANDED.
 *
 * Measured 2026-08-23. `--dump` printed United Cooperative's StoneHedge board,
 * and inside that body sat a PERCENT-ENCODED copy of the widget URL:
 *
 *     …%2Fcomponent%2Fbids%3Fkey%3D<their key>%26cols%3D…
 *
 * Two separate holes, and the first is the embarrassing one:
 *
 *   1. `key=` was not in the query-style list AT ALL. It listed api_key, token,
 *      secret and sig. The JSON form `"key": "…"` on the line above was
 *      covered, so the name was clearly meant to be there — it just was not.
 *   2. Nothing handled `%3D`. A URL embedded in a page as a parameter is
 *      encoded, and encoded is the form that actually turns up.
 *
 * redactUrl in cdp.mjs had been doing its job throughout: every URL printed in
 * the log says <redacted>. This was the same key arriving by another road. */
export function redactBody(text) {
  const NAMES = "api_?key|key|token|secret|sig|password|bearer";
  return String(text ?? "")
    .replace(new RegExp(`("(?:${NAMES})"\\s*:\\s*")[^"]*(")`, "gi"), "$1<redacted>$2")
    /* Plain `key=value`, to the next separator. */
    .replace(new RegExp(`\\b((?:${NAMES})=)[^&"'\\s<>]+`, "gi"), "$1<redacted>")
    /* And `key%3Dvalue`, which ends at %26 — the encoded ampersand.
     *
     * NO \b HERE, AND THAT IS THE WHOLE POINT. In `…%3Fkey%3D…` the character
     * before `key` is the `F` of `%3F`, which is a word character, so a word
     * boundary never fires and the first version of this fix still leaked.
     * The separator in an encoded URL IS the encoding, so the encodings are
     * named explicitly: %3F for ?, %26 for &, %3B for ;. */
    .replace(new RegExp(`(^|[^A-Za-z0-9_]|%3[Ff]|%26|%3[Bb])((?:${NAMES})%3[Dd])(?:(?!%26)[^&"'\\s<>])+`, "gi"),
             "$1$2<redacted>");
}

/* What did a page we could not classify actually serve?
 *
 * "NO KNOWN PLATFORM. hosts seen: …" names the neighbourhood and not the door.
 * Twenty-nine pages sit in that pile, and some of them are a shape we already
 * read under a URL we did not expect -- which is exactly what Ace Ethanol was
 * an hour before it became a source file. Ranked so the thing most likely to be
 * a board is first. */
export function candidates(result, limit = 8, always = null) {
  const score = (r) => {
    let n = 0;
    if (/json|xml|csv/i.test(r.mime ?? "")) n += 3;
    if (/text\/plain/i.test(r.mime ?? "")) n += 1;
    if (/\b(bid|bids|cash|grain|market|quote|price|cashgrid|component)\b/i.test(r.url ?? "")) n += 3;
    if ((r.bytes ?? (r.body ? r.body.length : 0)) > 400) n += 1;
    if (/\.(js|css|png|svg|woff2?)(\?|$)/i.test(r.url ?? "")) n -= 4;
    return n;
  };
  const ok = (result?.responses ?? [])
    .filter((r) => (r.status ?? 0) >= 200 && (r.status ?? 0) < 400)
    .map((r) => ({ ...r, _s: score(r) }))
    .sort((a, b) => b._s - a._s || (b.body?.length ?? 0) - (a.body?.length ?? 0));

  /* EVERYTHING THE MATCHED VENDOR SERVED, WHATEVER THE CAP SAYS.
   *
   * The cap keeps a page's hundred-and-fifty responses out of the log, and on
   * 2026-08-23 it kept the answer out too: United Cooperative made 151
   * requests, the top eight were printed, and `stonehedge.stonex.com/component/
   * bids` turned out to be a React shell with no prices in it. Whatever the app
   * fetched next was somewhere in the other 143.
   *
   * A vendor host does not serve a hundred things, so when a platform HAS been
   * matched, every response from its family is shown. That is bounded by the
   * vendor, and it is the one list worth reading in full. */
  const forced = always
    ? ok.filter((r) => { try { return always.test(new URL(r.url).hostname.toLowerCase()); }
                         catch { return false; } })
    : [];
  const rest = ok.filter((r) => r._s > 0 && !forced.includes(r)).slice(0, limit);
  return [...forced, ...rest];
}

export function verdict(result, feeds = findFeeds(result)) {
  if (feeds.length) return { kind: "feeds", feeds };
  if (result?.navError) return { kind: "unreachable", why: result.navError };
  if (result?.error) return { kind: "unreachable", why: result.error };
  const hosts = [...new Set((result?.responses ?? []).map((r) => hostOf(r.url)).filter(Boolean))];
  /* A NEAR MISS IS NOT A MISS. Five Star called api.dtn.com 204 times and this
     reported "no known platform", because no response matched the ONE DTN path
     we know. The host is the lead: it says which vendor they run and that our
     signature for that vendor is too narrow. Losing that to a shrug is how a
     readable board gets filed as unreadable. */
  /* The lead CARRIES ITS HOST, because not every host in a vendor's domain is
     a board: Topflight calls agwx.dtn.com, which is DTN's weather product and
     no use to us. Naming the host lets that be dismissed in a glance instead
     of costing a probe. */
  const leads = [];
  for (const sig of SIGNATURES) {
    if (!sig.family) continue;
    for (const h of hosts) if (sig.family.test(h)) leads.push({ platform: sig.platform, host: h });
  }
  return { kind: "no-platform", hosts, leads };
}

/* HOW MANY TOWNS ARE BEHIND THIS FEED?
 *
 * The whole point of the exercise: Ag Partners' one site id carried thirteen.
 * A feed worth an adapter is a feed with towns behind it, and this is the
 * number that decides which adapter gets written next.
 *
 * It counts DISTINCT values of whichever location-ish key the payload uses,
 * and returns null rather than a guess when it cannot see one. NULL IS NOT
 * ZERO: "this feed lists no towns" and "this shape is not one I can count"
 * are different findings and the log must not merge them. */
export function countLocations(body) {
  if (!body) return null;
  let j; try { j = JSON.parse(body); } catch { return null; }
  const rows = Array.isArray(j) ? j : (j.data ?? j.bids ?? j.results ?? j.items ?? null);
  if (!Array.isArray(rows) || !rows.length) return null;
  for (const key of ["location", "site", "locationName", "deliveryLocation", "elevator"]) {
    const vals = rows.map((r) => r?.[key]).filter((v) => v != null);
    if (vals.length !== rows.length) continue;
    return new Set(vals.map((v) => (typeof v === "object" ? (v.id ?? v.name ?? JSON.stringify(v)) : v))).size;
  }
  return null;
}

function hostOf(u) { return host(u); }
/* THE NAMES BEHIND THE FEED, not just how many.
 *
 * Ag-Land FS came back on 2026-08-20 as "dtn-cs, siteId e0030901, locations in
 * payload: 13" -- correct, and not enough to write a single source file,
 * because a source file needs the town. The bytes were already in hand; the
 * log just did not say. Thirteen towns are thirteen source files.
 *
 * Returns null, never [], when the shape is not one it can read: an empty
 * roster and an unreadable one are different findings. */
export function roster(body) {
  if (!body) return null;
  let j; try { j = JSON.parse(body); } catch { return null; }
  const rows = Array.isArray(j) ? j : (j.data ?? j.bids ?? j.results ?? j.items ?? null);
  if (!Array.isArray(rows) || !rows.length) return null;
  for (const key of ["location", "site", "locationName", "deliveryLocation", "elevator"]) {
    const vals = rows.map((r) => r?.[key]).filter((v) => v != null);
    if (vals.length !== rows.length) continue;
    const seen = new Map();
    for (const v of vals) {
      const id = typeof v === "object" ? (v.id ?? v.name ?? null) : v;
      const name = typeof v === "object" ? (v.name ?? String(v.id ?? "")) : String(v);
      if (!seen.has(String(id))) seen.set(String(id), { id, name });
    }
    return [...seen.values()];
  }
  return null;
}

const host = (u) => { try { return new URL(u).hostname.toLowerCase(); } catch { return ""; } };
const path = (u) => { try { return new URL(u).pathname + new URL(u).search; } catch { return ""; } };
const param = (u, k) => { try { return new URL(u).searchParams.get(k); } catch { return null; } };
/* The path, without the query, as an identity. Used by the signatures whose
   vendor serves several different things off one host: keeping the endpoint
   is what stops six sibling calls deduping into one. */
const endpointOf = (u) => { try { return new URL(u).pathname.replace(/\/+$/, "") || "/"; }
                            catch { return null; } };

/* Blank lines and `#` comments, so the candidate list can carry its own
   provenance next to each URL instead of in a separate file that drifts.
 *
 * A DECLARATION AND NOT A `const` ARROW. The runnable block below is top-level
 * code, it runs before a `const` further down the file is initialised, and the
 * only symptom was `Cannot access 'readList' before initialization` at the
 * moment somebody first passed --list. Declarations hoist; arrows do not. */
export function readList(text) {
  return text.split(/\r?\n/).map((l) => l.replace(/\s+#.*$/, "").trim())
             .filter((l) => l && !l.startsWith("#"));
}

/* A PAGE IS A URL, AND ANYTHING ELSE IS A TYPO.
 *
 * 2026-08-21: a stray "s" in the workflow's `urls` box silently overrode a
 * `list` selection of bushel-candidates. The run asked one page, called "s",
 * got "Cannot navigate to invalid URL", and reported it in the tally as one
 * UNREACHABLE page -- which reads exactly like an operator whose site was down
 * and is worth a retry. A typo must not be able to impersonate a finding.
 *
 * http and https only: a `file:` or `data:` argument is not a co-operative's
 * cash-bid page, and pointing a browser at the runner's own disk is not a
 * thing this tool should be able to be asked to do. */
/* The refusal, as lines, or null when the batch is fit to run.
 *
 * THIS IS THE THIRD TIME TONIGHT A DECISION HAS BEEN PULLED OUT OF A RUNNABLE
 * BLOCK because no test could reach it: the probe's not-a-town flag, the
 * discover body peek, and now this. The mutation harness runs `node --test`,
 * and `if (import.meta.url === ...)` is by definition not under test. Anything
 * that decides something belongs above this line, and the runnable block below
 * should only ever be plumbing. */
export function refuseRun(all) {
  const bad = badTargets(all);
  if (!bad.length) return null;
  return [
    ...bad.map((b) => `::error title=not a page::${JSON.stringify(b)} is not an http(s) url`),
    `${bad.length} of ${all.length} entr${all.length === 1 ? "y is" : "ies are"} not a page. ` +
    `Nothing was asked. If you meant to use a candidate list, LEAVE THE urls BOX EMPTY.`,
  ];
}

export function badTargets(urls) {
  return (urls ?? []).filter((u) => {
    try { return !/^https?:$/.test(new URL(u).protocol); }
    catch { return true; }
  });
}

/* ---- the runnable part ---------------------------------------------- */

/* A flag's value, or null. Declared before the runnable block uses it. */
let ARGS = [];
/* A seam, so the flag reader can be driven by a test without a subprocess.
   ARGS is module state set from process.argv at entry; this is the only other
   way in and it exists for test/discover.test.mjs. */
export const setArgs = (a) => { ARGS = Array.isArray(a) ? a : []; };
/* THE SECOND ARGUMENT WAS A LIE FOR AS LONG AS IT HAS BEEN WRITTEN -- 2026-08-26.
 *
 * Two call sites read `flagValue("patience", "45")` and `flagValue("budget",
 * "45")`, and this function took ONE parameter. The default was accepted by
 * the language, discarded, and never missed, because what came back instead
 * was `null` -- and `Number(null)` is 0, not NaN. Nothing threw. Nothing
 * warned. Two settings quietly took the value zero.
 *
 * What that cost, measured on Sig's sweep of 2026-08-26 with the patience box
 * left blank, which is the documented way to ask for the default:
 *
 *   patience  Math.max(5, 0) * 1000  =  a FIVE SECOND page budget, where the
 *             log, the workflow description and this file's own comments all
 *             say forty-five. Every "network never went quiet" this tool has
 *             ever printed on a default run was a page given five seconds.
 *             That includes the ALCIVIA investigation that ran for days.
 *
 *   budget    0, which this script's own flag documentation defines as NO
 *             LIMIT -- the exact opposite of the 45-minute stop it promises,
 *             and the thing that stops a run walking into the six-hour wall.
 *
 * A default that is written down, passed in, and silently dropped is worse
 * than no default at all: every reader of the call site believes it. */
export const flagValue = (name, dflt = null) => {
  const i = ARGS.indexOf(`--${name}`);
  if (i === -1) return dflt;
  const v = ARGS[i + 1];
  /* `--patience` with nothing after it, or with the next flag after it, is a
     box someone left blank in the workflow form. That is a request for the
     default, not a request for zero. */
  if (v === undefined || v === null || v === "" || String(v).startsWith("--")) return dflt;
  return v;
};

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  ARGS = args;
  const li = args.indexOf("--list");
  const all = li === -1
    /* EVERY FLAG THAT TAKES A VALUE, not just --dump. The list was one name
       long, so `discover.mjs <url> --patience 60` fed "60" to the URL checker
       and the run refused itself with "2 of 3 entries are not a page" —
       a flag documented in this very file. */
    ? args.filter((a, i) => !a.startsWith("--")
                  && !(i > 0 && VALUE_FLAGS.has(args[i - 1])))
    : readList(readFileSync(args[li + 1], "utf8"));

  /* Refuse the whole run rather than ask for it. One bad entry among twenty is
     a typo in the box, not a co-operative worth probing, and a run that quietly
     drops it is a run whose tally cannot be trusted. */
  const refusal = refuseRun(all);
  if (refusal) { for (const line of refusal) console.error(line); process.exit(2); }

  /* IN SLICES, BECAUSE ONE RUN IS NOT ALL OF THEM. Fifty-six pages at up to
     45 seconds each is forty minutes of wall clock in the worst case, and a
     job that dies at minute fifty-nine reports nothing at all. `--start` and
     `--limit` make the batch resumable from the log rather than restartable
     from the beginning. */
  const num = (name, dflt) => {
    const i = args.indexOf(`--${name}`);
    if (i === -1) return dflt;
    const v = Number(args[i + 1]);
    if (!Number.isInteger(v) || v < 0) {
      console.error(`--${name} must be a non-negative whole number, got "${args[i + 1]}"`);
      process.exit(2);
    }
    return v;
  };
  const start = num("start", 0);
  const limit = num("limit", 0);
  /* --resume: SKIP WHAT THE LEDGER ALREADY DECIDED, so a cron walks the list by
   * itself instead of needing a person to carry `--start` forward between runs.
   * An unreachable page is NOT decided — it comes round again, because "we could
   * not reach it" is a fact about the network and not about the operator. */
  let pool = all;
  if (args.includes("--resume")) {
    const lp = flagValue("ledger", "");
    const known = lp && existsSync(lp)
      ? JSON.parse(readFileSync(lp, "utf8")).sites || {} : {};
    /* A VERDICT REACHED BY A WEAKER TEST IS NOT A VERDICT.
     *
     * The first live batch asked 45 home pages and wrote off 28 as
     * "no-platform" — before the sweep learned to follow the operator's own
     * Cash Bids link, which is the whole reason most of those looked empty.
     * Resuming past them would skip exactly the pages the fix was written for,
     * and the ledger would keep that mistake for good.
     *
     * A no-platform record that never tried a board page was decided by the
     * older, weaker test, so it comes round again. This is general: it is how
     * the ledger survives the sweep getting better at its job. */
    /* A NEGATIVE IS ONLY AS GOOD AS THE TEST THAT PRODUCED IT.
       A platform we identified stays identified — finding a board is not made
       wrong by looking harder. A "nothing here" recorded by an older, weaker
       sweep is not a fact about the operator, and comes round again. */
    const done = new Set(Object.entries(known)
      .filter(([, v]) => v.status === "platform"
                      || v.status === "robots"
                      || (v.status === "no-platform" && (v.probeVersion ?? 0) >= PROBE_VERSION))
      .map(([k]) => k));
    pool = all.filter((u) => !done.has(u));
    /* HOW MANY OF THIS LIST, not how many the ledger holds. It printed
       "resume: 11 of 4 already decided" — the ledger's whole count against this
       list's length, a number true of nothing. */
    const doneHere = all.length - pool.length;
    const stale = Object.values(known).filter(
      (v) => v.status === "no-platform" && (v.probeVersion ?? 0) < PROBE_VERSION).length;
    console.log(`resume: ${doneHere} of ${all.length} already decided, ${pool.length} left` +
                (stale ? `  (${stale} in the ledger are owed another ask: they were ` +
                         `written off by an older, weaker probe than v${PROBE_VERSION})` : ""));
    if (!pool.length) { console.log("nothing left to ask — the sweep is complete"); process.exit(0); }
  }
  const urls = pool.slice(start, limit ? start + limit : undefined);
  if (pool.length && start >= pool.length) {
    // `slice: 60..59 of 56` was the first version of this message. A backwards
    // range is not a range, and printing one is printing a number that is not
    // true of anything.
    console.error(`--start ${start} is past the end of a list of ${all.length}`);
    process.exit(2);
  }
  if (urls.length && (start || limit))
    console.log(`slice: ${start}..${start + urls.length - 1} of ${all.length}`);

  if (!urls.length) {
    console.error("usage: discover.mjs <url>... | --list <file>");
    process.exit(2);
  }

  /* STOP BEFORE THE JOB DOES, AND SAY WHERE TO RESUME.
   *
   * Twice on 2026-08-23 a sweep was killed by the workflow's 55-minute wall
   * mid-page: once at 24 of 44. Everything already read had been printed, so
   * nothing was lost — but the run ended with no tally, no platform counts and,
   * worst of all, no resume line, so the next run's --start had to be counted
   * by hand out of the log.
   *
   * A budget the script owns fixes that. It checks the clock BETWEEN pages,
   * never mid-page, so a page is never half-reported; and when it stops early
   * it prints exactly the same tally and resume line a full run would.
   *
   * Default 45 minutes against the workflow's 55, which leaves room for the
   * slowest single page to finish. --budget 0 turns it off. */
  const budgetMin = Number(flagValue("budget", "45"));
  const budgetMs = Number.isFinite(budgetMin) && budgetMin > 0 ? budgetMin * 60_000 : Infinity;
  const began = Date.now();

  console.log(`asking ${urls.length} page(s), one at a time` +
              (budgetMs === Infinity ? "" : `, stopping after ${budgetMin} minute(s)`) + `\n`);
  const tally = new Map();
  let withFeed = 0, unreachable = 0;
  let asked = 0, stoppedEarly = false;

  /* THE LEDGER. Until now this script's own header said it: "It writes nothing
   * into data/ and publishes no number. The output is the log." That was right
   * for one page read over Sig's shoulder and wrong for seven hundred and five,
   * because a sweep whose only record is a log has to be read by a person
   * before anything can act on it, and it starts from nothing every time.
   *
   * With a ledger the sweep becomes resumable BY ITSELF — the next run skips
   * every URL already decided — and the answer becomes a file the directory can
   * join against: which of the 705 Barchart facilities sit on a platform we
   * already read, and are therefore a config row away from a green pin rather
   * than a scraper.
   *
   * It MERGES. A batch never clobbers what earlier batches learned. */
  const ledgerPath = flagValue("ledger", "");
  const ledger = ledgerPath && existsSync(ledgerPath)
    ? JSON.parse(readFileSync(ledgerPath, "utf8")) : { generated: null, sites: {} };
  ledger.sites ||= {};
  const remember = (url, rec) => {
    if (!ledgerPath) return;
    ledger.sites[url] = { ...(ledger.sites[url] || {}), ...rec, seenAt: new Date().toISOString() };
  };

  /* robots.txt, once per site per run (lib/robots.mjs). */
  const robotsCache = new Map();
  let robotsSkipped = 0;
  const patienceS = Number(flagValue("patience", "45"));
  /* HOW MANY PAGES ONE SITE IS WORTH. See DEFAULT_FOLLOW. */
  const followN = Math.max(1, Number(flagValue("follow", String(DEFAULT_FOLLOW))) || DEFAULT_FOLLOW);
  for (const [i, pageUrl] of urls.entries()) {
    if (Date.now() - began > budgetMs) {
      stoppedEarly = true;
      console.log(`\n── STOPPING: ${budgetMin} minute(s) spent, ${urls.length - i} page(s) of this ` +
                  `slice not asked. The tally below covers the ${i} that were.`);
      break;
    }
    asked++;
    console.log(`── [${i + 1}/${urls.length}] ${pageUrl}`);
    /* A HOST WE STOPPED READING IS NOT ASKED AT ALL -- 2026-12-22. Before robots.txt,
       because that is a request too; nothing is recorded, so a list that still
       names one is not rewritten (lib/stopped-hosts.mjs). */
    const stoppedHost = stoppedHostOf(pageUrl);
    if (stoppedHost) {
      console.log(`   NOT READ: ${stoppedHost} is a host we stopped reading`);
      continue;
    }
    /* ROBOTS.TXT FIRST -- 2026-12-22. A page its site's robots.txt keeps us out
       of is not loaded, and is recorded as that, not as a finding about the
       operator (lib/robots.mjs). */
    const may = await mayRead(pageUrl, robotsCache);
    if (!may.ok) {
      remember(pageUrl, { probeVersion: PROBE_VERSION, status: "robots", why: may.why, platform: null });
      robotsSkipped++;
      console.log(`   NOT READ: ${may.why}`);
      continue;
    }
    /* HOW LONG TO WAIT ON ONE PAGE, and why it is now a knob.
     *
     * ALCIVIA's board comes from a <script src> pointing at
     * alciviacoop.agricharts.com/inc/cashbids/cashbids.php. Four runs on
     * 2026-08-25 reported "MATCHED, BUT NO BOARD FOUND", and the last one --
     * with --dump able to see every response at any status -- proved the
     * request is NEVER MADE. Not refused: absent. And every one of those runs
     * also said "network never went quiet", meaning the page was still going
     * when the 45-second window shut on it.
     *
     * That is one page in a hundred and three kilobytes of Elementor markup
     * with sixty-five requests in flight, and the widget in question sits
     * near the end of the article. So the honest next question is not "which
     * URL" -- it is "was it ever going to get there".
     *
     * --patience <seconds> answers it. Default unchanged at 45. */
    const result = await captureAll({
      pageUrl,
      /* KEEP THE PAGE ITSELF, not only the data it fetches. captureAll's default
         keeps bodies that look like a board and drops HTML documents — right for
         finding a feed, and it means the operator's own "Cash Bids" link is
         never visible. That link is the whole answer for a list of home pages. */
      /* ANY html from this host, not the one URL we asked for. Matching the
         exact URL meant a single redirect — acoop2.com/ landing somewhere else,
         a trailing slash dropped, a locale path added — left the document
         unretained, so the link scan saw nothing and fell through to guessed
         paths. Assumption Coop publishes a full Barchart board at /cashbids and
         was reported to Sig as an elevator that posts no bids online. */
      keep: (u, mime) => looksLikeData(u, mime)
        || (/html/i.test(mime || "") && sameSite(u, pageUrl)),
      timeoutMs: Math.max(5, patienceS) * 1000,
      /* A page that never goes quiet is exactly this case, so the settle
         window grows with the wait rather than staying at 2.5 seconds. */
      quietMs: patienceS > 45 ? 5000 : 2500,
    });
    let feeds = findFeeds(result);
    let v = verdict(result, feeds);
    console.log(`   ${result.responses.length} response(s), ${feeds.length} feed(s)` +
                `${result.quiet ? "" : ", network never went quiet"}`);

    /* NOTHING ON THE FRONT PAGE MEANS ASK THE BOARD'S PAGE, NOT GIVE UP. */
    let followed = null, triedPages = [];
    if (v.kind === "no-platform") {
      const { pages: tries, theirs, skipped } = boardPagesToTry(result, pageUrl, followN);
      if (skipped)
        console.log(`   ${skipped} more conventional path(s) not asked — raise --follow to try them`);
      for (const next of tries) {
        if (Date.now() - began > budgetMs) break;
        if (stoppedHostOf(next)) { console.log(`   not following ${next}: a host we stopped reading`); continue; }
        const mayNext = await mayRead(next, robotsCache);
        if (!mayNext.ok) { console.log(`   not following ${next}: ${mayNext.why}`); continue; }
        triedPages.push(next);
        console.log(`   nothing here; following ${theirs ? "their own link" : "a conventional path"}: ${next}`);
        const r2 = await captureAll({ pageUrl: next, timeoutMs: Math.max(5, patienceS) * 1000,
                                      quietMs: patienceS > 45 ? 5000 : 2500 });
        const f2 = findFeeds(r2);
        const v2 = verdict(r2, f2);
        console.log(`   ${r2.responses.length} response(s), ${f2.length} feed(s)`);
        if (v2.kind !== "no-platform" && v2.kind !== "unreachable") {
          feeds = f2; v = v2; result.responses = r2.responses; followed = next;
          break;
        }
      }
    }

    if (v.kind === "unreachable") {
      unreachable++;
      /* NOT a finding about this operator — so it is recorded as a retry, and
         the resume logic will come back to it rather than treating the page as
         answered. Conflating "we could not reach it" with "it runs nothing we
         know" is how a sweep quietly writes off a working elevator. */
      remember(pageUrl, { probeVersion: PROBE_VERSION, status: "unreachable", why: v.why, platform: null });
      console.log(`   THE PAGE DID NOT LOAD: ${v.why}`);
      console.log(`   -- a retry, NOT a finding about this operator`);
    } else if (v.kind === "no-platform") {
      /* The interesting case, so it gets the evidence rather than a shrug:
         these hosts are the next signature. */
      console.log(`   NO KNOWN PLATFORM. hosts seen: ${v.hosts.slice(0, 15).join(", ") || "none"}`);
      for (const l of v.leads)
        console.log(`   LEAD: ${l.host} is ${l.platform}'s domain -- the vendor is right, our signature is too narrow`);
      /* WHAT WAS TRIED, NOT WHETHER IT WORKED.
       * Recording only a SUCCESSFUL follow would leave a failed one looking
       * exactly like a record written before the follow existed — and the
       * resume filter below uses that difference to decide whether a page is
       * owed another ask. */
      remember(pageUrl, { probeVersion: PROBE_VERSION, status: "no-platform", platform: null,
                          triedBoardPages: triedPages,
                          hosts: v.hosts.slice(0, 15),
                          leads: v.leads.map((l) => l.platform) });
      const cands = candidates(result);
      if (cands.length) {
        console.log(`   WHAT IT DID SERVE, most board-like first:`);
        for (const c of cands)
          console.log(`     ${c.status} ${c.mime || "?"} ${c.bytes ?? c.body?.length ?? 0}B  ${c.url}`);
      }
    } else {
      withFeed++;
      /* The id fact is the whole point: a platform without its site id, location
         id or key names the adapter but cannot produce a source file. Both are
         recorded, and the report counts them separately. */
      const found = feeds.map((f) => {
        const sig = SIGNATURES.find((sg) => sg.platform === f.platform);
        return { platform: f.platform, adapter: sig?.adapter ?? null,
                 ...(sig?.id ? sig.id(f.url) : {}) };
      });
      const best = found.find((f) => f.adapter) || found[0] || null;
      remember(pageUrl, { probeVersion: PROBE_VERSION, status: "platform", platform: best?.platform ?? null,
                          adapter: best?.adapter ?? null,
                          /* WHICH page answered. A source file has to point at
                             the page that actually loads the board, not the home
                             page Barchart's directory happened to list. */
                          boardPage: followed || pageUrl,
                          ids: found.filter((f) => Object.keys(f).length > 2) });
    }

    const towns_ = feeds.map((f) => countLocations(f.body));
    const rosters_ = feeds.map((f) => roster(f.body));
    if (v.kind !== "no-platform" && v.kind !== "dead" && shouldListCandidates(feeds, towns_, rosters_)) {
      /* Scoped to the families actually matched on this page, so "show me
         everything" cannot become "show me the analytics too". */
      const fams = SIGNATURES.filter((sg) => feeds.some((f) => f.platform === sg.platform) && sg.family)
                             .map((sg) => sg.family.source);
      const always = fams.length ? new RegExp(fams.join("|")) : null;
      const cands = candidates(result, 8, always);
      if (cands.length) {
        console.log(`   MATCHED, BUT NO BOARD FOUND. What else it asked for, most board-like first:`);
        for (const c of cands)
          console.log(`     ${c.status} ${c.mime || "?"} ${c.bytes ?? c.body?.length ?? 0}B  ${c.url}`);
      }
    }

    /* DUMP LOOKS AT EVERYTHING THE PAGE SERVED, not only at what we scored as
       a feed. ALCIVIA and Landmark run agricharts and ask for no JSON at all:
       their board is inside 103KB of server-rendered HTML at the page's own
       address, so the only response worth dumping was in `cands` and --dump
       could not reach it. The flag exists to say "show me the bytes", and
       "which list did we file them under" is our bookkeeping, not the user's.
       Measured 2026-08-25: three runs of discover on those two pages, every
       one reporting "MATCHED, BUT NO BOARD FOUND" and no way to see why. */
    /* EVERY RESPONSE, WHATEVER ITS STATUS AND WHEREVER IT RANKED.
     *
     * candidates() drops anything outside 200-399 and then keeps a top slice,
     * which is right for a summary and wrong for --dump. ALCIVIA's board comes
     * from a <script src> at alciviacoop.agricharts.com/inc/cashbids/
     * cashbids.php, and agricharts answers a request it does not like with a
     * 403 -- so if that is what happened on their own page, the one response
     * that explains everything was being filtered out before dump could see
     * it. Three runs on 2026-08-25 came back "MATCHED, BUT NO BOARD FOUND"
     * with no way to tell whether the request was never made or was made and
     * refused. Those are completely different problems and the log could not
     * tell them apart.
     *
     * A status is information. It is not a reason to withhold the body. */
    const everything = [...(feeds ?? []), ...(result?.responses ?? [])];
    /* THE CAP IS A KNOB NOW, AND A GRADABLE BOOTSTRAP IS WHY -- 2026-09-15.
     *
     * dumpable() has always refused a body over 250,000 bytes, which is right:
     * the default exists so `--dump` cannot paste a 5 MB bundle into a log.
     *
     * But POET's gradable bootstrap is 202,283 bytes for 36 markets -- 5,618
     * bytes each -- so the cap lands at about FORTY-FOUR markets. ADM runs the
     * same platform and has 38 facilities in the Barchart gap ALONE, before
     * counting the ones already covered. Its bootstrap is near certain to be
     * over the line.
     *
     * And the failure is silent. Over the cap, dumpable() returns nothing, the
     * run goes green, and the log simply has no body in it -- which reads as
     * "the page had no matching feed" rather than "the body was too big to
     * print". A run spent for a wrong conclusion.
     *
     * So the default is unchanged and the ceiling is sayable. */
    for (const d of dumpable(everything, flagValue("dump"),
                             dumpCeiling(flagValue("dump-max")))) {
      console.log(`   (status ${d.status ?? "?"}, ${d.mime || "no mime"})`);
      console.log(`   FULL BODY of ${d.url} (${d.body.length} bytes), because --dump asked:`);
      console.log(redactBody(d.body));
      console.log(`   end of body`);
    }

    /* A PAGE THAT RAN OUT OF CLOCK SAYS SO, LOUDLY. Otherwise it reads as a
       page with fewer feeds on it than it really has, which is the one wrong
       conclusion this tool must never invite. */
    if (result?.bodyWall) console.log(`   RAN OUT OF CLOCK: ${result.bodyWall}`);

    for (const f of feeds) {
      const { platform, adapter, url, status, mime, bytes, truncated, body,
              bodyError, bodyNote, rescue, ...id } = f;
      const towns = countLocations(body);
      const names = roster(body);
      tally.set(platform, (tally.get(platform) ?? 0) + 1);
      console.log(`   ${platform}${adapter ? "" : "  (NO ADAPTER YET)"}`);
      const size = bytes == null ? "NO BODY HANDED OVER" : `${bytes}B${truncated ? " (TRUNCATED at the cap)" : ""}`;
      console.log(`     ${status} ${mime} ${size}  ${url}`);
      /* SAY WHICH REFUSAL IT WAS. "No body" covers an empty response, an
         evicted one and a browser that would not surrender it, and those need
         different next moves. Printed on its own line because it is the thing
         a person reads the log for when a feed is found and cannot be read. */
      if (bodyError && !rescue) console.log(`     WHY NO BODY: ${bodyError}`);
      /* A body obtained the second way is a different provenance and says so. */
      if (rescue) console.log(`     RESCUED: ${rescue}`);
      if (bodyNote) console.log(`     NOTE: ${bodyNote}`);
      const facts = Object.entries(id).filter(([, v]) => v != null);
      if (facts.length) console.log(`     ${facts.map(([k, v]) => `${k}=${v}`).join("  ")}`);
      console.log(`     locations in payload: ${towns ?? "not countable from this shape"}`);
      if (names) for (const n of names) console.log(`       ${String(n.id).padStart(8)}  ${n.name}`);
      /* Nothing structural came out of it and it is small enough to read: show
         it. This is the line that turns a Bushel config from 899 bytes we threw
         away into the name of the request that carries the board. */
      if (shouldPeek({ towns, names, bytes })) {
        const p = peek(body);
        if (p) console.log(`     BODY: ${p}`);
      } else if (towns == null && !names && bytes != null && bytes > 0) {
        /* Too big to print and it told us nothing structural — describe it
           instead. This is what an adapter gets written from. */
        const sh = shape(body);
        if (sh) { console.log(`     SHAPE (${bytes}B):`); for (const l of sh.slice(0, 40)) console.log(`       ${l}`); }
      }
    }
    console.log("");
  }

  if (ledgerPath) {
    ledger.generated = new Date().toISOString();
    ledger.note = "What board each operator's own page actually calls. Written by " +
                  "scripts/discover.mjs; merged across runs, never clobbered. " +
                  "status=platform means we know what it runs; ids carries the one " +
                  "fact a source file cannot be written without.";
    writeFileSync(ledgerPath, JSON.stringify(ledger, null, 1) + "\n");
    console.log(`ledger: ${Object.keys(ledger.sites).length} site(s) decided in ${ledgerPath}\n`);
  }

  console.log("── tally");
  /* `asked`, NOT `urls.length`. The moment a run could stop on its own budget
     those stopped being the same number, and the first smoke test of it printed
     "pages asked: 4" for a run that asked one — which would have made every
     early-stopping sweep overstate its own coverage, and made "the queue"
     (asked minus feeds minus unreachable) a count of pages nobody had loaded. */
  console.log(`pages asked: ${asked}; with a recognised feed: ${withFeed}; ` +
              `unreachable (retry these): ${unreachable}; ` +
              `loaded but unrecognised (the queue): ${asked - withFeed - unreachable}`);
  /* NO SILENT CAPS. A slice that covered 20 of 56 must say so, or the tally
     reads as a complete survey of the list. */
  /* The resume point is where we ACTUALLY got to, not where the slice ended.
     Those were the same thing until a run could stop early, and printing the
     slice end after stopping short would skip every page in between. */
  const reached = start + asked;
  if (reached < all.length)
    console.log(`NOT ASKED: ${all.length - reached} of ${all.length} remain; resume with --start ${reached}` +
                (stoppedEarly ? "   (this run stopped on its own budget, not at the end of its slice)" : ""));
  /* FEEDS, NOT OPERATORS — said out loud, because they are different numbers
     and the difference is large. One page that calls a platform three times
     counts three here and once in the ledger, and the first live batch printed
     "10 stonehedge" for a single operator. The ledger is what decisions are
     made from; this line is what the page did. */
  if (robotsSkipped) console.log(`  ${robotsSkipped} page(s) not read: their robots.txt keeps us out or could not be read`);
  console.log("  (counting FEEDS seen, not operators — one page can call a platform several times)");
  for (const [p, n] of [...tally].sort((a, b) => b[1] - a[1])) {
    const known = SIGNATURES.find((s) => s.platform === p)?.adapter;
    console.log(`  ${String(n).padStart(3)}  ${p}${known ? "" : "   <- no adapter; this is the queue"}`);
  }
}

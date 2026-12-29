/* THE SOURCE MANIFEST.
 *
 * One row per elevator location. Adding an elevator is a JSON file, not code —
 * that is the whole design goal, and the thing to protect as this goes from
 * two sources to hundreds.
 *
 * WHAT IS DELIBERATELY *NOT* PER-SOURCE
 *
 * The guards. `cash - basis = quoted futures`, the plausibility band, the two
 * clocks, hold-and-withdraw. A source that could opt out of those is not a
 * source, it is a second way to publish a wrong number, and at three hundred
 * elevators nobody is checking by eye. A new platform gets an ADAPTER — HTML
 * in, normalised rows out — and inherits every guard.
 */

import { isDay } from "./not-posted.mjs";

/* The platform a listing-only record names (keepListed, enabled false): no reader. Not in
   PLATFORMS, because nothing reads it; validateSource takes it on a listing-only record only. */
export const NOT_READ = "not-read";

export const PLATFORMS = ["cashbidssingle", "aghost", "fragment", "graindesk", "dtn-cs", "bushel",
                          /* AgriCharts, read through the mobile board. A manifest naming a platform
                             that is not in this list is DROPPED at load, so an adapter that exists
                             and a platform that is not listed is a source that silently never runs. */
                          "agricharts", "agricharts-cashgrid",
                          /* The same cashgrid page and adapter, for operators whose own domain a
                             plain request cannot reach in time but a browser loads. */
                          "agricharts-cashgrid-browser",
                          /* Gradable — POET's 36 plants and ADM. */
                          "gradable",
                          /* Two elevators that publish their own bids.json under CC0.
                             See lib/adapters/emmert.mjs. */
                          "emmert-cash-bids",
                          /* Heartland Co-op's own closing board -- a matrix, one request for
                             54 Iowa locations. See lib/adapters/heartland.mjs. */
                          "heartland",
                          /* StoneHedge (StoneX) -- the cash-bid widget ten co-ops embed as an
                             iframe. Read from the widget's RENDERED document through a browser.
                             See lib/adapters/stonehedge.mjs. */
                          "stonehedge",
                          /* CIH widget JSON, keyed by a public site number. See lib/adapters/cih.mjs. */
                          "cih",
                          /* Their own server-rendered boards. See lib/adapters/newcoop.mjs, nexus.mjs. */
                          "newcoop", "nexus",
                          /* Landus Cooperative's own JSON. See lib/adapters/landus.mjs. */
                          "landus",
                          /* Cooperative Producers, Inc.'s own board. See lib/adapters/cpicoop.mjs. */
                          "cpicoop",
                          /* Bunge's own location pages. See lib/adapters/bungeag.mjs. */
                          "bungeag",
                          /* Five Star Cooperative's own table. See lib/adapters/fivestar.mjs. */
                          "fivestar",
                          /* The Andersons' own location pages. See lib/adapters/andersons.mjs. */
                          "andersons",
                          /* QT Market Center's cash-bid script. See lib/adapters/qtmarket.mjs. */
                          "qtmarket",
                          /* Elevators that post their own basis on agsist.com/post. One feed,
                             every listing. See lib/adapters/agsist-portal.mjs. */
                          "agsist-portal",
                          /* Bunge's morning cash-bid email, written to data/email/ by
                             scripts/email-bids.mjs. See lib/adapters/bunge-email.mjs. */
                          "bunge-email",
                          "first-party"];

/* WHAT COMES BACK ON THE WIRE, WHICH IS NOT THE SAME QUESTION AS WHICH ADAPTER
   READS IT. poll.mjs sends `Accept: text/html` to everything and refuses any
   body under 500 bytes, and both of those are HTML assumptions: a JSON feed for
   a one-location elevator can legitimately be 300 bytes, and it would have been
   thrown away as "too short" with a message about their page having changed.
   The JSON adapters all say something precise about an empty or malformed body,
   so on those the body is handed straight to them. */
export const PLATFORM_WIRE = {
  cashbidssingle: "html",
  aghost: "html",
  fragment: "html",
  graindesk: "json",
  "dtn-cs": "json",
  bushel: "json",
  /* AgriCharts' mobile board is plain server-rendered HTML — no widget, no key,
     no JavaScript. The smallest capture is 8.5KB, so the 500-byte floor is no
     risk here and is worth keeping: a shell page served in its place is exactly
     what it exists to catch. */
  agricharts: "html",
  "agricharts-cashgrid": "html",
  "agricharts-cashgrid-browser": "html",
  /* Gradable's board is JSON, and their bootstrap arrives with a `while(1);`
     hijacking prefix in front of it. The adapter strips it; the wire type is
     still json, because what comes back IS json and calling it html would put
     the wrong floor and the wrong sniffing on it. */
  gradable: "json",
  /* Heartland's board is a plain server-rendered .htm page -- no widget, no
     key, no JavaScript fetch. The capture is 50,890 bytes, so the 500-byte
     floor costs nothing and still catches a shell served in its place. */
  heartland: "html",
  /* Badger Grain and Midwest Commodity publish bids.json, and theirs is 1,830
     bytes with eleven rows in it -- comfortably over the 500-byte floor today,
     and exactly the shape that floor was written for: a one-location feed that
     gets smaller as deliveries roll off. json, because that is what comes back
     and because the adapter says something precise about a body that is not. */
  "emmert-cash-bids": "json",
  /* The rendered widget document, an HTML page of 35 to 240KB. */
  stonehedge: "html",
  /* A JSON-encoded STRING of HTML. json, because that is what comes back and
     the adapter says something precise about a body that is not. */
  cih: "json",
  /* Server-rendered pages, 500 KB and up: the 500-byte floor costs nothing. */
  newcoop: "html",
  nexus: "html",
  /* A small JSON object per location. */
  landus: "json",
  cpicoop: "html",
  bungeag: "html",
  fivestar: "html",
  /* Their location page, server-rendered, about 33 KB. */
  andersons: "html",
  qtmarket: "html",
  /* The agsist Worker's /elev/feed: a JSON document, a few hundred bytes for one listing. */
  "agsist-portal": "json",
  /* A snapshot this repository wrote: a few hundred bytes of JSON. */
  "bunge-email": "json",
  "first-party": "json",
};
export const wireOf = (platform) => PLATFORM_WIRE[platform] ?? "html";

/* THE HTTP METHOD, PER PLATFORM. GET for everything but the one board whose
   own page asks another way. CIH's CashBidWidget.js does
       fetch(widgetUrl + params, { method: "POST" })
   with the parameters in the query string and no body, and the server answers
   a GET to the same address with HTTP 405 -- measured on the first poll after
   the CIH sources landed, 2026-10-02, 19 of 19 refused. Asking the way their
   page asks is the whole rule; nothing is sent that their page does not send. */
export const PLATFORM_METHOD = { cih: "POST" };
export const methodOf = (platform) => PLATFORM_METHOD[platform] ?? "GET";

/* HOW THE BODY IS OBTAINED, WHICH IS A THIRD QUESTION AGAIN.
 *
 * Everything here was `fetch` until 2026-08-20, when DTN Content Services
 * answered a probe from the Actions runner with:
 *
 *   "The api key is valid, but it is valid to be used within a browser only."
 *
 * The key was valid, the site id was valid, the path was right. Their gateway
 * scopes those widget keys to browser use and no server-side request passes it
 * — which is also why every path under /markets/ answered 403 whether or not it
 * existed. A `browser` source is loaded in a real Chromium on the customer's
 * own public page, and what we read is the response their own widget asked for.
 * See lib/cdp.mjs. */
/* Bushel joins dtn-cs on the browser: the board is fetched by the customer's
   own page at runtime, so a plain GET of the page returns a shell. We hold no
   credential -- theirs is public in their page, as it must be for a widget. */
/* GRADABLE STAYS ON THE BROWSER, AND THE REASON CHANGED ON 2026-09-15.
 *
 * It is no longer "nobody has shown it need not be". Three runs showed it, on
 * BOTH partners, from a GitHub runner:
 *
 *     adm   16:56  probe 3/3, then 122 of 136 boards read in 62s
 *     adm   17:20  probe 3/3, then 122 of 136 boards read in 62s
 *     poet  18:00  probe 3/3, then  35 of  35 boards read in 12s
 *
 * "Read" is not "answered 200": scripts/gradable_boards.mjs runs every body
 * through this adapter's own extract() and counts rows, so a shell page or a
 * login wall fails there. The fourteen ADM boards that did not read failed on
 * their own contents, and not one failed to arrive.
 *
 * THE LINE BELOW THIS COMMENT USED TO PROMISE "moving it here is one line and
 * saves the load". THAT PROMISE WAS WRONG, and changing the line is how it was
 * found: ten tests went red. A `fetch` source MAY NOT CARRY browserPage —
 * validateSource refuses it a hundred lines down, "has browserPage but platform
 * is not read through a browser, so nothing would use it" — and all
 * THIRTY-FIVE committed POET manifests carry one. The move is one line plus
 * thirty-five live files, and relaxing that guard to avoid them would be
 * softening a check that is doing its job.
 *
 * SO IT IS STILL BROWSER, AND THAT NOW HAS A COST WORTH NAMING: one page load
 * per source at about 45 seconds. ADM's 122 markets is ninety minutes against a
 * ten-minute cadence, so on this transport those manifests can never be polled
 * at all. The transport move and the thirty-five manifests are one change and
 * belong in one kit, with the POET files rewritten and re-read. */
/* THE EVIDENCE, KEPT WHERE THE DECISION IS.
 *
 * What stood here said: "Its board was read in run 92448519432 the way the
 * probe reads everything ... The instruments URL carries no key and says
 * `offer_type=public`, so a plain GET might well work — but their bootstrap
 * body opens `while(1);`, their page also calls /api/effu/user, and this
 * sandbox cannot reach gradable.com to find out. Declaring it `fetch` on that
 * reasoning would be a guess that fails as 0 bids at six in the morning." And
 * then: "If a run ever proves a plain GET returns the same JSON, moving it here
 * is one line and saves the load."
 *
 * Three runs proved it, on BOTH partners, from a GitHub runner:
 *
 *     adm   17:20  probe 3/3, then 122 of 136 boards read in 62s
 *     adm   16:56  probe 3/3, then 122 of 136 boards read in 62s
 *     poet  18:00  probe 3/3, then  35 of  35 boards read in 12s
 *
 * "Read" is not "answered 200": scripts/gradable_boards.mjs runs every body
 * through this adapter's own extract() and counts the rows, so a shell page or
 * a login wall is a failure there, not a pass. The fourteen ADM boards that did
 * not read failed on their own contents — nine returned an empty instruments
 * array and five carry rows with no futures price — and not one failed to
 * arrive.
 *
 * WHY THIS IS NOT A LUXURY. Browser costs a page load per source, about 45
 * seconds. POET's 35 sources are survivable that way. ADM's are 122, which is
 * ninety minutes against a ten-minute cadence: on the browser those manifests
 * could never be polled at all, whatever else was true about them.
 *
 * WHAT IT COSTS IF THIS IS WRONG. A source that cannot be read keeps its last
 * good file and stays published inside the withdrawal window, so a transport
 * that stopped working is a stale price and a loud failure, never a wrong one.
 * And it is one line back. */
export const PLATFORM_TRANSPORT = { "dtn-cs": "browser", bushel: "browser", gradable: "browser",
                                    /* StoneHedge draws its prices with React from a socket nothing
                                       recorded; the widget's own document is an empty shell (5,858
                                       bytes, the same for every customer). Only the rendered page has
                                       them. */
                                    stonehedge: "browser",
                                    /* newcoop WAS HERE until 2026-12-22. www.newcoop.com answered a
                                       plain request with HTTP 403 (2026-10-02, 66 of 66), and a browser
                                       page load was used to get past that, then waited out its
                                       Cloudflare check. A 403 is the site saying no (owner, Dec 21), so
                                       it is a plain request again, and it is not asked at all while it
                                       is in PLATFORM_STOPPED below. */
                                    /* landus WAS HERE until 2026-12-21. www.landus.ag answered plain
                                       requests with HTTP 429, and a browser page load was used to get
                                       past that. A 429 is the site saying no, so Landus is a plain
                                       fetch again and a 429 ends that run (the refusal hold in
                                       lib/breaker.mjs). */
                                    /* THE SAME CASHGRID PAGE AS agricharts-cashgrid, ASKED THROUGH A BROWSER
                                       -- 2026-10-30. Twenty-seven boards on eight operator domains
                                       (farmerswin.com, kbqinc.net, valleyspringsfarmerscoopsd.com,
                                       gnpcograin.com, jewellgrain.com, cissnaparkcoop.com,
                                       faasfeed.com) failed 35 to 37 of 40 passes as "no answer
                                       within" our 6-second plain request, while a normal browser
                                       loaded farmerswin.com (144 KB) and kbqinc.net (48 KB) on the
                                       runner the same night (capture.yml run 40981238561). It is the
                                       same honest request, made patiently, with a real browser's
                                       page load. Nothing is solved or evaded: a bot check still
                                       ends the attempt (lib/cdp.mjs BotCheck). */
                                    "agricharts-cashgrid-browser": "browser" };
export const transportOf = (platform) => PLATFORM_TRANSPORT[platform] ?? "fetch";

/* WHAT A BROWSER SOURCE HANDS BACK. Every browser platform above returns the
   BODY of one response the page asked for (lib/cdp.mjs capture). StoneHedge has
   no such response: the board is the DOM after the widget drew it, so it is read
   by captureRendered, which loads the customer's page, finds the widget address
   that page embeds, and returns the rendered document. `url` is then the widget's
   address WITHOUT the key (the iframe to look for), and `browserPage` the
   customer's page that embeds it. */
export const PLATFORM_CAPTURE = { stonehedge: "rendered" };

/* HOW MANY OF A PLATFORM'S SOURCES ONE PASS MAY ASK -- added 2026-10-02.
 * Landus is fifty locations behind one host that had to be met with a browser.
 * Fifty page loads a pass would spend the pass on one co-op and look like an
 * attack to them. So a pass asks the `perPass` least-recently-asked; the rest
 * are skipped (a skip moves nothing: last price, streak and timestamps carry).
 * Since 2026-12-22 each location is asked twice a trading day (lib/schedule.mjs)
 * and requests to one host are ten seconds apart (lib/hostgate.mjs), so the pace
 * is ten a pass: its 51 locations are read in six passes of the two-hour window,
 * about 102 asks a trading day where it was about 750 every day. */
export const PLATFORM_PACE = { landus: { perPass: 10 } };

/* WHAT A BROWSER-READ BOARD LOOKS LIKE, where the site can answer the same
 * address with something else first. newcoop.com serves a 6,136-byte check page
 * about half the time before reloading into the board (polls on 2026-10-02
 * alternated 66 ok / 66 refused). Its board's location headings are
 * <h1 class="text-4xl..."> (lib/adapters/newcoop.mjs). capture() keeps
 * listening past a response that fails this. */
export const PLATFORM_ACCEPT = {
  /* newcoop's accept test (its <h1 class="text-4xl"> headings) went with its
     browser read, 2026-12-22: it kept listening past their check page. */
  /* The board itself writes its cells with writeBidCell; a holding page or an
     error page served at the same address does not. capture() keeps listening
     past a response that fails this. A bot check still ends the read at once. */
  "agricharts-cashgrid-browser": (body) => /writeBidCell/.test(String(body)) };
export const acceptOf = (platform) => PLATFORM_ACCEPT[platform] ?? null;
export const paceOf = (platform) => PLATFORM_PACE[platform] ?? null;

/* PLATFORMS THE OWNER STOPPED READING -- 2026-12-21. Not asked at all, on any
 * pass; the reason is what the status board prints. Each source keeps its
 * manifest and its last good file, which is held and withdrawn on the usual
 * rule. A board pasted by hand (PLATFORM_PASTE) is still used.
 *
 *   newcoop   www.newcoop.com answers our browser with a Cloudflare bot check.
 *             It used to be asked again every three hours; a bot check is the
 *             site saying no, so it is not asked until they say otherwise.
 *   fivestar  every one of its 21 sources was refused on every pass.
 *   gradable  the owner stopped reading every board on gradable.com (ADM, POET Grain, Bacres Grain);
 *             their 157 sources are listed with no price (platform "not-read"), and the three
 *             gradable workflows are gone, so its reader code is never reached. This entry keeps
 *             any manifest that still says "gradable" from being asked. */
export const PLATFORM_STOPPED = {
  newcoop: "NEW Cooperative's site answers with a bot check, and the owner stopped reading it on 2026-12-21 "
    + "until they agree; a board pasted by hand is still used.",
  fivestar: "Five Star's board refused every read, and the owner paused it on 2026-12-21.",
  gradable: "The owner stopped reading every board on gradable.com on 2026-12-21; those locations are listed with no price.",
};
export const stoppedOf = (platform) => PLATFORM_STOPPED[platform] ?? null;

/* A BOARD SIG PASTES BY HAND, WHEN THE SITE WILL NOT LET OUR READER IN -- 2026-10-20.
 * www.newcoop.com answers our browser with a Cloudflare bot check. Sig opens the
 * page himself and pastes it into the elevator desk; the agsist subs worker
 * serves the rows here (public, the board's own numbers, no key). poll.mjs reads
 * this only when the live read did not give a board, and uses it only when the
 * paste is at least as new as the board already held: the newer of live and
 * pasted wins. lib/freshness.mjs PASTED_WITHDRAW_H says how long it is held. */
export const PLATFORM_PASTE = { newcoop: "https://agsist-api.dnilgis.workers.dev/elev/paste/newcoop" };
export const pasteOf = (platform) => PLATFORM_PASTE[platform] ?? null;

/** The ids a pass may ask on each paced platform: the perPass least-recently
 *  attempted (never-attempted first, then oldest), ties by id. Pure. */
export function pacedIn(sources, lastAttempt = new Map(), pace = PLATFORM_PACE) {
  const allowed = new Set();
  for (const [platform, { perPass }] of Object.entries(pace)) {
    const mine = sources.filter((s) => s.platform === platform);
    mine.sort((a, b) => (lastAttempt.get(a.id) ?? -Infinity) - (lastAttempt.get(b.id) ?? -Infinity)
      || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    for (const s of mine.slice(0, perPass)) allowed.add(s.id);
  }
  return allowed;
}
export const captureOf = (platform) => PLATFORM_CAPTURE[platform] ?? "response";

/* WHERE A BOARD'S OWN PAGE NOW ASKS -- 2026-12-28. From 2026-12-23 the CHS
 * regions' and Michigan Ag's Bushel pages load the 8.0.0 front end, which asks
 * GetPublicBidsList and never GetBidsList; River Country, Synergy, Northside
 * and Meyer Brothers still answer GetBidsList (poll run 52372529341's request
 * lists; bushel probe run 52407689647 read the body: the same shape, the
 * contract named and not priced, lib/adapters/bushel.mjs). A manifest keeps
 * the address it was built on; a browser read listens for either, so a page
 * that has moved and one that has not are both read. Nothing new is asked
 * for: it is the response the customer's own page requests. */
export const PLATFORM_ALSO_ASKS = {
  bushel: {
    "https://api.bushelpowered.com/api/markets/aggregator/bids/v1/GetBidsList":
      ["https://api.bushelpowered.com/api/markets/aggregator/bids/v1/GetPublicBidsList"],
  },
};
/** The response(s) a browser read listens for: the manifest's url, or a list when its page may ask elsewhere. */
export function targetsOf(source) {
  const more = PLATFORM_ALSO_ASKS[source?.platform]?.[source?.url] ?? [];
  return more.length ? [source.url, ...more] : source?.url;
}

/* SIDE RESPONSES A RENDERED READ KEEPS -- 2026-10-27. The StoneHedge widget
   asks for its own delivery periods while it draws; they name the contract
   each period's basis is against, which a board that stops printing its month
   column still states there (lib/adapters/stonehedge.mjs contractFromPeriods).
   Only what the page itself fetched is kept; nothing more is requested. */
export const PLATFORM_KEEP = { stonehedge: /\/settings\/v2\/delivery-periods\b/ };
export const keepOf = (platform) => PLATFORM_KEEP[platform] ?? null;

/* A BOARD THIS REPOSITORY WROTE ITSELF, READ FROM THE CHECKOUT -- 2026-10-14.
 *
 * Bunge's morning email reaches us through a mailbox, not a web page:
 * scripts/email-bids.mjs (its own workflow, email-bids.yml) writes what the
 * email said to data/email/<listing id>.json and commits it. The poller runs in
 * a checkout of this same repository, so it reads that file from disk. Fetching
 * it back from raw.githubusercontent.com would add a CDN's cache and a network
 * failure to a file that is already sitting there.
 *
 * The source's `url` is still the absolute https address the file is published
 * at (validateSource insists on it, and it is what the board file records), and
 * it has to be exactly RAW_BASE + this prefix + a file name: that is the only
 * path the poller will read, so a manifest cannot point it anywhere else on the
 * runner's disk. Not a transport in PLATFORM_TRANSPORT, which is the closed set
 * of browser platforms. */
export const LOCAL_RAW_BASE = "https://raw.githubusercontent.com/dnilgis/bids/main/";
export const PLATFORM_LOCAL = { "bunge-email": "data/email/" };
/* NOT ACTIVE UNTIL ITS FIRST FILE EXISTS -- 2026-10-14.
 *
 * Before the mailbox job has written a snapshot there is nothing to read, and
 * reading nothing would paint the elevator "down" on the public map (and drop
 * the grey licence pin it claims) over a setup step, not over anything the
 * elevator did. So until the file has been written once the source is treated
 * exactly as if it were disabled: the poller does not list it, the directory
 * does not draw it or let it claim a licence row, and whatever represented
 * that yard before (a portal listing, the grey registry pin) stays as it was.
 * The file is committed and never deleted, so once it has existed the normal
 * hold / stale / withdraw rules apply. `exists` is node:fs existsSync, passed
 * in so this file stays free of the filesystem. */
export function awaitingFirstFile(s, root, exists) {
  const rel = localPathOf(s);
  return !!rel && !exists(`${String(root).replace(/\/+$/, "")}/${rel}`);
}

/** The repository-relative path a local platform's source reads, or null. */
export function localPathOf(s) {
  const dir = PLATFORM_LOCAL[s?.platform];
  if (!dir) return null;
  const u = String(s.url ?? "");
  if (!u.startsWith(LOCAL_RAW_BASE + dir)) return null;
  const rel = u.slice(LOCAL_RAW_BASE.length);
  return /^[a-z0-9/-]+\.json$/.test(rel) && !rel.includes("..") && rel.slice(dir.length).indexOf("/") < 0 ? rel : null;
}

/* https, or loopback.
   An http page on a public host would put a cash board on an unauthenticated
   wire, which is the same objection the `url` check makes. Loopback is not a
   wire -- and without this the whole browser path could only ever be tested
   against the live internet, which is not a test. */
export function isBrowsablePage(u) {
  if (/^https:\/\//.test(u)) return true;
  try {
    const h = new URL(u).hostname;
    return /^http:\/\//.test(u) && (h === "127.0.0.1" || h === "localhost" || h === "::1");
  } catch { return false; }
}

/* Declared knobs, so a typo is caught at load rather than at 3am on a Sunday.
   The values themselves live in board.mjs; these are the names a manifest may
   use, kept here because this is the file that reads manifests. */
/* Which money a board may be in, and what places a source in a country. The
   list lives in lib/currency.mjs so the validator and the reader cannot come
   to different answers about it. */
import { CURRENCIES, COUNTRIES, CURRENCY_OF_COUNTRY, countryOfState } from "./currency.mjs";

/* ONE LIST, NOT TWO -- 2026-09-07.
 *
 * These were typed out here as literals while lib/board.mjs held the rules
 * themselves, so the validator and the reader each had their own idea of what
 * a legal value was. Adding `round-cent-both` to board.mjs proved it: the mode
 * worked perfectly in checkIdentity and every manifest that declared it was
 * rejected on load by this file, with a message listing four modes that no
 * longer described the code.
 *
 * The comment two lines above already states the rule for CURRENCIES -- "the
 * list lives in lib/currency.mjs so the validator and the reader cannot come
 * to different answers about it" -- and these two were the exception to it.
 * Derived now, so a mode cannot exist in one file and not the other. */
import { CASH_ROUNDING, FUTURES_UNITS as FUTURES_UNIT_SCALES } from "./board.mjs";

export const CASH_ROUNDING_MODES = Object.keys(CASH_ROUNDING);
export const FUTURES_UNITS = Object.keys(FUTURES_UNIT_SCALES);

const REQUIRED = ["id", "operator", "location", "platform", "url"];

/* NOT EVERY COMPLAINT SHOULD DROP A SOURCE, AND THIS FILE USED TO SAY SO WHILE
 * DOING THE OPPOSITE. The lat/lon check carried the comment "Warn rather than
 * reject: a source can be useful to the dashboard before it is useful to the
 * site" and then pushed onto the list that drops it. sunriseag-buckman ships
 * with `lat: null, lon: null` on purpose -- the Census geocoder returns zero
 * matches for its address and a coordinate that is not derived from a source is
 * not a coordinate -- so under the old code that source was silently thrown
 * away at load, which is the one outcome the comment was arguing against.
 *
 * Two channels now. `validateSource` still returns the fatal list. `warnSource`
 * returns the things worth saying that must not cost an elevator its reading. */
export function warnSource(s) {
  const notes = [];
  const id = s && s.id ? `"${s.id}"` : "(no id)";
  if (s?.lat === null || s?.lon === null)
    notes.push(`${id}: no coordinates. It will be read and published, but it cannot be ` +
               `placed on the cash-bids map and no farmer will find it by distance.`);
  if (s?.inMerge === false)
    notes.push(`${id}: inMerge is false, so it is read but deliberately kept off the map.`);
  return notes;
}

/** Validate one source. Returns [] when clean, else a list of complaints. */
/* Where a source's coordinate may be, by country. Wide enough for the whole
   growing area and narrow enough that a swapped pair falls out. */
export const COORD_BOX = {
  US: { lat: [24, 50], lon: [-125, -66], what: "the continental US" },
  /* Middle Island ON is 41.7N and the Yukon reaches -141; Newfoundland reaches
     -52. Farmland stops well short of 70N, which is the ceiling here. */
  CA: { lat: [41, 70], lon: [-141, -52], what: "Canada" },
};

export function validateSource(s, seenIds = new Set()) {
  const bad = [];
  const id = s && s.id ? `"${s.id}"` : "(no id)";
  if (!s || typeof s !== "object") return ["source is not an object"];
  /* A LISTING-ONLY RECORD (2026-12-22): a board we stopped reading that stays
     listed (keepListed, enabled false) carries nothing that reads it: no url,
     no browserPage, no locationId, no bands. Its name, town and pin are what
     it is for, and those are checked below like any other. */
  const listing = s.keepListed === true && s.enabled === false;
  for (const k of REQUIRED) if (!s[k] && !(listing && k === "url")) bad.push(`${id}: missing ${k}`);
  if (s.id && seenIds.has(s.id)) bad.push(`${id}: duplicate id`);
  /* "not-read" (2026-12-22) names no reader at all: the platform of a board we
     stopped reading, kept listed. Only a listing-only record may carry it; a
     source that is read must name a platform with an adapter. */
  if (s.platform === NOT_READ) {
    if (!listing) bad.push(`${id}: platform "${NOT_READ}" is only for a listing-only record (keepListed true, enabled false)`);
  } else if (s.platform && !PLATFORMS.includes(s.platform))
    bad.push(`${id}: unknown platform "${s.platform}" (known: ${PLATFORMS.join(", ")})`);
  if (s.url && !/^https?:\/\//.test(s.url)) bad.push(`${id}: url is not absolute`);

  /* A PLACEHOLDER IS NOT A VALUE -- 2026-08-29.
   *
   * dtn-probe.yml prints a manifest skeleton with "SET THIS" in every field it
   * cannot measure, and says so: "Fill in every SET THIS in the output ... and
   * only then commit a manifest and enable it." FORTY-THREE sources were
   * committed and enabled with `"website": "SET THIS"` still in them -- Allied,
   * Country Partners, Premier, Country Visions, Ag-Land FS and Insight FS, 43
   * of the 255 green pins, every one of them live and priced within the day.
   *
   * Nothing caught it because nothing looked. The checks below ask whether a
   * field is PRESENT; none asked whether what is in it is real. A skipped step
   * that leaves its own marker behind is the cheapest possible thing to catch,
   * and this is the line that catches it. */
  for (const [k, v] of Object.entries(s))
    if (typeof v === "string" && /^\s*SET[ _-]?THIS\s*$/i.test(v))
      bad.push(`${id}: ${k} is still the probe's "SET THIS" placeholder. The skeleton was ` +
               `committed without being filled in. For a browser source the website is the ` +
               `origin of its own browserPage; everything else has to be measured or looked up.`);

  /* maxAgeH: a source's own, SHORTER withdrawal line (lib/freshness.mjs
     withdrawHFor). It can only shorten WITHDRAW_H, and a value at or past it is
     simply ignored there. What is refused here is a value that is not a
     positive number at all, because that is a typo, not a policy. */
  /* commodityMatch / commodityExclude: patterns buildFile tests against the
     commodity name. One that does not compile would throw on every read. */
  for (const k of ["commodityMatch", "commodityExclude"])
    if (k in s && s[k] !== null) {
      if (typeof s[k] !== "string" || !s[k].trim()) bad.push(`${id}: ${k} must be a non-empty pattern string or null`);
      else try { new RegExp(s[k], "i"); } catch (e) { bad.push(`${id}: ${k} is not a valid pattern (${e.message})`); }
    }
  if ("maxAgeH" in s && !(typeof s.maxAgeH === "number" && Number.isFinite(s.maxAgeH) && s.maxAgeH > 0))
    bad.push(`${id}: maxAgeH must be a positive number of hours (it can only shorten the shared withdrawal line)`);

  /* A source with no band publishes nothing, so an empty `bands` is a silent
     outage rather than a config error. Say it at load time. */
  if (listing && s.bands === undefined) { /* nothing to band: it is never read */ }
  else if (!s.bands || !Object.keys(s.bands).length)
    bad.push(`${id}: no bands. Every commodity needs a floor and ceiling before it can publish.`);
  else
    for (const [c, r] of Object.entries(s.bands)) {
      if (!Array.isArray(r) || r.length !== 2 || !r.every((n) => typeof n === "number"))
        bad.push(`${id}: band for ${c} must be [floor, ceiling]`);
      else if (!(r[0] < r[1])) bad.push(`${id}: band for ${c} is inverted or empty`);
    }
  /* Coordinates are not optional for a source that is meant to appear on a
     distance-sorted map. Warn rather than reject: a source can be useful to the
     dashboard before it is useful to the site. */
  /* A coordinate is a number or an explicit null. Null says somebody looked and
     could not derive one; missing says nobody has looked. Half a coordinate is
     neither -- it puts a pin in the Gulf of Guinea -- so both or neither. */
  for (const k of ["lat", "lon"])
    if (!(k in s))
      bad.push(`${id}: no ${k}. Set it, or set it to null to say plainly that no coordinate could be derived.`);
    else if (s[k] !== null && typeof s[k] !== "number")
      bad.push(`${id}: ${k} must be a number or null`);
  if ("lat" in s && "lon" in s && (s.lat === null) !== (s.lon === null))
    bad.push(`${id}: lat and lon must both be numbers or both be null. Half a coordinate is not a place.`);
  /* THE BOX IS PER COUNTRY, AND IT USED TO BE THE UNITED STATES ONLY — 2026-09-15.
   *
   * The check below exists to catch a transposed pair: a latitude and longitude
   * swapped read as plausible numbers and land in the wrong hemisphere. It did
   * that by asserting the continental US, on a feed that already publishes
   * Canadian boards. Two Ontario sources pass it TODAY only by accident —
   * addisgrain-oromedonte at 44.45 and sharedonfarms-owensound at 44.52 sit
   * inside the US latitude band because southern Ontario is south of Minnesota.
   *
   * ADM's bootstrap is where that ran out. Five of their markets — Calgary and
   * Lloydminster AB, North Battleford, Vanscoy and Watson SK — carry ADM's own
   * geocoded coordinate at latitudes 51 to 58, and this line refused every one.
   * Not the row: the MANIFEST, and loadSources validates before it skips a
   * disabled source, so five held-disabled files would have put five errors
   * into every pass for the whole feed.
   *
   * So the box is chosen by the source's country — its own if it declares one,
   * otherwise the one its state code implies. NOTHING IS LOOSENED FOR A US
   * SOURCE: the US box is the same four numbers it always was. The Canadian box
   * is Canada, and the transposition it was written to catch is still caught —
   * swapping Calgary's pair gives a latitude of -114, which is not a latitude
   * at all and is outside every box here. */
  if (typeof s.lat === "number" && typeof s.lon === "number") {
    const country = s.country ?? countryOfState(s.state) ?? "US";
    const box = COORD_BOX[country] ?? COORD_BOX.US;
    if (!(s.lat > box.lat[0] && s.lat < box.lat[1] && s.lon > box.lon[0] && s.lon < box.lon[1]))
      bad.push(`${id}: ${s.lat},${s.lon} is not in ${box.what}. A transposed pair reads as a plausible number and lands in the wrong hemisphere.`);
  }

  /* THE MANIFEST HAS TO SAY WHICH LOCATION, EVEN WHEN THE ANSWER IS "NONE".
     `null` means their page carries one location and does not key its rows;
     missing used to match EVERY row on the page, which is how one town's bids
     end up on another town's board. See normLocationId in parse.mjs. */
  /* A browser source has TWO urls and needs both: `url` is the response we are
     waiting for, `browserPage` is the page that will ask for it. Without the
     second there is nothing to load and the source would wait out its timeout
     on every poll. */
  if (s.platform && transportOf(s.platform) === "browser" && !(listing && s.browserPage === undefined)) {
    if (!s.browserPage)
      bad.push(`${id}: platform "${s.platform}" is read through a browser and needs browserPage — the public page whose own widget requests ${s.url ?? "that url"}.`);
    else if (!isBrowsablePage(s.browserPage))
      bad.push(`${id}: browserPage must be an https url (or a loopback address, for tests)`);
  } else if (s.browserPage) {
    bad.push(`${id}: has browserPage but platform "${s.platform}" is not read through a browser, so nothing would use it.`);
  }

  if (s.platform && PLATFORM_LOCAL[s.platform] && !localPathOf(s))
    bad.push(`${id}: platform "${s.platform}" reads a file this repository writes, and its url must be ` +
             `${LOCAL_RAW_BASE}${PLATFORM_LOCAL[s.platform]}<name>.json`);

  if (!("locationId" in s) && !listing)
    bad.push(`${id}: no locationId. Set it to their page's own location key, or to null if the page carries exactly one location and does not key its rows.`);

  if (s.notPostedSince !== undefined && !isDay(s.notPostedSince))
    bad.push(`${id}: notPostedSince must be a day, YYYY-MM-DD (the day the yard was first seen missing from its operator's feed).`);
  if (s.cashRounding !== undefined && !CASH_ROUNDING_MODES.includes(s.cashRounding))
    bad.push(`${id}: cashRounding "${s.cashRounding}" is not one of ${CASH_ROUNDING_MODES.join(", ")}`);
  if (s.futuresUnits !== undefined && !FUTURES_UNITS.includes(s.futuresUnits))
    bad.push(`${id}: futuresUnits "${s.futuresUnits}" is not one of ${FUTURES_UNITS.join(", ")}`);

  /* SECRETS LIVE IN REPO SECRETS. A manifest may say WHICH secret to use and
     must never say what it is -- including by carrying it in the url, where
     every log line, every error message and every redirect would keep it. */
  if ("apiKey" in s)
    bad.push(`${id}: carries an apiKey. Use apiKeyEnv with the NAME of a repo secret.`);
  if (s.url && /[?&]apikey=/i.test(s.url))
    bad.push(`${id}: has a key in its url. Use apiKeyEnv; poll.mjs sends it as a header so it stays out of the logs.`);
  if (s.apiKeyEnv !== undefined && !/^[A-Z][A-Z0-9_]*$/.test(String(s.apiKeyEnv)))
    bad.push(`${id}: apiKeyEnv should be the NAME of an environment variable, not a value.`);
  /* A list of strings, and nothing else: a bare string would silently match
     every symbol that starts with any of its characters. */
  if (s.foreignQuote !== undefined &&
      !(Array.isArray(s.foreignQuote) && s.foreignQuote.length &&
        s.foreignQuote.every((p) => typeof p === "string" && p.trim().length)))
    bad.push(`${id}: foreignQuote must be a non-empty array of futures-symbol ` +
      `prefixes, e.g. ["RS"] for ICE canola. Leave it out for a board whose every ` +
      `quote is in the same unit and currency as its cash.`);
  if (s.cashRoundingCents !== undefined &&
      !(typeof s.cashRoundingCents === "number" && s.cashRoundingCents >= 0 && s.cashRoundingCents <= 1))
    bad.push(`${id}: cashRoundingCents must be 0-1 (cents). Larger than a tick or two is not rounding.`);
  if (s.enabled !== undefined && typeof s.enabled !== "boolean")
    bad.push(`${id}: enabled must be true or false`);
  /* keepListed: a board we stopped reading whose location stays on the map
     and in the feed's listed locations, with no price (merge_bids
     listedLocations, build_directory). Only on a source switched off. */
  if (s.keepListed !== undefined && (s.keepListed !== true || s.enabled !== false))
    bad.push(`${id}: keepListed is only true, and only on a source with enabled false`);

  /* A CURRENCY THAT IS NOT ONE OF OURS IS A TYPO OR A COUNTRY WE HAVE NOT DONE
     THE WORK FOR, AND EITHER WAY IT MUST NOT PUBLISH. Adding a third currency
     is not one line here: it needs a band set in that currency, a consumer that
     renders it, and somebody who has looked at a board in it. */
  if (s.currency !== undefined && s.currency !== null && !CURRENCIES.includes(s.currency))
    bad.push(`${id}: currency "${s.currency}" is not one of ${CURRENCIES.join(", ")}. ` +
      `Adding one is a piece of work, not a string.`);
  if (s.country !== undefined && s.country !== null && !COUNTRIES.includes(s.country))
    bad.push(`${id}: country "${s.country}" is not one of ${COUNTRIES.join(", ")}`);
  /* THE TWO MUST AGREE WITH EACH OTHER AND WITH THE STATE. A source stamped
     country US and currency CAD is a stamping bug, and it would publish. */
  if (s.country && s.currency && CURRENCY_OF_COUNTRY[s.country] !== s.currency)
    bad.push(`${id}: country ${s.country} and currency ${s.currency} disagree`);
  if (s.state && s.country && countryOfState(s.state) &&
      countryOfState(s.state) !== s.country)
    bad.push(`${id}: state ${s.state} is in ${countryOfState(s.state)}, not ${s.country}`);
  return bad;
}

/** Turn a manifest row into the shape buildFile() wants. */
export function toConfig(s) {
  return {
    id: s.id,
    /* FAITHFULLY, INCLUDING THE NULL. This used to be
       `String(s.locationId ?? "")`, which turned a deliberate null into an
       empty string and, worse, meant the key was always present by the time
       buildFile saw it -- so buildFile's own "the manifest must say which
       location" guard could never fire. A conversion that makes a guard
       downstream unreachable is not a conversion, it is a hole. */
    locationId: s.locationId === null || s.locationId === undefined
      ? null : String(s.locationId),
    location: s.location,
    /* Said by a person (lib/not-posted.mjs); read by buildFile for a yard missing from a feed that parsed. */
    notPostedSince: s.notPostedSince ?? null,
    /* Which commodities this source is expected to post. Built from the bands,
       so the two cannot drift: if it has a band it is expected, and if it is
       expected it has a band. */
    expect: new RegExp(Object.keys(s.bands).join("|"), "i"),
    bands: s.bands,
    cashRoundingCents: s.cashRoundingCents ?? 0,
    foreignQuote: s.foreignQuote ?? undefined,
    /* Two yards in one board section, told apart by commodity name
       (buildFile). Absent on every other source. */
    commodityMatch: s.commodityMatch ?? null,
    commodityExclude: s.commodityExclude ?? null,
    /* The two knobs added 2026-08-20. Both were live in board.mjs and neither
       reached it, because this function is the only thing that hands a
       manifest to buildFile and it did not carry them. A knob nothing passes
       through is a knob that silently does nothing. */
    cashRounding: s.cashRounding,
    futuresUnits: s.futuresUnits,
    /* WHAT THIS SOURCE PUBLISHES ON WHEN ITS BOARD HAS NO FUTURES COLUMN.
       AgriCharts boards carry cash, basis and a futures CHANGE and no price, so
       cash - basis = futures can never run on them. buildFile refuses such a
       source unless it names the alternative AND every row carries that same
       stamp from the adapter. It has to travel through here or the declaration
       silently does nothing and the source refuses for a reason nobody can
       find -- see the note above about knobs that do not reach board.mjs. */
    identityAlternative: s.identityAlternative ?? null,
    zip: s.zip ?? null, lat: s.lat ?? null, lon: s.lon ?? null,
    /* WITHOUT THESE TWO, buildFile CANNOT ANSWER "which money". Same failure
       mode as cashRounding and futuresUnits before 2026-08-20: the field was
       in the manifest, board.mjs read it, and nothing carried it across, so
       the declaration silently did nothing. */
    state: s.state ?? null,
    currency: s.currency ?? null,
    phone: s.phone ?? null, email: s.email ?? null, website: s.website ?? null,
    operator: s.operator,
    schema: s.schema ?? `${s.platform}/1`,
    publicNote: s.publicNote,
    /* An elevator's own listing facts (agsist portal): carried into the board
       file's source block. Absent on every other source. */
    portal: s.portal ?? undefined,
  };
}

/**
 * @param {Array} rows parsed manifest rows
 * @returns {{sources: Array, errors: string[]}} enabled sources only; a source
 *   that fails validation is DROPPED and reported, never half-loaded.
 */
export function loadSources(rows) {
  const errors = [];
  const seen = new Set();
  const sources = [];
  const warnings = [];
  for (const r of rows) {
    const bad = validateSource(r, seen);
    if (r && r.id) seen.add(r.id);
    if (bad.length) { errors.push(...bad); continue; }
    if (r.enabled === false) continue;
    warnings.push(...warnSource(r));
    sources.push(r);
  }
  return { sources, errors, warnings };
}

/* EVERY URL A SOURCE WILL ANSWER ON, IN ORDER.
   fetch.mjs tried the apex then the www host, because one of them redirecting
   or failing DNS is not the elevator being down. poll.mjs shipped with a single
   URL and lost that. A source may list `altUrls`; the apex/www twin is added
   automatically because forgetting it is the common case. */
export function urlsFor(s) {
  const out = [s.url, ...(s.altUrls ?? [])];
  try {
    const u = new URL(s.url);
    const twin = u.hostname.startsWith("www.")
      ? u.hostname.slice(4) : `www.${u.hostname}`;
    const alt = new URL(s.url); alt.hostname = twin;
    out.push(alt.toString());
  } catch { /* a malformed url is caught by validation, not here */ }
  return [...new Set(out)];
}

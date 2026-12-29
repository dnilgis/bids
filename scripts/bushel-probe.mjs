#!/usr/bin/env node
/* WHAT CAME BACK FROM A BUSHEL BOARD, AND WHAT ROUNDING RULE IT USES.
 *
 * The sibling of scripts/dtn-probe.mjs, and it exists for the same reason.
 * One Bushel page can carry a whole co-operative: the sweep on 2026-08-25
 * asked ten pages and every one of them answered, so the expensive part of
 * adding them is not the adapter -- that is written and already reading CHS
 * Farmers Alliance live -- it is finding out WHAT came back and writing a
 * manifest per location without inventing anything.
 *
 * THIS WRITES NOTHING. It prints. A source file is a claim about somebody
 * else's business and it gets made by a person who has read the evidence.
 *
 *   node scripts/bushel-probe.mjs --page https://www.chs-herman.com/grain/cash-bids/
 *   node scripts/bushel-probe.mjs --list probe-lists/bushel-candidates.txt
 *   node scripts/bushel-probe.mjs --fixture fixtures/bushel-chsfarmersalliance.json
 *
 * WHY IT RUNS ON THE RUNNER. It needs a real Chromium against a real network.
 * The sandbox has neither: its egress proxy re-signs TLS with a certificate
 * Chromium will not accept, so the browser makes zero requests and the capture
 * times out. Measured 2026-08-25, three handshake failures and no request ever
 * reaching the host. On the runner it is one workflow_dispatch.
 *
 * IT HOLDS NO CREDENTIAL. Bushel's board is fetched by the customer's own page
 * in the reader's browser, so loading that page is all the authorisation there
 * is or needs to be. Same arrangement as dtn-cs. See lib/cdp.mjs.
 *
 * THE ROUNDING MODE IS MEASURED, NOT GUESSED, and that is the whole point of
 * running this before writing manifests. On 2026-08-25 six operators were
 * enabled without it and every one was refused on `cash - basis = futures`:
 * Ag-Land floors its cash 80 rows out of 80, CHS floors 12 out of 12, and
 * three others round BOTH displayed figures independently so no rule on one of
 * them can ever reconcile the pair. Same evidence, three different answers.
 * Guessing would have been wrong five times out of six.
 */
import { readFileSync } from "node:fs";
import { capture } from "../lib/cdp.mjs";
import { extract, VERIFIED_NAMED } from "../lib/adapters/bushel.mjs";
import { SHARED_PAGES } from "../lib/adapters/index.mjs";
import { readShared, describeQuotes } from "../lib/quotes.mjs";
import { safeFetch } from "../lib/safe-fetch.mjs";
import { UA } from "../lib/ua.mjs";

/* THE PASS'S QUOTES, READ ONCE PER RUN -- 2026-12-28. Bushel's public bid list
   names each row's contract and prints no price (lib/adapters/bushel.mjs), so
   its rows can only be checked against the CBOT quotes the poller reads every
   pass. The probe reads the same pages the same way (lib/quotes.mjs
   readShared, the bushel spec in lib/adapters/index.mjs), once, so what it
   prints is what a pass would publish. It prints counts and the reasons rows
   were refused, which name contracts and never a price. */
let quotesOnce = null;
async function quotes() {
  if (quotesOnce) return quotesOnce;
  quotesOnce = (async () => {
    const get = async (u) => {
      try {
        const res = await safeFetch(u, { headers: { "User-Agent": UA, Accept: "text/html" },
                                         signal: AbortSignal.timeout(20000) });
        if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
        return { ok: true, body: await res.text() };
      } catch (e) { return { ok: false, error: e.message }; }
    };
    const { ctx, problems } = await readShared(SHARED_PAGES.bushel, get, { now: new Date() });
    const said = describeQuotes(ctx?.contracts);
    console.log(`   quotes    ${said || "none read"}${problems.length ? ` (${problems.length} page(s) failed)` : ""}`);
    return ctx;
  })();
  return quotesOnce;
}

/* TWO GENERATIONS, AND THIS KNEW ONE — 2026-08-29.
 *
 * The 2026-08-29 run asked seventeen pages and read five. The other twelve
 * were not silent: discover.mjs had already recorded what they call, and it
 * is `cash-bids`, not `GetBidsList`. scripts/discover.mjs says so in its own
 * bushel signature comment and has since 2026-08-21:
 *
 *     Two generations are in use and both are real:
 *       api.bushelpowered.com/api/markets/aggregator/bids/v1/GetBidsList
 *       futures.bushelops.com/api/v1/cash-bids
 *
 * This file knew the first and waited 60 seconds for it on pages that were
 * never going to send it. Twelve boards read as "unread" because the probe
 * was listening on the wrong address.
 *
 * THE SECOND ENTRY IS A PATH, NOT A URL, AND DELIBERATELY SO. discover's
 * ledger keeps only the last path segment of each response, so the ORIGIN of
 * the second generation has not been measured for these particular sites --
 * `futures.bushelops.com` is what the comment above records, and asserting it
 * for a site nobody has watched would be inventing it. matchesTarget() in
 * lib/cdp.mjs falls back to a plain substring test when its target will not
 * parse as a URL, which is exactly the tool for this. The run prints the full
 * URL it captured, so the first run measures the origin instead of guessing
 * it, and this line can become a URL afterwards.
 *
 * ORDER MATTERS ONLY FOR SPEED. A page is loaded once per target until one
 * answers, so the generation that already worked for five sites is tried
 * first.
 *
 * THE ORIGIN IS NOW MEASURED — 2026-08-29, run 90064858519. Riceland answered
 * the second entry and the probe printed the full URL it captured:
 *
 *     https://futures.bushelops.com/api/v1/cash-bids
 *
 * which is the origin the comment above could only record from discover's
 * ledger. The entry below STAYS A PATH anyway: one site measured is one site,
 * and a substring target costs nothing while a wrong origin costs a run.
 *
 * A THIRD ADDRESS — 2026-12-28. From Dec 23 the CHS, Michigan Ag and other
 * first-generation pages load Bushel's 8.0.0 front end, and it no longer asks
 * for GetBidsList. The poll's own request lists (run 52372529341, 19:50 UTC
 * Dec 28, chs-texoma-frederick and chsdevilslake-hannaford among them) show
 * the page asking api.bushelpowered.com/.../bids/v1/GetPublicBidsList instead,
 * next to the same GetMarketsConfig. Nothing refused us: the page simply asks
 * for something else. It is tried FIRST because that is where those pages
 * went, and what it answers is printed as a shape (below) before any code
 * reads it. */
const TARGETS = [
  "https://api.bushelpowered.com/api/markets/aggregator/bids/v1/GetPublicBidsList",
  "https://api.bushelpowered.com/api/markets/aggregator/bids/v1/GetBidsList",
  "/api/v1/cash-bids",
];

/* THE SHAPE OF A BODY, WITH EVERY VALUE TAKEN OUT — 2026-12-28.
 * A new address needs its body read before an adapter branch is written for
 * it (the rule above). This repository's Actions logs are public, and no
 * exchange futures price may be printed in them (lib/ds45.mjs), so the body
 * itself is never printed here. What is printed is its skeleton: the keys,
 * the type of each value, and for an array its length and the union of its
 * items' keys. A string prints as `str`, a number as `num`. No value of any
 * kind reaches the log. Exported for its test. */
export function shapeOf(body, maxDepth = 8) {
  let data;
  try { data = JSON.parse(String(body)); }
  catch { return `not JSON (${String(body ?? "").length} character(s))`; }
  const walk = (v, depth) => {
    if (v === null) return "null";
    if (Array.isArray(v)) {
      if (!v.length) return "[]";
      if (depth >= maxDepth) return `[${v.length} x ...]`;
      const objs = v.filter((x) => x && typeof x === "object" && !Array.isArray(x));
      if (objs.length === v.length) {
        const merged = {};
        for (const o of objs) for (const [k, x] of Object.entries(o)) if (!(k in merged) || merged[k] === null) merged[k] = x;
        return `[${v.length} x ${walk(merged, depth + 1)}]`;
      }
      return `[${v.length} x ${[...new Set(v.map((x) => walk(x, depth + 1)))].join("|")}]`;
    }
    switch (typeof v) {
      case "string": return "str";
      case "number": return "num";
      case "boolean": return "bool";
      case "object": {
        if (depth >= maxDepth) return "{...}";
        return `{${Object.entries(v).map(([k, x]) => `${k}: ${walk(x, depth + 1)}`).join(", ")}}`;
      }
      default: return typeof v;
    }
  };
  return walk(data, 0);
}

const args = process.argv.slice(2);
const arg = (name, dflt = null) => {
  const i = args.indexOf(name);
  return i === -1 ? dflt : args[i + 1];
};

/* ---- the rounding question, asked of one location's rows ---------------- */

/* IMPORTED, NOT REIMPLEMENTED — 2026-09-07.
 *
 * This file used to carry its own copy of the counter, "deliberately the same
 * shape as dtn-probe's, so the two probes can be read against each other". They
 * could not: dtn-probe measured `derived - cash` and this one measured
 * `cash - want`, so the same board printed residuals of opposite sign in the two
 * logs. Both copies also rounded the board's cash to the cent before measuring
 * it, which invents a residual on any board posting cash below the cent.
 *
 * The counter now lives in lib/rounding.mjs, uses the sign convention the
 * identity guard itself uses (`futures - (cash - basis) * 100`), and rounds
 * nothing. So the floor-cent signature this file's canola comment describes as
 * {0, -0.25, -0.5, -0.75} now prints as {0, +0.25, +0.5, +0.75} — the same
 * boards, the same rule, stated the way the guard states it.
 *
 * THE `ceil` COUNT IS GONE and that is a fix, not a loss. `roundingRule()`
 * throws Refused on any cashRounding it does not know and there is no
 * ceil-cent, so "ceil-cent explains ALL 13" was this probe offering a verdict
 * that would refuse at the first poll of the manifest somebody wrote from it.
 * A ceiling board still shows plainly in the residuals, which are printed. */
export { roundingEvidence } from "../lib/rounding.mjs";
import { roundingEvidence, describeEvidence } from "../lib/rounding.mjs";

/* SAY BOTH AND LET A PERSON LOOK. A probe that picked the winning rule itself
   would be the same guess, made somewhere harder to see. `describeEvidence`
   names the narrowest mode that explains every row and says so when two modes
   neither of which contains the other both do. */
const verdict = describeEvidence;

/* RETURNS { body, from } ON EVERY PATH. A fixture has no address to report,
   and returning a bare string from this one branch is what broke the first
   version of this change: probeOne destructures the result, and destructuring
   a string yields undefined for both halves and refuses with "Body was 0
   character(s)". The fixture run is the cheapest check in the file and it is
   what said so. */
async function bodyFor({ page, fixture }) {
  if (fixture) return { body: readFileSync(fixture, "utf8"), from: null };
  const problems = [];
  for (const target of TARGETS) {
    try {
      const got = await capture({
        pageUrl: page, target,
        browser: process.env.CHROME || undefined,
        timeoutMs: Number(process.env.PROBE_MS || 60000),
      });
      /* WHICH ADDRESS ANSWERED IS THE FINDING, not a detail. It is how the
         second generation's real origin gets measured instead of assumed.
         IT IS RETURNED, NOT PRINTED — 2026-08-29 evening. Printing it here put
         the line ABOVE the `── page` header its caller had not written yet, so
         in run 90064858519 Meyer Brothers' address appeared under Luckey
         Farmers and Riceland's under Meyer Brothers. A reader copying that log
         would have attributed both to the wrong operator. */
      return { body: got?.body ?? got, from: got?.url ?? null };
    } catch (e) {
      problems.push(`${target}: ${e.message}`);
    }
  }
  /* BOTH ADDRESSES, NAMED. "no readable response" against one target sent
     somebody looking at the elevator's website; against both it says the page
     is not either generation we know. */
  throw new Error(`no bushel board on this page. Tried ${TARGETS.length} known ` +
                  `endpoint(s):\n     ${problems.join("\n     ")}`);
}

/* A SEPARATOR THAT CANNOT OCCUR IN EITHER HALF. Added 2026-08-29 evening.
   The key was built as `${r.locationId}${r.location}` with NOTHING between the
   two halves, and was then taken apart with `k.split("")` — which does not
   split on a separator, it splits a string INTO ITS CHARACTERS. So `id` was
   the first character of the key and `name` the second. Meyer Brothers printed

       5
          locationId  0

   against a live source file whose locationId is
   055d5343-343c-4cb3-b3d2-83b870a4c399 at Elk Mound: "0" and "5" are that
   string's first two characters. EVERY IDENTITY THIS PROBE HAS EVER PRINTED
   WAS ONE CHARACTER WIDE — and the identity is the one value a person is meant
   to copy out of this log into a manifest. The rows, the rounding and the
   residuals were never affected; the key still grouped correctly, it was only
   unreadable. Rule 20: a wrong answer printed confidently is worse than none. */
const SEP = "\u001f";

export async function probeOne(where, opts = {}) {
  /* THE HEADER GOES FIRST so that everything printed afterwards — the address
     that answered, the locations, or a refusal from main's catch — belongs to
     the page named on it and to no other. */
  console.log(`\n── ${where}`);
  const { body, from } = await bodyFor(opts);
  if (from) console.log(`   read from ${from}`);
  if (from) console.log(`   shape     ${shapeOf(body)}`);
  const shared = opts.fixture ? (opts.shared ?? null) : await quotes();
  const rows = extract(body, opts.page || opts.fixture || where, shared);
  const named = rows.filter((r) => r.verifiedBy === VERIFIED_NAMED).length;
  if (named || rows.unreconciled?.length) {
    console.log(`   named     ${named} row(s) checked against the quotes and kept; `
      + `${rows.unreconciled?.length ?? 0} refused`);
    const why = new Map();
    for (const u of rows.unreconciled ?? []) why.set(u.why, (why.get(u.why) ?? 0) + 1);
    for (const [w, n] of why) console.log(`      ${n} x ${w}`);
  }
  const byLoc = new Map();
  for (const r of rows) {
    const k = `${r.locationId}${SEP}${r.location}`;
    if (!byLoc.has(k)) byLoc.set(k, { id: r.locationId, name: r.location, rows: [] });
    byLoc.get(k).rows.push(r);
  }
  console.log(`   ${rows.length} row(s) across ${byLoc.size} location(s)`);
  for (const { id, name, rows: rs } of byLoc.values()) {
    const e = roundingEvidence(rs);
    const commodities = [...new Set(rs.map((r) => r.commodity))].join(", ");
    console.log(`\n   ${name}`);
    console.log(`      locationId  ${id}`);
    console.log(`      rows        ${rs.length}   ${commodities}`);
    console.log(`      rounding    ${verdict(e)}`);
    /* THE STATE IS NOT IN THIS PAYLOAD and must not be invented. Bushel's
       location object is {id, name, groups} -- the same shortcoming DTN's has.
       Read it off the operator's own locations page. Country Partners has a
       CEDAR RAPIDS and it is in NEBRASKA. */
    console.log(`      state       NOT IN THE PAYLOAD — read it off the operator's own locations page`);
  }
  return { where, locations: byLoc.size, rows: rows.length };
}

export async function main() {
  const list = arg("--list");
  const pages = list
    ? readFileSync(list, "utf8").split("\n")
        .map((l) => l.trim()).filter((l) => l && !l.startsWith("#"))
        .map((l) => l.split(/\s+/)[0])
    : [arg("--page")].filter(Boolean);

  if (arg("--fixture")) {
    await probeOne(arg("--fixture"), { fixture: arg("--fixture") });
    return;
  }
  if (!pages.length) {
    console.error("give me --page <url>, --list <file> or --fixture <file>");
    process.exit(2);
  }
  const done = [];
  for (const p of pages) {
    try { done.push(await probeOne(p, { page: p })); }
    catch (e) {
      /* ONE PAGE FAILING IS NOT THE RUN FAILING. Ten candidates and one
         certificate problem should still leave nine answers on the screen.
         probeOne has already printed the `── page` header, so this adds the
         reason under it rather than opening a second header for the same page. */
      console.log(`   COULD NOT READ: ${e.message}`);
      done.push({ where: p, locations: 0, rows: 0, error: e.message });
    }
  }
  const ok = done.filter((d) => d.locations > 0);
  console.log(`\n── tally`);
  console.log(`pages asked: ${done.length}; answered: ${ok.length}; ` +
              `locations found: ${ok.reduce((n, d) => n + d.locations, 0)}`);
  for (const d of done.filter((x) => x.error)) console.log(`   unread: ${d.where}`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => { console.error(e); process.exit(1); });
}

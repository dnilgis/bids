#!/usr/bin/env node
/**
 * THE MULTI-SOURCE READER.
 *
 * Supersedes scripts/fetch.mjs, which reads Boyceville and only Boyceville.
 * BOTH WRITE data/boyceville.json, so only ONE of them may ever be scheduled.
 * Switch the workflow to this and delete the other; do not run both.
 *
 * WHAT THIS ADDS OVER fetch.mjs, AND WHY EACH ONE MATTERS AT SCALE
 *
 * 1. SOURCES ARE DATA. sources/*.json, one row per location. Adding an
 *    elevator is a JSON file. Adding a PLATFORM is an adapter. Neither is a
 *    change to the guards, which is what keeps three hundred sources honest.
 *
 * 2. FAILURE IS ISOLATED. fetch.mjs dies on the first refusal. That was
 *    correct with one source and is catastrophic with two: on 2026-08-19 a
 *    parser bug on Boyceville would have taken every other elevator down with
 *    it. Each source gets its own try/catch and its own verdict. The run fails
 *    only if EVERY source refused -- which means the problem is ours, not
 *    theirs.
 *
 * 3. ONE FETCH PER PAGE. Flash Grain's Thorp and Granton are two sources on
 *    one page, and Big River publishes seven locations on one template. Reads
 *    are deduped by URL so a page is fetched once however many sources sit on
 *    it.
 *
 * 4. ONE COMMIT PER CYCLE. Three hundred sources committed individually is
 *    three hundred commits a cycle and a history that cannot be read as a
 *    price record.
 *
 * 5. data/index.json. Every source with its state and both clocks, so the
 *    Emmert Worker and the AGSIST merge can discover what exists instead of
 *    hardcoding a list.
 *
 * Usage:
 *   node scripts/poll.mjs                     read every enabled source
 *   node scripts/poll.mjs --only <id>         one source
 *   node scripts/poll.mjs --fixture <id>=<f>  read a source from a file
 *   node scripts/poll.mjs --dry-run           write nothing
 */
import { readFileSync, writeFileSync, readdirSync, existsSync, mkdirSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { buildFile, Refused, serialise, isRefusal } from "../lib/board.mjs";
import { decide, movedSources } from "../lib/decide.mjs";
import { publicBoardFile, scrubDeep, scrubText } from "../lib/ds45.mjs";
import { rowsFromCapture, residualCents } from "../lib/rounding.mjs";
import { pasteOf, stoppedOf } from "../lib/sources.mjs";
import { dueNow, isScheduled, nextSlot } from "../lib/schedule.mjs";
import { slotsBefore } from "../lib/schedule.mjs";
import { loadSources, toConfig, urlsFor, wireOf, transportOf, captureOf, targetsOf, methodOf, paceOf, pacedIn, acceptOf,
         localPathOf, awaitingFirstFile, keepOf } from "../lib/sources.mjs";
import { fetchWithin, deadlineFrom, attemptMark, SOURCE_FETCH_MS_DEFAULT,
         BROWSER_FLOOR_MS, FETCH_FLOOR_MS } from "../lib/deadline.mjs";
import { capture, captureRendered, captureFetched } from "../lib/cdp.mjs";
import { Breaker, Backoff, Skipped, isSkip, nextStreak, carriesStreak, botCheckMarks,
         botCheckWaiting as waitingOutBotCheck, refusalHolds, refusalWaiting as waitingOutRefusal,
         holdUntilFor, HostHold, isRefusalStatus, nextRefusedRuns, offNoteFor, turnedOff,
         REFUSALS_TO_STOP, offCleared, hostHolds } from "../lib/breaker.mjs";
import { adapterFor, optionsFor, withPageContext, SHARED_PAGES } from "../lib/adapters/index.mjs";
import { readShared, describeQuotes, sharedWarnings } from "../lib/quotes.mjs";
import { quoteCutForTime } from "../lib/quotes.mjs";
import { WITHDRAW_H, withdrawHFor } from "../lib/freshness.mjs";
import { planLanes, drain } from "../lib/lanes.mjs";
import { HostGate, gateKey } from "../lib/hostgate.mjs";
import { loadPhoneContext, phoneRecordOf } from "../lib/phone-record.mjs";
import { hostOf, countedByHost, servedNoBoard, HostTally, nextHostRecord, applyHostOff, pruneHosts, hostBlocks }
  from "../lib/host-off.mjs";

/* THE RUN LOG IS PUBLIC TOO. This repository's Actions logs can be read by
   anyone, so a refusal, an unreconciled row or a quote disagreement printed
   here goes out without its futures figures, like the same sentence in
   data/index.json (CME DS-45, lib/ds45.mjs). Only a line about futures with a
   figure in it changes. */
for (const k of ["log", "error", "warn"]) {
  const raw = console[k].bind(console);
  console[k] = (...a) => raw(...a.map((x) => (typeof x === "string" ? scrubText(x) : x)));
}

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DATA = join(ROOT, "data");
const MSG = join(ROOT, ".commit-message");
import { UA } from "../lib/ua.mjs";   /* AGSIST/1.0, one label for every reader (B16) */

const args = process.argv.slice(2);
const flag = (n) => { const i = args.indexOf(n); return i === -1 ? null : args[i + 1] ?? null; };
const only = flag("--only");
/* A FIXTURE CAN NEVER WRITE.
   fetch.mjs carried this guard with a comment on it and poll.mjs shipped
   without it. Running `poll.mjs --fixture <f>` wrote data/boyceville.json --
   the file both Emmert sites read -- from test prices. Test data must never be
   one forgotten flag away from the live file. */
let dryRun = args.includes("--dry-run");

const fixtures = new Map();
for (let i = 0; i < args.length; i++)
  if (args[i] === "--fixture") {
    const v = args[i + 1] ?? "";
    const eq = v.indexOf("=");
    if (eq < 1) { console.error("FAILED: --fixture wants <sourceId>=<path>"); process.exit(1); }
    fixtures.set(v.slice(0, eq), v.slice(eq + 1));
  }
if (fixtures.size) {
  dryRun = true;
  console.log(`reading ${fixtures.size} source(s) from fixtures -- writing nothing`);
}

/* ---------- manifest ---------- */
const rows = readdirSync(join(ROOT, "sources"))
  .filter((f) => f.endsWith(".json"))
  .map((f) => JSON.parse(readFileSync(join(ROOT, "sources", f), "utf8")));

const { sources: loaded, errors, warnings } = loadSources(rows);
/* A source whose first file has not been written yet (Bunge's email before the
   mailbox is set up) is not active: not read, not listed, nothing public. */
const enabled = loaded.filter((s) => !awaitingFirstFile(s, ROOT, existsSync));
/* A PHONE IS PUBLISHED ONLY WITH ITS CLEAN SOURCE RECORDED -- 2026-12-23 (lib/phone-record.mjs).
   A manifest phone with no record is held (null on every file this pass writes),
   and a recorded one carries its record onto the index row as phoneSource. */
{
  const phoneCtx = loadPhoneContext(ROOT);
  let held = 0;
  for (const s of loaded) {
    const rec = phoneRecordOf(s, phoneCtx);
    if (rec) s.phoneRecord = rec;
    else if (s.phone) { s.phone = null; held++; }
  }
  if (held) console.log(`  phones: ${held} manifest phone(s) held, no clean source recorded (lib/phone-record.mjs)`);
}
if (enabled.length < loaded.length)
  console.log(`  ${loaded.length - enabled.length} source(s) not active until their first file is written: `
    + loaded.filter((s) => !enabled.includes(s)).map((s) => s.id).join(", "));
for (const e of errors) console.error(`::error title=Bad source::${e}`);
/* Things worth saying that must not cost an elevator its reading -- a source
   with no coordinates is read and published and simply cannot be placed on the
   map. These used to be on the same list as the fatal ones, which meant a
   deliberate `lat: null` silently dropped the source at load. */
for (const w of warnings ?? []) console.error(`::warning title=Source note::${w}`);
/* A malformed source is dropped, not half-loaded -- but it must not pass
   quietly, or a typo silently removes an elevator from the site. */
if (errors.length && !enabled.length) { console.error("FAILED: no usable sources"); process.exit(1); }

/* WHICH SECRETS THIS RUN NEEDS, SAID ONCE AND UP FRONT.
 *
 * A source that needs a key and cannot find it refuses with a precise message,
 * which is right -- but thirteen sources on one site id produce thirteen copies
 * of it, and the first thing anybody does with thirteen identical refusals is
 * look at the elevator instead of at the repository settings. So the answer is
 * also given once, before any fetch, naming the variable and the remedy. */
const needed = [...new Set(enabled.map((s) => s.apiKeyEnv).filter(Boolean))];
for (const name of needed) {
  if (process.env[name]) continue;
  const who = enabled.filter((s) => s.apiKeyEnv === name).map((s) => s.id);
  console.error(`::error title=${name} is not set::${who.length} source(s) need it and will ` +
    `refuse: ${who.join(", ")}. Add ${name} as a repository secret AND pass it into the ` +
    `poll step's env: in .github/workflows/poll.yml. It must never be written into a ` +
    `manifest or a URL.`);
}

const todo = only ? enabled.filter((s) => s.id === only) : enabled;
if (!todo.length) { console.error(`FAILED: no enabled source matches ${only ?? "(any)"}`); process.exit(1); }

/* ══════════════════════════════════════════════════════════════════════════
 *  A DEAD PLATFORM MUST NOT EAT THE PASS, AND THE PASS MUST ALWAYS FINISH
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 2026-09-02, run 33580292481. Every Bushel-hosted page began returning
 * "The page did make 0 request(s)" — the site loads nothing at all, so each one
 * burns its full 45-second browser timeout. There are 150 Bushel sources behind
 * 25 distinct pages:
 *
 *     25 pages x 45s = 18.8 MINUTES, inside a pass budgeted at `timeout 8m`
 *
 * The pass could not finish. The log shows it exactly: pass one started
 * 01:40:20Z and the retry started 01:48:20Z — killed at the eight-minute mark
 * having reached nine Bushel pages out of twenty-five. Then it retried, and was
 * killed again. Every source alphabetically after "chsfarmersalliance" went
 * unread for hours, including every board that was working perfectly.
 *
 * ONE PLATFORM'S OUTAGE TOOK DOWN THE WHOLE READER. That is the fault to fix,
 * not Bushel — Bushel will come back on its own and something else will break
 * on another Tuesday.
 *
 * TWO GUARDS, AND THEY DO DIFFERENT JOBS.
 *
 * The BREAKER is about not repeating a known answer. After three consecutive
 * page loads on one platform come back empty, the rest of that platform is
 * skipped for this pass. Three, not one: a single failure is a bad minute, and
 * a platform that is genuinely up deserves better than being written off by one
 * flaky load.
 *
 * The BUDGET is the backstop underneath it, and it is what makes the promise.
 * Whatever fails and however it fails, reading STOPS with time left to write and
 * commit — because a pass that gets killed publishes nothing at all, and a pass
 * that reads two hundred sources and commits them is worth more than a pass that
 * reads three hundred and fifty and dies.
 *
 * NOTHING IS INVENTED FOR A SKIPPED SOURCE. It keeps its previous file, its
 * checkedAt stops advancing, and every consumer's age threshold withdraws it on
 * schedule — the same behaviour a refusal already has. The skip is loud here,
 * in the annotations, and in the index. */
const PASS_BUDGET_MS = Number(process.env.PASS_BUDGET_MS ?? 6 * 60 * 1000);
const BREAKER_STRIKES = Number(process.env.BREAKER_STRIKES ?? 3);

/* WHAT ONE SOURCE'S URL LIST MAY COST. The reasoning, the measurement and
   Node's own unbounded default are in lib/deadline.mjs; it lives there so it
   can be tested without running a pass, the same argument lib/breaker.mjs
   makes for itself. */
const SOURCE_FETCH_MS = Number(process.env.SOURCE_FETCH_MS ?? SOURCE_FETCH_MS_DEFAULT);
const passStarted = Date.now();
const breaker = new Breaker({ strikes: BREAKER_STRIKES });
/* Refusals (403/429) from this many different hosts in a row on one platform
   end that platform's plain-HTTP reads for the rest of the pass. See
   lib/breaker.mjs. */
const BACKOFF_STRIKES = Number(process.env.BACKOFF_STRIKES ?? 4);
const backoff = new Backoff({ strikes: BACKOFF_STRIKES });

/* READ ORDER IS A POLICY, AND IT IS THE ONLY THING THAT STOPS ONE OPERATOR
 * STARVING A PLATFORM.
 *
 * THE VERSION THIS REPLACES ASKED "DID IT READ CLEANLY LAST PASS", AND WAS
 * MEASURED INERT ON THE RUN IT WAS BUILT FOR. Run 91012844641: the breaker
 * tripped on CHS and `coopelev`, seven `michag` and eleven `riceland` sources
 * were skipped again, every one. The previous pass had been run by older code
 * that stamped a skipped source `broken`, so nothing was `live` and nothing
 * qualified -- and a skipped source is not `live` either, so nothing would ever
 * qualify again. The test poisoned its own input.
 *
 * The real reason one operator could starve a platform was never the reprieve.
 * It was that sources are read in id order, which is alphabetical, so `chs*`
 * spent the strikes and the trip fell on everything sorting after it. Fix the
 * order and the problem mostly stops existing.
 *
 * Three keys, in order:
 *
 *   1. the OPERATOR's failure streak, ascending
 *      Whoever has been failing longest is read LAST, where spending the budget
 *      on them costs nobody a read. An operator with nothing against it is read
 *      before the breaker can trip. Per operator and not per source, because a
 *      page is per operator: it is the operator that is up or down.
 *   2. how long since we last ATTEMPTED that operator, ascending
 *      So a tie is broken towards whoever has waited longest, and the pass
 *      rotates instead of favouring the same names.
 *   3. a hash of the id
 *      Not the id itself. Alphabetical order is exactly what correlates with
 *      the fault here -- seventeen of twenty-five Bushel operators are named
 *      `chs*` -- so an alphabetical tiebreak puts the outage at the front of
 *      every pass forever. A hash is stable, reproducible and uncorrelated.
 *
 * MEASURED against the real manifest and the real outage, at 45s per empty page
 * load and a 6-minute budget:
 *
 *      CHS down, five operators healthy   all eight healthy sources read by
 *                                         PASS 3, settling at 94s a pass
 *      the whole platform down            never recovers, correctly, and decays
 *                                         from 360s to ~90s a pass instead of
 *                                         throwing the budget at a dead host
 *      the platform healthy               25 loads, 50s, all 150 read -- no
 *                                         change from today
 *
 * Its own parse failure must not stop a pass: with no file every streak is zero
 * and the order is the hash, which is still uncorrelated with the fault. */
const prevFails = new Map(), prevSeen = new Map(), prevRow = new Map();
/* Each host's answers per read slot, and whether it is switched off (lib/host-off.mjs). */
let prevHosts = {};
try {
  const pi = JSON.parse(readFileSync(join(DATA, "index.json"), "utf8"));
  if (pi.hosts && typeof pi.hosts === "object" && !Array.isArray(pi.hosts)) prevHosts = pi.hosts;
  const urlNow = new Map(enabled.map((s) => [s.id, s.url]));
  for (const p of pi.sources ?? []) {
    /* Re-pointed source: the old address's streak and attempt stamp stay behind
       (lib/breaker.mjs carriesStreak). The row itself still carries forward. */
    const same = carriesStreak(p.url, urlNow.get(p.id));
    if (same && Number.isFinite(p.fails)) prevFails.set(p.id, p.fails);
    const t = Date.parse(p.attemptedAt ?? "");
    if (same && Number.isFinite(t)) prevSeen.set(p.id, t);
    /* THE WHOLE ROW, NOT JUST THE TWO COUNTERS. A source the pass runs out of
       time for used to vanish from the manifest, and merge_bids drops any board
       file with no manifest row. See the carry-forward at the index write. */
    if (p.id) prevRow.set(p.id, p);
  }
} catch { /* first run, or an unreadable index: every streak is zero */ }

/* A manifest's maxAgeH, as an index-row fragment: present only when it would
   actually shorten the line, so a row without one keeps its key set. */
const maxAgeOf = (s) => withdrawHFor(s) < WITHDRAW_H ? { maxAgeH: withdrawHFor(s) } : {};

/* ---------- TWO READS A TRADING DAY FOR EVERY BOARD ----------
 *
 * 2026-12-22 (lib/schedule.mjs; owner: "slow the reading down"). A source is
 * read only after one of its slots (09:00 and 13:45 Central, session days), once
 * per slot whatever the answer, inside the slot's window. A source the pass did
 * not reach (the host gate's ten seconds, the pass budget) is still due on the
 * next pass. On every other pass it is left out: not asked, not "skipped",
 * nothing known to be wrong. withCarried below keeps its last row exactly as it
 * was, and lib/freshness.mjs holds its price to the scheduled line. The partner
 * feeds and our own (UNSCHEDULED_PLATFORMS) keep every pass. A run for one
 * source (--only) or a fixture run reads what it is told; READ_ALL=1 does the
 * same for a person's manual run. */
const scheduleApplies = !only && !fixtures.size && process.env.READ_ALL !== "1";
const scheduleNowMs = Date.now();
const notDue = scheduleApplies
  ? new Set(todo.filter((s) => !dueNow(s.platform, prevSeen.get(s.id), scheduleNowMs)).map((s) => s.id))
  : new Set();
const toRead = todo.filter((s) => !notDue.has(s.id));
if (notDue.size) {
  const next = nextSlot(scheduleNowMs);
  console.log(`schedule: ${notDue.size} source(s) are not due this pass (two reads a trading day)`
    + (next ? ` (next slot ${new Date(next).toISOString().slice(0, 16)}Z)` : "")
    + `; ${todo.filter((s) => isScheduled(s.platform)).length - notDue.size} scheduled source(s) are read now`);
}

const operatorOf = (s) => s.operator || String(s.id).split("-")[0];

/* THE PENALTY IS PER PAGE, AND THE PAGE IS WHAT getPage() ALREADY CACHES ON.
 *
 * This was per OPERATOR and took the worst case, defended like this:
 *
 *     WORST CASE PER OPERATOR, not average: one source of theirs failing means
 *     their page is not answering, and every other source behind that page is
 *     about to cost 45 seconds proving it.
 *
 * Every word of that is about a PAGE. It was written when an operator was a
 * page, and on 2026-09-15 that stopped being true: 113 ADM sources came in as
 * one operator with 113 SEPARATE gradable market urls.
 *
 * MEASURED 2026-09-17 over all 1,094 enabled sources — 316 distinct page keys
 * across 185 operators:
 *
 *     Heartland 54 sources / 1 page      Riceland 11 / 1
 *     CoMark    48 / 1                   Central United 16 / 1
 *     ...every operator with 5+ sources has exactly ONE page, except
 *     ADM  113 sources / 113 pages       POET Grain  19 / 19
 *
 * So keying on the page changes NOTHING for the 183 operators the old comment
 * was protecting -- their page key and their operator are the same set -- and
 * fixes the two where one source's streak was condemning every sibling.
 *
 * WHAT IT COST, before this line: `adm-enolane` carried a streak of 37 and set
 * the penalty for all 87 ADM rows in the index, while 80 of those 87 had a
 * streak of ZERO. 172 of 185 operators sorted ahead. ADM was never attempted,
 * an unattempted source keeps its streak (lib/breaker.mjs), so it sorted last
 * forever: 87 of 88 carried, 62 aged past the 14-hour withdrawal at a median
 * of 31 hours, and merge dropped all 62 with "price is 30.6h old".
 *
 * Still the WORST CASE within a page, because that argument is untouched: the
 * sources behind one page stand or fall together. */
const pageKeyOf = (s) => `${s.browserPage ?? ""}|${s.url}`;
const opFails = new Map(), opSeen = new Map();
/* Real timestamps only. A page with no row has never been attempted, which is
   new, not starved -- and it already sorts near the front on key 3. */
const lastSeen = new Map();
for (const s of todo) {
  const k = pageKeyOf(s);
  opFails.set(k, Math.max(opFails.get(k) ?? 0, prevFails.get(s.id) ?? 0));
  opSeen.set(k, Math.max(opSeen.get(k) ?? 0, prevSeen.get(s.id) ?? 0));
  const t = prevSeen.get(s.id);
  if (t !== undefined) lastSeen.set(k, Math.max(lastSeen.get(k) ?? 0, t));
}

/* ---------- A BOT CHECK IS ASKED AGAIN EVERY FEW HOURS, NOT EVERY PASS ----------
 *
 * 2026-10-20. www.newcoop.com has answered our browser with a Cloudflare
 * challenge on almost every pass since 15:30 UTC Oct 19. Each of those passes
 * still loaded the page and waited out the browser clock, which is time taken
 * from every board after it in the browser lane. A site that put a bot check in
 * front of us has answered; asking again ten minutes later is not going to get
 * a different answer, and we will not try to get past it.
 *
 * So a page that showed a bot check (lib/cdp.mjs BotCheck) carries `botCheckAt`
 * on its index rows, and is not asked again until BOT_CHECK_BACKOFF_H have
 * passed. Then it is asked once; a second check starts the clock again, and a
 * board clears the mark. Its last good file is held and withdrawn on the usual
 * 14-hour rule either way, exactly as a skip always has been. */
const BOT_CHECK_BACKOFF_H = Number(process.env.BOT_CHECK_BACKOFF_H ?? 3);
const botCheckSeen = botCheckMarks(todo, prevRow, pageKeyOf);
const botCheckWaiting = (k, at = Date.now()) => waitingOutBotCheck(botCheckSeen, k, at, BOT_CHECK_BACKOFF_H);
/* A page that answered 403 or 429 on every address, and a host that answered
   429 this pass: see REFUSAL_HOLD_H in lib/breaker.mjs. */
const refusalHeld = refusalHolds(todo, prevRow, pageKeyOf);
const refusalWaiting = (k, at = Date.now()) => waitingOutRefusal(refusalHeld, k, at);
const hostHold = new HostHold();
/* A host that answered 429 holds every page on it until its Retry-After (hostHolds). */
const hostHeld = hostHolds([...prevRow.values()]);
/* One request at a time per host, ten seconds apart (lib/hostgate.mjs). */
const hostGate = new HostGate();

/* ---------- THE WAY BACK ----------
 *
 * THE THREE KEYS ABOVE HAVE NO EXIT. A page with ANY failure streak sorts
 * behind every clean page; the 360s wall arrives before it is reached; and an
 * unattempted source keeps its streak (lib/breaker.mjs). So it is never tried
 * again, and the streak that condemned it can never be cleared. One bad minute
 * is a life sentence.
 *
 * The page-key fix stopped one bad source condemning its SIBLINGS. It did not
 * give the condemned page itself a way back, and the comment above says so
 * without noticing: "an unattempted source keeps its streak, so it sorted last
 * forever".
 *
 * MEASURED on main, 2026-09-18, against data/index.json and the 1,094 enabled
 * sources:
 *
 *     143 sources had not been ATTEMPTED in ten hours
 *     of those, on a page with a streak of zero:  0
 *     on a page with a streak of one or two:     61   -- waiting 21 hours
 *     on a page with a streak of three or more:  82
 *
 * Not one starving source was on a clean page. This is not the budget being
 * short; it is the order having no way back. 107 enabled sources were past the
 * 14-hour withdrawal and publishing nothing, including three ADM boards whose
 * slug fix shipped the day before and has never been tried.
 *
 * So the longest-waiting pages are read FIRST, ahead of the streak, a few per
 * pass.
 *
 * TEN HOURS: the withdrawal is 14, and a page promoted at 10 has four hours of
 * passes to succeed in before its boards leave the feed. The poll commits
 * between two and seven times an hour, measured over the last three days, so
 * four hours is between eight and twenty-eight more chances.
 *
 * FOUR PAGES: a browser read is clamped at 45s, so four of them is 180s -- half
 * the budget, and the most the pass can spend on suspects without the healthy
 * majority losing more than half of its own time. The backlog at ten hours is
 * 50 pages (13 of them browser pages), so it drains in about thirteen passes.
 * In the ordinary case a recovered page answers in about 1.9s, the measured
 * serial browser read, and four of them cost eight seconds.
 *
 * SELF-CLEARING, and this is what makes it safe: a reprieved page is ATTEMPTED,
 * so its attemptedAt moves and it is no longer starving next pass -- whether it
 * succeeded or not. The reprieve cannot latch on to one dead host, because the
 * dead host stops being the longest-waiting as soon as it is tried. */
const STARVING_MS = 10 * 3600_000;
const REPRIEVE_PAGES = 4;
const reprieveAt = Date.now();
const reprieved = new Set(
  [...lastSeen.entries()]
    /* A page waiting out a bot check is not starving; it is not to be asked. */
    .filter(([k, t]) => reprieveAt - t > STARVING_MS && !botCheckWaiting(k, reprieveAt) && !refusalWaiting(k, reprieveAt))
    .sort((a, b) => a[1] - b[1])
    .slice(0, REPRIEVE_PAGES)
    .map(([k]) => k));
if (reprieved.size)
  console.log(`  reprieve: ${reprieved.size} page(s) unattempted for over ${STARVING_MS / 3600_000}h are read first this pass`);

const spread = (id) => parseInt(createHash("sha1").update(id).digest("hex").slice(0, 8), 16);
todo.sort((a, b) => {
  const ka = pageKeyOf(a), kb = pageKeyOf(b);
  return ((reprieved.has(kb) ? 1 : 0) - (reprieved.has(ka) ? 1 : 0))
      || (opFails.get(ka) - opFails.get(kb))
      || (opSeen.get(ka) - opSeen.get(kb))
      || (spread(a.id) - spread(b.id));
});

const budgetLeftMs = () => PASS_BUDGET_MS - (Date.now() - passStarted);

/** What one source's whole url list is allowed to cost, never past the wall. */
const fetchDeadline = () => deadlineFrom(Date.now(), budgetLeftMs(), SOURCE_FETCH_MS);

/* ---------- one fetch per page ---------- */
const pages = new Map();
async function getPage(s) {
  if (fixtures.has(s.id))
    return { html: readFileSync(fixtures.get(s.id), "utf8"), url: `file://${fixtures.get(s.id)}` };
  /* A BOARD THIS REPOSITORY WROTE (Bunge's morning email, data/email/), read
     from the checkout. No file yet means the mailbox job has not written one:
     not attempted, nothing about the source is wrong. See PLATFORM_LOCAL. */
  const local = localPathOf(s);
  if (local) {
    if (!existsSync(join(ROOT, local)))
      throw new Skipped(`not attempted: ${local} has not been written yet. scripts/email-bids.mjs writes it from `
        + `the mailbox once BIDS_IMAP_USER and BIDS_IMAP_PASSWORD are set (email bids: not set up yet).`);
    return { html: readFileSync(join(ROOT, local), "utf8"), url: s.url };
  }
  /* A PLATFORM THE OWNER STOPPED (lib/sources.mjs PLATFORM_STOPPED) is never
     asked. Its last good file is held on the usual rule, and a board pasted
     by hand (PLATFORM_PASTE) is still used. */
  const stopped = stoppedOf(s.platform);
  if (stopped)
    throw Object.assign(new Skipped(`not asked: ${stopped} Its last good file is untouched and still published while it is `
      + `inside the withdrawal window.`), { carry: "stopped" });
  /* A SOURCE THAT SAID NO THREE RUNS IN A ROW (lib/breaker.mjs REFUSALS_TO_STOP)
     is turned off and not asked again until a person clears it. */
  const off = turnedOff(prevRow.get(s.id), s);
  if (off)
    throw Object.assign(new Skipped(`not asked: ${off.why} Its last good file is untouched and still published `
      + `while it is inside the withdrawal window.`), { turnedOff: true, carry: "turned off" });
  /* A HOST THAT SAID NO TWO SLOTS IN A ROW, OR SERVED NO BOARD FOUR (lib/host-off.mjs), is
     switched off for every board on it, a board new since then included. */
  const hostOffNow = countedByHost(s) ? hostBlocks(prevHosts[hostOf(s, transportOf(s.platform))], s, prevRow.get(s.id)) : null;
  if (hostOffNow)
    throw Object.assign(new Skipped(`not asked: ${hostOffNow.why} Its last good file is untouched and still published `
      + `while it is inside the withdrawal window.`), { turnedOff: true, carry: "turned off" });
  const pace = paceOf(s.platform);
  if (pace && !PACED_IN.has(s.id))
    throw Object.assign(new Skipped(`not asked this pass: ${s.platform} is paced at ${pace.perPass} source(s) a pass, least `
      + `recently asked first (PLATFORM_PACE in lib/sources.mjs), and this one is waiting its turn. Its last `
      + `good file is untouched and still published while it is inside the withdrawal window. Nothing `
      + `about this source is known to be wrong.`), { carry: "paced" });
  /* Both urls in the key. Thirteen Ag Partners sources share one API url AND
     one page, so they share one browser load; a fourteenth on the same API url
     but a different page must not silently reuse it. */
  const key = pageKeyOf(s);   /* ONE definition, shared with the read order above */
  if (botCheckWaiting(key)) {
    const at = new Date(botCheckSeen.get(key));
    const next = new Date(at.getTime() + BOT_CHECK_BACKOFF_H * 3600_000);
    throw Object.assign(new Skipped(`not asked this pass: blocked by a bot check. ${new URL(s.browserPage ?? s.url).host} `
      + `answered our browser with a Cloudflare challenge page at ${at.toISOString().slice(0, 16)}Z, and a page that `
      + `does that is asked again once every ${BOT_CHECK_BACKOFF_H} hours (next after ${next.toISOString().slice(0, 16)}Z). `
      + `We do not try to get past a site's bot check. Its last good file is untouched and still published while `
      + `it is inside the withdrawal window.`), { botCheckHeld: true, carry: "held" });
  }
  /* The board's host and, for a browser read, its page's host. */
  for (const hk of [...new Set([s.url, s.browserPage].filter(Boolean).map(gateKey))]) {
    const heldUntil = hostHeld.get(hk);
    if (heldUntil && Date.now() < heldUntil)
      throw Object.assign(new Skipped(`not asked this pass: ${hk} answered 429 (too many requests), and every `
        + `board on that host waits until ${new Date(heldUntil).toISOString().slice(0, 16)}Z, as its Retry-After said `
        + `(lib/breaker.mjs hostHolds). Its last good file is untouched and still published while it is inside the `
        + `withdrawal window.`), { refusalHeld: true, carry: "held" });
  }
  if (refusalWaiting(key)) {
    const until = new Date(refusalHeld.get(key)).toISOString().slice(0, 16);
    throw Object.assign(new Skipped(`not asked this pass: ${new URL(s.url).host} answered 403 or 429 on every `
      + `address of this board, and a page that refuses us is asked again only after ${until}Z (REFUSAL_HOLD_H `
      + `in lib/breaker.mjs, or what its Retry-After said). We do not try to get past a block. Its last good `
      + `file is untouched and still published while it is inside the withdrawal window.`), { refusalHeld: true, carry: "held" });
  }
  if (pages.has(key)) return pages.get(key);
  const p = (async () => {
    const problems = [];
    const wire = wireOf(s.platform);

    /* A BROWSER SOURCE IS LOADED, NOT FETCHED. See lib/cdp.mjs for why. */
    if (transportOf(s.platform) === "browser") {
      if (!breaker.allows(s.platform, operatorOf(s), opFails.get(operatorOf(s)) ?? 0)) {
        const who = breaker.culprits(s.platform);
        throw new Skipped(`not attempted: ${BREAKER_STRIKES} page loads in a row returned nothing `
          + `on ${s.platform}${who.length ? ` (${who.join(", ")})` : ""}, so the rest of that `
          + `platform was left for the next pass. Its last good file is untouched and still `
          + `published while it is inside the withdrawal window. Nothing about this source is `
          + `known to be wrong.`);
      }
      /* THE BROWSER BRANCH HAD NO BUDGET CLAMP AT ALL, AND IT IS THE BRANCH
         THAT CAN SPEND 45 SECONDS.
         *
         * capture() has taken a `timeoutMs` since it was written and this
         * call has never passed one, so every browser read got the full 45s
         * default however little of the pass was left. The fetch branch above
         * was fixed on 2026-09-16 and this one was not, which is the same
         * fault in the other half of the same function.
         *
         * MEASURED, run 2026-09-16T12:57:51Z. The 360s wall fell at
         * 13:03:51.665. `adm-enolane` was started at 13:03:24.47 with 27.2
         * seconds left and ran 45.4, and the budget error printed at
         * 13:04:09.848 -- 18.2 SECONDS PAST THE WALL, on one source, after
         * the reader had already decided to stop.
         *
         * AND A CLAMP ALONE WOULD LIE. A browser load handed three seconds
         * fails, and a failure is recorded `broken` and counted against the
         * operator's streak -- so clamping without a floor would invent
         * evidence against sources nobody actually tested. Below the floor
         * this SKIPS, which lib/breaker.mjs already defines as "we did not
         * try, so we learned nothing" and which leaves the streak alone. */
      const browserMs = Math.min(45_000, Math.max(0, budgetLeftMs()));
      if (browserMs < BROWSER_FLOOR_MS)
        throw Object.assign(new Skipped(`not attempted: ${Math.round(browserMs)}ms of the pass budget were `
          + `left, under the ${BROWSER_FLOOR_MS}ms floor a browser read is given — the `
          + `slowest successful one measured is 2.75s. Asking would have failed on the `
          + `clock rather than on the board, and been recorded against them. Its last `
          + `good file is untouched and still published while it is inside the withdrawal `
          + `window. Nothing about this source is known to be wrong.`), { carry: "not reached" });
      /* A HOST THAT SAID 429 EARLIER THIS PASS is not asked again this pass;
         this board was not asked, so it is a skip, not a refusal. */
      const browserHosts = [s.browserPage, s.url].map((u) => { try { return new URL(u).host; } catch { return null; } }).filter(Boolean);
      const heldNow = browserHosts.find((h) => hostHold.held(h));
      if (heldNow)
        throw Object.assign(new Skipped(`not asked this pass: ${heldNow} answered 429 earlier this pass, so the rest `
          + `of that host waits for the next pass. Nothing about this source is known to be wrong.`), { carry: "held" });
      let got;
      try {
        /* A platform whose board is the DOM the page drew (StoneHedge) is read
           by loading the customer's page, finding the widget address it embeds
           and returning the rendered document; every other browser platform
           returns the body of one response. See PLATFORM_CAPTURE. */
        const how = captureOf(s.platform);
        /* One page load at a time per host, ten seconds apart: the page's host
           and the host its board comes from (lib/hostgate.mjs). The clock is
           taken after the gate's wait. */
        got = await hostGate.run([s.browserPage, s.url], () => {
          const waited = Math.min(browserMs, Math.max(0, budgetLeftMs()));
          return how === "rendered"
            ? captureRendered({ pageUrl: s.browserPage, target: s.url, timeoutMs: waited, keep: keepOf(s.platform) })
            : how === "fetched"
              ? captureFetched({ pageUrl: s.browserPage, target: s.url, timeoutMs: waited })
              : capture({ pageUrl: s.browserPage, target: targetsOf(s), timeoutMs: waited, accept: acceptOf(s.platform) });
        }, { budgetLeftMs, floorMs: BROWSER_FLOOR_MS });
      } catch (e) {
        if (isSkip(e)) throw e;   /* the host gate had no time left: not asked */
        /* A 401, 403 OR 429 ON THE PAGE OR THE BOARD IS A NO (lib/cdp.mjs
           HttpRefusal): held like a fetch refusal, and a 429 holds the host,
           for as long as that answer's Retry-After said. */
        if (e?.httpRefusal === true) {
          e.refusalHold = holdUntilFor(e.status, e.retryAfter);
          if (e.status === 429) { hostHold.hold(e.host, 429); e.holdHost = gateKey(`https://${e.host}/`); }
          throw e;
        }
        /* A BOT CHECK IS THE SITE SAYING NO -- 2026-10-02. newcoop.com started
           answering our browser with a Cloudflare challenge page every time.
           We do not try to get past a site's bot check. The pass is recorded as
           not attempted: last price, streak and timestamps carry, and the
           14-hour withdrawal still applies if it never lets us back in. */
        /* lib/cdp.mjs says so itself now (BotCheck, from Cloudflare's own
           cf-mitigated header or the challenge page's markers, within a few
           seconds instead of the whole clock). The host test stays for the
           interactive check, which loads from challenges.cloudflare.com --
           and NOT "challenge-platform" on its own: Cloudflare injects
           /cdn-cgi/challenge-platform/scripts/jsd/ into ordinary pages,
           NEW Cooperative's real board among them. */
        if (e?.botCheck === true || /challenges\.cloudflare\.com|challenge-platform\/h\//.test(e.message))
          throw Object.assign(new Skipped(`blocked by a bot check: ${new URL(s.browserPage).host} answered our `
            + `browser with a Cloudflare challenge page instead of its board. We do not try to get past a `
            + `site's bot check, so this pass is not attempted, and the page is asked again in `
            + `${BOT_CHECK_BACKOFF_H} hours, not every pass. Its last good file is untouched and still `
            + `published while it is inside the withdrawal window.`), { botCheck: true });
        if (breaker.fail(s.platform, e.message, operatorOf(s))) {
          /* NAME WHO FAILED, NOT WHERE THEY ARE HOSTED. The first version of
             this said "bushel is not answering" in a pass where 193 Bushel
             sources had just been read successfully and all 23 failures were
             CHS. Anyone acting on that message goes and looks at Bushel. */
          const who = breaker.culprits(s.platform);
          console.error(`::error title=${who.join(", ") || s.platform} is not answering`
            + `::${BREAKER_STRIKES} page loads in a row returned nothing, all of them `
            + `${who.join(", ")} on ${s.platform}. The rest of ${s.platform} is left for the next `
            + `pass, except sources that read cleanly last time — those are still attempted, so a `
            + `single operator's outage cannot starve the platform. Each empty load costs 45 `
            + `seconds and the pass has ${Math.round(budgetLeftMs() / 1000)}s left.`);
        }
        throw e;
      }
      breaker.ok(s.platform);   // a page that loaded resets the count
      if (!got.body.length) throw new Error(`${got.url} answered ${got.status} with an empty body`);
      /* got.url has already had any key in it redacted, which matters: it is
         what gets stamped into the committed file and printed on failure. */
      return { html: got.body, url: got.url, ...(got.kept ? { kept: got.kept } : {}) };
    }
    const headers = {
      "User-Agent": UA,
      Accept: wire === "json" ? "application/json" : "text/html",
    };

    /* A KEY IS A HEADER, NEVER A QUERY PARAMETER, AND NEVER A FILE.
     *
     * DTN Content Services accepts `apikey` either way. A header is the one to
     * use: a query parameter ends up in the log line, in the error message
     * poll.mjs prints when a fetch fails, in any redirect, and in
     * `problems.join()` below -- and this is a public repository whose Actions
     * logs anybody can read.
     *
     * A missing secret REFUSES rather than fetching without it. Fetching
     * without it would come back 401, be reported as "their page is down", and
     * send somebody looking at the elevator's website instead of at the repo
     * settings. Saying which variable is unset ends that in one line. */
    if (s.apiKeyEnv) {
      const key = process.env[s.apiKeyEnv];
      if (!key)
        throw new Error(`needs ${s.apiKeyEnv} and it is not set. Add it as a repository ` +
                        `secret and pass it into this step's env. It must never be written ` +
                        `into a manifest or a URL.`);
      headers.apikey = key;
    }

    /* ONE DEADLINE FOR THE WHOLE LIST, SHARED EVENLY. See SOURCE_FETCH_MS
       above: the entries are the same site under two hostnames, so charging
       each a full timeout bills one dead site twice. But handing them one
       mark and letting the first take what it likes is not a bound either --
       measured 2026-09-16, Node's own connect timeout spent 10,487 of 12,000ms
       on the bare hostname and left the www twin 1,513. shareOf() divides what
       is left by the attempts still to make. */
    if (backoff.blocked(s.platform))
      throw new Skipped(`not attempted: ${BACKOFF_STRIKES} different hosts in a row refused us `
        + `(403 or 429) on ${s.platform} (${backoff.culprits(s.platform).join(", ")}), so the rest of `
        + `that platform is left for the next pass. Its last good file is untouched and still `
        + `published while it is inside the withdrawal window. Nothing about this source is `
        + `known to be wrong.`);
    /* The deadline starts when the first request is made, not before the host
       gate's wait (lib/hostgate.mjs). */
    let deadline = null;
    const urls = urlsFor(s);
    let refusals = 0, refusal = null, answeredOther = false, notAsked = 0, notAskedWhy = null;
    /* A REFUSAL IS THE HOST'S, AND www.X IS X -- 2026-12-23. Landus answered 429 on
       www.landus.ag and was then asked again on landus.ag in the same breath. A host
       that refused (401, 403 or 429) on one address of this list is not asked on its
       twin, or on any other address of the list on the same host. */
    const refusedHere = new Set();
    for (const [i, url] of urls.entries()) {
      let urlHost = url; try { urlHost = new URL(url).host; } catch {}
      if (refusedHere.has(gateKey(url))) {
        problems.push(`${url} -> not asked: ${gateKey(url)} refused us on this board's other address (a refusal is a no, `
          + `and www.${gateKey(url)} is the same host)`);
        continue;
      }
      /* NOT ASKED IS NOT A NO -- 2026-12-22. A host that said 429 earlier this
         pass is not asked again; an address skipped for it says nothing about
         this board, so it is neither a refusal nor a hold of its own. */
      if (hostHold.held(urlHost)) {
        problems.push(`${url} -> not asked: ${urlHost} answered 429 earlier this pass`);
        notAsked++; notAskedWhy ??= "held";
        continue;
      }
      try {
        /* NOT ASKED WITH NO TIME TO ANSWER -- 2026-12-28. Under FETCH_FLOOR_MS
           (lib/deadline.mjs) a fetch fails on the clock, not on the board, and
           a failure is recorded broken against the operator. 127 boards were,
           at 1 to 188ms, on the pass stamped 2026-12-28T19:50:39Z. Below the
           floor the address is skipped, as a browser read is: checked before the
           host gate, so the gate does not count a request that was never made,
           and again inside it against the board's own deadline. */
        const tooLate = (ms, of) => Object.assign(new Skipped(`not asked this pass: ${Math.round(Math.max(0, ms))}ms `
          + `${of} were left, under the ${FETCH_FLOOR_MS}ms floor a fetch is given. Asking would have failed on the clock `
          + `rather than on the board, and been recorded against them`), { carry: "not reached" });
        if (budgetLeftMs() < FETCH_FLOOR_MS) throw tooLate(budgetLeftMs(), "of the pass budget");
        const res = await hostGate.run([url], () => {
          deadline ??= fetchDeadline();
          const mark = attemptMark(deadline, urls.length - i);
          if (mark === null) throw tooLate(deadline - Date.now(), "of this board's deadline");
          return fetchWithin(url, { method: methodOf(s.platform), headers, redirect: "follow" }, mark);
        }, { budgetLeftMs });
        if (!res.ok) {
          /* THE HOST THAT SAID IT is where the redirects ended (bare to www, or
             another host): that answer is held, and the address we asked too. */
          const finalUrl = res.url && res.url !== url ? res.url : url;
          problems.push(`${url}${finalUrl !== url ? ` (redirected to ${finalUrl})` : ""} -> HTTP ${res.status}`);
          let host = url; try { host = new URL(finalUrl).host; } catch {}
          if (isRefusalStatus(res.status)) {
            refusals++;
            refusedHere.add(gateKey(url)); refusedHere.add(gateKey(finalUrl));
            hostHold.hold(host, res.status);
            hostHold.hold(urlHost, res.status);
            const ra = res.headers?.get?.("retry-after") ?? null;
            if (!refusal || res.status === 429) refusal = { status: res.status, retryAfter: ra, host };
          } else answeredOther = true;
          if (backoff.note(s.platform, res.status, host))
            console.error(`::error title=${s.platform} is refusing us::${BACKOFF_STRIKES} different `
              + `hosts answered 403 or 429 in a row (${backoff.culprits(s.platform).join(", ")}). `
              + `The rest of ${s.platform} is left for the next pass.`);
          continue;
        }
        backoff.ok(s.platform);
        answeredOther = true;
        const html = await res.text();
        /* THE 500-BYTE FLOOR IS AN HTML ASSUMPTION. It exists to catch a shell
           page served in place of a board. A JSON feed for a one-location
           elevator can legitimately be three hundred bytes, and it would have
           been thrown away with a message about their page having changed. The
           JSON adapters each say something precise about an empty or malformed
           body, so on those the body goes straight to them. */
        if (wire !== "json" && html.length < 500) {
          problems.push(`${url} -> ${html.length} bytes, too short`); continue;
        }
        if (!html.length) { problems.push(`${url} -> empty response`); continue; }
        return { html, url };
      } catch (e) {
        /* The host gate had no time left for its wait: that address was not asked. */
        if (isSkip(e)) { notAsked++; notAskedWhy ??= e.carry ?? "not reached"; problems.push(`${url} -> ${e.message}`); continue; }
        problems.push(`${url} -> ${e.message}`);
      }
    }
    /* Every address skipped for a host that said 429 earlier this pass: this
       board was not asked at all. */
    if (notAsked === urls.length)
      throw Object.assign(new Skipped(`not asked this pass: ${problems.join("; ")}. Nothing about this source is `
        + `known to be wrong.`), { carry: notAskedWhy ?? "held" });
    const err = new Error(`could not read their page. ${problems.join("; ")}`);
    /* EVERY ADDRESS THAT ANSWERED SAID NO: hold the page (lib/breaker.mjs
       REFUSAL_HOLD_H). A twin that does not resolve said nothing either way;
       one that answered anything but 403 or 429 means this is not a block. */
    if (refusals > 0 && !answeredOther)
      err.refusalHold = holdUntilFor(refusal.status, refusal.retryAfter);
    /* A 429 holds the whole host on later passes too (hostHolds). */
    if (refusals > 0 && !answeredOther && refusal.status === 429) err.holdHost = gateKey(`https://${refusal.host}/`);
    throw err;
  })();
  pages.set(key, p);
  return p;
}

/* ---------- a page that is the same for every source on a platform ----------
 *
 * AgriCharts' cash board carries no futures price; the quote is on a sibling
 * page, and it is CBOT's number rather than any one co-op's, so seven pages
 * answer for all 211 sites. Per source that would be 1,477 requests a pass to
 * say the same thing. Once per platform per pass it is seven.
 *
 * FETCHED LAZILY, so a pass that never reaches an AgriCharts source never asks
 * for them, and FETCHED ONCE even if it reaches two hundred.
 *
 * NOTHING IS DEFAULTED WHEN IT FAILS. Whatever came back is handed over as it
 * is; an adapter that needs a page it did not receive refuses that source, and
 * a withheld price is the right outcome of a failed fetch. The alternative --
 * publishing rows nothing checked -- is the one this whole file exists to
 * avoid. */
const sharedCtx = new Map();
/* Page list -> true when a page the boards rely on was not asked for want of
   time this pass (lib/quotes.mjs quoteCutForTime). */
const sharedCut = new Map();
const QUOTE_NOT_ASKED = "not asked this pass";
const notAskedForTime = (ms, of) => `${QUOTE_NOT_ASKED}: ${Math.round(Math.max(0, ms))}ms ${of} were left, under the `
  + `${FETCH_FLOOR_MS}ms floor a fetch is given`;
/** Whether this platform's shared quote pages were cut short by the clock this pass. */
const sharedWasCut = (platform) => {
  const spec = SHARED_PAGES[platform];
  return Boolean(spec) && sharedCut.get(spec.urls.join("|")) === true;
};
/* THE PROMISE, NOT THE VALUE — and this is what the concurrency below forced.
 *
 * This cached `ctx` only after the seven quote pages had been fetched and
 * parsed. Read one source at a time that is the same thing. Read three at a
 * time and all three miss a cache that is not filled yet, so the pass asks
 * legacyfarmers.mobile.agricharts.com for twenty-one pages instead of seven,
 * every pass, forever. getPage() has cached the promise since it was written
 * for exactly this reason; this one did not, because nothing had ever called
 * it twice at once. */
function sharedFor(platform) {
  const spec = SHARED_PAGES[platform];
  if (!spec) return undefined;
  /* KEYED BY THE PAGES, NOT BY THE PLATFORM.
     lib/adapters/index.mjs says of the cashgrid entry "the same seven pages,
     and they are fetched once for both". They were not: this cache was keyed
     by platform name, so agricharts and agricharts-cashgrid each fetched the
     same seven quote pages and the pass asked legacyfarmers.mobile.agricharts
     .com for fourteen. The comment was written the day the second platform was
     added and was never true. Two platforms naming the same URL list now share
     one fetch and one parse. */
  const key = spec.urls.join("|");
  if (sharedCtx.has(key)) return sharedCtx.get(key);
  const p = (async () => {
  /* A DEADLINE EACH, NOT ONE BETWEEN THEM. These are DIFFERENT pages and
     every one that answers is wanted -- unlike a source's url list, where
     the entries are one site written two ways and the first good answer ends
     it. Still clamped to the budget, so hung quote pages cannot spend more of
     the pass than there was left. */
  /* AND THE SAME FLOOR AS A BOARD'S OWN FETCH -- 2026-12-29. A quote page
     asked with 23ms left fails on the clock, and every board that needs it then
     refuses for a quote nobody had time to read, its streak moved for it. Under
     FETCH_FLOOR_MS (lib/deadline.mjs) the page is not asked; the boards that
     needed it are carried as not reached (quoteCutForTime below), never
     published unchecked. */
  /* The mark, taken inside the gate after its wait; under the floor the page is not asked. */
  const quoteMark = () => {
    const mark = attemptMark(fetchDeadline(), 1);
    if (mark === null) throw Object.assign(new Skipped(notAskedForTime(budgetLeftMs(), "of the pass budget")), { carry: "not reached" });
    return mark;
  };
  const get = async (u) => {
    if (budgetLeftMs() < FETCH_FLOOR_MS) return { ok: false, error: notAskedForTime(budgetLeftMs(), "of the pass budget") };
    try {
      const res = await hostGate.run([u], () => fetchWithin(u, { headers: { "User-Agent": UA, Accept: "text/html" },
                                       redirect: "follow" }, quoteMark()), { budgetLeftMs });
      if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
      return { ok: true, body: await res.text() };
    } catch (e) {
      /* The host gate had no time left for its wait, or the mark was under the floor: not asked. */
      if (isSkip(e)) return { ok: false, error: /^not asked this pass/.test(e.message) ? e.message
        : `${QUOTE_NOT_ASKED}: ${e.message}` };
      return { ok: false, error: e.message };
    }
  };
  /* THE NEXT SET ONLY WHEN THIS ONE GAVE NOTHING, and for the CBOT quote
     every provider on its own, combined per contract: lib/quotes.mjs
     readShared, the one function the poller and both sweeps run. */
  const { ctx, problems } = await readShared(spec, get, {
    now: new Date(now), log: (line) => console.log(`   ${platform}: ${line}`) });
  sharedCut.set(key, quoteCutForTime(spec, problems, QUOTE_NOT_ASKED));
  if (sharedCut.get(key))
    console.error(`::warning title=${platform} quote pages not asked::the pass had under ${FETCH_FLOOR_MS}ms left, `
      + `so a quote page was not asked. Boards on ${platform} that could not be checked without it are carried as not `
      + `reached, nothing published unchecked and nothing counted against them.`);
  const said = describeQuotes(ctx?.contracts);
  if (said) console.log(`   ${platform}: ${said}`);
  if (problems.length)
    for (const line of sharedWarnings(platform, spec, problems, ctx)) console.error(line);
  else
    console.log(`   ${platform}: read ${spec.urls.length} shared page(s) once for the whole pass `
      + `(${spec.why})`);
  return ctx;
  })();
  sharedCtx.set(key, p);
  return p;
}

/* ---------- a board Sig pasted by hand ----------
 *
 * lib/sources.mjs PLATFORM_PASTE. Fetched once per platform per pass, only when
 * a live read on that platform failed, with the same clamp as every fetch. A
 * paste that is missing, unreadable or carries no paste time is null, and the
 * live read's own failure stands. */
const pasteCache = new Map();
function getPaste(platform) {
  const url = pasteOf(platform);
  if (!url || fixtures.size) return Promise.resolve(null);
  if (pasteCache.has(platform)) return pasteCache.get(platform);
  const p = (async () => {
    /* Under the fetch floor the paste is not asked (lib/deadline.mjs FETCH_FLOOR_MS): null, and the
       live read's own failure stands, as it does when there is no paste. */
    const mark = budgetLeftMs() < FETCH_FLOOR_MS ? null : attemptMark(fetchDeadline(), 1);
    if (mark === null) {
      console.log(`   ${platform}: paste ${notAskedForTime(budgetLeftMs(), "of the pass budget")}`);
      return null;
    }
    try {
      const res = await fetchWithin(url, { headers: { "User-Agent": UA, Accept: "application/json" } }, mark);
      if (!res.ok) return null;
      const body = await res.text();
      const j = JSON.parse(body);
      if (!j || !j.pastedAt || !Number.isFinite(Date.parse(j.pastedAt)) || !Array.isArray(j.locations)) return null;
      return { body, url, pastedAt: new Date(Date.parse(j.pastedAt)).toISOString(),
               source: typeof j.source === "string" ? j.source.slice(0, 120) : null };
    } catch { return null; }
  })();
  pasteCache.set(platform, p);
  return p;
}

/* ---------- read each source ---------- */
/* A FIXTURE IS A PAST CAPTURE, SO IT MAY NAME ITS OWN CLOCK. `--now <iso>` is
   honoured only with --fixture (which never writes): a board's own date is
   judged against today (lib/board.mjs BOARD_DATE_MAX_D), and an August
   capture read against October's clock is a stale board, not a test. */
const nowFlag = fixtures.size ? flag("--now") : null;
const now = nowFlag && Number.isFinite(Date.parse(nowFlag))
  ? new Date(nowFlag).toISOString() : new Date().toISOString();
const results = [];
/* source id -> this pass's rounding residuals (cents), for rounding_audit.mjs. */
const roundingToday = {};

let skippedForTime = 0;
/* PACED PLATFORMS: which of their sources this pass asks. See PLATFORM_PACE. */
const PACED_IN = pacedIn(toRead, prevSeen);   /* only what is due this pass */
/* NOT ASKED THIS PASS, AND NOT TO BE PAINTED "skipped" -- 2026-12-22. A board
   paced, not reached in the window, held after a refusal, or turned off keeps
   its last row (status, price, and the read time on it) exactly as a board
   that is not due does, until the two-missed-slots line withdraws it. */
const notAskedCarry = new Map();
/* What each source's attempt this pass came to, for the red edge only:
   live, refused (401/403/429 or a bot check), error (anything else), skipped. */
const outcomeOf = new Map();
/* What each host said this pass (lib/host-off.mjs). */
const hostTally = new HostTally();
/* A RUN THAT SAID NO, COUNTED; THE THIRD IN A ROW TURNS THE SOURCE OFF (lib/breaker.mjs
   REFUSALS_TO_STOP). A refusal is a page that answered 401, 403 or 429 on every address
   it was asked at, or a bot check. Only a read that brought a board back clears the
   count (the success path); a skip, or a failure that is not a refusal (a page that
   timed out, a widget that never drew), carries it either way. */
function countRefusal(r, e, s) {
  const refused = Boolean(e?.refusalHold) || e?.botCheck === true;
  const outcome = refused ? "refused" : "skipped";
  const runs = nextRefusedRuns(r.refusedRuns, outcome);
  if (runs > 0) r.refusedRuns = runs; else delete r.refusedRuns;
  if (refused && runs >= REFUSALS_TO_STOP && !r.offSince) {
    const how = e?.botCheck === true ? "a bot check" : (String(e?.message ?? "").match(/HTTP (401|403|429)/g) ?? ["HTTP 403 or 429"])
      .filter((v, i, a) => a.indexOf(v) === i).join(", ");
    r.offSince = now.slice(0, 10);
    r.offWhy = offNoteFor(runs, how, r.offSince);
    if (s?.refusalsClearedOn) r.offClearedBy = s.refusalsClearedOn;
    console.error(`::warning title=${r.id} turned off::${r.offWhy}`);
  }
}

async function readOne(s) {
  const out = join(DATA, `${s.id}.json`);
  /* THE BUDGET IS CHECKED BEFORE EACH SOURCE, NOT AFTER. Checking afterwards
     lets one 45-second load start with two seconds left and take the pass over
     the wall anyway. */
  if (budgetLeftMs() <= 0) {
    skippedForTime++;
    /* NOT REACHED, AND SAID SO ON THE ROW -- 2026-12-29. These were carried with
       no notAsked, so a reader of the index could not tell a board the clock ran
       out on from one that was read. 776 rows of the pass stamped
       2026-12-28T19:50:39Z were. Only the mark is added: status, streak,
       attemptedAt and checkedAt are the last row's (withCarried). */
    notAskedCarry.set(s.id, "not reached");
    return;
  }
  /* A FILE THAT WILL NOT PARSE MUST NOT KILL THE RUN.
     This JSON.parse sat OUTSIDE the per-source try, so one corrupt
     data/<id>.json threw before any catch and took every other source with it
     -- destroying the isolation this whole restructure exists for. A corrupt
     previous file is now that source's problem alone, and it is loud: treating
     it as absent silently would let decide() call it a first run and stamp
     pricedAt as now, overstating how fresh the price is. */
  let prev = null, prevUnreadable = null;
  if (existsSync(out)) {
    try { prev = JSON.parse(readFileSync(out, "utf8")); }
    catch (e) { prevUnreadable = e.message.slice(0, 160); }
  }
  /* `health` and NOT `state`. The manifest's `state` is the US state ("WI");
     reusing the key for read-health silently dropped it and left status.mjs
     reading a field that means one thing on a manifest row and another on a
     result row. Two meanings, one key, is how a wrong value gets rendered
     confidently. */
  const r = { id: s.id, operator: s.operator, location: s.location,
              usState: s.state ?? null,
              /* A DIRECT SOURCE WITHOUT COORDINATES IS INVISIBLE.
                 cash-bids.html sorts by distance from the user. A row with no
                 lat/lon cannot be placed, cannot be sorted, and never reaches
                 the page -- it would sit in the merged file looking published
                 while no farmer could ever see it. */
              /* THE OPERATOR'S OWN NAME FOR THE FACILITY, WHICH THE MERGE
                 NEEDS AND THIS PROJECTION USED TO DROP. merge_bids keys a place
                 on operator|branch|location|state and had no branch to work
                 with, so two CHS elevators in one town collided and one lost
                 its rows with nothing counted. `labelInFeed` reads "Stateline",
                 "Holyoke Shuttle", "Kanco" -- it was on the source file all
                 along and stopped here. Carried now; the merge ignores it when
                 it only repeats the town. */
              labelInFeed: s.labelInFeed ?? null,
              zip: s.zip ?? null, lat: s.lat ?? null, lon: s.lon ?? null,
              phone: s.phone ?? null, email: s.email ?? null, website: s.website ?? null,
              /* Where the phone came from: a page and the day it was read, or a licence roll. */
              ...(s.phone && s.phoneRecord ? { phoneSource: s.phoneRecord } : {}),
              /* An elevator's own listing facts (agsist portal: hours, contact
                 name, note, closed-until). Only on those sources. */
              ...(s.portal ? { portal: s.portal } : {}),
              /* Whether this source belongs on the AGSIST map. Boyceville is
                 read for the Emmert sites, which consume data/boyceville.json
                 directly, but Barchart already carries it more fully -- so it
                 is read and NOT merged. Two different jobs, one reader. */
              inMerge: s.inMerge !== false,
              /* Both carried forward untouched unless this pass actually
                 attempted the source. See the read-order block above. */
              fails: prevFails.get(s.id) ?? 0,
              attemptedAt: prevSeen.has(s.id) ? new Date(prevSeen.get(s.id)).toISOString() : null,
              platform: s.platform, url: s.url, provenance: s.provenance ?? "scraped",
              pricedAt: prev?.pricedAt ?? null, checkedAt: prev?.checkedAt ?? null,
              /* THE SOURCE'S OWN WITHDRAWAL LINE AND ITS OWN CLOCK, only where
                 they exist (Flash Grain), so every other row keeps its key set.
                 status.mjs and build_directory.mjs read this row, not the
                 manifest, so the line has to travel on it; withdrawHFor in
                 lib/freshness.mjs still caps it at WITHDRAW_H. `observedAt` is
                 the feed's own `observed` from the last good read, carried
                 forward on a failure like checkedAt is: a held price keeps
                 aging by when THEY last looked. */
              ...maxAgeOf(s),
              ...(prevRow.get(s.id)?.observedAt ? { observedAt: prevRow.get(s.id).observedAt } : {}),
              /* When this page last showed us a bot check; see BOT_CHECK_BACKOFF_H. */
              ...(prevRow.get(s.id)?.botCheckAt ? { botCheckAt: prevRow.get(s.id).botCheckAt } : {}),
              /* When this page may next be asked after refusing us; see REFUSAL_HOLD_H. */
              ...(prevRow.get(s.id)?.holdUntil ? { holdUntil: prevRow.get(s.id).holdUntil } : {}),
              ...(prevRow.get(s.id)?.holdHost ? { holdHost: prevRow.get(s.id).holdHost } : {}),
              /* Refusals in a row, and the day it was turned off for them; see REFUSALS_TO_STOP. */
              ...(prevRow.get(s.id)?.refusedRuns && !offCleared(prevRow.get(s.id), s)
                ? { refusedRuns: prevRow.get(s.id).refusedRuns } : {}),
              ...(turnedOff(prevRow.get(s.id), s)
                ? { offSince: prevRow.get(s.id).offSince, offWhy: prevRow.get(s.id).offWhy,
                    ...(prevRow.get(s.id).offClearedBy ? { offClearedBy: prevRow.get(s.id).offClearedBy } : {}),
                    ...(prevRow.get(s.id).offHost ? { offHost: prevRow.get(s.id).offHost } : {}) } : {}),
              /* A clearing already used on this board (lib/host-off.mjs applyHostOff). */
              ...(!turnedOff(prevRow.get(s.id), s) && prevRow.get(s.id)?.offClearedBy ? { offClearedBy: prevRow.get(s.id).offClearedBy } : {}),
              rows: prev?.count ?? 0, wrote: false };
  if (prevUnreadable) {
    r.note = `previous file unreadable (${prevUnreadable}); pricedAt will be restamped`;
    console.error(`::warning title=${s.id} unreadable previous file::${prevUnreadable}`);
  }
  try {
    /* THE NEWER OF LIVE AND PASTED WINS. A live board is read now, so it is
       always newer; only when there is no live board is the paste asked, and it
       is used only when it is at least as new as the board already held. */
    let page, pasted = null;
    try { page = await getPage(s); }
    catch (liveErr) {
      const p = pasteOf(s.platform) ? await getPaste(s.platform) : null;
      const heldAt = Date.parse(prev?.checkedAt ?? "");
      if (!p || (Number.isFinite(heldAt) && Date.parse(p.pastedAt) < heldAt)) throw liveErr;
      page = { html: p.body, url: p.url };
      pasted = { at: p.pastedAt, source: p.source, liveErr };
    }
    const { html, url } = page;
    /* An adapter that takes its third argument from the manifest instead of
       a shared page (emmert: the source's maxAgeH, checked against the feed's
       own `observed`) gets that. See optionsFor in lib/adapters/index.mjs.
       A page that kept the widget's own side responses (StoneHedge delivery
       periods) adds what they say, and the operator whose last good layout a
       changed table is compared with (lib/relocate.mjs). */
    const own = optionsFor(s);
    const shared = withPageContext(own ?? await sharedFor(s.platform), s, page);
    /* A pasted board is as old as the paste: that is its checkedAt, never our clock. */
    let built;
    try {
      built = buildFile(html, { now: pasted ? pasted.at : now, sourceUrl: url, source: toConfig(s),
                                extract: adapterFor(s.platform, shared) });
    } catch (be) {
      /* THE QUOTE WAS NOT READ, SO THE BOARD WAS NOT CHECKED -- 2026-12-29. Its
         shared quote pages were not asked for want of time (sharedFor), so a
         board that could not be checked says nothing about the operator: carried
         as not reached, its last row and streak kept, nothing published. A
         pasted board keeps the live read's own failure instead. */
      if (!own && sharedWasCut(s.platform)) {
        if (pasted) throw pasted.liveErr;
        throw Object.assign(new Skipped(`not checked this pass: the shared quote pages were not asked, under the `
          + `${FETCH_FLOOR_MS}ms floor a fetch is given, so this board could not be checked against them. What the `
          + `adapter said: ${String(be?.message ?? be).replace(/\s+/g, " ").trim().slice(0, 200)}. Nothing about this `
          + `source is known to be wrong.`), { carry: "not reached" });
      }
      throw be;
    }
    /* A withheld commodity is something the elevator IS buying that we are not
       publishing. It must never be a silent omission -- it goes in the index,
       onto the status board, and into the Actions annotations. */
    if (built.withheld?.length) {
      r.withheld = built.withheld;
      for (const w of built.withheld)
        console.error(`::warning title=${s.id} withheld ${w.commodity}::${w.rows} row(s): ${w.why}`);
    }
    /* postedAt: a board that states when it posted (the agsist portal) sets
       pricedAt from that, not from when a number last moved. lib/decide.mjs. */
    /* attemptedAt: this pass's attempt, which a price is aged against (a
       pasted board's checkedAt is the paste and never moves). lib/decide.mjs. */
    /* WHAT IS WRITTEN IS THE PUBLIC FILE, AND WHAT IS COMPARED IS TOO (CME DS-45,
       2026-12-21; lib/ds45.mjs). The board was checked against its futures
       column above; the file keeps every row and its cash and basis, with
       futuresPriceCents null. Both sides of the comparison are projected the
       same way, so a futures column that moved under an unchanged cash and
       basis is not a price change, and a file committed before this rule
       (which still carries the column) is not one either: pricedAt is not
       restamped by the rule itself. */
    /* What the board's rows say about its rounding, measured before the
       futures column is withheld; scripts/rounding_audit.mjs reads it from a
       file that is never committed (TODAY_FILE). */
    const residuals = rowsFromCapture(built.file).map(residualCents);
    if (residuals.length) roundingToday[s.id] = residuals;
    built.file = publicBoardFile(built.file);
    if (prev) prev = publicBoardFile(prev);
    const verdict = decide(prev, built.file, { postedAt: built.postedAt ?? null, attemptedAt: now });
    r.health = "live";
    outcomeOf.set(s.id, "live");
    /* A READ THAT WORKED CLEARS THE STREAK -- it counts CONSECUTIVE failures,
       and a source that works once has no case against it any more. */
    r.fails = nextStreak(prevFails.get(s.id), "live");
    r.attemptedAt = now;
    delete r.botCheckAt;   /* the board answered: the bot check is over */
    if (!pasted) delete r.holdUntil;   /* and so is any refusal hold */
    if (!pasted) delete r.holdHost;
    if (!pasted) { delete r.refusedRuns; delete r.offSince; delete r.offWhy; delete r.offClearedBy; delete r.offHost; }   /* and any run of refusals */
    if (!pasted && countedByHost(s)) hostTally.note(hostOf(s, transportOf(s.platform)), "answered");
    if (pasted) {
      /* PUBLISHED FROM THE PASTE, AND SAYS SO. The live read still failed, so
         its streak, its attempt stamp and any bot-check mark are what that read
         earned; the row is `pasted` and aged by the paste (observedAt), which
         lib/freshness.mjs holds for PASTED_WITHDRAW_H. */
      const le = pasted.liveErr;
      r.fails = nextStreak(prevFails.get(s.id), isSkip(le) ? "skipped" : "broken");
      r.attemptedAt = isSkip(le) && le?.botCheck !== true
        ? (prevSeen.has(s.id) ? new Date(prevSeen.get(s.id)).toISOString() : null) : now;
      if (le?.botCheck === true) r.botCheckAt = now;
      else if (prevRow.get(s.id)?.botCheckAt) r.botCheckAt = prevRow.get(s.id).botCheckAt;
      if (le?.refusalHold) r.holdUntil = le.refusalHold;
      countRefusal(r, le, s);
      r.pasted = true;
      r.pastedAt = pasted.at;
      if (pasted.source) r.pastedFrom = pasted.source;
      r.liveError = String(le?.message ?? le).replace(/\s+/g, " ").trim().slice(0, 300);
    }
    r.status = "ok";
    r.pricedAt = verdict.file.pricedAt;
    r.checkedAt = verdict.file.checkedAt;
    if (built.observedAt) r.observedAt = built.observedAt; else delete r.observedAt;
    /* The board's own posted day ("Cash bids for ..."), where it prints one. */
    if (built.boardDate) r.boardDate = built.boardDate;
    /* Which CBOT quote source priced or checked the rows published, counted
       per source ({ "agricharts-feed": 12 }); lib/board.mjs buildFile. */
    if (built.quoteSources) r.quoteSources = built.quoteSources;
    if (pasted) r.observedAt = pasted.at;
    r.rows = verdict.file.count;
    /* WHAT THIS ELEVATOR IS ACTUALLY BUYING. The whole point of the reader, so
       it belongs on the board rather than only inside the file. */
    r.commodities = [...new Set(verdict.file.bids.map((b) => b.commodity))];
    r.verified = built.verified;
    /* A BOARD QUIETLY LOSING A ROW MUST NOT LOOK LIKE ONE THAT NEVER HAD IT.
       dtn-cs refuses an unreconcilable row rather than the whole co-operative
       as of 2026-08-20 — one bad Oats line used to cost ten towns of corn.
       That trade is only right while the refusal stays loud. */
    if (built.unreconciled?.length) {
      r.unreconciled = built.unreconciled;
      console.log(`  ${s.id}: ${built.unreconciled.length} row(s) REFUSED and published nowhere`);
      for (const u of built.unreconciled.slice(0, 5))
        console.log(`    ${u.location} ${u.commodity} ${u.delivery}: ${u.why}`);
    }
    r.reason = verdict.reason;
    /* A move, as opposed to a heartbeat. The Emmert sites are told about the
       first and not the second — see movedSources() in lib/decide.mjs. */
    r.changed = verdict.changed;
    if (verdict.write && !dryRun) {
      mkdirSync(DATA, { recursive: true });
      writeFileSync(out, serialise(verdict.file));
      r.wrote = true;
    }
    console.log(`  ok      ${s.id.padEnd(24)} ${String(verdict.file.count).padStart(2)} rows  ${verdict.reason}`
      + (pasted ? ` (from Sig's paste of ${pasted.at}; the live read: ${r.liveError.slice(0, 120)})` : ""));
  } catch (e) {
    if (isSkip(e) && typeof e?.carry === "string" && e?.botCheck !== true && (prevRow.has(s.id) || prev?.checkedAt)) {
      notAskedCarry.set(s.id, e.carry);
      outcomeOf.set(s.id, "skipped");
      console.log(`  carry   ${s.id.padEnd(24)} ${e.message.replace(/\s+/g, " ").trim().slice(0, 200)}`);
      return;
    }
    outcomeOf.set(s.id, isSkip(e) && e?.botCheck !== true ? "skipped"
      : (e?.refusalHold || e?.botCheck === true) ? "refused" : "error");
    /* HOLD, THEN WITHDRAW. A refused source keeps its last good file exactly
       as it is -- we do not overwrite a good price with silence -- and its
       checkedAt therefore stops advancing, which is what makes the consumer's
       age threshold withdraw it on schedule. The refusal is loud here and in
       the Actions annotation; it is not loud in the data. */
    /* An adapter's own refusal is a refusal, not a crash: it means we read a
       page and it was not the board we wanted, which is exactly what Refused
       means. Only an unexpected throw is "broken". */
    /* THREE OUTCOMES, NOT TWO. `skipped` means we never tried -- it is not a
       claim about the source and must never be counted as one. Conflating it
       with `broken` printed 153 failures on a board that had 23. */
    r.health = isSkip(e) ? "skipped" : isRefusal(e) ? "refused" : "broken";
    r.status = r.health;
    /* A SKIP IS NOT EVIDENCE. We did not try, so neither field moves -- both are
       carried forward exactly as they were. That is the whole difference between
       this and the "was it ok last pass" test it replaced, which read not-trying
       as a black mark and then could never take it back. */
    /* An empty board clears the streak: see nextStreak in lib/breaker.mjs. */
    r.fails = nextStreak(prevFails.get(s.id), r.health, { emptyBoard: e?.empty === true });
    if (!isSkip(e)) r.attemptedAt = now;
    /* A BOT CHECK IS A SKIP THAT DID ASK. The streak is left alone (it is the
       site's policy, not a fault on their board), but the page was loaded, so
       it is stamped attempted -- otherwise it would look starving and the
       reprieve would load it first, every pass. */
    if (e?.botCheck === true) { r.attemptedAt = now; r.botCheckAt = now; }
    /* A PAGE THAT REFUSED ON EVERY ADDRESS is a real failure (streak counts) and
       is held until the stamp; see REFUSAL_HOLD_H in lib/breaker.mjs. */
    if (e?.refusalHold) r.holdUntil = e.refusalHold;
    else if (!isSkip(e)) delete r.holdUntil;   /* it was asked and did not refuse */
    if (e?.holdHost) r.holdHost = e.holdHost;
    else if (!isSkip(e)) delete r.holdHost;
    countRefusal(r, e, s);
    /* What the host said, for lib/host-off.mjs: a refusal, or a page with no board on it. */
    if (countedByHost(s) && !isSkip(e))
      hostTally.note(hostOf(s, transportOf(s.platform)), (e?.refusalHold || e?.botCheck === true) ? "refused"
        : servedNoBoard(e) ? "empty" : null);
    else if (countedByHost(s) && e?.botCheck === true) hostTally.note(hostOf(s, transportOf(s.platform)), "refused");
    /* THE INDEX GETS A SUMMARY; THE LOG GETS THE WHOLE THING.
       index.json is read by the dashboard and wants a line, so it keeps the
       300-character cut. The console does not: on 2026-08-19 the 300th
       character landed in the middle of the diagnostic sample -- the refusal
       printed `body starts: "x,decimal_plac` and stopped, so the one piece of
       evidence the message existed to carry was the piece that got cut. Print
       the full message first, then the summary. */
    const full = e.message.replace(/\s+/g, " ").trim();
    r.error = full.slice(0, 300);
    if (e?.empty === true) r.emptyBoard = true;
    console.error(`  ${r.health.padEnd(7)} ${s.id.padEnd(24)} ${full}`);
    console.error(`::warning title=${s.id} ${r.health}::${full.slice(0, 900)}`);
  }
  results.push(r);
}

/* ---------- THREE AT A TIME ----------
 *
 * THE PASS WAS BROWSER-BOUND AND THE BROWSER QUEUE WAS SERIAL. 447 of the
 * 1,094 enabled sources need a browser read. They sit on 180 distinct pages,
 * because getPage() caches per page — but those 180 were read one after
 * another, and a board page measures 1.9 seconds. That is 316 seconds of a
 * 360-second budget spent before anything else is counted, which is why a pass
 * reaches between 595 and 805 sources and never all of them, and why WHICH
 * 40% miss out is decided by sort order rather than by anything about them.
 *
 * MEASURED, on two cores and 7 GB — the shape of a GitHub standard runner —
 * against a local page delayed to 1.4s so the serial case reproduces the 1.9s
 * a real board takes:
 *
 *     concurrency 1   1756 ms a capture      (the 1.9s the log shows)
 *     concurrency 2    998 ms                 1.76x
 *     concurrency 3    790 ms                 2.22x     968 MB peak
 *     concurrency 4    715 ms                 2.46x    1099 MB peak
 *     concurrency 5    785 ms                 slower — two cores, saturated
 *
 * So 180 pages go from about 316s to about 142s, and roughly 175 seconds come
 * back to the rest of the pass.
 *
 * THREE AND NOT FOUR. Four is 10% quicker and the memory is nowhere near a
 * problem — 1.1 GB of 7. But the same two cores also run every fetch source,
 * every adapter and every parse alongside this, and the gap between three and
 * four is inside the noise of a real network. Raise it with READ_CONCURRENCY
 * if a run says otherwise; the number is not sacred, the measurement is.
 *
 * The order is unchanged: this is a queue, and the reprieve still puts the
 * longest-starved pages at the front of it. */
const READ_CONCURRENCY = Math.max(1, Number(process.env.READ_CONCURRENCY ?? 3));
/* ---------- AND TWO LANES, NOT ONE LINE ----------
 *
 * The three above were shared by browser reads and plain fetches, and the pass
 * still did not reach a third of the boards (lib/lanes.mjs has the count). The
 * browser lane keeps READ_CONCURRENCY; the fetch lane runs beside it with its
 * own FETCH_CONCURRENCY workers, one host at a time, against the same wall.
 * Within each lane the order above is kept. */
const FETCH_CONCURRENCY = Math.max(1, Number(process.env.FETCH_CONCURRENCY ?? 3));
const lanes = planLanes(toRead, { transportOf });
const [browserLane, fetchLane] = await Promise.all([
  drain(lanes.browser, READ_CONCURRENCY, readOne),
  drain(lanes.fetch, FETCH_CONCURRENCY, readOne),
]);
/* WHAT EACH LANE COST, ON EVERY PASS, so the next change to this is made from
   a measurement: written to the log and to index.json `lanes`. */
const laneStat = (lane, l, workers, browser) => {
  const mine = toRead.filter((s) => (transportOf(s.platform) === "browser") === browser);
  const reached = results.filter((r) => (transportOf(r.platform) === "browser") === browser).length;
  return { lane, workers, jobs: l.jobs, sources: mine.length, reached, idleAtS: Math.round(l.ms / 1000) };
};
const laneStats = [laneStat("browser", browserLane, READ_CONCURRENCY, true),
                   laneStat("fetch", fetchLane, FETCH_CONCURRENCY, false)];
for (const l of laneStats)
  console.log(`  ${l.lane} lane: reached ${l.reached} of ${l.sources} source(s) (${l.jobs} job(s), `
    + `${l.workers} worker(s)), idle at +${l.idleAtS}s`);

/* WHAT THE PASS DID NOT REACH, SAID OUT LOUD.
   A pass that quietly reads two hundred of three hundred and fifty looks exactly
   like a pass that read them all, and the difference is somebody's price. */
for (const platform of breaker.down) {
  const who = breaker.culprits(platform);
  const n = results.filter((r) => r.health === "skipped" && r.platform === platform).length;
  console.error(`\n${platform} tripped after ${BREAKER_STRIKES} empty page loads in a row, all `
    + `of them ${who.join(", ") || "unattributed"}. ${n} source(s) on ${platform} were not `
    + `attempted this pass. They keep their last good file, are still published while inside `
    + `the withdrawal window, and are counted as "skipped" — NOT as broken, which is a claim `
    + `about a source we did not touch.`);
}
if (skippedForTime) {
  console.error(`::error title=pass budget spent::${skippedForTime} source(s) were not reached `
    + `within ${Math.round(PASS_BUDGET_MS / 1000)}s. Everything read before the wall IS written and `
    + `committed — which is the point: a pass killed by the outer timeout publishes nothing at all. `
    + `Each lane's line above says how far it got. The read order puts whoever waited longest first `
    + `next pass, so the same boards are not the ones left out twice running; if this line keeps `
    + `appearing, something is timing out that should not be.`);
}

/* ---------- index ---------- */
/* ── A SOURCE THE CLOCK RAN OUT ON IS NOT A SOURCE THAT STOPPED EXISTING ────
 *
 * The manifest was `results.map(...)` — only the sources this pass actually
 * reached. A pass that hits the six-minute wall skips the rest with
 * `skippedForTime++` and `continue`, so they never became results and never
 * appeared in the file. merge_bids then drops every board file with no manifest
 * row, under the reason "board file with no entry in index.json".
 *
 * Measured on the live tree, 2026-09-13: the manifest carried 666 rows against
 * 935 enabled sources. 266 of those had a FRESH board file on disk — fetched,
 * parsed, committed to git — holding 3,340 bid rows that the merge threw away.
 * The feed published 6,940. There was another 48% sitting in the repository,
 * already paid for in requests to other people's servers.
 *
 * Nothing was red. The poll reported its wall, the merge reported its drops,
 * and neither said the two numbers were the same 266 sources.
 *
 * So an unreached source keeps its LAST row, marked `carried` with the pass
 * that last read it. This does not publish a stale price: feedVerdict still
 * applies the 14-hour withdrawal to whatever `checkedAt` that row carries, so a
 * source that has genuinely gone quiet still leaves the feed — on age, which is
 * the policy, instead of on which sources a given six minutes happened to fit. */
function withCarried(rows) {
  const seen = new Set(rows.map((r) => r.id));
  const carried = [];
  for (const s of todo) {
    if (seen.has(s.id)) continue;
    const prev = prevRow.get(s.id);
    if (prev) {
      /* The line comes from the manifest as it stands now, not from the row:
         a maxAgeH added or removed since that pass must take effect. */
      const { maxAgeH: _was, notDue: _nd, notAsked: _na, phoneSource: _ps, ...rest } = prev;
      /* The phone comes from the manifest too, never the old row: a number
         the manifest no longer carries (lib/roster-phones.mjs) must not ride
         on a row the pass did not reach. */
      carried.push({ ...rest, phone: s.phone ?? null, ...(s.phone && s.phoneRecord ? { phoneSource: s.phoneRecord } : {}), ...maxAgeOf(s), ...(s.portal ? { portal: s.portal } : {}), carried: true, carriedAt: now,
                     /* left out on purpose: it is read twice a trading day (lib/schedule.mjs) */
                     ...(notDue.has(s.id) ? { notDue: true } : {}),
                     /* not asked this pass (paced, not reached, held, turned off); see notAskedCarry */
                     ...(notAskedCarry.has(s.id) ? { notAsked: notAskedCarry.get(s.id) } : {}) });
      continue;
    }
    /* NO PREVIOUS ROW, BUT THERE MAY STILL BE A BOARD. Once a source has
       fallen out of the manifest it can never climb back in on its own: the
       carry above has nothing to copy, and the merge keeps dropping its board.
       266 sources were in exactly that hole on 2026-09-13. The manifest row is
       a projection of the source file and the board file, and both are on disk,
       so it can be rebuilt rather than waited for. */
    let b = null;
    try { b = JSON.parse(readFileSync(join(DATA, `${s.id}.json`), "utf8")); }
    catch { continue; }
    if (!b || !b.checkedAt) continue;
    carried.push({
      id: s.id, operator: s.operator, location: s.location,
      usState: s.state ?? null, labelInFeed: s.labelInFeed ?? null,
      zip: s.zip ?? null, lat: s.lat ?? null, lon: s.lon ?? null,
      phone: s.phone ?? null, email: s.email ?? null, website: s.website ?? null,
      ...(s.phone && s.phoneRecord ? { phoneSource: s.phoneRecord } : {}),
      ...(s.portal ? { portal: s.portal } : {}),
      inMerge: s.inMerge !== false, platform: s.platform ?? null,
      url: s.url ?? null,
      /* "held" is a board read fine whose rows are not a bid (lib/ds45.mjs): carried as ok. */
      status: b.status === "held" ? "ok" : (b.status ?? "ok"),
      health: b.status === "ok" || b.status === "held" ? "live" : (b.status ?? "unknown"),
      checkedAt: b.checkedAt ?? null, pricedAt: b.pricedAt ?? null, ...maxAgeOf(s),
      rows: b.count ?? (Array.isArray(b.bids) ? b.bids.length : null),
      fails: prevFails.get(s.id) ?? 0, attemptedAt: null,
      carried: true, carriedAt: now, carriedFrom: "board file",
      ...(notDue.has(s.id) ? { notDue: true } : {}),
      ...(notAskedCarry.has(s.id) ? { notAsked: notAskedCarry.get(s.id) } : {}),
    });
  }
  if (carried.length)
    console.log(`carried ${carried.length} source(s) the pass did not reach; `
      + `their last board still faces the age rule at merge`);
  return [...rows, ...carried];
}

/* ---------- hosts that said no (lib/host-off.mjs) ---------- */
/* slotsBefore gives instants (Dates or ms): the read slot this pass belongs to. */
const [slotAt] = slotsBefore(Date.parse(now), 1);
const slotNow = Number.isFinite(+slotAt) && slotAt != null ? new Date(+slotAt).toISOString() : null;
const hostsNow = { ...prevHosts };
for (const [h, outcome] of hostTally.entries()) {
  const { rec, switched } = nextHostRecord(prevHosts[h], outcome, slotNow, now.slice(0, 10), h);
  if (rec) hostsNow[h] = rec;
  if (switched) console.error(`::warning title=${h} turned off::${rec.offWhy}`);
  else if (prevHosts[h]?.offSince && !rec?.offSince)
    console.log(`  host ${h} answered after a person cleared one of its boards: its boards are asked again`);
}
const sourceById = new Map(todo.map((s) => [s.id, s]));
const hostOfRow = (r) => {
  const s = sourceById.get(r.id);
  return s && countedByHost(s) ? hostOf(s, transportOf(s.platform)) : null;
};

const ok = results.filter((r) => r.health === "live");
const index = {
  generated: now,
  counts: {
    total: results.length,
    live: ok.length,
    refused: results.filter((r) => r.health === "refused").length,
    broken: results.filter((r) => r.health === "broken").length,
    skipped: results.filter((r) => r.health === "skipped").length,
    /* Of the refused: boards whose operator is posting nothing right now. */
    emptyBoard: results.filter((r) => r.health === "refused" && r.emptyBoard).length,
  },
  lanes: laneStats,
  sources: withCarried(results.map(({ wrote, ...keep }) => keep)),
  hosts: pruneHosts(hostsNow, slotNow),
};
{
  const { off, back } = applyHostOff(index.sources, index.hosts, (id) => sourceById.get(id), hostOfRow,
    (id) => outcomeOf.has(id) && outcomeOf.get(id) !== "skipped");
  if (off.length) console.error(`::warning title=${off.length} board(s) turned off with their host::`
    + `${[...new Set(off.map((id) => hostOfRow({ id })))].join(", ")}: ${off.join(", ")}. They stay listed with their place.`);
  if (back.length) console.log(`  ${back.length} board(s) asked again: their host answered (${back.join(", ")})`);
  const offHosts = Object.entries(index.hosts).filter(([, r]) => r.offSince).map(([h]) => h);
  if (offHosts.length) console.log(`  hosts turned off: ${offHosts.join(", ")} (data/index.json hosts)`);
}
/* No futures figure in what the index says about a source (a refusal quoting
   the contract, an unreconciled row, a withheld crop): CME DS-45, lib/ds45.mjs.
   The status page and the directory are built from these sentences. */
scrubDeep(index.sources);
if (!dryRun) {
  mkdirSync(DATA, { recursive: true });
  writeFileSync(join(DATA, "index.json"), JSON.stringify(index, null, 1) + "\n");
}

/* WHO MOVED, FOR THE STEP THAT TELLS THE SITES.
   Written every run, empty when nothing moved, so the workflow step can read
   one file rather than parse a log. Not written on a dry run, for the same
   reason nothing else is. */
const moved = movedSources(results);
if (!dryRun) writeFileSync(join(ROOT, ".changed-sources"), moved.join("\n") + (moved.length ? "\n" : ""));
/* Never committed (.gitignore): residuals beside the public cash and basis
   would give the withheld futures price back. */
if (!dryRun) writeFileSync(join(ROOT, ".rounding-today.json"),
  JSON.stringify({ generated: now, sources: roundingToday }) + "\n");

const wrote = results.filter((r) => r.wrote);
const summary = `${ok.length} ok, ${index.counts.refused - index.counts.emptyBoard} refused, `
  + `${index.counts.emptyBoard} posting nothing, ${index.counts.broken} broken`;
if (!dryRun)
  writeFileSync(MSG, wrote.length
    ? `bids: ${wrote.map((r) => r.id).join(", ")} (${summary})\n`
    : `bids: heartbeat (${summary})\n`);

console.log(`\n${summary}${wrote.length ? ` | wrote ${wrote.length}` : " | no change"}` +
            `${moved.length ? ` | moved: ${moved.join(", ")}` : ""}`);

/* Fail only when every board asked broke. One elevator redesigning their page
   must never stop the other ninety-nine.
 *
 * AND ONLY WHEN THAT SAYS SOMETHING ABOUT OUR CODE -- 2026-12-22. With two reads
 * a trading day (lib/schedule.mjs), a pass outside the slots asks only the four
 * partner feeds, or nothing at all. All four failing means a partner is down,
 * not that this reader broke, and nothing due is the schedule working.
 *
 * A REFUSAL NEVER TURNS IT RED -- 2026-12-22. A site saying no (401, 403, 429,
 * a bot check) is their answer, handled by the hold and the three-run rule; a
 * red run for it would teach the owner to ignore red. A red run means our code
 * broke: an exception (which exits on its own), or at least RED_MIN_ASKED
 * scheduled boards asked in the pass, none read, and EVERY one of them failing
 * with an error that is not a refusal. Anything less is a warning. */
const RED_MIN_ASKED = 5;
const askedOut = results.filter((r) => isScheduled(r.platform))
  .map((r) => outcomeOf.get(r.id)).filter((o) => o && o !== "skipped");
const askedScheduled = askedOut.length;
const refusedScheduled = askedOut.filter((o) => o === "refused").length;
const brokeEvery = askedScheduled >= RED_MIN_ASKED && askedOut.every((o) => o === "error");
if (ok.length === 0 && brokeEvery) {
  console.error(`FAILED: all ${askedScheduled} scheduled board(s) asked this pass failed with an error that is not a refusal`);
  process.exit(1);
}
if (ok.length === 0)
  console.error(`::warning title=no board read this pass::${results.length ? `${results.length} source(s) were due and none `
    + `was read (${askedScheduled} scheduled board(s) asked, ${refusedScheduled} of them refused us; a refusal is their `
    + `answer and fewer than ${RED_MIN_ASKED} errors is a source being down, so this is not the reader breaking)` : "nothing was due this pass (two reads a trading day, lib/schedule.mjs)"}.`);

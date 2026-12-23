/* A STREAK BELONGS TO THE ADDRESS IT WAS EARNED AT.
 *
 * The streak is keyed on the source id, but what failed was a URL. When a
 * source is re-pointed (flashgrain-thorp and -granton moved on 2026-10-07 from
 * the dead DTN board at flashgrains.com, streak 524, to the elevator's own feed)
 * the new address inherited 524 failures it never had, sorted behind every
 * clean page, and was not attempted: the reprieve only rescues pages unattempted
 * for 10 hours, and the old address had been attempted minutes before. So the
 * fix it shipped could not run.
 *
 * A changed address starts clean, the way a new source does: no streak and no
 * attempt stamp. An unchanged address, or a previous row with no url recorded,
 * keeps both exactly as before. */
export function carriesStreak(prevUrl, nowUrl) {
  if (!prevUrl || !nowUrl) return true;
  return String(prevUrl) === String(nowUrl);
}

/* ONE PLATFORM'S OUTAGE MUST NOT TAKE DOWN THE READER.
 *
 * 2026-09-02, run 33580292481. Every Bushel-hosted page began answering with
 * "The page did make 0 request(s)" — the page loads nothing at all — so each one
 * burned its full 45-second browser timeout. 150 Bushel sources sit behind 25
 * distinct pages:
 *
 *     25 x 45s = 18.8 MINUTES, in a pass the workflow kills at 8.
 *
 * The log shows the kill exactly: pass one started 01:40:20Z, the retry started
 * 01:48:20Z, having reached nine of the twenty-five. Then it was killed again.
 * Every source alphabetically after "chsfarmersalliance" went unread for hours —
 * including every board that was working perfectly.
 *
 * The fault to fix is not Bushel. Bushel will come back, and something else will
 * break on another Tuesday. The fault is that one platform's outage cost every
 * other platform its reading.
 *
 * This is a small amount of state and one decision, kept here rather than in
 * poll.mjs so it can be tested without running a pass.
 */

/* THE SIGNATURE OF AN ABSENT PAGE, NOT A SLOW ONE.
 *
 * lib/cdp.mjs reports how many requests the page made before it gave up. Zero
 * means the page never loaded — a site that is down, or gone. A timeout where
 * the page DID make requests is a completely different animal: the site works
 * and we missed the one call we wanted, which is a selector or endpoint problem
 * on one source and says nothing about the platform.
 *
 * Only the first kind trips the breaker. Getting this wrong in the generous
 * direction would let one bad source switch off a working platform. */
/* A rendered-widget read (lib/cdp.mjs captureRendered) that found no widget,
   could not load it, or watched it never finish drawing is the same signature:
   a page that gave us nothing to read. Those errors carry "[rendered]". */
export const loadedNothing = (msg) =>
  /did make 0 request\(s\)/.test(String(msg ?? "")) || /^\[rendered\]/.test(String(msg ?? ""));

/* NOT ATTEMPTED IS NOT BROKEN.
 *
 * 2026-09-02, run 91003295176. The board said 153 sources were broken. 23 were.
 * The other 127 were skipped by this breaker and then stamped `broken` on the
 * way out, because poll.mjs classified anything that was not a Refused as a
 * crash. The message it threw said, in its own words, "Nothing about this
 * source is known to be wrong" -- and then it was recorded as wrong.
 *
 * That is not cosmetic. merge_bids.mjs withdrew every non-ok source from the
 * feed, so the mislabel cost 1,706 published bids in one pass. Both halves are
 * fixed -- the merge withdraws on age now (lib/freshness.mjs) -- but the label
 * has to be right on its own account, because a status board that cannot tell
 * "we tried and it failed" from "we did not try" is not a status board.
 *
 * A distinct class, so the classification is a type test and not a regex over
 * a human-readable string. */
export class Skipped extends Error {}
export const isSkip = (e) =>
  e instanceof Skipped || /(^|[a-z])Skipped$/.test(e?.constructor?.name ?? "");

/* HOW A FAILURE STREAK MOVES. THREE CASES, AND THE MIDDLE ONE IS THE BUG.
 *
 * The streak is what decides read order, and read order is what decides who
 * gets starved — so getting this wrong is not a detail. The rule that failed on
 * run 91012844641 treated "we did not try" as a black mark and could then never
 * take it back: a skipped source stayed disqualified for as long as the outage
 * lasted, which is precisely the sources the mechanism exists to rescue.
 *
 *   live                 -> 0        it worked; there is no case against it
 *   refused, empty board -> 0        it worked; the board posts nothing
 *   skipped              -> unchanged we did not try, so we learned NOTHING
 *   refused | broken     -> +1       we tried and it cost us
 *
 * AN EMPTY BOARD IS NOT A FAILED READ. Added 2026-10-06. Every DTN site goes
 * to [] at about 18:30Z, just after the close (0c1f84b), so each evening and
 * weekend pass added one to the streak of every DTN operator. By Monday,
 * Kanza, Aurora, Frontier Ag, Ag Partners, Premier, Central United and a dozen
 * more carried streaks of 18+ and sorted to the back of the read order --
 * behind the 360s wall that every daytime pass hit with ~251 sources unread.
 * Not reached, so skipped, so the streak never cleared: 149 DTN boards went
 * all of Monday's session unread and past the 14h withdrawal, while the one
 * pass that did reach them (22:50Z) read Kanza Pratt fine. The reprieve could
 * not help: they were attempted every night, so never "unattempted for 10h".
 * The page answered and the adapter understood it; nothing about the reader
 * is in doubt. The source is still refused and publishes nothing.
 *
 * A pure function, exported, because when it lived inside poll.mjs's catch block
 * a mutation that made a skip increment the streak killed no test at all. */
export function nextStreak(prev, health, { emptyBoard = false } = {}) {
  const n = Number.isFinite(prev) ? prev : 0;
  if (health === "live") return 0;
  if (health === "skipped") return n;
  if (health === "refused" && emptyBoard === true) return 0;
  return n + 1;
}

export class Breaker {
  /* THREE, NOT ONE. A single empty load is a bad minute — a runner hiccup, a
     DNS blip — and a platform that is genuinely up deserves better than being
     written off for it. Three in a row, on different pages, is a platform. */
  constructor({ strikes = 3 } = {}) {
    this.limit = strikes;
    this.count = new Map();
    this.tripped = new Set();
    /* Who actually failed, so the trip can say so. The first version of this
       announced "bushel is not answering" while 193 Bushel sources had just
       been read successfully -- every one of the 23 real failures was CHS.
       A reason with the wrong subject sends the next person to the wrong
       place, which is worse than no reason at all. */
    this.blame = new Map();
  }

  /** Should this source be attempted at all?
   *
   *  WHAT THE TRIP STOPS, AND WHAT IT MUST NOT.
   *
   *  The first version of this asked "did this source read cleanly LAST pass?"
   *  and was measured inert on run 91012844641: the previous pass had labelled
   *  every skipped source `broken`, so nobody qualified -- and a skipped source
   *  is not `live` either, so nobody would ever qualify again. It poisoned its
   *  own input, and `coopelev` and seven `michag` boards were starved a second
   *  time by the fix meant to protect them.
   *
   *  What separates `coopelev` from `chsagservices` is not last pass's verdict.
   *  It is EVIDENCE:
   *
   *    the operator spent the strikes   -> stop. We watched it return nothing.
   *    the operator has a failure streak-> stop. It has been failing for passes,
   *                                        and each attempt costs 45 seconds.
   *    anything else                    -> go. There is nothing against it, and
   *                                        the pass budget is the wall.
   *
   *  No separate reprieve counter: poll.mjs reads in failure-streak order, so an
   *  operator with no history is attempted BEFORE the trip can happen, and one
   *  with history is excluded here. Measured, a platform-wide outage decays from
   *  360s to about 90s a pass on its own as the streaks accumulate -- the budget
   *  and the evidence between them are the bound, and neither is a number I
   *  invented for this.
   *
   *  @param platform     the platform key the strikes are counted against
   *  @param operator     who this source belongs to, matched against the culprits
   *  @param priorFails   that operator's failure streak coming into this pass
   */
  allows(platform, operator = null, priorFails = 0) {
    if (!this.tripped.has(platform)) return true;
    /* No operator to judge by is no evidence of innocence. */
    if (operator == null) return false;
    if (this.blame.get(platform)?.has(operator)) return false;
    return !(priorFails > 0);
  }

  /** A page load failed. Returns true if this is the failure that trips it. */
  fail(platform, message, who = null) {
    if (!loadedNothing(message)) return false;      // a real site, a wrong call
    /* Already tripped: this was a load we let through on the evidence, and it
       failed. It is recorded against the operator by poll.mjs, which is what
       excludes it next pass. Never re-announce the trip. */
    if (this.tripped.has(platform)) return false;
    if (who) {
      const b = this.blame.get(platform) ?? new Set();
      b.add(who); this.blame.set(platform, b);
    }
    const n = (this.count.get(platform) ?? 0) + 1;
    this.count.set(platform, n);
    if (n >= this.limit) { this.tripped.add(platform); return true; }
    return false;
  }

  /** A page loaded. THE COUNT RESETS — the strikes must be CONSECUTIVE, or a
      platform with three scattered failures over a healthy hour gets switched
      off for no reason. A successful reprieved load resets the reprieve too:
      the platform is demonstrably serving somebody. */
  ok(platform) { this.count.set(platform, 0); }

  /** Who the strikes were spent on, for the trip message. */
  culprits(platform) { return [...(this.blame.get(platform) ?? [])]; }

  get down() { return [...this.tripped]; }
}

/* BACK OFF WHEN A PLATFORM SAYS NO, INSTEAD OF ASKING TWO HUNDRED TIMES.
 *
 * The plain-HTTP reads (AgriCharts among them) had no reaction to being
 * refused. A 403 or 429 was one more line in that source's problems, and the
 * next source on the same platform was asked straight away. If a host starts
 * refusing us, the polite and the cheap response are the same: stop for the
 * rest of this pass. The next pass, ten minutes on, tries again.
 *
 * DISTINCT HOSTS, NOT REPEATS. One elevator's site answering 403 is that
 * elevator. Several different hosts on one platform in a row is the platform
 * or our address. So the strikes count different hosts, in a row, and any
 * good page resets them. Only 403 and 429 count; a 404 or a 500 is a site
 * problem and says nothing about whether we are welcome. */
/* 401 joined 2026-12-22: "you may not" is a refusal however it is spelled. */
export const isRefusalStatus = (s) => s === 401 || s === 403 || s === 429;

export class Backoff {
  constructor({ strikes = 4 } = {}) {
    this.limit = strikes;
    this.hosts = new Map();      // platform -> Set of hosts refusing in a row
    this.tripped = new Set();
  }
  /** A page came back with `status`. Returns true if this trips the platform. */
  note(platform, status, host) {
    if (!isRefusalStatus(status) || this.tripped.has(platform)) return false;
    const h = this.hosts.get(platform) ?? new Set();
    h.add(String(host ?? ""));
    this.hosts.set(platform, h);
    if (h.size >= this.limit) { this.tripped.add(platform); return true; }
    return false;
  }
  /** A page loaded. The run of refusals is broken. */
  ok(platform) { if (!this.tripped.has(platform)) this.hosts.set(platform, new Set()); }
  blocked(platform) { return this.tripped.has(platform); }
  culprits(platform) { return [...(this.hosts.get(platform) ?? [])]; }
}

/* A PAGE THAT SHOWED A BOT CHECK, AND WHEN IT MAY BE ASKED AGAIN -- 2026-10-20.
 * See BOT_CHECK_BACKOFF_H in scripts/poll.mjs. `rows` are last pass's index
 * rows by id; the mark is per PAGE (the latest of its sources' botCheckAt),
 * because the page is what answered. */
export function botCheckMarks(sources, rows, pageKeyOf) {
  const marks = new Map();
  for (const s of sources) {
    const t = Date.parse(rows.get(s.id)?.botCheckAt ?? "");
    if (!Number.isFinite(t)) continue;
    const k = pageKeyOf(s);
    marks.set(k, Math.max(marks.get(k) ?? 0, t));
  }
  return marks;
}

/** True while a marked page is inside its backoff: not to be asked this pass. */
export function botCheckWaiting(marks, key, at, hours) {
  return marks.has(key) && at - marks.get(key) < hours * 3600_000;
}

/* A PAGE THAT SAID NO, AND WHEN IT MAY BE ASKED AGAIN -- 2026-10-27.
 *
 * The platform backoff above stops a platform for the pass when several hosts
 * refuse in a row. Nothing remembered ONE page that refused: a board answering
 * 403 or 429 was asked again ten minutes later, every pass, forever (Insight FS
 * had 1,437 fails by Oct 27). Asking a site that said no every ten minutes is
 * not polite and does not change the answer.
 *
 * So a page whose every answering address said 403 or 429 carries `holdUntil` on its
 * index rows and is not asked again before then: REFUSAL_HOLD_H hours, or for
 * a 429 what its Retry-After says, in full (at least 10 minutes, at most
 * MAX_RETRY_AFTER_H, a week). Then it is asked once; a page that answers clears it.
 * Inside one pass a 429 also holds that HOST for the rest of the pass (a rate
 * limit is the host's, not the page's); a 403 holds only the page, because a
 * shared API host (api.dtn.com) answers 403 for one site identifier and 200
 * for the rest. Nothing here retries faster, rotates an address or changes who
 * we say we are. Sig, Oct 27: a board behind a block is listed for him, not
 * worked around. */
export const REFUSAL_HOLD_H = 3;
/* A Retry-After is the host's own word on when to come back, so it is honoured in
   full (Dec 22, 2026; it was capped at 6 hours) up to a week, past which a header
   is more likely a mistake than a plan, and a person looks at it anyway. */
export const MAX_RETRY_AFTER_H = 7 * 24;
export const MIN_RETRY_AFTER_MS = 10 * 60_000;

/** Retry-After (seconds or an HTTP date) -> milliseconds from `now`, or null. */
export function retryAfterMs(header, now = Date.now()) {
  const v = String(header ?? "").trim();
  if (!v) return null;
  if (/^\d+$/.test(v)) return Number(v) * 1000;
  const t = Date.parse(v);
  return Number.isFinite(t) ? Math.max(0, t - now) : null;
}

/** When a page that answered `status` may be asked again, as an ISO string. */
export function holdUntilFor(status, retryAfter, now = Date.now(), holdH = REFUSAL_HOLD_H) {
  const ra = status === 429 ? retryAfterMs(retryAfter, now) : null;
  const ms = ra == null ? holdH * 3600_000
    : Math.min(MAX_RETRY_AFTER_H * 3600_000, Math.max(MIN_RETRY_AFTER_MS, ra));
  return new Date(now + ms).toISOString();
}

/** Last pass's holds, per PAGE (the latest of its sources' holdUntil). */
export function refusalHolds(sources, rows, pageKeyOf) {
  const holds = new Map();
  for (const s of sources) {
    const t = Date.parse(rows.get(s.id)?.holdUntil ?? "");
    if (!Number.isFinite(t)) continue;
    const k = pageKeyOf(s);
    holds.set(k, Math.max(holds.get(k) ?? 0, t));
  }
  return holds;
}

/** True while a held page is not to be asked. */
export function refusalWaiting(holds, key, at) {
  return holds.has(key) && at < holds.get(key);
}

/** Last pass's RATE-LIMIT holds, per HOST -- 2026-12-22. A 429 is the host's
 *  answer, not one page's (Landus: 51 boards on one host, each asked after the
 *  last one's 429). A row whose hold came from a 429 carries `holdHost`; every
 *  page on that host waits until the latest such stamp, as Retry-After said. */
export function hostHolds(rows) {
  const holds = new Map();
  for (const r of rows) {
    const t = Date.parse(r?.holdUntil ?? "");
    if (!r?.holdHost || !Number.isFinite(t)) continue;
    holds.set(r.holdHost, Math.max(holds.get(r.holdHost) ?? 0, t));
  }
  return holds;
}

/** Hosts that answered 429 this pass. A host is its name without a leading
 *  www (lib/hostgate.mjs gateKey), so a 429 from www.landus.ag holds
 *  landus.ag too: the twin is the same site (2026-12-23). */
const hostName = (h) => String(h ?? "").toLowerCase().replace(/^www\./, "");
export class HostHold {
  constructor() { this.hosts = new Map(); }
  hold(host, status) { if (status === 429) this.hosts.set(hostName(host), status); }
  held(host) { return this.hosts.has(hostName(host)); }
}

/* THREE NOES IN A ROW AND THE SOURCE IS TURNED OFF -- 2026-12-22.
 *
 * The hold above stops asking a page that refused us until a stamp, and then it
 * is asked again, once per hold, for ever: Five Star refused every read for
 * weeks before the owner paused it by hand, and Landus answered 429 to five
 * asks a pass, about 750 a day. A site that has said no three runs in a row has
 * answered. So a source whose page refused (401, 403 or 429 on every address,
 * or a bot check) on REFUSALS_TO_STOP attempted runs in a row is turned off: its
 * index row carries `offSince` (the day) and `offWhy` (the note), and the poll
 * does not ask it again. It stays listed: its manifest, its place and pin, and
 * its last good file (held and withdrawn on the usual rule) all stay.
 *
 * A run that was not attempted (a skip, a hold, not due) does not count either
 * way. Any answer that is not a refusal clears the count. Only a person turns a
 * source back on: `refusalsClearedOn: "YYYY-MM-DD"` in its manifest, on or after
 * the day it was turned off, asks it again once. */
export const REFUSALS_TO_STOP = 3;

/** The next refusal count: "refused" adds one, "answered" clears it, "skipped" carries it. */
export function nextRefusedRuns(prev, outcome) {
  const n = Number.isFinite(prev) ? prev : 0;
  if (outcome === "refused") return n + 1;
  if (outcome === "answered") return 0;
  return n;
}

/** The dated note a turned-off source carries. */
export function offNoteFor(runs, how, day) {
  return `turned off ${day}: it refused us ${runs} runs in a row (${how}). A refusal is a no, so it is not asked `
    + `again until a person clears it (refusalsClearedOn in its manifest). It stays listed with its place.`;
}

/** Is this source turned off, given last pass's row and its manifest? Returns { since, why } or null. */
export function turnedOff(row, source = {}) {
  const since = row?.offSince;
  if (!since) return null;
  /* A clearing counts once: an off written after it (`offClearedBy` names the
     clearing already used) needs a newer one. */
  const by = source?.refusalsClearedOn ?? "";
  const cleared = Date.parse(by);
  if (Number.isFinite(cleared) && cleared >= Date.parse(since) && by !== row.offClearedBy) return null;
  return { since, why: row.offWhy ?? `turned off ${since} after ${REFUSALS_TO_STOP} refusals in a row` };
}

/** Did a person clear this source's off since last pass? Then its count starts again from nothing. */
export const offCleared = (row, source = {}) => Boolean(row?.offSince) && !turnedOff(row, source);

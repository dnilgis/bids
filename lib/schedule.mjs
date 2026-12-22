/* TWO READS A TRADING DAY FOR EVERY BOARD. 2026-12-22.
 *
 * Owner, Dec 22: "I don't want to hammer anyone's site for basis, slow the
 * reading down." Every board, on any platform or on an elevator's own site, is
 * read at most twice a CBOT trading day:
 *
 *   09:00  morning, after the open settles       13:45  after the close (13:20)
 *
 * Central time, on CBOT session days only (lib/quotes.mjs cbotSessionDay: no
 * weekend, no exchange holiday). This replaces the Dec 21 rule (#63), which
 * read the commercial platforms four times a day and every other board on every
 * ten-minute pass, about 144 times a day.
 *
 * A pass reads a source when a slot has passed that the source has not been
 * asked since, and the slot is still inside READ_WINDOW_MIN. The window is long
 * on purpose: requests to one host go one at a time, ten seconds apart
 * (lib/hostgate.mjs), so a host serving many boards (AgriCharts, DTN, Bushel) is
 * read across several passes of the window instead of in a burst. A source not
 * reached in one pass is still due on the next. A pass that runs late, or a
 * runner outage, does not turn into a read at an hour nobody chose. One ask per
 * slot, whatever the answer: a refusal or a failure waits for the next slot.
 *
 * NOT ON THIS SCHEDULE, and why (each is ours or asked for, and none is a
 * third party's site being read on our clock):
 *   emmert-cash-bids  the partners' own feeds (Flash Grain, Big River), read
 *                     every ten minutes at their request (poll.yml, Sep 11)
 *   agsist-portal     elevators that post their own basis on agsist.com/post
 *   first-party       the same, by another route
 *   bunge-email       a file in this repository; no host is asked
 *
 * Between reads a source is not "skipped": nothing was attempted and nothing is
 * known to be wrong. poll.mjs leaves it out of the pass and carries its last
 * row (status and checkedAt as they were). How long that last price may stand
 * is the second half of this file, read by lib/freshness.mjs. */
import { centralParts, centralToUtc, centralDate } from "./central.mjs";
import { cbotSessionDay } from "./quotes.mjs";

/* The platforms OFF the schedule (see above). Every other platform is on it. */
export const UNSCHEDULED_PLATFORMS = Object.freeze(["emmert-cash-bids", "agsist-portal", "first-party", "bunge-email"]);
const UNSCHEDULED = new Set(UNSCHEDULED_PLATFORMS);
export const isScheduled = (platform) => Boolean(platform) && !UNSCHEDULED.has(String(platform));

/** The read slots, Central wall clock, in order. */
export const READ_SLOTS_CT = Object.freeze(["09:00", "13:45"]);

/* How long after a slot a pass may still make that slot's read: two hours.
   Requests to one host are ten seconds apart (lib/hostgate.mjs), and a pass has
   about six minutes, so a host serving many boards is read over several passes;
   Landus's 51 boards on one host take two. 120 minutes also covers a few
   dropped runs and ends long before the next slot (13:45 is 285 minutes after
   09:00). */
export const READ_WINDOW_MIN = 120;

/* How many slots in a row a source may miss before its last price is
   withdrawn. Two is one trading day of reads: a price read after the close
   stands overnight and over a weekend or a holiday until the next day's reads
   have both been tried and both failed. */
export const SLOTS_BEFORE_WITHDRAWAL = 2;

const ymdShift = (ymd, days) => new Date(Date.parse(`${ymd}T12:00:00Z`) + days * 864e5).toISOString().slice(0, 10);
const slotInstants = (ymd) => {
  const [y, m, d] = ymd.split("-").map(Number);
  return READ_SLOTS_CT.map((hm) => { const [H, M] = hm.split(":").map(Number); return centralToUtc(y, m, d, H, M); });
};

/** The `n` most recent slot instants (ms) at or before `nowMs`, newest first. */
export function slotsBefore(nowMs, n = 1) {
  const out = [];
  let ymd = centralDate(new Date(nowMs));
  for (let i = 0; i < 40 && out.length < n; i++, ymd = ymdShift(ymd, -1)) {
    if (!cbotSessionDay(ymd)) continue;
    for (const t of slotInstants(ymd).reverse()) if (t <= nowMs && out.length < n) out.push(t);
  }
  return out;
}

/** The first slot instant (ms) after `nowMs`. */
export function nextSlot(nowMs) {
  let ymd = centralDate(new Date(nowMs));
  for (let i = 0; i < 40; i++, ymd = ymdShift(ymd, 1)) {
    if (!cbotSessionDay(ymd)) continue;
    for (const t of slotInstants(ymd)) if (t > nowMs) return t;
  }
  return null;
}

/** Should this pass read a source on `platform`, last asked at `lastAskedMs`
 *  (a number, or null/undefined for never)? A platform off the schedule (see
 *  UNSCHEDULED_PLATFORMS) is always read. Pure: the clock is an argument. */
export function dueNow(platform, lastAskedMs, nowMs) {
  if (!isScheduled(platform)) return true;
  const [slot] = slotsBefore(nowMs, 1);
  if (slot === undefined) return false;
  if (nowMs - slot > READ_WINDOW_MIN * 60_000) return false;
  return !(Number.isFinite(lastAskedMs) && lastAskedMs >= slot);
}

/** The instant (ms) before which a scheduled source's price is withdrawn.
 *  Only slots whose read window has closed count (a slot still open may yet
 *  bring its read), and the line is the SLOTS_BEFORE_WITHDRAWAL-th of those,
 *  less five minutes of clock slack. */
export function scheduledLineMs(nowMs) {
  const s = slotsBefore(nowMs - READ_WINDOW_MIN * 60_000, SLOTS_BEFORE_WITHDRAWAL);
  if (s.length < SLOTS_BEFORE_WITHDRAWAL) return -Infinity;
  return s[SLOTS_BEFORE_WITHDRAWAL - 1] - 5 * 60_000;
}

/** Did a scheduled source miss its most recent slot? True once that slot's
 *  window has closed and nothing was read at or after it. */
export function missedLatestSlot(checkedAtMs, nowMs) {
  const [slot] = slotsBefore(nowMs, 1);
  if (slot === undefined) return false;
  if (nowMs - slot <= READ_WINDOW_MIN * 60_000) {
    /* Inside the window the read may still come: judge by the slot before. */
    const [, prev] = slotsBefore(nowMs, 2);
    return prev !== undefined && !(checkedAtMs >= prev - 5 * 60_000);
  }
  return !(checkedAtMs >= slot - 5 * 60_000);
}

/** Reads a day of one page on a platform, by the rule above (for reports). */
export const readsPerTradingDay = (platform) => (isScheduled(platform) ? READ_SLOTS_CT.length : null);

/* centralParts is re-exported for tests that build a Central clock. */
export { centralParts };

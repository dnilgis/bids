/* FOUR READS A TRADING DAY FOR THE COMMERCIAL PLATFORMS. 2026-12-21.
 *
 * Every enabled source used to be read on every pass, and a pass runs about
 * every ten minutes, all day, every day: about 150 reads a day of each page.
 * For a co-op's own site that is one small page and stays as it is. For the
 * commercial bid platforms (data vendors and hosted bid services) it was tens
 * of thousands of requests a day from one reader. The owner set their reads to
 * four a trading day: the open, mid-morning, midday and the close.
 *
 *   08:35  open        10:30  mid-morning
 *   12:30  midday      13:25  close (CBOT day trading ends at 13:20)
 *
 * Central time, on CBOT session days only (lib/quotes.mjs cbotSessionDay:
 * no weekend, no exchange holiday). A pass reads a scheduled source when a
 * slot has passed that the source has not been asked since, and the slot is
 * still inside READ_WINDOW_MIN: a pass that runs late, or a runner outage,
 * does not turn into a read at an hour nobody chose. One ask per slot, whatever
 * the answer: a refusal or a failure waits for the next slot, it is not
 * retried on the next pass.
 *
 * Between reads a source is not "skipped": nothing was attempted and nothing is
 * known to be wrong. poll.mjs leaves it out of the pass and carries its last
 * row (status and checkedAt as they were). How long that last price may stand
 * is the second half of this file, read by lib/freshness.mjs. */
import { centralParts, centralToUtc, centralDate } from "./central.mjs";
import { cbotSessionDay } from "./quotes.mjs";

/* The platforms on the four-read schedule: AgriCharts and its cash grid
   (Barchart), DTN, Bushel, StoneHedge (StoneX), Grain Discovery (graindesk),
   CIH, QT Market Center, The Andersons and Bunge. Co-ops' own sites are not
   here and keep the every-pass cadence. */
export const SCHEDULED_PLATFORMS = Object.freeze([
  "agricharts", "agricharts-cashgrid", "agricharts-cashgrid-browser",
  "dtn-cs", "bushel", "stonehedge", "graindesk", "cih", "qtmarket",
  "andersons", "bungeag",
]);
const SCHEDULED = new Set(SCHEDULED_PLATFORMS);
export const isScheduled = (platform) => SCHEDULED.has(String(platform ?? ""));

/** The read slots, Central wall clock, in order. */
export const READ_SLOTS_CT = Object.freeze(["08:35", "10:30", "12:30", "13:25"]);

/* How long after a slot a pass may still make that slot's read. Passes run
   every ten minutes, and a scheduled run can start late; 50 minutes covers a
   few dropped runs and still ends before the next slot (10:30 is 115 minutes
   after 08:35, and 13:25 is 55 after 12:30). */
export const READ_WINDOW_MIN = 50;

/* How many slots in a row a source may miss before its last price is
   withdrawn. Four is one trading day of reads: a price read at the close
   stands overnight and over a weekend or a holiday until the next day's reads
   have all been tried and all failed. */
export const SLOTS_BEFORE_WITHDRAWAL = 4;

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
 *  (a number, or null/undefined for never)? A platform off the schedule is
 *  always read. Pure: the clock is an argument. */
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

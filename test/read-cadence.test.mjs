/* TWO READS A TRADING DAY FOR EVERY BOARD (2026-12-22; replaces the Dec 21 four-read rule).
 * Owner, Dec 22: "I don't want to hammer anyone's site for basis, slow the reading down."
 * lib/schedule.mjs decides when a source is read; lib/freshness.mjs decides how
 * long its last price stands. Every clock here is an argument. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { UNSCHEDULED_PLATFORMS, READ_SLOTS_CT, READ_WINDOW_MIN, SLOTS_BEFORE_WITHDRAWAL, isScheduled, dueNow,
         slotsBefore, nextSlot, scheduledLineMs } from "../lib/schedule.mjs";
import { feedVerdict, stateOf, WITHDRAW_H } from "../lib/freshness.mjs";
import { PLATFORMS, stoppedOf, PLATFORM_STOPPED, transportOf, pasteOf } from "../lib/sources.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const T = (iso) => Date.parse(iso);
const iso = (ms) => new Date(ms).toISOString();

test("every board is on the schedule, on any platform or its own site; only the partner feeds and our own are off it", () => {
  assert.deepEqual([...UNSCHEDULED_PLATFORMS].sort(), ["agsist-portal", "bunge-email", "emmert-cash-bids", "first-party"]);
  for (const p of UNSCHEDULED_PLATFORMS) assert.ok(PLATFORMS.includes(p), `${p} is not a platform the loader knows`);
  for (const p of PLATFORMS.filter((x) => !UNSCHEDULED_PLATFORMS.includes(x)))
    assert.equal(isScheduled(p), true, `${p} must be read at most twice a trading day`);
  for (const p of ["cashbidssingle", "heartland", "nexus", "cpicoop", "landus", "aghost", "agricharts-cashgrid", "dtn-cs", "bushel"])
    assert.equal(isScheduled(p), true, p);
  assert.deepEqual(READ_SLOTS_CT, ["09:00", "13:45"]);
  assert.equal(SLOTS_BEFORE_WITHDRAWAL, 2, "one trading day of reads");
  assert.ok(READ_WINDOW_MIN >= 60 && READ_WINDOW_MIN < 285, "long enough to spread a host, ends before the next slot");
});

test("slots are Central wall clock on both sides of daylight saving", () => {
  /* Summer, CDT (UTC-5): 09:00 CT is 14:00Z. Winter, CST (UTC-6): 15:00Z; 13:45 CST is 19:45Z. */
  assert.equal(iso(slotsBefore(T("2026-07-15T14:05:00Z"), 1)[0]), "2026-07-15T14:00:00.000Z");
  assert.equal(iso(slotsBefore(T("2026-12-21T15:05:00Z"), 1)[0]), "2026-12-21T15:00:00.000Z");
  assert.equal(iso(nextSlot(T("2026-12-21T15:05:00Z"))), "2026-12-21T19:45:00.000Z");
});

test("two reads on a trading day, none on a weekend or a CBOT holiday, for an own site and a platform alike", () => {
  const day = (ymd, p) => {
    let n = 0, last = null;
    for (let t = T(`${ymd}T06:00:00Z`); t < T(`${ymd}T06:00:00Z`) + 864e5; t += 10 * 60_000)
      if (dueNow(p, last, t)) { n++; last = t; }
    return n;
  };
  for (const p of ["bushel", "cashbidssingle", "landus"]) {
    assert.equal(day("2026-12-21", p), 2, `${p} Monday`);
    assert.equal(day("2026-12-19", p), 0, `${p} Saturday`);
    assert.equal(day("2026-12-25", p), 0, `${p} Christmas, CBOT closed`);
  }
  /* The partners' own feeds keep every pass, as they asked. */
  assert.equal(dueNow("emmert-cash-bids", T("2026-12-19T12:00:00Z"), T("2026-12-19T12:10:00Z")), true);
});

test("one ask per slot, whatever the answer; a source not reached is still due later in the window; none after it", () => {
  const slot = T("2026-12-21T19:45:00Z");                         // 13:45 CST
  const morning = T("2026-12-21T15:03:00Z");
  assert.equal(dueNow("dtn-cs", morning, slot + 3 * 60_000), true, "first pass after the slot");
  assert.equal(dueNow("dtn-cs", slot + 3 * 60_000, slot + 13 * 60_000), false, "asked already: a refusal waits for the next slot");
  assert.equal(dueNow("dtn-cs", morning, slot + 60 * 60_000), true, "not reached on the first pass (the host gate), still due");
  assert.equal(dueNow("dtn-cs", morning, slot + (READ_WINDOW_MIN + 1) * 60_000), false,
    "a pass that runs late does not read at an hour nobody chose");
  assert.equal(dueNow("dtn-cs", undefined, slot + 60_000), true, "never asked: read at the slot");
});

test("A BID READ AFTER THE CLOSE IS NOT WITHDRAWN OVERNIGHT, OR OVER A WEEKEND", () => {
  const close = iso(T("2026-12-18T19:50:00Z"));                   // Friday 13:50 CST
  for (const now of ["2026-12-19T03:30:00Z", "2026-12-20T18:00:00Z", "2026-12-21T15:30:00Z", "2026-12-21T17:30:00Z"]) {
    const v = feedVerdict("ok", close, T(now), WITHDRAW_H, { platform: "cashbidssingle" });
    assert.equal(v.publish, true, `withdrawn at ${now}, ${v.ageH.toFixed(1)}h old`);
    assert.equal(v.stale, false);
  }
  /* Thursday's close stands through Christmas Friday to Monday's reads. */
  const thu = iso(T("2026-12-24T19:50:00Z"));
  assert.equal(feedVerdict("ok", thu, T("2026-12-28T15:30:00Z"), WITHDRAW_H, { platform: "bushel" }).publish, true);
});

test("and a whole trading day of reads that brought nothing newer does withdraw it", () => {
  const close = iso(T("2026-12-18T19:50:00Z"));
  /* Monday's 13:45 read window closes at 15:45 CST (21:45Z). */
  assert.equal(feedVerdict("ok", close, T("2026-12-21T21:40:00Z"), WITHDRAW_H, { platform: "bushel" }).publish, true);
  const v = feedVerdict("ok", close, T("2026-12-21T21:50:00Z"), WITHDRAW_H, { platform: "bushel" });
  assert.equal(v.publish, false);
  assert.match(v.why, /two scheduled reads/);
  /* The same price on a partner's own feed (every pass) is gone after the shared 14 hours. */
  assert.equal(feedVerdict("ok", close, T("2026-12-19T10:00:00Z"), WITHDRAW_H, { platform: "emmert-cash-bids" }).publish, false);
});

test("the scheduled line is never shorter than the shared fourteen hours", () => {
  /* A read at 13:50 Monday, judged at 03:00 Tuesday: inside 14h whatever the slots say. */
  const read = iso(T("2026-12-21T19:50:00Z"));
  assert.equal(feedVerdict("refused", read, T("2026-12-22T09:00:00Z"), WITHDRAW_H, { platform: "stonehedge" }).publish, true);
  assert.ok(scheduledLineMs(T("2026-12-22T09:00:00Z")) < T("2026-12-22T09:00:00Z") - 14 * 3.6e6);
});

test("a pasted board keeps its own seven-day line on any platform", () => {
  const v = feedVerdict("ok", iso(T("2026-12-14T15:00:00Z")), T("2026-12-19T15:00:00Z"), WITHDRAW_H,
    { pasted: true, platform: "bushel" });
  assert.equal(v.publish, true);
});

test("the status board: live overnight, late after a missed slot, down past the line", () => {
  const row = (checkedAt, health = "live", platform = "dtn-cs") => ({ platform, health, checkedAt });
  const close = iso(T("2026-12-18T19:50:00Z"));
  assert.equal(stateOf(row(close), T("2026-12-19T03:00:00Z")), "live", "Friday night");
  assert.equal(stateOf(row(close), T("2026-12-21T15:30:00Z")), "live", "Monday 09:30, the morning read may still come");
  assert.equal(stateOf(row(close), T("2026-12-21T17:30:00Z")), "late", "Monday 11:30, the morning read never came");
  assert.equal(stateOf(row(close), T("2026-12-21T21:50:00Z")), "down", "a whole day of reads missed");
  assert.equal(stateOf(row(close, "refused"), T("2026-12-19T03:00:00Z")), "late", "a refused read holds, and says so");
  assert.equal(stateOf(row(close, "live", "cashbidssingle"), T("2026-12-19T03:00:00Z")), "live", "an own site is on the schedule too");
  /* A partner feed read at the same moment is late after six hours, as before. */
  assert.equal(stateOf(row(close, "live", "emmert-cash-bids"), T("2026-12-19T03:00:00Z")), "late");
});

test("poll.mjs reads a scheduled source only when it is due, and carries the rest untouched", () => {
  const src = readFileSync(join(ROOT, "scripts/poll.mjs"), "utf8");
  assert.match(src, /import \{ dueNow, isScheduled, nextSlot \} from "\.\.\/lib\/schedule\.mjs";/);
  assert.match(src, /const scheduleApplies = !only && !fixtures\.size && process\.env\.READ_ALL !== "1";/);
  assert.match(src, /!dueNow\(s\.platform, prevSeen\.get\(s\.id\), scheduleNowMs\)/);
  assert.match(src, /const lanes = planLanes\(toRead, \{ transportOf \}\);/);
  /* withCarried walks todo, not toRead, so a source left out keeps its row. */
  assert.match(src, /function withCarried\(rows\) \{[\s\S]{0,200}for \(const s of todo\)/);
  assert.match(src, /notDue\.has\(s\.id\) \? \{ notDue: true \} : \{\}/);
  const merge = readFileSync(join(ROOT, "scripts/merge_bids.mjs"), "utf8");
  assert.match(merge, /\{ pasted, platform: \(files\.get\(id\) \?\? s\)\.platform \?\? s\.platform \?\? null \}/,
    "the merge does not hold scheduled sources to the scheduled line");
  const dir = readFileSync(join(ROOT, "scripts/build_directory.mjs"), "utf8");
  assert.match(dir, /platform: s\.platform \?\? l\.platform/, "the map would show a scheduled board down every night");
});

test("NEW Cooperative, Five Star and gradable.com are not asked at all; NEW Cooperative's pasted board still counts", () => {
  assert.deepEqual(Object.keys(PLATFORM_STOPPED).sort(), ["fivestar", "gradable", "newcoop"]);
  assert.match(stoppedOf("newcoop"), /bot check/);
  assert.match(stoppedOf("fivestar"), /refused every read/);
  assert.match(stoppedOf("gradable"), /stopped reading every board on gradable\.com/);
  assert.equal(stoppedOf("bushel"), null);
  assert.ok(pasteOf("newcoop"), "the hand-pasted NEW Cooperative board is the one way its prices still arrive");
  const src = readFileSync(join(ROOT, "scripts/poll.mjs"), "utf8");
  const gate = src.indexOf("const stopped = stoppedOf(s.platform);");
  assert.ok(gate > 0 && gate < src.indexOf("if (botCheckWaiting(key))"),
    "the stop must come before any request, including the three-hourly bot-check retry");
  assert.ok(gate < src.indexOf("const pace = paceOf(s.platform);"));
});

test("Landus: a plain request, no browser, and a 429 is a no", () => {
  assert.equal(transportOf("landus"), "fetch");
  for (const f of readdirSync(join(ROOT, "sources")).filter((n) => n.startsWith("landus-")))
    assert.equal(JSON.parse(readFileSync(join(ROOT, "sources", f), "utf8")).browserPage, undefined, f);
});

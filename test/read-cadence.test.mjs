/* FOUR READS A TRADING DAY FOR THE COMMERCIAL PLATFORMS (2026-12-21).
 * lib/schedule.mjs decides when a scheduled source is read; lib/freshness.mjs
 * decides how long its last price stands. Every clock here is an argument. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { SCHEDULED_PLATFORMS, READ_SLOTS_CT, READ_WINDOW_MIN, isScheduled, dueNow, slotsBefore, nextSlot,
         scheduledLineMs } from "../lib/schedule.mjs";
import { feedVerdict, stateOf, WITHDRAW_H } from "../lib/freshness.mjs";
import { PLATFORMS, stoppedOf, PLATFORM_STOPPED, transportOf, pasteOf } from "../lib/sources.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const T = (iso) => Date.parse(iso);
const iso = (ms) => new Date(ms).toISOString();

test("the schedule names the commercial platforms and only those", () => {
  assert.deepEqual([...SCHEDULED_PLATFORMS].sort(), ["agricharts", "agricharts-cashgrid", "agricharts-cashgrid-browser",
    "andersons", "bungeag", "bushel", "cih", "dtn-cs", "graindesk", "qtmarket", "stonehedge"]);
  for (const p of SCHEDULED_PLATFORMS) assert.ok(PLATFORMS.includes(p), `${p} is not a platform the loader knows`);
  for (const p of ["cashbidssingle", "heartland", "nexus", "cpicoop", "landus", "emmert-cash-bids", "aghost"])
    assert.equal(isScheduled(p), false, `${p} is a co-op's own site and keeps the every-pass cadence`);
  assert.deepEqual(READ_SLOTS_CT, ["08:35", "10:30", "12:30", "13:25"]);
});

test("slots are Central wall clock on both sides of daylight saving", () => {
  /* Summer, CDT (UTC-5): 08:35 CT is 13:35Z. Winter, CST (UTC-6): 14:35Z. */
  assert.equal(iso(slotsBefore(T("2026-07-15T13:40:00Z"), 1)[0]), "2026-07-15T13:35:00.000Z");
  assert.equal(iso(slotsBefore(T("2026-12-21T14:40:00Z"), 1)[0]), "2026-12-21T14:35:00.000Z");
  assert.equal(iso(nextSlot(T("2026-12-21T14:40:00Z"))), "2026-12-21T16:30:00.000Z");
});

test("four reads on a trading day, none on a weekend or a CBOT holiday", () => {
  const day = (ymd) => {
    let n = 0, last = null;
    for (let t = T(`${ymd}T06:00:00Z`); t < T(`${ymd}T06:00:00Z`) + 864e5; t += 10 * 60_000)
      if (dueNow("bushel", last, t)) { n++; last = t; }
    return n;
  };
  assert.equal(day("2026-12-21"), 4, "Monday");
  assert.equal(day("2026-12-19"), 0, "Saturday");
  assert.equal(day("2026-12-25"), 0, "Christmas, CBOT closed");
  /* A co-op's own site is read on every pass, as before. */
  assert.equal(dueNow("cashbidssingle", T("2026-12-19T12:00:00Z"), T("2026-12-19T12:10:00Z")), true);
});

test("one ask per slot, whatever the answer, and none after the window closes", () => {
  const slot = T("2026-12-21T16:30:00Z");                         // 10:30 CST
  assert.equal(dueNow("dtn-cs", T("2026-12-21T14:43:00Z"), slot + 3 * 60_000), true, "first pass after the slot");
  assert.equal(dueNow("dtn-cs", slot + 3 * 60_000, slot + 13 * 60_000), false, "asked already: a refusal waits for the next slot");
  assert.equal(dueNow("dtn-cs", T("2026-12-21T14:43:00Z"), slot + (READ_WINDOW_MIN + 1) * 60_000), false,
    "a pass that runs late does not read at an hour nobody chose");
  assert.equal(dueNow("dtn-cs", undefined, slot + 60_000), true, "never asked: read at the slot");
});

test("A BID READ AT THE CLOSE IS NOT WITHDRAWN OVERNIGHT, OR OVER A WEEKEND", () => {
  const close = iso(T("2026-12-18T19:26:00Z"));                   // Friday 13:26 CST
  for (const now of ["2026-12-19T03:30:00Z", "2026-12-20T18:00:00Z", "2026-12-21T14:30:00Z", "2026-12-21T16:00:00Z"]) {
    const v = feedVerdict("ok", close, T(now), WITHDRAW_H, { platform: "agricharts-cashgrid" });
    assert.equal(v.publish, true, `withdrawn at ${now}, ${v.ageH.toFixed(1)}h old`);
    assert.equal(v.stale, false);
  }
  /* Thursday's close stands through Christmas Friday to Monday's reads. */
  const thu = iso(T("2026-12-24T19:26:00Z"));
  assert.equal(feedVerdict("ok", thu, T("2026-12-28T15:00:00Z"), WITHDRAW_H, { platform: "bushel" }).publish, true);
});

test("and a whole trading day of reads that brought nothing newer does withdraw it", () => {
  const close = iso(T("2026-12-18T19:26:00Z"));
  /* Monday's 13:25 read window closes at 14:15 CST (20:15Z). */
  assert.equal(feedVerdict("ok", close, T("2026-12-21T20:10:00Z"), WITHDRAW_H, { platform: "bushel" }).publish, true);
  const v = feedVerdict("ok", close, T("2026-12-21T20:20:00Z"), WITHDRAW_H, { platform: "bushel" });
  assert.equal(v.publish, false);
  assert.match(v.why, /four scheduled reads/);
  /* The same price on a co-op's own site is gone after the shared 14 hours. */
  assert.equal(feedVerdict("ok", close, T("2026-12-19T09:30:00Z"), WITHDRAW_H, { platform: "cashbidssingle" }).publish, false);
});

test("the scheduled line is never shorter than the shared fourteen hours", () => {
  /* A read at 13:40 Monday, judged at 03:00 Tuesday: inside 14h whatever the slots say. */
  const read = iso(T("2026-12-21T19:40:00Z"));
  assert.equal(feedVerdict("refused", read, T("2026-12-22T09:00:00Z"), WITHDRAW_H, { platform: "stonehedge" }).publish, true);
  assert.ok(scheduledLineMs(T("2026-12-22T09:00:00Z")) < T("2026-12-22T09:00:00Z") - 14 * 3.6e6);
});

test("a pasted board keeps its own seven-day line on any platform", () => {
  const v = feedVerdict("ok", iso(T("2026-12-14T15:00:00Z")), T("2026-12-19T15:00:00Z"), WITHDRAW_H,
    { pasted: true, platform: "bushel" });
  assert.equal(v.publish, true);
});

test("the status board: live overnight, late after a missed slot, down past the line", () => {
  const row = (checkedAt, health = "live") => ({ platform: "dtn-cs", health, checkedAt });
  const close = iso(T("2026-12-18T19:26:00Z"));
  assert.equal(stateOf(row(close), T("2026-12-19T03:00:00Z")), "live", "Friday night");
  assert.equal(stateOf(row(close), T("2026-12-21T14:40:00Z")), "live", "Monday 08:40, the open read may still come");
  assert.equal(stateOf(row(close), T("2026-12-21T15:40:00Z")), "late", "Monday 09:40, the open read never came");
  assert.equal(stateOf(row(close), T("2026-12-21T20:20:00Z")), "down", "a whole day of reads missed");
  assert.equal(stateOf(row(close, "refused"), T("2026-12-19T03:00:00Z")), "late", "a refused read holds, and says so");
  /* A co-op read at the same moment is late after six hours, as before. */
  assert.equal(stateOf({ ...row(close), platform: "cashbidssingle" }, T("2026-12-19T03:00:00Z")), "late");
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

test("NEW Cooperative and Five Star are not asked at all; NEW Cooperative's pasted board still counts", () => {
  assert.deepEqual(Object.keys(PLATFORM_STOPPED).sort(), ["fivestar", "newcoop"]);
  assert.match(stoppedOf("newcoop"), /bot check/);
  assert.match(stoppedOf("fivestar"), /refused every read/);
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

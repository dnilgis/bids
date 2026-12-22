/* A BOARD THAT ANSWERS 403 OR 429 IS ASKED AGAIN IN HOURS, NOT EVERY PASS -- 2026-10-27.
 *
 * The real case: Insight FS (2 sources on api.dtn.com) has answered 403 "The
 * site identifier pro..." on every pass, 1,437 consecutive fails by
 * data/index.json 2026-10-27T01:10Z, which is a request every ten minutes to a
 * site that has said no. Nothing here gets past a block; the tests pin that a
 * refusal STOPS the asking, that a shared host is not held for one site's 403,
 * and that a page that answers clears the hold.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, symlinkSync, copyFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawn } from "node:child_process";
import { retryAfterMs, holdUntilFor, refusalHolds, refusalWaiting, HostHold, REFUSAL_HOLD_H, MAX_RETRY_AFTER_H, isSkip, Skipped,
         nextRefusedRuns, offNoteFor, turnedOff, REFUSALS_TO_STOP, isRefusalStatus } from "../lib/breaker.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const poll = readFileSync(join(ROOT, "scripts/poll.mjs"), "utf8");

test("Retry-After is read as seconds or a date, and the hold is clamped to 10 minutes .. MAX_RETRY_AFTER_H", () => {
  const now = Date.parse("2026-10-27T01:00:00Z");
  assert.equal(retryAfterMs("120", now), 120_000);
  assert.equal(retryAfterMs("Tue, 27 Oct 2026 02:00:00 GMT", now), 3600_000);
  assert.equal(retryAfterMs("", now), null);
  assert.equal(retryAfterMs("soon", now), null);
  assert.equal(holdUntilFor(429, "120", now), "2026-10-27T01:10:00.000Z", "never sooner than 10 minutes");
  assert.equal(holdUntilFor(429, "7200", now), "2026-10-27T03:00:00.000Z");
  /* honoured in full past the old 6-hour cap, up to a week */
  assert.equal(MAX_RETRY_AFTER_H, 168);
  assert.equal(holdUntilFor(429, String(99 * 3600), now), new Date(now + 99 * 3600_000).toISOString(), "99 hours is 99 hours");
  assert.equal(holdUntilFor(429, String(6 * 3600 + 60), now), new Date(now + (6 * 3600 + 60) * 1000).toISOString(), "no 6-hour ceiling");
  assert.equal(holdUntilFor(429, "Sat, 31 Oct 2026 01:00:00 GMT", now), "2026-10-31T01:00:00.000Z", "a date four days out is kept");
  assert.equal(holdUntilFor(429, String(30 * 24 * 3600), now), new Date(now + 168 * 3600_000).toISOString(), "past a week, a week");
  assert.equal(holdUntilFor(403, "60", now), new Date(now + REFUSAL_HOLD_H * 3600_000).toISOString(), "a 403's Retry-After is not a promise");
  assert.equal(holdUntilFor(429, null, now), new Date(now + REFUSAL_HOLD_H * 3600_000).toISOString());
});

test("holds are per page from last pass's rows, and end at their stamp", () => {
  const key = (s) => `|${s.url}`;
  const srcs = [{ id: "insightfs-a", url: "https://api.dtn.com/x" }, { id: "insightfs-b", url: "https://api.dtn.com/x" }, { id: "other", url: "https://api.dtn.com/y" }];
  const rows = new Map([["insightfs-a", { holdUntil: "2026-10-27T04:00:00Z" }], ["insightfs-b", { holdUntil: "2026-10-27T03:00:00Z" }], ["other", {}]]);
  const h = refusalHolds(srcs, rows, key);
  assert.equal(h.size, 1, "the page that did not refuse is not held, though it is on the same host");
  assert.equal(refusalWaiting(h, "|https://api.dtn.com/x", Date.parse("2026-10-27T03:30:00Z")), true, "the latest stamp of the page wins");
  assert.equal(refusalWaiting(h, "|https://api.dtn.com/x", Date.parse("2026-10-27T04:00:00Z")), false);
  assert.equal(refusalWaiting(h, "|https://api.dtn.com/y", Date.parse("2026-10-27T03:30:00Z")), false);
  const hh = new HostHold();
  hh.hold("api.dtn.com", 403);
  assert.equal(hh.held("api.dtn.com"), false, "a 403 does not hold a shared host");
  hh.hold("www.landus.ag", 429);
  assert.equal(hh.held("www.landus.ag"), true, "a 429 is the host's rate limit and holds it for the pass");
});

test("the poller checks the hold before the page cache, skips (streak untouched), stamps on refusal and clears on a read", () => {
  const gp = poll.indexOf("async function getPage(s)");
  const held = poll.indexOf("if (refusalWaiting(key))", gp);
  assert.ok(held > gp && held < poll.indexOf("if (pages.has(key)) return pages.get(key);", gp));
  assert.match(poll, /\{ refusalHeld: true, carry: "held" \}\);/);
  assert.match(poll, /if \(e\?\.refusalHold\) r\.holdUntil = e\.refusalHold;/);
  assert.match(poll, /if \(!pasted\) delete r\.holdUntil;/);
  assert.match(poll, /\.\.\.\(prevRow\.get\(s\.id\)\?\.holdUntil \? \{ holdUntil: prevRow\.get\(s\.id\)\.holdUntil \} : \{\}\)/);
  assert.match(poll, /!botCheckWaiting\(k, reprieveAt\) && !refusalWaiting\(k, reprieveAt\)/, "the reprieve does not ask a held page");
  assert.equal(isSkip(Object.assign(new Skipped("not asked this pass"), { refusalHeld: true })), true);
  /* nothing changes who we say we are or retries faster on a refusal */
  const i = poll.indexOf("let refusals = 0, refusal = null");
  const block = poll.slice(i, poll.indexOf("pages.set(key, p);", i));
  assert.doesNotMatch(block, /User-Agent|setTimeout|retry\(/i);
});

/* ---- end to end: two passes against a board that answers 403, then 200 ---- */
function runPoll(T) {
  return new Promise((res) => {
    /* READ_ALL=1: every source is asked whatever the clock (lib/schedule.mjs), so the
       hold, not the two-a-day schedule, is what this measures. */
    const c = spawn(process.execPath, ["scripts/poll.mjs"], { cwd: T, env: { ...process.env, BOT_CHECK_BACKOFF_H: "3", READ_ALL: "1" } });
    let out = "";
    c.stdout.on("data", (d) => { out += d; }); c.stderr.on("data", (d) => { out += d; });
    const t = setTimeout(() => c.kill("SIGKILL"), 100000);
    c.on("close", (code) => { clearTimeout(t); res({ code, out }); });
  });
}

test("poll.mjs end to end: a 403 board is held after one ask, not asked on the next pass, and a held row carries the stamp",
  { timeout: 240000 }, async () => {
  let status = 403;
  const seen = [];
  const srv = createServer((req, res) => {
    seen.push(req.url);
    res.writeHead(status, { "content-type": "text/html" });
    res.end(status === 403 ? "<html><body>Forbidden</body></html>" : "<html><body>no board here</body></html>".padEnd(800, " "));
  });
  const port = await new Promise((r) => srv.listen(0, "127.0.0.1", () => r(srv.address().port)));
  const T = mkdtempSync(join(tmpdir(), "refusal-hold-"));
  try {
    for (const d of ["scripts", "sources", "data"]) mkdirSync(join(T, d));
    copyFileSync(join(ROOT, "scripts/poll.mjs"), join(T, "scripts/poll.mjs"));
    symlinkSync(join(ROOT, "lib"), join(T, "lib"));
    if (existsSync(join(ROOT, "package.json"))) copyFileSync(join(ROOT, "package.json"), join(T, "package.json"));
    const m = JSON.parse(readFileSync(join(ROOT, "sources/adellcoop-adell.json"), "utf8"));
    m.url = `http://127.0.0.1:${port}/cashbidssingle-1`;
    delete m.altUrls;
    writeFileSync(join(T, "sources", `${m.id}.json`), JSON.stringify(m, null, 2));

    const p1 = await runPoll(T);
    const row1 = JSON.parse(readFileSync(join(T, "data/index.json"), "utf8")).sources.find((x) => x.id === m.id);
    assert.ok(row1, p1.out.slice(-1500));
    assert.equal(seen.length, 1, `asked once: ${seen.join(", ")}`);
    assert.match(row1.error, /HTTP 403/);
    const until = Date.parse(row1.holdUntil);
    assert.ok(Number.isFinite(until) && until - Date.now() > 2.5 * 3600_000, `held about ${REFUSAL_HOLD_H} hours: ${row1.holdUntil}`);

    const p2 = await runPoll(T);
    const row2 = JSON.parse(readFileSync(join(T, "data/index.json"), "utf8")).sources.find((x) => x.id === m.id);
    assert.equal(seen.length, 1, "the held page was not asked again on the next pass");
    /* not asked, so its last row is carried as it stands (status, error, read time), labelled held */
    assert.equal(row2.status, row1.status, p2.out.slice(-1500));
    assert.equal(row2.notAsked, "held");
    assert.equal(row2.carried, true);
    assert.equal(row2.error, row1.error);
    assert.equal(row2.checkedAt, row1.checkedAt);
    assert.match(p2.out, /carry +adellcoop-adell +not asked this pass: .* answered 403 or 429/);
    assert.equal(row2.holdUntil, row1.holdUntil, "the stamp rides on the skipped row");
    assert.equal(row2.fails, row1.fails, "a held skip is not counted against the board");

    /* the hold ends: the page answers something else, and the stamp is gone */
    const idx = JSON.parse(readFileSync(join(T, "data/index.json"), "utf8"));
    idx.sources.find((x) => x.id === m.id).holdUntil = new Date(Date.now() - 60_000).toISOString();
    writeFileSync(join(T, "data/index.json"), JSON.stringify(idx));
    status = 200;
    await runPoll(T);
    const row3 = JSON.parse(readFileSync(join(T, "data/index.json"), "utf8")).sources.find((x) => x.id === m.id);
    assert.equal(seen.length, 2, "asked again once the hold ran out");
    assert.equal(row3.holdUntil, undefined, "a page that answered other than 403/429 carries no hold");
  } finally { srv.close(); }
});

/* ---- THREE NOES IN A ROW TURN A SOURCE OFF -- 2026-12-22 ------------------
 * Five Star refused every read for weeks and Landus answered 429 to about 750
 * asks a day, each asked again after every hold. Three attempted runs that
 * refused in a row turn the source off with a dated note; it stays listed and is
 * not asked again until its manifest says a person cleared it. */
test("poll.mjs end to end: the third refusal in a row turns the source off, and only a person turns it back on",
  { timeout: 300000 }, async () => {
  const seen = [];
  const srv = createServer((req, res) => {
    seen.push(req.url);
    res.writeHead(403, { "content-type": "text/html" });
    res.end("<html><body>Forbidden</body></html>");
  });
  const port = await new Promise((r) => srv.listen(0, "127.0.0.1", () => r(srv.address().port)));
  const T = mkdtempSync(join(tmpdir(), "refusal-off-"));
  const rowOf = () => JSON.parse(readFileSync(join(T, "data/index.json"), "utf8")).sources.find((x) => x.id === m.id);
  const unhold = () => {
    const idx = JSON.parse(readFileSync(join(T, "data/index.json"), "utf8"));
    idx.sources.find((x) => x.id === m.id).holdUntil = new Date(Date.now() - 60_000).toISOString();
    writeFileSync(join(T, "data/index.json"), JSON.stringify(idx));
  };
  let m;
  try {
    for (const d of ["scripts", "sources", "data"]) mkdirSync(join(T, d));
    copyFileSync(join(ROOT, "scripts/poll.mjs"), join(T, "scripts/poll.mjs"));
    symlinkSync(join(ROOT, "lib"), join(T, "lib"));
    if (existsSync(join(ROOT, "package.json"))) copyFileSync(join(ROOT, "package.json"), join(T, "package.json"));
    m = JSON.parse(readFileSync(join(ROOT, "sources/adellcoop-adell.json"), "utf8"));
    m.url = `http://127.0.0.1:${port}/cashbidssingle-1`;
    delete m.altUrls;
    writeFileSync(join(T, "sources", `${m.id}.json`), JSON.stringify(m, null, 2));

    for (const n of [1, 2]) {
      await runPoll(T);
      const r = rowOf();
      assert.equal(seen.length, n);
      assert.equal(r.refusedRuns, n, `refusal ${n} counted`);
      assert.equal(r.offSince, undefined, `not off after ${n}`);
      unhold();
    }
    const p3 = await runPoll(T);
    const r3 = rowOf();
    assert.equal(seen.length, 3);
    assert.equal(r3.refusedRuns, 3);
    assert.match(r3.offSince ?? "", /^\d{4}-\d\d-\d\d$/, p3.out.slice(-1500));
    assert.match(r3.offWhy, /^turned off \d{4}-\d\d-\d\d: it refused us 3 runs in a row \(HTTP 403\)/);
    assert.match(p3.out, /turned off/);
    assert.equal(REFUSALS_TO_STOP, 3);

    /* the hold runs out, and still nobody asks: it is off, and it stays listed */
    unhold();
    const p4 = await runPoll(T);
    const r4 = rowOf();
    assert.equal(seen.length, 3, "a source that is off was asked again");
    assert.ok(r4, "a source that is off fell out of the index: never drop a place");
    assert.equal(r4.status, r3.status, p4.out.slice(-1500));
    assert.equal(r4.notAsked, "turned off");
    assert.match(p4.out, /not asked: turned off/);
    assert.equal(r4.offSince, r3.offSince, "the day it was turned off rides on the row");
    assert.equal(r4.lat, m.lat ?? r4.lat);

    /* a person clears it in the manifest: asked once more */
    m.refusalsClearedOn = r3.offSince;
    writeFileSync(join(T, "sources", `${m.id}.json`), JSON.stringify(m, null, 2));
    unhold();
    await runPoll(T);
    assert.equal(seen.length, 4, "cleared by a person, it is asked again");
    const r5 = rowOf();
    assert.equal(r5.refusedRuns, 1, "the count starts again from nothing after a clearing");
    assert.equal(r5.offSince, undefined, "and it is not off until it earns another three");
    /* the same clearing does not clear the next off: two more refusals and it is off again, for good */
    for (const n of [5, 6]) { unhold(); await runPoll(T); assert.equal(seen.length, n); }
    assert.equal(rowOf().refusedRuns, 3);
    assert.ok(rowOf().offSince, "off again after three more");
    unhold();
    await runPoll(T);
    assert.equal(seen.length, 6, "the clearing already used does not turn it back on");
  } finally { srv.close(); }
});

test("the refusal count: a refusal adds, an answer clears, a skip carries; the note is dated", () => {
  assert.equal(nextRefusedRuns(undefined, "refused"), 1);
  assert.equal(nextRefusedRuns(2, "refused"), 3);
  assert.equal(nextRefusedRuns(2, "skipped"), 2);
  assert.equal(nextRefusedRuns(2, "answered"), 0);
  assert.match(offNoteFor(3, "HTTP 429", "2026-12-22"), /^turned off 2026-12-22: it refused us 3 runs in a row \(HTTP 429\)\. A refusal is a no/);
  assert.equal(turnedOff({}), null);
  assert.deepEqual(turnedOff({ offSince: "2026-12-22", offWhy: "x" }), { since: "2026-12-22", why: "x" });
  assert.equal(turnedOff({ offSince: "2026-12-22", offWhy: "x" }, { refusalsClearedOn: "2026-12-22" }), null);
  assert.ok(turnedOff({ offSince: "2026-12-22", offWhy: "x" }, { refusalsClearedOn: "2026-12-21" }), "an older clearing does not clear a newer off");
  assert.ok(turnedOff({ offSince: "2026-12-22", offWhy: "x", offClearedBy: "2026-12-22" }, { refusalsClearedOn: "2026-12-22" }),
    "a clearing counts once");
  for (const s of [401, 403, 429]) assert.equal(isRefusalStatus(s), true, String(s));
  for (const s of [404, 500, 200]) assert.equal(isRefusalStatus(s), false, String(s));
});

/* A 429 IS THE HOST'S ANSWER, AND IT LASTS AS LONG AS RETRY-AFTER SAYS -- 2026-12-22.
 * Landus: 51 boards on one host, each asked after the previous one's 429. */
test("poll.mjs end to end: a 429 with Retry-After holds every board on that host on the next pass", { timeout: 240000 }, async () => {
  const seen = [];
  const srv = createServer((req, res) => {
    seen.push(req.url);
    res.writeHead(429, { "content-type": "text/html", "retry-after": "7200" });
    res.end("<html><body>Too many requests</body></html>");
  });
  const port = await new Promise((r) => srv.listen(0, "127.0.0.1", () => r(srv.address().port)));
  const T = mkdtempSync(join(tmpdir(), "host-hold-"));
  try {
    for (const d of ["scripts", "sources", "data"]) mkdirSync(join(T, d));
    copyFileSync(join(ROOT, "scripts/poll.mjs"), join(T, "scripts/poll.mjs"));
    symlinkSync(join(ROOT, "lib"), join(T, "lib"));
    if (existsSync(join(ROOT, "package.json"))) copyFileSync(join(ROOT, "package.json"), join(T, "package.json"));
    const base = JSON.parse(readFileSync(join(ROOT, "sources/adellcoop-adell.json"), "utf8"));
    delete base.altUrls;
    const a = { ...base, url: `http://127.0.0.1:${port}/board-a` };
    writeFileSync(join(T, "sources", `${a.id}.json`), JSON.stringify(a, null, 2));
    await runPoll(T);
    assert.equal(seen.length, 1);
    const row = JSON.parse(readFileSync(join(T, "data/index.json"), "utf8")).sources.find((x) => x.id === a.id);
    assert.equal(row.holdHost, "127.0.0.1");
    assert.ok(Date.parse(row.holdUntil) - Date.now() > 1.9 * 3600_000, "held as long as Retry-After said");
    /* a second board on the same host, never asked before, is not asked either */
    const b = { ...base, id: "adellcoop-second", url: `http://127.0.0.1:${port}/board-b` };
    writeFileSync(join(T, "sources", `${b.id}.json`), JSON.stringify(b, null, 2));
    const p2 = await runPoll(T);
    assert.equal(seen.length, 1, `the host's other board was asked inside its Retry-After: ${seen.join(", ")}`);
    const rb = JSON.parse(readFileSync(join(T, "data/index.json"), "utf8")).sources.find((x) => x.id === b.id);
    assert.match(rb?.error ?? "", /answered 429 .* every board on that host waits/, p2.out.slice(-1500));
    /* not asked: no stamp of its own, and no refusal counted */
    assert.equal(rb.holdUntil, undefined);
    assert.equal(rb.holdHost, undefined);
    assert.equal(rb.refusedRuns, undefined);
  } finally { srv.close(); }
});

/* A RED RUN MEANS OUR CODE BROKE, NOT THAT A PARTNER WAS DOWN -- 2026-12-22.
 * Outside the two read slots a pass asks only the partner feeds (or nothing). */
function runPollEnv(T, env) {
  return new Promise((res) => {
    const c = spawn(process.execPath, ["scripts/poll.mjs"], { cwd: T, env: { ...process.env, READ_ALL: "", ...env } });
    let out = "";
    c.stdout.on("data", (d) => { out += d; }); c.stderr.on("data", (d) => { out += d; });
    const t = setTimeout(() => c.kill("SIGKILL"), 100000);
    c.on("close", (code) => { clearTimeout(t); res({ code, out }); });
  });
}
function scratch(port, manifests) {
  const T = mkdtempSync(join(tmpdir(), "poll-quiet-"));
  for (const d of ["scripts", "sources", "data"]) mkdirSync(join(T, d));
  copyFileSync(join(ROOT, "scripts/poll.mjs"), join(T, "scripts/poll.mjs"));
  symlinkSync(join(ROOT, "lib"), join(T, "lib"));
  if (existsSync(join(ROOT, "package.json"))) copyFileSync(join(ROOT, "package.json"), join(T, "package.json"));
  for (const m of manifests) writeFileSync(join(T, "sources", `${m.id}.json`), JSON.stringify(m, null, 2));
  return T;
}

test("poll.mjs: only partner feeds due and all of them down, or nothing due, is a warning and exit 0; five boards all broken is still red",
  { timeout: 300000 }, async () => {
  const srv = createServer((req, res) => { res.writeHead(500, { "content-type": "text/plain" }); res.end("down"); });
  const port = await new Promise((r) => srv.listen(0, "127.0.0.1", () => r(srv.address().port)));
  try {
    /* 1. the partner feed is down: a warning, not a red run */
    const feed = JSON.parse(readFileSync(join(ROOT, "sources/flashgrain-thorp.json"), "utf8"));
    feed.url = `http://127.0.0.1:${port}/feed/thorp.json`;
    delete feed.altUrls;
    const p1 = await runPollEnv(scratch(port, [feed]), {});
    assert.equal(p1.code, 0, p1.out.slice(-1500));
    assert.match(p1.out, /::warning title=no board read this pass::1 source\(s\) were due and none was read/);
    assert.doesNotMatch(p1.out, /FAILED:/);

    /* 2. nothing due: a board asked moments ago is not due on any clock */
    const board = JSON.parse(readFileSync(join(ROOT, "sources/adellcoop-adell.json"), "utf8"));
    board.url = `http://127.0.0.1:${port}/board`;
    delete board.altUrls;
    const T2 = scratch(port, [board]);
    writeFileSync(join(T2, "data/index.json"), JSON.stringify({ sources: [
      { id: board.id, url: board.url, platform: board.platform, fails: 0, attemptedAt: new Date().toISOString() }] }));
    const p2 = await runPollEnv(T2, {});
    assert.equal(p2.code, 0, p2.out.slice(-1500));
    assert.match(p2.out, /::warning title=no board read this pass::nothing was due this pass/);

    /* 3. five scheduled boards asked and none read: that is the reader, and it stays red */
    const five = [1, 2, 3, 4, 5].map((n) => ({ ...board, id: `adellcoop-test${n}`, url: `http://127.0.0.1:${port}/board-${n}` }));
    const p3 = await runPollEnv(scratch(port, five), { READ_ALL: "1" });
    assert.equal(p3.code, 1, p3.out.slice(-1500));
    assert.match(p3.out, /FAILED: all 5 scheduled board\(s\) asked this pass failed with an error that is not a refusal/);
  } finally { srv.close(); }
});

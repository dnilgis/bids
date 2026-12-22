/* CME DS-45: NO EXCHANGE FUTURES PRICE IN WHAT THIS REPOSITORY COMMITS.
 *
 * The rule is lib/ds45.mjs (owner's decision, 2026-12-21: comply without a
 * licence, live now). The cases below are main's own files of 2026-12-21,
 * shape and wording as committed: Big River's Boyceville board
 * (data/boyceville.json), the refusals data/index.json carried for Keystone
 * Fremont, CHS Drayton and Frontier Ag Brewster (and the status page and
 * directory built from them), and the line CHS Ostrander carried, which is not
 * about futures and must come through untouched. EVERY PRICE IN THIS FILE IS
 * SYNTHETIC: the futures figures (and cash and basis that sum to them) are made
 * up, so this file commits no exchange price either.
 *
 * What is pinned: the board files and the merged feed keep every row, its
 * cash and its basis, with the futures key present and null; a sentence keeps
 * everything but its futures figures; a guard at the end of every pass (and of
 * barchart.yml and tidy.yml) makes what is committed comply whatever failed
 * before it, and can never hold the prices back. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, readdirSync, existsSync, copyFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync, spawnSync } from "node:child_process";
import { publicBoardFile, withholdRows, scrubText, scrubDeep, scrubHtml, leaks, settleRelease, settleReleased,
         snapshotReleased, mayPublish, FUTURES_KEYS, futuresOnlyBoard, publicNote, FUTURES_ONLY_NOTE,
         NO_FUTURES_SENTENCE } from "../lib/ds45.mjs";
import { holdNotRealBids, withholdPanelCash, FUTURES_ONLY_WHY } from "../scripts/merge_bids.mjs";
import { decide } from "../lib/decide.mjs";
import { auditSources, TODAY_FILE } from "../scripts/rounding_audit.mjs";
import { rowsFromCapture, residualCents } from "../lib/rounding.mjs";

const ROOT = new URL("..", import.meta.url).pathname;
const read = (p) => readFileSync(join(ROOT, p), "utf8");

/* data/boyceville.json on main, 2026-12-21 (pricedAt 19:30:37Z), first three rows; synthetic prices. */
const BOYCEVILLE = {
  schema: "cashbidssingle/1", currency: "USD", currencyVia: "declared",
  source: { name: "Big River Resources", location: "Boyceville", locationId: "2121",
            note: "Their posted cash board, read by arrangement. Cash and basis are their own commercial numbers. "
              + "The futures quote is carried only so a consumer can re-check cash minus basis; it is not "
              + "redistributed as a price feed." },
  checkedAt: "2026-12-21T23:11:52.863Z", pricedAt: "2026-12-21T19:30:37.865Z", status: "ok", count: 3,
  otherLocationsOnPage: [],
  bids: [
    { seq: 0, commodity: "Corn", delivery: "December", futuresMonth: "Mar 27", cash: 3.4125, basisDollars: -0.6, basisCents: -60, futuresPriceCents: 401.25 },
    { seq: 1, commodity: "Corn", delivery: "January", futuresMonth: "Mar 27", cash: 3.4525, basisDollars: -0.56, basisCents: -56, futuresPriceCents: 401.25 },
    { seq: 2, commodity: "Corn", delivery: "February", futuresMonth: "Mar 27", cash: 3.4725, basisDollars: -0.54, basisCents: -54, futuresPriceCents: 401.25 },
  ],
};

/* data/index.json on main, 2026-12-21: `error` worded as committed (cut at 300 characters by
   poll.mjs), with synthetic numbers in place of the quotes. */
const REFUSALS = {
  "keystonecooperative-fremontmi": "2 of 2 testable row(s) fail cash - basis = futures: Corn: October @C7Z cash 3.98 basis -0.4 -> 438c but quoted 437.75c (-0.25c) Corn: November @C7Z cash 3.98 basis -0.4 -> 438c but quoted 437.75c (-0.25c) 2 of 2 is not a minority, so the rows that balanced do not prove the columns are right. Refusin",
  "chsdrayton-drayton": "1 of 19 testable row(s) fail cash - basis = futures: Soybeans: Feb 2027 ZSH27 cash 10.38 basis -0.55 -> 1093c but quoted 1094.25c (+1.25c) last trade 2026-12-21T19:32:04Z Worst is 1.25c. That is more than the two ticks a board read mid-update can account for, so this is not a torn read -- but the si",
  "frontierag-brewster": "1 of 4 testable row(s) fail cash - basis = futures: Soybeans: New Crop 26 @S6X cash 9.33 basis -1.1 -> 1043c but quoted 10430c (+9387c) Worst is 9387c. That is more than the two ticks a board read mid-update can account for, so this is not a torn read -- but the size alone does not say what it is",
};
const NOT_FUTURES = "parsed 57 bids but none for location ee5bcd18-9b30-4aee-b05b-8e23165003f9. The page contained: Absolute Energy (763c2bfb-10d8-44ca-9f4d-50e3a6647964), Collins, Mississippi (80772e62-3bae-4b9c-af6a-f55bb36e0b7f), Fairmont (a33375fe-cbce-4927-88fe-b5398968b4ed), Mankato (2bfedd6e-f9c5-49fd-9621-5d23a3";

const FIGURE = /(?<![\w.])[+-]?\d+(?:\.\d+)?c\b/;

/* ---------------------------------------------------------------- the rule */

test("a settle shows from 07:00 Central on the next calendar day, in both seasons", () => {
  assert.equal(settleRelease("2026-12-18").toISOString(), "2026-12-19T13:00:00.000Z", "Friday's settle, Saturday 07:00 CST");
  assert.equal(settleRelease("2026-12-31").toISOString(), "2027-01-01T13:00:00.000Z", "across the year");
  assert.equal(settleRelease("2027-03-13").toISOString(), "2027-03-14T12:00:00.000Z", "07:00 CDT on the day the clocks change");
  assert.equal(settleRelease("2027-11-06").toISOString(), "2027-11-07T13:00:00.000Z", "07:00 CST on the day they change back");
  assert.equal(settleReleased("2026-12-21", "2026-12-22T12:59:59Z"), false);
  assert.equal(settleReleased("2026-12-21", "2026-12-22T13:00:00Z"), true);
  assert.equal(settleRelease("not a date"), null);
});

test("an hourly snapshot is HH:05 Central and shows 15 minutes later, not before", () => {
  assert.equal(snapshotReleased("2026-12-21T15:05:00Z", "2026-12-21T15:19:59Z"), false);
  assert.equal(snapshotReleased("2026-12-21T15:05:00Z", "2026-12-21T15:20:00Z"), true);
  assert.equal(snapshotReleased("2026-12-21T15:06:00Z", "2026-12-21T18:00:00Z"), false, "not a :05 moment");
  assert.equal(snapshotReleased("2026-12-21T15:05:30Z", "2026-12-21T18:00:00Z"), false, "not on the minute");
});

test("a value with no tag never qualifies; a tagged one only once its time has come", () => {
  const now = "2026-12-22T14:00:00Z";
  for (const t of [null, undefined, 401.25, {}, { kind: "last", at: "2026-12-21T19:30:00Z" }])
    assert.equal(mayPublish(t, now), false, JSON.stringify(t));
  assert.equal(mayPublish({ kind: "settle", date: "2026-12-21" }, now), true);
  assert.equal(mayPublish({ kind: "settle", date: "2026-12-22" }, now), false);
  assert.equal(mayPublish({ kind: "snapshot", at: "2026-12-22T13:05:00Z" }, now), true);
});

/* -------------------------------------------------------------- the files */

test("Boyceville's board as published: every row, its cash and basis, the key, and no futures price", () => {
  const out = publicBoardFile(BOYCEVILLE);
  assert.notEqual(out, BOYCEVILLE, "a copy, not an edit of the board the check used");
  assert.equal(BOYCEVILLE.bids[0].futuresPriceCents, 401.25, "the checked board is left as it was");
  assert.equal(out.bids.length, 3);
  assert.equal(out.count, 3);
  for (const [i, b] of out.bids.entries()) {
    assert.deepEqual(Object.keys(b), ["seq", "commodity", "delivery", "futuresMonth",
      "cash", "basisDollars", "basisCents", "futuresPriceCents"], "the published shape is unchanged");
    assert.equal(b.futuresPriceCents, null);
    for (const k of ["cash", "basisDollars", "basisCents", "futuresMonth", "delivery"])
      assert.equal(b[k], BOYCEVILLE.bids[i][k], `${k} is the board's own and stays`);
  }
  assert.deepEqual(leaks(out), []);
  assert.equal(leaks(BOYCEVILLE).length, 3, "the check sees all three on the file as read");
});

test("the merged feed keeps every row with futuresCents null", () => {
  const rows = BOYCEVILLE.bids.map((b) => ({ source: "boyceville", commodity: b.commodity, cash: b.cash,
    basis: b.basisDollars, futuresMonth: b.futuresMonth, futuresCents: b.futuresPriceCents }));
  assert.equal(withholdRows(rows), 3);
  assert.equal(rows.length, 3);
  assert.ok(rows.every((r) => r.futuresCents === null && "futuresCents" in r && r.cash > 0 && r.futuresMonth === "Mar 27"));
  assert.equal(withholdRows(rows), 0, "twice is the same as once");
});

test("a futures column that moved under the same cash and basis is not a price change, and the rule is not one either", () => {
  /* poll.mjs compares the published projection of both sides. The committed
     file still has 401.25 the first time; the next read quotes 401.75. */
  const before = BOYCEVILLE;
  const after = { ...BOYCEVILLE, checkedAt: "2026-12-22T15:40:00.000Z", pricedAt: "2026-12-22T15:40:00.000Z",
    bids: BOYCEVILLE.bids.map((b) => ({ ...b, futuresPriceCents: 401.75 })) };
  const v = decide(publicBoardFile(before), publicBoardFile(after), { attemptedAt: "2026-12-22T15:40:00.000Z" });
  assert.equal(v.changed, false);
  assert.equal(v.file.pricedAt, BOYCEVILLE.pricedAt, "pricedAt is carried, not restamped");
  assert.ok(v.file.bids.every((b) => b.futuresPriceCents === null), "and what would be written carries none");
  const moved = { ...after, bids: [{ ...after.bids[0], cash: 3.4225, basisDollars: -0.59, basisCents: -59 }, ...after.bids.slice(1)] };
  assert.equal(decide(publicBoardFile(before), publicBoardFile(moved), { attemptedAt: after.checkedAt }).changed, true,
    "a new cash and basis still is");
});

/* -------------------------------------------------------------- sentences */

test("main's three refusals keep their words and the board's own numbers, and lose every futures figure", () => {
  for (const [id, s] of Object.entries(REFUSALS)) {
    const t = scrubText(s);
    assert.doesNotMatch(t, FIGURE, `${id}: a cent figure is left: ${t}`);
    assert.doesNotMatch(t, /quoted \d/, id);
    assert.match(t, /cash \d+\.\d+ basis -\d/, `${id}: the board's cash and basis stay`);
    assert.match(t, /fail cash - basis = futures/, `${id}: the reason stays`);
    assert.equal(scrubText(t), t, `${id}: twice is the same as once`);
    assert.equal(t.length <= s.length, true);
  }
  assert.match(scrubText(REFUSALS["chsdrayton-drayton"]), /ZSH27 .* last trade 2026-12-21T19:32:04Z Worst is xc\./,
    "the contract and the time stay; the gap that would give the quote back goes");
  assert.equal(scrubText(NOT_FUTURES), NOT_FUTURES, "a sentence that is not about futures is not touched");
});

test("every sentence the readers write with a quote in it", () => {
  /* The templates in lib/board.mjs, lib/quotes.mjs and the adapters, filled
     with the numbers of the refusals above. */
  const cases = [
    "cash 3.98 - basis -0.4 implies 438c and ZCZ27 is quoted at 437.75c, 0.25c away (limit 0.5c)",   // landus, qtmarket
    "cash minus basis implies 438c and the nearest quoted corn contract, ZCZ27, is 437.75c, 0.25c away", // fivestar
    "Corn October at Fremont implies 438c from cash 3.98 and basis -40c, and the nearest quoted corn contract is "
      + "ZCZ27 at 437.75c — 0.25c away. The widest ",                                              // agricharts
    "cash (3.98) and quoted future (437.75c) say 0.25c. ",                                      // board
    "futures price 437.75c disagrees with the 3 other row(s) of corn on this board (median 438c)", // stonehedge
    "Yellow Corn Fall 2026: bid 3.93 is not futures 4.31 + basis -0.38",                        // bunge-email
    "ZSH27 last trade: agricharts-feed 1094.25c at 2026-12-21T19:32:04Z, agsist 1094c at null (more than one tick, 0.25c)", // quotes
  ];
  for (const s of cases) {
    const t = scrubText(s);
    assert.doesNotMatch(t, FIGURE, t);
    assert.doesNotMatch(t, /\b(futures|future|fut|quoted)(?: at)? \(?\d/, t);
    assert.deepEqual(leaks({ s: t }), [], t);
  }
  assert.match(scrubText(cases[5]), /bid 3\.93 is not futures x \+ basis -0\.38/, "the bid and basis are Bunge's own");
});

test("the status page: titles and text lose the figures, the markup does not change", () => {
  const html = `<td><span class="fw" title="${REFUSALS["chsdrayton-drayton"].replace("->", "-&gt;")}">rows fail cash - basis = futures</span></div>`
    + `<span title="this source declares identityAlternative &quot;stonehedge:x&quot; 12c">ok</span>`;
  const [out, n] = scrubHtml(html);
  assert.equal(n, 1);
  assert.doesNotMatch(out, /1094\.25c|1093c|1\.25c/);
  assert.match(out, /&quot;stonehedge:x&quot; 12c/, "an escaped quote mark is not a futures quote");
  assert.equal(out.replace(/title="[^"]*"/g, "").length, html.replace(/title="[^"]*"/g, "").length);
});

test("an index row: every string in it, nested or not", () => {
  const row = { id: "chsdrayton-drayton", error: REFUSALS["chsdrayton-drayton"], phone: "7014543331",
    unreconciled: [{ why: "cash 10.38 - basis -0.55 implies 1093c and ZSH27 is quoted at 1094.25c, 1.25c away" }],
    withheld: [{ commodity: "Soybeans", rows: 2, why: "quoted future (1094.25c)" }] };
  assert.equal(scrubDeep(row), 3);
  assert.deepEqual(leaks(row), []);
  assert.equal(row.phone, "7014543331", "nothing that is not about futures moves");
});

/* ------------------------------------------------------- the guard, run */

function scratchRepo() {
  const T = mkdtempSync(join(tmpdir(), "ds45-guard-"));
  mkdirSync(join(T, "data", "merged"), { recursive: true });
  writeFileSync(join(T, "data", "boyceville.json"), JSON.stringify(BOYCEVILLE, null, 2) + "\n");
  writeFileSync(join(T, "data", "index.json"), JSON.stringify({ generated: "2026-12-21T23:11:52Z", counts: {},
    sources: Object.entries(REFUSALS).map(([id, error]) => ({ id, status: "refused", error }))
      .concat([{ id: "chsag-ostrander", status: "refused", error: NOT_FUTURES }]) }, null, 1) + "\n");
  writeFileSync(join(T, "data", "directory.json"), JSON.stringify({ elevators: Object.entries(REFUSALS)
    .map(([id, why]) => ({ id, status: "refused", why })) }, null, 1) + "\n");
  const shard = { place: "big river resources|boyceville|wi", bids: BOYCEVILLE.bids.map((b) => ({ commodity: b.commodity,
    cash: b.cash, basis: b.basisDollars, futuresMonth: b.futuresMonth, futuresCents: b.futuresPriceCents, source: "boyceville" })) };
  writeFileSync(join(T, "data", "merged", "big-river-boyceville-wi.json"), JSON.stringify(shard, null, 1));
  writeFileSync(join(T, "data", "merged-all.json"), JSON.stringify({ schema: "agsist-merged-all/1", bids: shard.bids, listed: [] }));
  writeFileSync(join(T, "data", "registries.json"), JSON.stringify({ note: "a futures 12c sentence in a file that is not a board" }));
  writeFileSync(join(T, "index.html"), `<html><body><span title="${REFUSALS["frontierag-brewster"].replace("->", "-&gt;")}">x</span></body></html>\n`);
  const git = (...a) => execFileSync("git", a, { cwd: T, stdio: "ignore" });
  git("init", "-q"); git("add", "-A");
  git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "as committed before the rule");
  return T;
}
const runGuard = (T, extra = []) => {
  const r = spawnSync(process.execPath, [join(ROOT, "scripts/futures_column_guard.mjs"), "--root", T, ...extra],
    { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout.trim().split("\n").pop());
};
const allLeaks = (T) => {
  const out = [];
  for (const p of ["data/boyceville.json", "data/index.json", "data/directory.json", "data/merged-all.json",
                   "data/merged/big-river-boyceville-wi.json"])
    for (const l of leaks(JSON.parse(readFileSync(join(T, p), "utf8")))) out.push(`${p} ${l.path}`);
  if (FIGURE.test(readFileSync(join(T, "index.html"), "utf8"))) out.push("index.html");
  return out;
};

test("the guard on files committed before the rule: nothing published, nothing dropped, nothing else moved", () => {
  const T = scratchRepo();
  assert.ok(allLeaks(T).length > 0, "the scratch tree starts as main's files did");
  const c = runGuard(T);
  assert.deepEqual(allLeaks(T), []);
  assert.equal(c.boards, 1);
  assert.equal(c.boardRows, 3);
  assert.equal(c.statusPage, 1);
  const board = JSON.parse(readFileSync(join(T, "data/boyceville.json"), "utf8"));
  assert.deepEqual(board, publicBoardFile(BOYCEVILLE), "the board file is exactly the public board");
  assert.equal(readFileSync(join(T, "data/boyceville.json"), "utf8"), JSON.stringify(board, null, 2) + "\n",
    "and is laid out as lib/board.mjs writes it");
  const all = JSON.parse(readFileSync(join(T, "data/merged-all.json"), "utf8"));
  assert.deepEqual(all.bids.map((b) => [b.cash, b.basis, b.futuresMonth]),
    BOYCEVILLE.bids.map((b) => [b.cash, b.basisDollars, b.futuresMonth]));
  assert.ok(!readFileSync(join(T, "data/merged/big-river-boyceville-wi.json"), "utf8").endsWith("\n"), "a shard keeps its layout");
  const idx = JSON.parse(readFileSync(join(T, "data/index.json"), "utf8"));
  assert.equal(idx.sources.length, 4);
  assert.equal(idx.sources.find((s) => s.id === "chsag-ostrander").error, NOT_FUTURES);
  assert.equal(readFileSync(join(T, "data/registries.json"), "utf8"),
    JSON.stringify({ note: "a futures 12c sentence in a file that is not a board" }), "a file that is not checked is not touched");
  const again = runGuard(T);
  for (const k of ["boards", "boardRows", "aggregates", "merged", "mergedRows", "statusPage"])
    assert.equal(again[k], 0, `twice is the same as once (${k})`);
});

test("a file it cannot read goes back to its last commit and is checked, or is left out of the commit", () => {
  const T = scratchRepo();
  writeFileSync(join(T, "data", "boyceville.json"), "{ half a fil");                  /* committed, then broken */
  writeFileSync(join(T, "data", "newboard.json"), "{ never committed");                 /* new and broken */
  const skip = join(T, "skip.txt");
  const c = runGuard(T, ["--skip-list", skip]);
  assert.equal(c.restored, 1);
  assert.deepEqual(leaks(JSON.parse(readFileSync(join(T, "data/boyceville.json"), "utf8"))), [],
    "the restored copy is checked like any other");
  assert.equal(readFileSync(skip, "utf8"), "data/newboard.json\n");
  assert.deepEqual(allLeaks(T), []);
});

test("every board and merged file committed on main comes out of the guard's rules with no futures price and the same bids", () => {
  /* The rules the guard applies, on every real file shape this repository
     commits; nothing is written. */
  const files = readdirSync(join(ROOT, "data")).filter((f) => f.endsWith(".json")).map((f) => `data/${f}`)
    .concat(readdirSync(join(ROOT, "data/merged")).filter((f) => f.endsWith(".json")).map((f) => `data/merged/${f}`));
  let boards = 0, rows = 0;
  const panels = [];
  const strip = (b, panel) => JSON.stringify({ ...b, futuresPriceCents: undefined, futuresCents: undefined,
    ...(panel || b?.heldWhy === FUTURES_ONLY_WHY ? { cash: undefined } : {}) });
  for (const p of files) {
    let o;
    try { o = JSON.parse(read(p)); } catch { continue; }
    if (!o || typeof o !== "object" || !Array.isArray(o.bids)) continue;
    const isBoard = /^data\/[^/]+\.json$/.test(p) && o.source && typeof o.source === "object";
    const panel = isBoard && futuresOnlyBoard(o.bids);
    if (panel) panels.push(p);
    const before = o.bids.map((b) => strip(b, panel));
    if (isBoard) o = publicBoardFile(o);
    for (const b of o.bids) for (const k of FUTURES_KEYS) if (k in b) b[k] = null;
    if (!isBoard) withholdPanelCash(o.bids);
    scrubDeep(o);
    assert.deepEqual(leaks(o), [], p);
    assert.deepEqual(o.bids.map((b) => strip(b, panel)), before, `${p}: a bid other than its futures price changed`);
    if (isBoard) assert.doesNotMatch(o.source.note ?? "", /futures (?:price|quote)[^.;]*carried only/i, `${p}: note`);
    boards++; rows += o.bids.length;
  }
  assert.ok(boards > 1000 && rows > 10000, `${boards} files, ${rows} rows`);
  /* Main on 2026-12-21: these three, and only these, post the futures price as their cash
     (valleyunited-buxton's Dec 8 board, still committed, is the third). */
  for (const id of ["auroracooperative-futuresmarkets", "wfware-wfwarecompanyinc", "valleyunited-buxton"])
    assert.ok(panels.includes(`data/${id}.json`) || !existsSync(join(ROOT, `data/${id}.json`)), id);
  assert.ok(panels.length <= 4, `${panels.length} futures-panel boards: ${panels.join(", ")}`);
});

/* ------------------------------------------------------- the wiring */

test("every pass runs the guard after the phone column and before it stages, and never on the prices", () => {
  const sh = read("scripts/one-pass.sh");
  const phone = sh.indexOf("node scripts/phone_column_guard.mjs");
  const fut = sh.indexOf("node scripts/futures_column_guard.mjs");
  const add = sh.indexOf("git add data/ index.html");
  const commit = sh.indexOf('stage "commit and push"');
  assert.ok(phone > 0 && fut > phone && add > fut && commit > add, "phone guard, futures guard, stage, commit");
  const line = sh.slice(fut - 20, sh.indexOf("\n", sh.indexOf("||", fut)));
  assert.match(line, /timeout 60s node scripts\/futures_column_guard\.mjs/);
  assert.match(line, /\|\| echo "::warning title=futures column::/, "a guard that dies is a warning, and the prices go out");
  assert.match(sh.slice(fut, add), /cat "\$skip_list\.futures" >> "\$skip_list"/, "a file it could not read stays out of the commit");
});

test("barchart.yml and tidy.yml run it before they stage data/", () => {
  for (const wf of ["barchart.yml", "tidy.yml"]) {
    const y = read(`.github/workflows/${wf}`);
    const g = y.indexOf("node scripts/futures_column_guard.mjs");
    const add = y.indexOf("git add -A data/");
    assert.ok(g > 0 && add > g, wf);
    assert.match(y.slice(g, add), /\|\| echo "::warning title=futures column::/, wf);
    assert.match(y, /futures-skip" \] && xargs -r -d '\\n' git reset -q --/, `${wf}: its skip list is honoured`);
  }
});

test("poll.mjs writes the public board, compares like with like, and scrubs the index and its own log", () => {
  const src = read("scripts/poll.mjs");
  const proj = src.indexOf("built.file = publicBoardFile(built.file);");
  const prev = src.indexOf("if (prev) prev = publicBoardFile(prev);");
  const dec = src.indexOf("const verdict = decide(prev, built.file,");
  const write = src.indexOf("writeFileSync(out, serialise(verdict.file));");
  assert.ok(proj > 0 && prev > proj && dec > prev && write > dec, "projected before decide, decide before the write");
  assert.ok(src.indexOf("rowsFromCapture(built.file).map(residualCents)") < proj, "rounding measured before the column goes");
  const idx = src.indexOf("scrubDeep(index.sources);");
  assert.ok(idx > 0 && idx < src.indexOf('writeFileSync(join(DATA, "index.json")'));
  assert.match(src, /console\[k\] = \(\.\.\.a\) => raw\(\.\.\.a\.map\(\(x\) => \(typeof x === "string" \? scrubText\(x\) : x\)\)\)/);
});

test("the merge withholds after every check that reads the column", () => {
  const src = read("scripts/merge_bids.mjs");
  const dd = src.indexOf("dedupe(rows, nowMs);");
  const w = src.indexOf("withholdRows(kept)");
  assert.ok(dd > 0 && w > dd, "after dedupe");
  for (const out of ["writeFileSync(path, text)", "writeFileSync(allPath", "writeFileSync(outPath"])
    assert.ok(src.indexOf(out) > w, `before ${out}`);
});

test("the residuals poll.mjs leaves behind are never committed", () => {
  assert.match(read(".gitignore"), /^\.rounding-today\.json$/m);
  assert.equal(TODAY_FILE, ".rounding-today.json");
  assert.match(read("scripts/poll.mjs"), /join\(ROOT, "\.rounding-today\.json"\)/);
});

test("the rounding audit judges a board from this pass's residuals as it did from the capture", () => {
  /* Hillsdale's capture of 2026-09-08 (test/fixtures), a dollars board. */
  const cap = JSON.parse(read("test/fixtures/hillsdaleelevator-clinton-2026-09-08.json"));
  const src = JSON.parse(read("sources/hillsdaleelevator-clinton.json"));
  const tree = (board, today) => {
    const T = mkdtempSync(join(tmpdir(), "ds45-round-"));
    mkdirSync(join(T, "sources")); mkdirSync(join(T, "data"));
    writeFileSync(join(T, "sources", "hillsdaleelevator-clinton.json"), JSON.stringify({ ...src, enabled: true }));
    writeFileSync(join(T, "data", "hillsdaleelevator-clinton.json"), JSON.stringify(board));
    if (today) writeFileSync(join(T, TODAY_FILE), JSON.stringify({ sources: today }));
    return T;
  };
  const withColumn = auditSources(tree(cap), {});
  const residuals = rowsFromCapture(cap).map(residualCents);
  const withheld = auditSources(tree(publicBoardFile(cap), { "hillsdaleelevator-clinton": residuals }), {});
  assert.equal(withColumn.length, 1);
  assert.equal(withheld.length, 1);
  for (const k of ["declared", "rows", "observations", "unexplained", "todayResiduals"])
    assert.deepEqual(withheld[0][k], withColumn[0][k], k);
  assert.deepEqual(withheld[0].ev, withColumn[0].ev);
  assert.deepEqual(auditSources(tree(publicBoardFile(cap)), {}), [], "nothing to judge without either");
  assert.equal(auditSources(tree(publicBoardFile(cap)), { "hillsdaleelevator-clinton": { residuals: { "0": 4 } } }).length, 1,
    "a board not read this pass is still judged on its store");
});

/* ------------------------------------- boards whose cash is the futures price */

/* data/auroracooperative-futuresmarkets.json and data/wfware-wfwarecompanyinc.json
   on main, 2026-12-21 (synthetic prices): every basis 0, cash = the futures price (owner, Dec 22:
   publish no price for those rows, keep the boards and places listed, say why). */
const AURORA = { schema: "cashbidssingle/1", source: { name: "Aurora Cooperative", location: "Futures Markets",
  note: "Their publicly posted cash board, read from the feed their own website reads. Cash and basis are their own "
    + "commercial numbers. The futures quote is carried only so a consumer can re-check cash minus basis; it is not "
    + "redistributed as a price feed." }, status: "ok", count: 3, bids: [
  { seq: 0, commodity: "Corn", delivery: "Mar27", futuresMonth: "@C7H", cash: 4.02, basisDollars: 0, basisCents: 0, futuresPriceCents: 402 },
  { seq: 1, commodity: "Corn", delivery: "Dec27", futuresMonth: "@C7Z", cash: 4.38, basisDollars: 0, basisCents: 0, futuresPriceCents: 438 },
  { seq: 2, commodity: "Soybeans", delivery: "Jan27", futuresMonth: "@S7F", cash: 10.94, basisDollars: 0, basisCents: 0, futuresPriceCents: 1094 },
] };
const WFWARE = [["Yellow Corn", "01/01/2027", 4.03, "ZCH27"], ["Yellow Corn", "09/01/2027", 4.39, "ZCZ27"],
  ["Soybeans", "12/01/2026", 10.95, "ZSH27"]];

test("a board whose cash is the futures price: rows kept, no price, and the note says why", () => {
  assert.equal(futuresOnlyBoard(AURORA.bids), true);
  const out = publicBoardFile(AURORA);
  assert.equal(out.bids.length, 3);
  assert.equal(out.count, 3);
  for (const [i, b] of out.bids.entries()) {
    assert.equal(b.cash, null);
    assert.equal(b.futuresPriceCents, null);
    for (const k of ["commodity", "delivery", "futuresMonth", "basisDollars", "basisCents"]) assert.equal(b[k], AURORA.bids[i][k], k);
    assert.deepEqual(Object.keys(b), Object.keys(AURORA.bids[i]), "the shape is unchanged");
  }
  assert.ok(out.source.note.endsWith(FUTURES_ONLY_NOTE));
  assert.deepEqual(publicBoardFile(out), out, "twice is the same as once");
  /* A real bid at even, alone (Atkinson Grain Hennepin, Dec 11), or a board where one row differs, is a bid. */
  assert.equal(futuresOnlyBoard([AURORA.bids[0]]), false);
  assert.equal(futuresOnlyBoard([AURORA.bids[0], { ...AURORA.bids[1], basisDollars: -0.3, basisCents: -30 }]), false);
  assert.equal(publicBoardFile({ ...AURORA, bids: [AURORA.bids[0]] }).bids[0].cash, 4.02);
});

test("in the merged feed the panel stays listed and held, with no price and no best or current bid", () => {
  const rows = WFWARE.map(([commodity, delivery, cash, futuresMonth]) => ({ source: "wfware-wfwarecompanyinc",
    place: "wf ware|", commodity, delivery, cash, basis: 0, futuresMonth, futuresCents: cash * 100, sourceStatus: "ok" }));
  holdNotRealBids(rows, new Map());
  assert.ok(rows.every((r) => r.heldWhy === FUTURES_ONLY_WHY));
  assert.equal(withholdPanelCash(rows), 3);
  assert.equal(rows.length, 3, "no row is dropped");
  assert.ok(rows.every((r) => r.cash === null && r.basis === 0 && r.sourceStatus === "held"));
  assert.equal(withholdPanelCash(rows), 0);
});

test("the merge leaves the panel's cash out after the hold, before anything is written", () => {
  const src = read("scripts/merge_bids.mjs");
  const hold = src.indexOf("rows = holdNotRealBids(rows, files);");
  const w = src.indexOf("withholdPanelCash(kept)");
  assert.ok(hold > 0 && w > hold);
  for (const out of ["writeFileSync(path, text)", "writeFileSync(allPath", "writeFileSync(outPath"])
    assert.ok(src.indexOf(out) > w, out);
});

test("every way a manifest says the futures price is carried is reworded, and nothing else", () => {
  const notes = [
    ["Their posted cash board, read by arrangement. Cash and basis are their own commercial numbers. The futures quote is carried only so a consumer can re-check cash minus basis; it is not redistributed as a price feed.",
     `Their posted cash board, read by arrangement. Cash and basis are their own commercial numbers. ${NO_FUTURES_SENTENCE}`],
    ["Their publicly posted cash board, read from their own website. Cash and basis are their own commercial numbers. The futures price is printed on their board too and is carried only so a consumer can re-check cash minus basis.",
     `Their publicly posted cash board, read from their own website. Cash and basis are their own commercial numbers. ${NO_FUTURES_SENTENCE}`],
    ["Their publicly posted cash bids, read from their own website. Cash and basis are their own commercial numbers. The futures price is printed on their page too and is carried only so a consumer can re-check cash minus basis.",
     `Their publicly posted cash bids, read from their own website. Cash and basis are their own commercial numbers. ${NO_FUTURES_SENTENCE}`],
    ["Their publicly posted cash board, read from the widget their own website embeds. Cash and basis are their own commercial numbers. The futures price is theirs too and is carried only so a consumer can re-check cash minus basis.",
     `Their publicly posted cash board, read from the widget their own website embeds. Cash and basis are their own commercial numbers. ${NO_FUTURES_SENTENCE}`],
    ["Bunge's morning email. Cash, basis and the futures price are Bunge's numbers as of that morning; the futures price is carried only so a reader can re-check cash minus basis.",
     "Bunge's morning email. Cash and basis are Bunge's numbers as of that morning; no exchange futures price is published."],
  ];
  for (const [n, want] of notes) assert.equal(publicNote(n), want);
  for (const keep of [
    "Their publicly posted cash board. Cash and basis are their own commercial numbers. Their board prints no futures price, so none is republished; CBOT quotes are used only to check that the columns were read correctly.",
    "Their own posted cash bids, taken from the JSON feed they publish under CC0-1.0. Cash and basis are their own commercial numbers. The feed carries no futures price and none is republished.",
  ]) assert.equal(publicNote(keep), keep);
});

/* ------------------------------------- held, not stale */

test("a board whose cash is the futures price is held, and is never aged into stale", async () => {
  const { STALE_PRICE_H } = await import("../lib/decide.mjs");
  const prev = publicBoardFile({ ...AURORA, checkedAt: "2026-12-22T15:40:00.000Z", pricedAt: "2026-12-22T15:40:00.000Z" });
  assert.equal(prev.status, "held");
  const later = new Date(Date.parse(prev.pricedAt) + (STALE_PRICE_H + 24 * 30) * 36e5).toISOString();
  const next = publicBoardFile({ ...AURORA, checkedAt: later, pricedAt: later });
  const v = decide(prev, next, { attemptedAt: later });
  assert.equal(v.file.status, "held", "a month past the stale line, still held");
  assert.equal(v.file.staleReason, undefined, "no \"same numbers for N days\"");
  /* A board committed before the rule as stale goes to held, and is written. */
  const wasStale = { ...prev, status: "stale", staleReason: "their board has shown the same numbers for 20 days" };
  const w = decide(wasStale, next, { attemptedAt: later });
  assert.equal(w.file.status, "held");
  assert.equal(w.write, true);
  /* The first read with a basis is a bid again, and ages like any other. */
  const bid = { ...AURORA, checkedAt: later, pricedAt: later,
    bids: [{ ...AURORA.bids[0], cash: 3.72, basisDollars: -0.3, basisCents: -30 }, ...AURORA.bids.slice(1)] };
  const back = decide(prev, publicBoardFile(bid), { attemptedAt: later });
  assert.equal(back.file.status, "ok");
  assert.equal(back.file.bids[0].cash, 3.72);
});

test("a held board the pass did not reach is carried into the index as a live, ok source", () => {
  assert.match(read("scripts/poll.mjs"), /status: b\.status === "held" \? "ok" : \(b\.status \?\? "ok"\)/,
    "else the merge would call \"held\" an unknown status and withdraw the place");
});

/* ------------------------------------- what is committed, as it is */

/* ON FROM THE FIRST PASS AFTER THE MERGE. Until this PR merges, main's files
   still carry the futures column, written by the old code. Every file a pass
   writes from DS45_LIVE_FROM on is stamped later than it (a board file's
   checkedAt, a shard's checkedAt, an aggregate's `generated`), and the guard
   runs on every pass, so from then on any committed futures value in a file
   stamped after that moment is a leak: a writer that forgot the rule and a
   guard that did not run. Files still stamped before it are the old code's and
   are left to the first pass. If the merge slips past this moment, this test
   goes red on the pull request, and the moment is moved, never the check. */
const DS45_LIVE_FROM = "2026-12-23T12:00:00Z";

test("no committed file written after the rule went live carries a futures price", () => {
  const live = Date.parse(DS45_LIVE_FROM);
  const after = (s) => typeof s === "string" && Date.parse(s) >= live;
  const bad = [];
  let checked = 0;
  const look = (p, o, stamp) => {
    if (!after(stamp)) return;
    checked++;
    for (const l of leaks(o)) bad.push(`${p} ${l.path}: ${l.why}`);
  };
  for (const f of readdirSync(join(ROOT, "data")).filter((f) => f.endsWith(".json"))) {
    let o;
    try { o = JSON.parse(read(`data/${f}`)); } catch { continue; }
    if (["index.json", "directory.json", "merged-index.json", "merged-all.json"].includes(f)) look(`data/${f}`, o, o?.generated);
    else if (Array.isArray(o?.bids)) {
      look(`data/${f}`, o, o.checkedAt);
      if (after(o.checkedAt) && futuresOnlyBoard(o.bids) && o.bids.some((b) => b.cash != null))
        bad.push(`data/${f}: a board whose cash is the futures price publishes it`);
    }
  }
  for (const f of readdirSync(join(ROOT, "data/merged")).filter((f) => f.endsWith(".json"))) {
    let o;
    try { o = JSON.parse(read(`data/merged/${f}`)); } catch { continue; }
    look(`data/merged/${f}`, o, o?.checkedAt);
  }
  assert.deepEqual(bad.slice(0, 20), [], `${bad.length} leak(s) in ${checked} file(s) written after ${DS45_LIVE_FROM}`);
});

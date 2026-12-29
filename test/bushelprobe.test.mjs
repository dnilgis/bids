/* The Bushel probe, against the one real board captured from a customer page.
 *
 * It is a printer, so what is worth testing is the arithmetic it prints: the
 * rounding verdict decides whether a manifest gets "floor-cent" and an EXACT
 * identity check, or a tolerance that quietly widens the torn-read guard.
 *
 * The first version of roundingEvidence read `r.futures`, which is the futures
 * SYMBOL -- "ZCU26" -- and not the price. Every row came out NaN and every
 * location was reported as "no rule explains it", which is the most expensive
 * wrong answer this probe can give: it is the one that sends somebody to widen
 * a tolerance on a board that floors cleanly. The fixture says floor.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { roundingEvidence } from "../scripts/bushel-probe.mjs";
import { extract } from "../lib/adapters/bushel.mjs";

const rows = extract(readFileSync("fixtures/bushel-chsfarmersalliance.json", "utf8"), "fixture");

test("the captured CHS board floors its cash, and every row says so", () => {
  const e = roundingEvidence(rows);
  assert.equal(e.testable, rows.length, "some rows carried no cash, basis or futures price");
  assert.equal(e.floor, e.testable, `floor explains ${e.floor} of ${e.testable}`);
  assert.ok(e.exact < e.testable, "if the identity were exact there would be nothing to decide");
});

test("the residuals are quarter cents and nothing else", () => {
  /* Corn trades in quarter cents. A residual that is not a multiple of 0.25
     is not display rounding -- it is a misparse, and it must not be waved
     through as one. */
  const e = roundingEvidence(rows);
  for (const r of e.residuals)
    assert.equal(Math.round(r * 4) / 4, r, `${r}c is not a quarter-cent multiple`);
  assert.ok(Math.max(...e.residuals.map(Math.abs)) <= 0.75,
    "a residual larger than three ticks is not display rounding");
});

test("futuresPrice is read, not the futures symbol", () => {
  /* Guards the actual defect rather than its symptom. */
  const one = rows[0];
  assert.equal(typeof one.futures, "string", "the fixture shape has changed");
  assert.equal(typeof one.futuresPrice, "number", "the fixture shape has changed");
  const only = roundingEvidence([one]);
  assert.equal(only.testable, 1, "a row with a price was treated as untestable");
  assert.ok(Number.isFinite(only.residuals[0]), "the residual came out NaN — the symbol is being read as a price");
});

test("every location comes back with an id and a name", () => {
  const seen = new Map();
  for (const r of rows) seen.set(r.locationId, r.location);
  assert.equal(seen.size, 4, "the captured board carries four locations");
  for (const [id, name] of seen) {
    assert.match(id, /^[0-9a-f-]{36}$/, `${name} has no UUID`);
    assert.ok(name && name.trim().length, `${id} has no name`);
  }
});

/* ── THE CANOLA PROBLEM — added 2026-08-29 after run 90133552278 ───────────
 *
 * Six CHS boards came back "NO RULE EXPLAINS IT" with residuals of -69522c,
 * -73537c, -66040c. Hundreds of dollars, on boards whose ordinary rows carry
 * the clean floor-cent signature. Every one of them quotes CANOLA in USD/CWT
 * against futures in another unit, so `cash === basis + futures` was never
 * going to hold between the two printed numbers -- and one such row in twenty
 * was enough to report the whole board as unmeasurable. That is the same
 * expensive wrong answer the futures-symbol bug gave, arriving by a new route:
 * it sends somebody to widen a tolerance on a board that floors cleanly.
 */

test("A ROW QUOTED IN ANOTHER UNIT IS NOT EVIDENCE ABOUT ROUNDING", () => {
  const clean = roundingEvidence(rows);
  const poisoned = roundingEvidence([
    ...rows,
    /* Canola's shape, from CHS Big Sky: cash per CWT, futures per tonne. */
    { ...rows[0], commodity: "Canola USD/CWT (cwt)", cash: 22.5,
      basis: 0.4, basisCents: 40, futuresPrice: 69562, identityCheckable: false },
  ]);
  assert.equal(poisoned.otherUnit, 1, "the row was not set aside");
  assert.equal(poisoned.testable, clean.testable, "it was counted as testable anyway");
  assert.deepEqual(poisoned.residuals, clean.residuals,
    "a residual in the hundreds of dollars reached the evidence");
  assert.equal(poisoned.floor, poisoned.testable, "the board still floors");
});

test("and the verdict SAYS how many it set aside", () => {
  /* Rule 20: a reader told "floor-cent explains ALL 24" about a 25-row board
     must be able to see where the twenty-fifth went. */
  const e = roundingEvidence([
    ...rows,
    { ...rows[0], identityCheckable: false, cash: 22.5, basisCents: 40, futuresPrice: 69562 },
  ]);
  assert.equal(e.otherUnit, 1);
});

test("a row that does not carry the field is tested exactly as before", () => {
  /* Every source written before this field existed, and every fixture. */
  const bare = rows.map(({ identityCheckable, ...r }) => r);
  assert.deepEqual(roundingEvidence(bare), { ...roundingEvidence(rows), otherUnit: 0 });
});

/* ── THE SHAPE PRINTER — 2026-12-28 ───────────────────────────────────────
 * Bushel's 8.0.0 front end asks GetPublicBidsList, and the probe prints what
 * that answers as a skeleton before anybody writes code for it. The log is
 * public and may carry no exchange futures price (lib/ds45.mjs), so the
 * printer must print keys and types and not one value. Checked against the
 * captured CHS board, whose every price is a string of digits. */
import { shapeOf } from "../scripts/bushel-probe.mjs";

test("the shape of a captured board names its keys and prints none of its values", () => {
  const body = readFileSync("fixtures/bushel-chsfarmersalliance.json", "utf8");
  const shape = shapeOf(body);
  for (const k of ["locations", "groups", "bids", "bidPrice", "basisPrice", "futuresPrice", "lastUpdated"])
    assert.ok(shape.includes(`${k}: `), `${k} is missing from ${shape}`);
  /* array lengths are the only numbers it may print, and they are counts */
  assert.doesNotMatch(shape.replace(/\[\d+ x /g, "["), /\d/, `a value reached the shape: ${shape}`);
  const leaves = [];
  const walk = (v) => {
    if (v && typeof v === "object") Object.values(v).forEach(walk);
    else if (typeof v === "string" && v.length >= 3) leaves.push(v);
  };
  walk(JSON.parse(body));
  const keys = new Set();
  const keyWalk = (v) => { if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) { keys.add(k); keyWalk(x); } };
  keyWalk(JSON.parse(body));
  for (const v of leaves.filter((x) => !keys.has(x) && !["str", "num", "bool", "null"].includes(x)))
    assert.ok(!shape.includes(v), `the value ${JSON.stringify(v)} reached the shape`);
});

test("the shape printer says what a body is when it is not JSON, without printing it", () => {
  assert.equal(shapeOf("<html>down 4.31</html>"), "not JSON (22 character(s))");
  assert.equal(shapeOf(JSON.stringify({ a: [], b: [1, "x"], c: null })), "{a: [], b: [2 x num|str], c: null}");
});

test("the probe asks Bushel's 8.0.0 address first, then the two it knew", async () => {
  const src = readFileSync("scripts/bushel-probe.mjs", "utf8");
  const block = src.slice(src.indexOf("const TARGETS = ["), src.indexOf("];", src.indexOf("const TARGETS = [")));
  const order = ["/bids/v1/GetPublicBidsList", "/bids/v1/GetBidsList", "/api/v1/cash-bids"].map((t) => block.indexOf(t));
  assert.ok(order.every((i) => i > 0), `a target is missing: ${block}`);
  assert.deepEqual([...order].sort((a, b) => a - b), order, "the targets are out of order");
});

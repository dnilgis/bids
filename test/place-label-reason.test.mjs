/* What a NEEDS A TOWN line says must be true of the evidence behind it.
 *
 * 2026-12-09. Five Star's "Reicks View Milling" (a buyer's plant, no town in
 * the label) was written as "the town in the label is in more than one of Five
 * Star Cooperative's states (IA)": one state. A known directory row at
 * "Reicks View Milling", IA counted as a hit although the directory is not read
 * for a buyer's label. Once the poll filed our own board in that row's place
 * the generator wrote another reason, and main went red on sources/ drift.
 * River Valley's "Cargill - Lacon/Spring Valley" said the same of IA and IL
 * when both towns are in IL only. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { placeLabel, unplacedWhy, opKey, townZips, knownRows } from "../scripts/place-label.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

test("more than one of the operator's states only when the hits are in more than one state", () => {
  const states = ["IA", "IL"];
  assert.match(unplacedWhy([{ town: "Fremont", state: "IA" }, { town: "Fremont", state: "IL" }], "X Coop", states),
    /^the town in the label is in more than one of X Coop's states \(IA, IL\)$/);
  assert.equal(unplacedWhy([{ town: "Lacon", state: "IL" }, { town: "Spring Valley", state: "IL" }], "X Coop", states),
    "the label reads as more than one town in IL (Lacon, Spring Valley)");
  assert.equal(unplacedWhy([], "X Coop", ["IA"]), "no licence row, ZIP table entry or known elevator row in IA names a town in the label");
});

test("a known row named like an unmarked label changes neither its place nor its reason", () => {
  /* The Reicks case on today's data: a known elevator row (geocodes/places.json,
     the rows the generators read since 2026-12-09) whose location is no USPS
     place in its state, read with marked: false as own-board-manifests.mjs
     reads a buyer's plant. */
  const dir = knownRows(JSON.parse(readFileSync(join(ROOT, "geocodes/places.json"), "utf8")))
    .filter((e) => e.state && e.location && e.operator && opKey(e.operator)
      && !townZips(e.location, e.state).length && /^[A-Za-z][A-Za-z ]+$/.test(e.location));
  assert.ok(dir.length > 0, "no known row to read");
  let tried = 0;
  for (const e of dir.slice(0, 40)) {
    const seen = placeLabel({ label: e.location, operator: e.operator, states: [e.state], home: e.state, marked: true });
    if (seen.placedBy !== "directory") continue;           // a licence row or another reading placed it first
    tried++;
    const at = placeLabel({ label: e.location, operator: e.operator, states: [e.state], home: e.state, marked: false });
    assert.equal(at.placedBy, "board-label", e.location);
    assert.doesNotMatch(at.why, /more than one/, `${e.location}, ${e.state}: ${at.why}`);
    assert.equal(at.why, unplacedWhy([], e.operator, [e.state]), e.location);
  }
  assert.ok(tried > 0, "no row was placed by a known row when marked, so nothing was tested");
});

test("no manifest says a town is in more than one state and names one", () => {
  for (const f of readdirSync(join(ROOT, "sources")).filter((x) => x.endsWith(".json"))) {
    const m = JSON.parse(readFileSync(join(ROOT, "sources", f), "utf8"));
    for (const s of [m.note, m.stateDerivedBy])
      for (const hit of String(s ?? "").matchAll(/more than one of [^()]*'s states \(([^)]*)\)/g))
        assert.ok(hit[1].split(",").length > 1, `${m.id}: ${hit[0]}`);
  }
  const rk = JSON.parse(readFileSync(join(ROOT, "sources/fivestar-reicksviewmilling.json"), "utf8"));
  assert.match(rk.stateDerivedBy, /no licence row, ZIP table entry or known elevator row in IA names a town in the label/);
  const lv = JSON.parse(readFileSync(join(ROOT, "sources/rivervalleycoop-cargilllaconspringvalley.json"), "utf8"));
  assert.match(lv.stateDerivedBy, /more than one town in IL \(Lacon, Spring Valley\)/);
  assert.ok(townZips("Lacon", "IL").length && townZips("Spring Valley", "IL").length);
  assert.ok(!townZips("Lacon", "IA").length && !townZips("Spring Valley", "IA").length);
});
